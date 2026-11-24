import GUI from 'lil-gui';
import { pagesConfig } from '../config/pages.config';
import { sceneConfig } from '../config/scene.config';
import { cameraConfig } from '../config/camera.config';
import { textConfig } from '../config/text.config';
import { hoverConfig } from '../config/hover.config';
import { crtConfig } from '../config/crt.config';
import { uiConfig } from '../config/ui.config';
import type { PageConfig, PicturePageParams, ToneMappingName } from '../types';
import type { CameraRig } from './CameraRig';
import type { CrtScreen } from './CrtScreen';
import type { HoverTint } from './HoverTint';
import type { PaintingScreen } from './PaintingScreen';
import type { RendererCore } from '../core/renderer';
import type { Transitions } from './Transitions';
import type { WallText } from './WallText';

interface DebugOptions {
  sceneConfig: typeof sceneConfig;
  cameraConfig: typeof cameraConfig;
  textConfig: typeof textConfig;
  hoverConfig: typeof hoverConfig;
  crtConfig: typeof crtConfig;
  page: PageConfig;
  renderer: RendererCore;
  cameraRig: CameraRig;
  hoverTint: HoverTint;
  wallText: WallText;
  painting: PaintingScreen;
  crt: CrtScreen;
  transitions: Transitions;
  resize: () => void;
}

const TONE_MAPPINGS: ToneMappingName[] = ['None', 'Linear', 'Reinhard', 'Cineon', 'ACESFilmic', 'AgX', 'Neutral'];

/** ?debug panel — edit the config object values live. */
export class DebugGui {
  private readonly gui: GUI;
  private textTimer = 0;

