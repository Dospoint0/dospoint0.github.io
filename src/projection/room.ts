import {
  BufferGeometry, Float32BufferAttribute, Matrix4, Mesh, MeshBasicMaterial, NoToneMapping,
  OrthographicCamera, Quaternion, Scene, ShaderMaterial, SRGBColorSpace, Texture, Vector3, WebGLRenderer,
  type Material, type Object3D, type PerspectiveCamera, type Vector2,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { fetchProjectionAsset, ProjectionBackgrounds } from './backgroundAssets';
import { makeProjectionCalendar } from './calendar';
import { currentToMaster, masterCoverage, readCameras, type ProjectionMetadata } from './cameras';
import { makeProjectionClock } from './clock';
import { makeDepthLayer, makeOcclusionProbes } from './depth';
import { ProjectionLighting } from './lighting';
import { clockTimeKey, localClockTime, localDateKey, nextLocalMidnight, type ClockTime } from './localTime';
import { ProjectionMotion } from './motion';
import { sampleProjectedLighting, type ProjectionImageUniforms } from './projectedImages';
import { estimateProjectionPairBytes, projectionTiers, selectProjectionTier, type ProjectionQualityMode } from './quality';

function background(images: ProjectionImageUniforms) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const material = new ShaderMaterial({
    uniforms: { ...images, toMasterClip: { value: new Matrix4() } },
    vertexShader: /* glsl */ `
      varying vec2 currentNdc;
      void main() {
        currentNdc = position.xy;
        gl_Position = vec4(position.xy, 0., 1.);
      }`,
    fragmentShader: /* glsl */ `
      ${sampleProjectedLighting}
      uniform mat4 toMasterClip;
      varying vec2 currentNdc;
      void main() {
        vec4 clip = toMasterClip * vec4(currentNdc, 1., 1.);
        if (clip.w <= 0.) discard;
        vec2 uv = clip.xy / clip.w * .5 + .5;
        if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) discard;
        gl_FragColor = vec4(sampleProjectedLighting(uv), 1.);
        #include <colorspace_fragment>
      }`,
    depthTest: false, depthWrite: false, toneMapped: false,
  });
  const triangle = new Mesh(geometry, material);
  triangle.frustumCulled = false;
  return triangle;
}

const landmarks = [
  'NAV_wall_clock', 'NAV_calendar', 'NAV_clipboard', 'NAV_computer_screen', 'NAV_mail', 'NAV_radio',
];

// Match the baked shade rotation for picking, occlusion and hover highlights.
// The hinge, shade rim and table target are in glTF world coordinates.
function aimDeskLamp(root: Object3D) {
  const lamp = root.getObjectByName('NAV_desk_lamp');
  if (!lamp) return;
  const hinge = new Vector3(-0.633, 1.248, -0.666);
  const rim = new Vector3(-0.618, 1.144, -0.620);
  const target = new Vector3(0, 0.744, -0.44);
  const rotation = new Quaternion().setFromUnitVectors(
    rim.sub(hinge).normalize(), target.sub(hinge).normalize(),
  );
  const turn = new Matrix4().makeTranslation(hinge)
    .multiply(new Matrix4().makeRotationFromQuaternion(rotation))
    .multiply(new Matrix4().makeTranslation(hinge.negate()));
  lamp.updateWorldMatrix(true, true);
  for (const id of ['013', '023', '025', '037', '040', '041']) {
    const part = lamp.getObjectByName('defaultMaterial' + id);
    if (!part?.parent) continue;
    const parent = part.parent.matrixWorld;
    part.applyMatrix4(parent.clone().invert().multiply(turn).multiply(parent));
  }
}

function landmarkMeshes(root: Object3D, material: Material) {
  const scene = new Scene();
  for (const name of landmarks) {
    root.getObjectByName(name)?.traverse((node) => {
      if (!(node instanceof Mesh) || /^(time-|glass)/i.test(node.name)) return;
      const wire = new Mesh(node.geometry, material);
      wire.matrixAutoUpdate = false;
      wire.matrix.copy(node.matrixWorld);
      scene.add(wire);
    });
  }
  return scene;
}

function disposeGeometry(root: Object3D) {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  root.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    geometries.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      materials.add(material);
      for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
  for (const texture of textures) texture.dispose();
}

export interface ProjectionLayer {
  group: Object3D;
  dispose(): void;
  /** Return true while animation needs additional frames. Times use the RAF clock, in ms. */
  step?(now: number, elapsed: number): boolean;
}

interface RoomOptions {
  viewport: HTMLElement;
  initialCamera?: string;
  initialDay?: boolean;
  diagnostics?: boolean;
  initialQuality?: ProjectionQualityMode;
  onBackground?(): void;
  onQualityChange?(room: ProjectionRoom, failure: boolean): void;
  configure?(room: ProjectionRoom): void;
  onResize?(width: number, height: number): void;
  onFrame?(room: ProjectionRoom): void;
  onContextChange?(lost: boolean): void;
}

