import type { AudioSlotName } from '../types';

export interface AudioSlotConfig {
  file: string;
  volume: number;
  loop: boolean;
  /** Fetch after the first gesture. Legacy (dev-only) slots are never shipped, so they opt out. */
  preload?: boolean;
  /** Minimum gap between plays of this slot through `playCued` (hover cues). */
  cooldownMs?: number;
}

/**
 * Named audio slots in public/audio/. Production files are listed in
 * scripts/production-assets.mjs; see public/audio/SOURCES.md for provenance and licences.
 * Missing files fail silently — the site never blocks on audio.
 */
export const audioConfig = {
  basePath: 'audio/',
  masterVolume: 0.7,
  mutedByDefault: false,
  storageKey: 'attic:audio-muted',
  volumeStorageKey: 'attic:audio-volume',
  /** Unlock the WebAudio context on the first gesture. */
  preloadAfterGesture: true,
  slots: {
    // Ambience (seamlessly crossfaded at load time).
    amb_electric_hum: { file: 'amb_electric_hum.mp3', volume: 0.01, loop: true },
    amb_halogen_buzz: { file: 'amb_halogen_buzz.mp3', volume: 0.01, loop: true },
    amb_radio_static: { file: 'amb_radio_static.mp3', volume: 0.01, loop: true },
    // The wall clock: one tick per second, alternating, aligned to the hands.
    clock_tick: { file: 'clock_tick.mp3', volume: 0.26, loop: false },
    clock_tock: { file: 'clock_tock.mp3', volume: 0.26, loop: false },
    // Object actions and hover cues.
    radio_on: { file: 'radio_on.mp3', volume: 0.5, loop: false },
    radio_off: { file: 'radio_off.mp3', volume: 0.5, loop: false },
    crt_on: { file: 'crt_on.mp3', volume: 0.42, loop: false },
    crt_off: { file: 'crt_off.mp3', volume: 0.42, loop: false },
    panel_press: { file: 'panel_press.mp3', volume: 0.65, loop: false },
    lamp_switch: { file: 'lamp_switch.mp3', volume: 0.55, loop: false },
    paper_shuffle: { file: 'paper_shuffle.mp3', volume: 0.38, loop: false, cooldownMs: 1600 },
    pen_scratch: { file: 'pen_scratch.mp3', volume: 0.36, loop: false, cooldownMs: 2200 },
    flip_heavy: { file: 'flip_heavy.mp3', volume: 0.42, loop: false, cooldownMs: 1500 },
    // Legacy dev-only attic route (`?legacy`); these placeholders are not part of the production build.
    static: { file: 'static.wav', volume: 0.42, loop: true, preload: false },
    tick: { file: 'tick.wav', volume: 0.34, loop: false, preload: false },
    ui_hover: { file: 'ui_hover.wav', volume: 0.28, loop: false, preload: false },
    ui_click: { file: 'ui_click.wav', volume: 0.42, loop: false, preload: false },
    tuned_chime: { file: 'tuned_chime.wav', volume: 0.55, loop: false, preload: false },
  } satisfies Record<AudioSlotName, AudioSlotConfig>,
  ui: {
    hoverDebounceMs: 110,
    clickCooldownMs: 60,
    /** Any two hover cues (different objects) are at least this far apart. */
    cueGapMs: 350,
    /** Equal-power crossfade applied to loop buffers so they repeat without a seam. */
    loopCrossfadeSeconds: 1.1,
  },
};

export type AudioConfig = typeof audioConfig;
