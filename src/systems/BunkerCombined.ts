import {
  DataTexture, LinearFilter, LinearMipmapLinearFilter, LinearSRGBColorSpace,
  Mesh, MeshBasicMaterial, RGBFormat, UnsignedInt5999Type, Vector4,
  type Object3D, type WebGLRenderer,
} from 'three';
import { gunzipSync } from 'three/addons/libs/fflate.module.js';
import { assetUrl } from '../core/urls';

interface AtlasPage { size: number; night: string; day: string | null }
interface Region { page: number; uv: number; rect: [number, number, number, number] }
interface BakeIndex {
  format: string;
  pages: AtlasPage[];
  objects: Record<string, Region>;
  maxAtlasLod: number;
}

export class BunkerCombined {
  private readonly atlases = new Set<DataTexture>();
  private readonly day = { value: 0 };

  setDay(value: number) {
    this.day.value = value;
  }

  async prepare(root: Object3D, renderer: WebGLRenderer, signal: AbortSignal, progress: (loaded: number, total: number) => void) {
    const response = await fetch(assetUrl('baked/manifest.json'), { signal });
    if (!response.ok) throw new Error('Combined bake index is unavailable');
    const index = await response.json() as BakeIndex;
    if (index.format !== 'rgb9e5-gzip') throw new Error('Unexpected combined bake format');
    const mobile = matchMedia('(pointer: coarse) and (max-width: 900px)').matches;
    const mipSkip = mobile ? 1 : 0;
    const total = index.pages.reduce((sum, page) => sum + (page.day ? 2 : 1), 0);
    let loaded = 0;
    const load = async (file: string, width: number) => {
      const path = mobile ? file.replace('.bin.gz', '.mobile.bin.gz') : file;
      const result = await fetch(assetUrl('baked/' + path), { signal });
      if (!result.ok) throw new Error(`Could not load baked/${path} (HTTP ${result.status})`);
      const size = width >> mipSkip;
      let pixels = 0;
      for (let dimension = size; dimension >= 1; dimension >>= 1) pixels += dimension * dimension;
      const expectedBytes = pixels * Uint32Array.BYTES_PER_ELEMENT;
      let data: Uint32Array;
      try {
        const bytes = new Uint8Array(await result.arrayBuffer());
        signal.throwIfAborted();
        // Vite marks .gz files as Content-Encoding: gzip. Fetch inflates those
        // responses, while servers that serve literal .gz files leave the header intact.
        if (bytes.byteLength === expectedBytes) {
          data = new Uint32Array(bytes.buffer, bytes.byteOffset, pixels);
        } else {
          if (bytes[0] !== 0x1f || bytes[1] !== 0x8b || bytes.byteLength < 18) {
            throw new Error('Expected a gzip file or an already inflated atlas');
          }
          const trailer = new DataView(bytes.buffer, bytes.byteOffset + bytes.byteLength - 4, 4);
          if (trailer.getUint32(0, true) !== expectedBytes) throw new Error('Unexpected atlas byte length');
          const inflated = gunzipSync(bytes);
          if (inflated.byteLength !== expectedBytes || inflated.byteOffset % 4 !== 0) {
            throw new Error('Invalid inflated atlas byte length or alignment');
          }
          data = new Uint32Array(inflated.buffer, inflated.byteOffset, pixels);
        }
      } catch (error) {
        signal.throwIfAborted();
        throw new Error(`Could not decode baked/${path}`, { cause: error });
      }
      const texture = new DataTexture(data.subarray(0, size * size), size, size, RGBFormat, UnsignedInt5999Type);
      const mips = [];
      let offset = 0;
      for (let dimension = size; dimension >= 1; dimension >>= 1) {
        const pixels = dimension * dimension;
        mips.push({ data: data.subarray(offset, offset + pixels), width: dimension, height: dimension });
        offset += pixels;
      }
      texture.mipmaps = mips;
      texture.colorSpace = LinearSRGBColorSpace;
      texture.magFilter = LinearFilter;
      texture.minFilter = LinearMipmapLinearFilter;
      texture.needsUpdate = true;
      this.atlases.add(texture);
      renderer.initTexture(texture);
      progress(++loaded, total);
      return texture;
    };

    const pages: { night: DataTexture; day: DataTexture }[] = [];
    for (const page of index.pages) {
      const night = await load(page.night, page.size);
      const day = page.day ? await load(page.day, page.size) : night;
      pages.push({ night, day });
    }

    const applied = new Set<string>();
    const patched = new Set<Mesh>();
    root.traverse(node => {
      const name = node.userData.bakedObject as string | undefined;
      if (!name || !index.objects[name]) return;
      const region = index.objects[name];
      node.traverse(child => {
        if (!(child instanceof Mesh) || patched.has(child)) return;
        if (!(child.material instanceof MeshBasicMaterial)) throw new Error('Expected an unlit GLB material for ' + name);
        const uvName = region.uv === 0 ? 'uv' : region.uv <= 3 ? 'uv' + region.uv : 'texcoord_' + region.uv;
        const uv = child.geometry.getAttribute(uvName);
        if (!uv) throw new Error('Missing LightmapUV attribute for ' + name);
        child.geometry.setAttribute('bakedUV', uv);
        const old = child.material;
        const material = old.clone();
        const page = pages[region.page];
        const rect = new Vector4(...region.rect);
        material.name = old.name;
        material.toneMapped = true;
        material.customProgramCacheKey = () => 'bunker-combined-' + (page.day === page.night ? 'shared' : 'blend');
        material.onBeforeCompile = shader => {
          shader.uniforms.uBakedNight = { value: page.night };
          shader.uniforms.uBakedDay = { value: page.day };
          shader.uniforms.uBakedTransition = this.day;
          shader.uniforms.uBakedRegion = { value: rect };
          shader.uniforms.uBakedSize = { value: page.night.image.width };
          shader.uniforms.uBakedMaxLod = { value: index.maxAtlasLod - mipSkip };
          shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nattribute vec2 bakedUV; varying vec2 vBakedUV;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBakedUV = vec2(bakedUV.x, 1.0 - bakedUV.y);');
          shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
            varying vec2 vBakedUV;
            uniform sampler2D uBakedNight;
            uniform sampler2D uBakedDay;
            uniform float uBakedTransition;
            uniform vec4 uBakedRegion;
            uniform float uBakedSize;
            uniform float uBakedMaxLod;
            vec3 sampleBunkerBake(vec2 localUV, float lod) {
              vec2 uv = uBakedRegion.xy + clamp(localUV, 0.0, 1.0) * uBakedRegion.zw;
              vec3 night = textureLod(uBakedNight, uv, lod).rgb;
              return ${page.day === page.night ? 'night' :
                'mix(night, textureLod(uBakedDay, uv, lod).rgb, uBakedTransition)'};
            }
            `).replace('#include <map_fragment>', `#include <map_fragment>
              vec2 atlasUV = uBakedRegion.xy + clamp(vBakedUV, 0.0, 1.0) * uBakedRegion.zw;
              vec2 dx = dFdx(atlasUV) * uBakedSize;
              vec2 dy = dFdy(atlasUV) * uBakedSize;
              // The packed islands have eight texels of padding. Coarser levels could mix islands.
              float lod = clamp(0.5 * log2(max(max(dot(dx,dx),dot(dy,dy)), 1.0)), 0.0, uBakedMaxLod);
              diffuseColor.rgb = sampleBunkerBake(vBakedUV, lod);
            `);
        };
        child.material = material;
        patched.add(child);
        applied.add(name);
      });
    });
    if (applied.size !== Object.keys(index.objects).length) throw new Error('The combined bake and GLB do not match');
  }

  dispose() {
    for (const texture of this.atlases) texture.dispose();
    this.atlases.clear();
  }
}
