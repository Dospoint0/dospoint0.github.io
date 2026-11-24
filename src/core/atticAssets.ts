import {
  Mesh,
  MeshStandardMaterial,
  Texture,
  type CompressedTexture,
  type Object3D,
  type WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import manifest from './atticTextures.json';
import { assetUrl } from './urls';

type Slot = 'map' | 'normalMap' | 'roughnessMap' | 'metalnessMap';
type Destination = { material: MeshStandardMaterial; slot: Slot; original: Texture };
type Detail = {
  bytes: number;
  views: Map<Texture, Texture>;
  destinations: Set<Destination>;
};

const materials: Record<string, Partial<Record<Slot, string>>> = manifest;
const slotOrder: Slot[] = ['map', 'normalMap', 'roughnessMap', 'metalnessMap'];

// These properties belong to the glTF texture binding, independent of the
// encoded image size/format/mip chain selected by the Basis transcoder.
function copyMapping(target: Texture, low: Texture): void {
  target.name = low.name;
  target.colorSpace = low.colorSpace;
  target.mapping = low.mapping;
  target.channel = low.channel;
  target.wrapS = low.wrapS;
  target.wrapT = low.wrapT;
  target.minFilter = low.minFilter;
  target.magFilter = low.magFilter;
  target.flipY = low.flipY;
  target.anisotropy = low.anisotropy;
  target.offset.copy(low.offset);
  target.repeat.copy(low.repeat);
  target.center.copy(low.center);
  target.rotation = low.rotation;
  target.matrixAutoUpdate = low.matrixAutoUpdate;
  target.matrix.copy(low.matrix);
  target.needsUpdate = true;
}

export class TextureUpgrades {
  revision = 0;
  private readonly smallDevice =
    matchMedia('(pointer: coarse)').matches ||
    ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4;
  private readonly budget = (this.smallDevice ? 24 : 72) * 1024 * 1024;
  private readonly cache = new Map<string, Detail>();
  private readonly originals = new Map<string, Partial<Record<Slot, Texture>>>();
  private readonly queue = new Map<string, Destination[]>();
  private readonly staged = new Set<string>();
  private readonly pending = new Set<string>();
  private desired = new Map<string, Destination[]>();
  private readonly retryAfter = new Map<string, number>();
  private resident = 0;
  private timer = 0;
  private focused: string | null = null;
  private disposed = false;

  constructor(
    private root: Object3D,
    private loader: KTX2Loader,
  ) {
    root.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        if (!(material instanceof MeshStandardMaterial)) continue;
        const original: Partial<Record<Slot, Texture>> = {};
        for (const slot of slotOrder) if (material[slot]) original[slot] = material[slot]!;
        this.originals.set(material.name, original);
      }
    });
  }

  hover(id: string | null): void {
    clearTimeout(this.timer);
    if (this.focused || this.smallDevice) return;
    this.select(null);
    if (id) this.timer = window.setTimeout(() => this.select(id), 240);
  }

  prioritize(id: string): void {
    clearTimeout(this.timer);
    this.select(id);
  }

  focus(id: string | null): void {
    clearTimeout(this.timer);
    this.focused = id;
    this.select(id);
  }

  private select(id: string | null): void {
    this.desired = new Map();
    this.staged.clear();
    this.queue.clear();
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (!id || this.disposed || connection?.saveData || matchMedia('(prefers-reduced-data: reduce)').matches)
      return;
    this.collect(this.root.getObjectByName('NAV_' + id));
    if (!this.smallDevice && this.focused && import.meta.env.VITE_ATTIC_WALL_DETAIL === 'true') {
      this.collect(this.root.getObjectByName('WALL_TEXT'));
    }
    for (const file of this.desired.keys()) {
      const cached = this.cache.get(file);
      if (cached) {
        this.cache.delete(file);
        this.cache.set(file, cached);
        this.staged.add(file);
      } else if (!this.pending.has(file) && (this.retryAfter.get(file) ?? 0) < Date.now()) {
        this.queue.set(file, this.desired.get(file)!);
      }
    }
    this.pump();
  }

  private collect(group?: Object3D): void {
    const targets = new Set<MeshStandardMaterial>();
    group?.traverse((node) => {
      if (!(node instanceof Mesh) || node.name === 'classic_laptop_display') return;
      for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
        if (material instanceof MeshStandardMaterial) targets.add(material);
      }
    });
    for (const slot of slotOrder) {
      if (this.smallDevice && slot !== 'map') continue;
      for (const material of targets) {
        if (material.name === 'fancy_picture_frame_01_canvas' && slot === 'map') continue;
        const file = materials[material.name]?.[slot];
        const original = this.originals.get(material.name)?.[slot];
        if (!file || !original) continue;
        const active = this.cache.get(file)?.views.get(original);
        if (material[slot] !== original && material[slot] !== active) continue;
        const destinations = this.desired.get(file) ?? [];
        destinations.push({ material, slot, original });
        this.desired.set(file, destinations);
      }
    }
  }

  private pump(): void {
    for (const file of this.queue.keys()) {
      if (this.disposed || this.pending.size >= (this.smallDevice ? 1 : 2)) return;
      this.queue.delete(file);
      this.pending.add(file);
      void this.load(file).finally(() => {
        this.pending.delete(file);
        this.pump();
      });
    }
  }

  private async load(file: string): Promise<void> {
    try {
      const texture = (await this.loader.loadAsync(assetUrl('detail/' + file))) as CompressedTexture;
      const destinations = this.desired.get(file);
      if (this.disposed || !destinations?.length) {
        texture.dispose();
        return;
      }
      const bytes = texture.mipmaps.reduce((sum, mip) => sum + mip.data.byteLength, 0);
      if (bytes > this.budget) {
        texture.dispose();
        return;
      }
      while (this.resident + bytes > this.budget) {
        const oldest = this.cache.keys().next().value;
        if (!oldest) break;
        // Preserve the requested object's already resident higher-priority
        // slots on devices whose GPU only supports uncompressed RGBA output.
        if (this.desired.has(oldest)) {
          texture.dispose();
          return;
        }
        this.evict(oldest);
      }
      const original = destinations[0].original;
      copyMapping(texture, original);
      const entry: Detail = { bytes, views: new Map([[original, texture]]), destinations: new Set() };
      this.cache.set(file, entry);
      this.resident += bytes;
      this.staged.add(file);
    } catch (error) {
      this.retryAfter.set(file, Date.now() + 30_000);
      if (!this.disposed) console.warn('[detail] Keeping the initial texture', file, error);
    }
  }

  /** Decode in the background, then upload at most one binding per resting frame. */
  applyNext(): void {
    const file = this.staged.values().next().value;
    if (!file) return;
    this.staged.delete(file);
    const entry = this.cache.get(file);
    const destinations = this.desired.get(file);
    if (entry && destinations) this.assign(entry, destinations);
  }

  private assign(entry: Detail, destinations: Destination[]): void {
    for (const dest of destinations) {
      // Runtime canvases, overlays and any newer material customisation win.
      if (dest.material[dest.slot] !== dest.original) continue;
      let view = entry.views.get(dest.original);
      if (!view) {
        view = entry.views.values().next().value!.clone();
        copyMapping(view, dest.original);
        entry.views.set(dest.original, view);
      }
      dest.material[dest.slot] = view;
      this.revision++;
      entry.destinations.add(dest);
    }
  }

  private evict(file: string): void {
    const entry = this.cache.get(file)!;
    for (const dest of entry.destinations) {
      if (dest.material[dest.slot] === entry.views.get(dest.original))
        dest.material[dest.slot] = dest.original;
    }
    for (const view of entry.views.values()) view.dispose();
    this.cache.delete(file);
    this.staged.delete(file);
    this.resident -= entry.bytes;
    this.revision++;
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    this.queue.clear();
    this.desired.clear();
    for (const file of this.cache.keys()) this.evict(file);
    this.loader.dispose();
  }
}

export async function loadAttic(renderer: WebGLRenderer, progress?: (loaded: number, total: number) => void) {
  const basis = new KTX2Loader()
    .setTranscoderPath(assetUrl('basis/'))
    .setWorkerLimit(2)
    .detectSupport(renderer);
  const loader = new GLTFLoader().setKTX2Loader(basis).setMeshoptDecoder(MeshoptDecoder);
  try {
    const gltf = await loader.loadAsync(assetUrl('models/home.glb'), (event) =>
      progress?.(event.loaded, event.total),
    );
    return { gltf, upgrades: new TextureUpgrades(gltf.scene, basis) };
  } catch (error) {
    basis.dispose();
    throw error;
  }
}
