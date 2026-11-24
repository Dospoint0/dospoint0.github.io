/**
 * Menu, accessibility, touch and loading UI.
 */
export const uiConfig = {
  site: {
    title: 'The Attic — Dospoint',
    description:
      'An interactive 3D attic portfolio. Explore the painting, the old terminal, the mantel clock, the radio and the notebook.',
    brand: 'THE ATTIC',
    tagline: 'A small room, a few things I made.',
  },
  menu: {
    panelWidthCss: 'min(480px, 44vw)',
    sceneScale: 0.84,
    sceneShiftRatio: 0.08,
    durationMs: 620,
    closeDurationMs: 480,
    ease: 'power3.inOut',
    /** Real HTML navigation + keyboard focus trap. */
    trapFocus: true,
    closeOnEscape: true,
  },
  mobile: {
    /** First tap previews, second tap on the same object opens it. */
    firstTapPreview: true,
    /** Clear a preview after this long without another tap. 0 = never. */
    previewTimeoutMs: 6000,
  },
  keyboard: {
    proxies: true,
  },
  loading: {
    minDurationMs: 700,
    fadeDurationMs: 620,
    /** Show a real percentage when the response exposes Content-Length. */
    showPercent: true,
  },
  hud: {
    backLabel: 'Back to the room',
    laptopLinkLabel: 'Open github.com/Dospoint0',
    cancelHint: 'Press Esc to cancel',
  },
  reducedMotion: {
    respect: true,
    /** CSS durations are also shortened in styles/base.css. */
    durationScale: 0.1,
  },
  debug: {
    queryFlag: 'debug',
    startOpen: true,
  },
};

export type UiConfig = typeof uiConfig;
