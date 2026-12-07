import { Box3, Vector2, Vector3 } from 'three';
import { assetUrl } from '../core/urls';
import { AudioManager } from '../systems/AudioManager';
import { BunkerScreen } from '../systems/BunkerScreen';
import { bindCredits } from '../systems/Credits';
import { bindDossierTabs, loadDossierContent, portfolioWebsite, selectDossierTab } from '../systems/dossierContent';
import { LetterForm } from '../systems/LetterForm';
import { projectionAsset } from './backgroundAssets';
import { makeProjectionDossier } from './dossier';
import { makeProjectionHover } from './hover';
import type { ProjectionQualityMode } from './quality';
import { makeProjectionRadio } from './radio';
import { ProjectionRoom } from './room';
import { makeProjectionTerminal, readInteractiveResumeUrl, terminalResumeStatus } from './terminal';
import { deriveTerminalCamera, terminalCameraName } from './terminalCamera';
import './portfolio.css';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const scheduler = 'https://dospoint0.github.io/scheduler/';
const prayer = readInteractiveResumeUrl(import.meta.env.VITE_PRAYER_TIMES_URL);
const roomHint = 'Choose an object on the worktable.';
const qualityKey = 'bunker:projection-quality';
const qualities = ['auto', 'low', 'high', 'ultra'] as const;
function readQuality(): ProjectionQualityMode {
  try { return qualities.find((value) => value === localStorage.getItem(qualityKey)) ?? 'auto'; }
  catch { return 'auto'; }
}
const objects = {
  wall_clock: ['Wall clock', 'Prayer times'],
  desk_lamp: ['Desk lamp', 'Change the light'],
  clipboard: ['Clipboard', 'Read the dossier'],
  computer_screen: ['Computer', 'My portfolio'],
  radio: ['Radio', 'Switch sound'],
  mail: ['Envelopes', 'Contact me'],
  calendar: ['Calendar', 'Open scheduler'],
} as const;
type ObjectId = keyof typeof objects;
type FocusId = Exclude<ObjectId, 'desk_lamp' | 'radio'>;
const focusViews: Record<FocusId, string> = {
  wall_clock: 'CAM_clock', clipboard: 'CAM_calendar_dossier', computer_screen: terminalCameraName,
  mail: 'CAM_mail', calendar: 'CAM_calendar_dossier',
};
const ids = Object.keys(objects) as ObjectId[];
const objectForTarget = new Map(ids.map((id) => [`NAV_${id}`, id]));

interface SceneObject {
  marker: HTMLButtonElement;
  tip: HTMLElement;
  itemLabel: HTMLElement;
  anchor?: Vector3;
  verticalExtent?: readonly [Vector3, Vector3];
  occluded: boolean;
}

export class ProjectionPortfolio {
  private readonly app = el('app');
  private readonly shell = el('scene-shell');
  private readonly canvas = el<HTMLCanvasElement>('room');
  private readonly directory = el<HTMLDialogElement>('directory');
  private readonly caption = el('caption');
  private readonly stage = document.createElement('div');
  private readonly fallback = document.createElement('img');
  private readonly retry = document.createElement('button');
  private fallbackTriedAlternate = false;
  private readonly quality = document.createElement('select');
  private readonly qualityStatus = document.createElement('output');
  private qualityMode = readQuality();
  private readonly controller = new AbortController();
  private readonly audio = new AudioManager();
  private readonly letter = new LetterForm(el<HTMLFormElement>('letter-form'));
  private readonly objects = new Map<ObjectId, SceneObject>();
  private readonly projected = new Vector3();
  private readonly projectedExtent = new Vector3();
  private readonly ndc = new Vector2();
  private readonly markerRay = new Vector2();
  private readonly room: ProjectionRoom;
  private readonly dossier: ReturnType<typeof loadDossierContent>;
  private hoverVisuals?: ReturnType<typeof makeProjectionHover>;
  private radio?: ReturnType<typeof makeProjectionRadio>;
  private screen?: BunkerScreen;
  private hovered: ObjectId | null = null;
  private focus: FocusId | null = null;
  private pointerOnScene = false;
  private press: { x: number; y: number; id: number } | null = null;
  private restoreFocus?: HTMLElement;
  private pending = false;
  private returning = false;
  private ready = false;
  private lost = false;
  private fallbackMode = false;
  private day = false;
  private lightingIntent = 0;
  private soundOn = !this.audio.isMuted;
  private cueTimer = 0;
  private cueGeneration = 0;
  private arrivalFrame = 0;
  private dossierPage = 0;
  private lastVisibility = -Infinity;
  private lastPose?: string;

