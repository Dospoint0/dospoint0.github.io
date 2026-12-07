export type LightingState = 'night' | 'day';
export type Encoding = 'rgb9e5' | 'rgba16f';

export interface MipSlice {
  size: number;
  offset: number;
  bytes: number;
  file?: string;
}

export interface Payload {
  size: number;
  file: string;
  bytes: number;
  levels?: MipSlice[];
  layout?: 'byte-delta';
}

export interface BakeObject {
  uv: number;
  shared: boolean;
  states: Partial<Record<LightingState, { tiers: Payload[]; reference: Payload }>>;
}

export interface StreamManifest {
  version: number;
  objects: Record<string, BakeObject>;
}

export interface SurfaceDemand { coverage: number; density: number }

export interface CameraProfiles {
  referenceHeight: number;
  profiles: Record<string, Record<string, SurfaceDemand>>;
  bounds: Record<string, { center: [number, number, number]; radius: number }>;
}

export interface DecodeRequest {
  url: string;
  payload: Payload;
  encoding: Encoding;
}

export interface DecodedMip {
  size: number;
  data: Uint32Array | Uint16Array;
}

export interface DecodedTexture {
  mips: DecodedMip[];
  downloadBytes: number;
  decodeMs: number;
}

export type DecodeResult = DecodedTexture | { error: string };

export function allocationBytes(size: number, encoding: Encoding) {
  let total = 0;
  for (; size >= 1; size >>= 1) total += size * size;
  return total * (encoding === 'rgb9e5' ? 4 : 8);
}
