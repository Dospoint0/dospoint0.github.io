import {
  CanvasTexture, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, Vector3, Vector4,
  type Object3D,
} from 'three';
import { loadDossierContent } from './dossierContent';

const typewriter = '"Courier New", "Liberation Mono", monospace';
const calendarFields = {
  CAL_month_text: { month: 'long' },
  CAL_weekday_text: { weekday: 'long' },
  CAL_day_text: { day: 'numeric' },
} as const;

function mask(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const texture = new CanvasTexture(canvas);
  texture.flipY = false;
  texture.anisotropy = 4;
  return { texture, ctx: canvas.getContext('2d')! };
}

const cleanBakedPaper = /* glsl */ `
  // Reconstruct the paper through its clean side margins. The bake's old memo
  // sits inside this rectangle. The clip shadow and edges remain untouched.
  if (vBakedUV.x > .047 && vBakedUV.x < .688 && vBakedUV.y > .033 && vBakedUV.y < .905) {
    float paperX = smoothstep(.047, .062, vBakedUV.x) * (1. - smoothstep(.663, .688, vBakedUV.x));
    float paperY = smoothstep(.033, .045, vBakedUV.y) * (1. - smoothstep(.88, .905, vBakedUV.y));
    vec3 leftMargin = sampleBunkerBake(vec2(.042, vBakedUV.y), uBakedMaxLod);
    vec3 rightMargin = sampleBunkerBake(vec2(.698, vBakedUV.y), uBakedMaxLod);
    float across = (vBakedUV.x - .042) / (.698 - .042);
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(leftMargin, rightMargin, across), paperX * paperY);
  }
`;

function printOn(mesh: Mesh, texture: CanvasTexture, mode: 'calendar' | 'paper' | 'terminal', camera?: PerspectiveCamera) {
  // Isolate the screen and clipboard sheet from other meshes using the same atlas.
  const material = mesh.material as MeshStandardMaterial | MeshBasicMaterial;
  const baked = material instanceof MeshBasicMaterial;
  const paperUV = baked && mode === 'paper';
  const surface = material.clone();
  mesh.material = surface;
  const projector = new Matrix4();
  const bounds = new Vector4(1, 1, -1, -1);
  if (camera && !paperUV) {
    projector.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const positions = mesh.geometry.attributes.position;
    const point = new Vector3();
    for (let i = 0; i < positions.count; ++i) {
      point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(projector);
      bounds.set(Math.min(bounds.x, point.x), Math.min(bounds.y, point.y), Math.max(bounds.z, point.x), Math.max(bounds.w, point.y));
    }
  }
  const previousKey = material.customProgramCacheKey();
  const previousCompile = material.onBeforeCompile;
  surface.customProgramCacheKey = () => previousKey + '/bunker-print-' + mode;
  surface.onBeforeCompile = (shader, renderer) => {
    previousCompile.call(material, shader, renderer);
    shader.uniforms.uBunkerInk = { value: texture };
    shader.uniforms.uBunkerProjector = { value: projector };
    shader.uniforms.uBunkerBounds = { value: bounds };
    const calendar = mode === 'calendar';
    if (!paperUV) {
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
        ${calendar ? '#ifndef USE_UV1\nattribute vec2 uv1;\n#endif\nvarying vec2 vPrintUV;' :
          'uniform mat4 uBunkerProjector; varying vec4 vPrintPosition;'}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          ${calendar ? 'vPrintUV = uv1;' : 'vPrintPosition = uBunkerProjector * modelMatrix * vec4(transformed, 1.);'}`);
    }
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_pars_fragment>', `#include <color_pars_fragment>
      uniform sampler2D uBunkerInk;
      ${paperUV ? '' : calendar ? 'varying vec2 vPrintUV;' :
        'varying vec4 vPrintPosition; uniform vec4 uBunkerBounds;'}
      float bunkerInk() {
        ${paperUV
          ? 'vec2 coords = (vec2(vBakedUV.x, 1.0 - vBakedUV.y) - vec2(.0195)) / vec2(.6926, .9609);'
          : calendar ? 'vec2 coords = vPrintUV;' : `
            vec2 coords = (vPrintPosition.xy / vPrintPosition.w - uBunkerBounds.xy) / (uBunkerBounds.zw - uBunkerBounds.xy);
            coords.y = 1. - coords.y;`}
        return texture2D(uBunkerInk, coords).a;
      }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        ${baked && mode === 'paper' ? cleanBakedPaper : ''}
        ${mode === 'terminal'
          ? baked
            ? 'diffuseColor.rgb = vec3(.008, .021, .009) + vec3(.23, 1.5, .43) * bunkerInk();'
            : 'diffuseColor.rgb *= .18;'
          : 'diffuseColor.rgb *= mix(vec3(1.), vec3(.045, .035, .023), bunkerInk());'}`);
    if (mode === 'terminal' && !baked) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance = vec3(.008, .021, .009) + vec3(.23, 1.5, .43) * bunkerInk();`);
    }
  };
  return material;
}

