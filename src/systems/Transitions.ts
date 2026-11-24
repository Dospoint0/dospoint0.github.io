import { gsap } from 'gsap';
import { cameraConfig } from '../config/camera.config';
import { sceneConfig } from '../config/scene.config';
import { uiConfig } from '../config/ui.config';
import type { PageConfig } from '../types';
import type { AudioManager } from './AudioManager';
import type { CameraRig } from './CameraRig';
import type { CrtScreen } from './CrtScreen';
import type { GithubData } from './GithubFeed';
import type { Hud } from './Hud';
import type { HoverTint } from './HoverTint';
import type { Interaction } from './Interaction';
import type { NotebookOverlay } from './NotebookOverlay';
import type { RadioModal } from './RadioModal';
import type { RendererCore } from '../core/renderer';
import type { WallText } from './WallText';

type AppState = 'idle' | 'busy' | 'laptop' | 'notebook' | 'radio';

interface TransitionDeps {
  camera: CameraRig;
  renderer: RendererCore;
  audio: AudioManager;
  hud: Hud;
  crt: CrtScreen;
  radio: RadioModal;
  notebook: NotebookOverlay;
  interaction: Interaction;
  hoverTint: HoverTint;
  wallText: WallText;
  githubUpdates: (listener: (data: GithubData) => void) => () => void;
}

/**
 * One place that sequences: camera → audio → shader pass → navigation / overlay.
 * Esc cancels redirect transitions and returns the camera home without leaving
 * a stuck pass or a looping sound.
 */
export class Transitions {
  private readonly deps: TransitionDeps;
  private state: AppState = 'idle';
  private cancelRequested = false;
  private cancelable = false;
  private warpTimeline: gsap.core.Timeline | null = null;
  private warpResolve: ((completed: boolean) => void) | null = null;
  private busy = false;
  private unsubscribeGithub: () => void = () => undefined;
  private closedByUs = false;

  constructor(deps: TransitionDeps) {
    this.deps = deps;
    this.deps.hud.onBack(() => {
      void this.backToRoom();
    });
    this.deps.hud.onRetry(() => {
      this.deps.hud.toast('Retrying the GitHub uplink…');
      this.deps.hud.showRetry(false);
      void this.deps.crt.retry();
    });
    this.deps.hud.onGithubClick(() => this.deps.audio.uiClick());
    this.unsubscribeGithub = deps.githubUpdates((data) => {
      if (this.state === 'laptop') this.deps.hud.showRetry(data.source === 'error');
    });
  }

  get isBusy(): boolean {
    return this.busy;
  }

  get currentState(): AppState {
    return this.state;
  }

  get canCancel(): boolean {
    return this.busy && this.cancelable;
  }

