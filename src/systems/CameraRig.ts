import { Box3, Euler, MathUtils, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { gsap } from 'gsap';
import { cameraConfig } from '../config/camera.config';
import { findNode } from '../core/scene';
import type { CameraPoseConfig, NavGroup, PageConfig, SceneModel } from '../types';

interface ResolvedPose extends CameraPoseConfig {
  source: 'glb' | 'fallback';
}

interface FocusState {
  page: PageConfig;
  target: Vector3;
  direction: Vector3;
  up: Vector3;
  fov: number;
  margin: number;
}

export class CameraRig {
  readonly camera: PerspectiveCamera;
  private readonly model: SceneModel;
  private readonly homePose: ResolvedPose;
  private readonly homeBasePosition = new Vector3();
  private readonly homePosition = new Vector3();
  private readonly homeQuaternion = new Quaternion();
  private readonly homeForward = new Vector3();
  private readonly homeRight = new Vector3();
  private readonly homeUp = new Vector3();
  private readonly homeLookTarget = new Vector3();
  private readonly homeFitBox = new Box3();
  private readonly homeFov: number;

  private readonly driftPos = new Vector3();
  private readonly driftQuat = new Quaternion();
  private readonly euler = new Euler();
  private readonly pointer = new Vector3();
  private readonly pointerTarget = new Vector3();
  private readonly lookQuat = new Quaternion();
  private readonly lookMatrix = new Matrix4();
  private readonly tmpQuat = new Quaternion();
  private readonly tmpVec = new Vector3();
  private readonly tmpVec2 = new Vector3();
  private readonly targetPos = new Vector3();
  private readonly targetQuat = new Quaternion();
  private readonly fitBox = new Box3();

  private mode: 'idle' | 'focus' | 'focusing' | 'returning' = 'idle';
  private hovered: NavGroup | null = null;
  private hoverTarget = 0;
  private hoverWeight = 0;
  private elapsed = 0;
  private reduced = false;
  private tween: gsap.core.Tween | null = null;
  private tweenCancel: (() => void) | null = null;
  private hoverTween: gsap.core.Tween | null = null;
  private focusState: FocusState | null = null;
  private pendingRefit = false;
  private aspect = 1;
  private returnResolve: (() => void) | null = null;

  constructor(model: SceneModel, aspect: number) {
    this.model = model;
    this.aspect = Math.max(0.2, aspect);
    this.camera = new PerspectiveCamera(22.9, this.aspect, 0.05, 120);
    this.homePose = this.resolvePose(cameraConfig.homeCamera, cameraConfig.homeFallback);
    this.homeBasePosition.fromArray(this.homePose.position);
    this.homeQuaternion.fromArray(this.homePose.quaternion).normalize();
    this.homeFov = MathUtils.clamp(this.homePose.fov, cameraConfig.limits.minFov, cameraConfig.limits.maxFov);
    this.homeForward.set(0, 0, -1).applyQuaternion(this.homeQuaternion);
    this.homeRight.set(1, 0, 0).applyQuaternion(this.homeQuaternion);
    this.homeUp.set(0, 1, 0).applyQuaternion(this.homeQuaternion);
    this.homeLookTarget.copy(this.homeBasePosition).addScaledVector(this.homeForward, cameraConfig.homeLookDistance);
    this.applyHomeFraming();

    this.camera.position.copy(this.homePosition);
    this.camera.quaternion.copy(this.homeQuaternion);
    this.camera.fov = this.homeFov;
    this.camera.updateProjectionMatrix();
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  setReducedMotion(value: boolean): void {
    this.reduced = value;
    if (value) {
      this.pointer.set(0, 0, 0);
      this.pointerTarget.set(0, 0, 0);
    }
  }

  get isReducedMotion(): boolean {
    return this.reduced;
  }

  get currentMode(): CameraRig['mode'] {
    return this.mode;
  }

  get focusedPage(): PageConfig | null {
    return this.focusState?.page ?? null;
  }

  setAspect(aspect: number): void {
    this.aspect = Math.max(0.2, aspect);
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
    this.applyHomeFraming();
    if (this.mode === 'focus' && this.focusState) {
      this.applyFocusPose(this.focusState, true);
    } else if (this.mode === 'focusing') {
      this.pendingRefit = true;
    }
  }

  setPointer(clientX: number, clientY: number, width: number, height: number): void {
    if (this.reduced) {
      this.pointerTarget.set(0, 0, 0);
      return;
    }
    this.pointerTarget.set(
      MathUtils.clamp((clientX / Math.max(1, width)) * 2 - 1, -1, 1),
      MathUtils.clamp(-((clientY / Math.max(1, height)) * 2 - 1), -1, 1),
      0,
    );
  }

  clearPointer(): void {
    this.pointerTarget.set(0, 0, 0);
  }

  setHovered(group: NavGroup | null): void {
    if (group === this.hovered) return;
    this.hovered = group;
    this.hoverTarget = group && this.mode === 'idle' ? 1 : 0;
    this.hoverTween?.kill();
    this.hoverTween = null;
    if (this.mode !== 'idle') {
      this.hoverWeight = 0;
      return;
    }
    const proxy = { value: this.hoverWeight };
    const scale = this.reduced ? cameraConfig.reducedMotion.durationScale : 1;
    this.hoverTween = gsap.to(proxy, {
      value: this.hoverTarget,
      duration: Math.max(0.001, (cameraConfig.hover.durationMs / 1000) * scale),
      ease: cameraConfig.hover.easing,
      onUpdate: () => {
        this.hoverWeight = proxy.value;
      },
    });
  }

  update(delta: number, elapsed: number): void {
    this.elapsed = elapsed;
    const pointerDamping = cameraConfig.drift.damping;
    this.pointer.x = MathUtils.damp(this.pointer.x, this.pointerTarget.x, pointerDamping, delta);
    this.pointer.y = MathUtils.damp(this.pointer.y, this.pointerTarget.y, pointerDamping, delta);

    if (this.mode !== 'idle') return;

    const t = elapsed;
    const drift = cameraConfig.drift;
    const driftEnabled = !this.reduced;
    const amp = drift.positionAmplitude;
    const speed = drift.speed;

    this.driftPos.set(0, 0, 0);
    if (driftEnabled) {
      const sway = Math.sin(t * speed) * amp + Math.sin(t * speed * 0.53 + 1.3) * amp * 0.35;
      const bob = Math.cos(t * speed * 0.81 + 0.7) * amp * 0.68;
      const push = Math.sin(t * speed * 0.37 + 2.1) * amp * 0.45;
      this.driftPos.addScaledVector(this.homeRight, sway);
      this.driftPos.addScaledVector(this.homeUp, bob);
      this.driftPos.addScaledVector(this.homeForward, push);
      this.driftPos.addScaledVector(
        this.homeRight,
        this.pointer.x * drift.mouseParallax,
      );
      this.driftPos.addScaledVector(this.homeUp, this.pointer.y * drift.mouseParallax);
    }

    this.tmpVec.copy(this.homePosition).add(this.driftPos);

    if (driftEnabled) {
      const yaw = Math.sin(t * speed * 0.43 + 0.2) * MathUtils.degToRad(drift.rotationAmplitudeDeg);
      const pitch = Math.cos(t * speed * 0.57 + 1.1) * MathUtils.degToRad(drift.rotationAmplitudeDeg) * 0.6;
      this.euler.set(pitch + this.pointer.y * 0.006, yaw + this.pointer.x * 0.008, 0, 'YXZ');
      this.driftQuat.copy(this.homeQuaternion).multiply(this.tmpQuat.setFromEuler(this.euler));
    } else {
      this.driftQuat.copy(this.homeQuaternion);
    }

    if (this.hovered && this.hoverWeight > 0.0005) {
      const reducedScale = this.reduced ? cameraConfig.hover.reducedMotionScale : 1;
      const weight = this.hoverWeight * reducedScale;
      const center = this.hovered.box.getCenter(this.tmpVec2);
      // Tiny dolly toward the object.
      this.tmpVec2.sub(this.tmpVec);
      const distance = this.tmpVec2.length();
      if (distance > 0.001) {
        this.tmpVec.addScaledVector(this.tmpVec2.normalize(), cameraConfig.hover.zoomStrength * weight);
      }
      // Look target slides toward the object centre.
      this.targetPos.copy(this.homeLookTarget).lerp(center, cameraConfig.hover.panStrength * weight);
      this.lookMatrix.lookAt(this.tmpVec, this.targetPos, this.homeUp);
      this.lookQuat.setFromRotationMatrix(this.lookMatrix);
      this.driftQuat.slerp(this.lookQuat, Math.min(1, weight * 0.82));
    }

    this.camera.position.copy(this.tmpVec);
    this.camera.quaternion.copy(this.driftQuat);
    if (this.camera.fov !== this.homeFov) {
      this.camera.fov = this.homeFov;
      this.camera.updateProjectionMatrix();
    }
  }

  focusPage(page: PageConfig): Promise<void> {
    const group = this.model.nav.get(page.id);
    const pose = this.resolvePose(page.focusCamera, (cameraConfig.focusFallbacks as Record<string, CameraPoseConfig>)[page.focusCamera] ?? cameraConfig.homeFallback);
    const focusObject =
      (page.focusObjectName ? this.model.byName.get(page.focusObjectName) ?? findNode(this.model.root, page.focusObjectName) : null) ??
      group?.root ??
      null;
    if (!focusObject || !group) {
      console.warn(`[camera] Cannot focus "${page.id}": missing object or NAV group.`);
      return Promise.resolve();
    }
    focusObject.updateMatrixWorld(true);
    const box = this.fitBox.setFromObject(focusObject);
    if (box.isEmpty()) box.copy(group.box);
    const target = box.getCenter(new Vector3());
    if (page.focusOffset) target.add(new Vector3().fromArray(page.focusOffset));
    const camPos = new Vector3().fromArray(pose.position);
    const direction = camPos.sub(target);
    if (direction.lengthSq() < 1e-8) direction.set(1, 0, 0);
    direction.normalize();
    const camQuat = new Quaternion().fromArray(pose.quaternion).normalize();
    const up = new Vector3(0, 1, 0).applyQuaternion(camQuat);
    const fov = MathUtils.clamp(pose.fov, cameraConfig.limits.minFov, cameraConfig.limits.maxFov);
    const margin = page.focusMargin ?? cameraConfig.focus.fitMargin;
    this.focusState = { page, target, direction, up, fov, margin };
    this.hovered = null;
    this.hoverTarget = 0;
    this.hoverTween?.kill();
    this.hoverTween = null;
    this.hoverWeight = 0;
    this.mode = 'focusing';
    this.applyFocusPose(this.focusState, false);
    return new Promise((resolve) => {
      this.animateTo(this.targetPos, this.targetQuat, this.focusState!.fov, this.focusDuration(), cameraConfig.focus.easing, () => {
        this.mode = 'focus';
        if (this.pendingRefit && this.focusState) {
          this.pendingRefit = false;
          this.applyFocusPose(this.focusState, true);
        }
        resolve();
      }, () => {
        this.mode = 'idle';
        resolve();
      });
    });
  }

  returnHome(): Promise<void> {
    if (this.mode === 'idle' && !this.tween) return Promise.resolve();
    this.mode = 'returning';
    this.hovered = null;
    this.hoverTarget = 0;
    this.hoverTween?.kill();
    this.hoverTween = null;
    this.hoverWeight = 0;
    this.focusState = null;
    this.targetPos.copy(this.homePosition);
    this.targetQuat.copy(this.homeQuaternion);
    // Aim at the resting look target so we arrive at the same framing as idle.
    this.lookMatrix.lookAt(this.homePosition, this.homeLookTarget, this.homeUp);
    this.targetQuat.setFromRotationMatrix(this.lookMatrix);
    return new Promise((resolve) => {
      this.returnResolve = resolve;
      this.animateTo(this.targetPos, this.targetQuat, this.homeFov, this.duration(cameraConfig.focus.homeDurationMs), 'power2.inOut', () => {
        this.mode = 'idle';
        this.returnResolve?.();
        this.returnResolve = null;
        resolve();
      }, () => resolve());
    });
  }

  snapHome(): void {
    this.killTween();
    this.mode = 'idle';
    this.focusState = null;
    this.hovered = null;
    this.hoverTarget = 0;
    this.hoverTween?.kill();
    this.hoverTween = null;
    this.hoverWeight = 0;
    this.camera.position.copy(this.homePosition);
    this.camera.quaternion.copy(this.homeQuaternion);
    this.camera.fov = this.homeFov;
    this.camera.updateProjectionMatrix();
  }

  /** Compute a focus pose for the current aspect ratio and (optionally) apply it. */
  private applyFocusPose(state: FocusState, apply: boolean): void {
    const tanV = Math.tan(MathUtils.degToRad(state.fov) * 0.5);
    const tanH = tanV * this.aspect;
    const forward = this.tmpVec.copy(state.direction).negate();
    const right = this.tmpVec2.crossVectors(forward, state.up).normalize();
    const up = new Vector3().crossVectors(right, forward).normalize();
    const corners = [
      [0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1],
      [1, 1, 0], [1, 0, 1], [0, 1, 1], [1, 1, 1],
    ] as const;
    const box = this.fitBox;
    const target = state.target;
    let distance = 0;
    const corner = new Vector3();
    for (const [ix, iy, iz] of corners) {
      corner.set(
        ix ? box.max.x : box.min.x,
        iy ? box.max.y : box.min.y,
        iz ? box.max.z : box.min.z,
      ).sub(target);
      const towardCamera = corner.dot(state.direction);
      const x = Math.abs(corner.dot(right));
      const y = Math.abs(corner.dot(up));
      distance = Math.max(
        distance,
        towardCamera + (y * state.margin) / tanV,
        towardCamera + (x * state.margin) / tanH,
      );
    }
    distance = MathUtils.clamp(
      distance + cameraConfig.focus.hudPadding,
      cameraConfig.focus.minDistance,
      cameraConfig.focus.maxDistance,
    );
    this.targetPos.copy(target).addScaledVector(state.direction, distance);
    this.lookMatrix.lookAt(this.targetPos, target, up);
    this.targetQuat.setFromRotationMatrix(this.lookMatrix);
    if (apply) {
      this.camera.position.copy(this.targetPos);
      this.camera.quaternion.copy(this.targetQuat);
      if (this.camera.fov !== state.fov) {
        this.camera.fov = state.fov;
        this.camera.updateProjectionMatrix();
      }
    }
  }

  /** Pull the resting camera back only when the NAV_ extent would leave the frame. */
  private applyHomeFraming(): void {
    this.homePosition.copy(this.homeBasePosition);
    if (!cameraConfig.home.fitToNav || this.model.nav.size === 0) return;
    this.homeFitBox.makeEmpty();
    for (const group of this.model.nav.values()) this.homeFitBox.union(group.box);
    if (this.homeFitBox.isEmpty()) return;
    const tanV = Math.tan(MathUtils.degToRad(this.homeFov) * 0.5);
    const tanH = tanV * this.aspect;
    const margin = cameraConfig.home.fitMargin;
    const d0 = cameraConfig.homeLookDistance;
    let distance = d0;
    const corner = new Vector3();
    for (let i = 0; i < 8; i++) {
      corner.set(
        i & 1 ? this.homeFitBox.max.x : this.homeFitBox.min.x,
        i & 2 ? this.homeFitBox.max.y : this.homeFitBox.min.y,
        i & 4 ? this.homeFitBox.max.z : this.homeFitBox.min.z,
      ).sub(this.homeLookTarget);
      const towardCamera = corner.dot(this.homeForward);
      const x = Math.abs(corner.dot(this.homeRight));
      const y = Math.abs(corner.dot(this.homeUp));
      distance = Math.max(
        distance,
        (margin * x) / tanH - towardCamera,
        (margin * y) / tanV - towardCamera,
      );
    }
    distance = MathUtils.clamp(distance, d0, cameraConfig.home.maxDistance);
    this.homePosition.copy(this.homeLookTarget).addScaledVector(this.homeForward, -distance);
  }

  private duration(ms: number): number {
    const scale = this.reduced ? cameraConfig.reducedMotion.durationScale : 1;
    return Math.max(0.001, (ms / 1000) * scale);
  }

  private focusDuration(): number {
    return this.duration(cameraConfig.focus.durationMs);
  }

  private animateTo(
    position: Vector3,
    quaternion: Quaternion,
    fov: number,
    duration: number,
    ease: string,
    onComplete: () => void,
    onCancel: () => void,
  ): void {
    this.killTween();
    const startPos = this.camera.position.clone();
    const startQuat = this.camera.quaternion.clone();
    const startFov = this.camera.fov;
    const proxy = { t: 0 };
    this.tweenCancel = onCancel;
    this.tween = gsap.to(proxy, {
      t: 1,
      duration,
      ease,
      onUpdate: () => {
        this.camera.position.lerpVectors(startPos, position, proxy.t);
        this.tmpQuat.slerpQuaternions(startQuat, quaternion, proxy.t);
        this.camera.quaternion.copy(this.tmpQuat);
        const f = MathUtils.lerp(startFov, fov, proxy.t);
        if (Math.abs(this.camera.fov - f) > 0.0001) {
          this.camera.fov = f;
          this.camera.updateProjectionMatrix();
        }
      },
      onComplete: () => {
        this.tween = null;
        this.tweenCancel = null;
        this.camera.position.copy(position);
        this.camera.quaternion.copy(quaternion);
        this.camera.fov = fov;
        this.camera.updateProjectionMatrix();
        onComplete();
      },
    });
  }

  private killTween(): void {
    const cancel = this.tweenCancel;
    this.tweenCancel = null;
    if (this.tween) {
      this.tween.kill();
      this.tween = null;
    }
    cancel?.();
  }

  private resolvePose(name: string, fallback: CameraPoseConfig): ResolvedPose {
    const direct = this.model.cameras.get(name);
    if (direct) {
      direct.updateMatrixWorld(true);
      const position = direct.getWorldPosition(new Vector3());
      const quaternion = direct.getWorldQuaternion(new Quaternion());
      return {
        position: [position.x, position.y, position.z],
        quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w],
        fov: direct.fov,
        source: 'glb',
      };
    }
    const aliases = cameraConfig.cameraAliases[name] ?? [];
    for (const alias of aliases) {
      const aliased = this.model.cameras.get(alias);
      if (aliased) {
        aliased.updateMatrixWorld(true);
        const position = aliased.getWorldPosition(new Vector3());
        const quaternion = aliased.getWorldQuaternion(new Quaternion());
        console.info(`[camera] "${name}" resolved via alias "${alias}".`);
        return {
          position: [position.x, position.y, position.z],
          quaternion: [quaternion.x, quaternion.y, quaternion.z, quaternion.w],
          fov: aliased.fov,
          source: 'glb',
        };
      }
    }
    return { ...fallback, source: 'fallback' };
  }

  get elapsedTime(): number {
    return this.elapsed;
  }

  get homeSource(): 'glb' | 'fallback' {
    return this.homePose.source;
  }

  get homeCameraPose(): CameraPoseConfig {
    return this.homePose;
  }

  dispose(): void {
    this.killTween();
    this.hoverTween?.kill();
    this.returnResolve?.();
    this.returnResolve = null;
  }
}
