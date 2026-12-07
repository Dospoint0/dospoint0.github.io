import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { DataUtils } from 'three';

const [source, output] = process.argv.slice(2);
if (!source || !output) throw new Error('Usage: node scripts/pack-bunker-bakes.mjs <EXR directory> <output directory>');
await mkdir(output, { recursive: true });
const manifest = JSON.parse(await readFile(join(source, 'lightmap_manifest.json'), 'utf8'));
if (!manifest.complete || manifest.architecture !== 'fully_baked_combined') throw new Error('Incomplete combined bake');
const padding = 8;
const atlasSize = 1024;
const tiles = Object.entries(manifest.objects).map(([name, object]) => {
  const detail = ['Cube.025', 'Cube.026', 'Comp_Screen.002_TerminalMaterial_0', 'final_low_dark_0'].includes(name);
  const size = name === 'front_wall' ? 1024 : detail ? 512 : Math.max(128, Math.min(256, object.resolution / 2));
  return { name, size, object };
}).sort((a,b) => b.size-a.size);

const pages = [];
function place(tile, shared) {
  for (let page = 0; page <= pages.length; page++) {
    if (page === pages.length) {
      const size = shared ? tile.size : atlasSize;
      pages.push({ size, shared, tiles: [], used: new Uint8Array((size/128)**2) });
    }
    const target = pages[page];
    if (target.shared !== shared) continue;
    const cells = target.size / 128, block = tile.size / 128;
    for (let y = 0; y < cells; y += block) for (let x = 0; x < cells; x += block) {
      let free = true;
      for (let row = y; row < y + block; row++) for (let col = x; col < x + block; col++) {
        if (target.used[row*cells+col]) free = false;
      }
      if (!free) continue;
      for (let row = y; row < y + block; row++) target.used.fill(1,row*cells+x,row*cells+x+block);
      target.tiles.push({ ...tile, page, x:x*128, y:y*128 });
      return;
    }
  }
}
for (const tile of tiles) place(tile,!tile.object.textures.day);

const half = Float32Array.from({length:65536}, (_,i) => DataUtils.fromHalfFloat(i));
const scale = Float64Array.from({length:32}, (_,i)=>2**(i-24));
let peakError = 0;
let darkError = 0;
function encode(r,g,b,measure=false) {
  r=Math.min(65408,Math.max(0,r)); g=Math.min(65408,Math.max(0,g)); b=Math.min(65408,Math.max(0,b));
  const peak=Math.max(r,g,b);
  if (!peak) return 0;
  let exponent=Math.max(0,Math.floor(Math.log2(peak))+16);
  if (Math.round(peak/scale[exponent])>=512) exponent++;
  const unit=scale[exponent];
  const rr=Math.round(r/unit),gg=Math.round(g/unit),bb=Math.round(b/unit);
  if (measure) {
    const error=Math.max(Math.abs(rr*unit-r),Math.abs(gg*unit-g),Math.abs(bb*unit-b));
    peakError=Math.max(peakError,error);
    if(peak<=0.01) darkError=Math.max(darkError,error);
  }
  return ((exponent << 27) | (bb << 18) | (gg << 9) | rr) >>> 0;
}

const loader = new EXRLoader();
async function fill(atlas, width, tile, state) {
  const { object, size, x, y } = tile;
  const bytes=await readFile(join(source,object.textures[state]));
  const exr=loader.parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  if(exr.width!==object.resolution || exr.height!==object.resolution) throw new Error('Wrong dimensions '+tile.name);
  const d=exr.data, interior=size-2*padding, stride=exr.width/interior;
  const reduced=new Uint32Array(interior*interior);
  for(let row=0;row<interior;row++) for(let col=0;col<interior;col++) {
    const x0=Math.floor(col*stride),x1=Math.floor((col+1)*stride);
    const y0=Math.floor(row*stride),y1=Math.floor((row+1)*stride);
    let r=0,g=0,b=0;
    for(let sy=y0;sy<y1;sy++) for(let sx=x0;sx<x1;sx++) {
      const i=(sy*exr.width+sx)*4;
      r+=half[d[i]];g+=half[d[i+1]];b+=half[d[i+2]];
    }
    const count=(x1-x0)*(y1-y0);
    reduced[row*interior+col]=encode(r/count,g/count,b/count,true);
  }
  for(let row=0;row<size;row++) for(let col=0;col<size;col++) {
    const u=Math.max(0,Math.min(interior-1,col-padding));
    const v=Math.max(0,Math.min(interior-1,row-padding));
    atlas[(y+row)*width+x+col]=reduced[v*interior+u];
  }
}

function mips(data,size) {
  const levels=[Buffer.from(data.buffer)];
  for(let width=size;width>1;width/=2) {
    const next=new Uint32Array(width*width/4);
    for(let y=0;y<width;y+=2) for(let x=0;x<width;x+=2) {
      const i=y*width+x;
      let r=0,g=0,b=0;
      for(const p of [data[i],data[i+1],data[i+width],data[i+width+1]]) {
        const unit=scale[p>>>27];
        r+=(p&511)*unit;g+=((p>>>9)&511)*unit;b+=((p>>>18)&511)*unit;
      }
      next[(y/2)*(width/2)+x/2]=encode(r/4,g/4,b/4);
    }
    data=next;
    levels.push(Buffer.from(data.buffer));
  }
  return Buffer.concat(levels);
}

const delivery={format:'rgb9e5-gzip',maxAtlasLod:3,objects:{},pages:[]};
let download=0,gpu=0,mobileDownload=0,mobileGpu=0;
for(const [i,page] of pages.entries()) {
  const {shared}=page;
  const extent=Math.max(...page.tiles.map(tile=>Math.max(tile.x,tile.y)+tile.size));
  const size=2**Math.ceil(Math.log2(extent));
  const info={size,night:`atlas-${i}-night.bin.gz`,day:null};
  for(const state of shared?['night']:['night','day']) {
    if(state==='day') info.day=`atlas-${i}-day.bin.gz`;
    const data=new Uint32Array(size*size);
    for(const tile of page.tiles) await fill(data,size,tile,state);
    const raw=mips(data,size);
    const gz=gzipSync(raw,{level:6});
    await writeFile(join(output,info[state]),gz);
    download+=gz.length;gpu+=raw.length;
    const mobile=raw.subarray(size*size*4);
    const mobileGz=gzipSync(mobile,{level:6});
    await writeFile(join(output,info[state].replace('.bin.gz','.mobile.bin.gz')),mobileGz);
    mobileDownload+=mobileGz.length;mobileGpu+=mobile.length;
  }
  delivery.pages.push(info);
  for(const {name,object,x,y,size:tileSize} of page.tiles) {
    delivery.objects[name]={page:i,uv:object.uv_index,rect:[(x+padding+0.5)/size,(y+padding+0.5)/size,(tileSize-2*padding-1)/size,(tileSize-2*padding-1)/size]};
  }
}
await writeFile(join(output,'manifest.json'),JSON.stringify(delivery));
console.log({pages:pages.length,download,gpu,mobileDownload,mobileGpu,peakError,darkError});
