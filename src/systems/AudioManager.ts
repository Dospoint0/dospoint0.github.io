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
  private lastCueAt = -Infinity;
  private readonly lastSlotAt = new Map<AudioSlotName, number>();
  private readonly unlockListeners = new Set<() => void>();
  private clock: { timer: number; scheduled: number; volume: number; sources: Set<AudioBufferSourceNode> } | null = null;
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
    const first = !this.unlocked;
    this.unlocked = true;
    if (audioConfig.preloadAfterGesture) void this.preloadAll();
    if (first) for (const listener of this.unlockListeners) listener();
  }

  /** Called once the context first runs (after a user gesture); ambience starts from here. */
  onUnlock(listener: () => void): () => void {
    this.unlockListeners.add(listener);
    return () => this.unlockListeners.delete(listener);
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
      (Object.keys(audioConfig.slots) as AudioSlotName[])
        .filter((slot) => (audioConfig.slots[slot] as AudioSlotConfig).preload !== false)
        .map((slot) => this.load(slot)),
    );
  }

  /** Resolves to the cue's duration in seconds (0 when silent or unavailable). */
  async play(slot: AudioSlotName, options: { volumeScale?: number; playbackRate?: number } = {}): Promise<number> {
    if (!this.unlocked || !this.ctx || !this.master || this.disposed) return 0;
    const buffer = await this.load(slot);
    if (!buffer || !this.ctx || !this.master) return 0;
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
    return buffer.duration / source.playbackRate.value;
  }

  /**
   * Hover/feedback cue with per-slot cooldown (config `cooldownMs`) and a short global gap,
   * so sweeping the pointer across the desk never stacks sounds. Slight pitch variation keeps
   * repeats from sounding mechanical.
   */
  playCued(slot: AudioSlotName, volumeScale = 1): boolean {
    if (!this.unlocked || this.muted || this.disposed) return false;
    const now = performance.now();
    const cooldown = (audioConfig.slots[slot] as AudioSlotConfig).cooldownMs ?? 600;
    if (now - (this.lastSlotAt.get(slot) ?? -Infinity) < cooldown || now - this.lastCueAt < audioConfig.ui.cueGapMs) return false;
    this.lastSlotAt.set(slot, now);
    this.lastCueAt = now;
    void this.play(slot, { volumeScale, playbackRate: 0.95 + Math.random() * 0.1 });
    return true;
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
    // A random entry point keeps repeat visits (and multiple loops) from lining up.
    source.start(0, config.loop ? Math.random() * buffer.duration : 0);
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

  /**
   * Schedule a tick/tock on every wall-clock second, on the AudioContext clock, so the sound
   * lands with the second hand (which steps on the same boundary) instead of drifting with timers.
   */
  startClockTicks(volumeScale = 1): void {
    if (!this.unlocked || !this.ctx || this.disposed) return;
    if (this.clock) { this.setClockVolume(volumeScale); return; }
    const clock = this.clock = { timer: 0, scheduled: 0, volume: volumeScale, sources: new Set<AudioBufferSourceNode>() };
    void Promise.all([this.load('clock_tick'), this.load('clock_tock')]).then(([tick, tock]) => {
      if (this.clock !== clock || !tick || !tock) return;
      const pump = () => {
        const ctx = this.ctx;
        if (this.clock !== clock || !ctx || !this.master) return;
        // Map wall-clock milliseconds onto the context timeline using the output timestamp when available.
        const stamp = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : undefined;
        const perfNow = performance.now();
        const ctxNow = stamp?.contextTime !== undefined && stamp.performanceTime
          ? stamp.contextTime + (perfNow - stamp.performanceTime) / 1000
          : ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0); // what is audible right now
        const wallNow = Date.now();
        // The hands repaint on the frame after the boundary; aim the transient ~12 ms later.
        for (let second = Math.max(clock.scheduled + 1, Math.ceil(wallNow / 1000)); second * 1000 < wallNow + 1400; second++) {
          const at = ctxNow + (second * 1000 + 12 - wallNow) / 1000;
          clock.scheduled = second;
          if (at < ctx.currentTime + 0.005) continue;
          const source = ctx.createBufferSource();
          source.buffer = second % 2 ? tock : tick;
          const gain = ctx.createGain();
          const slot = second % 2 ? 'clock_tock' : 'clock_tick';
          gain.gain.value = audioConfig.slots[slot].volume * clock.volume * (0.94 + Math.random() * 0.06);
          source.connect(gain).connect(this.master);
          clock.sources.add(source);
          source.onended = () => { clock.sources.delete(source); source.disconnect(); gain.disconnect(); };
          source.start(at);
        }
        clock.timer = window.setTimeout(pump, 400);
      };
      pump();
    });
  }

  setClockVolume(volumeScale: number): void {
    if (this.clock) this.clock.volume = volumeScale; // applies from the next scheduled tick
  }

  stopClockTicks(): void {
    const clock = this.clock;
    if (!clock) return;
    this.clock = null;
    clearTimeout(clock.timer);
    for (const source of clock.sources) {
      try { source.stop(); } catch { /* already stopped */ }
    }
    clock.sources.clear();
  }

  get loopSlots(): AudioSlotName[] {
    return [...this.loops.keys()];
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
    this.stopClockTicks();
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
        let decoded = await this.ctx!.decodeAudioData(bytes.slice(0));
        if (config.loop && this.ctx) decoded = seamlessLoop(this.ctx, decoded, audioConfig.ui.loopCrossfadeSeconds);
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
    this.unlockListeners.clear();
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

/**
 * Make a decoded ambience buffer loop without a seam, whatever the codec padding: trim
 * near-silent edges, then fold the tail into the head with an equal-power crossfade.
 */
function seamlessLoop(ctx: BaseAudioContext, buffer: AudioBuffer, crossfadeSeconds: number): AudioBuffer {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const quiet = 1e-4;
  const audible = (i: number) => channels.some((data) => Math.abs(data[i]) > quiet);
  let start = 0, end = buffer.length;
  while (start < end && !audible(start)) start++;
  while (end > start && !audible(end - 1)) end--;
  const length = end - start;
  const fade = Math.min(Math.floor(crossfadeSeconds * buffer.sampleRate), Math.floor(length / 3));
  if (fade < 32) return buffer;
  const outLength = length - fade;
  const out = ctx.createBuffer(buffer.numberOfChannels, outLength, buffer.sampleRate);
  channels.forEach((data, c) => {
    const target = out.getChannelData(c);
    target.set(data.subarray(start, start + outLength));
    for (let i = 0; i < fade; i++) {
      const x = (i + 0.5) / fade;
      // Head fades in while the (discarded) tail fades out over the same samples.
      target[i] = data[start + i] * Math.sin(x * Math.PI / 2) + data[start + outLength + i] * Math.cos(x * Math.PI / 2);
    }
  });
  return out;
}
