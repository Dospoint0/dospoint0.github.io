import {
  Color, DataTexture, Group, LinearFilter, LinearMipmapLinearFilter, MathUtils, Matrix4,
  Mesh, Raycaster, RedFormat, ShaderMaterial, Vector2, Vector4,
  type Object3D, type PerspectiveCamera, type Side,
} from 'three';
import { appearance } from '../config/appearance';
import { assetUrl } from '../core/urls';
import { depthRole } from './depth';
import { sampleProjectedLighting, type ProjectionImageUniforms } from './projectedImages';

const maskWidth = 1536;
const maskHeight = 384;
const helpers = /(?:^|[_. -])(?:glass|helper|anchor|proxy|shadow)(?:$|[_. -])/i;

function writeMask(ctx: CanvasRenderingContext2D, word: string, mask: DataTexture) {
  ctx.clearRect(0, 0, maskWidth, maskHeight);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '338px "AtticWall", Impact, sans-serif';
  ctx.fillStyle = '#fff';
  const { actualBoundingBoxLeft: left, actualBoundingBoxRight: right,
    actualBoundingBoxAscent: ascent, actualBoundingBoxDescent: descent } = ctx.measureText(word);
  const scale = Math.min(1, (maskWidth - 36) / Math.max(1, left + right));
  ctx.save();
  ctx.translate(maskWidth / 2, (maskHeight + ascent - descent) / 2);
  ctx.scale(scale, 1);
  ctx.lineWidth = 9;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#fff';
  ctx.strokeText(word, (left - right) / 2, 0);
  ctx.fillText(word, (left - right) / 2, 0);
  ctx.restore();

  // Same fixed wear as AtticSurfaces: the paint does not crawl as the camera moves.
  let seed = 87;
  const noise = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = '#000';
  for (let i = 0; i < 1800; i++) {
    ctx.fillRect(noise() * maskWidth, noise() * maskHeight, 1 + noise() * 6, 1 + noise() * 2);
  }
  ctx.globalCompositeOperation = 'source-over';

  // Keep only alpha, stored in a single channel. Rows run top-down, as does the wall stencil Y.
  const { data } = ctx.getImageData(0, 0, maskWidth, maskHeight);
  const alpha = mask.image.data as Uint8Array;
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
  mask.needsUpdate = true;
}

const vertexShader = /* glsl */ `
  uniform mat4 masterViewProjection;
  varying vec4 masterClip;
  varying vec3 world;
  void main() {
    vec4 local = vec4(position, 1.);
    vec4 worldPosition = modelMatrix * local;
    world = worldPosition.xyz;
    masterClip = masterViewProjection * worldPosition;
    gl_Position = projectionMatrix * (modelViewMatrix * local);
  }`;

const projectedSurface = /* glsl */ `
  ${sampleProjectedLighting}
  varying vec4 masterClip;
  varying vec3 world;
  const vec3 hoverLumaWeights = vec3(.2126, .7152, .0722);
  vec3 projectedSurface() {
    if (masterClip.w <= 0.) discard;
    vec2 uv = masterClip.xy / masterClip.w * .5 + .5;
    if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) discard;
    return sampleProjectedLighting(uv);
  }`;

const wallInk = /* glsl */ `
  ${projectedSurface}
  uniform sampler2D stencil;
  uniform vec4 paintRect;
  uniform vec3 paintColor;
  uniform float strength;
  void main() {
    vec2 maskUv = .5 + (vec2(world.x, -world.y) - paintRect.xy) / paintRect.zw;
    if (any(lessThanEqual(maskUv, vec2(0.))) || any(greaterThanEqual(maskUv, vec2(1.)))) discard;
    float ink = texture2D(stencil, maskUv).r;
    if (ink < .002) discard;
    vec3 plate = projectedSurface();
    // The bake is already lit. Use its masonry contrast for both chalk brightness and contact,
    // with different luminance ranges so the dark night plate retains legible, dim pigment.
    float grain = dot(plate, hoverLumaWeights);
    float contact = .34 + .66 * smoothstep(mix(.00015, .001, dayAmount), mix(.004, .025, dayAmount), grain);
    float chalk = min(.38, mix(.011, .046, dayAmount) + grain * mix(10., 5.8, dayAmount));
    vec3 pigment = paintColor * vec3(1., .86, .62) * chalk;
    gl_FragColor = vec4(mix(plate, pigment, ink * strength * contact * .88), 1.);
    #include <colorspace_fragment>
  }`;

