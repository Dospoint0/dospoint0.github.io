import {
  DataTexture, Mesh, MeshBasicMaterial, Vector3, Vector4, type Object3D, type PerspectiveCamera,
  type Texture, type WebGLRenderer,
} from 'three';
import { assetUrl } from '../core/urls';
import type { WallRect } from './WallQualityPreview';
import { StreamUpload } from './StreamUpload';
import {
  allocationBytes,
  type BakeObject, type CameraProfiles, type DecodeResult, type DecodedTexture,
  type Encoding, type LightingState, type Payload, type StreamManifest, type SurfaceDemand,
} from './streamFormat';

export const destinationCameras: Record<string, string> = {
  wall_clock: 'CAM_poster', computer_screen: 'CAM_screen', clipboard: 'CAM_clipboard',
  calendar: 'CAM_calendar', mail: 'CAM_mail',
};

const MiB = 1024 * 1024;
const home = 'CAM_home';

interface Binding {
  name: string;
  object: BakeObject;
  night: { value: Texture };
  day: { value: Texture };
  nightRect: { value: Vector4 };
}

interface Demand {
  name: string;
  state: LightingState;
  priority: number;
  payload: Payload;
  baseline: Payload;
  tiers: Payload[];
  requested: number;
}

interface Job {
  key: string;
  demand: Demand;
  bytes: number;
  data?: DecodedTexture;
  upload?: StreamUpload;
}

interface Resident {
  key: string;
  demand: Demand;
  bytes: number;
  upload: StreamUpload;
  lastUsed: number;
}

const groupPrefixes: Record<string, string[]> = {
  radio: ['final_low_dark_0', 'glass_low_dark_0'],
  desk_lamp: ['defaultMaterial'],
};

async function json<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(assetUrl(path), { signal });
  if (!response.ok) throw Error('Could not load ' + path + ' (HTTP ' + response.status + ')');
  return response.json() as Promise<T>;
}

