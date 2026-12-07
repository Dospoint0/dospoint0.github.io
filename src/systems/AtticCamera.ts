import { MathUtils, PerspectiveCamera, Quaternion, Vector2, Vector3, type Object3D } from 'three';

export type ObjectId = 'wall_clock' | 'desk_lamp' | 'clipboard' | 'computer_screen' | 'radio' | 'mail' | 'calendar';

export type FocusId = Exclude<ObjectId, 'desk_lamp' | 'radio'>;

/** Analytic critically damped response. Retargeting keeps both position and velocity. */
class PoseSpring {
  velocity = 0;
  constructor(public value: number) {}
  step(goal: number, rate: number, dt: number) {
    const offset = this.value - goal;
    const slope = this.velocity + rate * offset;
    const decay = Math.exp(-rate * dt);
    this.value = goal + (offset + slope * dt) * decay;
    this.velocity = (this.velocity - rate * slope * dt) * decay;
    return this.value;
  }
}

export class AtticCamera {
  readonly camera = new PerspectiveCamera(23, 1, 0.035, 100);
  readonly pointer = new Vector2();
  focus: FocusId | null = null;
  hover: Vector3 | null = null;
  reduced = matchMedia('(prefers-reduced-motion: reduce)');
  private home: PerspectiveCamera;
  private poses = new Map<FocusId, PerspectiveCamera>();
  private position = new Vector3();
  private rotation = new Quaternion();
  private swing = new Quaternion();
  private offset = new Vector3();
  private base = new Vector3();
  private axes = [0, 0, 0, 0, 0, 0, 1, 23].map((v) => new PoseSpring(v));

  constructor(root: Object3D) {
    this.home = root.getObjectByName('CAM_home') as PerspectiveCamera;
    const cameras = {
      wall_clock: 'CAM_poster',
      clipboard: 'CAM_clipboard',
      computer_screen: 'CAM_screen',
      calendar: 'CAM_calendar',
      mail: 'CAM_mail',
    } satisfies Record<FocusId, string>;
    for (const id of Object.keys(cameras) as FocusId[]) {
      this.poses.set(id, root.getObjectByName(cameras[id]) as PerspectiveCamera);
    }
  }

  update(dt: number, initialize = false): boolean {
    const source = this.focus ? this.poses.get(this.focus)! : this.home;
    source.getWorldPosition(this.position);
    source.getWorldQuaternion(this.rotation);
    const aspect = this.camera.aspect;
    // Preserve the authored composition in landscape. Broaden the vertical
    // field on portrait screens to retain a usable horizontal field of view.
    const frameAspect = source.aspect;
    const fov = MathUtils.radToDeg(
      2 * Math.atan(Math.tan(MathUtils.degToRad(source.fov / 2)) * Math.max(1, frameAspect / aspect)),
    );
    if (!this.focus && !this.reduced.matches) {
      this.offset.set(this.pointer.x * 0.014, this.pointer.y * 0.009, 0).applyQuaternion(this.rotation);
      this.position.add(this.offset);
      if (this.hover) {
        this.base.copy(this.hover).sub(this.position);
        this.position.addScaledVector(this.base, 0.023);
        this.offset.set(0, 0, -1).applyQuaternion(this.rotation);
        const toward = this.base.normalize().lerp(this.offset, 0.935).normalize();
        this.rotation.premultiply(this.swing.setFromUnitVectors(this.offset, toward));
      }
    }
    // Use one quaternion hemisphere so interpolated components take the short arc.
    const sign = this.camera.quaternion.dot(this.rotation) < 0 ? -1 : 1;
    const goal = [
      this.position.x,
      this.position.y,
      this.position.z,
      this.rotation.x * sign,
      this.rotation.y * sign,
      this.rotation.z * sign,
      this.rotation.w * sign,
      fov,
    ];
    let settled = true;
    for (let i = 0; i < goal.length; i++) {
      const axis = this.axes[i];
      if (initialize) {
        axis.value = goal[i];
        axis.velocity = 0;
      } else axis.step(goal[i], this.reduced.matches ? 56 : 10, dt);
      if (Math.abs(axis.value - goal[i]) > 0.001 || Math.abs(axis.velocity) > 0.014) settled = false;
    }
    const [x, y, z, qx, qy, qz, qw, lens] = this.axes;
    this.camera.position.set(x.value, y.value, z.value);
    this.camera.quaternion.set(qx.value, qy.value, qz.value, qw.value).normalize();
    this.camera.fov = lens.value;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    return settled;
  }
}
