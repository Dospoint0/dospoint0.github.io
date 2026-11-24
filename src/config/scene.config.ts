import type { ToneMappingName } from '../types';

/**
 * Scene, renderer, tone mapping and colour grade.
 *
 * Everything is unlit: the GLB's base-colour maps already contain the Blender
 * lighting. The debug GUI (?debug) edits these values live.
 */
export const sceneConfig = {
  modelPath: 'models/home.glb',
  dracoDecoderPath: 'draco/',
  background: '#080a09',
  renderer: {
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance' as const,
    preserveDrawingBuffer: false,
    pixelRatio: 2,
  },
  toneMapping: 'ACESFilmic' as ToneMappingName,
  exposure: 1.06,
  /** Applied in a custom full-screen pass before tone mapping. */
  grade: {
    brightness: 1.02,
    contrast: 1.04,
    saturation: 1.06,
  },
  texture: {
    anisotropy: 8,
    /** glTF textures use the glTF convention; leave false for baked maps. */
    flipY: false,
  },
  glass: {
    color: '#d7e0c4',
    opacity: 0.17,
    /** Keep the glass from writing depth so the clock face reads through it. */
    depthWrite: false,
  },
  /** Objects that must never resolve to a page. */
  nonInteractive: ['ENV_lamp', 'ENV_floor', 'ENV_table', 'WALL_TEXT'],
  /** Bake-free post effects. */
  warp: {
    amplitude: 0.045,
    frequency: 18,
    speed: 1.4,
    chromatic: 0.006,
    spiralTurns: 1.15,
    noise: 0.22,
  },
};

export type SceneConfig = typeof sceneConfig;
