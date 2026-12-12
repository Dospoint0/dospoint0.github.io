import {
  AgXToneMapping,
  Box3,
  PointLight,
  PerspectiveCamera,
  MeshStandardMaterial,
  MathUtils,
  Mesh,
  Raycaster,
  Scene,
  Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three';
import { loadAttic } from './core/atticAssets';
import { FrameLoop } from './core/loop';
import { defaultPrayerTimesUrl } from './core/urls';
import { AtticCamera, type ObjectId, type FocusId } from './systems/AtticCamera';
import { AudioManager } from './systems/AudioManager';
import { LetterForm } from './systems/LetterForm';
import { BunkerCombined } from './systems/BunkerCombined';
import { BunkerStreaming, destinationCameras } from './stream/BunkerStreaming';
import type { WallQualityPreview } from './stream/WallQualityPreview';
import { BunkerLightmaps } from './systems/BunkerLightmaps';
import { BunkerShadows } from './systems/BunkerShadows';
import { BunkerScreen } from './systems/BunkerScreen';
import { BunkerPrints } from './systems/BunkerPrints';
import { AtticSurfaces } from './systems/AtticSurfaces';
import { bindCredits } from './systems/Credits';
import { bindDossierTabs, selectDossierTab } from './systems/dossierContent';

const objects = {
  wall_clock: ['Wall clock', 'Prayer times'],
  desk_lamp: ['Desk lamp', 'Change the light'],
  clipboard: ['Clipboard', 'Read the dossier'],
  computer_screen: ['Computer', 'Interactive résumé'],
  radio: ['Radio', 'Switch sound'],
  mail: ['Envelopes', 'Contact me'],
  calendar: ['Calendar', 'Open scheduler'],
} as const;
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const schedulerUrl = 'https://naiflohani.com/scheduler/';
const deskLampInteractive = false;

function externalUrl(value: string | undefined): string | undefined {
  try {
    const url = new URL(value ?? '');
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const prayerUrl = externalUrl(import.meta.env.VITE_PRAYER_TIMES_URL) ?? defaultPrayerTimesUrl;
const resumeUrl = externalUrl(import.meta.env.VITE_INTERACTIVE_RESUME_URL);
const idleHint = 'Choose an object on the worktable.';

function disposeModel(root: Object3D) {
  const resources = new Set<{ dispose(): void }>();
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    resources.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      resources.add(material);
      for (const value of Object.values(material)) if (value instanceof Texture) resources.add(value);
    }
  });
  for (const resource of resources) resource.dispose();
}

export class AtticApp {
  private readonly canvas = el<HTMLCanvasElement>('room');
  private readonly directory = el<HTMLDialogElement>('directory');
  private readonly caption = el('caption');
  private readonly audio = new AudioManager();
  private readonly scene = new Scene();
  private readonly switchLights: Array<{ light: PointLight; power: number; day: boolean }> = [];
  private readonly switchGlow = new Map<MeshStandardMaterial, { power: number; day: boolean }>();
  private readonly ray = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly projected = new Vector3();
  private readonly markers = new Map<
    ObjectId,
    { button: HTMLButtonElement; anchor: Vector3; occluded: boolean }
  >();
  private readonly meshes: Mesh[] = [];
  private readonly controller = new AbortController();
  private readonly loop = new FrameLoop();
  private readonly letter = new LetterForm(el<HTMLFormElement>('letter-form'));
  private renderer?: WebGLRenderer;
  private surfaces?: AtticSurfaces;
  private prints?: BunkerPrints;
  private screen?: BunkerScreen;
  private shadows?: BunkerShadows;
  private lightmaps?: BunkerLightmaps;
  private combined?: BunkerCombined;
  private stream?: BunkerStreaming;
  private wallPreview?: WallQualityPreview;
  private streamPanel?: HTMLDetailsElement;
  private streamTimer = 0;
  private readonly params = new URLSearchParams(location.search);
  private readonly compareWall = import.meta.env.DEV && this.params.has('wallCompare');
  private readonly realtime = this.params.get('lighting') === 'realtime';
  private readonly atlas = this.params.get('lighting') === 'atlas';
  private switchingState = false;
  private disposeLoader?: () => void;
  private rig?: AtticCamera;
  private root?: Object3D;
  private hover: ObjectId | null = null;
  private pending = false;
  private arrivalFrame = 0;
  private returning = false;
  private ready = false;
  private day = false;
  private light = 0;
  private cueTimer = 0;
  private lastVisibility = -1;
  private wasSettled = false;
  private restDpr = 1;
  private motionScale = 1;
  private slowFrames = 0;
  private redrawRemaining = 0;
  private readonly bounds = new Map<Mesh, Box3>();
  private readonly hit = new Vector3();
  private pendingPick = false;
  private dateTimer = 0;
  private dossierPage = 0;
  private debug?: { destroy(): void };
  private soundOn = !this.audio.isMuted;
  private restoreFocus: HTMLElement | null = null;
  private press: { x: number; y: number } | null = null;
  private readonly signal = this.controller.signal;

