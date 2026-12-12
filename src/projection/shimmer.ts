import {
  AdditiveBlending, Box3, Group, MathUtils, Matrix4, Mesh, ShaderMaterial, Vector3,
  type Object3D, type PerspectiveCamera, type Side,
} from 'three';
import { navTargetMeshes } from './hover';
import { sampleProjectedLighting, type ProjectionImageUniforms } from './projectedImages';

/**
 * A soft diagonal glint sweeps one prop at a time. At home, glints rotate between
 * props; in a close-up, only the selected prop glints, faster and more often.
 */
const idleTiming = { firstDelay: [2600, 5200], gap: [3200, 7400], duration: [1250, 1750] };
const focusTiming = { firstDelay: [500, 650], gap: [700, 1150], duration: [600, 850] };
const between = ([min, max]: readonly number[]) => min + Math.random() * (max - min);

const vertexShader = /* glsl */ `
  uniform mat4 masterViewProjection;
  uniform vec3 axis;
  varying vec4 masterClip;
  varying float along;
  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.);
    masterClip = masterViewProjection * worldPosition;
    along = dot(worldPosition.xyz, axis);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }`;

const fragmentShader = /* glsl */ `
  ${sampleProjectedLighting}
  uniform vec3 range;     // band centre, half-width, envelope (0–1)
  uniform vec3 glint;
  varying vec4 masterClip;
  varying float along;
  void main() {
    if (masterClip.w <= 0. || range.z <= 0.) discard;
    float d = (along - range.x) / range.y;
    float trail = (along - range.x + 2.3 * range.y) / (.45 * range.y);
    float band = exp(-d * d) * .62 + exp(-d * d * 14.) * .38 + exp(-trail * trail) * .32;
    if (band < .004) discard;
    vec2 uv = masterClip.xy / masterClip.w * .5 + .5;
    float luma = dot(sampleProjectedLighting(clamp(uv, 0., 1.)), vec3(.2126, .7152, .0722));
    // Added directly in display space (no colour-space encode, which would inflate the faint tails).
    // Brighter on lit faces, but still a visible streak on the dark night plate.
    float response = .085 + .2 * smoothstep(.0, .4, luma);
    gl_FragColor = vec4(glint * band * response * range.z, 1.);
  }`;

interface Target {
  name: string;
  group: Group;
  range: { value: Vector3 };
  low: number;
  high: number;
}

