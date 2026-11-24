import {
  Color,
  DoubleSide,
  Mesh,
  ShaderMaterial,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Vector2,
  Vector3,
  type IUniform,
} from 'three';
import { assetUrl } from '../core/urls';
const PLANE_ASPECT = 0.364 / 0.27;

import type { HoverUniforms } from './HoverTint';
import type { PageConfig, PicturePageParams, SceneModel } from '../types';

export interface PaintingUniforms {
  [key: string]: IUniform;
  uMap: IUniform<Texture | null>;
  uRectMin: IUniform<Vector2>;
  uRectSize: IUniform<Vector2>;
  uUseMatte: IUniform<number>;
  uMatte: IUniform<Color>;
  uFlipX: IUniform<number>;
  uFlipY: IUniform<number>;
  uRotate90: IUniform<number>;
  uVignette: IUniform<number>;
  uHoverColor: IUniform<Color>;
  uHoverStrength: IUniform<number>;
}

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vPaintWorld;
  void main() {
    vUv = uv;
    vPaintWorld = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec2 uRectMin;
  uniform vec2 uRectSize;
  uniform float uUseMatte;
  uniform vec3 uMatte;
  uniform float uFlipX;
  uniform float uFlipY;
  uniform float uRotate90;
  uniform float uVignette;
  uniform vec3 uHoverColor;
  uniform float uHoverStrength;
  varying vec2 vUv;
  varying vec3 vPaintWorld;

  float paintHash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  float paintNoise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(paintHash(i + vec3(0,0,0)), paintHash(i + vec3(1,0,0)), f.x),
          mix(paintHash(i + vec3(0,1,0)), paintHash(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(paintHash(i + vec3(0,0,1)), paintHash(i + vec3(1,0,1)), f.x),
          mix(paintHash(i + vec3(0,1,1)), paintHash(i + vec3(1,1,1)), f.x), f.y),
      f.z
    );
  }

  void main() {
    vec2 imgUv = (vUv - uRectMin) / uRectSize;
    float inside = step(0.0, imgUv.x) * step(0.0, imgUv.y) * step(imgUv.x, 1.0) * step(imgUv.y, 1.0);

    vec2 uv = imgUv;
    if (uRotate90 > 0.5) uv = vec2(uv.y, 1.0 - uv.x);
    if (uFlipX > 0.5) uv.x = 1.0 - uv.x;
    if (uFlipY > 0.5) uv.y = 1.0 - uv.y;

    vec3 photo = texture2D(uMap, clamp(uv, vec2(0.0), vec2(1.0))).rgb;
    vec3 color = mix(uMatte, photo, mix(1.0, inside, uUseMatte));

    // A touch of canvas vignette keeps it sitting in the frame.
    float d = distance(vUv, vec2(0.5));
    color *= mix(1.0, 0.82, smoothstep(0.38, 0.82, d) * uVignette);

    if (uHoverStrength > 0.0005) {
      float n = paintNoise(vPaintWorld * 16.0);
      n = n * 0.6 + paintNoise(vPaintWorld * 42.0 + 7.0) * 0.4;
      float mask = smoothstep(0.36, 0.82, n) * uHoverStrength;
      color = mix(color, uHoverColor, mask * 0.22);
      color += uHoverColor * mask * 0.03;
    }

    gl_FragColor = vec4(color, 1.0);
  }
