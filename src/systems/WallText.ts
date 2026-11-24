import {
  CanvasTexture,
  Color,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  SRGBColorSpace,
  Vector3,
  type IUniform,
  type Scene,
} from 'three';
import { gsap } from 'gsap';
import { textConfig } from '../config/text.config';
import { labelAnchorMetrics } from '../core/scene';
import type { SceneModel } from '../types';

interface WallTextUniforms {
  [key: string]: IUniform;
  tMap: IUniform<CanvasTexture>;
  uColor: IUniform<Color>;
  uReveal: IUniform<number>;
  uFade: IUniform<number>;
  uSeed: IUniform<number>;
  uRoughness: IUniform<number>;
  uSpeckle: IUniform<number>;
  uNoiseScale: IUniform<number>;
  uSoftness: IUniform<number>;
  uDirection: IUniform<number>;
}

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWallWorld;
  void main() {
    vUv = uv;
    vWallWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D tMap;
  uniform vec3 uColor;
  uniform float uReveal;
  uniform float uFade;
  uniform float uSeed;
  uniform float uRoughness;
  uniform float uSpeckle;
  uniform float uNoiseScale;
  uniform float uSoftness;
  uniform float uDirection;
  varying vec2 vUv;
  varying vec3 vWallWorld;

  float wallHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float wallNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(wallHash(i), wallHash(i + vec2(1.0, 0.0)), f.x),
               mix(wallHash(i + vec2(0.0, 1.0)), wallHash(i + vec2(1.0, 1.0)), f.x), f.y);
  }

  void main() {
    vec4 paint = texture2D(tMap, vUv);
    float axis = uDirection < 0.5 ? vUv.x : (uDirection < 1.5 ? vUv.y : (vUv.x + vUv.y) * 0.5);

    // A torn, bristly leading edge rather than a straight gradient.
    float n = wallNoise(vUv * uNoiseScale + uSeed);
    n = n * 0.7 + wallNoise(vUv * uNoiseScale * 2.7 + uSeed + 17.0) * 0.3;
    float edge = mix(-uSoftness, 1.0 + uSoftness, uReveal);
    float wipe = 1.0 - smoothstep(edge - uSoftness, edge + uSoftness, axis + (n - 0.5) * 0.14);

    // Dry-brush erosion + speckle holes.
    float grain = wallNoise(vUv * vec2(220.0, 80.0) + uSeed * 3.0);
    float erosion = mix(1.0, smoothstep(0.03, 0.34, grain), uRoughness);
    float speck = step(uSpeckle * 0.55, wallNoise(vUv * 490.0 + uSeed * 7.0));
    float alpha = paint.a * wipe * uFade * erosion * mix(1.0, speck, uSpeckle * 0.5);

    if (alpha < 0.002) discard;

    // Slight pigment variation so the paint isn't a flat white slab.
    float tone = 0.92 + wallNoise(vUv * 24.0 + uSeed) * 0.08;
    gl_FragColor = vec4(uColor * tone, alpha);
  }
