export interface ResizeMetrics {
  width: number;
  height: number;
  dpr: number;
}

/** ResizeObserver + orientation changes, coalesced into one rAF callback. */
export class ResizeManager {
  private raf = 0;
  private readonly observer: ResizeObserver;
  private readonly onResize = (): void => this.schedule();

  constructor(
    private readonly element: HTMLElement,
    private readonly callback: (metrics: ResizeMetrics) => void,
  ) {
    this.observer = new ResizeObserver(this.onResize);
    this.observer.observe(element);
    window.addEventListener('resize', this.onResize, { passive: true });
    window.addEventListener('orientationchange', this.onResize, { passive: true });
    this.schedule();
  }

  schedule(): void {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      // clientWidth/Height ignore CSS transforms (the menu scales the shell).
      const width = Math.max(1, Math.round(this.element.clientWidth));
      const height = Math.max(1, Math.round(this.element.clientHeight));
      this.callback({ width, height, dpr: window.devicePixelRatio || 1 });
    });
  }

  dispose(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.observer.disconnect();
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('orientationchange', this.onResize);
  }
}
