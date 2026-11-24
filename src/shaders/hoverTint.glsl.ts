/**
 * Dirty, uneven yellow-green glow. Injected into MeshBasicMaterial via
 * onBeforeCompile so it responds to the baked texture underneath.
 */
export const hoverVertexPars = /* glsl */ `
  varying vec3 vHoverWorld;
`;

export const hoverVertexWorld = /* glsl */ `
  vHoverWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
`;

export const hoverFragmentPars = /* glsl */ `
  uniform vec3 uHoverColor;
  uniform float uHoverStrength;
  uniform float uHoverNoiseScale;
  uniform float uHoverGrimeScale;
  uniform float uHoverGrimeMix;
  uniform float uHoverEmissive;
  varying vec3 vHoverWorld;

  float hoverHash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  float hoverNoise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hoverHash(i + vec3(0,0,0)), hoverHash(i + vec3(1,0,0)), f.x),
          mix(hoverHash(i + vec3(0,1,0)), hoverHash(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(hoverHash(i + vec3(0,0,1)), hoverHash(i + vec3(1,0,1)), f.x),
          mix(hoverHash(i + vec3(0,1,1)), hoverHash(i + vec3(1,1,1)), f.x), f.y),
      f.z
    );
  }
`;

export const hoverFragmentTint = /* glsl */ `
  if (uHoverStrength > 0.0005) {
    float n = hoverNoise(vHoverWorld * uHoverNoiseScale);
    n = n * 0.62 + hoverNoise(vHoverWorld * uHoverNoiseScale * 2.63 + 11.0) * 0.38;
    float grime = hoverNoise(vHoverWorld * uHoverGrimeScale + 21.0);
    float mask = smoothstep(0.34, 0.86, n);
    mask *= mix(1.0, grime, uHoverGrimeMix);
    mask = clamp(mask * 1.35, 0.0, 1.0);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uHoverColor, mask * uHoverStrength * 0.7);
    gl_FragColor.rgb += uHoverColor * mask * uHoverStrength * uHoverEmissive;
  }
`;
