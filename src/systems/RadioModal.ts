import { gsap } from 'gsap';
import { radioConfig } from '../config/radio.config';
import { FocusTrap } from '../core/focusTrap';
import { isPlaceholder } from '../core/urls';
import type { AudioManager } from './AudioManager';

interface RadioModalOptions {
  root: HTMLElement;
  audio: AudioManager;
  returnFocus?: HTMLElement | null;
  onClose?: () => void;
}

/**
 * Analog-radio contact dialog. The form is locked behind a tuning ritual:
 * static until the frequency is found (auto after staticDurationMs, or by
 * dragging the dial when tuningMode === 'dial').
 */
export class RadioModal {
  private readonly root: HTMLElement;
  private readonly audio: AudioManager;
  private readonly dialog: HTMLElement;
  private readonly form: HTMLFormElement;
  private readonly fieldset: HTMLFieldSetElement;
  private readonly statusEl: HTMLElement;
  private readonly freqEl: HTMLElement;
  private readonly needle: HTMLElement;
  private readonly dialKnob: HTMLElement;
  private readonly formError: HTMLElement;
  private readonly submit: HTMLButtonElement;
  private readonly closeButton: HTMLButtonElement;
  private readonly trap: FocusTrap;
  private readonly returnFocus: HTMLElement | null;
  private readonly onClose?: () => void;
  private readonly nameInput: HTMLInputElement;
  private readonly emailInput: HTMLInputElement;
  private readonly messageInput: HTMLTextAreaElement;
  private readonly honeypot: HTMLInputElement;
  private frequency = radioConfig.tuning.startFreq;
  private found = false;
  private sending = false;
  private openState = false;
  private dragging = false;
  private dragStartX = 0;
  private dragStartFreq = 0;
  private scanTween: gsap.core.Tween | null = null;

  constructor(options: RadioModalOptions) {
    this.root = options.root;
    this.audio = options.audio;
    this.onClose = options.onClose;
    this.returnFocus = options.returnFocus ?? document.getElementById('menu-button');
    this.dialog = this.root.querySelector<HTMLElement>('[data-radio-dialog]')!;
    this.form = this.root.querySelector<HTMLFormElement>('#radio-form')!;
    this.fieldset = this.root.querySelector<HTMLFieldSetElement>('#radio-fieldset')!;
    this.statusEl = this.root.querySelector<HTMLElement>('#radio-status')!;
    this.freqEl = this.root.querySelector<HTMLElement>('#radio-frequency')!;
    this.needle = this.root.querySelector<HTMLElement>('[data-radio-needle]')!;
    this.dialKnob = this.root.querySelector<HTMLElement>('[data-radio-dial]')!;
    this.formError = this.root.querySelector<HTMLElement>('#radio-form-error')!;
    this.submit = this.root.querySelector<HTMLButtonElement>('#radio-submit')!;
    this.closeButton = this.root.querySelector<HTMLButtonElement>('[data-radio-close]')!;
    this.nameInput = this.root.querySelector<HTMLInputElement>('#radio-name')!;
    this.emailInput = this.root.querySelector<HTMLInputElement>('#radio-email')!;
    this.messageInput = this.root.querySelector<HTMLTextAreaElement>('#radio-message')!;
    this.honeypot = this.root.querySelector<HTMLInputElement>('#radio-gotcha')!;

    this.trap = new FocusTrap(this.dialog, { onEscape: () => this.close() });
    this.setTheme();
    this.dialog.style.setProperty('--needle-wobble-duration', `${(1 / Math.max(0.05, radioConfig.tuning.wobbleHz)).toFixed(2)}s`);
    this.bind();
    this.fieldset.disabled = true;
    this.renderNeedle();
    this.setStatus(radioConfig.labels.scanning);
  }

  get isOpen(): boolean {
    return this.openState;
  }

