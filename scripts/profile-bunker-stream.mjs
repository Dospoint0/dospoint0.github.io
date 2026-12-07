import { readFile, writeFile } from 'node:fs/promises';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMaterialsUnlit, KHRTextureTransform } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { Box3, Matrix4, PerspectiveCamera, Vector3, Vector4 } from 'three';

const [glb, manifestFile, output] = process.argv.slice(2);
if (!glb || !manifestFile || !output) throw Error('Usage: node scripts/profile-bunker-stream.mjs <GLB> <authored manifest> <output>');
const manifest = JSON.parse(await readFile(manifestFile, 'utf8'));
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMaterialsUnlit, KHRTextureTransform])
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const root = (await io.read(glb)).getRoot();
const width = 192;
const height = 108;
const baked = root.listNodes().filter(node => node.getExtras().bakedObject);
const bounds = {};
const geometry = baked.map(node => {
  const name = node.getExtras().bakedObject;
  const uvIndex = manifest.objects[name].uv_index;
  const matrix = new Matrix4().fromArray(node.getWorldMatrix());
  const box = new Box3();
  const primitives = node.getMesh().listPrimitives().map(primitive => {
    const position = primitive.getAttribute('POSITION').getArray();
    const uv = primitive.getAttribute('TEXCOORD_' + uvIndex).getArray();
    const vertices = [];
    for (let i = 0; i < position.length; i += 3) {
      const point = new Vector3().fromArray(position, i).applyMatrix4(matrix);
      box.expandByPoint(point);
      vertices.push([point.x, point.y, point.z, uv[i / 3 * 2], uv[i / 3 * 2 + 1]]);
    }
    // The radio's opaque housing happens to use a BLEND atlas. Only genuine glass
    // is excluded from the coarse depth mask.
    const glass = primitive.getMaterial()?.getAlphaMode() === 'BLEND' &&
      /glass/i.test(name + primitive.getMaterial().getName());
    const hidden = primitive.getMaterial()?.getAlphaMode() === 'MASK' && primitive.getMaterial().getAlpha() === 0;
    return { vertices, indices: primitive.getIndices().getArray(), glass, hidden };
  });
  bounds[name] = { center: box.getCenter(new Vector3()).toArray(), radius: box.getSize(new Vector3()).length() / 2 };
  return { name, primitives };
});

function clipNear(points) {
  const polygon = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const left = a[2] + a[3];
    const right = b[2] + b[3];
    if (left >= 0) polygon.push(a);
    if ((left >= 0) !== (right >= 0)) {
      const t = left / (left - right);
      polygon.push(a.map((value, axis) => value + t * (b[axis] - value)));
    }
  }
  return polygon;
}

function projectTriangles(item, matrix) {
  const result = [];
  for (const primitive of item.primitives) {
    if (primitive.hidden) continue;
    const points = primitive.vertices.map(([x, y, z, u, v]) =>
      [...new Vector4(x, y, z, 1).applyMatrix4(matrix).toArray(), u, v]);
    for (let i = 0; i < primitive.indices.length; i += 3) {
      const p = clipNear([points[primitive.indices[i]], points[primitive.indices[i + 1]], points[primitive.indices[i + 2]]]);
      if (p.length < 3) continue;
      const screen = p.map(([x, y, z, w, u, v]) => [(1 + x / w) * width / 2, (1 + y / w) * height / 2, z / w, u, v]);
      for (let j = 2; j < screen.length; j++) result.push({ p: [screen[0], screen[j - 1], screen[j]], glass: primitive.glass });
    }
  }
  return result;
}

function raster([a, b, c], visit) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const ex = c[0] - a[0];
  const ey = c[1] - a[1];
  const area = dx * ey - dy * ex;
  if (Math.abs(area) < 0.01) return [0, 0];
  const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
  const maxX = Math.min(width - 1, Math.floor(Math.max(a[0], b[0], c[0])));
  const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
  const maxY = Math.min(height - 1, Math.floor(Math.max(a[1], b[1], c[1])));
  let visible = 0;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const px = x + .5 - a[0];
      const py = y + .5 - a[1];
      const s = (px * ey - py * ex) / area;
      const t = (dx * py - dy * px) / area;
      if (s >= 0 && t >= 0 && s + t <= 1) {
        if (visit(y * width + x, a[2] + s * (b[2] - a[2]) + t * (c[2] - a[2]))) visible++;
      }
    }
  }
  if (!visible) return [0, 0];
  // Pixels per UV unit in either screen direction. Ignore degenerate mapped
  // triangles and cap singular derivatives from slivers to the largest tier.
  const du = b[3] - a[3];
  const dv = b[4] - a[4];
  const eu = c[3] - a[3];
  const ev = c[4] - a[4];
  const uvArea = du * ev - dv * eu;
  const density = Math.abs(uvArea) < 1e-9 ? 0 : Math.min(8192, 720 / height * Math.max(
    Math.hypot(dx * ev - ex * dv, dy * ev - ey * dv),
    Math.hypot(ex * du - dx * eu, ey * du - dy * eu),
  ) / Math.abs(uvArea));
  return [visible, density];
}

const profiles = {};
for (const node of root.listNodes().filter(node => node.getCamera())) {
  const optics = node.getCamera();
  const camera = new PerspectiveCamera(optics.getYFov() * 180 / Math.PI, width / height, .035, 100);
  camera.matrixWorld.fromArray(node.getWorldMatrix());
  const viewProjection = camera.projectionMatrix.clone().multiply(camera.matrixWorld.clone().invert());
  const projected = geometry.map(item => projectTriangles(item, viewProjection));
  const depth = new Float32Array(width * height).fill(Infinity);
  for (const triangles of projected) {
    for (const { p, glass } of triangles) {
      if (glass) continue;
      raster(p, (i, z) => { depth[i] = Math.min(depth[i], z); return false; });
    }
  }
  const surfaces = {};
  for (const [i, triangles] of projected.entries()) {
    const samples = [];
    const pixels = new Set();
    for (const { p } of triangles) {
      const [count, density] = raster(p, (pixel, z) => {
        if (z > depth[pixel] + .00015) return false;
        pixels.add(pixel);
        return true;
      });
      if (count && density > 0) samples.push({ count, density });
    }
    if (!pixels.size) continue;
    samples.sort((a, b) => a.density - b.density);
    const total = samples.reduce((sum, sample) => sum + sample.count, 0);
    let percentile = total * .9;
    let demand = 0;
    for (const { count, density } of samples) {
      demand = density;
      if ((percentile -= count) <= 0) break;
    }
    surfaces[geometry[i].name] = { coverage: pixels.size / depth.length, density: Math.round(demand) };
  }
  profiles[node.getName()] = surfaces;
  console.log(node.getName(), Object.keys(surfaces).length, 'visible bake surfaces');
}
await writeFile(output, JSON.stringify({ referenceHeight: 720, bounds, profiles }));