`;

class WallTextLayer {
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;
  readonly uniforms: WallTextUniforms;
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private texture: CanvasTexture;
  label = '';

  constructor(
    width: number,
    height: number,
    position: Vector3,
    quaternion: Quaternion,
    private readonly anisotropy: number,
    seed: number,
  ) {
    const aspect = width / Math.max(0.001, height);
    const canvasWidth = textConfig.canvasWidth;
    const canvasHeight = Math.round(canvasWidth / aspect);
    this.canvas = document.createElement('canvas');
    this.canvas.width = canvasWidth;
    this.canvas.height = canvasHeight;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = this.createTexture();
    this.uniforms = {
      tMap: { value: this.texture },
      uColor: { value: new Color(textConfig.color) },
      uReveal: { value: 0 },
      uFade: { value: 0 },
      uSeed: { value: seed },
      uRoughness: { value: textConfig.roughness },
      uSpeckle: { value: textConfig.speckle },
      uNoiseScale: { value: textConfig.noiseScale },
      uSoftness: { value: textConfig.wipeSoftness },
      uDirection: { value: textConfig.wipeDirection === 'left-to-right' ? 0 : textConfig.wipeDirection === 'bottom-to-top' ? 1 : 2 },
    };
    this.material = new ShaderMaterial({
      name: `wall_text_${seed}`,
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader,
      transparent: true,
      depthTest: textConfig.depthTest,
      depthWrite: textConfig.depthWrite,
      side: DoubleSide,
      toneMapped: true,
    });
    this.mesh = new Mesh(new PlaneGeometry(width, height), this.material);
    this.mesh.position.copy(position);
    this.mesh.quaternion.copy(quaternion);
    this.mesh.renderOrder = textConfig.renderOrder;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
  }

  private createTexture(): CanvasTexture {
    const texture = new CanvasTexture(this.canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = this.anisotropy;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.magFilter = LinearFilter;
    // PlaneGeometry has v=1 at the top; keep the canvas upright.
    texture.flipY = true;
    texture.needsUpdate = true;
    return texture;
  }

  draw(label: string): void {
    const { ctx, canvas } = this;
    const text = textConfig.uppercase ? label.toUpperCase() : label;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';

    const family = textConfig.fontFamily;
    const weight = textConfig.fontWeight;
    const baseSize = 100;
    ctx.font = `${weight} ${baseSize}px ${family}`;
    const metrics = ctx.measureText(text);
    const inkHeight = Math.max(1, (metrics.actualBoundingBoxAscent ?? 60) + (metrics.actualBoundingBoxDescent ?? 20));
    const width100 = Math.max(1, metrics.width);
    const targetH = canvas.height * textConfig.heightFill;
    const targetW = canvas.width * textConfig.widthFill;
    const byHeight = (baseSize * targetH) / inkHeight;
    const byWidth = (baseSize * targetW) / width100;
    const size =
      textConfig.fitMode === 'fixed'
        ? Math.min(textConfig.fixedFontSizePx, byWidth * 1.04)
        : Math.min(byHeight, byWidth);
    const fontSize = Math.max(18, size);
    ctx.font = `${weight} ${fontSize}px ${family}`;
    const letterSpacing = fontSize * textConfig.letterSpacingEm;
    if ('letterSpacing' in ctx) {
      (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${letterSpacing}px`;
    }
    const finalMetrics = ctx.measureText(text);
    const ascent = finalMetrics.actualBoundingBoxAscent ?? fontSize * 0.7;
    const descent = finalMetrics.actualBoundingBoxDescent ?? fontSize * 0.2;
    const baseline = (canvas.height + ascent - descent) * 0.5;
    ctx.fillText(text, canvas.width * 0.5, baseline);

    // Speckle + dry-brush holes in the alpha, deterministic per layer.
    const random = mulberry32(9173 + label.length * 131);
    ctx.globalCompositeOperation = 'destination-out';
    const holes = Math.floor(220 + textConfig.speckle * 1500);
    for (let i = 0; i < holes; i++) {
      const x = random() * canvas.width;
      const y = random() * canvas.height;
      const r = 0.4 + random() * (2.4 + textConfig.roughness * 5);
      ctx.globalAlpha = 0.1 + random() * 0.5;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // A few horizontal bristle gaps.
    for (let i = 0; i < 18; i++) {
      const y = random() * canvas.height;
      const x = random() * canvas.width * 0.7;
      const w = canvas.width * (0.04 + random() * 0.2);
      ctx.globalAlpha = 0.12 + random() * 0.3;
      ctx.fillRect(x, y, w, 0.8 + random() * 2.2);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
    this.label = label;
    this.texture.needsUpdate = true;
  }

  refreshStyle(): void {
    this.uniforms.uColor.value.set(textConfig.color);
    this.uniforms.uRoughness.value = textConfig.roughness;
    this.uniforms.uSpeckle.value = textConfig.speckle;
    this.uniforms.uNoiseScale.value = textConfig.noiseScale;
    this.uniforms.uSoftness.value = textConfig.wipeSoftness;
    this.uniforms.uDirection.value =
      textConfig.wipeDirection === 'left-to-right' ? 0 : textConfig.wipeDirection === 'bottom-to-top' ? 1 : 2;
  }

  dispose(): void {
    this.texture.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
  }
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Painted label that lives at the single LABEL_anchor spot. Two texture layers
 * cross-swap when the visitor moves directly from one object to another.
 */
export class WallText {
  private readonly layers: WallTextLayer[] = [];
  private current = 0;
  private visible = false;
  private currentLabel = '';
  private activeTween: gsap.core.Timeline | null = null;
  private hideTween: gsap.core.Timeline | null = null;
  private readonly scene: Scene;

  constructor(scene: Scene, model: SceneModel, anisotropy = 4) {
    this.scene = scene;
    const anchor = model.labelAnchor;
    let position = new Vector3().fromArray(textConfig.fallback.position);
    let normal = new Vector3().fromArray(textConfig.fallback.normal).normalize();
    let up = new Vector3().fromArray(textConfig.fallback.up).normalize();
    let width = textConfig.fallback.width;
    let height = textConfig.fallback.height;
    if (anchor) {
      const metrics = labelAnchorMetrics(anchor);
      position = metrics.position;
      normal = metrics.normal;
      up = metrics.up;
      width = metrics.width;
      height = metrics.height;
    }
    const right = new Vector3().crossVectors(up, normal).normalize();
    const basis = new Matrix4().makeBasis(right, up, normal);
    const quaternion = new Quaternion().setFromRotationMatrix(basis);
    const placed = position.clone().addScaledVector(normal, textConfig.planeOffset);
    for (let i = 0; i < Math.max(1, textConfig.maxLayers); i++) {
      const layer = new WallTextLayer(width, height, placed, quaternion, anisotropy, 3.7 + i * 11.3);
      this.layers.push(layer);
      scene.add(layer.mesh);
    }
  }

  /** Load/await the brush font before drawing labels. */
  async prepareFont(): Promise<void> {
    try {
      await document.fonts.load(`${textConfig.fontWeight} 200px "${textConfig.fontFamilyName}"`, 'ATTIC');
    } catch {
      // Fall through to the configured CSS fallbacks.
    }
  }

  show(label: string): void {
    if (!label) {
      this.hide();
      return;
    }
    if (this.visible && label === this.currentLabel) return;
    this.hideTween?.kill();
    this.activeTween?.kill();
    const outgoing = this.layers[this.current]!;
    const incomingIndex = this.layers.length > 1 ? (this.current + 1) % this.layers.length : this.current;
    const incoming = this.layers[incomingIndex]!;
    if (!this.visible || incoming === outgoing) {
      for (const layer of this.layers) {
        if (layer !== incoming) {
          layer.mesh.visible = false;
          layer.uniforms.uFade.value = 0;
        }
      }
      incoming.draw(label);
      incoming.mesh.visible = true;
      incoming.uniforms.uFade.value = 1;
      incoming.uniforms.uReveal.value = 0;
      this.current = incomingIndex;
      this.visible = true;
      this.currentLabel = label;
      const duration = this.duration(textConfig.revealDurationMs);
      this.activeTween = gsap.timeline();
      this.activeTween.to(incoming.uniforms.uReveal, { value: 1, duration, ease: 'power2.out' });
      return;
    }

    // Direct object-to-object hover: paint the new word while the old one fades.
    incoming.draw(label);
    incoming.mesh.visible = true;
    incoming.uniforms.uFade.value = 1;
    incoming.uniforms.uReveal.value = 0;
    const cross = this.duration(textConfig.crossSwapDurationMs);
    this.activeTween = gsap.timeline({
      onComplete: () => {
        outgoing.mesh.visible = false;
        outgoing.label = '';
      },
    });
    this.activeTween.to(outgoing.uniforms.uFade, { value: 0, duration: cross, ease: 'power1.out' }, 0);
    this.activeTween.to(incoming.uniforms.uReveal, { value: 1, duration: this.duration(textConfig.revealDurationMs), ease: 'power2.out' }, 0);
    this.current = incomingIndex;
    this.currentLabel = label;
  }

  hide(): void {
    if (!this.visible) return;
    this.activeTween?.kill();
    this.hideTween?.kill();
    const duration = this.duration(textConfig.fadeDurationMs);
    this.hideTween = gsap.timeline();
    for (const layer of this.layers) {
      if (!layer.mesh.visible) continue;
      this.hideTween.to(layer.uniforms.uFade, {
        value: 0,
        duration,
        ease: 'power2.in',
        onComplete: () => {
          layer.mesh.visible = false;
          layer.label = '';
        },
      }, 0);
    }
    this.visible = false;
    this.currentLabel = '';
  }

  async refreshFontAndLayout(): Promise<void> {
    await this.prepareFont();
    const label = this.currentLabel;
    if (label) {
      const layer = this.layers[this.current]!;
      layer.draw(label);
      layer.uniforms.uReveal.value = 1;
      layer.uniforms.uFade.value = 1;
    }
    for (const layer of this.layers) layer.refreshStyle();
  }

  update(_delta: number, _elapsed: number): void {
    // The shader uniforms are driven by GSAP; nothing per-frame is needed.
  }

  dispose(): void {
    this.activeTween?.kill();
    this.hideTween?.kill();
    for (const layer of this.layers) {
      this.scene.remove(layer.mesh);
      layer.dispose();
    }
    this.layers.length = 0;
  }

  private duration(ms: number): number {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return Math.max(0.001, (ms / 1000) * (reduced ? 0.06 : 1));
  }
}
