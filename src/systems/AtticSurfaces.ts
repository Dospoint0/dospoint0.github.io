import {
  CanvasTexture,
  Color,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  TextureLoader,
  SRGBColorSpace,
  Vector4,
  type Object3D,
  type IUniform,
} from 'three';
import { appearance } from '../config/appearance';
import { assetUrl } from '../core/urls';

import { NotebookResume } from './NotebookResume';

function makeMask(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d')!;
  const texture = new CanvasTexture(canvas);
  texture.flipY = false;
  texture.anisotropy = 4;
  return { canvas, context, texture };
}

const inkOnPaper = /* glsl */ `
  // Only the exposed top sheet uses this interior rectangle in the binder atlas.
  vec2 sheet = (vAtticUV - vec2(.018, .391)) / vec2(.274, .363);
  if (all(greaterThanEqual(sheet, vec2(0.))) && all(lessThanEqual(sheet, vec2(1.)))) {
    float ink = texture2D(uSheetInk, sheet).a;
    diffuseColor.rgb *= mix(vec3(1.), vec3(.070, .055, .039), ink);
  }
`;

const paintOnWall = /* glsl */ `
  // The wall faces +X. Independent world coordinates leave its tiled maps intact.
  vec2 stencil = .5 - (vAtticWorld.zy - uPaintRect.xy) / uPaintRect.zw;
  if (all(greaterThan(stencil, vec2(0.))) && all(lessThan(stencil, vec2(1.)))) {
    float glyph = texture2D(uStencil, stencil).a;
    // Opaque mineral pigment on the high spots. The masonry map supplies
    // local variation and broken coverage; original surface normals light it.
    float grain = dot(diffuseColor.rgb, vec3(.2126, .7152, .0722));
    float contact = smoothstep(.012, .08, grain);
    vec3 chalk = uPaintColor * (.68 + .32 * smoothstep(.02, .45, grain));
    diffuseColor.rgb = mix(diffuseColor.rgb, chalk, glyph * contact * uStencilOpacity);
  }
`;

const groupTint = /* glsl */ `
  // A thin ochre wash applied before lighting, preserving alpha, normal and gloss.
  float tooth = sin(vAtticWorld.y * 291. + sin(vAtticWorld.x * 314.)) *
                sin(vAtticWorld.z * 213. + vAtticWorld.y * 173.);
  float density = .50 + .08 * tooth;
  float value = dot(diffuseColor.rgb, vec3(.2126,.7152,.0722));
  diffuseColor.rgb = mix(diffuseColor.rgb, uDye * (.32 + value), uTint * density);
`;

// A small, directional reflected fill keeps the wash visible on surfaces in
// deep shadow. Normal maps and albedo determine the response of each mesh.
const brushedReflection = /* glsl */ `
  if (uTint > .001) {
    float facing = max(dot(normal, normalize(vec3(-.46,.72,.53))), 0.);
    float surfaceValue = sqrt(max(dot(diffuseColor.rgb, vec3(.2126,.7152,.0722)), 0.));
    outgoingLight += vec3(.095,.105,.030) * uTint * (.24 + .76 * facing)
                   * (.50 + surfaceValue) * (1. + .08 * tooth);
  }
`;

interface SurfacePatch {
  key: string;
  declarations: string;
  surface: string;
  reflected?: string;
  uniforms: Record<string, IUniform>;
}

/** Composites pigment into the imported PBR pipeline before its lighting pass. */
export class AtticSurfaces {
  private readonly stencil = makeMask(1536, 384);
  private readonly sheet = makeMask(768, 1017);
  private readonly opacity = { value: 0 };
  private readonly dye = { value: new Color('#b6b467') };
  private readonly tints = new Map<string, IUniform<number>>();
  private readonly restorers: Array<() => void> = [];
  private target: string | null = null;
  private label = '';
  private drawnLabel = '';
  private disposed = false;

  private readonly painting = new Mesh(
    new PlaneGeometry(0.3639014, 0.270063),
    new MeshStandardMaterial({ roughness: 0.94 }),
  );
  readonly resume: NotebookResume;

