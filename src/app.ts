import {
  AgXToneMapping,
  Box3,
  DirectionalLight,
  HemisphereLight,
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
import { loadAttic, type TextureUpgrades } from './core/atticAssets';
import { FrameLoop } from './core/loop';
import { AtticCamera, type ObjectId, type FocusId } from './systems/AtticCamera';
import { AudioManager } from './systems/AudioManager';
import { AtticDesktop } from './systems/AtticDesktop';
import { DisplayProjection } from './systems/DisplayProjection';
import { AtticSurfaces } from './systems/AtticSurfaces';

const objects = {
  picture: ['Painting', 'Enter Foundry', 'fancy_picture_frame_01'],
  clock: ['Clock', 'Change the light', 'mantel_clock_01'],
  notebook: ['Notebook', 'Résumé', 'binder_notebook'],
  laptop: ['Computer', 'Power on', 'classic_laptop_display'],
  radio: ['Radio', 'Switch sound', 'vintage_radio_transceiver'],
} as const;
const ids = Object.keys(objects) as ObjectId[];
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const foundry = 'https://foundry.naiflohani.com/';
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
  private readonly daylight = new DirectionalLight(0xffedcb, 0);
  private readonly sky = new HemisphereLight(0xcddff5, 0x978065, 0);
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
  private readonly desktop = new AtticDesktop(el('display'));
  private renderer?: WebGLRenderer;
  private surfaces?: AtticSurfaces;
  private projection?: DisplayProjection;
  private upgrades?: TextureUpgrades;
  private rig?: AtticCamera;
  private root?: Object3D;
  private hover: ObjectId | null = null;
  private pending = false;
  private returning = false;
  private ready = false;
  private day = false;
  private light = 0;
  private cueTimer = 0;
  private leaveTimer = 0;
  private lastVisibility = -1;
  private wasSettled = false;
  private restDpr = 1;
  private motionScale = 1;
  private slowFrames = 0;
  private redrawRemaining = 0;
  private readonly bounds = new Map<Mesh, Box3>();
  private readonly hit = new Vector3();
  private pendingPick = false;
  private drawnRevision = -1;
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
    const { gltf, upgrades } = await loadAttic(this.renderer, (loaded, total) => {
      if (total) this.caption.textContent = 'Opening the attic · ' + Math.round((loaded / total) * 100) + '%';
    });
    if (this.signal.aborted) {
      upgrades.dispose();
      disposeModel(gltf.scene);
      return;
    }
    this.upgrades = upgrades;
    this.root = gltf.scene;
    const helper = this.root.getObjectByName('LABEL_anchor');
    if (helper) helper.visible = false;
    this.scene.add(this.root);
    this.scene.updateMatrixWorld(true);
    this.daylight.position.set(0.7, 2.6, -2.4);
    this.daylight.target.position.set(-1.65, 0.68, 0.2);
    this.scene.add(this.sky, this.daylight, this.daylight.target);
    this.rig = new AtticCamera(this.root);
    this.surfaces = new AtticSurfaces(this.root, el('resume-transcript'));
    this.projection = new DisplayProjection(
      this.root.getObjectByName('classic_laptop_display') as Mesh,
      el('display'),
    );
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
    await this.surfaces.prepare();
    if (this.signal.aborted) return;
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

  private bindControls() {
    const opts = { signal: this.signal };
    el('index').addEventListener(
      'click',
      () => {
        if (this.pending || el('app').classList.contains('depart')) this.home();
        this.setHover(null);
        this.directory.showModal();
        this.sizeDrawer();
        el('index').setAttribute('aria-expanded', 'true');
      },
      opts,
    );
    this.directory.addEventListener(
      'close',
      () => {
        el('index').setAttribute('aria-expanded', String(this.directory.open));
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
    el('home').addEventListener('click', () => this.home(), opts);
    el('read-note').addEventListener('click', () => this.useFocusedObject(), opts);
    el('previous-page').addEventListener('click', () => this.turnPage(-1), opts);
    el('next-page').addEventListener('click', () => this.turnPage(1), opts);
    const volume = el<HTMLInputElement>('volume');
    volume.value = String(this.audio.volume);
    volume.addEventListener('input', () => this.audio.setMasterVolume(Number(volume.value)), opts);
    window.addEventListener('resize', () => this.resize(), opts);
    window.addEventListener(
      'pagehide',
      () => {
        this.audio.stopAll();
        this.cancelDeparture();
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
        if (event.key !== 'Escape' || this.directory.open || el<HTMLDialogElement>('note').open) return;
        if (this.rig?.focus === 'laptop' && !el('display').hidden && this.desktop.closeWindow()) return;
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
        this.rig.pointer.copy(this.ndc);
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
        if (id === 'clock' || id === 'radio') this.activate(id);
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
    for (const id of ids) {
      const [name, label, anchorName] = objects[id];
      this.root!.getObjectByName('NAV_' + id)!.traverse((node) => (node.userData.atticObject = id));
      const anchor = new Box3()
        .setFromObject(this.root!.getObjectByName(anchorName)!)
        .getCenter(new Vector3());
      const marker = document.createElement('button');
      marker.className = 'marker';
      marker.dataset.object = id;
      marker.setAttribute('aria-label', name + ' · ' + label);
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
    for (const id of ['clock', 'radio'] as const) {
      const action = this.switchLabel(id);
      this.markers.get(id)?.button.setAttribute('aria-label', objects[id][0] + ' · ' + action);
      el('list').querySelector('[data-object="' + id + '"] span')!.textContent = action;
      if (this.hover === id) this.surfaces?.hover(id, action);
    }
  }

  private switchLabel(id: 'clock' | 'radio') {
    if (id === 'clock') return this.day ? 'Lamplight' : 'Daylight';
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
    if (this.rig?.focus || this.directory.open) id = null;
    if (this.hover === id || !this.rig) return;
    this.hover = id;
    this.rig.hover = id && id !== 'clock' && id !== 'radio' ? this.markers.get(id)!.anchor : null;
    this.upgrades?.hover(id);
    const label = id === 'clock' || id === 'radio' ? this.switchLabel(id) : id ? objects[id][1] : '';
    const paint = {
      clock: this.switchLabel('clock'),
      picture: 'Foundry',
      radio: this.switchLabel('radio'),
      laptop: 'Power on',
      notebook: 'Résumé',
    };
    this.surfaces?.hover(id, id ? paint[id] : '');
    this.redrawRemaining = Math.max(this.redrawRemaining, 1.35);
    if (!this.rig.focus) this.caption.textContent = id ? objects[id][0] + ' · ' + label : idleHint;
    this.canvas.style.cursor = id ? 'pointer' : '';
    for (const [key, m] of this.markers) m.button.classList.toggle('active', key === id);
    if (id) this.audio.uiHover();
  }

  private activate(id: ObjectId) {
    if (!this.ready || !this.rig) return;
    void this.audio.unlock();
    if (id === 'clock' || id === 'radio') {
      if (!this.rig.focus) this.upgrades?.prioritize(id);
      if (id === 'clock') this.toggleLight();
      else this.toggleSound();
      return;
    }
    this.restoreFocus = document.activeElement?.matches('.marker')
      ? this.markers.get(id)!.button
      : el('index');
    this.audio.uiClick();
    this.clearFocusUI();
    this.setHover(null);
    this.rig.focus = id;
    el('app').dataset.focus = id;
    this.rig.pointer.set(0, 0);
    this.pending = true;
    this.returning = false;
    this.upgrades?.focus(id);
    this.caption.textContent = objects[id][0];
    el('markers').hidden = false;
    el('home').hidden = false;
    el('home').focus({ preventScroll: true });
  }

  private arrive(id: FocusId) {
    el('markers').hidden = true;
    this.pending = false;
    switch (id) {
      case 'notebook':
        el('notebook-pages').hidden = false;
        this.turnPage(0);
        el('read-note').hidden = false;
        break;
      case 'laptop':
        void this.audio.play('crt_on');
        this.desktop.open();
        this.caption.textContent = 'Computer';
        break;
      case 'picture':
        this.caption.textContent = 'Entering Foundry…';
        el('app').classList.add('depart');
        this.leaveTimer = window.setTimeout(
          () => location.assign(foundry),
          this.rig!.reduced.matches ? 80 : 1030,
        );
    }
  }

  private useFocusedObject() {
    switch (this.rig?.focus) {
      case 'notebook':
        el<HTMLDialogElement>('note').showModal();
        break;
      case 'picture':
        this.cancelDeparture();
        location.assign(foundry);
        break;
    }
  }

  private turnPage(delta: number) {
    if (!this.surfaces || this.rig?.focus !== 'notebook') return;
    const resume = this.surfaces.resume;
    this.surfaces.showPage(resume.number + delta);
    this.redrawRemaining = Math.max(this.redrawRemaining, 0.15);
    this.caption.textContent = `Résumé · Page ${resume.number} of ${resume.count}`;
    el<HTMLButtonElement>('previous-page').disabled = resume.number === 1;
    el<HTMLButtonElement>('next-page').disabled = resume.number === resume.count;
  }

  private toggleLight() {
    this.redrawRemaining = 2.8;
    this.day = !this.day;
    document.documentElement.classList.toggle('day', this.day);
    void this.audio.play('tick');
    if (!this.rig?.focus) this.caption.textContent = 'Clock · ' + this.switchLabel('clock');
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

  private cancelDeparture() {
    clearTimeout(this.leaveTimer);
    el('app').classList.remove('depart');
  }
  private clearFocusUI() {
    this.cancelDeparture();
    this.desktop.close();
    el('read-note').hidden = true;
    el('notebook-pages').hidden = true;
  }
  private home() {
    if (!this.rig) return;
    this.clearFocusUI();
    this.setHover(null);
    this.canvas.style.cursor = '';
    this.rig.focus = null;
    delete el('app').dataset.focus;
    this.pending = false;
    this.returning = true;
    this.upgrades?.focus(null);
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
    this.restDpr = Math.min(window.devicePixelRatio, matchMedia('(pointer:coarse)').matches ? 1.4 : 1.75);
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
        this.canvas.style.cursor = this.pick() === rig.focus && rig.focus !== 'laptop' ? 'pointer' : '';
      } else {
        this.ndc.copy(rig.pointer);
        this.setHover(this.pick());
      }
    }
    const settled = rig.update(dt);
    if (settled) this.upgrades!.applyNext();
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
    if (settled && this.pending && rig.focus) this.arrive(rig.focus);
    if (settled && this.returning) {
      this.returning = false;
      if (!this.hover) this.caption.textContent = idleHint;
      if (!this.directory.open) this.restoreFocus?.focus({ preventScroll: true });
    }
    this.light = MathUtils.damp(this.light, this.day ? 1 : 0, 4, dt);
    this.sky.intensity = this.light * 0.78;
    this.daylight.intensity = this.light * 1.25;
    this.surfaces!.update(dt);
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight;
    if (!el('display').hidden) this.projection!.update(rig.camera, w, h);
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
    if (!settled) this.redrawRemaining = Math.max(this.redrawRemaining, 0.15);
    if (this.redrawRemaining > 0 || this.drawnRevision !== this.upgrades!.revision) {
      this.redrawRemaining = Math.max(0, this.redrawRemaining - dt);
      this.renderer!.render(this.scene, rig.camera);
      this.drawnRevision = this.upgrades!.revision;
    }
  }

  dispose() {
    this.controller.abort();
    this.loop.dispose();
    clearTimeout(this.cueTimer);
    this.cancelDeparture();
    this.debug?.destroy();
    if (this.debug) Reflect.deleteProperty(window, '__attic');
    this.desktop.dispose();
    this.audio.dispose();
    this.upgrades?.dispose();
    this.surfaces?.dispose();
    if (this.root) disposeModel(this.root);
    this.renderer?.dispose();
    el('markers').replaceChildren();
    el('list').replaceChildren();
  }
}
