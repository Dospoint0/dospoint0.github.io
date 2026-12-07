import type { Texture } from 'three';
import type { ProjectionLighting } from './lighting';

export function projectionImageUniforms(day: Texture, night: Texture, lighting: ProjectionLighting) {
  return { dayImage: { value: day }, nightImage: { value: night }, dayAmount: lighting.dayAmount };
}

export type ProjectionImageUniforms = ReturnType<typeof projectionImageUniforms>;

export const sampleProjectedLighting = /* glsl */ `
  uniform sampler2D dayImage;
  uniform sampler2D nightImage;
  uniform float dayAmount;
  vec3 sampleProjectedLighting(vec2 uv) {
    // SRGBColorSpace textures decode to linear at sampling. AgX is already baked in.
    return mix(texture2D(nightImage, uv).rgb, texture2D(dayImage, uv).rgb, dayAmount);
  }
`;