  constructor() {
    this.app.dataset.renderer = 'projection';
    this.stage.className = 'portfolio-projection-stage';
    this.fallback.alt = 'The bunker worktable';
    this.fallback.hidden = true;
    this.canvas.before(this.stage);
    this.stage.append(this.fallback, this.canvas, el('markers'), el('display'));
    this.retry.type = 'button';
    this.retry.hidden = true;
    this.retry.textContent = 'Retry graphics';
    this.caption.after(this.retry);
    this.dossier = loadDossierContent(this.controller.signal);
    this.room = new ProjectionRoom(this.canvas, {
      viewport: this.shell,
      initialCamera: 'CAM_home',
      initialDay: false,
      initialQuality: this.qualityMode,
      onBackground: () => {
        this.app.dataset.background = 'ready';
        if (!this.focus) this.caption.textContent = 'Worktable visible · loading interactions…';
      },
      onQualityChange: (room, failure) => {
        const label = room.tier?.toUpperCase() ?? '—';
        this.qualityStatus.value = failure ? `Unavailable · keeping ${label}`
          : room.qualityPending ? `Loading ${room.qualityPending.toUpperCase()}…` : `Active: ${label}`;
      },
      configure: (room) => this.configureScene(room),
      onResize: (width, height) => {
        this.stage.style.width = `${width}px`;
        this.stage.style.height = `${height}px`;
        this.lastVisibility = -Infinity;
        this.sizeDrawer();
      },
      onFrame: () => this.frame(),
      onContextChange: (lost) => {
        this.lost = lost;
        if (lost) {
          this.showFallback('Graphics interrupted. You can still use the room menu.');
          this.clearFocusUI();
        } else {
          this.hideFallback();
          this.home();
        }
      },
    });
  }

  async init() {
    this.bindControls();
    this.makeObjects();
    try {
      await this.room.init();
      if (this.controller.signal.aborted) return;
      this.ready = true;
      this.quality.disabled = false;
      if (!this.focus) this.caption.textContent = roomHint;
      this.app.dataset.ready = 'true';
      if ((import.meta.env.DEV || import.meta.env.VITE_PROJECTION_DIAGNOSTICS === '1') &&
          new URLSearchParams(location.search).has('debug')) Object.assign(window, { __projectionRoom: this.room });
      this.room.invalidate();
    } catch (error) {
      if (this.controller.signal.aborted) return;
      this.room.dispose();
      this.showFallback('The interactive room is unavailable. You can still use the room menu.');
      console.warn('[projection] Room unavailable:', error);
    }
  }

  private configureScene(room: ProjectionRoom) {
    const root = room.root!;
    const terminal = makeProjectionTerminal(root, room.master, room.images, { resumeUrl: portfolioWebsite });
    room.addLayer(terminal);
    const closeup = deriveTerminalCamera(room.master, terminal.screen).camera;
    room.addCamera(closeup);
    this.screen = new BunkerScreen(terminal.screen, closeup, el('display'), terminalResumeStatus);
    const radio = this.radio = makeProjectionRadio(root, room.master, room.images);
    radio.update(this.soundOn);
    room.addLayer(radio);
    const dossier = makeProjectionDossier(root, room.master, room.images);
    room.addLayer(dossier);
    void this.dossier.then(([lines]) => {
      if (this.controller.signal.aborted || this.fallbackMode && !this.lost) return;
      dossier.setLines(lines);
      room.invalidate();
    });
    const hover = this.hoverVisuals = makeProjectionHover(root, room.master, room.cameras.get('CAM_home')!,
      room.images, room.invalidate, room.reduced.matches);
    room.addLayer(hover, 'under-content');
    room.reduced.addEventListener('change', () => hover.setReducedMotion(room.reduced.matches), { signal: this.controller.signal });
    for (const [id, state] of this.objects) {
      const target = root.getObjectByName(`NAV_${id}`);
      if (!target) continue;
      const bounds = new Box3().setFromObject(target);
      const anchor = bounds.getCenter(new Vector3());
      if (id === 'calendar') anchor.y = (anchor.y + bounds.max.y) / 2;
      // The dial center is cropped in CAM_home; pin the clock marker just above the lower rim.
      if (id === 'wall_clock') anchor.y = bounds.min.y + 0.08 * (bounds.max.y - bounds.min.y);
      if (id === 'desk_lamp') state.verticalExtent = [anchor.clone().setY(bounds.min.y), anchor.clone().setY(bounds.max.y)];
      state.anchor = anchor;
    }
  }