/** The sole WebGL renderer for both the site and its diagnostic route. */
export class ProjectionRoom {
  readonly lighting = new ProjectionLighting();
  readonly reduced = matchMedia('(prefers-reduced-motion: reduce)');
  motion!: ProjectionMotion;
  master!: PerspectiveCamera;
  cameras!: Map<string, PerspectiveCamera>;
  images!: ProjectionImageUniforms;
  root?: Object3D;
  width = 0;
  height = 0;
  depthEnabled = true;
  wireEnabled = false;
  contentEnabled = true;
  probe = 'off';
  clockOverride: ClockTime | null = null;
  dateOverride: Date | null = null;
  clockKey = '';
  dateKey = '';
  stats = { calls: 0, triangles: 0, textures: 0, geometries: 0, submissionMs: 0, dpr: 1 };
  private readonly controller = new AbortController();
  private readonly imageScene = new Scene();
  private readonly overlayScene = new Scene();
  private readonly contentScene = new Scene();
  private readonly clipCamera = new OrthographicCamera();
  private readonly layers: ProjectionLayer[] = [];
  private readonly backgrounds: ProjectionBackgrounds;
  private qualityMode: ProjectionQualityMode;
  private qualityTimer = 0;
  private qualityIntent = 0;
  private lastAutoTier?: string;
  private slowDraws = 0;
  private renderer?: WebGLRenderer;
  private depth?: ReturnType<typeof makeDepthLayer>;
  private clock?: ReturnType<typeof makeProjectionClock>;
  private calendar?: ReturnType<typeof makeProjectionCalendar>;
  private probes?: ReturnType<typeof makeOcclusionProbes>;
  private triangle?: ReturnType<typeof background>;
  private wireMaterial?: MeshBasicMaterial;
  private wireScene?: Scene;
  private observer?: ResizeObserver;
  private aspect = 16 / 9;
  private raf = 0;
  private timeWake = 0;
  private lastFrame = performance.now();
  private contextLost = false;
  private ready = false;

  constructor(readonly canvas: HTMLCanvasElement, private readonly options: RoomOptions) {
    this.qualityMode = options.diagnostics ? 'low' : options.initialQuality ?? 'auto';
    const initial = options.initialDay === false ? 'night' : 'day';
    this.lighting.setAmount(initial === 'day' ? 1 : 0);
    this.backgrounds = new ProjectionBackgrounds(initial, this.lighting, this.invalidate);
  }

  get depthCount() { return this.depth?.count ?? 0; }
  get tier() { return this.backgrounds.tier; }
  get qualityPending() { return this.backgrounds.changing; }
  get lightingReady() { return this.backgrounds.bothReady; }
  get backgroundBytesEstimate() { return this.tier ? estimateProjectionPairBytes(this.tier) : 0; }
  ensureLighting() { return this.backgrounds.ensureAlternate(); }

  async init() {
    const { signal } = this.controller;
    const gl = this.renderer = new WebGLRenderer({ canvas: this.canvas, antialias: false });
    gl.toneMapping = NoToneMapping;
    gl.outputColorSpace = SRGBColorSpace;
    gl.setClearColor(0x12100c);
    gl.autoClear = false;
    gl.info.autoReset = false;
    const tier = this.selectTier();
    if (!tier) throw new Error('This GPU cannot load the 2K master image');
    this.lastAutoTier = tier;
    this.bindLifecycle(signal);
    const model = fetchProjectionAsset('interactive.optimized.glb', signal).then((response) => response.arrayBuffer());
    // Attach a handler now; the model may fail before the first image decodes.
    void model.catch(() => {});
    const [metadata] = await Promise.all([
      fetchProjectionAsset('camera.json', signal, 'high').then((response) => response.json() as Promise<ProjectionMetadata>),
      this.backgrounds.start(tier),
    ]);
    signal.throwIfAborted();
    const { aspect, master, cameras } = readCameras(metadata);
    if (Math.abs(16 / 9 - aspect) > 1e-6) throw new Error('The approved WebP tiers require 16:9 camera metadata');
    this.aspect = aspect;
    this.master = master;
    this.cameras = cameras;
    this.motion = new ProjectionMotion(master, cameras);
    this.motion.goTo(this.options.initialCamera ?? master.name, performance.now(), true);
    this.images = this.backgrounds.images;
    this.triangle = background(this.images);
    this.imageScene.add(this.triangle);
    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(this.options.viewport);
    this.resize();
    this.options.onBackground?.();
    const alternate = this.ensureLighting();
    if (this.options.diagnostics && !await alternate) throw new Error('The alternate projection image could not load');
    const gltf = await new GLTFLoader().parseAsync(await model, '');
    if (signal.aborted) {
      disposeGeometry(gltf.scene);
      signal.throwIfAborted();
    }
    this.root = gltf.scene;
    aimDeskLamp(this.root);
    this.depth = makeDepthLayer(this.root);
    this.clock = makeProjectionClock(this.root, this.lighting);
    this.calendar = makeProjectionCalendar(this.root, master, this.images);
    this.contentScene.add(this.clock.group, this.calendar.group);
    if (this.options.diagnostics) {
      this.probes = makeOcclusionProbes();
      this.wireMaterial = new MeshBasicMaterial({ color: 0x6af1f2, wireframe: true, opacity: 0.6, transparent: true });
      this.wireScene = landmarkMeshes(this.root, this.wireMaterial);
    }
    this.options.configure?.(this);
    this.ready = true;
    this.resize();
    this.options.onQualityChange?.(this, false);
    this.armContentWake();
  }

