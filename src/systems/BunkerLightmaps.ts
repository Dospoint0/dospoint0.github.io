import {
  DataTexture, LinearFilter, LinearMipmapLinearFilter, LinearSRGBColorSpace, Mesh, MeshStandardMaterial,
  type Object3D, type WebGLRenderer,
} from 'three';
import manifest from '../../public/lightmaps/lightmap_manifest.json';
import { assetUrl } from '../core/urls';

type StateMaps = { day: DataTexture; night: DataTexture };
type Receiver = { mesh: Mesh; original: MeshStandardMaterial; uv: number };

export class BunkerLightmaps {
  private readonly receivers: Receiver[];
  private readonly textures = new Set<DataTexture>();
  private readonly patches: { receiver: Receiver; material: MeshStandardMaterial }[] = [];
  private readonly enabled = { value: 0 };
  private readonly day = { value: 0 };

  constructor(root: Object3D, private readonly renderer: WebGLRenderer) {
    this.receivers = Object.entries(manifest.objects).map(([name, config]) => {
      const mesh = root.getObjectByName(name);
      if (!(mesh instanceof Mesh) || !(mesh.material instanceof MeshStandardMaterial) ||
          config.uv_index !== 2 || !mesh.geometry.hasAttribute('uv2')) {
        throw new Error('Missing lightmap receiver or TEXCOORD_2 for ' + name);
      }
      return { mesh, original: mesh.material, uv: config.uv_index };
    });
  }

  setDay(blend: number) {
    this.day.value = blend;
  }

  setEnabled(enabled: boolean) {
    this.enabled.value = Number(enabled);
  }

  get ready() {
    return this.patches.length === this.receivers.length;
  }

  async prepare(signal: AbortSignal) {
    if (this.ready) return;
    const { EXRLoader } = await import('three/addons/loaders/EXRLoader.js');
    const loader = new EXRLoader();
    const files = Object.values(manifest.objects);
    const load = async (name: string) => {
      const response = await fetch(assetUrl('lightmaps/' + name), { signal });
      if (!response.ok) throw new Error('Lightmap could not be loaded: ' + name);
      const bytes = await response.arrayBuffer();
      signal.throwIfAborted();
      const exr = loader.parse(bytes);
      if (exr.width !== manifest.resolution || exr.height !== manifest.resolution ||
          exr.colorSpace !== LinearSRGBColorSpace) throw new Error('Unexpected lightmap format: ' + name);
      const texture = new DataTexture(exr.data, exr.width, exr.height, exr.format, exr.type);
      texture.colorSpace = LinearSRGBColorSpace;
      texture.magFilter = LinearFilter;
      texture.generateMipmaps = this.renderer.extensions.has('EXT_color_buffer_float');
      texture.minFilter = texture.generateMipmaps ? LinearMipmapLinearFilter : LinearFilter;
      texture.needsUpdate = true;
      this.textures.add(texture);
      this.renderer.initTexture(texture);
      return texture;
    };
    try {
      const maps: StateMaps[] = [];
      for (const { textures } of files) {
        maps.push({ day: await load(textures.day), night: await load(textures.night) });
      }
      signal.throwIfAborted();
      this.receivers.forEach((receiver, index) => this.patch(receiver, maps[index]));
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  private patch(receiver: Receiver, maps: StateMaps) {
    const { mesh, original, uv } = receiver;
    const material = original.clone();
    const previousKey = original.customProgramCacheKey();
    material.customProgramCacheKey = () => previousKey + '/bunker-lightmaps/uv' + uv;
    material.onBeforeCompile = (shader, renderer) => {
      original.onBeforeCompile(shader, renderer);
      shader.uniforms.uBunkerLightmapDay = { value: maps.day };
      shader.uniforms.uBunkerLightmapNight = { value: maps.night };
      shader.uniforms.uBunkerLightmapBlend = this.day;
      shader.uniforms.uBunkerLightmapEnabled = this.enabled;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          #ifndef USE_UV2
            attribute vec2 uv2;
          #endif
          varying vec2 vBunkerLightmapUV;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          // EXRLoader returns bottom-up rows, while glTF UVs are top-down.
          vBunkerLightmapUV = vec2(uv2.x, 1.0 - uv2.y);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec2 vBunkerLightmapUV;
          uniform sampler2D uBunkerLightmapDay;
          uniform sampler2D uBunkerLightmapNight;
          uniform float uBunkerLightmapBlend;
          uniform float uBunkerLightmapEnabled;`)
        .replace('vec3 totalSpecular =', `
          if (uBunkerLightmapEnabled > 0.5) {
            vec3 bakedDiffuse = mix(
              texture2D(uBunkerLightmapNight, vBunkerLightmapUV).rgb,
              texture2D(uBunkerLightmapDay, vBunkerLightmapUV).rgb,
              uBunkerLightmapBlend
            );
            // The color-free Cycles diffuse bake includes direct and indirect diffuse response.
            totalDiffuse = material.diffuseColor * bakedDiffuse;
          }
          vec3 totalSpecular =`);
    };
    mesh.material = material;
    this.patches.push({ receiver, material });
  }

  dispose() {
    for (const { receiver, material } of this.patches) {
      receiver.mesh.material = receiver.original;
      material.dispose();
    }
    this.patches.length = 0;
    for (const texture of this.textures) texture.dispose();
    this.textures.clear();
  }
}
