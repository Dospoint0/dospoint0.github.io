import { DataUtils, LinearSRGBColorSpace } from 'three';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { gunzipSync } from 'three/addons/libs/fflate.module.js';
import type { DecodeRequest, DecodeResult, DecodedMip } from './streamFormat';

const half = Float32Array.from({ length: 65536 }, (_, i) => DataUtils.fromHalfFloat(i));

function referenceMips(buffer: ArrayBuffer, size: number): DecodedMip[] {
  const exr = new EXRLoader().parse(buffer);
  if (exr.width !== size || exr.height !== size || exr.colorSpace !== LinearSRGBColorSpace ||
      !(exr.data instanceof Uint16Array)) throw Error('Unexpected OpenEXR format');
  let data = exr.data;
  const result: DecodedMip[] = [{ size, data }];
  while (size > 1) {
    const nextSize = size >> 1;
    const next = new Uint16Array(nextSize * nextSize * 4);
    for (let y = 0; y < nextSize; y++) {
      for (let x = 0; x < nextSize; x++) {
        const top = (y * 2 * size + x * 2) * 4;
        const dst = (y * nextSize + x) * 4;
        for (let channel = 0; channel < 4; channel++) {
          const i = top + channel;
          next[dst + channel] = DataUtils.toHalfFloat(
            (half[data[i]] + half[data[i + 4]] + half[data[i + size * 4]] + half[data[i + size * 4 + 4]]) * .25,
          );
        }
      }
    }
    size = nextSize;
    data = next;
    result.push({ size, data });
  }
  return result;
}

function packedMips(buffer: ArrayBuffer, request: DecodeRequest): DecodedMip[] {
  const levels = request.payload.levels;
  if (!levels?.length) throw Error('Missing mip index');
  const last = levels[levels.length - 1];
  const length = last.offset + last.bytes;
  const bytes = new Uint8Array(buffer);
  // Vite can supply an already inflated response via Content-Encoding.
  const decoded = bytes.byteLength === length ? bytes : gunzipSync(bytes);
  if (decoded.byteLength !== length || decoded.byteOffset % 4) throw Error('Invalid RGB9_E5 payload');
  let pixels = decoded;
  if (request.payload.layout === 'byte-delta') {
    const texels = length / 4;
    pixels = new Uint8Array(length);
    for (let channel = 0; channel < 4; channel++) {
      let previous = 0;
      for (let i = 0; i < texels; i++) {
        previous = (previous + decoded[channel * texels + i]) & 255;
        pixels[i * 4 + channel] = previous;
      }
    }
  }
  return levels.map(level => ({
    size: level.size,
    data: new Uint32Array(pixels.buffer, pixels.byteOffset + level.offset, level.bytes / 4),
  }));
}

self.onmessage = async (event: MessageEvent<DecodeRequest>) => {
  const request = event.data;
  try {
    const response = await fetch(request.url);
    if (!response.ok) throw Error('HTTP ' + response.status);
    const buffer = await response.arrayBuffer();
    const start = performance.now();
    const mips = request.encoding === 'rgba16f'
      ? referenceMips(buffer, request.payload.size) : packedMips(buffer, request);
    const result: DecodeResult = {
      mips,
      decodeMs: performance.now() - start,
      downloadBytes: Number(response.headers.get('Content-Length')) || request.payload.bytes,
    };
    self.postMessage(result, { transfer: [...new Set(mips.map(level => level.data.buffer as ArrayBuffer))] });
  } catch (error) {
    self.postMessage({ error: request.url + ' – ' + String(error) } satisfies DecodeResult);
  }
};