function fitLines(ctx: CanvasRenderingContext2D, paragraphs: string[], width: number, height: number) {
  let lines: string[] = [];
  let leading = 0;
  for (let size = 37; size >= 4; size--) {
    ctx.font = size + 'px ' + typewriter;
    ctx.textAlign = 'left';
    leading = Math.ceil(size * 1.2);
    lines = paragraphs.flatMap((paragraph) => {
      const output: string[] = [];
      let line = '';
      for (const word of paragraph.split(/\s+/)) {
        if (line && ctx.measureText(line + ' ' + word).width > width) {
          output.push(line);
          line = '';
        }
        line += (line ? ' ' : '') + word;
      }
      if (line) output.push(line);
      return output;
    });
    if (leading * lines.length <= height) break;
  }
  lines.forEach((line, index) => ctx.fillText(line, 54, 200 + index * leading, width));
}

export class BunkerPrints {
  private readonly calendar = Object.entries(calendarFields).map(([name, options]) => ({
    name, format: new Intl.DateTimeFormat('en', options), ...mask(768, 256),
  }));
  private readonly sheet = mask(1024, 1400);
  private readonly terminal = mask(640, 400);
  private readonly originalMaterials = new Set<MeshStandardMaterial | MeshBasicMaterial>();
  private day = '';
  private terminalText = '';

  constructor(root: Object3D) {
    for (const { name, texture } of this.calendar) {
      this.originalMaterials.add(printOn(root.getObjectByName(name) as Mesh, texture, 'calendar'));
    }
    this.originalMaterials.add(printOn(root.getObjectByName('about_me_paper') as Mesh, this.sheet.texture, 'paper',
      root.getObjectByName('CAM_clipboard') as PerspectiveCamera));
    this.originalMaterials.add(printOn(root.getObjectByName('NAV_computer_screen') as Mesh, this.terminal.texture, 'terminal',
      root.getObjectByName('CAM_screen') as PerspectiveCamera));
    this.updateDate();
    this.setTerminal('Access restricted.');
  }

  async prepare(signal: AbortSignal) {
    const resume = await loadDossierContent(signal);
    if (signal.aborted) return;
    const {ctx, texture} = this.sheet;
    ctx.fillStyle = '#281f19';
    ctx.font = 'bold 56px ' + typewriter;
    ctx.fillText('CLASSIFIED', 54, 88);
    ctx.font = 'bold 42px ' + typewriter;
    ctx.fillText('PERSONNEL DOSSIER', 54, 145);
    ctx.fillRect(54, 165, 916, 3);
    fitLines(ctx, resume[0], 916, 1110);
    ctx.font = '30px ' + typewriter;
    ctx.fillText('01 / 02', 54, 1350);
    texture.needsUpdate = true;
  }

  setTerminal(text: string) {
    if (text === this.terminalText) return;
    this.terminalText = text;
    const { ctx, texture } = this.terminal;
    ctx.clearRect(0, 0, 640, 400);
    ctx.font = 'bold 48px ' + typewriter;
    ctx.fillStyle = 'white';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 320, 200, 520);
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0,0,0,.3)';
    for (let y = 0; y < 400; y += 5) ctx.fillRect(0, y, 640, 1);
    ctx.globalCompositeOperation = 'source-over';
    texture.needsUpdate = true;
  }

  updateDate() {
    const now = new Date();
    const day = now.toDateString();
    if (day === this.day) return false;
    this.day = day;
    for (const {format, ctx, texture} of this.calendar) {
      ctx.clearRect(0, 0, 768, 256);
      ctx.font = 'bold 176px ' + typewriter;
      ctx.fillStyle = 'white';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(format.format(now).toUpperCase(), 384, 138, 728);
      texture.needsUpdate = true;
    }
    return true;
  }

  dispose() {
    for (const {texture} of this.calendar) texture.dispose();
    this.sheet.texture.dispose();
    this.terminal.texture.dispose();
    for (const material of this.originalMaterials) material.dispose();
  }
}
