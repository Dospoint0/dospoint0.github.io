import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMaterialsUnlit } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import { prune, reorder } from '@gltf-transform/functions';
import sharp from 'sharp';

const [indexPath, inputPath, outputPath] = process.argv.slice(2);
if (!indexPath || !inputPath || !outputPath) {
  throw new Error('Usage: node scripts/optimize-bunker-baked.mjs <source manifest> <raw GLB> <output GLB>');
}
await Promise.all([MeshoptEncoder.ready,MeshoptDecoder.ready]);
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.encoder':MeshoptEncoder,'meshopt.decoder':MeshoptDecoder});
const manifest=JSON.parse(await readFile(indexPath,'utf8'));
assert(manifest.complete);
const sourceGLB = await readFile(inputPath);
const doc = await io.readBinary(sourceGLB);
const root = doc.getRoot();
const unlit=doc.createExtension(KHRMaterialsUnlit).setRequired(true);
const alphaTextures=new Map(),materials=new Map();
async function alphaOnly(texture) {
  if(!alphaTextures.has(texture)) {
    const image=sharp(texture.getImage());
    if(!(await image.metadata()).hasAlpha) {
      alphaTextures.set(texture,null);
    } else {
      const {data,info}=await image.resize({width:512,height:512,fit:'inside',withoutEnlargement:true})
        .extractChannel('alpha').raw().toBuffer({resolveWithObject:true});
      if (data.every(a=>a===255)) {
        alphaTextures.set(texture,null);
      } else {
        const png=await sharp({create:{width:info.width,height:info.height,channels:3,background:'white'}})
          .joinChannel(data,{raw:{width:info.width,height:info.height,channels:1}})
          .png().toBuffer();
        alphaTextures.set(texture,doc.createTexture(texture.getName()+' opacity').setImage(png).setMimeType('image/png'));
      }
    }
  }
  return alphaTextures.get(texture);
}
const meshNodes=root.listNodes().filter(n=>n.getMesh());
const layout=new Map();
for(const n of meshNodes) {
  const name=n.getName(),o=manifest.objects[name];
  assert(o,'Missing bake for '+name);
  n.setExtras({...n.getExtras(),bakedObject:name});
  const primitives=n.getMesh().listPrimitives();
  layout.set(name,primitives.map(p=>p.listSemantics().filter(s=>s.startsWith('TEXCOORD_')).sort()));
  for (const p of primitives) {
    assert(p.getAttribute('TEXCOORD_'+o.uv_index),'Missing UV '+name);
    const src=p.getMaterial();
    const alpha=src?.getAlphaMode()??'OPAQUE';
    const glass=src?.getExtension('KHR_materials_transmission') || name==='glass_low_dark_0' || name==='glass_0';
    const mode=glass?'BLEND':alpha;
    const key=src?.getName()+'|'+mode+'|'+Boolean(glass);
    if(!materials.has(key)) {
      const srcOpacity=src?.getAlpha()??1;
      const opacity=glass ? (name==='glass_0' ? 0.12 : name==='glass_low_dark_0' ? 0.28 : 0.45) : srcOpacity;
      const mat=doc.createMaterial(src?.getName()??name).setBaseColorFactor([1,1,1,opacity])
        .setAlphaMode(mode).setAlphaCutoff(src?.getAlphaCutoff()??0.5)
        .setDoubleSided(src?.getDoubleSided()??false).setExtension('KHR_materials_unlit',unlit.createUnlit());
      if(mode!=='OPAQUE' && src?.getBaseColorTexture()) {
        const map=await alphaOnly(src.getBaseColorTexture());
        if(map) {
          mat.setBaseColorTexture(map);
          mat.getBaseColorTextureInfo().copy(src.getBaseColorTextureInfo());
        }
      }
      materials.set(key,mat);
    }
    p.setMaterial(materials.get(key));
    p.setAttribute('NORMAL',null).setAttribute('TANGENT',null);
  }
}
assert.equal(meshNodes.length,Object.keys(manifest.objects).length);
await doc.transform(reorder({encoder:MeshoptEncoder}),prune({keepAttributes:true,keepSolidTextures:true,keepLeaves:true}));
for (const ext of root.listExtensionsUsed()) {
  if (ext.extensionName.startsWith('KHR_materials_') && ext !== unlit) ext.dispose();
}
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({method:EXTMeshoptCompression.EncoderMethod.QUANTIZE});
const optimizedBytes = Buffer.from(await io.writeBinary(doc));
const unpack = buffer => JSON.parse(buffer.toString('utf8', 20, 20 + buffer.readUInt32LE(12)));
const original = unpack(sourceGLB);
const packed = unpack(optimizedBytes);
const originalNodes = new Map(original.nodes.map(node => [node.name, node]));
assert.equal(original.nodes.length, packed.nodes.length);
for (const node of packed.nodes) {
  const before = originalNodes.get(node.name);
  assert(before, 'Missing original node ' + node.name);
  assert.deepEqual((node.children ?? []).map(i => packed.nodes[i].name),
    (before.children ?? []).map(i => original.nodes[i].name));
  // Preserve the authored transform, including offsets the writer rounds to identity.
  for (const key of ['translation', 'rotation', 'scale', 'matrix']) {
    delete node[key];
    if (before[key]) node[key] = before[key];
  }
  if (before.camera !== undefined) {
    assert.notEqual(node.camera, undefined);
    packed.cameras[node.camera] = original.cameras[before.camera];
  }
}
const json = Buffer.from(JSON.stringify(packed));
const paddedLength = Math.ceil(json.length / 4) * 4;
const chunk = Buffer.alloc(paddedLength, 0x20);
json.copy(chunk);
const tail = optimizedBytes.subarray(20 + optimizedBytes.readUInt32LE(12));
const header = Buffer.from(optimizedBytes.subarray(0, 20));
header.writeUInt32LE(20 + paddedLength + tail.length, 8);
header.writeUInt32LE(paddedLength, 12);
await writeFile(outputPath, Buffer.concat([header, chunk, tail]));
const optimized=(await io.read(outputPath)).getRoot();
for(const n of optimized.listNodes().filter(n=>n.getMesh())) {
  assert.deepEqual(n.getMesh().listPrimitives().map(p=>p.listSemantics().filter(s=>s.startsWith('TEXCOORD_')).sort()),layout.get(n.getName()));
}
assert.equal(optimized.listNodes().filter(n=>n.getMesh()).length,meshNodes.length);
console.log('Verified original UV attributes on all 113 mesh nodes; retained '+optimized.listTextures().length+' alpha masks.');
