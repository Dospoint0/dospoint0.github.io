export const gradeShader = {
  name: 'AtticGradeShader',
  uniforms: {
    tDiffuse: { value: null as unknown as import('three').Texture },
    uBrightness: { value: 1.0 },
    uContrast: { value: 1.0 },
    uSaturation: { value: 1.0 },
    uLift: { value: 0.0 },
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
    uniform float uBrightness;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uLift;
    varying vec2 vUv;

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 color = texel.rgb;
      // Working in linear-light space: pivot contrast around 18% grey.
      color = (color - 0.18) * uContrast + 0.18;
      color *= uBrightness;
      color += uLift;
      float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
      color = mix(vec3(luma), color, uSaturation);
      gl_FragColor = vec4(max(color, vec3(0.0)), texel.a);
    }
  `,
};
