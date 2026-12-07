import { Matrix4, PerspectiveCamera, Vector3, Vector4 } from 'three';

interface CameraRecord {
  matrix_world: number[][];
  projection_matrix: number[][];
  lens_mm: number;
  clip_start: number;
  clip_end: number;
}

export interface ProjectionMetadata {
  master: string;
  width: number;
  height: number;
  cameras: Record<string, CameraRecord>;
}

const blenderToGltf = new Matrix4().set(
  1, 0, 0, 0,
  0, 0, 1, 0,
  0, -1, 0, 0,
  0, 0, 0, 1,
);

function fromRows(rows: number[][], label: string) {
  if (!Array.isArray(rows) || rows.length !== 4 || rows.some((row) =>
    !Array.isArray(row) || row.length !== 4 || !row.every(Number.isFinite))) {
    throw new Error(`Invalid camera matrix: ${label}`);
  }
  return new Matrix4().set(...rows.flat() as Parameters<Matrix4['set']>);
}

export function readCameras(metadata: ProjectionMetadata) {
  const aspect = metadata.width / metadata.height;
  if (!Number.isFinite(aspect) || aspect <= 0) throw new Error('Invalid master image aspect');
  const cameras = new Map<string, PerspectiveCamera>();
  for (const [name, record] of Object.entries(metadata.cameras)) {
    const projection = fromRows(record.projection_matrix, `${name} projection`);
    const fov = 2 * Math.atan(1 / projection.elements[5]) * 180 / Math.PI;
    const camera = new PerspectiveCamera(fov, aspect, record.clip_start, record.clip_end);
    camera.name = name;
    // Convert the WORLD basis only. Camera local -Z/+Y already matches Three.js.
    const world = fromRows(record.matrix_world, `${name} world`).premultiply(blenderToGltf);
    world.decompose(camera.position, camera.quaternion, new Vector3());
    camera.quaternion.normalize();
    camera.updateMatrixWorld(true);
    // Use the supplied projection verbatim, not one rebuilt from lens_mm.
    camera.projectionMatrix.copy(projection);
    camera.projectionMatrixInverse.copy(projection).invert();
    cameras.set(name, camera);
  }
  const master = cameras.get(metadata.master);
  if (!master) throw new Error('Master camera missing from camera.json');
  for (const camera of cameras.values()) {
    if (camera.position.distanceTo(master.position) > 1e-6) {
      throw new Error(`${camera.name} does not share the master camera origin`);
    }
  }
  return { aspect, master, cameras };
}

/** Maps (current NDC x, y, 1, 1) to a homogeneous master clip coordinate. */
export function currentToMaster(master: PerspectiveCamera, current: PerspectiveCamera) {
  const masterInverseRotation = new Matrix4().extractRotation(master.matrixWorld).transpose();
  const currentRotation = new Matrix4().extractRotation(current.matrixWorld);
  return new Matrix4().copy(master.projectionMatrix)
    .multiply(masterInverseRotation)
    .multiply(currentRotation)
    .multiply(current.projectionMatrixInverse);
}

/** Positive clip W plus in-bounds corners imply coverage of the entire rectangle. */
export function masterCoverage(transform: Matrix4) {
  const point = new Vector4();
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
  for (const x of [-1, 1]) {
    for (const y of [-1, 1]) {
      point.set(x, y, 1, 1).applyMatrix4(transform);
      if (point.w <= 0) return null;
      const u = 0.5 + 0.5 * point.x / point.w;
      const v = 0.5 + 0.5 * point.y / point.w;
      minU = Math.min(minU, u);
      minV = Math.min(minV, v);
      maxU = Math.max(maxU, u);
      maxV = Math.max(maxV, v);
    }
  }
  return { minU, minV, maxU, maxV, margin: Math.min(minU, minV, 1 - maxU, 1 - maxV) };
}
