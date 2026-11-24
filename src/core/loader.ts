import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { assetUrl } from './urls';

export interface LoadProgress {
  loaded: number;
  total: number;
  ratio: number;
  phase: string;
}

export class ModelLoader {
  private readonly draco: DRACOLoader;
  private readonly gltf: GLTFLoader;

  constructor(dracoPath: string) {
    this.draco = new DRACOLoader();
    this.draco.setDecoderPath(assetUrl(dracoPath));
    this.gltf = new GLTFLoader();
    this.gltf.setDRACOLoader(this.draco);
    // Meshopt combines tiny files with very fast decode; asset pipeline uses it.
    this.gltf.setMeshoptDecoder(MeshoptDecoder);
  }

  load(url: string, onProgress?: (progress: LoadProgress) => void): Promise<GLTF> {
    return new Promise((resolve, reject) => {
      this.gltf.load(
        assetUrl(url),
        (gltf) => resolve(gltf),
        (event) => {
          if (!onProgress) return;
          const total = event.lengthComputable && event.total > 0 ? event.total : 0;
          onProgress({
            loaded: event.loaded,
            total,
            ratio: total ? Math.min(1, event.loaded / total) : 0,
            phase: 'Loading the room',
          });
        },
        (error) => reject(error instanceof Error ? error : new Error(String(error))),
      );
    });
  }

  dispose(): void {
    this.draco.dispose();
  }
}