const ochreWash = /* glsl */ `
  ${projectedSurface}
  uniform vec3 dye;
  uniform float strength;
  void main() {
    vec3 plate = projectedSurface();
    float tooth = sin(world.y * 291. + sin(world.x * 314.)) * sin(world.z * 213. + world.y * 173.);
    // Lift the lit surface while retaining the bake's texture and shadows.
    float value = dot(plate, hoverLumaWeights);
    vec3 glow = dye * ((.065 + value * .22) / dot(dye, hoverLumaWeights));
    gl_FragColor = vec4(plate + glow * strength * (.65 + .06 * tooth), 1.);
    #include <colorspace_fragment>
  }`;

/**
 * The opaque, visible source meshes that make up each interactive `NAV_*` object, skipping glass,
 * helpers, anchors and shadows. Hover washes and idle shimmers draw over exactly these surfaces.
 */
export function navTargetMeshes(root: Object3D) {
  const result = new Map<string, Mesh[]>();
  root.updateMatrixWorld(true);
  root.traverseVisible((node) => {
    if (node.name.startsWith('NAV_') && !result.has(node.name)) result.set(node.name, []);
    if (!(node instanceof Mesh) || node.type !== 'Mesh' || node.geometry.morphAttributes.position?.length) return;
    const role = depthRole(node);
    if (role !== 'opaque' && role !== 'receiver') return;
    const sourceMaterials = Array.isArray(node.material) ? node.material : [node.material];
    if (sourceMaterials.some((source) => !source.visible || source.opacity < 1 || helpers.test(source.name))) return;
    for (let owner: Object3D | null = node; owner; owner = owner.parent) {
      if (helpers.test(owner.name)) return;
      if (!owner.name.startsWith('NAV_')) continue;
      let list = result.get(owner.name);
      if (!list) result.set(owner.name, list = []);
      list.push(node);
      return;
    }
  });
  return result;
}

