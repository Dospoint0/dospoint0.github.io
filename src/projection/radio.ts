import site from '../config/site.json';
import {
  DataTexture, Group, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, ShaderMaterial, Vector2,
  type Object3D, type PerspectiveCamera,
} from 'three';
import { sampleProjectedLighting, type ProjectionImageUniforms } from './projectedImages';

// Top-origin pixel coordinates in the approved 1920×1080 master plates. The inner LCD is
// smaller than glass_low_dark_0: the rest of the glass, the bezel, and the spill stay baked.
const masterSize = new Vector2(1920, 1080);
const lcdOrigin = new Vector2(1327, 861);
const lcdSize = new Vector2(43, 14);

// Seven-row glyphs, drawn at the native LCD resolution and filtered with the view.
const glyphs = {
  ' ': [0, 0, 0, 0, 0, 0, 0],
  S: [7, 8, 8, 6, 1, 1, 14],
  O: [6, 9, 9, 9, 9, 9, 6],
  U: [9, 9, 9, 9, 9, 9, 6],
  N: [9, 13, 13, 11, 11, 9, 9],
  D: [14, 9, 9, 9, 9, 9, 14],
  M: [17, 27, 21, 17, 17, 17, 17],
  T: [15, 6, 6, 6, 6, 6, 6],
  E: [15, 8, 8, 14, 8, 8, 15],
} as const;
type Glyph = keyof typeof glyphs;
const glyphWidth = (char: Glyph) => char === 'M' ? 5 : 4;

function radioMask() {
  const { x: width, y: height } = lcdSize;
  const data = new Uint8Array(width * height * 4);
  // Pack both masks into one small texture: R for sound on, G for muted.
  for (const [channel, label] of [site.room.radioOn, site.room.radioOff].entries()) {
    const chars = [...label] as Glyph[];
    const labelWidth = chars.reduce((sum, char) => sum + glyphWidth(char) + 1, -1);
    let startX = Math.floor((width - labelWidth) / 2);
    const startY = Math.ceil((height - 7) / 2);
    for (const char of chars) {
      const columns = glyphWidth(char);
      glyphs[char].forEach((row, y) => {
        for (let x = 0; x < columns; x++) {
          if (row & (1 << (columns - x - 1))) data[((startY + y) * width + startX + x) * 4 + channel] = 255;
        }
      });
      startX += columns + 1;
    }
  }
  const texture = new DataTexture(data, width, height);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function makeProjectionRadio(root: Object3D, master: PerspectiveCamera, images: ProjectionImageUniforms) {
  const glass = root.getObjectByName('NAV_radio')?.getObjectByName('glass_low_dark_0');
  if (!(glass instanceof Mesh)) throw new Error('Missing dedicated radio glass: NAV_radio/glass_low_dark_0');
  root.updateMatrixWorld(true);
  const group = new Group();
  group.name = 'projection-radio';
  const mask = radioMask();
  const soundOn = { value: 1 };
  const material = new ShaderMaterial({
    side: glass.material.side,
    depthTest: true,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      ...images,
      masterViewProjection: { value: new Matrix4().multiplyMatrices(master.projectionMatrix, master.matrixWorldInverse) },
      masterSize: { value: masterSize },
      lcdOrigin: { value: lcdOrigin },
      lcdSize: { value: lcdSize },
      mask: { value: mask },
      soundOn,
    },
    vertexShader: /* glsl */ `
      uniform mat4 masterViewProjection;
      varying vec4 masterClip;
      void main() {
        masterClip = masterViewProjection * modelMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: /* glsl */ `
      ${sampleProjectedLighting}
      uniform vec2 masterSize;
      uniform vec2 lcdOrigin;
      uniform vec2 lcdSize;
      uniform sampler2D mask;
      uniform float soundOn;
      varying vec4 masterClip;
      void main() {
        if (masterClip.w <= 0.) discard;
        vec2 uv = masterClip.xy / masterClip.w * .5 + .5;
        vec2 pixel = vec2(uv.x, 1. - uv.y) * masterSize - lcdOrigin;
        float coverage = smoothstep(.75, 2.5, pixel.x) * (1. - smoothstep(40.9, 42.7, pixel.x))
                       * smoothstep(1., 2.5, pixel.y) * (1. - smoothstep(11.5, 12.7, pixel.y));
        if (coverage <= 0.) discard;

        // Both renders baked in the same tiny dark characters and meter. The rows just
        // above and below them give a clean backlight reference at each column. Lift only
        // the dark dips; keep brighter grain and the baked shading variation in each plate.
        vec3 baked = sampleProjectedLighting(uv);
        vec3 topRow = sampleProjectedLighting(vec2(uv.x, 1. - (lcdOrigin.y + 1.5) / masterSize.y));
        vec3 bottomRow = sampleProjectedLighting(vec2(uv.x, 1. - (lcdOrigin.y + 12.5) / masterSize.y));
        vec3 backlight = mix(topRow, bottomRow, clamp((pixel.y - 1.5) / 11., 0., 1.));
        vec3 cleaned = mix(baked, max(baked, backlight - .006), coverage);

        // This is a mute readout, not a radio power switch: keep the powered green backlight
        // in both modes so the surrounding spill matches the original bake.
        vec2 glyph = texture2D(mask, pixel / lcdSize).rg;
        float ink = mix(glyph.g, glyph.r, soundOn);
        gl_FragColor = vec4(cleaned * (1. - .66 * ink), 1.);
        #include <colorspace_fragment>
      }`,
  });
  const overlay = new Mesh(glass.geometry, material);
  overlay.name = 'radio-lcd';
  overlay.matrixAutoUpdate = false;
  overlay.matrix.copy(glass.matrixWorld);
  group.add(overlay);

  return {
    group,
    update(enabled: boolean) {
      soundOn.value = enabled ? 1 : 0;
    },
    dispose() {
      group.removeFromParent();
      group.clear();
      // GLB geometry and projected images are shared with the other layers.
      mask.dispose();
      material.dispose();
    },
  };
}