  private makeObjects() {
    const opts = { signal: this.controller.signal };
    for (const id of ids) {
      const marker = document.createElement('button');
      marker.type = 'button';
      marker.className = 'marker';
      marker.dataset.object = id;
      marker.hidden = true;
      const tip = document.createElement('span');
      tip.className = 'marker-tip';
      tip.setAttribute('aria-hidden', 'true');
      marker.append(tip);
      marker.addEventListener('focus', () => this.setHover(id), opts);
      marker.addEventListener('blur', () => this.setHover(null), opts);
      marker.addEventListener('click', () => this.activate(id), opts);
      el('markers').append(marker);
      const item = document.createElement('button');
      item.type = 'button';
      item.dataset.object = id;
      const title = document.createElement('strong');
      title.textContent = objects[id][0];
      const itemLabel = document.createElement('span');
      item.append(title, itemLabel);
      item.addEventListener('click', () => {
        this.directory.close();
        this.activate(id);
      }, opts);
      el('list').append(item);
      this.objects.set(id, { marker, tip, itemLabel, occluded: false });
    }
    this.syncLabels();
  }

  private label(id: ObjectId) {
    if (id === 'desk_lamp') return this.day ? 'Night Mode' : 'Light Mode';
    if (id === 'radio') return this.soundOn ? 'Sound off' : 'Sound on';
    return objects[id][1];
  }

  private syncLabels() {
    for (const [id, { tip, marker, itemLabel }] of this.objects) {
      const label = this.label(id);
      tip.textContent = itemLabel.textContent = label;
      marker.setAttribute('aria-label', `${objects[id][0]} · ${label}`);
      if (id === 'radio' || id === 'desk_lamp') {
        const pressed = String(id === 'radio' ? this.soundOn : this.day);
        marker.setAttribute('aria-pressed', pressed);
        itemLabel.parentElement?.setAttribute('aria-pressed', pressed);
      }
    }
    this.syncHighlight();
  }

  private syncHighlight() {
    const primary = this.hovered ?? this.focus;
    this.hoverVisuals?.set(primary ? `NAV_${primary}` : null, primary ? this.label(primary) : '',
      this.focus ? `NAV_${this.focus}` : null);
    for (const [id, state] of this.objects) state.marker.classList.toggle('active', id === this.hovered || id === this.focus);
  }

