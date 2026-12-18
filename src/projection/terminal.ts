import site from '../config/site.json';
import { Box2, CanvasTexture, Group, Matrix4, Mesh, ShaderMaterial, Vector2, Vector3, type Object3D, type PerspectiveCamera } from 'three';
import { terminalAppearance } from './dynamicAppearance';
import { sampleProjectedLighting, type ProjectionImageUniforms } from './projectedImages';

export const terminalScreenName = 'NAV_computer_screen';
export const terminalRestrictedStatus = site.room.restricted;
export const terminalResumeStatus = site.objects.computer_screen.action;

/** Same policy as the live bunker: only honor explicitly configured HTTPS destinations. */
export function readInteractiveResumeUrl(value: string | undefined) {
  try {
    const url = new URL(value ?? '');
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function findTerminalScreen(root: Object3D) {
  const mesh = root.getObjectByName(terminalScreenName);
  if (!(mesh instanceof Mesh)) throw new Error(`Missing ${terminalScreenName} mesh`);
  return mesh;
}

function makeTerminalInk() {
  const width = 640, height = 400;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Cannot create the terminal ink canvas');
  const texture = new CanvasTexture(canvas);
  texture.flipY = false;
  texture.anisotropy = 4;
  let status: string | undefined;
  return {
    texture,
    get status() { return status ?? ''; },
    update(text: string) {
      if (text === status) return false;
      status = text;
      // Match BunkerPrints: same canvas, mono face, weight, size, fit, centering and scanline cadence.
      ctx.clearRect(0, 0, width, height);
      ctx.font = 'bold 48px "Courier New", "Liberation Mono", monospace';
      ctx.fillStyle = 'white';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.save();
      ctx.shadowBlur = 6;
      ctx.shadowColor = 'rgba(255,255,255,.35)';
      ctx.fillText(text, 320, 200, 520);
      ctx.restore();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0,0,0,.3)';
      for (let y = 0; y < height; y += 5) ctx.fillRect(0, y, width, 1);
      ctx.globalCompositeOperation = 'source-over';
      texture.needsUpdate = true;
      return true;
    },
  };
}

/** Mount group in the dynamic content pass, after shared static depth. The separate, planar DOM
 * iframe can still be opened by the app, but this mesh only renders locally owned CRT pixels. */
export function makeProjectionTerminal(root: Object3D, master: PerspectiveCamera, images: ProjectionImageUniforms,
  options: { resumeUrl?: string } = {}) {
  const screen = findTerminalScreen(root);
  screen.updateWorldMatrix(true, false);
  const uv = screen.geometry.getAttribute('uv1');
  if (!uv?.count || uv.count !== screen.geometry.getAttribute('position')?.count) {
    throw new Error(`Missing terminal UV island on ${screen.name}`);
  }
  const bounds = new Box2();
  const coord = new Vector2();
  for (let i = 0; i < uv.count; i++) bounds.expandByPoint(coord.fromBufferAttribute(uv, i));
  const uvSize = bounds.getSize(new Vector2());
  if (!(uvSize.x > 0 && uvSize.y > 0) || !Number.isFinite(uvSize.lengthSq())) {
    throw new Error('Invalid terminal UV island');
  }
  const group = new Group();
  group.name = 'projection-terminal';
  const resumeUrl = readInteractiveResumeUrl(options.resumeUrl);
  const ink = makeTerminalInk();
  ink.update(resumeUrl ? terminalResumeStatus : terminalRestrictedStatus);
  const material = new ShaderMaterial({
    depthTest: true,
    depthWrite: false,
    toneMapped: false,
    side: (Array.isArray(screen.material) ? screen.material[0] : screen.material).side,
    uniforms: {
      ...images,
      masterViewProjection: { value: new Matrix4().multiplyMatrices(master.projectionMatrix, master.matrixWorldInverse) },
      terminalInk: { value: ink.texture },
      terminalDay: { value: new Vector3(...terminalAppearance.day) },
      terminalNight: { value: new Vector3(...terminalAppearance.night) },
      uvMin: { value: bounds.min },
      uvSize: { value: uvSize },
    },
    vertexShader: /* glsl */ `
      #ifndef USE_UV1
        attribute vec2 uv1;
      #endif
      uniform mat4 masterViewProjection;
      uniform vec2 uvMin;
      uniform vec2 uvSize;
      varying vec2 terminalUv;
      varying vec4 masterClip;
      void main() {
        // The authored terminal atlas island runs right/up; the unflipped canvas runs right/down.
        terminalUv = (uv1 - uvMin) / uvSize;
        terminalUv.y = 1. - terminalUv.y;
        masterClip = masterViewProjection * modelMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: /* glsl */ `
      ${sampleProjectedLighting}
      uniform sampler2D terminalInk;
      uniform vec3 terminalDay;
      uniform vec3 terminalNight;
      varying vec2 terminalUv;
      varying vec4 masterClip;
      void main() {
        float ink = texture2D(terminalInk, terminalUv).a;
        if (ink < .002 || masterClip.w <= 0.) discard;
        vec2 uv = masterClip.xy / masterClip.w * .5 + .5;
        if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.)))) discard;
        // Both approved plates have blank phosphor glass. Only add emission; leave the baked
        // glass, bezel and surrounding reflections untouched outside the text/soft halo.
        vec3 plate = sampleProjectedLighting(uv);
        vec3 phosphor = mix(terminalNight, terminalDay, dayAmount);
        gl_FragColor = vec4(plate + (1. - plate) * phosphor * ink, 1.);
        #include <colorspace_fragment>
      }`,
  });
  const overlay = new Mesh(screen.geometry, material);
  overlay.name = `${terminalScreenName}-ink`;
  overlay.matrixAutoUpdate = false;
  overlay.matrix.copy(screen.matrixWorld);
  group.add(overlay);
  return {
    group,
    screen,
    resumeUrl,
    get status() { return ink.status; },
    setStatus: ink.update,
    dispose() {
      group.removeFromParent();
      group.clear();
      ink.texture.dispose();
      material.dispose();
      // The immutable GLB still owns the shared receiver geometry.
    },
  };
}
