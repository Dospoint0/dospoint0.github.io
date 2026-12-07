import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { WebGLRenderer } from 'three';
import { assetUrl } from './urls';

export async function loadAttic(renderer: WebGLRenderer, realtime: boolean, progress?: (loaded: number, total: number) => void) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  if (!realtime) {
    const gltf = await loader.loadAsync(assetUrl('models/bunker-baked.glb'), (event) =>
      progress?.(event.loaded, event.total),
    );
    return { gltf, dispose: () => {} };
  }
  const basis = new KTX2Loader()
    .setTranscoderPath(assetUrl('basis/'))
    .setWorkerLimit(2)
    .detectSupport(renderer);
  loader.setKTX2Loader(basis);
  try {
    const gltf = await loader.loadAsync(assetUrl('models/bunker.glb'), (event) =>
      progress?.(event.loaded, event.total),
    );
    return { gltf, dispose: () => basis.dispose() };
  } catch (error) {
    basis.dispose();
    throw error;
  }
}
