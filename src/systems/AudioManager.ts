import { audioConfig, type AudioSlotConfig } from '../config/audio.config';
import { assetUrl } from '../core/urls';
import type { AudioSlotName } from '../types';

interface LoopHandle {
  source: AudioBufferSourceNode;
  gain: GainNode;
  volume: number;
}

interface ActiveSource {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

/**
 * Tiny WebAudio façade. Every file is optional: failed loads resolve to null and
 * the site continues silently. The context is created only after a gesture.
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffers = new Map<AudioSlotName, AudioBuffer | null>();
  private loading = new Map<AudioSlotName, Promise<AudioBuffer | null>>();
  private loops = new Map<AudioSlotName, LoopHandle>();
  private loopIntent = new Map<AudioSlotName, number>();
  private active = new Set<ActiveSource>();
  private tickTimer: number | null = null;
  private tickGeneration = 0;
  private unlocked = false;
  private muted = false;
  private lastHoverAt = 0;
  private lastClickAt = 0;
  private disposed = false;
  private readonly onFirstGesture = (): void => {
    void this.unlock();
  };

  constructor() {
    this.muted = this.readMuted();
    audioConfig.masterVolume = this.readVolume();
    for (const event of ['pointerdown', 'keydown', 'touchstart'] as const) {
      window.addEventListener(event, this.onFirstGesture, { once: true, passive: true });
    }
  }

  get isUnlocked(): boolean {
    return this.unlocked;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  get volume(): number {
    return audioConfig.masterVolume;
  }

  setMasterVolume(value: number): void {
    audioConfig.masterVolume = Math.min(1, Math.max(0, value));
    try {
      localStorage.setItem(audioConfig.volumeStorageKey, String(audioConfig.masterVolume));
    } catch {
      // ignore storage errors
    }
    if (this.ctx && this.master && !this.muted) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(audioConfig.masterVolume, now, 0.04);
    }
  }

  async unlock(): Promise<void> {
    if (this.disposed) return;
    if (!this.ctx) {
      const Ctor = window.AudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor({ latencyHint: 'interactive' });
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : audioConfig.masterVolume;
      this.master.connect(this.ctx.destination);
    }
    try {
      if (this.ctx.state !== 'running') await this.ctx.resume();
    } catch {
      return;
    }
    this.unlocked = true;
    if (audioConfig.preloadAfterGesture) void this.preloadAll();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      localStorage.setItem(audioConfig.storageKey, muted ? '1' : '0');
    } catch {
      // ignore storage errors
    }
    if (this.ctx && this.master) {
      const now = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(muted ? 0 : audioConfig.masterVolume, now, 0.04);
    }
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  async preloadAll(): Promise<void> {
    if (!this.unlocked) return;
    await Promise.all(
      (Object.keys(audioConfig.slots) as AudioSlotName[]).map((slot) => this.load(slot)),
    );
  }

  async play(slot: AudioSlotName, options: { volumeScale?: number; playbackRate?: number } = {}): Promise<void> {
    if (!this.unlocked || !this.ctx || !this.master || this.disposed) return;
    const buffer = await this.load(slot);
    if (!buffer || !this.ctx || !this.master) return;
    const config = audioConfig.slots[slot];
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = false;
    source.playbackRate.value = options.playbackRate ?? 1;
    const gain = this.ctx.createGain();
    gain.gain.value = config.volume * (options.volumeScale ?? 1);
    source.connect(gain);
    gain.connect(this.master);
    const record: ActiveSource = { source, gain };
    this.active.add(record);
    source.onended = () => {
      this.active.delete(record);
      source.disconnect();
      gain.disconnect();
    };
    source.start();
  }

  async startLoop(slot: AudioSlotName, volumeScale = 1): Promise<void> {
    if (!this.unlocked || !this.ctx || !this.master || this.disposed) return;
    if (this.loops.has(slot)) {
      this.setLoopVolume(slot, volumeScale);
      return;
    }
    const intent = (this.loopIntent.get(slot) ?? 0) + 1;
    this.loopIntent.set(slot, intent);
    const buffer = await this.load(slot);
    if (!buffer || !this.ctx || !this.master) return;
    if (this.loops.has(slot) || this.loopIntent.get(slot) !== intent) return;
    const config = audioConfig.slots[slot];
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = config.loop;
    const gain = this.ctx.createGain();
    const base = config.volume * volumeScale;
    gain.gain.setValueAtTime(0.0001, this.ctx.currentTime);
    gain.gain.linearRampToValueAtTime(base, this.ctx.currentTime + 0.25);
    source.connect(gain);
    gain.connect(this.master);
    source.start();
    this.loops.set(slot, { source, gain, volume: base });
  }

  setLoopVolume(slot: AudioSlotName, volumeScale: number, fadeMs = 180): void {
    const handle = this.loops.get(slot);
    if (!handle || !this.ctx) return;
    const config = audioConfig.slots[slot];
    const target = config.volume * volumeScale;
    handle.volume = target;
    const now = this.ctx.currentTime;
    handle.gain.gain.cancelScheduledValues(now);
    handle.gain.gain.setTargetAtTime(target, now, Math.max(0.01, fadeMs / 3000));
  }

  stopLoop(slot: AudioSlotName, fadeMs = 300): void {
    this.loopIntent.set(slot, (this.loopIntent.get(slot) ?? 0) + 1);
    const handle = this.loops.get(slot);
    if (!handle || !this.ctx) return;
    this.loops.delete(slot);
    const now = this.ctx.currentTime;
    handle.gain.gain.cancelScheduledValues(now);
    handle.gain.gain.setTargetAtTime(0.0001, now, Math.max(0.01, fadeMs / 3000));
    window.setTimeout(() => {
      try {
        handle.source.stop();
      } catch {
        // already stopped
      }
      handle.source.disconnect();
      handle.gain.disconnect();
    }, fadeMs + 80);
  }

  startTicks(options: { startIntervalMs: number; endIntervalMs: number; durationMs: number }): void {
    this.stopTicks();
    if (!this.unlocked) return;
    const generation = ++this.tickGeneration;
    const started = performance.now();
    const tick = (): void => {
      if (generation !== this.tickGeneration || this.disposed) return;
      void this.play('tick');
      const elapsed = performance.now() - started;
      if (elapsed >= options.durationMs) return;
      const t = Math.min(1, elapsed / Math.max(1, options.durationMs));
      const eased = t * t;
      const interval = options.startIntervalMs + (options.endIntervalMs - options.startIntervalMs) * eased;
      this.tickTimer = window.setTimeout(tick, Math.max(40, interval));
    };
    tick();
  }

  stopTicks(): void {
    this.tickGeneration++;
    if (this.tickTimer !== null) {
      window.clearTimeout(this.tickTimer);
      this.tickTimer = null;
    }
  }

  uiHover(): void {
    const now = performance.now();
    if (now - this.lastHoverAt < audioConfig.ui.hoverDebounceMs) return;
    this.lastHoverAt = now;
    void this.play('ui_hover');
  }

  uiClick(): void {
    const now = performance.now();
    if (now - this.lastClickAt < audioConfig.ui.clickCooldownMs) return;
    this.lastClickAt = now;
    void this.play('ui_click');
  }

  /** Stop loops, scheduled ticks and any one-shots (used by radio close / bfcache). */
  stopAll(): void {
    this.stopTicks();
    for (const slot of [...this.loops.keys()]) this.stopLoop(slot, 80);
    for (const record of [...this.active]) {
      try {
        record.source.stop();
      } catch {
        // already stopped
      }
      record.source.disconnect();
      record.gain.disconnect();
      this.active.delete(record);
    }
  }

