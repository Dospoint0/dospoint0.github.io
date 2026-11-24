import type { AudioSlotName } from '../types';

export interface AudioSlotConfig {
  file: string;
  volume: number;
  loop: boolean;
}

/**
 * Named audio slots. Drop real files into public/audio/ using these names.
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
    crt_on: { file: 'crt_on.wav', volume: 0.7, loop: false },
    static: { file: 'static.wav', volume: 0.42, loop: true },
    tick: { file: 'tick.wav', volume: 0.34, loop: false },
    ui_hover: { file: 'ui_hover.wav', volume: 0.28, loop: false },
    ui_click: { file: 'ui_click.wav', volume: 0.42, loop: false },
    tuned_chime: { file: 'tuned_chime.wav', volume: 0.55, loop: false },
  } satisfies Record<AudioSlotName, AudioSlotConfig>,
  ui: {
    hoverDebounceMs: 110,
    clickCooldownMs: 60,
  },
};

export type AudioConfig = typeof audioConfig;
