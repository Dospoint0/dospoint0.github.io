export type FrameCallback = (delta: number, elapsed: number) => void;

/**
 * One RAF loop for the whole app. Pauses when the tab is hidden and emits a
 * resync on return so camera jumps / audio are not surprising.
 */
export class FrameLoop {
  private callbacks = new Set<FrameCallback>();
  private raf = 0;
  private last = 0;
  private elapsed = 0;
  private running = false;
  private readonly onVisibility = (): void => {
    if (document.hidden) this.pause();
    else this.start(true);
  };

  constructor() {
    document.addEventListener('visibilitychange', this.onVisibility, { passive: true });
  }

  add(callback: FrameCallback): () => void {
    this.callbacks.add(callback);
    return () => this.callbacks.delete(callback);
  }

  start(resumed = false): void {
    if (this.running || document.hidden) return;
    this.running = true;
    this.last = performance.now();
    if (resumed) this.elapsed = this.last / 1000;
    this.raf = requestAnimationFrame(this.tick);
  }

  pause(): void {
    if (!this.running) return;
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    const delta = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.elapsed += delta;
    for (const callback of this.callbacks) callback(delta, this.elapsed);
    this.raf = requestAnimationFrame(this.tick);
  };

  dispose(): void {
    this.pause();
    this.callbacks.clear();
    document.removeEventListener('visibilitychange', this.onVisibility);
  }
}