export class BunkerStreaming {
  readonly allowDay: boolean;
  private readonly encoding: Encoding;
  private readonly limit: number;
  private readonly workers: { worker: Worker; job?: Job }[] = [];
  private readonly fallback = new DataTexture(new Uint8Array([24, 18, 13, 255]), 1, 1);
  private readonly mix = { value: 0 };
  private readonly bindings = new Map<string, Binding>();
  private readonly requests = new Map<string, Demand>();
  private readonly residents = new Map<string, Resident>();
  private readonly jobs = new Map<string, Job>();
  private readonly failed = new Map<string, string>();
  private readonly limits = new Map<string, string>();
  private readonly waiting = new Set<() => void>();
  private readonly currentVisible = new Set<string>();
  private profiles!: CameraProfiles;
  private currentCamera = home;
  private departure: string | undefined;
  private prediction: string | undefined;
  private hoverProps: string[] = [];
  private hoverTimer = 0;
  private bootstrap = true;
  private dayRequested = false;
  private preparingDay = false;
  private disposed = false;
  private animation = 0;
  private frameMs = 16;
  private availableBytes = MiB;
  private allocationMaxMs = 0;
  private readonly uploadSamples: number[] = [];
  private downloadBytes = 0;
  private decodeMs = 0;
  private uploadMs = 0;
  private highestUploadMs = 0;
  private evictions = 0;
  private initializedAt = 0;
  private lastViewport = '';
  private targetHeight = 0;
  private viewportAspect = 16 / 9;
  private lastEstimate = -Infinity;
  private readonly point = new Vector3();
  private readonly sampledPosition = new Vector3();
  private readonly projected = new Vector3();

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly changed: () => void,
    params: URLSearchParams,
    private readonly compareWall = false,
  ) {
    this.encoding = params.get('textures') === 'reference' ? 'rgba16f' : 'rgb9e5';
    this.allowDay = !compareWall && params.get('lighting') === 'states';
    const requested = Number(params.get('textureBudget'));
    const defaultBudget = this.encoding === 'rgba16f' ? 448 : this.allowDay ? 256 : 160;
    this.limit = (requested >= 8 && requested <= 2048 ? requested : defaultBudget) * MiB;
    this.fallback.needsUpdate = true;
  }

  async prepare(root: Object3D, signal: AbortSignal, progress: (loaded: number, total: number) => void) {
    const [manifest, profiles] = await Promise.all([
      json<StreamManifest>('stream/manifest.json', signal),
      json<CameraProfiles>('stream/cameras.json', signal),
    ]);
    signal.throwIfAborted();
    if (manifest.version !== 1) throw Error('Unsupported texture streaming manifest');
    this.profiles = profiles;
    this.attach(root, manifest);
    this.initializedAt = performance.now();
    this.plan();
    const initial = [...this.requests.values()];
    await this.waitFor(initial, signal, progress);
    if (!initial.some(demand => this.best(demand.name, demand.state))) {
      throw Error('No initial streamed textures fit or could be loaded');
    }
    this.bootstrap = false;
    this.plan();
  }

  private attach(root: Object3D, manifest: StreamManifest) {
    const patched = new Set<Mesh>();
    root.traverse(node => {
      const name = node.userData.bakedObject as string | undefined;
      if (!name || this.bindings.has(name)) return;
      const object = manifest.objects[name];
      if (!object) throw Error('Missing streamed bake for ' + name);
      const night: { value: Texture } = { value: this.fallback };
      const day: { value: Texture } = { value: this.fallback };
      const binding = { name, object, night, day, nightRect: { value: new Vector4(0, 0, 1, 1) } };
      this.bindings.set(name, binding);
      node.traverse(child => {
        if (!(child instanceof Mesh) || patched.has(child)) return;
        if (!(child.material instanceof MeshBasicMaterial)) throw Error('Expected an unlit GLB material for ' + name);
        const attribute = object.uv === 0 ? 'uv' : object.uv <= 3 ? 'uv' + object.uv : 'texcoord_' + object.uv;
        const uv = child.geometry.getAttribute(attribute);
        if (!uv) throw Error('Missing LightmapUV attribute for ' + name);
        child.geometry.setAttribute('bakedUV', uv);
        const material = child.material.clone();
        material.toneMapped = true;
        const alternate = this.allowDay && !object.shared;
        material.customProgramCacheKey = () => alternate ? 'bunker-stream-states' : 'bunker-stream-night';
        material.onBeforeCompile = shader => {
          shader.uniforms.uBakedNight = binding.night;
          shader.uniforms.uBakedDay = binding.day;
          shader.uniforms.uBakedNightRect = binding.nightRect;
          shader.uniforms.uBakedTransition = this.mix;
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nattribute vec2 bakedUV; varying vec2 vBakedUV;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBakedUV = vec2(bakedUV.x, 1.0 - bakedUV.y);');
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>
              varying vec2 vBakedUV;
              uniform sampler2D uBakedNight;
              uniform sampler2D uBakedDay;
              uniform vec4 uBakedNightRect;
              uniform float uBakedTransition;
              const float uBakedMaxLod = 3.0;
              vec3 sampleBunkerBake(vec2 uv, float lod) {
                vec3 night = textureLod(uBakedNight, uBakedNightRect.xy + uv * uBakedNightRect.zw, lod).rgb;
                return ${alternate ?
                  'mix(night, textureLod(uBakedDay, uv, lod).rgb, uBakedTransition)' : 'night'};
              }
            `)
            .replace('#include <map_fragment>', `#include <map_fragment>
              vec3 night = texture2D(uBakedNight, uBakedNightRect.xy + vBakedUV * uBakedNightRect.zw).rgb;
              diffuseColor.rgb = ${alternate ?
                'mix(night, texture2D(uBakedDay, vBakedUV).rgb, uBakedTransition)' : 'night'};
            `);
        };
        child.material = material;
        patched.add(child);
      });
    });
    if (this.bindings.size !== Object.keys(manifest.objects).length) throw Error('The streamed bake and GLB do not match');
  }

  previewWall(texture: Texture, rect: WallRect = [0, 0, 1, 1]) {
    const wall = this.bindings.get('front_wall');
    if (!this.compareWall || !wall) throw Error('Wall comparison is unavailable');
    wall.night.value = texture;
    wall.nightRect.value.set(...rect);
    this.changed();
  }

  setDay(blend: number) {
    this.mix.value = blend;
  }

  async prepareDay(signal: AbortSignal) {
    if (!this.allowDay) return false;
    this.dayRequested = true;
    this.preparingDay = true;
    this.plan();
    const visible = [...this.requests.values()].filter(demand => demand.state === 'day' && this.currentVisible.has(demand.name));
    try {
      await this.waitFor(visible, signal, () => {});
      return visible.every(demand => this.best(demand.name, 'day') !== undefined);
    } finally {
      this.preparingDay = false;
      this.plan();
    }
  }

  hover(id: string | null) {
    clearTimeout(this.hoverTimer);
    if (!id) {
      this.prediction = undefined;
      this.hoverProps = [];
      if (!this.bootstrap) this.plan();
      return;
    }
    this.hoverTimer = window.setTimeout(() => {
      this.prediction = destinationCameras[id];
      this.hoverProps = groupPrefixes[id] ?? [];
      this.plan();
    }, 100);
  }

  destination(name: string) {
    clearTimeout(this.hoverTimer);
    if (name !== this.currentCamera) this.departure = this.currentCamera;
    this.currentCamera = name;
    this.prediction = undefined;
    this.hoverProps = [];
    this.lastViewport = '';
    this.plan();
  }

  observe(camera: PerspectiveCamera, settled: boolean, frameSeconds: number, time: number, targetHeight: number) {
    this.frameMs += (frameSeconds * 1000 - this.frameMs) * .1;
    this.targetHeight = targetHeight;
    this.viewportAspect = camera.aspect;
    const viewport = camera.aspect.toFixed(3) + '/' + Math.round(targetHeight);
    if (this.lastViewport !== viewport) {
      this.lastViewport = viewport;
      this.plan(camera);
      return;
    }
    if (this.departure && settled) {
      this.departure = undefined;
      this.plan();
      return;
    }
    if (time - this.lastEstimate < .22 || this.sampledPosition.distanceToSquared(camera.position) < .0036) return;
    this.lastEstimate = time;
    this.sampledPosition.copy(camera.position);
    if (this.departure || Math.abs(this.viewportAspect - 16 / 9) > .2) this.plan(camera);
  }

  private plan(camera?: PerspectiveCamera) {
    if (this.disposed || !this.profiles) return;
    this.requests.clear();
    this.limits.clear();
    this.currentVisible.clear();
    const profile = this.profiles.profiles[this.currentCamera] ?? this.profiles.profiles[home];
    const predicted = this.prediction ? this.profiles.profiles[this.prediction] : undefined;
    const departure = this.departure ? this.profiles.profiles[this.departure] : undefined;
    const height = this.targetHeight || (this.renderer.domElement.clientHeight || this.profiles.referenceHeight) * this.renderer.getPixelRatio();
    const scale = height * Math.min(1, this.viewportAspect / (16 / 9)) / this.profiles.referenceHeight;
    const extra = new Map<string, SurfaceDemand>();
    if (camera && this.encoding !== 'rgba16f' && (departure || Math.abs(this.viewportAspect - 16 / 9) > .2)) {
      const candidates: [string, SurfaceDemand][] = [];
      for (const name of this.bindings.keys()) {
        if (profile[name] || predicted?.[name] || departure?.[name]) continue;
        const visible = this.nearView(name, camera);
        if (visible) candidates.push([name, visible]);
      }
      candidates.sort((a, b) => b[1].coverage - a[1].coverage);
      candidates.slice(0, 4).forEach(([name, demand]) => extra.set(name, demand));
    }
    const now = performance.now();

    for (const binding of this.bindings.values()) {
      if (this.compareWall && binding.name === 'front_wall') continue;
      const demand = profile[binding.name];
      const future = predicted?.[binding.name];
      // Static destination profiles do the visibility/UV work. During travel
      // and resize a sphere test keeps newly exposed props on their baseline.
      const transient = !demand ? departure?.[binding.name] ?? extra.get(binding.name) : undefined;
      const hover = this.hoverProps.some(prefix => binding.name.startsWith(prefix));
      if (!demand && !future && !transient && !hover) continue;
      if (demand || transient) this.currentVisible.add(binding.name);
      const visible = demand ?? future ?? transient ?? { coverage: .005, density: 0 };
      const coverage = Math.max(visible.coverage, future?.coverage ?? 0);
      const density = Math.max(this.density(visible), future ? this.density(future) : 0);
      const priority = (demand ? 100 : future ? 65 : hover ? 75 : 35) + Math.sqrt(coverage) * 100;
      for (const state of this.dayRequested && !binding.object.shared ? ['night', 'day'] as const : ['night'] as const) {
        const source = binding.object.states[state];
        if (!source) continue;
        const tiers = this.encoding === 'rgba16f' ? [source.reference] : source.tiers;
        const baseline = tiers[0];
        const native = tiers[tiers.length - 1];
        const wantsNative = hover || (
          ((demand && this.currentCamera !== home) || future) && coverage >= .012 &&
          coverage * height * height * this.viewportAspect >= 2200
        );
        const projectedPixels = coverage * height * height * this.viewportAspect;
        const lowCoverage = projectedPixels < 2200 && !hover;
        const useBaseline = this.bootstrap || transient || lowCoverage || (state === 'day' && this.preparingDay);
        const target = useBaseline ? baseline : wantsNative ? native :
          tiers.find(tier => tier.size >= density * scale * 1.15) ?? native;
        const supported = tiers.filter(tier => tier.size <= this.renderer.capabilities.maxTextureSize);
        const payload = supported.find(tier => tier.size >= target.size) ?? supported[supported.length - 1];
        const key = this.slot(binding.name, state);
        if (!payload || payload.size < target.size) {
          this.limits.set(key, `Requested ${target.size}²; GPU supports up to ${this.renderer.capabilities.maxTextureSize}²`);
        }
        if (!payload) continue;
        this.requests.set(key, {
          name: binding.name, state,
          priority: priority + (state === 'day' && this.preparingDay ? 200 : 0),
          payload, baseline, tiers: supported, requested: target.size,
        });
        const best = this.best(binding.name, state);
        if (best) best.lastUsed = now;
      }
    }
    this.notify();
    this.wake();
  }

  private density(profile: SurfaceDemand) {
    return profile.density || Math.sqrt(profile.coverage) * this.profiles.referenceHeight * 4;
  }

  private nearView(name: string, camera: PerspectiveCamera): SurfaceDemand | undefined {
    const bound = this.profiles.bounds[name];
    if (!bound) return;
    this.point.fromArray(bound.center).applyMatrix4(camera.matrixWorldInverse);
    if (this.point.z - bound.radius >= 0) return;
    const distance = Math.max(.035, -this.point.z);
    this.projected.fromArray(bound.center).project(camera);
    const extent = bound.radius / (distance * Math.tan(camera.fov * Math.PI / 360));
    if (Math.abs(this.projected.x) > 1 + extent / camera.aspect || Math.abs(this.projected.y) > 1 + extent) return;
    return { coverage: extent * extent * .25, density: 0 };
  }

  private slot(name: string, state: LightingState) {
    return name + '/' + state;
  }

  private key(demand: Demand, payload = demand.payload) {
    return this.slot(demand.name, demand.state) + '/' + payload.size + '/' + this.encoding;
  }

  private best(name: string, state: LightingState) {
    let best: Resident | undefined;
    for (const resident of this.residents.values()) {
      if (resident.demand.name === name && resident.demand.state === state &&
          (!best || resident.demand.payload.size > best.demand.payload.size)) best = resident;
    }
    return best;
  }

  private bind(name: string) {
    const binding = this.bindings.get(name);
    if (!binding) return;
    binding.night.value = this.best(name, 'night')?.upload.texture ?? this.fallback;
    binding.day.value = this.best(name, 'day')?.upload.texture ?? binding.night.value;
    this.changed();
  }

  private usedBytes() {
    let bytes = 0;
    for (const resident of this.residents.values()) bytes += resident.bytes;
    for (const job of this.jobs.values()) bytes += job.bytes;
    return bytes;
  }

  private reserve(bytes: number, demand: Demand) {
    if (this.usedBytes() + bytes <= this.limit) return true;
    const candidates = [...this.residents.values()].filter(({ demand: resident }) => {
      const same = resident.name === demand.name && resident.state === demand.state;
      const active = this.requests.get(this.slot(resident.name, resident.state));
      if (same) return false;
      if (!active) return true;
      // Visible production baselines stay available. An unused lower tier can
      // be released if a higher one is already bound.
      const highest = this.best(resident.name, resident.state)?.demand.payload.size ?? 0;
      return highest > resident.payload.size && resident.payload.size > resident.baseline.size;
    }).sort((a, b) =>
      Number(a.demand.payload.size === a.demand.baseline.size) -
      Number(b.demand.payload.size === b.demand.baseline.size) || a.lastUsed - b.lastUsed);
    if (this.usedBytes() - candidates.reduce((sum, item) => sum + item.bytes, 0) + bytes > this.limit) return false;
    for (const item of candidates) {
      this.residents.delete(item.key);
      this.bind(item.demand.name);
      item.upload.dispose();
      this.evictions++;
      if (this.usedBytes() + bytes <= this.limit) return true;
    }
    return false;
  }

  private work() {
    this.animation = 0;
    if (this.disposed) return;

    // Discard decoded requests for abandoned views before allocating their GPU storage.
    for (const [key, job] of this.jobs) {
      if (job.data && !this.requests.has(this.slot(job.demand.name, job.demand.state))) {
        job.upload?.dispose();
        this.jobs.delete(key);
      }
    }
    const queued = [...this.jobs.values()].filter(job => job.data).sort((a, b) =>
      (this.requests.get(this.slot(b.demand.name, b.demand.state))?.priority ?? 0) -
      (this.requests.get(this.slot(a.demand.name, a.demand.state))?.priority ?? 0));
    const job = queued[0];
    if (job?.data && (!this.departure || this.bootstrap)) {
      const start = performance.now();
      try {
        if (!job.upload) {
          job.upload = new StreamUpload(this.renderer, job.data.mips, this.encoding);
          this.allocationMaxMs = Math.max(this.allocationMaxMs, performance.now() - start);
        } else {
          const moving = this.departure !== undefined || this.frameMs > 24;
          const result = job.upload.advance(moving ? Math.min(this.availableBytes, MiB / 3) : this.availableBytes);
          const elapsed = performance.now() - start;
          this.uploadMs += elapsed;
          this.highestUploadMs = Math.max(this.highestUploadMs, elapsed);
          if (result.submitted) this.uploadSamples.push(elapsed);
          this.availableBytes = elapsed > 3 ? Math.max(MiB / 8, this.availableBytes / 2) :
            Math.min(2 * MiB, this.availableBytes + MiB / 8);
          if (result.done) {
            this.jobs.delete(job.key);
            this.residents.set(job.key, {
              key: job.key, demand: job.demand, bytes: job.bytes,
              upload: job.upload, lastUsed: performance.now(),
            });
            this.bind(job.demand.name);
            // StreamUpload has cleared every mip array on success. Do not retain the decoded response.
            job.data = undefined;
            if (job.demand.payload.size >= job.demand.requested) {
              this.limits.delete(this.slot(job.demand.name, job.demand.state));
            }
          }
        }
      } catch (error) {
        job.upload?.dispose();
        this.failed.set(job.key, String(error));
        this.jobs.delete(job.key);
      }
    }
    const desired = [...this.requests.values()].sort((a, b) => b.priority - a.priority);
    for (const target of desired) {
      if (this.jobs.size >= 4 || this.workers.filter(item => item.job).length >= 2) break;
      const best = this.best(target.name, target.state);
      if (best && best.demand.payload.size >= target.payload.size) continue;
      const preferred = best ? target.payload : target.baseline;
      if ([...this.jobs.values()].some(item => item.demand.name === target.name && item.demand.state === target.state)) continue;
      const candidates = [preferred, ...target.tiers.filter(tier => tier.size < preferred.size &&
        tier.size > (best?.demand.payload.size ?? 0)).reverse()];
      for (const payload of candidates) {
        const key = this.key(target, payload);
        if (this.failed.has(key)) continue;
        const bytes = allocationBytes(payload.size, this.encoding);
        if (!this.reserve(bytes, target)) {
          this.limits.set(this.slot(target.name, target.state),
            `Requested ${target.requested}²; ${payload.size}² allocation cannot fit the ${this.limit / MiB} MiB budget`);
          continue;
        }
        const pending = { key, demand: { ...target, payload }, bytes };
        this.jobs.set(key, pending);
        this.startJob(pending);
        break;
      }
    }
    this.notify();
    if ((!this.departure || this.bootstrap) && [...this.jobs.values()].some(item => item.data)) this.wake();
  }

  private startJob(job: Job) {
    let slot = this.workers.find(item => !item.job);
    if (!slot) {
      const worker = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' });
      slot = { worker };
      this.workers.push(slot);
      const lane = slot;
      worker.onmessage = (event: MessageEvent<DecodeResult>) => {
        const task = lane.job;
        lane.job = undefined;
        if (!task || this.disposed) return;
        if ('error' in event.data) {
          this.failed.set(task.key, event.data.error);
          this.jobs.delete(task.key);
        } else {
          this.downloadBytes += event.data.downloadBytes;
          this.decodeMs += event.data.decodeMs;
          task.data = event.data;
        }
        this.wake();
      };
      worker.onerror = event => {
        if (lane.job) {
          this.failed.set(lane.job.key, event.message || 'Texture worker failed');
          this.jobs.delete(lane.job.key);
        }
        worker.terminate();
        this.workers.splice(this.workers.indexOf(lane), 1);
        this.wake();
      };
    }
    slot.job = job;
    const url = new URL(assetUrl('stream/' + job.demand.payload.file), location.href).href;
    slot.worker.postMessage({ url, payload: job.demand.payload, encoding: this.encoding });
  }

  private wake() {
    if (!this.animation && !this.disposed) this.animation = requestAnimationFrame(() => this.work());
  }

  private notify() {
    for (const check of this.waiting) check();
  }

  private waitFor(requests: Demand[], signal: AbortSignal, progress: (loaded: number, total: number) => void) {
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        this.waiting.delete(check);
        signal.removeEventListener('abort', abort);
      };
      const abort = () => { cleanup(); reject(signal.reason); };
      const check = () => {
        const completed = requests.filter(demand =>
          this.best(demand.name, demand.state) || this.failed.has(this.key(demand, demand.baseline)) ||
          (this.limits.has(this.slot(demand.name, demand.state)) && !this.jobs.has(this.key(demand, demand.baseline))),
        ).length;
        progress(completed, requests.length);
        if (completed === requests.length) {
          cleanup();
          resolve();
        }
      };
      if (signal.aborted) return abort();
      signal.addEventListener('abort', abort, { once: true });
      this.waiting.add(check);
      check();
      this.wake();
    });
  }

  diagnostics() {
    const resident = [...this.residents.values()].reduce((sum, value) => sum + value.bytes, 0);
    const uploadSamples = [...this.uploadSamples].sort((a, b) => a - b);
    return {
      encoding: this.encoding, camera: this.currentCamera, predicted: this.prediction,
      budgetMiB: this.limit / MiB, residentMiB: resident / MiB, reservedMiB: (this.usedBytes() - resident) / MiB,
      downloadedMiB: this.downloadBytes / MiB, decodeMs: this.decodeMs, uploadMs: this.uploadMs,
      uploadP95Ms: uploadSamples[Math.max(0, Math.ceil(uploadSamples.length * .95) - 1)] ?? 0,
      highestUploadMs: this.highestUploadMs, maxAllocationMs: this.allocationMaxMs, evictions: this.evictions, frameMs: this.frameMs,
      elapsedMs: performance.now() - this.initializedAt,
      pending: [...this.jobs.values()].map(job => ({ name: job.demand.name, tier: job.demand.payload.size,
        state: job.demand.state, phase: job.upload ? 'upload' : job.data ? 'decoded' : 'download/decode' })),
      surfaces: [...this.requests.values()].map(demand => ({ name: demand.name, state: demand.state,
        coverage: this.currentVisible.has(demand.name), requested: demand.requested, eligible: demand.payload.size,
        loaded: this.best(demand.name, demand.state)?.demand.payload.size ?? 0 })),
      constraints: Object.fromEntries(this.limits), errors: Object.fromEntries(this.failed),
    };
  }

  restoreContext() {
    for (const resident of this.residents.values()) resident.upload.dispose();
    this.residents.clear();
    for (const job of this.jobs.values()) job.upload?.dispose();
    this.jobs.clear();
    for (const worker of this.workers) worker.worker.terminate();
    this.workers.length = 0;
    this.failed.clear();
    for (const name of this.bindings.keys()) if (!this.compareWall || name !== 'front_wall') this.bind(name);
    this.fallback.needsUpdate = true;
    this.plan();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.animation);
    clearTimeout(this.hoverTimer);
    for (const { worker } of this.workers) worker.terminate();
    for (const job of this.jobs.values()) job.upload?.dispose();
    for (const resident of this.residents.values()) resident.upload.dispose();
    this.jobs.clear();
    this.residents.clear();
    this.fallback.dispose();
  }
}