  async init() {
    this.bindControls();
    this.renderer = new WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = AgXToneMapping;
    this.renderer.setClearColor(0x100e0a);
    const { gltf, dispose } = await loadAttic(this.renderer, this.realtime, (loaded, total) => {
      if (total) this.caption.textContent = 'Opening the bunker · ' + Math.round((loaded / total) * 100) + '%';
    });
    if (this.signal.aborted) {
      dispose();
      disposeModel(gltf.scene);
      return;
    }
    this.disposeLoader = dispose;
    this.root = gltf.scene;
    this.scene.add(this.root);
    this.scene.updateMatrixWorld(true);
    if (this.realtime) this.configureLighting();
    else if (this.atlas) {
      this.combined = new BunkerCombined();
      await this.combined.prepare(this.root, this.renderer, this.signal, (loaded, total) => {
        this.caption.textContent = 'Loading baked lighting · ' + Math.round(loaded / total * 100) + '%';
      });
    } else {
      this.stream = new BunkerStreaming(this.renderer, () => {
        this.redrawRemaining = Math.max(this.redrawRemaining, .1);
      }, this.params, this.compareWall);
      this.showStreamDiagnostics();
      await this.stream.prepare(this.root, this.signal, (loaded, total) => {
        if (total) this.caption.textContent = 'Loading night textures · ' + Math.round(loaded / total * 100) + '%';
      });
      if (import.meta.env.DEV && this.compareWall) {
        const { WallQualityPreview } = await import('./stream/WallQualityPreview');
        this.signal.throwIfAborted();
        const stream = this.stream;
        this.wallPreview = new WallQualityPreview(this.renderer, (texture, rect) => {
          stream.previewWall(texture, rect);
        }, this.signal);
        await this.wallPreview.prepare(this.params.get('wallCompare') ?? '');
      }
    }
    if (this.signal.aborted) return;
    this.rig = new AtticCamera(this.root);
    this.prints = new BunkerPrints(this.root);
    if (resumeUrl) {
      this.prints.setTerminal('Interactive resume');
      this.screen = new BunkerScreen(
        this.root.getObjectByName('NAV_computer_screen') as Mesh,
        this.root.getObjectByName('CAM_screen') as PerspectiveCamera,
        el('display'),
      );
    }
    this.surfaces = new AtticSurfaces(this.root);
    if (this.realtime) this.shadows = new BunkerShadows(this.root, this.renderer);
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.shadows?.invalidate();
      this.stream?.restoreContext();
    }, { signal: this.signal });
    this.root.traverse((node) => {
      if (node instanceof Mesh && node.visible) {
        this.meshes.push(node);
        this.bounds.set(node, new Box3().setFromObject(node));
      }
    });
    this.makeObjects();
    this.syncSwitchLabels();
    this.resize();
    this.rig.update(0, true);
    await Promise.all([this.surfaces.prepare(), this.prints.prepare(this.signal)]);
    if (this.signal.aborted) return;
    this.dateTimer = window.setInterval(() => {
      if (this.prints?.updateDate()) this.redrawRemaining = 0.15;
    }, 1000);
    await this.renderer.compileAsync(this.scene, this.rig.camera);
    if (this.signal.aborted) return;
    this.renderer.render(this.scene, this.rig.camera);
    this.ready = true;
    this.caption.textContent = idleHint;
    this.loop.add((dt, time) => this.frame(dt, time));
    this.loop.start();
    el('app').dataset.ready = 'true';
    if (new URLSearchParams(location.search).has('debug')) {
      const { GUI } = await import('lil-gui');
      if (this.signal.aborted) return;
      const gui = new GUI({ title: 'Attic inspector' });
      this.debug = gui;
      // Opt-in inspector for comparing runtime poses, material bindings and
      // texture counts against the approved export in browser developer tools.
      Object.assign(window, {
        __attic: { camera: this.rig.camera, root: this.root, renderer: this.renderer },
      });
      gui.add(this.rig.camera, 'fov').listen().disable();
      gui.add(this.renderer.info.memory, 'textures').listen().disable();
      gui.add(this.renderer.info.render, 'calls').listen().disable();
      gui.add(this.renderer.info.render, 'triangles').listen().disable();
    }
  }

  private showStreamDiagnostics() {
    if (!this.stream || (!this.params.has('streamDebug') && !this.params.has('debug'))) return;
    const stream = this.stream;
    Object.assign(window, { __bunkerStream: () => stream.diagnostics() });
    if (!this.params.has('streamDebug')) return;
    const panel = document.createElement('details');
    panel.className = 'texture-diagnostics';
    panel.open = true;
    const title = document.createElement('summary');
    const output = document.createElement('pre');
    panel.append(title, output);
    document.body.append(panel);
    this.streamPanel = panel;
    const update = () => {
      const info = stream.diagnostics();
      title.textContent = `Texture streaming · ${info.residentMiB.toFixed(1)}/${info.budgetMiB} MiB resident`;
      if (panel.open) output.textContent = JSON.stringify(info, null, 2);
    };
    update();
    this.streamTimer = window.setInterval(update, 250);
  }

  private bindControls() {
    const opts = { signal: this.signal };
    el('diffuse-lighting-preview').hidden = !this.realtime;
    const comparison = new URL(location.href);
    if (this.realtime || this.atlas) comparison.searchParams.delete('lighting');
    else comparison.searchParams.set('lighting', 'realtime');
    const comparisonLink = el<HTMLAnchorElement>('lighting-mode');
    comparisonLink.href = comparison.href;
    comparisonLink.textContent = this.realtime || this.atlas ? 'Return to combined lighting' : 'Open real-time lighting comparison';
    bindCredits(this.signal, () => this.setHover(null));
    const legend = el('legend');
    const markers = el('markers');
    const showLegend = (visible: boolean) => {
      legend.setAttribute('aria-pressed', String(visible));
      markers.classList.toggle('without-tips', !visible);
    };
    try {
      showLegend(localStorage.getItem('attic.tooltips') !== 'off');
    } catch {
      showLegend(true);
    }
    legend.addEventListener('click', () => {
      const visible = legend.getAttribute('aria-pressed') !== 'true';
      showLegend(visible);
      try {
        localStorage.setItem('attic.tooltips', visible ? 'on' : 'off');
      } catch { /* The setting still applies to the current room. */ }
    }, opts);
    el('room-menu').addEventListener(
      'click',
      () => {
        if (this.pending) this.home();
        this.setHover(null);
        this.directory.showModal();
        this.sizeDrawer();
        el('room-menu').setAttribute('aria-expanded', 'true');
      },
      opts,
    );
    this.directory.addEventListener(
      'close',
      () => {
        el('room-menu').setAttribute('aria-expanded', String(this.directory.open));
      },
      opts,
    );
    this.directory.addEventListener(
      'click',
      (event) => {
        if (event.target === this.directory && event.clientX < this.directory.getBoundingClientRect().left)
          this.directory.close();
      },
      opts,
    );
    for (const button of document.querySelectorAll<HTMLElement>('[data-close]')) {
      button.addEventListener('click', () => button.closest('dialog')?.close(), opts);
    }
    el<HTMLButtonElement>('baked-lighting').addEventListener('click', () => void this.toggleLightmaps(), opts);
    el('home').addEventListener('click', () => this.home(), opts);
    el('read-note').addEventListener('click', () => this.useFocusedObject(), opts);
    bindDossierTabs(this.signal, (page) => this.showDossierPage(page));
    const volume = el<HTMLInputElement>('volume');
    volume.value = String(this.audio.volume);
    volume.addEventListener('input', () => this.audio.setMasterVolume(Number(volume.value)), opts);
    window.addEventListener('resize', () => this.resize(), opts);
    window.addEventListener(
      'pagehide',
      () => {
        this.audio.stopAll();
      },
      opts,
    );
    window.addEventListener(
      'pageshow',
      (event) => {
        if (event.persisted) this.home();
      },
      opts,
    );
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.defaultPrevented || event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
        this.home();
      },
      opts,
    );
    el('app').addEventListener(
      'pointermove',
      (event) => {
        if (!this.rig || event.pointerType === 'touch') return;
        if (this.rig.focus) {
          if (event.target === this.canvas) {
            this.updatePointer(event);
            this.pendingPick = true;
          }
          return;
        }
        const marker = (event.target as Element).closest<HTMLElement>('.marker');
        if (!marker && event.target !== this.canvas) {
          this.setHover(null);
          return;
        }
        this.updatePointer(event);
        if (!this.compareWall) this.rig.pointer.copy(this.ndc);
        if (marker) this.setHover(marker.dataset.object as ObjectId);
        else this.pendingPick = true;
      },
      opts,
    );
    el('app').addEventListener('pointerleave', () => this.setHover(null), opts);
    this.canvas.addEventListener(
      'pointerdown',
      (event) => {
        this.press = { x: event.clientX, y: event.clientY };
      },
      opts,
    );
    this.canvas.addEventListener(
      'pointerup',
      (event) => {
        const start = this.press;
        this.press = null;
        if (event.button !== 0 || !start || Math.hypot(start.x - event.clientX, start.y - event.clientY) > 12)
          return;
        this.updatePointer(event);
        const id = this.pick();
        if (id === 'desk_lamp' || id === 'radio' || (id === 'calendar' && this.rig?.focus !== 'calendar'))
          this.activate(id);
        else if (this.rig?.focus) {
          if (id !== this.rig.focus) this.home();
          else if (!this.pending) this.useFocusedObject();
        } else if (id) this.activate(id);
      },
      opts,
    );
    this.canvas.addEventListener(
      'pointercancel',
      () => {
        this.press = null;
      },
      opts,
    );
  }

  private makeObjects() {
    for (const id of Object.keys(objects) as ObjectId[]) {
      if (id === 'desk_lamp' && !deskLampInteractive) continue;
      const [name, label] = objects[id];
      const target = this.root!.getObjectByName('NAV_' + id)!;
      target.traverse((node) => (node.userData.atticObject = id));
      const bounds = new Box3().setFromObject(target);
      const anchor = bounds.getCenter(new Vector3());
      if (id === 'calendar') anchor.y = (anchor.y + bounds.max.y) / 2;
      const marker = document.createElement('button');
      marker.className = 'marker';
      marker.dataset.object = id;
      marker.setAttribute('aria-label', name + ' · ' + label);
      const tip = document.createElement('span');
      tip.className = 'marker-tip';
      tip.setAttribute('aria-hidden', 'true');
      tip.textContent = label;
      marker.append(tip);
      marker.addEventListener('focus', () => this.setHover(id));
      marker.addEventListener('blur', () => this.setHover(null));
      marker.addEventListener('click', () => this.activate(id));
      el('markers').append(marker);
      this.markers.set(id, { button: marker, anchor, occluded: false });
      const item = document.createElement('button');
      item.dataset.object = id;
      item.innerHTML = '<strong>' + name + '</strong><span>' + label + '</span>';
      item.addEventListener('click', () => {
        this.directory.close();
        this.activate(id);
      });
      el('list').append(item);
    }
  }

  private syncSwitchLabels() {
    for (const id of ['desk_lamp', 'radio'] as const) {
      const marker = this.markers.get(id)?.button;
      if (!marker) continue;
      const action = this.switchLabel(id);
      marker.setAttribute('aria-label', objects[id][0] + ' · ' + action);
      el('list').querySelector('[data-object="' + id + '"] span')!.textContent = action;
      marker.querySelector('.marker-tip')!.textContent = action;
      if (this.hover === id) this.surfaces?.hover(id, action);
    }
  }

  private switchLabel(id: 'desk_lamp' | 'radio') {
    if (id === 'desk_lamp') {
      if (this.stream && !this.stream.allowDay) return 'Night-only preview';
      return this.day ? 'Night mode' : 'Day mode';
    }
    return this.soundOn ? 'Sound off' : 'Sound on';
  }

  private updatePointer(event: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    this.ndc.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((event.clientY - rect.top) / rect.height) * 2,
    );
  }

  private pick(): ObjectId | null {
    if (!this.rig) return null;
    this.ray.setFromCamera(this.ndc, this.rig.camera);
    return this.ray.intersectObjects(this.meshes, false)[0]?.object.userData.atticObject ?? null;
  }

  private setHover(id: ObjectId | null) {
    this.pendingPick = false;
    if (this.rig?.focus || this.directory.open || el('scene-shell').inert) id = null;
    if (this.hover === id || !this.rig) return;
    this.hover = id;
    this.stream?.hover(id);
    this.rig.hover = !this.compareWall && id && id !== 'desk_lamp' && id !== 'radio' ? this.markers.get(id)!.anchor : null;
    const label = id === 'desk_lamp' || id === 'radio' ? this.switchLabel(id) : id ? objects[id][1] : '';
    this.surfaces?.hover(id, label.replaceAll('é', 'e'));
    this.redrawRemaining = Math.max(this.redrawRemaining, 1.35);
    if (!this.rig.focus) this.caption.textContent = id ? objects[id][0] + ' · ' + label : idleHint;
    this.canvas.style.cursor = id ? 'pointer' : '';
    for (const [key, m] of this.markers) m.button.classList.toggle('active', key === id);
    if (id) this.audio.uiHover();
  }

  private activate(id: ObjectId) {
    if (!this.ready || !this.rig || (id === 'desk_lamp' && !deskLampInteractive)) return;
    void this.audio.unlock();
    if (id === 'desk_lamp' || id === 'radio') {
      if (id === 'desk_lamp') void this.toggleLight();
      else this.toggleSound();
      return;
    }
    this.restoreFocus = document.activeElement?.closest<HTMLButtonElement>('.marker') ?? el('room-menu');
    this.audio.uiClick();
    this.clearFocusUI();
    this.setHover(null);
    this.rig.focus = id;
    this.stream?.destination(destinationCameras[id]);
    el('app').dataset.focus = id;
    this.rig.pointer.set(0, 0);
    this.pending = true;
    this.returning = false;
    this.caption.textContent = objects[id][0];
    el('markers').hidden = false;
    el('home').hidden = false;
    el('home').focus({ preventScroll: true });
  }

  private arrive(id: FocusId) {
    el('markers').hidden = true;
    this.pending = false;
    if (id === 'mail' || id === 'calendar') {
      this.useFocusedObject();
    } else if (id === 'clipboard') {
      el('read-note').hidden = false;
    } else if (id === 'wall_clock') {
      this.caption.textContent = 'Prayer times';
      this.offerDestination(prayerUrl, 'Open prayer times');
    } else if (id === 'computer_screen') {
      if (resumeUrl) {
        this.screen?.open(resumeUrl);
        this.offerDestination(resumeUrl, 'Open interactive résumé in a new tab');
      } else this.caption.textContent = 'Access restricted.';
    }
  }

  private offerDestination(url: string, label: string) {
    const link = el<HTMLAnchorElement>('scene-destination');
    link.href = url;
    link.textContent = label;
    link.hidden = false;
  }

  private useFocusedObject() {
    if (this.rig?.focus === 'clipboard') {
      this.showDossierPage(this.dossierPage);
      el<HTMLDialogElement>('note').showModal();
    } else if (this.rig?.focus === 'mail') {
      this.caption.textContent = 'Contact me';
      el<HTMLDialogElement>('letter').showModal();
    } else if (this.rig?.focus === 'calendar') {
      this.caption.textContent = 'Scheduler';
      this.offerDestination(schedulerUrl, 'Open scheduler');
      window.open(schedulerUrl, '_blank', 'noopener,noreferrer');
    }
  }

  private showDossierPage(page: number) {
    this.dossierPage = page;
    selectDossierTab(page);
  }

  private async toggleLightmaps() {
    const button = el<HTMLButtonElement>('baked-lighting');
    const status = el('baked-lighting-status');
    const enabled = button.getAttribute('aria-pressed') !== 'true';
    if (!this.root || !this.renderer) return;
    button.disabled = true;
    try {
      if (enabled) {
        status.textContent = 'Loading floor and wall lightmaps…';
        this.lightmaps ??= new BunkerLightmaps(this.root, this.renderer);
        await this.lightmaps.prepare(this.signal);
      }
      if (this.signal.aborted) return;
      this.lightmaps?.setDay(this.light);
      this.lightmaps?.setEnabled(enabled);
      button.setAttribute('aria-pressed', String(enabled));
      status.textContent = enabled ? 'Baked diffuse on floor and wall.' : 'Real-time lighting.';
      this.redrawRemaining = Math.max(this.redrawRemaining, 0.2);
    } catch (error) {
      if (this.signal.aborted) return;
      console.warn('[bunker] Lightmaps unavailable', error);
      status.textContent = 'Lightmaps unavailable. Real-time lighting is active.';
    } finally {
      if (!this.signal.aborted) button.disabled = false;
    }
  }

  private configureLighting() {
    const root = this.root!;
    // Blender's glTF exporter emits photometric intensity using 683 lm/W.
    root.traverse((node) => {
      if (node instanceof PointLight) node.intensity /= 683;
    });
    for (const [name, day] of [['desk_lamp_light', false], ['wall_light', true], ['wall_light_left', true]] as const) {
      const light = root.getObjectByName(name) as PointLight;
      this.switchLights.push({ light, power: light.intensity, day });
    }
    root.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      for (const material of materials) {
        if (!(material instanceof MeshStandardMaterial) || !material.emissiveMap) continue;
        const day = node.name.startsWith('industrial_wall_lamp');
        if (day || node.name.startsWith('defaultMaterial')) {
          this.switchGlow.set(material, { power: material.emissiveIntensity, day });
        }
      }
    });
    this.updateLighting(0);
  }

  private updateLighting(dt: number) {
    this.light = MathUtils.damp(this.light, this.day ? 1 : 0, 4, dt);
    this.lightmaps?.setDay(this.light);
    this.combined?.setDay(this.light);
    this.stream?.setDay(this.light);
    const blend = (day: boolean) => day ? this.light : 1 - this.light;
    for (const {light, power, day} of this.switchLights) light.intensity = power * blend(day);
    for (const [material, {power, day}] of this.switchGlow) material.emissiveIntensity = power * blend(day);
  }

  private async toggleLight() {
    if (this.stream && !this.stream.allowDay) {
      this.caption.textContent = 'Desk lamp · Night-only preview';
      return;
    }
    if (this.switchingState) return;
    if (this.stream && !this.day) {
      this.switchingState = true;
      this.caption.textContent = 'Loading day textures…';
      try {
        if (!await this.stream.prepareDay(this.signal)) {
          this.caption.textContent = 'Day textures unavailable within the current limits';
          return;
        }
      } catch (error) {
        if (!this.signal.aborted) console.warn('[bunker] Day textures unavailable', error);
        return;
      } finally {
        this.switchingState = false;
      }
    }
    if (this.signal.aborted) return;
    this.redrawRemaining = 2.8;
    this.day = !this.day;
    document.documentElement.classList.toggle('day', this.day);
    void this.audio.play('tick');
    if (!this.rig?.focus) this.caption.textContent = 'Desk lamp · ' + this.switchLabel('desk_lamp');
    this.syncSwitchLabels();
  }

  private toggleSound() {
    clearTimeout(this.cueTimer);
    this.soundOn = !this.soundOn;
    this.audio.stopLoop('static', 40);
    if (this.soundOn) {
      this.audio.setMuted(false);
      void this.audio.startLoop('static', 0.45);
      this.cueTimer = window.setTimeout(() => {
        this.audio.stopLoop('static', 170);
        void this.audio.play('tuned_chime');
      }, 480);
    } else {
      void this.audio.play('ui_click', { playbackRate: 0.68 });
      this.cueTimer = window.setTimeout(() => this.audio.setMuted(true), 120);
    }
    if (!this.rig?.focus) this.caption.textContent = this.soundOn ? 'Radio · Sound on' : 'Radio · Sound off';
    this.redrawRemaining = Math.max(this.redrawRemaining, 1.35);
    this.syncSwitchLabels();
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
    if (!this.rig) return;
    this.clearFocusUI();
    this.setHover(null);
    this.canvas.style.cursor = '';
    this.rig.focus = null;
    this.stream?.destination('CAM_home');
    delete el('app').dataset.focus;
    this.pending = false;
    this.returning = true;
    this.caption.textContent = 'Returning to the worktable…';
    el('home').hidden = true;
    el('markers').hidden = false;
  }

  private sizeDrawer() {
    if (!this.directory.open) return;
    const available = window.innerWidth - this.directory.offsetWidth;
    el('app').style.setProperty('--drawer-room-scale', String(Math.max(0.6, available / window.innerWidth)));
  }

  private resize() {
    this.sizeDrawer();
    if (!this.rig || !this.renderer) return;
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const gl = this.renderer.getContext();
    const maxBuffer = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number;
    const cap = this.stream ? maxBuffer / Math.max(1, w, h) : matchMedia('(pointer:coarse)').matches ? 1.4 : 1.75;
    this.restDpr = Math.min(window.devicePixelRatio, cap);
    this.renderer.setPixelRatio(this.restDpr);
    this.renderer.setSize(w, h, false);
    this.rig.camera.aspect = w / Math.max(1, h);
    this.lastVisibility = -1;
    this.redrawRemaining = Math.max(this.redrawRemaining, 1.35);
  }

  private frame(dt: number, time: number) {
    const rig = this.rig!;
    if (this.pendingPick) {
      if (rig.focus) {
        this.pendingPick = false;
        this.canvas.style.cursor = (rig.focus === 'clipboard' || rig.focus === 'mail') && this.pick() === rig.focus ? 'pointer' : '';
      } else {
        if (!this.compareWall) this.ndc.copy(rig.pointer);
        this.setHover(this.pick());
      }
    }
    const settled = rig.update(dt);
    // On fill-rate-limited GPUs, spend fewer pixels on travel and restore
    // full detail at rest. DOM controls and marker coordinates stay in CSS pixels.
    if (!settled && dt > 0.038) this.slowFrames++;
    else this.slowFrames = 0;
    if (this.slowFrames >= 3) {
      this.motionScale = Math.max(0.55, this.motionScale * 0.75);
      this.slowFrames = 0;
    }
    const dpr = this.restDpr * (settled ? 1 : this.motionScale);
    if (this.renderer!.getPixelRatio() !== dpr) this.renderer!.setPixelRatio(dpr);
    const arrival = settled && this.pending && !this.arrivalFrame ? rig.focus : null;
    if (settled && this.returning) {
      this.returning = false;
      if (!this.hover) this.caption.textContent = idleHint;
      if (!this.directory.open && !el('scene-shell').inert) this.restoreFocus?.focus({ preventScroll: true });
    }
    this.stream?.observe(rig.camera, settled, dt, time, this.canvas.clientHeight * this.restDpr);
    this.updateLighting(dt);
    this.surfaces!.update(dt);
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.screen?.update(rig.camera, w, h);
    if (!rig.focus || this.pending) {
      const visibility =
        this.lastVisibility < 0 ||
        (settled && !this.wasSettled) ||
        (!settled && time - this.lastVisibility > 0.16);
      for (const [id, m] of this.markers) {
        const p = this.projected.copy(m.anchor).project(rig.camera);
        if (visibility) {
          this.ray.setFromCamera(this.ndc.set(p.x, p.y), rig.camera);
          const distance = rig.camera.position.distanceTo(m.anchor) - 0.012;
          // A marker lives inside its own object. Only other geometry between
          // camera and anchor can occlude it. Most boxes are behind the anchor.
          m.occluded = this.meshes.some((mesh) => {
            if (mesh.userData.atticObject === id) return false;
            const near = this.ray.ray.intersectBox(this.bounds.get(mesh)!, this.hit);
            if (!near || near.distanceTo(rig.camera.position) >= distance) return false;
            const hit = this.ray.intersectObject(mesh, false)[0];
            return !!hit && hit.distance < distance;
          });
        }
        m.button.hidden = m.occluded || p.z < -1 || p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1;
        m.button.style.transform = 'translate(' + ((p.x + 1) * w) / 2 + 'px,' + ((1 - p.y) * h) / 2 + 'px)';
      }
      if (visibility) this.lastVisibility = time;
    }
    this.wasSettled = settled;
    // Static PBR materials have no time-dependent shading. Let the GPU rest
    // once camera, ink and lighting settle, until a new texture is ready.
    const shadowChanged = this.shadows?.update(this.root!);
    if (!settled || shadowChanged) this.redrawRemaining = Math.max(this.redrawRemaining, 0.15);
    if (arrival || this.redrawRemaining > 0) {
      this.redrawRemaining = Math.max(0, this.redrawRemaining - dt);
      this.renderer!.render(this.scene, rig.camera);
    }
    if (arrival) {
      // Paint the final camera pose before a dialog or new tab takes focus.
      this.arrivalFrame = requestAnimationFrame(() => {
        this.arrivalFrame = 0;
        if (this.pending && rig.focus === arrival) this.arrive(arrival);
      });
    }
  }

  dispose() {
    this.controller.abort();
    this.loop.dispose();
    cancelAnimationFrame(this.arrivalFrame);
    clearTimeout(this.cueTimer);
    clearInterval(this.dateTimer);
    this.debug?.destroy();
    if (this.debug) Reflect.deleteProperty(window, '__attic');
    this.letter.dispose();
    this.screen?.close();
    this.audio.dispose();
    this.disposeLoader?.();
    this.prints?.dispose();
    this.lightmaps?.dispose();
    this.combined?.dispose();
    this.wallPreview?.dispose();
    this.stream?.dispose();
    clearInterval(this.streamTimer);
    this.streamPanel?.remove();
    Reflect.deleteProperty(window, '__bunkerStream');
    this.surfaces?.dispose();
    this.shadows?.dispose();
    if (this.root) disposeModel(this.root);
    this.renderer?.dispose();
    el('markers').replaceChildren();
    el('list').replaceChildren();
  }
}
