import { SRGBColorSpace, Texture } from 'three';
import { assetUrl } from '../core/urls';
import type { ProjectionLighting } from './lighting';
import { projectionImageUniforms, type ProjectionImageUniforms } from './projectedImages';
import { projectionTiers, type ProjectionTier } from './quality';

declare const __PROJECTION_VERSIONS__: Record<string, string>;
export type LightingState = 'day' | 'night';
const other = (state: LightingState): LightingState => state === 'day' ? 'night' : 'day';

export function projectionAsset(file: string) {
  const version = typeof __PROJECTION_VERSIONS__ === 'undefined' ? '' : __PROJECTION_VERSIONS__[file];
  return assetUrl(`projection/${file}${version ? `?v=${version}` : ''}`);
}

export async function fetchProjectionAsset(file: string, signal: AbortSignal, priority: RequestPriority = 'auto') {
  const response = await fetch(projectionAsset(file), { signal, priority });
  if (!response.ok) throw new Error(`${file} could not load (HTTP ${response.status})`);
  return response;
}

async function loadTexture(state: LightingState, tier: ProjectionTier, signal: AbortSignal, priority: RequestPriority) {
  const file = `${state}_${tier}.webp`;
  const response = await fetchProjectionAsset(file, signal, priority);
  const blob = await response.blob();
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    const size = projectionTiers[tier];
    if (image.naturalWidth !== size.width || image.naturalHeight !== size.height) {
      throw new Error(`${file} does not match its ${size.width}×${size.height} tier`);
    }
    const texture = new Texture(image);
    texture.colorSpace = SRGBColorSpace;
    texture.flipY = true;
    texture.needsUpdate = true;
    return texture;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export class ProjectionBackgrounds {
  private readonly initialController = new AbortController();
  private active: Partial<Record<LightingState, Texture>> = {};
  private mate?: { controller: AbortController; promise: Promise<boolean> };
  private upgrade?: { controller: AbortController; tier: ProjectionTier; promise: Promise<boolean> };
  images!: ProjectionImageUniforms;
  tier?: ProjectionTier;

  constructor(private readonly initial: LightingState, private readonly lighting: ProjectionLighting,
    private readonly changed: () => void) {}

  get bothReady() { return Boolean(this.active.day && this.active.night); }
  get changing() { return this.upgrade?.tier; }

  async start(preferred: ProjectionTier) {
    const candidates: ProjectionTier[] = preferred === '6k' ? ['6k', '4k', '2k'] : preferred === '4k' ? ['4k', '2k'] : ['2k'];
    const { signal } = this.initialController;
    let error: unknown;
    for (const tier of candidates) {
      try {
        const first = await loadTexture(this.initial, tier, signal, 'high');
        if (signal.aborted) { first.dispose(); signal.throwIfAborted(); }
        this.tier = tier;
        this.active[this.initial] = first;
        // Both samplers can display the same first image until the real alternate is ready.
        this.images = projectionImageUniforms(first, first, this.lighting);
        return;
      } catch (failure) {
        signal.throwIfAborted();
        error = failure;
      }
    }
    throw error;
  }

  ensureAlternate(): Promise<boolean> {
    if (this.bothReady) return Promise.resolve(true);
    if (this.mate) return this.mate.promise;
    const tier = this.tier;
    if (!tier || this.initialController.signal.aborted) return Promise.resolve(false);
    const controller = new AbortController();
    const state = other(this.initial);
    const promise = loadTexture(state, tier, controller.signal, 'low').then((texture) => {
      if (controller.signal.aborted || tier !== this.tier) { texture.dispose(); return this.bothReady; }
      this.active[state] = texture;
      this.images[`${state}Image`].value = texture;
      this.changed();
      return true;
    }).catch(() => this.bothReady).finally(() => {
      if (this.mate?.controller === controller) this.mate = undefined;
    });
    this.mate = { controller, promise };
    return promise;
  }

  replace(tier: ProjectionTier): Promise<boolean> {
    if (!this.tier || this.initialController.signal.aborted) return Promise.resolve(false);
    if (this.upgrade?.tier === tier) return this.upgrade.promise;
    this.upgrade?.controller.abort();
    if (tier === this.tier) { this.upgrade = undefined; return Promise.resolve(true); }
    const controller = new AbortController();
    const { signal } = controller;
    const promise = Promise.allSettled([
      loadTexture('day', tier, signal, 'low'), loadTexture('night', tier, signal, 'low'),
    ]).then(([day, night]) => {
      if (signal.aborted || day.status !== 'fulfilled' || night.status !== 'fulfilled') {
        if (day.status === 'fulfilled') day.value.dispose();
        if (night.status === 'fulfilled') night.value.dispose();
        return false;
      }
      // Commit as a pair in a single turn. Release GPU allocations of the old pair before
      // the next render lazily uploads the replacement; no GPU-resident double set.
      this.mate?.controller.abort();
      this.mate = undefined;
      const old = this.active;
      this.active = { day: day.value, night: night.value };
      this.images.dayImage.value = day.value;
      this.images.nightImage.value = night.value;
      this.tier = tier;
      old.day?.dispose();
      old.night?.dispose();
      this.changed();
      return true;
    }).finally(() => {
      if (this.upgrade?.controller === controller) this.upgrade = undefined;
    });
    this.upgrade = { tier, controller, promise };
    return promise;
  }

  dispose() {
    this.initialController.abort();
    this.mate?.controller.abort();
    this.upgrade?.controller.abort();
    this.active.day?.dispose();
    this.active.night?.dispose();
    this.active = {};
    this.mate = this.upgrade = undefined;
  }
}
