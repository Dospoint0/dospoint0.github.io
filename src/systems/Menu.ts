import { gsap } from 'gsap';
import { pagesConfig } from '../config/pages.config';
import { uiConfig } from '../config/ui.config';
import { FocusTrap } from '../core/focusTrap';
import type { PageConfig } from '../types';

interface MenuOptions {
  sceneShell: HTMLElement;
  button: HTMLButtonElement;
  panel: HTMLElement;
  onActivate: (page: PageConfig) => void;
  onOpenChange: (open: boolean) => void;
}

/** Accessible page menu with a physical scene-shrink animation. */
export class Menu {
  private readonly sceneShell: HTMLElement;
  private readonly button: HTMLButtonElement;
  private readonly panel: HTMLElement;
  private readonly onActivate: (page: PageConfig) => void;
  private readonly onOpenChange: (open: boolean) => void;
  private readonly trap: FocusTrap;
  private openState = false;
  private animating = false;
  private readonly list: HTMLElement;
  private readonly closeButton: HTMLButtonElement;

  constructor(options: MenuOptions) {
    this.sceneShell = options.sceneShell;
    this.button = options.button;
    this.panel = options.panel;
    this.onActivate = options.onActivate;
    this.onOpenChange = options.onOpenChange;
    this.panel.style.setProperty('--menu-width', uiConfig.menu.panelWidthCss);
    this.list = this.panel.querySelector<HTMLElement>('[data-menu-list]')!;
    this.closeButton = this.panel.querySelector<HTMLButtonElement>('[data-menu-close]')!;
    this.trap = new FocusTrap(this.panel, {
      onEscape: uiConfig.menu.closeOnEscape ? () => void this.close() : undefined,
    });
    this.render();
    gsap.set(this.panel, { xPercent: 100, autoAlpha: 0 });
    this.button.addEventListener('click', () => {
      if (this.openState) void this.close();
      else void this.open();
    });
    this.closeButton.addEventListener('click', () => void this.close());
    this.attachReducedMotion();
    this.renderSeoLinks();
  }

  get isOpen(): boolean {
    return this.openState;
  }

  async open(): Promise<void> {
    if (this.openState || this.animating) return;
    this.openState = true;
    this.animating = true;
    this.panel.hidden = false;
    this.panel.inert = false;
    this.panel.setAttribute('aria-hidden', 'false');
    this.button.setAttribute('aria-expanded', 'true');
    this.button.setAttribute('aria-label', 'Close menu');
    this.button.classList.add('is-open');
    const buttonLabel = this.button.querySelector<HTMLElement>('.menu-button-label');
    if (buttonLabel) buttonLabel.textContent = 'Close';
    this.onOpenChange(true);
    if (uiConfig.menu.trapFocus) this.trap.activate(this.closeButton);
    else this.closeButton.focus({ preventScroll: true });
    const reduced = this.reduced();
    const duration = reduced ? 0.01 : uiConfig.menu.durationMs / 1000;
    const shift = window.innerWidth * uiConfig.menu.sceneShiftRatio;
    gsap.killTweensOf([this.sceneShell, this.panel]);
    gsap.set(this.sceneShell, { transformOrigin: 'left center' });
    const tl = gsap.timeline({
      onComplete: () => {
        this.animating = false;
      },
    });
    tl.to(this.sceneShell, {
      scale: uiConfig.menu.sceneScale,
      x: -shift,
      filter: 'brightness(0.62) saturate(0.75)',
      borderRadius: '14px',
      duration,
      ease: uiConfig.menu.ease,
    }, 0);
    tl.to(this.panel, {
      xPercent: 0,
      autoAlpha: 1,
      duration,
      ease: uiConfig.menu.ease,
    }, 0);
  }