  addCamera(camera: PerspectiveCamera) {
    const coverage = masterCoverage(currentToMaster(this.master, camera));
    if (!camera.position.equals(this.master.position) || !coverage || coverage.margin < -1e-9) {
      throw new Error(`${camera.name} does not fit the shared-origin projection`);
    }
    this.cameras.set(camera.name, camera);
  }

  addLayer(layer: ProjectionLayer, placement: 'content' | 'under-content' = 'content') {
    this.layers.push(layer);
    (placement === 'content' ? this.contentScene : this.overlayScene).add(layer.group);
  }

  navigate(name: string) {
    this.motion?.goTo(name, performance.now(), this.reduced.matches);
    this.invalidate();
  }

  look(x: number, y: number) {
    this.motion?.setPointer(x, y);
    this.invalidate();
  }

  pick(ndc: Vector2) { return this.depth?.pick(ndc, this.motion.camera) ?? null; }

  occluded(ndc: Vector2, distance: number, target: string) {
    return this.depth?.occluded(ndc, this.motion.camera, distance, target) ?? false;
  }

  setProbe(which: string) {
    this.probe = which;
    this.probes?.show(which);
    this.invalidate();
  }

  setContent() {
    this.armContentWake();
    this.invalidate();
  }

  private bindLifecycle(signal: AbortSignal) {
    const opts = { signal };
    this.canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.contextLost = true;
      this.stopFrames();
      this.options.onContextChange?.(true);
    }, opts);
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.options.onContextChange?.(false);
      this.armContentWake();
      this.invalidate();
    }, opts);
    const resume = () => {
      if (document.hidden) this.stopFrames();
      else this.invalidate();
      this.armContentWake();
    };
    document.addEventListener('visibilitychange', resume, opts);
    window.addEventListener('pageshow', resume, opts);
    window.addEventListener('focus', resume, opts);
    this.reduced.addEventListener('change', this.invalidate, opts);
  }

  private fittedWidth() {
    const { clientWidth, clientHeight } = this.options.viewport;
    return Math.min(clientWidth, clientHeight * this.aspect);
  }

  private pixelRatio(width: number) {
    // Drawing-buffer budget is independent from background texture detail. A long desktop
    // frame still benefits from a higher master tier at authored focus magnification.
    const maxFrameWidth = this.options.diagnostics ? projectionTiers['2k'].width : 2560;
    return Math.min(devicePixelRatio || 1, this.options.diagnostics ? 2 : 1.75,
      maxFrameWidth / Math.max(1, width), (this.renderer?.capabilities.maxTextureSize ?? 1920) / Math.max(1, width));
  }

  private selectTier() {
    const width = this.fittedWidth();
    const hints = navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string }; deviceMemory?: number };
    return selectProjectionTier({
      fittedWidth: width, fittedHeight: width / this.aspect, effectiveDpr: this.pixelRatio(width),
      maxTextureSize: this.renderer?.capabilities.maxTextureSize ?? 0, mode: this.qualityMode,
      saveData: hints.connection?.saveData, effectiveType: hints.connection?.effectiveType,
      deviceMemory: hints.deviceMemory, slowRendering: this.slowDraws >= 12,
    });
  }

  async setQuality(mode: ProjectionQualityMode) {
    this.qualityMode = mode;
    return this.applyQuality(true);
  }

  private async applyQuality(explicit = false) {
    const tier = this.selectTier();
    if (!this.ready || !tier || this.controller.signal.aborted) return false;
    if (!explicit && tier === this.lastAutoTier) return true;
    this.lastAutoTier = tier;
    const intent = ++this.qualityIntent;
    const pending = this.backgrounds.replace(tier);
    this.options.onQualityChange?.(this, false);
    const loaded = await pending;
    if (intent !== this.qualityIntent || this.controller.signal.aborted) return false;
    this.options.onQualityChange?.(this, !loaded);
    return loaded;
  }

  private queueQuality() {
    if (!this.ready || this.options.diagnostics || this.qualityMode !== 'auto') return;
    clearTimeout(this.qualityTimer);
    this.qualityTimer = window.setTimeout(() => void this.applyQuality(), 350);
  }

  private resize = () => {
    const gl = this.renderer;
    if (!gl) return;
    const width = this.fittedWidth();
    const height = width / this.aspect;
    if (width < 1 || height < 1) return;
    this.width = width;
    this.height = height;
    this.options.onResize?.(width, height);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    const dpr = this.pixelRatio(width);
    this.stats.dpr = dpr;
    if (gl.getPixelRatio() !== dpr) gl.setPixelRatio(dpr);
    gl.setSize(width, height, false);
    this.draw();
    this.queueQuality();
  };

  invalidate = () => {
    if (!this.raf && this.ready && !this.contextLost && !document.hidden) this.raf = requestAnimationFrame(this.tick);
  };

  private tick = (now: number) => {
    this.raf = 0;
    if (this.controller.signal.aborted || this.contextLost || document.hidden) return;
    const elapsed = Math.max(0, Math.min(now - this.lastFrame, 50));
    const cameraChanged = this.motion.step(now, elapsed, this.reduced.matches);
    const lightingChanged = this.lighting.step(now, this.reduced.matches);
    let animating = false;
    for (const layer of this.layers) if (layer.step?.(now, elapsed)) animating = true;
    this.lastFrame = now;
    this.draw();
    if (cameraChanged || lightingChanged || animating) this.invalidate();
  };

  private draw() {
    const gl = this.renderer;
    if (!gl || !this.triangle || this.contextLost || document.hidden) return;
    const start = performance.now();
    const { camera } = this.motion;
    gl.info.reset();
    this.triangle.material.uniforms.toMasterClip.value.copy(this.motion.transform);
    gl.clear();
    gl.render(this.imageScene, this.clipCamera);
    if (this.depthEnabled && this.depth) gl.render(this.depth.scene, camera);
    if (this.overlayScene.children.length) gl.render(this.overlayScene, camera);
    if (this.contentEnabled && this.clock && this.calendar) {
      const now = new Date();
      const time = this.clockOverride ?? localClockTime(now);
      const date = this.dateOverride ?? now;
      this.clock.update(time);
      this.calendar.update(date);
      this.clockKey = clockTimeKey(time);
      this.dateKey = localDateKey(date);
      gl.render(this.contentScene, camera);
    } else this.clockKey = this.dateKey = '';
    if (this.probe !== 'off' && this.probes) gl.render(this.probes.scene, camera);
    if (this.wireEnabled && this.wireScene) {
      gl.clearDepth(); // Alignment wireframe only; other spatial content shares the real depth buffer.
      gl.render(this.wireScene, camera);
    }
    Object.assign(this.stats, gl.info.memory, {
      calls: gl.info.render.calls, triangles: gl.info.render.triangles, submissionMs: performance.now() - start,
    });
    // Sustained expensive submits are a soft Auto cap, not a claim about measured GPU time.
    if (this.ready && this.motion.moving && this.slowDraws < 12) {
      this.slowDraws = this.stats.submissionMs > 28 ? this.slowDraws + 1 : 0;
      if (this.slowDraws >= 12) this.queueQuality();
    }
    this.options.onFrame?.(this);
  }

  private armContentWake(now = new Date()) {
    clearTimeout(this.timeWake);
    if (!this.ready || this.contextLost || document.hidden || !this.contentEnabled || (this.clockOverride && this.dateOverride)) return;
    const delay = !this.clockOverride ? 1000 - now.getMilliseconds()
      : Math.min(60_000, nextLocalMidnight(now) - now.getTime());
    this.timeWake = window.setTimeout(() => {
      const current = new Date();
      if (!this.clockOverride || (!this.dateOverride && localDateKey(current) !== this.dateKey)) this.invalidate();
      this.armContentWake(current);
    }, Math.max(2, delay + 2));
  }

  private stopFrames() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    clearTimeout(this.timeWake);
  }

  dispose() {
    this.controller.abort();
    this.ready = false;
    this.stopFrames();
    clearTimeout(this.qualityTimer);
    this.observer?.disconnect();
    for (const layer of this.layers.splice(0)) layer.dispose();
    this.depth?.dispose();
    this.probes?.dispose();
    this.clock?.dispose();
    this.calendar?.dispose();
    if (this.root) disposeGeometry(this.root);
    this.root = undefined;
    this.backgrounds.dispose();
    this.triangle?.geometry.dispose();
    this.triangle?.material.dispose();
    this.wireMaterial?.dispose();
    this.renderer?.dispose();
    this.renderer = undefined;
    for (const scene of [this.imageScene, this.overlayScene, this.contentScene]) scene.clear();
  }
}
