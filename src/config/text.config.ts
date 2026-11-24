import type { TextFitMode } from '../types';

/**
 * Shared painted wall text. Content comes from pages.config.ts labels, NOT from
 * Blender. LABEL_anchor supplies position / rotation / scale.
 */
export const textConfig = {
  fontFamily: "'Rubik Wet Paint', 'Permanent Marker', 'Comic Sans MS', cursive",
  fontFamilyName: 'Rubik Wet Paint',
  /** Placeholder brush font, self-hosted. Replace with your font. */
  fontFile: 'fonts/RubikWetPaint-Regular.woff2',
  fontWeight: 400,
  fitMode: 'box-height' as TextFitMode,
  /** Used by fitMode: 'fixed'. Canvas-space pixels. */
  fixedFontSizePx: 660,
  canvasWidth: 2048,
  /** Fraction of the anchor box the painted letters may occupy. */
  heightFill: 0.86,
  widthFill: 0.62,
  uppercase: true,
  letterSpacingEm: 0.012,
  color: '#f6f2e4',
  roughness: 0.58,
  speckle: 0.72,
  revealDurationMs: 720,
  fadeDurationMs: 380,
  crossSwapDurationMs: 240,
  /** Brush-wipe axis. */
  wipeDirection: 'left-to-right' as 'left-to-right' | 'bottom-to-top' | 'diagonal',
  wipeSoftness: 0.18,
  noiseScale: 8.5,
  /** Negative = toward the wall. Keeps the photo frame in front of the paint. */
  planeOffset: -0.0015,
  depthTest: true,
  depthWrite: false,
  renderOrder: 2,
  /** Keep the wall text off the table / lamp; renderer depth test does the work. */
  maxLayers: 2,
  /** Used only if LABEL_anchor is absent from the GLB. World-space metres. */
  fallback: {
    position: [-1.9945, 0.9167, 0] as [number, number, number],
    normal: [1, 0, 0] as [number, number, number],
    up: [0, 1, 0] as [number, number, number],
    width: 1.7418,
    height: 0.8355,
  },
};