  private async load(slot: AudioSlotName): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    if (this.buffers.has(slot)) return this.buffers.get(slot) ?? null;
    const existing = this.loading.get(slot);
    if (existing) return existing;
    const config: AudioSlotConfig = audioConfig.slots[slot];
    const promise = (async (): Promise<AudioBuffer | null> => {
      try {
        const response = await fetch(assetUrl(`${audioConfig.basePath}${config.file}`));
        if (!response.ok) throw new Error(`${response.status}`);
        const bytes = await response.arrayBuffer();
        const decoded = await this.ctx!.decodeAudioData(bytes.slice(0));
        this.buffers.set(slot, decoded);
        return decoded;
      } catch {
        // Missing/unsupported audio is an expected state; fail silently.
        this.buffers.set(slot, null);
        return null;
      } finally {
        this.loading.delete(slot);
      }
    })();
    this.loading.set(slot, promise);
    return promise;
  }

  private readVolume(): number {
    try {
      const raw = localStorage.getItem(audioConfig.volumeStorageKey);
      if (raw === null) return audioConfig.masterVolume;
      const stored = Number(raw);
      if (Number.isFinite(stored) && stored >= 0 && stored <= 1) return stored;
    } catch {
      // ignore
    }
    return audioConfig.masterVolume;
  }

  private readMuted(): boolean {
    try {
      const stored = localStorage.getItem(audioConfig.storageKey);
      if (stored === '1') return true;
      if (stored === '0') return false;
    } catch {
      // ignore
    }
    return audioConfig.mutedByDefault;
  }

  dispose(): void {
    this.disposed = true;
    this.stopAll();
    window.removeEventListener('pointerdown', this.onFirstGesture);
    window.removeEventListener('keydown', this.onFirstGesture);
    window.removeEventListener('touchstart', this.onFirstGesture);
    void this.ctx?.close();
    this.ctx = null;
    this.master = null;
    this.buffers.clear();
    this.loading.clear();
  }
}
