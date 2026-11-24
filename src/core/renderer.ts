import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  CineonToneMapping,
  Color,
  HalfFloatType,
  LinearSRGBColorSpace,
  LinearToneMapping,
  NeutralToneMapping,
  NoToneMapping,
  ReinhardToneMapping,
  SRGBColorSpace,
  WebGLRenderer,
  WebGLRenderTarget,
  Vector2,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import type { Scene, PerspectiveCamera } from 'three';
import { gradeShader } from '../shaders/grade.glsl';
import { warpShader } from '../shaders/warp.glsl';
import type { ToneMappingName, WarpMode } from '../types';

const toneMappingMap = {
  None: NoToneMapping,
  Linear: LinearToneMapping,
  Reinhard: ReinhardToneMapping,
  Cineon: CineonToneMapping,
  ACESFilmic: ACESFilmicToneMapping,
  AgX: AgXToneMapping,
  Neutral: NeutralToneMapping,
} as const;

export interface RendererOptions {
  antialias: boolean;
  alpha: boolean;
  powerPreference: 'default' | 'high-performance' | 'low-power';
  preserveDrawingBuffer: boolean;
  pixelRatio: number;
  background: string;
}

export class RendererCore {
  readonly renderer: WebGLRenderer;
  readonly composer: EffectComposer;
  readonly renderPass: RenderPass;
  readonly gradePass: ShaderPass;
  readonly warpPass: ShaderPass;
  readonly outputPass: OutputPass;
  private readonly maxPixelRatio: number;
  private readonly background: Color;
  private readonly fadeColor = new Color();
  private readonly target: WebGLRenderTarget;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, scene: Scene, camera: PerspectiveCamera, options: RendererOptions) {
    this.maxPixelRatio = options.pixelRatio;
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: options.antialias,
      alpha: options.alpha,
      powerPreference: options.powerPreference,
      preserveDrawingBuffer: options.preserveDrawingBuffer,
      stencil: false,
    });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.setClearColor(options.background, 1);
    this.background = new Color(options.background);

    const size = this.renderer.getDrawingBufferSize(new Vector2());
    this.target = new WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), {
      type: HalfFloatType,
      colorSpace: LinearSRGBColorSpace,
      samples: 4,
    });
    this.composer = new EffectComposer(this.renderer, this.target);
    this.composer.setPixelRatio(this.getPixelRatio());

    this.renderPass = new RenderPass(scene, camera);
    this.gradePass = new ShaderPass(gradeShader);
    this.warpPass = new ShaderPass(warpShader);
    this.warpPass.enabled = false;
    this.outputPass = new OutputPass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.gradePass);
    this.composer.addPass(this.warpPass);
    this.composer.addPass(this.outputPass);

    this.setClearColor(options.background);
  }

  setScene(scene: Scene, camera: PerspectiveCamera): void {
    this.renderPass.scene = scene;
    this.renderPass.camera = camera;
  }

  setToneMapping(name: ToneMappingName): void {
    this.renderer.toneMapping = toneMappingMap[name] ?? ACESFilmicToneMapping;
  }

  setExposure(value: number): void {
    this.renderer.toneMappingExposure = value;
  }

  setGrade(brightness: number, contrast: number, saturation: number): void {
    this.gradePass.uniforms.uBrightness.value = brightness;
    this.gradePass.uniforms.uContrast.value = contrast;
    this.gradePass.uniforms.uSaturation.value = saturation;
  }

  setClearColor(hex: string): void {
    this.background.set(hex);
    this.renderer.setClearColor(this.background, 1);
  }

  get backgroundHex(): string {
    return `#${this.background.getHexString()}`;
  }

  setWarp(enabled: boolean, mode: WarpMode = 'ripple'): void {
    this.warpPass.enabled = enabled;
    if (enabled) {
      this.warpPass.uniforms.uMode.value = mode === 'ripple' ? 0 : mode === 'liquid' ? 1 : 2;
    }
  }

  setWarpProgress(progress: number): void {
    this.warpPass.uniforms.uProgress.value = progress;
  }

  setWarpTime(time: number): void {
    this.warpPass.uniforms.uTime.value = time;
  }

  setWarpAspect(aspect: number): void {
    this.warpPass.uniforms.uAspect.value = aspect;
  }

  setWarpFade(fade: number): void {
    this.warpPass.uniforms.uFade.value = fade;
  }

  setWarpFadeColor(hex: string): void {
    this.fadeColor.set(hex);
    const u = this.warpPass.uniforms.uFadeColor.value as [number, number, number];
    u[0] = this.fadeColor.r;
    u[1] = this.fadeColor.g;
    u[2] = this.fadeColor.b;
  }

  setWarpTuning(amplitude: number, frequency: number, speed: number, chromatic: number, spiral: number, noise: number): void {
    this.warpPass.uniforms.uAmplitude.value = amplitude;
    this.warpPass.uniforms.uFrequency.value = frequency;
    this.warpPass.uniforms.uSpeed.value = speed;
    this.warpPass.uniforms.uChromatic.value = chromatic;
    this.warpPass.uniforms.uSpiral.value = spiral;
    this.warpPass.uniforms.uNoise.value = noise;
  }

  setSize(width: number, height: number, pixelRatio = this.getPixelRatio()): void {
    const dpr = Math.min(pixelRatio, this.maxPixelRatio);
    this.renderer.setPixelRatio(dpr);
    this.composer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    this.composer.setSize(width, height);
    this.setWarpAspect(width / Math.max(1, height));
  }

  setPixelRatio(ratio: number): void {
    this.setSize(this.renderer.domElement.clientWidth, this.renderer.domElement.clientHeight, ratio);
  }

  getPixelRatio(): number {
    return Math.min(window.devicePixelRatio || 1, this.maxPixelRatio);
  }

  render(delta: number): void {
    if (this.disposed) return;
    this.composer.render(delta);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.renderPass.dispose();
    this.gradePass.dispose();
    this.warpPass.dispose();
    this.outputPass.dispose();
    this.target.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
