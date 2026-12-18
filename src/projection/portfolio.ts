import { Box3, Vector2, Vector3 } from 'three';
import { assetUrl, defaultPrayerTimesUrl } from '../core/urls';
import { AudioManager } from '../systems/AudioManager';
import type { AudioSlotName } from '../types';
import { BunkerScreen } from '../systems/BunkerScreen';
import { bindCredits } from '../systems/Credits';
import { bindDossierTabs, loadDossierContent, portfolioWebsite, selectDossierTab } from '../systems/dossierContent';
import { LetterForm } from '../systems/LetterForm';
import { projectionAsset } from './backgroundAssets';
import { makeProjectionDossier } from './dossier';
import { makeProjectionHover } from './hover';
import type { ProjectionQualityMode } from './quality';
import { makeProjectionRadio } from './radio';
import { makeProjectionShimmer } from './shimmer';
import { ProjectionRoom } from './room';
import { makeProjectionTerminal, readInteractiveResumeUrl, terminalResumeStatus } from './terminal';
import { deriveTerminalCamera, terminalCameraName } from './terminalCamera';
import relay from '../config/relay.json';
import './portfolio.css';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const scheduler = 'https://naiflohani.com/scheduler/';
const prayer = readInteractiveResumeUrl(import.meta.env.VITE_PRAYER_TIMES_URL) ?? defaultPrayerTimesUrl;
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
/** Hover cues (each slot has its own cooldown in audio.config). */
const hoverCues: Partial<Record<ObjectId, AudioSlotName>> = {
  clipboard: 'paper_shuffle', mail: 'pen_scratch', calendar: 'flip_heavy',
};
const objectForTarget = new Map(ids.map((id) => [`NAV_${id}`, id]));

interface SceneObject {
  marker: HTMLButtonElement;
  tip: HTMLElement;
  itemLabel: HTMLElement;
  /** Portrait-phone control panel key below the scene. */
  key: HTMLButtonElement;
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
  private readonly viewport = document.createElement('div');
  private readonly stage = document.createElement('div');
  private readonly directPortfolio = matchMedia('(max-width: 760px), (hover: none) and (pointer: coarse)');
  private readonly portfolioLink = document.createElement('a');
  private readonly console = document.createElement('nav');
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
  private shimmer?: ReturnType<typeof makeProjectionShimmer>;
  private radio?: ReturnType<typeof makeProjectionRadio>;
  private createScreen?: () => BunkerScreen;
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
  private crtOn = false;
  private halogenTimer = 0;
  private lastVisibility = -Infinity;
  private lastPose?: string;

