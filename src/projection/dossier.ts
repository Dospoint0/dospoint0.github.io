import site from '../config/site.json';
import {
  Box3, CanvasTexture, Group, Matrix4, Mesh, ShaderMaterial, Vector3, Vector4,
  type Object3D, type PerspectiveCamera,
} from 'three';
import { sampleProjectedLighting, type ProjectionImageUniforms } from './projectedImages';

const typewriter = '"Courier New", "Liberation Mono", monospace';
const width = 1024;
const height = 1400;

function drawStamp(ctx: CanvasRenderingContext2D) {
  ctx.save();
  ctx.translate(width / 2, height * .48);
  ctx.rotate(-13 * Math.PI / 180);
  // Taller lettering compensates for the tabletop’s steep foreshortening.
  ctx.scale(1, 1.7);

  // Green records the stamp’s ink coverage, with uneven pressure across the face.
  const pressure = ctx.createLinearGradient(-405, -68, 405, 68);
  pressure.addColorStop(0, '#00c900');
  pressure.addColorStop(.22, '#00f700');
  pressure.addColorStop(.52, '#00df00');
  pressure.addColorStop(.78, '#00fc00');
  pressure.addColorStop(1, '#00ce00');
  ctx.fillStyle = ctx.strokeStyle = pressure;
  ctx.lineWidth = 17;
  ctx.beginPath();
  ctx.roundRect(-440, -72, 880, 144, 12);
  ctx.stroke();

  ctx.font = '900 136px "Arial Black", "Liberation Sans", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 4;
  const word = site.dossier.classification.toUpperCase();
  const metrics = ctx.measureText(word);
  const baseline = (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
  ctx.save();
  ctx.scale(800 / metrics.width, 1);
  ctx.strokeText(word, 0, baseline);
  ctx.fillText(word, 0, baseline);
  ctx.restore();

  // Seeded press defects stay fixed when the body copy reloads. Draw larger nicks
  // as well as fine grain so the worn impression survives texture minification.
  let seed = 0x45c1f13d;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  for (const { count, opacity, length, depth } of [
    { count: 1200, opacity: .66, length: 8, depth: 4 },
    { count: 210, opacity: .82, length: 22, depth: 8 },
  ]) {
    ctx.fillStyle = `rgba(0, 0, 0, ${opacity})`;
    ctx.beginPath();
    for (let mark = 0; mark < count; mark++) {
      const x = random() * 830 - 415;
      const y = random() * 156 - 78;
      const run = 1 + random() * length;
      const chip = 1 + random() * depth;
      ctx.moveTo(x, y);
      ctx.lineTo(x + run, y - chip * .2);
      ctx.lineTo(x + run * .65, y + chip);
      ctx.lineTo(x - chip * .15, y + chip * .45);
      ctx.closePath();
    }
    ctx.fill();
  }
  ctx.restore();
}

// Match BunkerPrints: the physical sheet is page one, even when the transcript shows page two.
function drawDossier(ctx: CanvasRenderingContext2D, paragraphs: string[]) {
  // Keep the mask opaque: RGB channels can then be filtered independently without
  // canvas premultiplication coupling the stamp to the ordinary ink.
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  drawStamp(ctx);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = '#f00'; // Red records ordinary black ink coverage, without affecting green.
  ctx.textAlign = 'left';
  ctx.font = `bold 42px ${typewriter}`;
  ctx.fillText(site.dossier.title.toUpperCase(), 54, 145);
  ctx.fillRect(54, 165, 916, 3);

  let lines: string[] = [];
  let leading = 0;
  for (let size = 37; size >= 4; size--) {
    ctx.font = `${size}px ${typewriter}`;
    leading = Math.ceil(size * 1.2);
    lines = paragraphs.flatMap((paragraph) => {
      const output: string[] = [];
      let line = '';
      for (const word of paragraph.split(/\s+/)) {
        if (line && ctx.measureText(line + ' ' + word).width > 916) {
          output.push(line);
          line = '';
        }
        line += (line ? ' ' : '') + word;
      }
      if (line) output.push(line);
      return output;
    });
    if (leading * lines.length <= 1110) break;
  }
  lines.forEach((line, index) => ctx.fillText(line, 54, 200 + index * leading, 916));
  ctx.font = `30px ${typewriter}`;
  ctx.fillText(site.dossier.page, 54, 1350);
  ctx.restore();
}

export function makeProjectionDossier(root: Object3D, master: PerspectiveCamera, images: ProjectionImageUniforms) {
  const source = root.getObjectByName('about_me_paper');
  if (!(source instanceof Mesh) || Array.isArray(source.material)) throw new Error('Missing dossier paper receiver');
  root.updateMatrixWorld(true);

  // This receiver is planar in local XZ except for the turned-up lower-right corner.
  // +X is down the page and -Z is right. Keep the actual corner geometry in the overlay.
  const positions = source.geometry.getAttribute('position');
  const bounds = new Box3();
  const point = new Vector3();
  for (let i = 0; i < positions.count; i++) bounds.expandByPoint(point.fromBufferAttribute(positions, i));
  const { min, max } = bounds;
  const pageWidth = max.z - min.z;
  const pageHeight = max.x - min.x;
  const pageToLocal = new Matrix4().set(
    0, pageHeight, 0, min.x,
    0, 0, 1, min.y,
    -pageWidth, 0, 0, max.z,
    0, 0, 0, 1,
  );
  const masterViewProjection = new Matrix4().multiplyMatrices(master.projectionMatrix, master.matrixWorldInverse);
  const pageToMasterClip = masterViewProjection.clone().multiply(source.matrixWorld).multiply(pageToLocal);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const inkMask = new CanvasTexture(canvas);
  inkMask.flipY = false;
  inkMask.anisotropy = 4;

  const material = new ShaderMaterial({
    depthTest: true, depthWrite: false, toneMapped: false, side: source.material.side,
    uniforms: {
      ...images,
      masterViewProjection: { value: masterViewProjection },
      pageToMasterClip: { value: pageToMasterClip },
      pageBounds: { value: new Vector4(min.x, max.z, 1 / pageHeight, 1 / pageWidth) },
      inkMask: { value: inkMask },
    },
    vertexShader: /* glsl */ `
      uniform mat4 masterViewProjection;
      uniform vec4 pageBounds;
      varying vec2 pageUV;
      varying vec4 masterClip;
      void main() {
        pageUV = vec2((pageBounds.y - position.z) * pageBounds.w, (position.x - pageBounds.x) * pageBounds.z);
        masterClip = masterViewProjection * modelMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: /* glsl */ `
      ${sampleProjectedLighting}
      uniform mat4 pageToMasterClip;
      uniform sampler2D inkMask;
      varying vec2 pageUV;
      varying vec4 masterClip;
      vec2 projectedUV(vec4 clip) { return clip.xy / clip.w * .5 + .5; }
      vec3 pageAt(vec2 p) {
        return sampleProjectedLighting(projectedUV(pageToMasterClip * vec4(p, 0., 1.)));
      }
      vec3 margin(float x, float y) {
        return (pageAt(vec2(x, y - .012)) + pageAt(vec2(x, y)) + pageAt(vec2(x, y + .012))) / 3.;
      }
      void main() {
        vec2 uv = projectedUV(masterClip);
        if (masterClip.w <= 0. || any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) discard;
        vec2 p = pageUV;
        // Rectified bounds from both approved 2K masters: erase only the old print,
        // tapering before the clip/contact shadow, the sheet edges and the curl.
        float clean = smoothstep(.018, .062, p.x) * (1. - smoothstep(.90, .971, p.x))
          * smoothstep(.068, .105, p.y) * (1. - smoothstep(.965, .988, p.y));
        clean *= 1. - smoothstep(.89, .942, p.x) * smoothstep(.895, .962, p.y);
        vec2 ink = texture2D(inkMask, p).rg;
        if (clean < .002 && max(ink.x, ink.y) < .002) discard;
        vec3 paper = sampleProjectedLighting(uv);
        if (clean > .002) {
          vec3 left = margin(.045, p.y);
          vec3 right = margin(.938, min(p.y, .938)); // stay above the curl on this edge
          vec3 unprinted = mix(left, right, clamp((p.x - .045) / (.938 - .045), 0., 1.));
          paper = mix(paper, unprinted, clean);
        }
        // Pigment absorbs the current baked illumination instead of emitting a flat red.
        vec3 stamped = paper * mix(vec3(1.), vec3(.60, .014, .010), ink.y);
        gl_FragColor = vec4(mix(stamped, paper * vec3(.045, .035, .023), ink.x), 1.);
        #include <colorspace_fragment>
      }`,
  });
  const overlay = new Mesh(source.geometry, material);
  overlay.name = 'about_me_paper-ink';
  overlay.matrixAutoUpdate = false;
  overlay.matrix.copy(source.matrixWorld);
  const group = new Group();
  group.name = 'projection-dossier';
  group.add(overlay);

  function setLines(lines: string[]) {
    drawDossier(ctx, lines);
    inkMask.needsUpdate = true;
  }
  setLines([]);
  return {
    group,
    setLines,
    dispose() {
      material.dispose();
      inkMask.dispose();
      group.clear();
    },
  };
}
