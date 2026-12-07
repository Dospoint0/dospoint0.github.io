import { mkdir, readFile, copyFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { DataUtils } from 'three';

const [source, output, mode] = process.argv.slice(2);
if (!source || !output || (mode && mode !== '--native-wall')) {
  throw Error('Usage: node scripts/pack-bunker-stream.mjs <bake directory> <output directory> [--native-wall]');
}
await mkdir(join(output, 'reference'), { recursive: true });

const half = Float32Array.from({ length: 65536 }, (_, i) => DataUtils.fromHalfFloat(i));
const units = Float32Array.from({ length: 32 }, (_, i) => 2 ** (i - 24));
const loader = new EXRLoader();

function rgb9e5(red, green, blue) {
  const r = Math.min(65408, Math.max(0, red));
  const g = Math.min(65408, Math.max(0, green));
  const b = Math.min(65408, Math.max(0, blue));
  const peak = Math.max(r, g, b);
  if (peak <= 0) return 0;
  let exponent = Math.max(0, Math.floor(Math.log2(peak)) + 16);
  if (Math.round(peak / units[exponent]) >= 512) exponent++;
  const scale = 1 / units[exponent];
  return ((exponent << 27) | (Math.round(b * scale) << 18) |
    (Math.round(g * scale) << 9) | Math.round(r * scale)) >>> 0;
}

function mipChain(pixels, size) {
  const levels = [pixels];
  while (size > 1) {
    const nextSize = size / 2;
    const next = new Uint32Array(nextSize * nextSize);
    for (let y = 0; y < size; y += 2) {
      for (let x = 0; x < size; x += 2) {
        const offset = y * size + x;
        let r = 0;
        let g = 0;
        let b = 0;
        for (const i of [offset, offset + 1, offset + size, offset + size + 1]) {
          const p = pixels[i];
          const unit = units[p >>> 27] / 4;
          r += (p & 511) * unit;
          g += ((p >>> 9) & 511) * unit;
          b += ((p >>> 18) & 511) * unit;
        }
        next[y / 2 * nextSize + x / 2] = rgb9e5(r, g, b);
      }
    }
    levels.push(next);
    pixels = next;
    size = nextSize;
  }
  return levels;
}

// A reversible byte-plane delta filter improves gzip's ratio on native HDR tiers.
function deltaBytes(raw) {
  const texels = raw.length / 4;
  const filtered = Buffer.allocUnsafe(raw.length);
  for (let channel = 0; channel < 4; channel++) {
    let previous = 0;
    for (let i = 0; i < texels; i++) {
      const byte = raw[i * 4 + channel];
      filtered[channel * texels + i] = byte - previous;
      previous = byte;
    }
  }
  return filtered;
}

async function packExr(file, expectedSize, nativeOnly = false) {
  const input = join(source, file);
  const sourceBytes = await readFile(input);
  const exr = loader.parse(sourceBytes.buffer.slice(sourceBytes.byteOffset, sourceBytes.byteOffset + sourceBytes.byteLength));
  const size = exr.width;
  if (size !== expectedSize || exr.height !== size || size > 8192 || (size & (size - 1))) {
    throw Error('Unsupported bake dimensions for ' + file);
  }
  const pixels = new Uint32Array(size * size);
  for (let i = 0; i < pixels.length; i++) {
    const p = i * 4;
    pixels[i] = rgb9e5(half[exr.data[p]], half[exr.data[p + 1]], half[exr.data[p + 2]]);
  }
  const chain = mipChain(pixels, size);
  const tiers = [];
  for (let start = nativeOnly ? 0 : chain.length - 1; start >= 0; start--) {
    const width = size >> start;
    if (width < 512 && width !== size) continue;
    const payload = chain.slice(start);
    let offset = 0;
    const levels = payload.map((data, index) => {
      const level = { size: width >> index, offset, bytes: data.byteLength };
      offset += data.byteLength;
      return level;
    });
    const filename = basename(file, '.exr') + '-' + width + '.bin.gz';
    const raw = Buffer.concat(payload.map(data => Buffer.from(data.buffer)));
    const layout = raw.length >= 4 * 1024 * 1024 ? 'byte-delta' : undefined;
    const compressed = gzipSync(layout ? deltaBytes(raw) : raw, { level: 5 });
    await writeFile(join(output, filename), compressed);
    tiers.push({ size: width, file: filename, bytes: compressed.length, levels, layout });
  }
  await copyFile(input, join(output, 'reference', file));
  return { tiers, reference: { file: 'reference/' + file, bytes: sourceBytes.length, size } };
}

if (mode === '--native-wall') {
  const index = join(output, 'manifest.json');
  const manifest = JSON.parse(await readFile(index, 'utf8'));
  const night = manifest.objects.front_wall.states.night;
  const { tiers, reference } = await packExr('wall_night_denoised.exr', 4096, true);
  night.reference = reference;
  night.tiers = [...night.tiers.filter(tier => tier.size < reference.size), ...tiers];
  await writeFile(index, JSON.stringify(manifest));
  console.log('Native denoised wall encoded:', tiers[0].bytes, 'bytes');
} else {
  const manifest = JSON.parse(await readFile(join(source, 'lightmap_manifest.json'), 'utf8'));
  if (!manifest.complete || manifest.architecture !== 'fully_baked_combined') throw Error('Incomplete combined bake');
  const result = { version: 1, objects: {} };
  let bytes = 0;
  for (const [name, object] of Object.entries(manifest.objects)) {
    const states = {};
    for (const [state, file] of Object.entries(object.textures)) {
      const packed = await packExr(file, object.resolution);
      bytes += packed.tiers.reduce((sum, tier) => sum + tier.bytes, 0);
      states[state] = packed;
    }
    result.objects[name] = { uv: object.uv_index, states, shared: !states.day };
  }
  await writeFile(join(output, 'manifest.json'), JSON.stringify(result));
  console.log(Object.keys(result.objects).length, 'objects packed;', bytes, 'tier payload bytes.');
}
