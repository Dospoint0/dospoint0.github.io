export const warpShader = {
  name: 'AtticWarpShader',
  uniforms: {
    tDiffuse: { value: null as unknown as import('three').Texture },
    uTime: { value: 0 },
    uProgress: { value: 0 },
    uMode: { value: 0 },
    uAmplitude: { value: 0.045 },
    uFrequency: { value: 18 },
    uSpeed: { value: 1.4 },
    uChromatic: { value: 0.006 },
    uSpiral: { value: 1.15 },
    uFade: { value: 0 },
    uFadeColor: { value: [0.02, 0.02, 0.02] as [number, number, number] },
    uNoise: { value: 0.22 },
    uAspect: { value: 1.0 },
    uCenter: { value: [0.5, 0.5] as [number, number] },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uProgress;
    uniform float uMode;
    uniform float uAmplitude;
    uniform float uFrequency;
    uniform float uSpeed;
    uniform float uChromatic;
    uniform float uSpiral;
    uniform float uFade;
    uniform float uNoise;
    uniform float uAspect;
    uniform vec2 uCenter;
    uniform vec3 uFadeColor;
    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
                 mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }

    vec2 rotateAround(vec2 uv, vec2 center, float angle) {
      vec2 p = uv - center;
      float s = sin(angle);
      float c = cos(angle);
      return center + vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    }

    void main() {
      vec2 uv = vUv;
      vec2 centered = (uv - uCenter) * vec2(uAspect, 1.0);
      float radius = length(centered);
      float ring = sin(radius * uFrequency - uTime * uSpeed * 6.2831);
      float swell = smoothstep(0.0, 0.55, uProgress);
      vec2 dir = radius > 0.0001 ? normalize(centered) : vec2(0.0);

      // 0 = ripple, 1 = liquid, 2 = spiral/time-warp.
      if (uMode > 1.5) {
        float angle = uProgress * uSpiral * 6.2831 + (1.0 - radius) * 0.7 * sin(uTime * 1.7);
        uv = rotateAround(uv, uCenter, angle);
        uv += dir * ring * uAmplitude * uProgress * 1.7;
      } else if (uMode > 0.5) {
        float n = noise(uv * 7.0 + vec2(uTime * 0.18, -uTime * 0.11));
        float n2 = noise(uv * 18.0 - vec2(uTime * 0.07, uTime * 0.14));
        uv += (vec2(n, n2) - 0.5) * uNoise * uProgress;
        uv += dir * ring * uAmplitude * swell;
      } else {
        uv += dir * ring * uAmplitude * swell;
      }

      // Subtle chromatic split grows with the transition.
      float split = uChromatic * uProgress;
      vec3 color;
      color.r = texture2D(tDiffuse, uv + vec2(split, 0.0)).r;
      color.g = texture2D(tDiffuse, uv).g;
      color.b = texture2D(tDiffuse, uv - vec2(split, 0.0)).b;

      // Darken / smear the edges as the ripple opens up.
      float edge = smoothstep(0.15, 0.95, radius);
      color *= mix(1.0, 0.78, edge * uProgress);

      // Final fade to the configured colour (with a little film grain).
      float grain = (hash(gl_FragCoord.xy + uTime) - 0.5) * 0.018;
      color = mix(color + grain, uFadeColor, smoothstep(0.0, 1.0, uFade));
      gl_FragColor = vec4(color, 1.0);
    }
  `,
};