  async close(restoreFocus = true): Promise<void> {
    if (!this.openState || this.animating) return;
    this.openState = false;
    this.animating = true;
    this.trap.deactivate();
    this.button.setAttribute('aria-expanded', 'false');
    this.button.setAttribute('aria-label', 'Open menu');
    this.button.classList.remove('is-open');
    const buttonLabel = this.button.querySelector<HTMLElement>('.menu-button-label');
    if (buttonLabel) buttonLabel.textContent = 'Menu';
    this.onOpenChange(false);
    const reduced = this.reduced();
    const duration = reduced ? 0.01 : uiConfig.menu.closeDurationMs / 1000;
    gsap.killTweensOf([this.sceneShell, this.panel]);
    const tl = gsap.timeline({
      onComplete: () => {
        this.animating = false;
        this.panel.hidden = true;
        this.panel.inert = true;
        this.panel.setAttribute('aria-hidden', 'true');
        if (restoreFocus) this.button.focus({ preventScroll: true });
      },
    });
    tl.to(this.sceneShell, {
      scale: 1,
      x: 0,
      filter: 'brightness(1) saturate(1)',
      borderRadius: '0px',
      duration,
      ease: uiConfig.menu.ease,
    }, 0);
    tl.to(this.panel, {
      xPercent: 100,
      autoAlpha: 0,
      duration,
      ease: uiConfig.menu.ease,
    }, 0);
  }

  async toggle(): Promise<void> {
    if (this.openState) await this.close();
    else await this.open();
  }

  private render(): void {
    const items = pagesConfig.filter((page) => page.visibleInMenu !== false);
    this.list.innerHTML = '';
    items.forEach((page, index) => {
      const item = document.createElement('li');
      item.className = 'menu-item';
      const indexEl = document.createElement('span');
      indexEl.className = 'menu-index';
      indexEl.textContent = String(index + 1).padStart(2, '0');
      const body = document.createElement('span');
      body.className = 'menu-item-body';
      const label = document.createElement('span');
      label.className = 'menu-label';
      label.textContent = page.label;
      const descriptor = document.createElement('span');
      descriptor.className = 'menu-descriptor';
      descriptor.textContent = page.descriptor;
      body.append(label, descriptor);
      const arrow = document.createElement('span');
      arrow.className = 'menu-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '↗';
      const external = page.action.type === 'external' && page.action.url;
      const control: HTMLElement = external ? document.createElement('a') : document.createElement('button');
      if (external) {
        (control as HTMLAnchorElement).href = page.action.url!;
      } else {
        (control as HTMLButtonElement).type = 'button';
      }
      control.className = 'menu-link';
      control.append(indexEl, body, arrow);
      control.addEventListener('click', (event) => {
        if (event instanceof MouseEvent && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
        event.preventDefault();
        void this.activate(page);
      });
      item.appendChild(control);
      this.list.appendChild(item);
    });
  }

  private async activate(page: PageConfig): Promise<void> {
    await this.close(false);
    this.onActivate(page);
  }

  private renderSeoLinks(): void {
    let nav = document.querySelector<HTMLElement>('#seo-links');
    if (!nav) {
      nav = document.createElement('nav');
      nav.id = 'seo-links';
      nav.className = 'sr-only';
      nav.setAttribute('aria-label', 'Portfolio links');
      document.body.appendChild(nav);
    }
    nav.innerHTML = '';
    const heading = document.createElement('h2');
    heading.textContent = 'Explore the attic';
    nav.appendChild(heading);
    for (const page of pagesConfig) {
      if (page.action.type === 'external' && page.action.url) {
        const link = document.createElement('a');
        link.href = page.action.url;
        link.textContent = page.label;
        nav.appendChild(link);
      } else {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = page.label;
        button.addEventListener('click', () => void this.activate(page));
        nav.appendChild(button);
      }
    }
  }

  private reduced(): boolean {
    return uiConfig.reducedMotion.respect && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  private attachReducedMotion(): void {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    query.addEventListener('change', () => {
      if (this.openState) return;
      gsap.set(this.sceneShell, { scale: 1, x: 0, filter: 'none', borderRadius: '0px' });
    });
  }

  dispose(): void {
    this.trap.deactivate();
    gsap.killTweensOf([this.sceneShell, this.panel]);
  }
}