  constructor() {
    this.app.dataset.renderer = 'projection';
    this.viewport.className = 'portfolio-room-viewport';
    this.stage.className = 'portfolio-projection-stage';
    this.fallback.alt = 'The bunker worktable';
    this.fallback.hidden = true;
    this.caption.parentElement!.before(this.viewport);
    const frame = document.createElement('div');
    frame.className = 'projection-frame';
    this.viewport.append(frame);
    frame.append(this.stage);
    this.stage.append(this.fallback, this.canvas, el('markers'), el('display'));
    // Portrait phones put the scene at the top and every object action on a panel below it.
    // Other layouts hide the panel in CSS and keep the in-scene markers and room menu.
    this.console.className = 'portfolio-console';
    this.console.setAttribute('aria-label', 'Bunker control panel');
    const params = new URLSearchParams(location.search);
    const variant = params.get('controller');
    const panel = variant === 'signal' || variant === 'dispatch' ? variant : 'relay';
    this.console.dataset.panel = panel;
    const lighting = params.get('controllerLight');
    const fixed = lighting === 'original' || lighting === 'desk' || lighting === 'crt';
    for (const mode of ['night', 'day']) {
      const finish = fixed ? lighting : mode === 'day' ? 'desk' : 'crt';
      const file = finish === 'original' ? panel : panel + '-' + finish;
      for (const state of ['up', 'down']) {
        const suffix = state === 'down' ? '-down' : '';
        const url = projectionAsset(`${file}${suffix}.webp`);
        this.console.style.setProperty(`--${mode}-${state}`, `url("${url}")`);
      }
    }
    this.caption.parentElement!.after(this.console);
    this.portfolioLink.className = 'portfolio-direct-link';
    this.portfolioLink.href = portfolioWebsite;
    this.portfolioLink.target = '_blank';
    this.portfolioLink.rel = 'noopener noreferrer';
    this.portfolioLink.textContent = 'Open portfolio ↗';
    this.portfolioLink.setAttribute('aria-label', 'Open portfolio in a new tab');
    this.portfolioLink.hidden = true;
    this.caption.after(this.portfolioLink);
    if (panel === 'relay') this.setupButtonGuide();
    this.retry.type = 'button';
    this.retry.hidden = true;
    this.retry.textContent = 'Retry graphics';
    this.caption.after(this.retry);
    this.dossier = loadDossierContent(this.controller.signal);
    this.audio.onUnlock(() => this.syncAmbience());
    this.room = new ProjectionRoom(this.canvas, {
      viewport: frame,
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
          new URLSearchParams(location.search).has('debug')) Object.assign(window, { __projectionRoom: this.room, __shimmer: this.shimmer });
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
    this.createScreen = () => new BunkerScreen(terminal.screen, closeup, el('display'), terminalResumeStatus);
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
    // Added last to the content pass so glints also cross the dossier ink, calendar print and screen.
    const shimmer = this.shimmer = makeProjectionShimmer(root, room.master, room.cameras.get('CAM_home')!,
      room.images, room.invalidate, room.reduced.matches);
    room.addLayer(shimmer);
    this.syncHighlight();
    room.reduced.addEventListener('change', () => {
      hover.setReducedMotion(room.reduced.matches);
      shimmer.setReducedMotion(room.reduced.matches);
    }, { signal: this.controller.signal });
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

  private setupButtonGuide() {
    const guide = el<HTMLDialogElement>('button-guide');
    const list = guide.querySelector('dl')!;
    list.replaceChildren();
    for (const { label, description } of Object.values(relay)) {
      const name = document.createElement('dt');
      name.textContent = label;
      const action = document.createElement('dd');
      action.textContent = description;
      list.append(name, action);
    }

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.id = 'open-button-guide';
    trigger.textContent = 'Button guide';
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.setAttribute('aria-controls', guide.id);
    trigger.addEventListener('click', () => guide.showModal());
    this.portfolioLink.after(trigger);
    this.controller.signal.addEventListener('abort', () => {
      guide.close();
      trigger.remove();
    });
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
      const key = document.createElement('button');
      key.type = 'button';
      key.dataset.object = id;
      if (this.console.dataset.panel === 'relay') {
        const { x, y, label, description } = relay[id];
        key.style.setProperty('--x', String(x));
        key.style.setProperty('--y', String(y));
        const plate = document.createElement('span');
        plate.className = 'key-legend';
        plate.textContent = label;
        key.append(plate);
        key.setAttribute('aria-label', `${label} · ${description}`);
        key.title = description;
      }
      key.addEventListener('click', () => {
        if (this.soundOn) {
          void this.audio.unlock().then(() => this.audio.play('panel_press', {
            playbackRate: 0.96 + Math.random() * 0.08,
          }));
        }
        this.activate(id);
      }, opts);
      this.console.append(key);
      this.objects.set(id, { marker, tip, itemLabel, key, occluded: false });
    }
    this.syncLabels();
  }

  private label(id: ObjectId) {
    if (id === 'desk_lamp') return this.day ? 'Night Mode' : 'Light Mode';
    if (id === 'radio') return this.soundOn ? 'Sound off' : 'Sound on';
    if (id === 'computer_screen' && this.directPortfolio.matches) return 'Portfolio ↗';
    return objects[id][1];
  }

  private syncLabels() {
    for (const [id, { tip, marker, itemLabel, key }] of this.objects) {
      const label = this.label(id);
      itemLabel.textContent = label;
      tip.textContent = this.directPortfolio.matches && id === 'calendar' ? 'Schedule' : label;
      if (this.console.dataset.panel !== 'relay') key.setAttribute('aria-label', `${objects[id][0]} · ${label}`);
      marker.setAttribute('aria-label', `${objects[id][0]} · ${label.replace('↗', '(opens a new tab)')}`);
      if (id === 'radio' || id === 'desk_lamp') {
        const pressed = String(id === 'radio' ? this.soundOn : this.day);
        marker.setAttribute('aria-pressed', pressed);
        itemLabel.parentElement?.setAttribute('aria-pressed', pressed);
        key.setAttribute('aria-pressed', pressed);
      }
    }
    this.syncHighlight();
  }

  private syncHighlight() {
    const arriving = this.pending ? this.focus : null;
    const settled = this.pending ? null : this.focus;
    // The selected marker keeps its tooltip, but even hovering it won't reapply the wash.
    const primary = arriving ?? (this.hovered !== settled ? this.hovered : null);
    this.hoverVisuals?.set(primary ? `NAV_${primary}` : null, primary ? this.label(primary) : '');
    for (const [id, state] of this.objects) {
      state.marker.classList.toggle('active', id === this.hovered || id === this.focus);
      state.key.classList.toggle('active', id === this.focus);
      if (id === this.focus) state.key.setAttribute('aria-current', 'true');
      else state.key.removeAttribute('aria-current');
    }
    this.shimmer?.setExcluded(primary ? `NAV_${primary}` : null);
    this.shimmer?.setFocus(settled ? `NAV_${settled}` : null);
    this.shimmer?.setPaused(this.pending || this.returning || this.fallbackMode ||
      this.directory.open || el<HTMLDialogElement>('note').open || el<HTMLDialogElement>('letter').open);
  }

  private bindControls() {
    const opts = { signal: this.controller.signal };
    this.directPortfolio.addEventListener('change', () => {
      this.syncLabels();
      if (this.directPortfolio.matches && this.focus === 'computer_screen') this.home();
      else this.updatePortfolioLink();
    }, opts);
    this.updatePortfolioLink();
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
    const hasPanel = matchMedia('(max-width: 760px) and (orientation: portrait)').matches;
    let legendVisible = !hasPanel;
    try {
      const preference = localStorage.getItem('attic.tooltips');
      if (preference) legendVisible = preference === 'on';
    } catch { /* Keep the layout default. */ }
    showLegend(legendVisible);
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
      this.syncHighlight();
      this.sizeDrawer();
    }, opts);
    this.directory.addEventListener('close', () => {
      el('room-menu').setAttribute('aria-expanded', 'false');
      this.syncHighlight();
    }, opts);
    this.directory.addEventListener('click', (event) => {
      if (event.target === this.directory && event.clientX < this.directory.getBoundingClientRect().left) this.directory.close();
    }, opts);
    for (const button of this.app.querySelectorAll<HTMLElement>('[data-close]')) {
      button.addEventListener('click', () => button.closest('dialog')?.close(), opts);
    }
    el('home').addEventListener('click', () => this.home(), opts);
    el('read-note').addEventListener('click', () => this.useFocusedObject('clipboard'), opts);
    for (const id of ['note', 'letter']) el(id).addEventListener('close', () => this.syncHighlight(), opts);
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
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.stopCues();
      else this.syncAmbience();
    }, opts);
    window.addEventListener('pageshow', () => this.syncAmbience(), opts);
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
    const cue = id && hoverCues[id];
    if (cue) this.audio.playCued(cue, 0.8);
  }

  private updatePortfolioLink() {
    this.portfolioLink.hidden = !this.directPortfolio.matches || this.focus !== null;
  }

  private activate(id: ObjectId) {
    void this.audio.unlock();
    if (id === 'radio') { this.toggleSound(); return; }
    if (id === 'desk_lamp') { void this.toggleDay(); return; }
    if (this.focus === id) {
      if (!this.pending) this.useFocusedObject(id);
      return;
    }
    this.clearFocusUI();
    this.leaveScene();
    this.restoreFocus ??= document.activeElement?.closest<HTMLButtonElement>('.marker, .portfolio-console button') ?? el('room-menu');
    this.focus = id;
    this.updatePortfolioLink();
    this.returning = false;
    this.pending = this.ready && !this.fallbackMode;
    this.syncHighlight();
    this.app.dataset.focus = id;
    this.caption.textContent = objects[id][0];
    el<HTMLButtonElement>('home').hidden = false;
    el('home').focus({ preventScroll: true });
    if (!this.pending) {
      this.arrive(id, false);
      if (id === 'clipboard') this.useFocusedObject(id);
      return;
    }
    el('markers').hidden = false;
    if (!this.room.cameras.has(focusViews[id])) { this.arrive(id, false); return; }
    this.room.navigate(focusViews[id]);
    this.syncAmbience();
  }

  private arrive(id: FocusId, spatial = true) {
    this.pending = false;
    el('markers').hidden = !spatial;
    if (id === 'computer_screen' && this.directPortfolio.matches) {
      // Phone-sized frames are too small for the in-screen site: the camera still settles on
      // the terminal, then the portfolio opens in a new tab. The camera move is short enough
      // to stay within the tap's user activation in current browsers; if a popup blocker
      // still intervenes, tapping the screen again or the offered link opens it directly.
      this.caption.textContent = 'Portfolio · opening in a new tab (tap the screen again if it did not open)';
      this.offer(portfolioWebsite, 'Open my portfolio in a new tab');
      this.openPortfolio();
      this.syncHighlight();
      return;
    }
    if (id === 'mail') this.caption.textContent = 'Mail · Select again to write a letter';
    else if (id === 'calendar') {
      this.caption.textContent = spatial ? 'Calendar · Select again to open scheduler' : 'Calendar';
      this.offer(scheduler, 'Open scheduler');
    } else if (id === 'clipboard') el('read-note').hidden = false;
    else if (id === 'wall_clock') {
      this.caption.textContent = this.directPortfolio.matches ? relay.wall_clock.description : 'Prayer times';
      this.offer(prayer, 'Open prayer times');
    } else {
      this.caption.textContent = terminalResumeStatus;
      if (spatial) {
        this.screen ??= this.createScreen?.();
        this.screen?.open(portfolioWebsite);
        this.crtOn = true;
        void this.audio.play('crt_on');
      }
      this.offer(portfolioWebsite, 'Open my portfolio in a new tab');
      this.updateScreen();
    }
    this.syncHighlight();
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
      if (!el<HTMLDialogElement>('note').open) void this.audio.play('paper_shuffle');
      el<HTMLDialogElement>('note').showModal();
      this.syncHighlight();
    } else if (id === 'mail') {
      this.caption.textContent = 'Contact me';
      if (!el<HTMLDialogElement>('letter').open) void this.audio.play('pen_scratch');
      el<HTMLDialogElement>('letter').showModal();
      this.syncHighlight();
    } else if (id === 'calendar') {
      this.caption.textContent = 'Scheduler';
      void this.audio.play('flip_heavy');
      this.offer(scheduler, 'Open scheduler');
      window.open(scheduler, '_blank', 'noopener,noreferrer');
    } else if (id === 'wall_clock') {
      window.open(prayer, '_blank', 'noopener,noreferrer');
    } else if (id === 'computer_screen') {
      this.openPortfolio();
    }
  }

  private openPortfolio() {
    window.open(portfolioWebsite, '_blank', 'noopener,noreferrer');
  }

  private showDossierPage(page: number) {
    if (page !== this.dossierPage && el<HTMLDialogElement>('note').open) this.audio.playCued('paper_shuffle', 0.7);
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
    void this.audio.play('lamp_switch');
    this.switchHalogen();
    this.syncLabels();
    if (!this.focus) this.caption.textContent = `Room lighting · ${this.day ? 'Day' : 'Night'}`;
    this.room.invalidate();
  }

  private toggleSound() {
    const generation = ++this.cueGeneration;
    clearTimeout(this.cueTimer);
    this.soundOn = !this.soundOn;
    if (this.soundOn) {
      this.audio.setMuted(false);
      void this.audio.unlock().then(async () => {
        if (generation !== this.cueGeneration) return;
        const length = await this.audio.play('radio_on');
        if (generation !== this.cueGeneration) return;
        // Let the switch and warm-up read before the room's ambience fades back in.
        this.cueTimer = window.setTimeout(() => this.syncAmbience(), Math.min(900, length * 600));
      });
    } else {
      this.syncAmbience();
      void this.audio.play('radio_off').then((length) => {
        if (generation !== this.cueGeneration) return;
        this.cueTimer = window.setTimeout(() => this.audio.setMuted(true), Math.min(1600, Math.max(120, length * 1000)));
      });
    }
    this.radio?.update(this.soundOn);
    this.syncLabels();
    if (!this.focus) this.caption.textContent = `Radio · ${this.soundOn ? 'Sound on' : 'Sound off'}`;
    this.room.invalidate();
  }

  private stopCues() {
    this.cueGeneration++;
    clearTimeout(this.cueTimer);
    clearTimeout(this.halogenTimer);
    this.halogenTimer = 0;
    this.audio.setMuted(!this.soundOn);
    this.audio.stopAll();
  }

  private clearFocusUI() {
    cancelAnimationFrame(this.arrivalFrame);
    this.arrivalFrame = 0;
    if (this.crtOn) {
      this.crtOn = false;
      void this.audio.play('crt_off');
    }
    this.screen?.close();
    el('read-note').hidden = true;
    el('scene-destination').hidden = true;
    el<HTMLDialogElement>('letter').close();
    el<HTMLDialogElement>('note').close();
  }

  private home() {
    this.clearFocusUI();
    this.focus = null;
    this.updatePortfolioLink();
    this.pending = false;
    this.returning = this.ready && !this.fallbackMode;
    delete this.app.dataset.focus;
    this.leaveScene();
    this.syncHighlight();
    el('home').hidden = true;
    el('markers').hidden = this.fallbackMode;
    this.caption.textContent = this.returning ? 'Returning to the worktable…' : 'Use the room menu to explore the portfolio.';
    if (this.returning) this.room.navigate('CAM_home');
    else this.restorePreviousFocus();
    this.syncAmbience();
  }

  /**
   * Room tone: mains hum, the lamps' halogen buzz, quiet radio static (the radio is the sound
   * switch, so it hisses whenever sound is on) and the wall clock, louder in its close-up.
   */
  private syncAmbience() {
    const live = this.soundOn && this.audio.isUnlocked && !document.hidden && !this.controller.signal.aborted;
    if (!live) {
      for (const slot of ['amb_electric_hum', 'amb_halogen_buzz', 'amb_radio_static'] as const) this.audio.stopLoop(slot, 260);
      this.audio.stopClockTicks();
      return;
    }
    void this.audio.startLoop('amb_electric_hum');
    if (!this.halogenTimer) void this.audio.startLoop('amb_halogen_buzz', this.halogenLevel());
    void this.audio.startLoop('amb_radio_static');
    this.audio.startClockTicks(this.focus === 'wall_clock' ? 2.6 : 1);
  }

  /** The desk lamp joins the ceiling light in day mode. */
  private halogenLevel() { return this.day ? 1.25 : 1; }

  private switchHalogen() {
    clearTimeout(this.halogenTimer);
    this.audio.setLoopVolume('amb_halogen_buzz', 0, 40);
    this.halogenTimer = window.setTimeout(() => {
      this.halogenTimer = 0;
      this.audio.setLoopVolume('amb_halogen_buzz', this.halogenLevel(), 700);
      this.syncAmbience();
    }, 320);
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
      this.syncHighlight();
      if (!this.hovered) this.caption.textContent = roomHint;
      this.restorePreviousFocus();
    }
    if (el('markers').hidden) return;
    const checkVisibility = now - this.lastVisibility > 180 || this.lastPose !== this.room.motion.destination;
    // Compact (phone) labels sit on their object; read widths before any style writes.
    const compact = this.directPortfolio.matches;
    const tipWidths = compact ? new Map([...this.objects].map(([id, state]) => [id, state.tip.offsetWidth])) : null;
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
      const besideScreen = id === 'computer_screen' && this.focus === id && !this.pending && !compact;
      const x = besideScreen ? this.room.width * .90 : (point.x + 1) * this.room.width / 2;
      const y = besideScreen ? this.room.height * .14 : (1 - point.y) * this.room.height / 2 - lift;
      state.marker.style.transform = `translate(${x}px,${y}px)`;
      const half = (tipWidths?.get(id) ?? 0) / 2, edge = 4;
      const shift = !half ? 0 : Math.min(Math.max(x - half, edge), Math.max(edge, this.room.width - edge - 2 * half)) + half - x;
      state.tip.style.setProperty('--tip-shift', `${shift.toFixed(1)}px`);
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
    this.syncHighlight();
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
    this.portfolioLink.remove();
    this.console.remove();
    if ((import.meta.env.DEV || import.meta.env.VITE_PROJECTION_DIAGNOSTICS === '1') &&
        (window as Window & { __projectionRoom?: ProjectionRoom }).__projectionRoom === this.room) {
      Reflect.deleteProperty(window, '__projectionRoom');
      Reflect.deleteProperty(window, '__shimmer');
    }
    this.shell.prepend(this.canvas);
    this.viewport.before(el('markers'), el('display'));
    this.viewport.remove();
    this.canvas.hidden = false;
    this.canvas.removeAttribute('style');
    delete this.app.dataset.renderer;
    delete this.app.dataset.ready;
    delete this.app.dataset.focus;
    document.documentElement.classList.remove('day');
  }
}
