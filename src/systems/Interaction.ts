import { Raycaster, Vector2, type Camera, type Object3D } from 'three';
import { uiConfig } from '../config/ui.config';
import type { NavGroup, PageConfig, SceneModel } from '../types';

export type HoverSource = 'pointer' | 'touch' | 'keyboard';
export type ActivateSource = 'pointer' | 'touch' | 'keyboard' | 'menu';

export interface InteractionCallbacks {
  onHover: (page: PageConfig | null, source: HoverSource) => void;
  onActivate: (page: PageConfig, source: ActivateSource) => void;
  onKeyboardFocus: (page: PageConfig) => void;
  onKeyboardBlur: () => void;
  onTouchPreview: (page: PageConfig) => void;
  onTouchClear: () => void;
  onPointerParallax?: (x: number, y: number, width: number, height: number) => void;
}

interface PointerRecord {
  id: number;
  x: number;
  y: number;
  type: string;
  downAt: number;
}

/**
 * Pointer/touch/keyboard interaction. Raycasts against the whole scene so the
 * table and foreground props properly occlude the NAV_ groups.
 */
export class Interaction {
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly canvas: HTMLCanvasElement;
  private readonly proxyContainer: HTMLElement;
  private readonly proxies = new Map<string, HTMLButtonElement>();
  private model: SceneModel;
  private readonly camera: Camera;
  private readonly callbacks: InteractionCallbacks;
  private enabled = true;
  private hovered: PageConfig | null = null;
  private hoverSource: HoverSource | null = null;
  private pointerDown: PointerRecord | null = null;
  private pointerClient = { x: 0, y: 0 };
  private pointerInside = false;
  private pointerDirty = false;
  private previewTimer = 0;
  private touchPreviewStarted = false;
  private disposed = false;
  private readonly touchMode = window.matchMedia('(hover: none)').matches;

  constructor(
    canvas: HTMLCanvasElement,
    proxyContainer: HTMLElement,
    model: SceneModel,
    camera: Camera,
    callbacks: InteractionCallbacks,
  ) {
    this.canvas = canvas;
    this.proxyContainer = proxyContainer;
    this.model = model;
    this.camera = camera;
    this.callbacks = callbacks;
    this.buildProxies();
    canvas.addEventListener('pointermove', this.onPointerMove, { passive: true });
    canvas.addEventListener('pointerleave', this.onPointerLeave, { passive: true });
    canvas.addEventListener('pointerdown', this.onPointerDown, { passive: true });
    canvas.addEventListener('pointerup', this.onPointerUp, { passive: true });
    canvas.addEventListener('pointercancel', this.onPointerCancel, { passive: true });
    canvas.style.touchAction = 'manipulation';
  }

