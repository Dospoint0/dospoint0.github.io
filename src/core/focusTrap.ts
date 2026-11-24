const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function isVisible(element: HTMLElement): boolean {
  if (element.hidden) return false;
  if (element.getAttribute('aria-hidden') === 'true') return false;
  const style = window.getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return element.getClientRects().length > 0;
}

/** Keyboard focus trap for the menu / radio dialog. Returns focus on close. */
export class FocusTrap {
  private active = false;
  private previous: HTMLElement | null = null;
  private readonly onKeyDown = (event: KeyboardEvent): void => this.handleKeyDown(event);

  constructor(
    private readonly container: HTMLElement,
    private readonly options: { onEscape?: () => void; initialFocus?: HTMLElement | null } = {},
  ) {}

  activate(initialFocus?: HTMLElement | null): void {
    if (this.active) return;
    this.active = true;
    this.previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.addEventListener('keydown', this.onKeyDown, true);
    const target =
      initialFocus ??
      this.options.initialFocus ??
      this.focusables()[0] ??
      this.container;
    // Wait one frame so a dialog that just became visible is measured correctly.
    requestAnimationFrame(() => {
      if (!this.active) return;
      if (target instanceof HTMLElement) {
        if (!target.hasAttribute('tabindex') && !target.matches(FOCUSABLE)) {
          target.setAttribute('tabindex', '-1');
        }
        target.focus({ preventScroll: true });
      }
    });
  }

  deactivate(): void {
    if (!this.active) return;
    this.active = false;
    document.removeEventListener('keydown', this.onKeyDown, true);
    if (this.previous?.isConnected) {
      this.previous.focus({ preventScroll: true });
    }
    this.previous = null;
  }

  get isActive(): boolean {
    return this.active;
  }

  private focusables(): HTMLElement[] {
    return Array.from(this.container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(isVisible);
  }

  private handleKeyDown(event: KeyboardEvent): void {
    if (!this.active) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.options.onEscape?.();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusables = this.focusables();
    if (focusables.length === 0) {
      event.preventDefault();
      this.container.focus({ preventScroll: true });
      return;
    }
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    const current = document.activeElement;
    if (event.shiftKey) {
      if (current === first || !this.container.contains(current)) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (current === last || !this.container.contains(current)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  }
}
