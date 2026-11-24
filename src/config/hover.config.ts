/**
 * Dirty yellow-green glow for the hovered NAV_ group. Applied in each material
 * through onBeforeCompile (or the painting/CRT shader) with a noise mask.
 */
export const hoverConfig = {
  color: '#d7e36b',
  strength: 0.17,
  noiseScale: 16,
  /** Second, low-frequency grime layer. */
  grimeScale: 3.4,
  grimeMix: 0.55,
  emissiveBoost: 0.16,
  fadeInMs: 280,
  fadeOutMs: 420,
  /** Don't tint the lit CRT content or the photo itself too much. */
  skipScreenMaterials: true,
};
