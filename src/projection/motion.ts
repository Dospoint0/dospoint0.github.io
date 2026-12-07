import { Euler, Matrix4, PerspectiveCamera, Quaternion, Vector2, Vector4 } from 'three';
import { currentToMaster, masterCoverage } from './cameras';

const durationMs = 760;
const coverageTolerance = 1e-9;
const pointerLimit = 0.025;
const corners = [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const;

/** For a centered perspective lens, a zoom k divides each corner's offset from the center ray by k.
 * Find the smallest k satisfying the four homogeneous clip half-spaces at every corner. */
function fitZoom(transform: Matrix4) {
  const center = new Vector4(0, 0, 1, 1).applyMatrix4(transform);
  const bound = (p: Vector4) => [p.w + p.x, p.w - p.x, p.w + p.y, p.w - p.y];
  const clearance = bound(center);
  if (center.w <= 0 || clearance.some((d) => d <= 0)) throw new Error('Camera aim is outside the master image');
  const corner = new Vector4();
  let zoom = 1;
  for (const [x, y] of corners) {
    const edges = bound(corner.set(x, y, 1, 1).applyMatrix4(transform));
    for (let i = 0; i < edges.length; i++) {
      if (edges[i] < 0) zoom = Math.max(zoom, 1 - edges[i] / clearance[i]);
    }
  }
  // A tiny margin accounts for float32 uniform precision when a fitted ray is on the edge.
  return zoom * (1 + 1e-6);
}

function isCovered(coverage: ReturnType<typeof masterCoverage>) {
  return coverage && coverage.margin >= -coverageTolerance;
}

export class ProjectionMotion {
  readonly camera: PerspectiveCamera;
  transform: Matrix4;
  coverage: NonNullable<ReturnType<typeof masterCoverage>>;
  private goal: PerspectiveCamera;
  private start: number | null = null;
  private readonly startRotation = new Quaternion();
  private readonly startProjection = new Matrix4();
  private readonly pointer = new Vector2();
  private readonly targetPointer = new Vector2();
  private readonly localRotation = new Quaternion();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');

  constructor(private readonly master: PerspectiveCamera, private readonly authored: ReadonlyMap<string, PerspectiveCamera>) {
    this.goal = master;
    this.camera = master.clone();
    this.transform = currentToMaster(master, this.camera);
    this.coverage = this.requireCoverage();
    for (const pose of authored.values()) {
      if (!isCovered(masterCoverage(currentToMaster(master, pose)))) {
        throw new Error(`${pose.name} is outside the master image`);
      }
    }
  }

  get destination() { return this.goal.name; }
  get moving() { return this.start !== null; }

  setPointer(x: number, y: number) {
    this.targetPointer.set(Math.max(-1, Math.min(1, x)), Math.max(-1, Math.min(1, y)));
  }

  goTo(name: string, now: number, instant = false) {
    const goal = this.authored.get(name);
    if (!goal || (goal === this.goal && !instant)) return;
    // Retarget from the pose actually drawn, including any coverage correction or pointer offset.
    this.startRotation.copy(this.camera.quaternion);
    this.startProjection.copy(this.camera.projectionMatrix);
    this.goal = goal;
    this.camera.name = goal.name;
    this.pointer.set(0, 0);
    this.start = now;
    if (instant) this.arrive();
  }

  private requireCoverage() {
    const coverage = masterCoverage(this.transform);
    if (!coverage || coverage.margin < -coverageTolerance) throw new Error('Projection camera has invalid coverage');
    return coverage;
  }

  private updateTransform() {
    this.camera.fov = Math.atan(1 / this.camera.projectionMatrix.elements[5]) * 360 / Math.PI;
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.camera.updateMatrixWorld(true);
    this.transform = currentToMaster(this.master, this.camera);
    return masterCoverage(this.transform);
  }

  private arrive() {
    this.start = null;
    this.camera.quaternion.copy(this.goal.quaternion);
    this.camera.projectionMatrix.copy(this.goal.projectionMatrix);
    this.updateTransform();
    this.coverage = this.requireCoverage();
  }

  /** Returns true if the view was updated. Times are in milliseconds (RAF clock). */
  step(now: number, delta: number, reducedMotion = false) {
    if (this.start !== null) {
      const t = Math.max(0, Math.min(1, (now - this.start) / durationMs));
      if (reducedMotion || t === 1) this.arrive();
      else {
        const ease = t * t * (3 - 2 * t);
        this.camera.quaternion.copy(this.startRotation).slerp(this.goal.quaternion, ease);
        const matrix = this.camera.projectionMatrix.copy(this.startProjection);
        // With a fixed sensor and frame aspect, both diagonal projection terms scale with focal length.
        for (const i of [0, 5]) matrix.elements[i] += (this.goal.projectionMatrix.elements[i] - matrix.elements[i]) * ease;
        if (!isCovered(this.updateTransform())) {
          const zoom = fitZoom(this.transform);
          matrix.elements[0] *= zoom;
          matrix.elements[5] *= zoom;
          this.updateTransform();
        }
        this.coverage = this.requireCoverage();
      }
      return true;
    }

    const remaining = this.pointer.distanceToSquared(this.targetPointer);
    if ((!reducedMotion && remaining === 0) || (reducedMotion && this.pointer.lengthSq() === 0)) return false;
    if (reducedMotion) this.pointer.set(0, 0);
    else if (remaining < 1e-8) this.pointer.copy(this.targetPointer);
    else this.pointer.lerp(this.targetPointer, 1 - Math.exp(-delta * 0.014));
    this.aimPointer(1);
    if (!isCovered(this.updateTransform())) {
      // Keep the current focal length at rest; roll back just the local yaw/pitch.
      let low = 0, high = 1;
      for (let i = 0; i < 14; i++) {
        const scale = (low + high) * 0.5;
        this.aimPointer(scale);
        if (isCovered(this.updateTransform())) low = scale;
        else high = scale;
      }
      this.aimPointer(low);
      this.updateTransform();
    }
    this.coverage = this.requireCoverage();
    return true;
  }

  private aimPointer(scale: number) {
    this.euler.set(this.pointer.y * scale * pointerLimit, -this.pointer.x * scale * pointerLimit, 0, 'YXZ');
    this.camera.quaternion.copy(this.goal.quaternion).multiply(this.localRotation.setFromEuler(this.euler));
  }
}
