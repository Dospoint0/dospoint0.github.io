import { FocusTrap } from '../core/focusTrap';

interface NotebookOverlayOptions {
  root: HTMLElement;
  note?: string;
  returnFocus?: HTMLElement | null;
  onClose?: () => void;
}

/**
 * Resume overlay stub.
 *
 * EXTENSION POINT — scrollable resume on the notebook page:
 *   1. Add an HTML-in-3D layer with CSS3DRenderer over the notebook, or draw a
 *      tall resume canvas into a CanvasTexture on a plane above `binder_notebook`.
 *   2. Keep the same open/close API and call `notebookOverlay.surface` as the
 *      HTML scroll container when using CSS3D.
 *   3. Swap `renderStub()` for `renderResume()` below; nothing else changes.
 */
export class NotebookOverlay {
  private readonly root: HTMLElement;
  private readonly dialog: HTMLElement;
  private readonly trap: FocusTrap;
  private readonly closeButton: HTMLButtonElement;
  private readonly onClose?: () => void;
  private readonly returnFocus: HTMLElement | null;
  private readonly note: string;
  private openState = false;
  readonly surface: HTMLElement;

  constructor(options: NotebookOverlayOptions) {
    this.root = options.root;
    this.onClose = options.onClose;
    this.note = options.note ?? 'placeholder page';
    this.returnFocus = options.returnFocus ?? document.getElementById('menu-button');
    this.dialog = this.root.querySelector<HTMLElement>('[data-notebook-dialog]')!;
    this.closeButton = this.root.querySelector<HTMLButtonElement>('[data-notebook-close]')!;
    this.surface = this.root.querySelector<HTMLElement>('[data-resume-surface]')!;
    this.trap = new FocusTrap(this.dialog, { onEscape: () => this.close() });
    this.closeButton.addEventListener('click', () => this.close());
    this.root.addEventListener('click', (event) => {
      const target = event.target as HTMLElement | null;
      if (target === this.root || target?.classList.contains('modal-backdrop')) this.close();
    });
    this.renderStub();
  }

  get isOpen(): boolean {
    return this.openState;
  }

  open(): void {
    if (this.openState) return;
    this.openState = true;
    this.root.hidden = false;
    this.root.classList.add('is-open');
    document.body.classList.add('notebook-open');
    this.trap.activate(this.closeButton);
  }

  close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.root.classList.remove('is-open');
    this.root.hidden = true;
    document.body.classList.remove('notebook-open');
    this.trap.deactivate();
    this.onClose?.();
    this.returnFocus?.focus({ preventScroll: true });
  }

  /** Replace this placeholder with the real scrollable resume later. */
  private renderStub(): void {
    this.surface.innerHTML = `
      <div class="resume-stub">
        <p class="resume-kicker">Résumé · placeholder</p>
        <h2 class="resume-title">The notebook is still blank.</h2>
        <p class="resume-copy">
          This overlay is the extension point for the scrollable résumé.
          The notebook mesh (<code>binder_notebook</code>) is ready for a
          CSS3DRenderer plane or a tall CanvasTexture with scroll input.
        </p>
        <p class="resume-copy resume-small">
          Add your CV in <code>src/systems/NotebookOverlay.ts</code> — see the
          header comment and the README section “Adding the résumé”.
        </p>
        <div class="resume-lines" aria-hidden="true">
          <span></span><span></span><span></span><span></span><span></span>
        </div>
      </div>
    `;
    const kicker = this.surface.querySelector<HTMLElement>('.resume-kicker');
    if (kicker) kicker.textContent = `Résumé · ${this.note}`;
  }

  dispose(): void {
    this.trap.deactivate();
  }
}