  constructor(private readonly options: DebugOptions) {
    const gui = new GUI({ title: 'Attic debug', width: 330 });
    gui.domElement.style.zIndex = '300';
    gui.domElement.style.top = '96px';
    gui.domElement.style.right = '12px';
    this.gui = gui;

    const rebuilt = (): void => {
      options.renderer.setToneMapping(sceneConfig.toneMapping);
      options.renderer.setExposure(sceneConfig.exposure);
      options.renderer.setGrade(sceneConfig.grade.brightness, sceneConfig.grade.contrast, sceneConfig.grade.saturation);
      options.renderer.setClearColor(sceneConfig.background);
    };
    rebuilt();

    const tone = gui.addFolder('Tone mapping & grade');
    tone
      .add(sceneConfig, 'toneMapping', TONE_MAPPINGS)
      .onChange((value: ToneMappingName) => options.renderer.setToneMapping(value));
    tone.add(sceneConfig, 'exposure', 0.3, 2.5, 0.005).onChange((v: number) => options.renderer.setExposure(v));
    tone.add(sceneConfig.grade, 'brightness', 0.5, 1.8, 0.005).onChange(rebuilt);
    tone.add(sceneConfig.grade, 'contrast', 0.6, 1.8, 0.005).onChange(rebuilt);
    tone.add(sceneConfig.grade, 'saturation', 0, 2, 0.005).onChange(rebuilt);
    tone.addColor(sceneConfig, 'background').onChange(rebuilt);
    tone.add(sceneConfig.renderer, 'pixelRatio', 1, 2, 0.05).name('pixel ratio').onChange(() => options.resize());
    tone.add({ homeSource: options.cameraRig.homeSource }, 'homeSource').name('CAM_home source').disable();

    const camera = gui.addFolder('Camera');
    camera.add(cameraConfig.drift, 'positionAmplitude', 0, 0.08, 0.001).name('drift distance');
    camera.add(cameraConfig.drift, 'rotationAmplitudeDeg', 0, 2, 0.01).name('drift rotation°');
    camera.add(cameraConfig.drift, 'speed', 0, 0.5, 0.005).name('drift speed');
    camera.add(cameraConfig.drift, 'mouseParallax', 0, 0.2, 0.001).name('parallax');
    camera.add(cameraConfig.hover, 'panStrength', 0, 0.6, 0.005).name('hover pan');
    camera.add(cameraConfig.hover, 'zoomStrength', 0, 0.25, 0.005).name('hover zoom');
    camera.add(cameraConfig.hover, 'durationMs', 100, 2000, 10).name('hover duration');
    camera.add(cameraConfig.hover, 'easing', ['power1.out', 'power2.out', 'power3.out', 'sine.out', 'expo.out']).name('hover ease');
    camera.add(cameraConfig.focus, 'fitMargin', 0.9, 2.2, 0.005).name('focus margin');
    camera.add(cameraConfig.focus, 'durationMs', 100, 3000, 10).name('focus ms');
    const actions = camera.addFolder('Preview / actions');
    actions.add({ goHome: () => void options.cameraRig.returnHome() }, 'goHome').name('Return home');
    const previews: Record<string, () => void> = {};
    for (const page of pagesConfig) {
      previews[page.id] = () => {
        void options.cameraRig.focusPage(page);
      };
      actions.add(previews, page.id).name(`Focus ${page.label}`);
    }

    const hover = gui.addFolder('Hover tint');
    hover.addColor(hoverConfig, 'color').onChange(() => options.hoverTint.refreshSettings());
    hover.add(hoverConfig, 'strength', 0, 0.6, 0.005).onChange(() => options.hoverTint.refreshSettings());
    hover.add(hoverConfig, 'noiseScale', 1, 60, 0.1).onChange(() => options.hoverTint.refreshSettings());
    hover.add(hoverConfig, 'grimeMix', 0, 1, 0.01).onChange(() => options.hoverTint.refreshSettings());
    hover.add(hoverConfig, 'fadeInMs', 20, 2000, 10);
    hover.add(hoverConfig, 'fadeOutMs', 20, 2000, 10);

    const text = gui.addFolder('Wall text');
    text.addColor(textConfig, 'color').onChange(() => this.queueTextRefresh(false));
    text.add(textConfig, 'fitMode', ['box-height', 'fixed']).name('fit mode').onChange(() => this.queueTextRefresh(true));
    text.add(textConfig, 'fixedFontSizePx', 100, 1800, 10).name('fixed px').onChange(() => this.queueTextRefresh(true));
    text.add(textConfig, 'heightFill', 0.2, 1, 0.01).name('height fill').onChange(() => this.queueTextRefresh(true));
    text.add(textConfig, 'widthFill', 0.2, 1, 0.01).name('width fill').onChange(() => this.queueTextRefresh(true));
    text.add(textConfig, 'roughness', 0, 1, 0.01).onChange(() => this.queueTextRefresh(false));
    text.add(textConfig, 'speckle', 0, 1, 0.01).onChange(() => this.queueTextRefresh(false));
    text.add(textConfig, 'revealDurationMs', 50, 2500, 10).onChange(() => this.queueTextRefresh(false));
    text.add(textConfig, 'fadeDurationMs', 50, 2500, 10).onChange(() => this.queueTextRefresh(false));
    text.add(textConfig, 'wipeDirection', ['left-to-right', 'bottom-to-top', 'diagonal']).onChange(() => this.queueTextRefresh(false));

    const crt = gui.addFolder('CRT screen');
    crt.add(crtConfig.shader, 'scanlineIntensity', 0, 1, 0.01).name('scanlines').onChange(() => options.crt.applySettings());
    crt.add(crtConfig.shader, 'scanlineCount', 40, 600, 1).name('scanline count').onChange(() => options.crt.applySettings());
    crt.add(crtConfig.shader, 'barrel', 0, 0.4, 0.005).name('barrel').onChange(() => options.crt.applySettings());
    crt.add(crtConfig.shader, 'rgbMask', 0, 1, 0.01).name('RGB mask').onChange(() => options.crt.applySettings());
    crt.add(crtConfig.shader, 'bloom', 0, 2, 0.01).name('bloom').onChange(() => options.crt.applySettings());
    crt.add(crtConfig.shader, 'vignette', 0, 1, 0.01).name('vignette').onChange(() => options.crt.applySettings());
    crt.add(crtConfig.shader, 'flicker', 0, 0.4, 0.005).name('flicker').onChange(() => options.crt.applySettings());
    crt.add(crtConfig.shader, 'noise', 0, 0.4, 0.005).name('noise').onChange(() => options.crt.applySettings());
    crt.add(crtConfig.shader, 'contrast', 0.6, 1.6, 0.01).onChange(() => options.crt.applySettings());
    crt.add(crtConfig.shader, 'saturation', 0, 2, 0.01).onChange(() => options.crt.applySettings());
    crt.add(crtConfig.display, 'idlePower', 0, 1, 0.01).name('idle power').onChange(() => options.crt.applySettings());
    crt.add(crtConfig.display, 'warmupFlicker', 0, 1.5, 0.01).name('warmup flicker').onChange(() => options.crt.applySettings());
    crt.add(crtConfig.display, 'flipX').name('display flipX').onChange(() => options.crt.applySettings());
    crt.add(crtConfig.display, 'flipY').name('display flipY').onChange(() => options.crt.applySettings());
    crt.add(crtConfig.display, 'rotate90').name('display rotate90').onChange(() => options.crt.applySettings());
    crt.add({ power: () => options.crt.setFocused(true) }, 'power').name('Power on');
    crt.add({ retry: () => void options.crt.retry() }, 'retry').name('Reload GitHub feed');

    const painting = options.page.params as PicturePageParams;
    const paintProxy = {
      offsetX: painting.offset[0],
      offsetY: painting.offset[1],
    };
    const paint = gui.addFolder('Painting');
    paint.add(painting, 'fitMode', ['cover', 'contain']).onChange(() => options.painting.refreshFromConfig());
    paint.add(painting, 'zoom', 0.2, 4, 0.01).onChange(() => options.painting.refreshFromConfig());
    paint.add(paintProxy, 'offsetX', -0.5, 0.5, 0.005).onChange((v: number) => {
      painting.offset[0] = v;
      options.painting.refreshFromConfig();
    });
    paint.add(paintProxy, 'offsetY', -0.5, 0.5, 0.005).onChange((v: number) => {
      painting.offset[1] = v;
      options.painting.refreshFromConfig();
    });
    paint.add(painting, 'flipX').onChange(() => options.painting.refreshFromConfig());
    paint.add(painting, 'flipY').onChange(() => options.painting.refreshFromConfig());
    paint.add(painting, 'rotate90').onChange(() => options.painting.refreshFromConfig());

    const state = gui.addFolder('State');
    state.add({ state: options.transitions.currentState }, 'state').name('transition state').disable();
    state.add({ home: () => void options.transitions.backToRoom() }, 'home').name('Back home');
    state.add({ menu: () => document.getElementById('menu-button')?.click() }, 'menu').name('Toggle menu');

    if (uiConfig.debug.startOpen) gui.open();
    else gui.close();
  }

  private queueTextRefresh(rebuild: boolean): void {
    window.clearTimeout(this.textTimer);
    this.textTimer = window.setTimeout(() => {
      if (rebuild) void this.options.wallText.refreshFontAndLayout();
      else void this.options.wallText.refreshFontAndLayout();
    }, 120);
  }

  destroy(): void {
    window.clearTimeout(this.textTimer);
    this.gui.destroy();
  }
}

