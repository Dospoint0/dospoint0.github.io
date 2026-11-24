/**
 * Loading overlay with real byte progress when available.
 * Keeps a minimum on-screen time so the UI doesn't flash.
 */
export class LoadingScreen {
  private readonly root: HTMLElement;
  private readonly bar: HTMLElement;
  private readonly percent: HTMLElement;
  private readonly status: HTMLElement;
  private readonly detail: HTMLElement;
  private readonly progressbar: HTMLElement;
  private readonly fadeDurationMs: number;
  private shownAt = performance.now();
  private target = 0;
  private displayed = 0;
  private raf = 0;
  private active = true;

  constructor(root: HTMLElement, options: { minDurationMs: number; fadeDurationMs: number; showPercent: boolean }) {
    this.root = root;
    this.bar = root.querySelector<HTMLElement>('[data-loading-bar]')!;
    this.percent = root.querySelector<HTMLElement>('[data-loading-percent]')!;
    this.status = root.querySelector<HTMLElement>('[data-loading-status]')!;
    this.detail = root.querySelector<HTMLElement>('[data-loading-detail]')!;
    this.progressbar = root.querySelector<HTMLElement>('[role="progressbar"]')!;
    this.fadeDurationMs = options.fadeDurationMs;
    this.shownAt = performance.now();
    this.minDuration = options.minDurationMs;
    this.percent.hidden = !options.showPercent;
    root.style.setProperty('--loading-fade', `${options.fadeDurationMs}ms`);
    this.tick();
  }

  private readonly minDuration: number;

  setProgress(ratio: number, phase?: string, bytes?: { loaded: number; total: number }): void {
    this.target = Math.max(this.target, Math.min(1, ratio));
    if (phase) this.status.textContent = phase;
    if (bytes && bytes.total > 0) {
      this.detail.textContent = `${(bytes.loaded / 1e6).toFixed(1)} / ${(bytes.total / 1e6).toFixed(1)} MB`;
    }
  }

  setStatus(phase: string, detail = ''): void {
    this.status.textContent = phase;
    if (detail) this.detail.textContent = detail;
  }

  async finish(): Promise<void> {
    if (!this.active) return;
    this.target = 1;
    const wait = Math.max(0, this.minDuration - (performance.now() - this.shownAt));
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    await new Promise<void>((resolve) => {
      const check = (): void => {
        if (!this.active) return resolve();
        if (this.displayed >= 0.999) resolve();
        else requestAnimationFrame(check);
      };
      check();
    });
    this.root.classList.add('is-leaving');
    window.setTimeout(() => {
      this.root.hidden = true;
      this.active = false;
      cancelAnimationFrame(this.raf);
    }, this.fadeDurationMs);
  }

  fail(message: string): void {
    this.active = false;
    cancelAnimationFrame(this.raf);
    this.root.classList.add('is-error');
    this.status.textContent = 'The attic door is stuck';
    this.detail.textContent = message;
    this.percent.textContent = '!';
  }

  private tick = (): void => {
    if (!this.active) return;
    this.displayed += (this.target - this.displayed) * 0.14;
    if (this.target >= 1 && this.displayed > 0.999) this.displayed = 1;
    const pct = Math.round(this.displayed * 100);
    this.bar.style.transform = `scaleX(${this.displayed.toFixed(4)})`;
    this.percent.textContent = `${pct}%`;
    this.percent.setAttribute('aria-valuenow', String(pct));
    this.progressbar.setAttribute('aria-valuenow', String(pct));
    this.raf = requestAnimationFrame(this.tick);
  };
}