/** Add to the room's under-content layer, after static depth and before dynamic displays. */
export function makeProjectionHover(
  root: Object3D, master: PerspectiveCamera, home: PerspectiveCamera, images: ProjectionImageUniforms,
  invalidate: () => void, reducedMotion = false,
) {
  const group = new Group();
  group.name = 'projection-hover';
  const uniforms = { ...images, masterViewProjection: { value: new Matrix4().multiplyMatrices(master.projectionMatrix, master.matrixWorldInverse) } };
  const materials = new Set<ShaderMaterial>();
  const makeMaterial = (side: Side, fragmentShader: string, values: ShaderMaterial['uniforms'], factor: number) => {
    const material = new ShaderMaterial({
      uniforms: { ...uniforms, ...values }, vertexShader, fragmentShader, side,
      depthTest: true, depthWrite: false, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: factor, polygonOffsetUnits: -1,
    });
    materials.add(material);
    return material;
  };
  const overlay = (mesh: Mesh, material: ShaderMaterial, name: string, parent: Group) => {
    const proxy = new Mesh(mesh.geometry, material);
    proxy.name = name;
    // Exact same surface and transform as static depth, with only a raster-depth bias.
    proxy.matrixAutoUpdate = false;
    proxy.matrix.copy(mesh.matrixWorld);
    parent.add(proxy);
    return proxy;
  };
  const sideOf = (mesh: Mesh) => (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material).side;

  const targets = new Map<string, { group: Group; strength: { value: number }; variants: Map<Side, ShaderMaterial> }>();
  const dye = { value: new Color('#e59b48') };
  for (const [name, meshes] of navTargetMeshes(root)) {
    const tintGroup = new Group();
    tintGroup.name = `${name}-hover`;
    tintGroup.visible = false;
    group.add(tintGroup);
    const target = { group: tintGroup, strength: { value: 0 }, variants: new Map<Side, ShaderMaterial>() };
    targets.set(name, target);
    for (const node of meshes) {
      const side = sideOf(node);
      let material = target.variants.get(side);
      if (!material) {
        material = makeMaterial(side, ochreWash, { dye, strength: target.strength }, -.25);
        target.variants.set(side, material);
      }
      overlay(node, material, `${node.name}-wash`, target.group);
    }
  }

  const strength = { value: 0 };
  const stencil = { value: null as DataTexture | null };
  const wall = root.getObjectByName('front_wall');
  const aim = new Raycaster();
  // NDC y = 1/3 is one-third down from the top of the authored home view.
  aim.setFromCamera(new Vector2(0, 1 / 3), home);
  const center = wall instanceof Mesh ? aim.intersectObject(wall, false)[0]?.point : undefined;
  const ink = wall instanceof Mesh && center ? overlay(wall, makeMaterial(sideOf(wall), wallInk, {
    strength, stencil, paintColor: { value: new Color(appearance.wall.color) },
    paintRect: { value: new Vector4(center.x, -center.y, .93, .19) },
  }, -1), 'front_wall-ink', group) : undefined;
  if (ink) ink.visible = false;

  const masks = new Map<string, DataTexture>();
  const canvas = ink ? document.createElement('canvas') : undefined;
  if (canvas) { canvas.width = maskWidth; canvas.height = maskHeight; }
  const ctx = canvas?.getContext('2d', { willReadFrequently: true });
  let font: FontFace | undefined;
  let disposed = false;
  if (ctx && typeof FontFace !== 'undefined') {
    void new FontFace('AtticWall', `url("${assetUrl(appearance.wall.fontPath)}")`).load().then((loaded) => {
      if (disposed) return;
      font = loaded;
      document.fonts.add(loaded);
      for (const [word, mask] of masks) writeMask(ctx, word, mask);
      if (masks.size) invalidate();
    }).catch(() => { /* Retain the legacy heavy system font fallback. */ });
  }

  function maskFor(word: string) {
    if (!ctx) return null;
    let mask = masks.get(word);
    if (mask) masks.delete(word);
    else {
      mask = new DataTexture(new Uint8Array(maskWidth * maskHeight), maskWidth, maskHeight, RedFormat);
      mask.generateMipmaps = true;
      mask.minFilter = LinearMipmapLinearFilter;
      mask.magFilter = LinearFilter;
      mask.anisotropy = 4;
      writeMask(ctx, word, mask);
    }
    masks.set(word, mask);
    if (masks.size > 8) {
      const oldest = masks.keys().next().value!;
      masks.get(oldest)?.dispose();
      masks.delete(oldest);
    }
    return mask;
  }

  let target: string | null = null;
  let label = '', drawn = '';
  const fade = (from: number, to: number, rate: number, seconds: number) => {
    const next = reducedMotion ? to : MathUtils.damp(from, to, rate, seconds);
    return Math.abs(next - to) < .004 ? to : next;
  };

  return {
    group,
    set(next: string | null, text: string) {
      if (disposed) return;
      const nextTarget = next && targets.has(next) ? next : null;
      const nextLabel = nextTarget && ctx ? text.trim().toUpperCase() : '';
      if (target === nextTarget && label === nextLabel) return;
      target = nextTarget;
      label = nextLabel;
      invalidate();
    },
    setReducedMotion(value: boolean) {
      if (disposed || reducedMotion === value) return;
      reducedMotion = value;
      invalidate();
    },
    step(_now: number, elapsed: number) {
      if (disposed) return false;
      const seconds = Math.max(0, Math.min(elapsed, 50)) / 1000;
      let animating = false;
      for (const [name, tint] of targets) {
        const goal = name === target ? MathUtils.clamp(appearance.highlightStrength, 0, 1) : 0;
        tint.strength.value = fade(tint.strength.value, goal, 10, seconds);
        tint.group.visible = tint.strength.value > 0;
        animating ||= tint.strength.value !== goal;
      }
      if (ink) {
        if (label && label !== drawn && (reducedMotion || strength.value < .12)) {
          stencil.value = maskFor(label);
          drawn = label;
        }
        const goal = label && label === drawn ? 1 : 0;
        strength.value = fade(strength.value, goal, goal ? 10 : 19, seconds);
        ink.visible = strength.value > 0 && stencil.value !== null;
        animating ||= strength.value !== goal || Boolean(label && label !== drawn);
      }
      return animating;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (font) document.fonts.delete(font);
      for (const mask of masks.values()) mask.dispose();
      masks.clear();
      stencil.value = null;
      for (const material of materials) material.dispose();
      materials.clear();
      targets.clear();
      group.removeFromParent();
      group.clear();
      // GLB geometry and the day/night plates are owned by ProjectionRoom.
    },
  };
}
