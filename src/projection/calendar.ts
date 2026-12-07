import {
  Box3, CanvasTexture, Color, Group, Matrix4, Mesh, ShaderMaterial, Vector2, Vector3,
  type Object3D, type PerspectiveCamera,
} from 'three';
import { calendarAppearance } from './dynamicAppearance';
import { formatCalendarDate, localDateKey } from './localTime';
import { sampleProjectedLighting, type ProjectionImageUniforms } from './projectedImages';

const fields = {
  day: { mesh: 'CAL_day_text', width: 256, height: 164, cap: 0.72, weight: 900 },
  month: { mesh: 'CAL_month_text', width: 384, height: 82, cap: 0.65, weight: 700 },
  weekday: { mesh: 'CAL_weekday_text', width: 384, height: 66, cap: 0.69, weight: 700 },
} as const;
type Field = keyof typeof fields;

function printMask({ width, height, cap, weight }: (typeof fields)[Field]) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const texture = new CanvasTexture(canvas);
  // In the glTF export, TEXCOORD_1 goes right and down on the visible text panels.
  texture.flipY = false;
  let previous = '';
  return {
    texture,
    update(text: string) {
      if (text === previous) return;
      previous = text;
      const font = (size: number) => `${weight} ${size}px "Arial Black", "Liberation Sans", Arial, sans-serif`;
      const reference = 100;
      ctx.font = font(reference);
      ctx.textAlign = 'center';
      const ref = ctx.measureText(text);
      const size = height * cap * reference / Math.max(1, ref.actualBoundingBoxAscent + ref.actualBoundingBoxDescent);
      ctx.font = font(size);
      const fit = ctx.measureText(text);
      const squeeze = Math.min(0.86, width * 0.82 / fit.width);
      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.translate(width / 2, height / 2 + (fit.actualBoundingBoxAscent - fit.actualBoundingBoxDescent) / 2);
      ctx.scale(squeeze, 1);
      ctx.fillStyle = '#fff';
      ctx.fillText(text, 0, 0);
      ctx.restore();
      texture.needsUpdate = true;
    },
  };
}

export function makeProjectionCalendar(root: Object3D, master: PerspectiveCamera, images: ProjectionImageUniforms) {
  const group = new Group();
  group.name = 'projection-calendar';
  const masterViewProjection = new Matrix4().multiplyMatrices(master.projectionMatrix, master.matrixWorldInverse);
  root.updateMatrixWorld(true);
  const prints = (Object.entries(fields) as [Field, (typeof fields)[Field]][]).map(([key, spec]) => {
    const mesh = root.getObjectByName(spec.mesh);
    if (!(mesh instanceof Mesh) || !mesh.geometry.hasAttribute('uv1')) throw new Error(`Missing TextUV on ${spec.mesh}`);
    const mask = printMask(spec);
    const projectedCenter = new Box3().setFromObject(mesh, true).getCenter(new Vector3()).project(master);
    const material = new ShaderMaterial({
      depthTest: true, depthWrite: false, toneMapped: false, side: mesh.material.side,
      uniforms: {
        ...images,
        masterViewProjection: { value: masterViewProjection },
        inkMask: { value: mask.texture },
        plateUv: { value: new Vector2(projectedCenter.x * 0.5 + 0.5, projectedCenter.y * 0.5 + 0.5) },
        inkDay: { value: new Color(...calendarAppearance.day) },
        inkNight: { value: new Color(...calendarAppearance.night) },
        shadowInk: { value: new Color(calendarAppearance.shadowInk) },
        shadowThreshold: { value: new Vector2(...calendarAppearance.shadowThreshold) },
      },
      vertexShader: /* glsl */ `
        ${sampleProjectedLighting}
        uniform mat4 masterViewProjection;
        uniform vec2 plateUv;
        uniform vec2 shadowThreshold;
        #ifndef USE_UV1
          attribute vec2 uv1;
        #endif
        varying vec2 textUv;
        varying vec4 masterClip;
        varying float shadowWeight;
        void main() {
          textUv = uv1;
          masterClip = masterViewProjection * modelMatrix * vec4(position, 1.);
          float luma = dot(sampleProjectedLighting(plateUv), vec3(.2126, .7152, .0722));
          shadowWeight = 1. - smoothstep(shadowThreshold.x, shadowThreshold.y, luma);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: /* glsl */ `
        ${sampleProjectedLighting}
        uniform sampler2D inkMask;
        uniform vec3 inkDay;
        uniform vec3 inkNight;
        uniform vec3 shadowInk;
        varying vec2 textUv;
        varying vec4 masterClip;
        varying float shadowWeight;
        void main() {
          float ink = texture2D(inkMask, textUv).a;
          if (ink < .002 || masterClip.w <= 0.) discard;
          vec2 uv = masterClip.xy / masterClip.w * .5 + .5;
          if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) discard;
          vec3 plate = sampleProjectedLighting(uv);
          vec3 darkPrint = plate * mix(inkNight, inkDay, dayAmount);
          // Use modest, warm contrast on nearly black stock without brightening the surface itself.
          vec3 litPrint = shadowInk * .87 + plate * .13;
          gl_FragColor = vec4(mix(plate, mix(darkPrint, litPrint, shadowWeight), ink), 1.);
          #include <colorspace_fragment>
        }`,
    });
    const overlay = new Mesh(mesh.geometry, material);
    overlay.name = `${mesh.name}-ink`;
    overlay.matrixAutoUpdate = false;
    overlay.matrix.copy(mesh.matrixWorld);
    group.add(overlay);
    return { key, material, mask };
  });
  let previous = '';
  return {
    group,
    update(date: Date) {
      const dateKey = localDateKey(date);
      if (previous === dateKey) return;
      previous = dateKey;
      const text = formatCalendarDate(date);
      for (const { key, mask } of prints) mask.update(text[key]);
    },
    dispose() {
      for (const { material, mask } of prints) { material.dispose(); mask.texture.dispose(); }
      group.clear();
    },
  };
}
