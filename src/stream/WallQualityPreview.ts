import type { Texture, WebGLRenderer } from 'three';
import { assetUrl } from '../core/urls';
import { StreamUpload } from './StreamUpload';
import type { DecodeRequest, DecodeResult, DecodedTexture, Encoding, Payload } from './streamFormat';

export type WallRect = [number, number, number, number];

interface Option {
  label: string;
  encoding: Encoding;
  payload: Payload;
  rect?: WallRect;
}

export class WallQualityPreview {
  private readonly panel = document.createElement('section');
  private readonly select = document.createElement('select');
  private readonly status = document.createElement('span');
  private options: Record<string, Option> = {};
  private current?: StreamUpload;
  private selected = '';
  private loading = false;

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly bind: (texture: Texture, rect?: WallRect) => void,
    private readonly signal: AbortSignal,
  ) {}

  async prepare(initial: string) {
    const response = await fetch(assetUrl('stream/wall-quality.json'), { signal: this.signal });
    if (!response.ok) throw Error('Wall quality index is unavailable');
    this.options = await response.json() as Record<string, Option>;
    this.signal.throwIfAborted();
    this.panel.className = 'texture-diagnostics wall-quality';
    const label = document.createElement('label');
    label.textContent = 'Wall comparison';
    this.select.id = 'wall-quality';
    label.htmlFor = this.select.id;
    this.status.setAttribute('role', 'status');
    for (const [value, option] of Object.entries(this.options)) {
      this.select.add(new window.Option(option.label, value));
    }
    this.select.addEventListener('change', () => void this.choose(this.select.value));
    this.panel.append(label, this.select, this.status);
    document.body.append(this.panel);
    await this.choose(Object.hasOwn(this.options, initial) ? initial : 'atlas');
  }

  private decode(request: DecodeRequest) {
    return new Promise<DecodedTexture>((resolve, reject) => {
      const worker = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' });
      const cleanup = () => {
        worker.terminate();
        this.signal.removeEventListener('abort', abort);
      };
      const abort = () => { cleanup(); reject(this.signal.reason); };
      worker.onmessage = (event: MessageEvent<DecodeResult>) => {
        cleanup();
        if ('error' in event.data) reject(Error(event.data.error));
        else resolve(event.data);
      };
      worker.onerror = event => { cleanup(); reject(Error(event.message)); };
      if (this.signal.aborted) return abort();
      this.signal.addEventListener('abort', abort, { once: true });
      worker.postMessage(request);
    });
  }

  private async choose(value: string) {
    const option = this.options[value];
    if (!option || this.loading || value === this.selected) return;
    this.loading = true;
    this.select.value = value;
    this.select.disabled = true;
    this.status.textContent = 'Loading ' + option.label + '…';
    let next: StreamUpload | undefined;
    try {
      if (option.payload.size > this.renderer.capabilities.maxTextureSize) throw Error('GPU texture size limit');
      const url = new URL(assetUrl('stream/' + option.payload.file), location.href).href;
      const result = await this.decode({ url, payload: option.payload, encoding: option.encoding });
      this.signal.throwIfAborted();
      next = new StreamUpload(this.renderer, result.mips, option.encoding);
      let done = false;
      while (!done) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        this.signal.throwIfAborted();
        done = next.advance(2 * 1024 * 1024).done;
      }
      this.bind(next.texture, option.rect);
      this.current?.dispose();
      this.current = next;
      next = undefined;
      this.selected = value;
      this.panel.dataset.loaded = value;
      this.status.textContent = `${option.payload.size} × ${option.payload.size} · ${option.encoding.toUpperCase()}`;
    } catch (error) {
      if (this.signal.aborted) return;
      this.status.textContent = 'Could not load wall comparison: ' + String(error);
      this.select.value = this.selected;
      if (!this.current) throw error;
    } finally {
      next?.dispose();
      this.loading = false;
      if (!this.signal.aborted) this.select.disabled = false;
    }
  }

  dispose() {
    this.current?.dispose();
    this.panel.remove();
  }
}
