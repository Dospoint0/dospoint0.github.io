import { Scene } from 'three';
import { sceneConfig } from './config/scene.config';
import { cameraConfig } from './config/camera.config';
import { pagesConfig, pageById } from './config/pages.config';
import { textConfig } from './config/text.config';
import { uiConfig } from './config/ui.config';
import { audioConfig } from './config/audio.config';
import { hoverConfig } from './config/hover.config';
import { crtConfig } from './config/crt.config';
import { assetUrl } from './core/urls';
import { LoadingScreen } from './core/loadingScreen';
import { ModelLoader } from './core/loader';
import { RendererCore } from './core/renderer';
import { ResizeManager } from './core/resize';
import { FrameLoop } from './core/loop';
import { buildSceneModel } from './core/scene';
import { AudioManager } from './systems/AudioManager';
import { CameraRig } from './systems/CameraRig';
import { CrtScreen } from './systems/CrtScreen';
import { GithubFeed } from './systems/GithubFeed';
import { Hud } from './systems/Hud';
import { HoverTint } from './systems/HoverTint';
import { Interaction } from './systems/Interaction';
import { Menu } from './systems/Menu';
import { NotebookOverlay } from './systems/NotebookOverlay';
import { PaintingScreen } from './systems/PaintingScreen';
import { RadioModal } from './systems/RadioModal';
import { Transitions } from './systems/Transitions';
import { WallText } from './systems/WallText';
import type { PageConfig, SceneModel } from './types';

const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

export class AtticApp {
  private readonly root: HTMLElement;
  private readonly scene = new Scene();
  private readonly canvas: HTMLCanvasElement;
  private readonly sceneShell: HTMLElement;
  private readonly loading: LoadingScreen;
  private readonly loader = new ModelLoader(sceneConfig.dracoDecoderPath);
  private model: SceneModel | null = null;
  private cameraRig: CameraRig | null = null;
  private renderer: RendererCore | null = null;
  private loop: FrameLoop | null = null;
  private resize: ResizeManager | null = null;
  private interaction: Interaction | null = null;
  private hoverTint: HoverTint | null = null;
  private wallText: WallText | null = null;
  private painting: PaintingScreen | null = null;
  private crt: CrtScreen | null = null;
  private feed: GithubFeed | null = null;
  private audio: AudioManager | null = null;
  private hud: Hud | null = null;
  private menu: Menu | null = null;
  private radio: RadioModal | null = null;
  private notebook: NotebookOverlay | null = null;
  private transitions: Transitions | null = null;
  private debug: { destroy: () => void } | null = null;
  private disposed = false;
  private readonly onKeyDown = (event: KeyboardEvent): void => this.handleKeyDown(event);
  private readonly onPageHide = (): void => this.transitions?.onPageHide();
  private readonly onPageShow = (event: PageTransitionEvent): void => {
    if (event.persisted) this.resetFromBfcache();
  };
  private readonly onReducedMotion = (event: MediaQueryListEvent): void => {
    this.cameraRig?.setReducedMotion(event.matches);
    this.wallText?.refreshFontAndLayout().catch(() => undefined);
  };

  constructor(root: HTMLElement) {
    this.root = root;
    this.canvas = root.querySelector<HTMLCanvasElement>('#scene-canvas')!;
    this.sceneShell = root.querySelector<HTMLElement>('#scene-shell')!;
    this.loading = new LoadingScreen(root.querySelector<HTMLElement>('#loading-screen')!, {
      minDurationMs: uiConfig.loading.minDurationMs,
      fadeDurationMs: uiConfig.loading.fadeDurationMs,
      showPercent: uiConfig.loading.showPercent,
    });
  }