`;

export class PaintingScreen {
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;
  readonly uniforms: PaintingUniforms;
  private texture: Texture | null = null;
  private imageAspect = PLANE_ASPECT;
  private readonly params: PicturePageParams;
  private readonly pageAspect: number;
  private disposed = false;

  constructor(
    model: SceneModel,
    page: PageConfig,
    hover: HoverUniforms | null,
    private readonly anisotropy = 8,
  ) {
    this.params = page.params as PicturePageParams;
    const mesh = model.canvasMesh;
    if (!mesh) throw new Error('Painting canvas mesh is missing');
    this.mesh = mesh;
    // Canvas aspect from the mesh's local bounding box (0.364 × 0.27 = 1.348).
    mesh.geometry.computeBoundingBox();
    const size = mesh.geometry.boundingBox
      ? mesh.geometry.boundingBox.getSize(new Vector3())
      : new Vector3(PLANE_ASPECT, 1, 0);
    this.pageAspect = Math.abs(size.x / Math.max(0.0001, size.y)) || PLANE_ASPECT;

    const rect = this.computeRect();
    this.uniforms = {
      uMap: { value: null },
      uRectMin: { value: rect.min },
      uRectSize: { value: rect.size },
      uUseMatte: { value: this.params.fitMode === 'contain' ? 1 : 0 },
      uMatte: { value: new Color(this.params.matteColor) },
      uFlipX: { value: this.params.flipX ? 1 : 0 },
      uFlipY: { value: this.params.flipY ? 1 : 0 },
      uRotate90: { value: this.params.rotate90 ? 1 : 0 },
      uVignette: { value: 0.55 },
      uHoverColor: hover?.color ?? { value: new Color('#d7e36b') },
      uHoverStrength: hover?.strength ?? { value: 0 },
    };
    this.material = new ShaderMaterial({
      name: 'painting_screen',
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader,
      side: DoubleSide,
      toneMapped: true,
    });
    this.mesh.material = this.material;
  }

  async load(): Promise<void> {
    const loader = new TextureLoader();
    try {
      const texture = await loader.loadAsync(assetUrl(this.params.imagePath));
      if (this.disposed) {
        texture.dispose();
        return;
      }
      this.texture = texture;
      texture.colorSpace = SRGBColorSpace;
      texture.flipY = false;
      texture.anisotropy = this.anisotropy;
      texture.needsUpdate = true;
      this.imageAspect = texture.image.width / Math.max(1, texture.image.height);
      this.uniforms.uMap.value = texture;
      this.refreshFromConfig();
    } catch (error) {
      console.warn('[painting] Could not load painting; using a procedural placeholder.', error);
      this.texture = this.makeFallbackTexture();
      this.imageAspect = 1.348;
      this.uniforms.uMap.value = this.texture;
      this.refreshFromConfig();
    }
  }

  private makeFallbackTexture(): Texture {
    const canvas = document.createElement('canvas');
    canvas.width = 1348;
    canvas.height = 1000;
    const ctx = canvas.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 1000);
    g.addColorStop(0, '#66736b');
    g.addColorStop(1, '#1d2622');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1348, 1000);
    ctx.strokeStyle = 'rgba(246,242,228,.35)';
    ctx.lineWidth = 4;
    ctx.strokeRect(40, 40, 1268, 920);
    ctx.fillStyle = 'rgba(246,242,228,.85)';
    ctx.font = '600 54px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('images/painting.jpg', 674, 480);
    ctx.font = '400 28px monospace';
    ctx.fillText('replace this placeholder', 674, 535);
    const texture = new Texture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.flipY = false;
    texture.needsUpdate = true;
    return texture;
  }

  private computeRect(): { min: Vector2; size: Vector2 } {
    const imageAspect = this.imageAspect;
    const planeAspect = this.pageAspect;
    let rw = 1;
    let rh = 1;
    if (this.params.fitMode === 'cover') {
      if (imageAspect > planeAspect) {
        rw = planeAspect / imageAspect;
      } else {
        rh = imageAspect / planeAspect;
      }
    } else if (imageAspect > planeAspect) {
      rh = planeAspect / imageAspect;
    } else {
      rw = imageAspect / planeAspect;
    }
    const zoom = Math.max(0.05, this.params.zoom);
    rw /= zoom;
    rh /= zoom;
    const [ox, oy] = this.params.offset;
    const cx = 0.5 + ox;
    const cy = 0.5 + oy;
    return {
      min: new Vector2(cx - rw * 0.5, cy - rh * 0.5),
      size: new Vector2(rw, rh),
    };
  }

  refreshFromConfig(): void {
    const rect = this.computeRect();
    this.uniforms.uRectMin.value.copy(rect.min);
    this.uniforms.uRectSize.value.copy(rect.size);
    this.uniforms.uUseMatte.value = this.params.fitMode === 'contain' ? 1 : 0;
    this.uniforms.uMatte.value.set(this.params.matteColor);
    this.uniforms.uFlipX.value = this.params.flipX ? 1 : 0;
    this.uniforms.uFlipY.value = this.params.flipY ? 1 : 0;
    this.uniforms.uRotate90.value = this.params.rotate90 ? 1 : 0;
  }

  dispose(): void {
    this.disposed = true;
    this.texture?.dispose();
    this.material.dispose();
  }
}
