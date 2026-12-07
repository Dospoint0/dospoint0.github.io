import { Box2, MathUtils, Vector2, Vector3, Vector4, type Mesh, type PerspectiveCamera } from 'three';
import { currentToMaster, masterCoverage } from './cameras';

export const terminalCameraName = 'CAM_terminal';
const clipPadding = 1e-6;
const corners = [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const;

function worldVertices(screen: Mesh) {
  screen.updateWorldMatrix(true, false);
  const position = screen.geometry.getAttribute('position');
  if (!position?.count) throw new Error('The terminal screen has no vertices');
  return Array.from({ length: position.count }, (_, index) =>
    new Vector3().fromBufferAttribute(position, index).applyMatrix4(screen.matrixWorld));
}

/** Fit the whole curved screen, including the rounded corners, without moving the master origin.
 * At fixed aim and aspect, screen coordinates scale with 1/tan(fov/2); each master clip
 * half-space at each view corner is affine in tan(fov/2). This yields both FOV bounds directly. */
export function deriveTerminalCamera(master: PerspectiveCamera, screen: Mesh, preferredScreenFill = .74) {
  if (!(preferredScreenFill > 0 && preferredScreenFill < 1)) throw new Error('Invalid terminal screen fill');
  master.updateWorldMatrix(true, false);
  const vertices = worldVertices(screen);
  const masterBounds = new Box2();
  for (const vertex of vertices) {
    const p = vertex.clone().project(master);
    if (Math.abs(p.z) > 1) throw new Error('The terminal screen is outside the master depth range');
    masterBounds.expandByPoint(new Vector2(p.x, p.y));
  }
  const aim = masterBounds.getCenter(new Vector2());
  const camera = master.clone();
  camera.name = terminalCameraName;
  camera.position.setFromMatrixPosition(master.matrixWorld);
  camera.up.setFromMatrixColumn(master.matrixWorld, 1).normalize();
  camera.lookAt(new Vector3(aim.x, aim.y, 0).unproject(master));
  camera.aspect = master.projectionMatrix.elements[5] / master.projectionMatrix.elements[0];
  camera.zoom = 1;
  camera.filmOffset = 0;
  camera.fov = 90; // Reference lens: tan(fov/2) = 1.
  camera.clearViewOffset();
  camera.updateMatrixWorld(true);

  let fitHalfY = 0;
  for (const vertex of vertices) {
    const p = vertex.clone().project(camera);
    fitHalfY = Math.max(fitHalfY, Math.abs(p.x), Math.abs(p.y));
  }
  const unitTransform = currentToMaster(master, camera);
  const clip = (x: number, y: number) => new Vector4(x, y, 1, 1).applyMatrix4(unitTransform);
  const limits = ({ x, y, w }: Vector4) => {
    const paddedW = w * (1 - 2 * clipPadding);
    return [w, paddedW + x, paddedW - x, paddedW + y, paddedW - y];
  };
  const center = limits(clip(0, 0));
  if (center.some((v) => v <= 0)) throw new Error('The terminal aim is outside the master frame');
  let maxHalfY = Infinity;
  for (const [x, y] of corners) {
    limits(clip(x, y)).forEach((value, i) => {
      const slope = value - center[i];
      if (slope < 0) maxHalfY = Math.min(maxHalfY, -center[i] / slope);
    });
  }
  const halfY = Math.min(fitHalfY / preferredScreenFill, maxHalfY);
  if (!Number.isFinite(halfY) || halfY < fitHalfY || halfY <= 0) {
    throw new Error('The entire terminal screen cannot fit inside a covered close-up');
  }
  camera.fov = MathUtils.radToDeg(2 * Math.atan(halfY));
  camera.updateProjectionMatrix();
  const coverage = masterCoverage(currentToMaster(master, camera));
  if (!coverage || coverage.margin < 0) throw new Error('The terminal close-up exceeds the master frame');
  const screenBounds = new Box2();
  for (const vertex of vertices) {
    const p = vertex.clone().project(camera);
    screenBounds.expandByPoint(new Vector2(p.x, p.y));
  }
  return { camera, coverage, screenBounds };
}