  async init(): Promise<void> {
    try {
      document.title = uiConfig.site.title;
      const metaDescription = document.querySelector<HTMLMetaElement>('meta[name="description"]');
      if (metaDescription) metaDescription.content = uiConfig.site.description;
      const brandTitle = this.root.querySelector<HTMLElement>('.brand-title');
      const brandTag = this.root.querySelector<HTMLElement>('.brand-tag');
      if (brandTitle) brandTitle.textContent = uiConfig.site.brand;
      if (brandTag) brandTag.textContent = uiConfig.site.tagline;
      this.loading.setStatus('Setting the table', 'Loading the brush font');
      this.loading.setProgress(0.03);
      await this.loadBrushFont();
      this.loading.setProgress(0.08);

      this.loading.setStatus('Opening the room', 'models/home.glb · Meshopt + WebP');
      const gltf = await this.loader.load(sceneConfig.modelPath, (progress) => {
        const ratio = progress.total > 0 ? progress.ratio : Math.min(0.94, progress.loaded / 2_500_000);
        this.loading.setProgress(0.08 + ratio * 0.67, undefined, {
          loaded: progress.loaded,
          total: progress.total,
        });
      });
      this.loading.setProgress(0.78, 'Baking the room');

      this.model = buildSceneModel(gltf, { anisotropy: sceneConfig.texture.anisotropy });
      this.scene.add(this.model.root);
      this.scene.background = null;

      this.cameraRig = new CameraRig(this.model, this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight));
      this.cameraRig.setReducedMotion(reducedMotionQuery.matches);
      this.scene.add(this.cameraRig.camera);

      this.renderer = new RendererCore(this.canvas, this.scene, this.cameraRig.camera, {
        antialias: sceneConfig.renderer.antialias,
        alpha: sceneConfig.renderer.alpha,
        powerPreference: sceneConfig.renderer.powerPreference,
        preserveDrawingBuffer: sceneConfig.renderer.preserveDrawingBuffer,
        pixelRatio: sceneConfig.renderer.pixelRatio,
        background: sceneConfig.background,
      });
      this.renderer.setToneMapping(sceneConfig.toneMapping);
      this.renderer.setExposure(sceneConfig.exposure);
      this.renderer.setGrade(sceneConfig.grade.brightness, sceneConfig.grade.contrast, sceneConfig.grade.saturation);

      this.loading.setProgress(0.84, 'Hanging the painting');
      this.hoverTint = new HoverTint(this.model);
      const picturePage = pageById.get('picture')!;
      this.painting = new PaintingScreen(this.model, picturePage, this.hoverTint.uniformsFor('picture'), sceneConfig.texture.anisotropy);
      await this.painting.load();
      this.loading.setProgress(0.9, 'Tuning the terminal');
      const laptopPage = pageById.get('laptop')!;
      this.feed = new GithubFeed();
      this.crt = new CrtScreen(this.model, laptopPage, this.feed);

      this.wallText = new WallText(this.scene, this.model, sceneConfig.texture.anisotropy);
      await this.wallText.prepareFont();
      this.loading.setProgress(0.95, 'Finding the wall text');

      this.audio = new AudioManager();
      this.bindVolumeControl();
      this.hud = new Hud(this.root);
      this.hud.setMuted(this.audio.isMuted);
      this.hud.onMuteToggle(() => {
        const muted = this.audio!.toggleMuted();
        this.hud!.setMuted(muted);
        if (!muted) this.audio!.uiClick();
      });

      this.radio = new RadioModal({
        root: this.root.querySelector<HTMLElement>('#radio-modal')!,
        audio: this.audio,
        onClose: () => this.transitions?.onRadioClosed(),
      });
      const notebookPage = pageById.get('notebook')!;
      this.notebook = new NotebookOverlay({
        root: this.root.querySelector<HTMLElement>('#notebook-modal')!,
        note: (notebookPage.params as { note?: string }).note,
        onClose: () => this.transitions?.onNotebookClosed(),
      });

      this.interaction = new Interaction(
        this.canvas,
        this.root.querySelector<HTMLElement>('#keyboard-proxies')!,
        this.model,
        this.cameraRig.camera,
        {
          onHover: (page, source) => this.onHover(page, source),
          onActivate: (page, source) => this.onActivate(page, source),
          onKeyboardFocus: (page) => {
            this.hud?.showKeyboardChip(page.label, page.descriptor);
            this.sceneShell.classList.add('keyboard-focus');
          },
          onKeyboardBlur: () => {
            this.hud?.hideKeyboardChip();
            this.sceneShell.classList.remove('keyboard-focus');
          },
          onTouchPreview: (page) => this.hud?.showTouchHint(page.label),
          onTouchClear: () => this.hud?.hideTouchHint(),
          onPointerParallax: (x, y, width, height) => this.cameraRig?.setPointer(x, y, width, height),
        },
      );

      this.transitions = new Transitions({
        camera: this.cameraRig,
        renderer: this.renderer,
        audio: this.audio,
        hud: this.hud,
        crt: this.crt,
        radio: this.radio,
        notebook: this.notebook,
        interaction: this.interaction,
        hoverTint: this.hoverTint,
        wallText: this.wallText,
        githubUpdates: (listener) => this.feed!.onUpdate(listener),
      });

      this.menu = new Menu({
        sceneShell: this.sceneShell,
        button: this.root.querySelector<HTMLButtonElement>('#menu-button')!,
        panel: this.root.querySelector<HTMLElement>('#menu-panel')!,
        onActivate: (page) => void this.transitions?.activate(page, 'menu'),
        onOpenChange: (open) => this.onMenuOpenChange(open),
      });

      this.loop = new FrameLoop();
      this.loop.add((delta, elapsed) => this.frame(delta, elapsed));
      this.loop.start();

      this.resize = new ResizeManager(this.sceneShell, ({ width, height, dpr }) => this.handleResize(width, height, dpr));
      this.handleResize(this.sceneShell.clientWidth, this.sceneShell.clientHeight, window.devicePixelRatio);

      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('pagehide', this.onPageHide);
      window.addEventListener('pageshow', this.onPageShow);
      reducedMotionQuery.addEventListener('change', this.onReducedMotion);

      if (new URLSearchParams(window.location.search).has(uiConfig.debug.queryFlag)) {
        const { DebugGui } = await import('./systems/DebugGui');
        this.debug = new DebugGui({
          sceneConfig,
          cameraConfig,
          textConfig,
          hoverConfig,
          crtConfig,
          page: picturePage,
          renderer: this.renderer,
          cameraRig: this.cameraRig,
          hoverTint: this.hoverTint,
          wallText: this.wallText,
          painting: this.painting,
          crt: this.crt,
          transitions: this.transitions,
          resize: () => this.handleResize(this.sceneShell.clientWidth, this.sceneShell.clientHeight, window.devicePixelRatio),
        });
      }

      this.loading.setProgress(1, 'Ready');
      await this.waitFrames(2);
      await this.loading.finish();
      document.body.dataset.ready = 'true';
      this.root.setAttribute('data-ready', 'true');
      this.hud.setStatus('The attic is ready. Tab through the objects or open the menu.');
      this.exposeDebugHandle();
    } catch (error) {
      console.error('[app] Initialisation failed', error);
      const message = error instanceof Error ? error.message : String(error);
      this.loading.fail(message);
      throw error;
    }
  }

  private async loadBrushFont(): Promise<void> {
    try {
      const face = new FontFace(
        textConfig.fontFamilyName,
        `url("${assetUrl(textConfig.fontFile)}")`,
        { weight: String(textConfig.fontWeight), display: 'swap' },
      );
      await face.load();
      document.fonts.add(face);
      document.documentElement.style.setProperty('--font-display', textConfig.fontFamily);
      await document.fonts.ready;
    } catch (error) {
      console.warn('[fonts] Brush font could not load; using CSS fallbacks.', error);
    }
  }

  private bindVolumeControl(): void {
    const slider = this.root.querySelector<HTMLInputElement>('#master-volume');
    const output = this.root.querySelector<HTMLOutputElement>('#master-volume-value');
    if (!slider || !this.audio) return;
    const sync = (): void => {
      const value = Number(slider.value);
      this.audio!.setMasterVolume(value);
      if (output) output.textContent = `${Math.round(value * 100)}%`;
    };
    slider.value = String(audioConfig.masterVolume);
    if (output) output.textContent = `${Math.round(audioConfig.masterVolume * 100)}%`;
    slider.addEventListener('input', sync);
  }

  private onHover(page: PageConfig | null, source: 'pointer' | 'touch' | 'keyboard'): void {
    if (page) {
      this.hoverTint?.setHovered(page.id);
      this.wallText?.show(page.label);
      const group = this.model?.nav.get(page.id) ?? null;
      this.cameraRig?.setHovered(group);
      this.audio?.uiHover();
      if (source === 'touch') this.hud?.showTouchHint(page.label);
    } else {
      this.hoverTint?.clear();
      this.wallText?.hide();
      this.cameraRig?.setHovered(null);
      this.hud?.hideTouchHint();
    }
  }

  private onActivate(page: PageConfig, source: 'pointer' | 'touch' | 'keyboard' | 'menu'): void {
    if (this.menu?.isOpen) return;
    this.hud?.hideTouchHint();
    void this.transitions?.activate(page, source);
  }

  private onMenuOpenChange(open: boolean): void {
    document.body.classList.toggle('menu-open', open);
    if (open) {
      this.interaction?.setEnabled(false);
      this.hoverTint?.clear();
      this.wallText?.hide();
      this.hud?.hideKeyboardChip();
      this.sceneShell.classList.remove('keyboard-focus');
      this.hud?.hideTouchHint();
      this.audio?.uiClick();
    } else {
      this.syncInteraction();
    }
  }

  private syncInteraction(): void {
    const busy = this.transitions?.isBusy ?? false;
    const state = this.transitions?.currentState ?? 'idle';
    const overlay = (this.radio?.isOpen ?? false) || (this.notebook?.isOpen ?? false);
    const enabled = !(this.menu?.isOpen ?? false) && !busy && !overlay && state === 'idle';
    this.interaction?.setEnabled(enabled);
  }

  private frame(delta: number, elapsed: number): void {
    if (this.disposed) return;
    this.interaction?.update(delta);
    this.cameraRig?.update(delta, elapsed);
    this.hoverTint?.update(delta);
    this.wallText?.update(delta, elapsed);
    this.crt?.update(delta, elapsed);
    this.renderer?.setWarpTime(elapsed);
    this.renderer?.render(delta);
  }

  private handleResize(width: number, height: number, dpr: number): void {
    if (!this.renderer || !this.cameraRig) return;
    const ratio = Math.min(dpr, sceneConfig.renderer.pixelRatio);
    this.renderer.setSize(width, height, ratio);
    this.cameraRig.setAspect(width / Math.max(1, height));
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (this.menu?.isOpen && uiConfig.menu.closeOnEscape) {
        void this.menu.close();
        return;
      }
      if (this.transitions?.handleEscape()) return;
      if (this.interaction?.hoveredPage) {
        this.interaction.setEnabled(true);
        this.hud?.hideTouchHint();
        this.cameraRig?.setHovered(null);
        this.hoverTint?.clear();
        this.wallText?.hide();
      }
      return;
    }
    if ((event.key === 'l' || event.key === 'L') && this.transitions?.currentState === 'laptop') {
      const link = this.root.querySelector<HTMLAnchorElement>('#hud-github');
      link?.click();
    }
  }

  private resetFromBfcache(): void {
    this.menu?.close(false).catch(() => undefined);
    this.transitions?.reset();
    this.crt?.setFocused(false);
    this.audio?.stopAll();
    document.body.classList.remove('menu-open', 'radio-open', 'notebook-open');
    this.syncInteraction();
    this.hud?.hideAll();
    this.hud?.setStatus('Returned to the room.');
  }

  private exposeDebugHandle(): void {
    (window as Window & { __attic?: unknown }).__attic = {
      app: this,
      cameraRig: this.cameraRig,
      model: this.model,
      renderer: this.renderer,
      transitions: this.transitions,
      pages: pagesConfig,
      homeSource: this.cameraRig?.homeSource,
      cameraConfig,
      sceneConfig,
      textConfig,
    };
  }

  private waitFrames(count: number): Promise<void> {
    return new Promise((resolve) => {
      let left = count;
      const step = (): void => {
        left--;
        if (left <= 0) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('pagehide', this.onPageHide);
    window.removeEventListener('pageshow', this.onPageShow);
    reducedMotionQuery.removeEventListener('change', this.onReducedMotion);
    this.loop?.dispose();
    this.resize?.dispose();
    this.debug?.destroy();
    this.interaction?.dispose();
    this.menu?.dispose();
    this.transitions?.dispose();
    this.radio?.dispose();
    this.notebook?.dispose();
    this.crt?.dispose();
    this.painting?.dispose();
    this.wallText?.dispose();
    this.hoverTint?.dispose();
    this.feed?.dispose();
    this.audio?.dispose();
    this.renderer?.dispose();
    this.loader.dispose();
    this.model?.dispose();
    this.scene.clear();
  }
}

