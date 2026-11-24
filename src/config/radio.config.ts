import type { TuningMode } from '../types';

/**
 * Analog-radio contact overlay.
 * staticDurationMs is intentionally in the requested 2–3 s range.
 */
export const radioConfig = {
  staticDurationMs: 2500,
  tuningMode: 'auto' as TuningMode,
  theme: {
    woodDark: '#2a160e',
    woodMid: '#5a3520',
    woodLight: '#8b5a32',
    bakelite: '#3a2316',
    brass: '#c9a45b',
    amber: '#ffb14a',
    amberGlow: '#ff8a1f',
    grille: '#1a100a',
    status: '#ffcf87',
  },
  tuning: {
    minFreq: 88,
    maxFreq: 108,
    targetFreq: 99.3,
    tolerance: 0.35,
    startFreq: 91.4,
    /** Drag sensitivity in MHz per 100 px (also arrow-key step). */
    dragSensitivity: 2.4,
    knobStep: 0.4,
    wobbleHz: 0.65,
  },
  /**
   * Replace with your Formspree endpoint, or switch endpointMode to 'emailjs'
   * / 'custom'. While the URL contains REPLACE_WITH_ the form runs in demo mode.
   */
  endpoint: 'https://formspree.io/f/REPLACE_WITH_YOUR_FORM_ID',
  endpointMode: 'formspree' as 'formspree' | 'emailjs' | 'custom',
  emailjs: {
    serviceId: 'REPLACE_WITH_SERVICE_ID',
    templateId: 'REPLACE_WITH_TEMPLATE_ID',
    publicKey: 'REPLACE_WITH_PUBLIC_KEY',
  },
  demoWhenPlaceholder: true,
  validation: {
    nameMax: 80,
    emailMax: 140,
    messageMin: 10,
    messageMax: 2000,
  },
  audio: {
    staticVolume: 0.33,
    nearStaticVolume: 0.1,
    chimeVolume: 0.5,
    fadeMs: 700,
  },
  labels: {
    scanning: 'Scanning the bands…',
    tuning: 'Turn the dial to find the frequency',
    found: 'Clear frequency found',
    sending: 'Transmitting…',
    success: 'Signal received. I’ll write back soon.',
    error: 'Transmission failed. Try again, or email me directly.',
    demo: 'Demo mode — add your endpoint in radio.config.ts.',
  },
};

export type RadioConfig = typeof radioConfig;