  private bindControls() {
    const opts = { signal: this.controller.signal };
    this.retry.addEventListener('click', () => location.reload(), opts);
    this.fallback.addEventListener('error', () => {
      if (!this.fallbackMode) return;
      if (this.fallbackTriedAlternate) this.fallback.hidden = true;
      else {
        this.fallbackTriedAlternate = true;
        this.fallback.src = projectionAsset(`${this.day ? 'night' : 'day'}_2k.webp`);
      }
    }, opts);
    el('diffuse-lighting-preview').hidden = true;
    const comparison = el<HTMLAnchorElement>('lighting-mode');
    comparison.hidden = !import.meta.env.DEV;
    if (!comparison.hidden) {
      comparison.href = assetUrl('?lighting=realtime');
      comparison.textContent = 'Open legacy lighting comparison';
    }
    bindCredits(this.controller.signal, () => this.leaveScene());
    const legend = el('legend');
    const showLegend = (visible: boolean) => {
      legend.setAttribute('aria-pressed', String(visible));
      el('markers').classList.toggle('without-tips', !visible);
    };
    try { showLegend(localStorage.getItem('attic.tooltips') !== 'off'); }
    catch { showLegend(true); }
    legend.addEventListener('click', () => {
      const visible = legend.getAttribute('aria-pressed') !== 'true';
      showLegend(visible);
      try { localStorage.setItem('attic.tooltips', visible ? 'on' : 'off'); } catch { /* Optional preference. */ }
    }, opts);
    el('room-menu').addEventListener('click', () => {
      if (this.pending) this.home();
      this.leaveScene();
      this.directory.showModal();
      el('room-menu').setAttribute('aria-expanded', 'true');
      this.sizeDrawer();
    }, opts);
    this.directory.addEventListener('close', () => el('room-menu').setAttribute('aria-expanded', 'false'), opts);
    this.directory.addEventListener('click', (event) => {
      if (event.target === this.directory && event.clientX < this.directory.getBoundingClientRect().left) this.directory.close();
    }, opts);
    for (const button of this.app.querySelectorAll<HTMLElement>('[data-close]')) {
      button.addEventListener('click', () => button.closest('dialog')?.close(), opts);
    }
    el('home').addEventListener('click', () => this.home(), opts);
    el('read-note').addEventListener('click', () => this.useFocusedObject('clipboard'), opts);
    bindDossierTabs(opts.signal, (page) => this.showDossierPage(page));
    const volume = el<HTMLInputElement>('volume');
    const qualityRow = document.createElement('label');
    qualityRow.className = 'portfolio-quality';
    qualityRow.append('Background quality ', this.quality, this.qualityStatus);
    this.quality.id = 'background-quality';
    this.qualityStatus.id = 'background-quality-status';
    this.qualityStatus.setAttribute('aria-live', 'polite');
    this.quality.setAttribute('aria-describedby', this.qualityStatus.id);
    for (const [index, label] of ['Auto', 'Low · 2K', 'High · 4K', 'Ultra · 6K'].entries()) {
      this.quality.add(new Option(label, qualities[index]));
    }
    this.quality.value = this.qualityMode;
    this.quality.disabled = true;
    volume.parentElement!.after(qualityRow);
    this.quality.addEventListener('change', () => {
      const value = qualities.find((mode) => mode === this.quality.value);
      if (!value) return;
      this.qualityMode = value;
      try { localStorage.setItem(qualityKey, value); } catch { /* Optional preference. */ }
      void this.room.setQuality(value);
    }, opts);
    volume.value = String(this.audio.volume);
    volume.addEventListener('input', () => this.audio.setMasterVolume(Number(volume.value)), opts);
    window.addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.key !== 'Escape' || this.app.querySelector('dialog[open]')) return;
      if (this.focus) this.home();
    }, opts);
    window.addEventListener('pagehide', () => this.stopCues(), opts);
    window.addEventListener('pageshow', (event) => { if (event.persisted) this.home(); }, opts);
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.stopCues(); }, opts);
    window.addEventListener('resize', () => this.sizeDrawer(), opts);
    this.canvas.addEventListener('pointermove', (event) => {
      if (!this.ready || this.fallbackMode || event.pointerType === 'touch' || this.directory.open || this.shell.inert) return;
      this.pointerOnScene = true;
      this.readPointer(event);
      if (!this.focus) this.room.look(this.ndc.x, this.ndc.y);
      else this.room.invalidate();
    }, opts);
    this.canvas.addEventListener('pointerleave', () => this.leaveScene(), opts);
    el('markers').addEventListener('pointerover', (event) => {
      const marker = (event.target as Element).closest<HTMLButtonElement>('.marker');
      if (marker && event.pointerType !== 'touch') this.setHover(marker.dataset.object as ObjectId);
    }, opts);
    el('markers').addEventListener('pointerout', (event) => {
      const marker = (event.target as Element).closest<HTMLButtonElement>('.marker');
      if (marker && !marker.contains(event.relatedTarget as Node | null)) this.setHover(null);
    }, opts);
    this.canvas.addEventListener('pointerdown', (event) => {
      if (event.isPrimary && event.button === 0) this.press = { x: event.clientX, y: event.clientY, id: event.pointerId };
    }, opts);
    this.canvas.addEventListener('pointerup', (event) => {
      const start = this.press;
      this.press = null;
      if (!start || start.id !== event.pointerId || event.button !== 0 ||
        !this.ready || this.fallbackMode || Math.hypot(start.x - event.clientX, start.y - event.clientY) > 12) return;
      this.readPointer(event);
      const id = this.pick();
      if (id) this.activate(id);
      else if (this.focus) this.home();
    }, opts);
    this.canvas.addEventListener('pointercancel', () => { this.press = null; this.leaveScene(); }, opts);
  }

  private sizeDrawer() {
    if (this.directory.open) {
      const available = window.innerWidth - this.directory.offsetWidth;
      this.app.style.setProperty('--drawer-room-scale', String(Math.max(0.6, available / window.innerWidth)));
    }
  }

  private readPointer(event: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(2 * (event.clientX - rect.left) / Math.max(1, rect.width) - 1,
      1 - 2 * (event.clientY - rect.top) / Math.max(1, rect.height));
  }

  private pick() { return objectForTarget.get(this.room.pick(this.ndc) ?? '') ?? null; }

  private leaveScene() {
    this.pointerOnScene = false;
    this.room.look(0, 0);
    this.setHover(null);
  }

  private setHover(id: ObjectId | null) {
    if (this.directory.open || this.shell.inert || !this.ready || this.fallbackMode) id = null;
    if (this.hovered === id) return;
    this.hovered = id;
    this.syncHighlight();
    if (!this.focus && !this.returning && !this.fallbackMode) this.caption.textContent = id ? `${objects[id][0]} · ${this.label(id)}` : roomHint;
    this.canvas.style.cursor = id ? 'pointer' : '';
    if (id) this.audio.uiHover();
  }

  private activate(id: ObjectId) {
    void this.audio.unlock();
    if (id === 'radio') { this.toggleSound(); return; }
    if (id === 'desk_lamp') { void this.toggleDay(); return; }
    if (this.focus === id) {
      if (!this.pending) this.useFocusedObject(id);
      return;
    }
    this.audio.uiClick();
    this.clearFocusUI();
    this.leaveScene();
    this.restoreFocus ??= document.activeElement?.closest<HTMLButtonElement>('.marker') ?? el('room-menu');
    this.focus = id;
    this.syncHighlight();
    this.returning = false;
    this.app.dataset.focus = id;
    this.caption.textContent = objects[id][0];
    el<HTMLButtonElement>('home').hidden = false;
    el('home').focus({ preventScroll: true });
    if (!this.ready || this.fallbackMode) {
      this.arrive(id, false);
      if (id === 'clipboard') this.useFocusedObject(id);
      return;
    }
    el('markers').hidden = false;
    this.pending = true;
    if (!this.room.cameras.has(focusViews[id])) { this.arrive(id, false); return; }
    this.room.navigate(focusViews[id]);
  }

  private arrive(id: FocusId, spatial = true) {
    this.pending = false;
    el('markers').hidden = !spatial;
    if (id === 'mail') this.useFocusedObject(id);
    else if (id === 'calendar') {
      this.caption.textContent = spatial ? 'Calendar · Select again to open scheduler' : 'Calendar';
      this.offer(scheduler, 'Open scheduler');
    } else if (id === 'clipboard') el('read-note').hidden = false;
    else if (id === 'wall_clock') {
      this.caption.textContent = prayer ? 'Prayer times' : 'Prayer times link pending';
      if (prayer) this.offer(prayer, 'Open prayer times');
    } else {
      this.caption.textContent = terminalResumeStatus;
      if (spatial) this.screen?.open(portfolioWebsite);
      this.offer(portfolioWebsite, 'Open my portfolio in a new tab');
      this.updateScreen();
    }
  }

  private offer(url: string, text: string) {
    const link = el<HTMLAnchorElement>('scene-destination');
    link.href = url;
    link.textContent = text;
    link.hidden = false;
  }

  private useFocusedObject(id: FocusId) {
    if (id === 'clipboard') {
      this.showDossierPage(this.dossierPage);
      el<HTMLDialogElement>('note').showModal();
    } else if (id === 'mail') {
      this.caption.textContent = 'Contact me';
      el<HTMLDialogElement>('letter').showModal();
    } else if (id === 'calendar') {
      this.caption.textContent = 'Scheduler';
      this.offer(scheduler, 'Open scheduler');
      window.open(scheduler, '_blank', 'noopener,noreferrer');
    } else if (id === 'wall_clock' && prayer) {
      window.open(prayer, '_blank', 'noopener,noreferrer');
    } else if (id === 'computer_screen') {
      window.open(portfolioWebsite, '_blank', 'noopener,noreferrer');
    }
  }

  private showDossierPage(page: number) {
    this.dossierPage = page;
    selectDossierTab(page);
  }

  private async toggleDay() {
    const intent = ++this.lightingIntent;
    if (!this.ready || this.fallbackMode) {
      this.caption.textContent = 'Room lighting is unavailable until the scene loads.';
      return;
    }
    if (!this.room.lightingReady) {
      this.caption.textContent = 'Loading the alternate lighting state…';
      const available = await this.room.ensureLighting();
      if (intent !== this.lightingIntent || this.controller.signal.aborted || this.fallbackMode) return;
      if (!available) {
        this.caption.textContent = 'Alternate lighting unavailable. The current lighting remains active.';
        return;
      }
    }
    this.room.lighting.toggle(performance.now(), this.room.reduced.matches);
    this.day = this.room.lighting.nextToggle === 0;
    document.documentElement.classList.toggle('day', this.day);
    void this.audio.play('tick');
    this.syncLabels();
    if (!this.focus) this.caption.textContent = `Room lighting · ${this.day ? 'Day' : 'Night'}`;
    this.room.invalidate();
  }

  private toggleSound() {
    const generation = ++this.cueGeneration;
    clearTimeout(this.cueTimer);
    this.soundOn = !this.soundOn;
    this.audio.stopLoop('static', 40);
    if (this.soundOn) {
      this.audio.setMuted(false);
      void this.audio.unlock().then(() => {
        if (generation !== this.cueGeneration) return;
        void this.audio.startLoop('static', 0.45);
        this.cueTimer = window.setTimeout(() => {
          this.audio.stopLoop('static', 170);
          void this.audio.play('tuned_chime');
        }, 480);
      });
    } else {
      void this.audio.play('ui_click', { playbackRate: 0.68 });
      this.cueTimer = window.setTimeout(() => this.audio.setMuted(true), 120);
    }
    this.radio?.update(this.soundOn);
    this.syncLabels();
    if (!this.focus) this.caption.textContent = `Radio · ${this.soundOn ? 'Sound on' : 'Sound off'}`;
    this.room.invalidate();
  }

  private stopCues() {
    this.cueGeneration++;
    clearTimeout(this.cueTimer);
    this.audio.setMuted(!this.soundOn);
    this.audio.stopAll();
  }

  private clearFocusUI() {
    cancelAnimationFrame(this.arrivalFrame);
    this.arrivalFrame = 0;
    this.screen?.close();
    el('read-note').hidden = true;
    el('scene-destination').hidden = true;
    el<HTMLDialogElement>('letter').close();
    el<HTMLDialogElement>('note').close();
  }

  private home() {
    this.clearFocusUI();
    this.focus = null;
    this.syncHighlight();
    this.pending = false;
    this.returning = this.ready && !this.fallbackMode;
    delete this.app.dataset.focus;
    this.leaveScene();
    el('home').hidden = true;
    el('markers').hidden = this.fallbackMode;
    this.caption.textContent = this.returning ? 'Returning to the worktable…' : 'Use the room menu to explore the portfolio.';
    if (this.returning) this.room.navigate('CAM_home');
    else this.restorePreviousFocus();
  }

  private restorePreviousFocus() {
    const restore = this.restoreFocus;
    this.restoreFocus = undefined;
    if (!this.directory.open && !this.shell.inert) (restore?.hidden ? el('room-menu') : restore)?.focus({ preventScroll: true });
  }

  private updateScreen() {
    if (this.room.motion) this.screen?.update(this.room.motion.camera, this.room.width, this.room.height);
  }

  private frame() {
    if (!this.ready || this.fallbackMode) return;
    const { camera } = this.room.motion;
    const now = performance.now();
    if (this.pointerOnScene && !this.directory.open && !this.shell.inert) {
      this.setHover(this.pick());
    }
    this.updateScreen();
    if (this.pending && this.focus && !this.room.motion.moving && !this.arrivalFrame) {
      const focus = this.focus;
      this.arrivalFrame = requestAnimationFrame(() => {
        this.arrivalFrame = 0;
        if (this.pending && this.focus === focus && !this.fallbackMode) this.arrive(focus);
      });
    }
    if (this.returning && !this.room.motion.moving) {
      this.returning = false;
      if (!this.hovered) this.caption.textContent = roomHint;
      this.restorePreviousFocus();
    }
    if (el('markers').hidden) return;
    const checkVisibility = now - this.lastVisibility > 180 || this.lastPose !== this.room.motion.destination;
    for (const [id, state] of this.objects) {
      if (!state.anchor) continue;
      const point = this.projected.copy(state.anchor).project(camera);
      const within = point.z >= -1 && point.z <= 1 && Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1;
      if (within && checkVisibility) state.occluded = this.room.occluded(
        this.markerRay.set(point.x, point.y), camera.position.distanceTo(state.anchor), `NAV_${id}`,
      );
      state.marker.hidden = !within || state.occluded;
      let lift = 0;
      if (within && state.verticalExtent) {
        const [bottom, top] = state.verticalExtent;
        const bottomY = this.projectedExtent.copy(bottom).project(camera).y;
        const topY = this.projectedExtent.copy(top).project(camera).y;
        lift = 0.35 * Math.abs(topY - bottomY) * this.room.height / 2;
      }
      const besideScreen = id === 'computer_screen' && this.focus === id && !this.pending;
      const x = besideScreen ? this.room.width * .90 : (point.x + 1) * this.room.width / 2;
      const y = besideScreen ? this.room.height * .14 : (1 - point.y) * this.room.height / 2 - lift;
      state.marker.style.transform = `translate(${x}px,${y}px)`;
      // Point the callout inward when it would otherwise clip on a close-up or short frame.
      state.marker.classList.toggle('tip-below', id === 'wall_clock' || y < 86);
    }
    if (checkVisibility) this.lastVisibility = now;
    this.lastPose = this.room.motion.destination;
  }

  private showFallback(message: string) {
    this.fallbackMode = true;
    this.app.dataset.ready = 'fallback';
    this.stage.classList.add('static');
    this.retry.hidden = false;
    this.fallbackTriedAlternate = false;
    this.fallback.src = projectionAsset(`${this.day ? 'day' : 'night'}_2k.webp`);
    this.quality.disabled = true;
    this.fallback.hidden = false;
    this.canvas.hidden = true;
    this.caption.textContent = message;
    el('markers').hidden = true;
  }

  private hideFallback() {
    this.fallbackMode = false;
    this.app.dataset.ready = 'true';
    this.stage.classList.remove('static');
    this.retry.hidden = true;
    this.fallback.hidden = true;
    this.canvas.hidden = false;
    this.quality.disabled = false;
  }

  dispose() {
    this.controller.abort();
    this.clearFocusUI();
    this.stopCues();
    this.audio.dispose();
    this.letter.dispose();
    this.room.dispose();
    el('markers').replaceChildren();
    el('list').replaceChildren();
    el('display').replaceChildren();
    this.quality.parentElement?.remove();
    this.retry.remove();
    if ((import.meta.env.DEV || import.meta.env.VITE_PROJECTION_DIAGNOSTICS === '1') &&
        (window as Window & { __projectionRoom?: ProjectionRoom }).__projectionRoom === this.room) Reflect.deleteProperty(window, '__projectionRoom');
    this.stage.before(this.canvas, el('markers'), el('display'));
    this.stage.remove();
    this.canvas.hidden = false;
    this.canvas.removeAttribute('style');
    delete this.app.dataset.renderer;
    delete this.app.dataset.ready;
    delete this.app.dataset.focus;
    document.documentElement.classList.remove('day');
  }
}