  open(): void {
    if (this.openState) return;
    this.openState = true;
    this.found = false;
    this.sending = false;
    this.form.reset();
    this.form.classList.remove('is-sent');
    const success = this.root.querySelector<HTMLElement>('#radio-success');
    if (success) success.hidden = true;
    this.submit.textContent = 'Transmit message';
    this.fieldset.disabled = true;
    this.submit.disabled = true;
    this.formError.textContent = '';
    this.nameInput.removeAttribute('aria-invalid');
    this.emailInput.removeAttribute('aria-invalid');
    this.messageInput.removeAttribute('aria-invalid');
    this.root.hidden = false;
    this.root.classList.add('is-open');
    document.body.classList.add('radio-open');
    this.trap.activate(this.closeButton);
    this.audio.uiClick();
    this.frequency = radioConfig.tuning.startFreq;
    this.renderNeedle();
    this.setStatus(radioConfig.labels.scanning);
    this.root.classList.remove('is-found');
    this.needle.classList.remove('is-locked');
    if (radioConfig.tuningMode === 'dial') {
      this.setStatus(radioConfig.labels.tuning);
      this.dialKnob.setAttribute('aria-disabled', 'false');
      this.dialKnob.tabIndex = 0;
      void this.audio.startLoop('static', 1).then(() => this.updateDialStatic());
    } else {
      this.dialKnob.setAttribute('aria-disabled', 'true');
      this.dialKnob.tabIndex = -1;
      void this.audio.startLoop('static', 1);
      this.startAutoScan();
    }
  }