export function makeProjectionShimmer(
  root: Object3D, master: PerspectiveCamera, home: PerspectiveCamera, images: ProjectionImageUniforms,
  invalidate: () => void, reducedMotion = false,
) {
  const group = new Group();
  group.name = 'projection-shimmer';
  // Up-and-to-the-right on screen in the home view, tilted ~28° from vertical.
  home.updateMatrixWorld(true);
  const right = new Vector3().setFromMatrixColumn(home.matrixWorld, 0);
  const up = new Vector3().setFromMatrixColumn(home.matrixWorld, 1);
  const axis = right.multiplyScalar(Math.cos(MathUtils.degToRad(62))).addScaledVector(up, Math.sin(MathUtils.degToRad(62))).normalize();
  const shared = {
    ...images,
    masterViewProjection: { value: new Matrix4().multiplyMatrices(master.projectionMatrix, master.matrixWorldInverse) },
    axis: { value: axis },
    glint: { value: new Vector3(1, .96, .86) },
  };
  const materials: ShaderMaterial[] = [];
  const targets: Target[] = [];
  const box = new Box3();
  const corner = new Vector3();
  for (const [name, meshes] of navTargetMeshes(root)) {
    if (!meshes.length) continue;
    const targetGroup = new Group();
    targetGroup.name = `${name}-shimmer`;
    targetGroup.visible = false;
    const range = { value: new Vector3() };
    const variants = new Map<Side, ShaderMaterial>();
    let low = Infinity, high = -Infinity;
    for (const mesh of meshes) {
      const side = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material).side;
      let material = variants.get(side);
      if (!material) {
        material = new ShaderMaterial({
          uniforms: { ...shared, range }, vertexShader, fragmentShader, side,
          transparent: true, blending: AdditiveBlending, depthTest: true, depthWrite: false, toneMapped: false,
          polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
        });
        variants.set(side, material);
        materials.push(material);
      }
      const proxy = new Mesh(mesh.geometry, material);
      proxy.name = `${mesh.name}-shimmer`;
      proxy.matrixAutoUpdate = false;
      proxy.matrix.copy(mesh.matrixWorld);
      proxy.renderOrder = 10;
      targetGroup.add(proxy);
      mesh.geometry.computeBoundingBox();
      box.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld);
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
        const s = corner.dot(axis);
        low = Math.min(low, s);
        high = Math.max(high, s);
      }
    }
    group.add(targetGroup);
    targets.push({ name, group: targetGroup, range, low, high });
  }

  let paused = false;
  let excluded: string | null = null;
  let disposed = false;
  let focused: Target | null = null;
  let active: { target: Target; start: number; duration: number } | null = null;
  let nextAt = 0;
  let wake = 0;
  const recent: string[] = [];

  const schedule = (delay: number) => {
    nextAt = performance.now() + delay;
    clearTimeout(wake);
    if (!disposed && !reducedMotion && !paused) wake = window.setTimeout(invalidate, delay + 4);
  };
  const restart = () => schedule(between(focused ? focusTiming.firstDelay : idleTiming.gap));
  schedule(between(idleTiming.firstDelay));

  function pick() {
    const pool = targets.filter(({ name }) => name !== excluded && !recent.includes(name));
    const choice = pool[Math.floor(Math.random() * pool.length)];
    if (!choice) return null;
    recent.push(choice.name);
    // Never repeat either of the last two objects; with seven targets the order stays unpredictable.
    if (recent.length > Math.min(2, targets.length - 1)) recent.shift();
    return choice;
  }

  function stop() {
    if (!active) return;
    active.target.group.visible = false;
    active.target.range.value.z = 0;
    active = null;
  }

  return {
    group,
    /** Pause during camera travel and dialogs; resuming waits a fresh random gap. */
    setPaused(value: boolean) {
      if (disposed || paused === value) return;
      paused = value;
      if (paused) {
        stop();
        clearTimeout(wake);
      } else restart();
      invalidate();
    },
    setFocus(name: string | null) {
      const target = targets.find((candidate) => candidate.name === name) ?? null;
      if (disposed || focused === target) return;
      focused = target;
      stop();
      restart();
      invalidate();
    },
    /** The hovered object already has the ochre wash; don't glint over it. */
    setExcluded(name: string | null) {
      excluded = name;
      if (active && active.target.name === name) { stop(); invalidate(); }
    },
    setReducedMotion(value: boolean) {
      if (disposed || reducedMotion === value) return;
      reducedMotion = value;
      if (value) { stop(); clearTimeout(wake); } else restart();
      invalidate();
    },
    /** Diagnostics: glint a specific object on the next frame. */
    trigger(name: string) {
      const target = targets.find((candidate) => candidate.name === name);
      if (!target || disposed || reducedMotion || paused) return false;
      stop();
      active = { target, start: performance.now(), duration: (focused ? focusTiming : idleTiming).duration[1] };
      target.group.visible = true;
      invalidate();
      return true;
    },
    step(now: number) {
      if (disposed || reducedMotion || paused) return false;
      const timing = focused ? focusTiming : idleTiming;
      if (!active && now >= nextAt) {
        const target = focused ?? pick();
        if (target) {
          active = { target, start: now, duration: between(timing.duration) };
          target.group.visible = true;
        } else schedule(between(timing.gap));
      }
      if (!active) return false;
      const { target, start, duration } = active;
      const t = (now - start) / duration;
      if (t >= 1) {
        stop();
        schedule(between(timing.gap));
        return false;
      }
      const extent = Math.max(1e-4, target.high - target.low);
      const width = extent * .11;
      const eased = t * t * (3 - 2 * t);
      target.range.value.set(
        MathUtils.lerp(target.low - 2 * width, target.high + 4.5 * width, eased),
        width,
        Math.pow(Math.sin(Math.PI * t), .6),
      );
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(wake);
      for (const material of materials) material.dispose();
      group.removeFromParent();
      group.clear();
    },
  };
}