  async activate(page: PageConfig, _source: 'pointer' | 'keyboard' | 'menu' | 'touch'): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.cancelRequested = false;
    this.cancelable = false;
    this.state = 'busy';
    if (this.deps.crt.isFocused) this.deps.crt.setFocused(false);
    this.deps.hud.hideFocusedUi();
    this.deps.interaction.setEnabled(false);
    this.deps.hoverTint.clear();
    this.deps.wallText.hide();
    this.deps.hud.hideKeyboardChip();
    this.deps.hud.hideTouchHint();
    this.deps.audio.uiClick();
    await this.deps.audio.unlock();
    if (page.action.type === 'crt') {
      await this.runCrt(page);
      return;
    }
    if (page.action.type === 'radio') {
      await this.runRadio(page);
      return;
    }
    if (page.action.type === 'notebook') {
      await this.runNotebook(page);
      return;
    }
    await this.runExternal(page);
  }

  private async runExternal(page: PageConfig): Promise<void> {
    this.cancelable = page.transition.cancelable !== false;
    if (this.cancelable) this.deps.hud.showCancel();
    const tickParams = page.params as { tickStartIntervalMs?: number; tickEndIntervalMs?: number };
    const ticks =
      typeof tickParams.tickStartIntervalMs === 'number' && typeof tickParams.tickEndIntervalMs === 'number'
        ? {
            startIntervalMs: tickParams.tickStartIntervalMs,
            endIntervalMs: tickParams.tickEndIntervalMs,
            durationMs:
              (cameraConfig.focus.durationMs + page.transition.holdMs + page.transition.durationMs) *
              (this.shouldReduce() ? uiConfig.reducedMotion.durationScale : 1),
          }
        : null;
    if (ticks) this.deps.audio.startTicks(ticks);
    for (const cue of page.audio.transition ?? []) void this.deps.audio.play(cue);

    await this.deps.camera.focusPage(page);
    if (this.cancelRequested) return;
    await this.wait(page.transition.holdMs);
    if (this.cancelRequested) return;
    const completed = page.transition.type === 'none' ? true : await this.runWarp(page);
    if (!completed || this.cancelRequested) return;

    this.deps.hud.hideCancel();
    this.deps.audio.stopTicks();
    this.busy = false;
    this.cancelable = false;
    this.state = 'idle';
    const url = page.action.url;
    if (!url) {
      this.deps.hud.toast('This page needs a URL in pages.config.ts.');
      this.deps.renderer.setWarp(false);
      await this.deps.camera.returnHome();
      this.deps.interaction.setEnabled(true);
      return;
    }
    if (page.action.target === 'new-tab') {
      window.open(url, '_blank', 'noopener,noreferrer');
      this.deps.renderer.setWarp(false);
      await this.deps.camera.returnHome();
      this.deps.interaction.setEnabled(true);
      this.state = 'idle';
    } else {
      window.location.assign(url);
      // Hash / same-document navigation does not unload; never leave a pass on.
      this.deps.renderer.setWarp(false);
      this.deps.renderer.setWarpProgress(0);
      this.deps.renderer.setWarpFade(0);
    }
  }

  private async runCrt(page: PageConfig): Promise<void> {
    this.cancelable = false;
    this.deps.crt.setFocused(true);
    void this.deps.audio.play('crt_on');
    if (this.cancelRequested) return;
    await this.deps.camera.focusPage(page);
    if (this.cancelRequested) return;
    this.state = 'laptop';
    this.busy = false;
    this.deps.hud.showBack();
    const laptop = page.params as { profileUrl?: string; showProfileLink?: boolean };
    if (laptop.showProfileLink !== false) {
      this.deps.hud.showGithub(page.action.url ?? laptop.profileUrl ?? 'https://github.com/Dospoint0');
    }
    this.deps.hud.showRetry(this.deps.crt.isOffline);
    this.deps.hud.setStatus('GitHub uplink open');
    this.deps.interaction.setEnabled(false);
  }

  private async runRadio(page: PageConfig): Promise<void> {
    this.cancelable = false;
    const params = page.params as { zoomBeforeOpen?: boolean; openDelayMs?: number };
    if (params.zoomBeforeOpen !== false) await this.deps.camera.focusPage(page);
    if (this.cancelRequested) return;
    await this.wait(params.openDelayMs ?? 300);
    if (this.cancelRequested) return;
    this.state = 'radio';
    this.busy = false;
    this.deps.hud.hideFocusedUi();
    this.deps.radio.open();
  }

  private async runNotebook(page: PageConfig): Promise<void> {
    this.cancelable = false;
    await this.deps.camera.focusPage(page);
    if (this.cancelRequested) return;
    this.state = 'notebook';
    this.busy = false;
    this.deps.hud.hideFocusedUi();
    this.deps.notebook.open();
  }

  /** Full-screen liquid / spiral transition; resolves false if Esc cancels. */
  private runWarp(page: PageConfig): Promise<boolean> {
    const reduced = this.shouldReduce();
    const duration = this.seconds(page.transition.durationMs);
    const fadeColor = page.transition.fadeColor ?? '#0a0a09';
    this.deps.renderer.setWarpFadeColor(fadeColor);
    this.deps.renderer.setWarpTuning(
      sceneConfig.warp.amplitude,
      sceneConfig.warp.frequency,
      sceneConfig.warp.speed,
      sceneConfig.warp.chromatic,
      sceneConfig.warp.spiralTurns,
      sceneConfig.warp.noise,
    );
    this.deps.renderer.setWarp(true, page.transition.warpMode ?? 'ripple');
    this.deps.renderer.setWarpProgress(0);
    this.deps.renderer.setWarpFade(0);
    return new Promise<boolean>((resolve) => {
      this.warpResolve = resolve;
      const proxy = { progress: 0, fade: 0 };
      this.warpTimeline?.kill();
      this.warpTimeline = gsap.timeline({
        onUpdate: () => {
          this.deps.renderer.setWarpProgress(proxy.progress);
          this.deps.renderer.setWarpFade(proxy.fade);
        },
        onComplete: () => {
          this.warpTimeline = null;
          this.warpResolve = null;
          resolve(true);
        },
      });
      this.warpTimeline.to(proxy, { progress: 1, duration, ease: 'power2.in' }, 0);
      this.warpTimeline.to(proxy, { fade: 1, duration: duration * 0.62, ease: 'power2.in' }, duration * 0.38);
      if (reduced) {
        this.warpTimeline.timeScale(6);
      }
    });
  }

  cancel(): void {
    if (!this.busy || !this.cancelable) return;
    this.cancelRequested = true;
    this.cancelable = false;
    this.warpTimeline?.kill();
    this.warpTimeline = null;
    this.warpResolve?.(false);
    this.warpResolve = null;
    this.deps.renderer.setWarpProgress(0);
    this.deps.renderer.setWarpFade(0);
    this.deps.renderer.setWarp(false);
    this.deps.audio.stopTicks();
    this.deps.audio.stopAll();
    this.deps.hud.hideCancel();
    this.deps.hud.toast('Transition cancelled');
    this.busy = false;
    this.state = 'idle';
    void this.deps.camera.returnHome();
    this.deps.interaction.setEnabled(true);
  }

  async backToRoom(): Promise<void> {
    this.cancelRequested = true;
    this.warpTimeline?.kill();
    this.warpTimeline = null;
    this.warpResolve?.(false);
    this.warpResolve = null;
    this.deps.renderer.setWarp(false);
    this.deps.renderer.setWarpProgress(0);
    this.deps.renderer.setWarpFade(0);
    if (this.state === 'radio' && this.deps.radio.isOpen) {
      this.closedByUs = true;
      this.deps.radio.close();
      this.closedByUs = false;
    }
    if (this.state === 'notebook' && this.deps.notebook.isOpen) {
      this.closedByUs = true;
      this.deps.notebook.close();
      this.closedByUs = false;
    }
    this.deps.crt.setFocused(false);
    this.deps.hud.hideFocusedUi();
    this.deps.hud.hideKeyboardChip();
    this.deps.audio.stopTicks();
    this.deps.renderer.setWarp(false);
    this.deps.hoverTint.clear();
    this.deps.wallText.hide();
    this.state = 'idle';
    this.busy = false;
    this.cancelable = false;
    this.deps.interaction.setEnabled(true);
    await this.deps.camera.returnHome();
  }

  onRadioClosed(): void {
    if (this.closedByUs) return;
    if (this.state !== 'radio') return;
    this.state = 'idle';
    this.deps.crt.setFocused(false);
    this.deps.interaction.setEnabled(true);
    void this.deps.camera.returnHome();
    this.deps.hud.hideFocusedUi();
  }

  onNotebookClosed(): void {
    if (this.closedByUs) return;
    if (this.state !== 'notebook') return;
    this.state = 'idle';
    this.deps.crt.setFocused(false);
    this.deps.interaction.setEnabled(true);
    void this.deps.camera.returnHome();
    this.deps.hud.hideFocusedUi();
  }

  /** Escape routing priority: cancel redirect → close overlay → leave focus. */
  handleEscape(): boolean {
    if (this.busy && this.cancelable) {
      this.cancel();
      return true;
    }
    if (this.busy) {
      void this.backToRoom();
      return true;
    }
    if (this.deps.radio.isOpen) {
      this.deps.radio.close();
      return true;
    }
    if (this.deps.notebook.isOpen) {
      this.deps.notebook.close();
      return true;
    }
    if (this.state === 'laptop') {
      void this.backToRoom();
      return true;
    }
    return false;
  }

  onPageHide(): void {
    this.deps.audio.stopAll();
    this.deps.audio.stopTicks();
    this.deps.renderer.setWarp(false);
  }

  /** bfcache / reload-safe reset: no stuck pass, no audio, CAM_home again. */
  reset(): void {
    this.cancelRequested = true;
    this.warpTimeline?.kill();
    this.warpTimeline = null;
    this.warpResolve?.(false);
    this.warpResolve = null;
    this.deps.renderer.setWarp(false);
    this.deps.renderer.setWarpProgress(0);
    this.deps.renderer.setWarpFade(0);
    this.deps.audio.stopAll();
    this.deps.audio.stopTicks();
    this.deps.crt.setFocused(false);
    this.closedByUs = true;
    if (this.deps.radio.isOpen) this.deps.radio.close();
    if (this.deps.notebook.isOpen) this.deps.notebook.close();
    this.closedByUs = false;
    this.deps.hud.hideAll();
    this.deps.hoverTint.clear();
    this.deps.wallText.hide();
    this.deps.camera.snapHome();
    this.deps.interaction.setEnabled(true);
    this.state = 'idle';
    this.busy = false;
    this.cancelable = false;
    document.body.classList.remove('radio-open', 'notebook-open');
  }

  dispose(): void {
    this.warpTimeline?.kill();
    this.unsubscribeGithub();
  }

  private wait(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => window.setTimeout(resolve, this.seconds(ms) * 1000));
  }

  private seconds(ms: number): number {
    const reduced = this.shouldReduce();
    return Math.max(0.001, (ms / 1000) * (reduced ? uiConfig.reducedMotion.durationScale : 1));
  }

  private shouldReduce(): boolean {
    return (
      cameraConfig.reducedMotion.disableDrift &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }
}