  close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.scanTween?.kill();
    this.scanTween = null;
    this.audio.stopAll();
    this.root.classList.remove('is-open');
    this.root.hidden = true;
    document.body.classList.remove('radio-open');
    this.trap.deactivate();
    this.onClose?.();
    this.returnFocus?.focus({ preventScroll: true });
  }

  private bind(): void {
    this.closeButton.addEventListener('click', () => this.close());
    this.root.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null;
      if (target === this.root || target?.classList.contains('modal-backdrop')) this.close();
    });
    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submitForm();
    });
    this.nameInput.addEventListener('input', () => this.nameInput.removeAttribute('aria-invalid'));
    this.emailInput.addEventListener('input', () => this.emailInput.removeAttribute('aria-invalid'));
    this.messageInput.addEventListener('input', () => this.messageInput.removeAttribute('aria-invalid'));

    this.dialKnob.addEventListener('pointerdown', this.onDialDown);
    this.dialKnob.addEventListener('pointermove', this.onDialMove);
    this.dialKnob.addEventListener('pointerup', this.onDialUp);
    this.dialKnob.addEventListener('pointercancel', this.onDialUp);
    this.dialKnob.addEventListener('keydown', this.onDialKey);
    this.dialKnob.addEventListener('wheel', this.onDialWheel, { passive: false });
  }

  private startAutoScan(): void {
    const duration = Math.min(3000, Math.max(2000, radioConfig.staticDurationMs)) / 1000;
    const proxy = { value: radioConfig.tuning.startFreq };
    this.scanTween = gsap.to(proxy, {
      value: radioConfig.tuning.targetFreq,
      duration,
      ease: 'power2.inOut',
      onUpdate: () => {
        this.frequency = proxy.value;
        this.renderNeedle();
      },
      onComplete: () => this.onFound(),
    });
  }

  private updateDialStatic(): void {
    if (this.found) return;
    const distance = Math.abs(this.frequency - radioConfig.tuning.targetFreq);
    const range = radioConfig.tuning.maxFreq - radioConfig.tuning.minFreq;
    const t = Math.min(1, distance / (range * 0.35));
    const volume = radioConfig.audio.nearStaticVolume + (radioConfig.audio.staticVolume - radioConfig.audio.nearStaticVolume) * t;
    this.audio.setLoopVolume('static', volume / radioConfig.audio.staticVolume, 100);
    this.needle.style.setProperty('--wobble', `${2 + t * 5}px`);
  }

  private setFrequency(value: number): void {
    const min = radioConfig.tuning.minFreq;
    const max = radioConfig.tuning.maxFreq;
    this.frequency = Math.min(max, Math.max(min, value));
    this.renderNeedle();
    if (radioConfig.tuningMode === 'dial' && !this.found) {
      this.updateDialStatic();
      if (Math.abs(this.frequency - radioConfig.tuning.targetFreq) <= radioConfig.tuning.tolerance) {
        this.onFound();
      }
    }
  }

  private renderNeedle(): void {
    const min = radioConfig.tuning.minFreq;
    const max = radioConfig.tuning.maxFreq;
    const t = (this.frequency - min) / (max - min);
    this.needle.style.left = `${(t * 100).toFixed(3)}%`;
    this.needle.setAttribute('aria-valuenow', this.frequency.toFixed(1));
    const angle = -132 + t * 264;
    this.dialKnob.style.setProperty('--rotation', `${angle.toFixed(2)}deg`);
    this.freqEl.textContent = radioConfig.tuningMode === 'dial' && !this.found ? `${this.frequency.toFixed(1)} MHz` : `${this.frequency.toFixed(1)} MHz`;
    this.dialKnob.setAttribute('aria-valuenow', this.frequency.toFixed(1));
    this.dialKnob.setAttribute('aria-valuetext', `${this.frequency.toFixed(1)} megahertz`);
  }

  private onFound(): void {
    if (this.found) return;
    this.found = true;
    this.scanTween?.kill();
    this.scanTween = null;
    this.audio.stopLoop('static', radioConfig.audio.fadeMs);
    void this.audio.play('tuned_chime', { volumeScale: radioConfig.audio.chimeVolume / 0.55 });
    this.root.classList.add('is-found');
    this.needle.classList.add('is-locked');
    this.needle.style.setProperty('--wobble', '0px');
    this.setStatus(radioConfig.labels.found);
    this.fieldset.disabled = false;
    this.submit.disabled = false;
    this.dialKnob.setAttribute('aria-disabled', 'true');
    this.dialKnob.tabIndex = -1;
    this.freqEl.textContent = `${radioConfig.tuning.targetFreq.toFixed(1)} MHz`;
    this.frequency = radioConfig.tuning.targetFreq;
    this.renderNeedle();
    window.setTimeout(() => {
      if (this.openState) this.nameInput.focus({ preventScroll: true });
    }, 420);
  }

  private setStatus(text: string): void {
    this.statusEl.textContent = text;
  }

  private readonly onDialDown = (event: PointerEvent): void => {
    if (radioConfig.tuningMode !== 'dial' || this.found) return;
    event.preventDefault();
    this.dragging = true;
    this.dragStartX = event.clientX;
    this.dragStartFreq = this.frequency;
    this.dialKnob.setPointerCapture(event.pointerId);
    this.audio.uiClick();
    this.dialKnob.classList.add('is-dragging');
  };

  private readonly onDialMove = (event: PointerEvent): void => {
    if (!this.dragging) return;
    const dx = event.clientX - this.dragStartX;
    this.setFrequency(this.dragStartFreq + (dx / 100) * radioConfig.tuning.dragSensitivity);
  };

  private readonly onDialUp = (event: PointerEvent): void => {
    if (!this.dragging) return;
    this.dragging = false;
    this.dialKnob.classList.remove('is-dragging');
    if (this.dialKnob.hasPointerCapture(event.pointerId)) this.dialKnob.releasePointerCapture(event.pointerId);
  };

  private readonly onDialKey = (event: KeyboardEvent): void => {
    if (radioConfig.tuningMode !== 'dial' || this.found) return;
    const step = radioConfig.tuning.knobStep;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault();
      this.setFrequency(this.frequency - step);
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.setFrequency(this.frequency + step);
    } else if (event.key === 'Home') {
      event.preventDefault();
      this.setFrequency(radioConfig.tuning.minFreq);
    } else if (event.key === 'End') {
      event.preventDefault();
      this.setFrequency(radioConfig.tuning.maxFreq);
    }
  };

  private readonly onDialWheel = (event: WheelEvent): void => {
    if (radioConfig.tuningMode !== 'dial' || this.found) return;
    event.preventDefault();
    this.setFrequency(this.frequency + Math.sign(event.deltaY) * radioConfig.tuning.knobStep);
  };

  private validate(): string | null {
    const name = this.nameInput.value.trim();
    const email = this.emailInput.value.trim();
    const message = this.messageInput.value.trim();
    if (name.length === 0) {
      this.nameInput.setAttribute('aria-invalid', 'true');
      this.nameInput.focus();
      return 'Please tell me your name.';
    }
    if (name.length > radioConfig.validation.nameMax) {
      this.nameInput.setAttribute('aria-invalid', 'true');
      this.nameInput.focus();
      return 'That name is a little too long.';
    }
    if (email.length > radioConfig.validation.emailMax) {
      this.emailInput.setAttribute('aria-invalid', 'true');
      this.emailInput.focus();
      return 'That email address is too long.';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      this.emailInput.setAttribute('aria-invalid', 'true');
      this.emailInput.focus();
      return 'Please enter a valid email address.';
    }
    if (message.length < radioConfig.validation.messageMin) {
      this.messageInput.setAttribute('aria-invalid', 'true');
      this.messageInput.focus();
      return 'Tell me a little more — at least a sentence.';
    }
    if (message.length > radioConfig.validation.messageMax) {
      this.messageInput.setAttribute('aria-invalid', 'true');
      this.messageInput.focus();
      return 'That message is too long for the transceiver.';
    }
    return null;
  }

  private async submitForm(): Promise<void> {
    if (!this.found || this.sending) return;
    this.formError.textContent = '';
    const error = this.validate();
    if (error) {
      this.formError.textContent = error;
      return;
    }
    if (this.honeypot.value.trim().length > 0) {
      this.showSuccess();
      return;
    }
    this.sending = true;
    this.submit.disabled = true;
    this.submit.textContent = radioConfig.labels.sending;
    try {
      const payload = {
        name: this.nameInput.value.trim(),
        email: this.emailInput.value.trim(),
        message: this.messageInput.value.trim(),
        _gotcha: this.honeypot.value,
      };
      const emailJsPlaceholder =
        radioConfig.endpointMode === 'emailjs' &&
        (isPlaceholder(radioConfig.emailjs.serviceId) || isPlaceholder(radioConfig.emailjs.templateId) || isPlaceholder(radioConfig.emailjs.publicKey));
      if ((isPlaceholder(radioConfig.endpoint) || emailJsPlaceholder) && radioConfig.demoWhenPlaceholder) {
        await new Promise((resolve) => window.setTimeout(resolve, 850));
        this.showSuccess(radioConfig.labels.demo);
        return;
      }
      if (radioConfig.endpointMode === 'emailjs') {
        await this.sendEmailJs(payload);
      } else {
        await this.sendFetch(payload);
      }
      this.showSuccess();
    } catch (submitError) {
      console.error('[radio] Form submission failed', submitError);
      this.formError.textContent =
        submitError instanceof Error ? submitError.message : radioConfig.labels.error;
      this.submit.disabled = false;
      this.submit.textContent = 'Transmit message';
      this.setStatus(radioConfig.labels.error);
    } finally {
      this.sending = false;
    }
  }

  private async sendFetch(payload: Record<string, string>): Promise<void> {
    const response = await fetch(radioConfig.endpoint, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error(radioConfig.labels.error);
  }

  private async sendEmailJs(payload: Record<string, string>): Promise<void> {
    const response = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        service_id: radioConfig.emailjs.serviceId,
        template_id: radioConfig.emailjs.templateId,
        user_id: radioConfig.emailjs.publicKey,
        template_params: payload,
      }),
    });
    if (!response.ok) throw new Error(radioConfig.labels.error);
  }

  private showSuccess(note?: string): void {
    this.sending = false;
    this.fieldset.disabled = true;
    this.submit.disabled = true;
    this.formError.textContent = '';
    this.setStatus(radioConfig.labels.success);
    this.form.classList.add('is-sent');
    const success = this.root.querySelector<HTMLElement>('#radio-success');
    if (success) {
      success.hidden = false;
      success.tabIndex = 0;
      success.textContent = note ? `${radioConfig.labels.success} ${note}` : radioConfig.labels.success;
      success.focus({ preventScroll: true });
    }
    this.submit.textContent = 'Signal sent';
    this.formError.textContent = '';
  }

  private setTheme(): void {
    const set = (name: string, value: string): void => this.dialog.style.setProperty(name, value);
    set('--radio-wood-dark', radioConfig.theme.woodDark);
    set('--radio-wood-mid', radioConfig.theme.woodMid);
    set('--radio-wood-light', radioConfig.theme.woodLight);
    set('--radio-bakelite', radioConfig.theme.bakelite);
    set('--radio-brass', radioConfig.theme.brass);
    set('--radio-amber', radioConfig.theme.amber);
    set('--radio-amber-glow', radioConfig.theme.amberGlow);
    set('--radio-grille', radioConfig.theme.grille);
    set('--radio-status', radioConfig.theme.status);
  }

  dispose(): void {
    this.scanTween?.kill();
    this.trap.deactivate();
    this.audio.stopAll();
  }
}
