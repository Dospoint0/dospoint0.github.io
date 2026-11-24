/**
 * Asset build helper.
 *
 * Reads the original Blender export and writes a web-sized GLB:
 *   - strips normal / ORM / clearcoat textures (all lighting is baked)
 *   - keeps only the base-color map per material
 *   - resizes maps and re-encodes them as WebP
 *   - drops vertex normals/tangents and unused data
 *   - applies Meshopt compression (decoded at runtime by MeshoptDecoder)
 *
 * Usage:
 *   SOURCE_GLB=/path/to/home.glb npm run assets
 *   SOURCE_GLB=... TEXTURE_SIZE=2048 npm run assets
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { stat, mkdir } from 'node:fs/promises';
import path from 'node:path';

const SOURCE = process.env.SOURCE_GLB || '/home/nlohani/blender/home.glb';
const OUT = process.env.OUT_GLB || 'public/models/home.glb';
const TEXTURE_SIZE = Number(process.env.TEXTURE_SIZE || 1024);
const QUALITY = Number(process.env.TEXTURE_QUALITY || 82);

await MeshoptEncoder.ready;

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
console.log(`[assets] reading ${SOURCE}`);
const doc = await io.read(SOURCE);
const root = doc.getRoot();

// 1. Strip everything that is not needed by an unlit baked-material renderer.
for (const material of root.listMaterials()) {
  const name = material.getName();
  material.setNormalTexture(null);
  material.setOcclusionTexture(null);
  material.setEmissiveTexture(null);
  material.setMetallicRoughnessTexture(null);
  // Clearcoat / specular / ior only make sense with lighting.
  for (const ext of material.listExtensions()) {
    if (/clearcoat|specular|ior|transmission|sheen|iridescence/i.test(ext.extensionName)) {
      material.setExtension(ext.extensionName, null);
    }
  }
  // Glass is replaced with a simple transparent material at runtime.
  if (/glass/i.test(name)) {
    material.setBaseColorTexture(null);
    material.setBaseColorFactor([1, 1, 1, 0.3]);
    material.setAlphaMode('BLEND');
    material.setDoubleSided(true);
  }
  material.setMetallicFactor(0);
  material.setRoughnessFactor(1);
}

// 2. Drop vertex attributes the unlit pipeline never reads.
for (const mesh of root.listMeshes()) {
  for (const prim of mesh.listPrimitives()) {
    for (const semantic of ['NORMAL', 'TANGENT', 'COLOR_0']) {
      if (prim.getAttribute(semantic)) prim.setAttribute(semantic, null);
    }
  }
}

await doc.transform(
  prune({ keepAttributes: true }),
  dedup(),
  weld(),
  textureCompress({
    encoder: sharp,
    targetFormat: 'webp',
    resize: [TEXTURE_SIZE, TEXTURE_SIZE],
    quality: QUALITY,
    slots: /baseColorTexture/,
  }),
  meshopt({ encoder: MeshoptEncoder, level: 'high' }),
);

await mkdir(path.dirname(OUT), { recursive: true });
await io.write(OUT, doc);
const { size } = await stat(OUT);
console.log(`[assets] wrote ${OUT} (${(size / 1e6).toFixed(2)} MB)`);
