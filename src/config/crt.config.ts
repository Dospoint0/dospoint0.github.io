
/**
 * GitHub CRT display + the painting canvas screen.
 * The display mesh is 0.273 × 0.222 m (aspect 1.23); 1024×832 matches it.
 */
export const crtConfig = {
  github: {
    username: 'Dospoint0',
    apiBase: 'https://api.github.com',
    /** Unauthenticated API allows 60 req/h/IP; cache to be a good citizen. */
    cacheTtlMs: 10 * 60 * 1000,
    cacheKeyPrefix: 'attic:github:',
    requestTimeoutMs: 9000,
    repos: 4,
    events: 4,
  },
  display: {
    width: 1024,
    height: 832,
    /** The glass screen mesh sits ~20 mm in front of the display plane. */
    forwardOffset: 0.022,
    /** Flip flags for the shared display UVs (edge-to-edge 0..1). */
    flipX: false,
    flipY: false,
    rotate90: false,
    idlePower: 0.34,
    powerOnDurationMs: 1150,
    /** The CRT warms up with a scanline expansion + phosphor flicker. */
    warmupFlicker: 0.55,
  },
  shader: {
    scanlineIntensity: 0.24,
    scanlineCount: 210,
    barrel: 0.055,
    rgbMask: 0.4,
    bloom: 0.5,
    bloomThreshold: 0.48,
    glowColor: '#74ff9f',
    vignette: 0.6,
    flicker: 0.035,
    noise: 0.055,
    warmth: 1.08,
    contrast: 1.08,
    saturation: 1.05,
  },

  content: {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    background: '#0a0e0b',
    panel: '#111813',
    green: '#8ef0a8',
    bright: '#e8ffe9',
    dim: '#6b9c78',
    amber: '#ffd37a',
    red: '#ff7b72',
  },
};
