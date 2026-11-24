import { uiConfig } from '../config/ui.config';

/**
 * Small DOM chrome that sits above the 3D scene: focus chips, cancel hint,
 * GitHub link while zoomed, and the mute toggle.
 */
export class Hud {
  private readonly back: HTMLButtonElement;
  private readonly github: HTMLAnchorElement;
  private readonly cancel: HTMLElement;
  private readonly keyboard: HTMLElement;
  private readonly touch: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly mute: HTMLButtonElement;
  private readonly muteLabel: HTMLElement;
  private readonly retry: HTMLButtonElement;
  private readonly status: HTMLElement;
  private toastTimer = 0;
  private touchTimer = 0;

  constructor(root: HTMLElement) {
    this.back = this.require<HTMLButtonElement>(root, '#hud-back');
    this.github = this.require<HTMLAnchorElement>(root, '#hud-github');
    this.cancel = this.require<HTMLElement>(root, '#hud-cancel');
    this.keyboard = this.require<HTMLElement>(root, '#hud-keyboard');
    this.touch = this.require<HTMLElement>(root, '#hud-touch');
    this.toastEl = this.require<HTMLElement>(root, '#hud-toast');
    this.mute = this.require<HTMLButtonElement>(root, '#mute-button');
    this.muteLabel = this.require<HTMLElement>(root, '#mute-label');
    this.retry = this.require<HTMLButtonElement>(root, '#hud-retry');
    this.status = this.require<HTMLElement>(root, '#hud-status');
    this.back.textContent = uiConfig.hud.backLabel;
    this.github.textContent = `${uiConfig.hud.laptopLinkLabel} ↗`;
    this.cancel.textContent = uiConfig.hud.cancelHint;
    this.hide(this.back);
    this.hide(this.github);
    this.hide(this.cancel);
    this.hide(this.keyboard);
    this.hide(this.touch);
    this.hide(this.toastEl);
    this.hide(this.retry);
  }

  private require<T extends HTMLElement>(root: HTMLElement, selector: string): T {
    const element = root.querySelector<T>(selector);
    if (!element) throw new Error(`HUD element ${selector} is missing`);
    return element;
  }

  onMuteToggle(callback: () => void): void {
    this.mute.addEventListener('click', callback);
  }

  onBack(callback: () => void): void {
    this.back.addEventListener('click', callback);
  }

  onRetry(callback: () => void): void {
    this.retry.addEventListener('click', callback);
  }

  onGithubClick(callback: () => void): void {
    this.github.addEventListener('click', callback);
  }

  setMuted(muted: boolean): void {
    this.mute.setAttribute('aria-pressed', String(muted));
    this.mute.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    this.mute.classList.toggle('is-muted', muted);
    this.muteLabel.textContent = muted ? 'Sound off' : 'Sound on';
  }

  showBack(): void {
    this.show(this.back);
  }

  hideBack(): void {
    this.hide(this.back);
  }

  showGithub(url: string): void {
    this.github.href = url;
    this.show(this.github);
  }

  hideGithub(): void {
    this.hide(this.github);
  }

  showCancel(): void {
    this.show(this.cancel);
  }

  hideCancel(): void {
    this.hide(this.cancel);
  }

  showKeyboardChip(pageLabel: string, descriptor: string): void {
    this.keyboard.textContent = `${pageLabel} — ${descriptor} · press Enter to open`;
    this.show(this.keyboard);
  }

  hideKeyboardChip(): void {
    this.hide(this.keyboard);
  }

  showTouchHint(pageLabel: string): void {
    this.touch.textContent = `Tap again to open ${pageLabel}`;
    this.show(this.touch);
    window.clearTimeout(this.touchTimer);
    this.touchTimer = window.setTimeout(() => this.hide(this.touch), 3200);
  }

  hideTouchHint(): void {
    this.hide(this.touch);
  }

  showRetry(visible: boolean): void {
    if (visible) this.show(this.retry);
    else this.hide(this.retry);
  }

  setStatus(text: string): void {
    this.status.textContent = text;
  }

  toast(message: string, duration = 2600): void {
    this.toastEl.textContent = message;
    this.show(this.toastEl);
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.hide(this.toastEl), duration);
  }

  hideFocusedUi(): void {
    this.hideBack();
    this.hideGithub();
    this.hideCancel();
    this.showRetry(false);
  }

  hideAll(): void {
    this.hideFocusedUi();
    this.hideKeyboardChip();
    this.hideTouchHint();
    this.hide(this.toastEl);
    this.hide(this.cancel);
  }

  private show(element: HTMLElement): void {
    element.hidden = false;
    requestAnimationFrame(() => element.classList.add('is-visible'));
  }

  private hide(element: HTMLElement): void {
    element.classList.remove('is-visible');
    element.hidden = true;
  }
}
