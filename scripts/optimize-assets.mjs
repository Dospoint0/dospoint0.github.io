// Prepare the two approved exports. Binary geometry, images and Blender sources
// are read-only. "npm run assets" also validates the low/high binding contract.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

async function readGlb(path) {
  const bytes = await readFile(path);
  assert.equal(bytes.toString('ascii', 0, 4), 'glTF');
  assert.equal(bytes.readUInt32LE(4), 2);
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  const jsonEnd = 20 + bytes.readUInt32LE(12);
  assert.equal(bytes.toString('ascii', jsonEnd + 4, jsonEnd + 7), 'BIN');
  const json = JSON.parse(bytes.subarray(20, jsonEnd).toString());
  assert.equal(new Set(json.materials.map((m) => m.name)).size, json.materials.length);
  return { json, bytes, binary: bytes.subarray(jsonEnd + 8) };
}

function imageBinding(doc, info) {
  const texture = doc.json.textures[info.index];
  const image = doc.json.images[texture.extensions.KHR_texture_basisu.source];
  assert.equal(image.mimeType, 'image/ktx2');
  const view = doc.json.bufferViews[image.bufferView];
  assert.equal(view.buffer, 0);
  const start = view.byteOffset ?? 0;
  const bytes = doc.binary.subarray(start, start + view.byteLength);
  assert.equal(bytes.length, view.byteLength);
  assert.equal(bytes.subarray(0, 12).toString('hex'), 'ab4b5458203230bb0d0a1a0a');
  return {
    bytes,
    width: bytes.readUInt32LE(20),
    height: bytes.readUInt32LE(24),
    sampler: doc.json.samplers[texture.sampler],
  };
}

const folder = process.env.ATTIC_EXPORT_DIR || join(homedir(), 'blender');
const low = await readGlb(join(folder, 'home.mixed.glb'));
const high = await readGlb(join(folder, 'home.optimized.v2.glb'));
assert(!low.json.nodes.some((node) => node.name === 'ENV_floor'));
assert.equal(low.json.extensions.KHR_lights_punctual.lights[0].intensity, 1.527890550034619);
const materials = {};
const files = new Map();
for (const material of low.json.materials) {
  const source = high.json.materials.find((m) => m.name === material.name);
  assert(source, 'Missing high-resolution material ' + material.name);
  // Every material property, extension, texture transform and UV index must
  // agree. Only the numeric texture indices can differ across exports.
  const withoutIndices = (m) => JSON.parse(JSON.stringify(m, (key, value) => (key === 'index' ? 0 : value)));
  assert.deepEqual(withoutIndices(material), withoutIndices(source));
  const bindings = {};
  for (const [container, field, slots] of [
    ['pbrMetallicRoughness', 'baseColorTexture', ['map']],
    ['', 'normalTexture', ['normalMap']],
    ['pbrMetallicRoughness', 'metallicRoughnessTexture', ['roughnessMap', 'metalnessMap']],
  ]) {
    const info = (container ? material[container] : material)?.[field];
    if (!info) continue;
    const original = imageBinding(low, info);
    const upgrade = imageBinding(high, (container ? source[container] : source)[field]);
    assert.deepEqual(original.sampler, upgrade.sampler);
    assert.equal(original.width / original.height, upgrade.width / upgrade.height);
    if (original.width === upgrade.width) {
      assert(original.bytes.equals(upgrade.bytes), 'Unexpected equal-size replacement');
      continue;
    }
    assert(upgrade.width > original.width);
    const digest = createHash('sha256').update(upgrade.bytes).digest('hex');
    const file = digest.slice(0, 24) + '.ktx2';
    files.set(file, upgrade.bytes);
    for (const slot of slots) bindings[slot] = file;
  }
  materials[material.name] = bindings;
}

const clock = materials.mantel_clock_01;
const glass = materials.mantel_clock_01_glass;
assert.notEqual(clock.map, glass.map);
assert.notEqual(clock.roughnessMap, glass.roughnessMap);
assert.equal(clock.normalMap, glass.normalMap);
assert.deepEqual(materials.desk_lamp_arm_01, materials.desk_lamp_arm_01_light);
assert.equal(materials['Material.001'].map, undefined);

for (const folder of ['public/detail', 'public/models', 'public/basis'])
  await mkdir(folder, { recursive: true });
for (const [name, bytes] of files) await writeFile(join('public/detail', name), bytes);
for (const file of ['basis_transcoder.js', 'basis_transcoder.wasm', 'README.md']) {
  await copyFile(join('node_modules/three/examples/jsm/libs/basis', file), join('public/basis', file));
}
await writeFile('public/models/home.mixed.glb', low.bytes);
await writeFile('src/core/atticTextures.json', JSON.stringify(materials, null, 2) + '\n');
console.log(
  'Validated %d materials. Copied %d distinct 2K images and %d scene bytes.',
  Object.keys(materials).length,
  files.size,
  low.bytes.length,
);
