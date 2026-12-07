const fullFadeMs = 900;

export class ProjectionLighting {
  /** Shared uniform: 0 = night, 1 = day. Dynamic materials can bind the same object. */
  readonly dayAmount = { value: 1 };
  private fade?: { from: number; to: number; start: number; duration: number };

  get moving() { return this.fade !== undefined; }
  get nextToggle() { return (this.fade?.to ?? this.dayAmount.value) >= 0.5 ? 0 : 1; }

  setAmount(amount: number) {
    this.dayAmount.value = Math.max(0, Math.min(1, amount));
    this.fade = undefined;
  }

  toggle(now: number, reducedMotion = false) {
    const to = this.nextToggle;
    const from = this.dayAmount.value;
    if (reducedMotion || to === from) this.setAmount(to);
    else this.fade = { from, to, start: now, duration: Math.max(180, fullFadeMs * Math.abs(to - from)) };
  }

  step(now: number, reducedMotion = false) {
    if (!this.fade) return false;
    const { from, to, start, duration } = this.fade;
    const t = Math.max(0, Math.min(1, (now - start) / duration));
    if (t === 1 || reducedMotion) this.setAmount(to);
    else this.dayAmount.value = from + (to - from) * t * t * (3 - 2 * t);
    return true;
  }
}