  setModel(model: SceneModel): void {
    this.model = model;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clearHover(this.hoverSource ?? 'pointer');
      this.clearPreview();
      this.pointerDown = null;
      this.proxyContainer.inert = true;
      this.proxyContainer.setAttribute('aria-hidden', 'true');
      this.canvas.style.cursor = 'default';
    } else {
      if (this.hovered) this.clearHover(this.hoverSource ?? 'pointer');
      this.proxyContainer.inert = false;
      this.proxyContainer.removeAttribute('aria-hidden');
      this.refreshProxies();
      if (this.pointerInside) this.pointerDirty = true;
    }
  }

  get hoveredPage(): PageConfig | null {
    return this.hovered;
  }

  update(_delta: number): void {
    if (!this.enabled || this.disposed) return;
    if (this.pointerDirty && this.pointerInside) {
      this.pointerDirty = false;
      const page = this.pick(this.pointerClient.x, this.pointerClient.y);
      if (page) this.setHover(page, this.touchMode ? 'touch' : 'pointer');
      else this.clearHover(this.hoverSource ?? 'pointer');
    }
  }

  private buildProxies(): void {
    if (!uiConfig.keyboard.proxies) return;
    this.proxyContainer.innerHTML = '';
    for (const page of this.model.nav.values()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'keyboard-proxy';
      button.dataset.pageId = page.id;
      button.setAttribute('aria-label', `${page.page.label} — ${page.page.descriptor}. Press Enter to open.`);
      button.addEventListener('focus', () => this.onProxyFocus(page));
      button.addEventListener('blur', () => this.onProxyBlur(page));
      button.addEventListener('click', () => {
        if (!this.enabled) return;
        this.setHover(page.page, 'keyboard');
        this.callbacks.onActivate(page.page, 'keyboard');
      });
      this.proxyContainer.appendChild(button);
      this.proxies.set(page.id, button);
    }
  }

  private refreshProxies(): void {
    for (const [id, button] of this.proxies) {
      button.tabIndex = this.model.nav.has(id) ? 0 : -1;
    }
  }

  private onProxyFocus(group: NavGroup): void {
    if (!this.enabled) return;
    this.setHover(group.page, 'keyboard');
    this.callbacks.onKeyboardFocus(group.page);
  }

  private onProxyBlur(_group: NavGroup): void {
    if (this.hoverSource === 'keyboard') this.callbacks.onKeyboardBlur();
    // Defer: focus may be moving to another proxy, which needs a cross-swap.
    window.setTimeout(() => {
      if (!this.proxyContainer.contains(document.activeElement) && this.hoverSource === 'keyboard') {
        this.clearHover('keyboard');
      }
    }, 0);
  }

  private setHover(page: PageConfig, source: HoverSource): void {
    if (this.hovered?.id === page.id) {
      this.hoverSource = source;
      return;
    }
    this.hovered = page;
    this.hoverSource = source;
    this.canvas.style.cursor = source === 'keyboard' ? 'default' : 'pointer';
    this.callbacks.onHover(page, source);
    if (source === 'touch') this.callbacks.onTouchPreview(page);
    if (source === 'pointer' || source === 'touch') this.schedulePreviewTimeout();
  }

  private clearHover(source: HoverSource): void {
    if (!this.hovered) return;
    if (this.hoverSource && this.hoverSource !== source && source === 'pointer') return;
    this.hovered = null;
    this.hoverSource = null;
    this.canvas.style.cursor = 'default';
    this.callbacks.onHover(null, source);
    this.callbacks.onTouchClear();
    this.clearPreview();
  }

  private schedulePreviewTimeout(): void {
    if (!uiConfig.mobile.firstTapPreview || this.touchMode === false) return;
    this.clearPreview();
    if (uiConfig.mobile.previewTimeoutMs <= 0) return;
    this.previewTimer = window.setTimeout(() => {
      if (this.hoverSource === 'touch') this.clearHover('touch');
    }, uiConfig.mobile.previewTimeoutMs);
  }

  private clearPreview(): void {
    if (this.previewTimer) {
      window.clearTimeout(this.previewTimer);
      this.previewTimer = 0;
    }
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.enabled || event.pointerType === 'touch') return;
    this.pointerInside = true;
    this.pointerClient.x = event.clientX;
    this.pointerClient.y = event.clientY;
    this.pointerDirty = true;

    const rect = this.canvas.getBoundingClientRect();
    this.callbacks.onPointerParallax?.(event.clientX, event.clientY, rect.width, rect.height);
  };

  private readonly onPointerLeave = (event: PointerEvent): void => {
    if (!this.enabled) return;
    if (event.pointerType === 'touch') return;
    this.pointerInside = false;
    this.pointerDirty = false;
    this.clearHover(this.hoverSource ?? 'pointer');
    const rect = this.canvas.getBoundingClientRect();
    this.callbacks.onPointerParallax?.(rect.left + rect.width * 0.5, rect.top + rect.height * 0.5, rect.width, rect.height);
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (!this.enabled) return;
    this.pointerDown = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      type: event.pointerType,
      downAt: performance.now(),
    };
    if (event.pointerType === 'touch') {
      this.pointerInside = false;
      const page = this.pick(event.clientX, event.clientY);
      if (page) {
        const isSecondTap = this.hovered?.id === page.id && this.hoverSource === 'touch';
        if (uiConfig.mobile.firstTapPreview && !isSecondTap) {
          this.setHover(page, 'touch');
          this.touchPreviewStarted = true;
        } else {
          this.touchPreviewStarted = false;
        }
      } else {
        this.clearHover('touch');
      }
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.enabled) return;
    const down = this.pointerDown;
    this.pointerDown = null;
    if (!down || down.id !== event.pointerId) return;
    const distance = Math.hypot(event.clientX - down.x, event.clientY - down.y);
    if (distance > 12 || performance.now() - down.downAt > 900) return;

    const page = this.pick(event.clientX, event.clientY);
    if (!page) {
      if (down.type === 'touch') this.clearHover('touch');
      return;
    }
    const isTouch = event.pointerType === 'touch' || this.touchMode;
    if (isTouch) {
      if (this.touchPreviewStarted) {
        this.touchPreviewStarted = false;
        return;
      }
      this.setHover(page, 'touch');
      this.clearPreview();
      this.callbacks.onActivate(page, 'touch');
      return;
    }
    if (this.hovered?.id === page.id) {
      this.callbacks.onActivate(page, 'pointer');
    } else {
      this.setHover(page, 'pointer');
    }
  };

  private readonly onPointerCancel = (): void => {
    this.pointerDown = null;
    this.touchPreviewStarted = false;
  };

  private pick(clientX: number, clientY: number): PageConfig | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.ndc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -(((clientY - rect.top) / rect.height) * 2 - 1),
    );
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.model.allMeshes, false);
    for (const hit of hits) {
      if (!hit.object.visible) continue;
      const page = this.resolvePage(hit.object);
      if (page) return page;
      // A non-interactive surface was hit first: stop, so props occlude objects.
      return null;
    }
    return null;
  }

  private resolvePage(object: Object3D): PageConfig | null {
    let current: Object3D | null = object;
    while (current) {
      const id = current.userData?.pageId ?? current.userData?.navId;
      if (typeof id === 'string') {
        const group = this.model.nav.get(id);
        if (group) return group.page;
      }
      current = current.parent;
    }
    return null;
  }

  setCanvasCursor(cursor: string): void {
    this.canvas.style.cursor = cursor;
  }

  dispose(): void {
    this.disposed = true;
    this.clearPreview();
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.proxyContainer.innerHTML = '';
    this.proxies.clear();
  }
}