  constructor(root: Object3D, transcript: HTMLElement) {
    this.resume = new NotebookResume(this.sheet.context, transcript);
    // The earlier canvas dimensions and pose are local to NAV_picture.
    // Its parent flips the vertical axis; rotate the upright JPEG into that frame.
    this.painting.name = 'attic_painting_surface';
    this.painting.position.set(-0.00246, -0.000338, 0.000125);
    this.painting.rotation.set(0, Math.PI / 2 - 0.000206, Math.PI);
    root.getObjectByName('NAV_picture')!.add(this.painting);
    this.painting.updateWorldMatrix(true, false);
    for (const id of ['picture', 'clock', 'laptop', 'notebook', 'radio']) {
      const strength = { value: 0 };
      this.tints.set(id, strength);
      const seen = new Set<MeshStandardMaterial>();
      root.getObjectByName(`NAV_${id}`)?.traverse((mesh) => {
        if (!(mesh instanceof Mesh)) return;
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const material of materials) {
          if (!(material instanceof MeshStandardMaterial) || seen.has(material)) continue;
          seen.add(material);
          const patch: SurfacePatch = {
            key: 'tint',
            declarations: 'uniform vec3 uDye; uniform float uTint;',
            surface: groupTint,
            reflected: brushedReflection,
            uniforms: { uDye: this.dye, uTint: strength },
          };
          if (material.name === 'binder_notebook') {
            patch.key += '-sheet';
            patch.declarations += 'uniform sampler2D uSheetInk;';
            patch.surface = inkOnPaper + groupTint;
            patch.uniforms.uSheetInk = { value: this.sheet.texture };
          }
          this.patch(material, patch);
        }
      });
    }
    const wall = root.getObjectByName('WALL_TEXT');
    if (wall instanceof Mesh && wall.material instanceof MeshStandardMaterial) {
      this.patch(wall.material, {
        key: 'wall',
        surface: paintOnWall,
        declarations:
          'uniform sampler2D uStencil; uniform float uStencilOpacity; uniform vec3 uPaintColor; uniform vec4 uPaintRect;',
        uniforms: {
          uStencil: { value: this.stencil.texture },
          uStencilOpacity: this.opacity,
          uPaintColor: { value: new Color(appearance.wall.color) },
          uPaintRect: {
            value: new Vector4(
              appearance.wall.centerZ,
              appearance.wall.centerY,
              appearance.wall.width,
              appearance.wall.height,
            ),
          },
        },
      });
    }
    this.showPage(1);
  }

  private patch(material: MeshStandardMaterial, patch: SurfacePatch): void {
    const previous = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey;
    const cacheKey = previousKey.call(material) + '/attic/' + patch.key;
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      Object.assign(shader.uniforms, patch.uniforms);
      const varying = 'varying vec3 vAtticWorld; varying vec2 vAtticUV;';
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\n' + varying)
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvAtticWorld = (modelMatrix * vec4(transformed,1.)).xyz; vAtticUV = uv;',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + varying + patch.declarations)
        .replace('#include <map_fragment>', '#include <map_fragment>\n' + patch.surface)
        .replace('#include <opaque_fragment>', (patch.reflected ?? '') + '\n#include <opaque_fragment>');
    };
    material.customProgramCacheKey = () => cacheKey;
    material.needsUpdate = true;
    this.restorers.push(() => {
      material.onBeforeCompile = previous;
      material.customProgramCacheKey = previousKey;
      material.needsUpdate = true;
    });
  }

  async prepare(): Promise<void> {
    const font = new FontFace('AtticWall', `url("${assetUrl(appearance.wall.fontPath)}")`)
      .load()
      .then((font) => {
        if (this.disposed) return;
        document.fonts.add(font);
        if (this.drawnLabel) this.writeStencil(this.drawnLabel);
      })
      .catch(() => {
        /* Canvas uses the heavy system fallback. */
      });
    const image = new TextureLoader()
      .loadAsync(assetUrl('images/painting.jpg'))
      .then((texture) => {
        if (this.disposed) {
          texture.dispose();
          return;
        }
        texture.colorSpace = SRGBColorSpace;
        this.painting.material.map = texture;
        this.painting.material.needsUpdate = true;
      })
      .catch(() => {
        this.painting.visible = false;
      });
    await Promise.all([font, image]);
  }

  showPage(number: number) {
    this.resume.draw(number);
    this.sheet.texture.needsUpdate = true;
  }

  private writeStencil(text: string): void {
    const { canvas, context: ctx, texture } = this.stencil;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '338px "AtticWall", Impact, sans-serif';
    ctx.fillStyle = '#fff';
    const word = text.toUpperCase();
    const metrics = ctx.measureText(word);
    const inkWidth = metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight;
    const scale = Math.min(1, (canvas.width - 36) / Math.max(1, inkWidth));
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height * 0.53);
    ctx.scale(scale, 1);
    ctx.fillText(word, (metrics.actualBoundingBoxLeft - metrics.actualBoundingBoxRight) / 2, 0);
    ctx.restore();
    // Stationary wear, identical on repeat visits to the same painted word.
    let seed = 87;
    const noise = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = '#000';
    for (let i = 0; i < 1800; i++) {
      ctx.fillRect(noise() * canvas.width, noise() * canvas.height, 1 + noise() * 6, 1 + noise() * 2);
    }
    ctx.globalCompositeOperation = 'source-over';
    texture.needsUpdate = true;
    this.drawnLabel = text;
  }

  hover(id: string | null, label: string): void {
    this.target = id;
    this.label = id ? label : '';
  }

  update(delta: number): void {
    for (const [id, strength] of this.tints) {
      strength.value = MathUtils.damp(
        strength.value,
        id === this.target ? MathUtils.clamp(appearance.highlightStrength, 0, 1) : 0,
        10,
        delta,
      );
    }
    if (this.label && this.label !== this.drawnLabel && this.opacity.value < 0.12) {
      this.writeStencil(this.label);
    }
    const visible = Boolean(this.label && this.drawnLabel === this.label);
    this.opacity.value = MathUtils.damp(this.opacity.value, visible ? 1 : 0, visible ? 10 : 19, delta);
  }

  dispose(): void {
    this.disposed = true;
    this.restorers.forEach((restore) => restore());
    this.stencil.texture.dispose();
    this.sheet.texture.dispose();
  }
}
