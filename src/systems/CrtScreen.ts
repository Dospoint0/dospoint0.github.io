import {
  CanvasTexture,
  Color,
  DoubleSide,
  Mesh,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type IUniform,
} from 'three';
import { gsap } from 'gsap';
import { crtConfig } from '../config/crt.config';
import { GithubFeed, type GithubData } from './GithubFeed';
import type { LaptopPageParams, PageConfig, SceneModel } from '../types';

interface CrtUniforms {
  [key: string]: IUniform;
  tDiffuse: IUniform<CanvasTexture>;
  uTime: IUniform<number>;
  uPower: IUniform<number>;
  uWarmup: IUniform<number>;
  uWarmupFlicker: IUniform<number>;
  uScanlineIntensity: IUniform<number>;
  uScanlineCount: IUniform<number>;
  uBarrel: IUniform<number>;
  uRgbMask: IUniform<number>;
  uBloom: IUniform<number>;
  uBloomThreshold: IUniform<number>;
  uGlowColor: IUniform<Color>;
  uVignette: IUniform<number>;
  uFlicker: IUniform<number>;
  uNoise: IUniform<number>;
  uWarmth: IUniform<number>;
  uContrast: IUniform<number>;
  uSaturation: IUniform<number>;
  uTexSize: IUniform<Vector2>;
  uFlipX: IUniform<number>;
  uFlipY: IUniform<number>;
  uRotate90: IUniform<number>;
  uIdlePower: IUniform<number>;
}

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float uTime;
  uniform float uPower;
  uniform float uWarmup;
  uniform float uWarmupFlicker;
  uniform float uScanlineIntensity;
  uniform float uScanlineCount;
  uniform float uBarrel;
  uniform float uRgbMask;
  uniform float uBloom;
  uniform float uBloomThreshold;
  uniform vec3 uGlowColor;
  uniform float uVignette;
  uniform float uFlicker;
  uniform float uNoise;
  uniform float uWarmth;
  uniform float uContrast;
  uniform float uSaturation;
  uniform vec2 uTexSize;
  uniform float uFlipX;
  uniform float uFlipY;
  uniform float uRotate90;
  uniform float uIdlePower;
  varying vec2 vUv;

  float crtHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  vec3 grade(vec3 c) {
    c *= vec3(1.0 + uWarmth * 0.08, 1.0, 1.0 - uWarmth * 0.08);
    c = (c - 0.5) * uContrast + 0.5;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, uSaturation);
    return c;
  }

  void main() {
    vec2 uv = vUv;
    // Barrel / screen curvature.
    vec2 centered = uv * 2.0 - 1.0;
    centered *= 1.0 + uBarrel * dot(centered, centered) * 0.55;
    vec2 buv = centered * 0.5 + 0.5;

    bool outside = buv.x < 0.0 || buv.x > 1.0 || buv.y < 0.0 || buv.y > 1.0;

    vec2 tuv = buv;
    if (uRotate90 > 0.5) tuv = vec2(tuv.y, 1.0 - tuv.x);
    if (uFlipX > 0.5) tuv.x = 1.0 - tuv.x;
    if (uFlipY > 0.5) tuv.y = 1.0 - tuv.y;
    tuv = clamp(tuv, vec2(0.001), vec2(0.999));

    vec3 color = texture2D(tDiffuse, tuv).rgb;

    // Cheap phosphor bloom: four blur taps, thresholded.
    vec3 glow = vec3(0.0);
    vec2 px = 1.0 / uTexSize;
    glow += texture2D(tDiffuse, tuv + vec2(px.x * 2.0, 0.0)).rgb;
    glow += texture2D(tDiffuse, tuv - vec2(px.x * 2.0, 0.0)).rgb;
    glow += texture2D(tDiffuse, tuv + vec2(0.0, px.y * 2.0)).rgb;
    glow += texture2D(tDiffuse, tuv - vec2(0.0, px.y * 2.0)).rgb;
    glow *= 0.25;
    glow = max(glow - uBloomThreshold, vec3(0.0)) * uBloom;

    // RGB aperture mask, aligned to the virtual 1024×832 screen.
    float maskCell = mod(floor(tuv.x * uTexSize.x), 3.0);
    vec3 mask = vec3(
      maskCell < 1.0 ? 1.0 : 0.78,
      maskCell > 0.5 && maskCell < 1.5 ? 1.0 : 0.78,
      maskCell > 1.5 ? 1.0 : 0.78
    );
    color = mix(color, color * mask, uRgbMask);

    // Scanlines + a warm scanline that slides during power-on.
    float scan = 0.5 + 0.5 * sin(buv.y * uScanlineCount * 6.2831853);
    color *= 1.0 - uScanlineIntensity * scan;
    float scanlinePos = abs(buv.y - 0.5);
    float warmBand = smoothstep(0.0, 0.035, uWarmup * 0.55 - scanlinePos);
    color *= mix(0.22, 1.0, warmBand);
    float travelling = smoothstep(0.0, 0.05, 0.035 - abs(scanlinePos - (1.0 - uWarmup) * 0.55));
    color += uGlowColor * travelling * (1.0 - uWarmup) * uWarmupFlicker;

    // Vignette + rounded CRT edge falloff.
    vec2 vc = uv - 0.5;
    float vignette = 1.0 - smoothstep(0.26, 0.72, length(vc * vec2(1.0, 1.12)));
    color *= mix(1.0, vignette, uVignette);
    float edge = smoothstep(0.0, 0.012, min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)));
    color *= edge;

    // Bloom, flicker, grain.
    color += glow * uGlowColor;
    float flicker = 1.0 + sin(uTime * 47.0) * uFlicker * (0.6 + 0.4 * uWarmup);
    color *= flicker;
    float grain = (crtHash(gl_FragCoord.xy + floor(uTime * 24.0)) - 0.5) * uNoise;
    color += grain;

    color = grade(max(color, vec3(0.0)));
    color *= uPower;
    if (outside) color = vec3(0.0);

    gl_FragColor = vec4(color, 1.0);
  }
`;

export class CrtScreen {
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;
  readonly uniforms: CrtUniforms;
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;
  private readonly feed: GithubFeed;
  private readonly page: LaptopPageParams;
  private data: GithubData | null = null;
  private powerTween: gsap.core.Tween | null = null;
  private warmTween: gsap.core.Tween | null = null;
  private disposed = false;
  private focused = false;
  private readonly unsubscribe: () => void;

  constructor(model: SceneModel, page: PageConfig, feed: GithubFeed) {
    const mesh = model.displayMesh;
    if (!mesh) throw new Error('Laptop display mesh is missing');
    this.mesh = mesh;
    // The baked lid's glass box covers the display plane; float the runtime
    // screen just in front of it so the CRT content is visible from the room.
    mesh.updateMatrixWorld(true);
    const normal = new Vector3(0, 0, 1).transformDirection(mesh.matrixWorld).normalize();
    const worldPos = mesh.getWorldPosition(new Vector3()).addScaledVector(normal, crtConfig.display.forwardOffset);
    if (mesh.parent) {
      mesh.parent.updateMatrixWorld(true);
      mesh.position.copy(mesh.parent.worldToLocal(worldPos));
      mesh.updateMatrixWorld(true);
    }
    this.page = page.params as LaptopPageParams;

    this.canvas = document.createElement('canvas');
    this.canvas.width = this.page.screenWidth || crtConfig.display.width;
    this.canvas.height = this.page.screenHeight || crtConfig.display.height;
    const ctx = this.canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('2D canvas is unavailable');
    this.ctx = ctx;

    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.flipY = false;
    this.texture.anisotropy = 8;
    this.texture.needsUpdate = true;

    this.uniforms = {
      tDiffuse: { value: this.texture },
      uTime: { value: 0 },
      uPower: { value: 0.15 },
      uWarmup: { value: 1 },
      uWarmupFlicker: { value: crtConfig.display.warmupFlicker },
      uScanlineIntensity: { value: crtConfig.shader.scanlineIntensity },
      uScanlineCount: { value: crtConfig.shader.scanlineCount },
      uBarrel: { value: crtConfig.shader.barrel },
      uRgbMask: { value: crtConfig.shader.rgbMask },
      uBloom: { value: crtConfig.shader.bloom },
      uBloomThreshold: { value: crtConfig.shader.bloomThreshold },
      uGlowColor: { value: new Color(crtConfig.shader.glowColor) },
      uVignette: { value: crtConfig.shader.vignette },
      uFlicker: { value: crtConfig.shader.flicker },
      uNoise: { value: crtConfig.shader.noise },
      uWarmth: { value: crtConfig.shader.warmth },
      uContrast: { value: crtConfig.shader.contrast },
      uSaturation: { value: crtConfig.shader.saturation },
      uTexSize: { value: new Vector2(this.canvas.width, this.canvas.height) },
      uFlipX: { value: crtConfig.display.flipX ? 1 : 0 },
      uFlipY: { value: crtConfig.display.flipY ? 1 : 0 },
      uRotate90: { value: crtConfig.display.rotate90 ? 1 : 0 },
      uIdlePower: { value: crtConfig.display.idlePower },
    };

    this.material = new ShaderMaterial({
      name: 'crt_screen',
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader,
      side: DoubleSide,
      toneMapped: true,
    });
    this.mesh.material = this.material;

    this.feed = feed;
    this.unsubscribe = feed.onUpdate((data) => {
      this.data = data;
      this.draw();
    });
    this.drawLoading();
    void this.loadData();
  }

  private async loadData(): Promise<void> {
    this.drawLoading();
    await this.feed.load();
    this.draw();
    if (this.focused) this.powerOn();
    else this.powerTo(crtConfig.display.idlePower, 0.7);
  }

  get isFocused(): boolean {
    return this.focused;
  }

  setFocused(focused: boolean): void {
    this.focused = focused;
    if (focused) this.powerOn();
    else this.powerTo(crtConfig.display.idlePower, 0.55);
  }

  powerOn(): void {
    if (this.disposed) return;
    this.powerTween?.kill();
    this.warmTween?.kill();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = reduced ? 0.16 : crtConfig.display.powerOnDurationMs / 1000;
    this.uniforms.uWarmup.value = 0;
    this.warmTween = gsap.to(this.uniforms.uWarmup, {
      value: 1,
      duration,
      ease: 'power2.out',
    });
    const proxy = { value: this.uniforms.uPower.value };
    this.powerTween = gsap.to(proxy, {
      value: 1,
      duration,
      ease: reduced ? 'power1.out' : 'steps(16)',
      onUpdate: () => {
        this.uniforms.uPower.value = proxy.value;
      },
    });
  }

  powerTo(value: number, seconds: number): void {
    this.powerTween?.kill();
    this.warmTween?.kill();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const d = reduced ? 0.12 : seconds;
    this.powerTween = gsap.to(this.uniforms.uPower, { value, duration: d, ease: 'power2.out' });
    this.warmTween = gsap.to(this.uniforms.uWarmup, { value: 1, duration: d, ease: 'power2.out' });
  }

  update(_delta: number, elapsed: number): void {
    this.uniforms.uTime.value = elapsed;
    // Idle power should follow config changes from the debug GUI.
    if (this.uniforms.uIdlePower.value !== crtConfig.display.idlePower) {
      this.uniforms.uIdlePower.value = crtConfig.display.idlePower;
    }
  }

  applySettings(): void {
    const s = crtConfig.shader;
    this.uniforms.uScanlineIntensity.value = s.scanlineIntensity;
    this.uniforms.uScanlineCount.value = s.scanlineCount;
    this.uniforms.uBarrel.value = s.barrel;
    this.uniforms.uRgbMask.value = s.rgbMask;
    this.uniforms.uBloom.value = s.bloom;
    this.uniforms.uBloomThreshold.value = s.bloomThreshold;
    this.uniforms.uGlowColor.value.set(s.glowColor);
    this.uniforms.uVignette.value = s.vignette;
    this.uniforms.uFlicker.value = s.flicker;
    this.uniforms.uNoise.value = s.noise;
    this.uniforms.uWarmth.value = s.warmth;
    this.uniforms.uContrast.value = s.contrast;
    this.uniforms.uSaturation.value = s.saturation;
    this.uniforms.uIdlePower.value = crtConfig.display.idlePower;
    this.uniforms.uWarmupFlicker.value = crtConfig.display.warmupFlicker;
    this.uniforms.uFlipX.value = crtConfig.display.flipX ? 1 : 0;
    this.uniforms.uFlipY.value = crtConfig.display.flipY ? 1 : 0;
    this.uniforms.uRotate90.value = crtConfig.display.rotate90 ? 1 : 0;
  }

  refreshContent(): void {
    this.draw();
  }

  get isOffline(): boolean {
    return !this.data || this.data.source === 'error';
  }

  async retry(): Promise<void> {
    this.drawLoading();
    await this.feed.load(true);
    this.draw();
  }

  private drawLoading(): void {
    const { ctx, canvas } = this;
    const c = crtConfig.content;
    ctx.fillStyle = c.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    this.drawChrome('ESTABLISHING UPLINK');
    ctx.fillStyle = c.green;
    ctx.font = `600 34px ${c.fontFamily}`;
    ctx.textAlign = 'left';
    ctx.fillText('ESTABLISHING UPLINK', 54, 350);
    ctx.fillStyle = c.dim;
    ctx.font = `400 24px ${c.fontFamily}`;
    ctx.fillText('GET /users/Dospoint0', 54, 395);
    ctx.fillText('GET /users/Dospoint0/repos', 54, 430);
    ctx.fillText('GET /users/Dospoint0/events/public', 54, 465);
    const t = (performance.now() / 1000) % 2;
    ctx.fillStyle = c.bright;
    for (let i = 0; i < 3; i++) {
      ctx.globalAlpha = (Math.floor(t * 2) % 4) === i ? 1 : 0.22;
      ctx.fillRect(54 + i * 18, 500, 10, 10);
    }
    ctx.globalAlpha = 1;
    this.texture.needsUpdate = true;
  }

  private draw(): void {
    if (this.disposed) return;
    const { ctx, canvas } = this;
    const c = crtConfig.content;
    const data = this.data;
    ctx.fillStyle = c.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (!data || data.source === 'error') {
      this.drawOffline(data);
      this.texture.needsUpdate = true;
      return;
    }
    const profile = data.profile;
    if (!profile) {
      this.drawOffline(data);
      this.texture.needsUpdate = true;
      return;
    }

    const cached = data.source === 'cache' || data.source === 'stale';
    this.drawChrome(cached ? (data.source === 'stale' ? 'STALE CACHE' : 'CACHED') : 'LIVE');

    // Prompt
    ctx.textAlign = 'left';
    ctx.fillStyle = c.green;
    ctx.font = `500 22px ${c.fontFamily}`;
    ctx.fillText('dospoint0@attic:~$', 48, 116);
    ctx.fillStyle = c.bright;
    ctx.fillText('gh api /users/Dospoint0 --jq ".login,.name,.bio"', 330, 116);

    // Profile block
    ctx.strokeStyle = c.dim;
    ctx.globalAlpha = 0.6;
    this.roundRect(44, 142, 936, 194, 8);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = c.panel;
    this.roundRect(45, 143, 934, 192, 7);
    ctx.fill();

    // avatar disc
    ctx.fillStyle = c.green;
    ctx.beginPath();
    ctx.arc(132, 238, 55, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = c.background;
    ctx.font = `700 38px ${c.fontFamily}`;
    ctx.textAlign = 'center';
    ctx.fillText('D0', 132, 249);
    ctx.textAlign = 'left';

    ctx.fillStyle = c.bright;
    ctx.font = `700 38px ${c.fontFamily}`;
    ctx.fillText(profile.name || profile.login, 214, 204);
    ctx.fillStyle = c.dim;
    ctx.font = `400 21px ${c.fontFamily}`;
    ctx.fillText(`@${profile.login}  ·  joined ${profile.created_at.slice(0, 4)}  ·  ${profile.location ?? 'somewhere'}` , 214, 235);
    ctx.fillStyle = c.green;
    ctx.font = `400 20px ${c.fontFamily}`;
    this.wrapText(profile.bio || 'No bio on file. The README is the bio.', 214, 270, 720, 25, 2);

    const stats: Array<[string, number]> = [
      ['REPOS', profile.public_repos],
      ['FOLLOWERS', profile.followers],
      ['FOLLOWING', profile.following],
      ['STARS', data.repos.reduce((sum, repo) => sum + repo.stargazers_count, 0)],
    ];
    stats.forEach(([label, value], index) => {
      const x = 660 + index * 78;
      ctx.fillStyle = c.dim;
      ctx.font = `400 13px ${c.fontFamily}`;
      ctx.fillText(label, x, 195);
      ctx.fillStyle = c.bright;
      ctx.font = `700 24px ${c.fontFamily}`;
      ctx.fillText(String(value), x, 222);
    });

    // Divider
    ctx.fillStyle = c.dim;
    ctx.globalAlpha = 0.45;
    ctx.fillRect(44, 360, 936, 1);
    ctx.globalAlpha = 1;

    // Repos column
    ctx.fillStyle = c.amber;
    ctx.font = `700 17px ${c.fontFamily}`;
    ctx.fillText('RECENT REPOS', 48, 392);
    ctx.fillStyle = c.dim;
    ctx.font = `400 13px ${c.fontFamily}`;
    ctx.fillText(`sorted by last push`, 188, 392);

    const repos = data.repos.slice(0, 4);
    repos.forEach((repo, index) => {
      const y = 420 + index * 82;
      ctx.fillStyle = index % 2 === 0 ? 'rgba(142,240,168,0.035)' : 'rgba(0,0,0,0)';
      ctx.fillRect(44, y, 592, 70);
      ctx.fillStyle = c.bright;
      ctx.font = `600 20px ${c.fontFamily}`;
      ctx.fillText(this.ellipsize(repo.name, 470), 56, y + 26);
      ctx.fillStyle = c.dim;
      ctx.font = `400 14px ${c.fontFamily}`;
      const meta = `${repo.language ?? 'text'} · ★ ${repo.stargazers_count} · ${this.ago(repo.pushed_at || repo.updated_at)}`;
      ctx.fillText(meta, 56, y + 50);
      ctx.fillStyle = c.green;
      ctx.font = `400 14px ${c.fontFamily}`;
      this.wrapText(repo.description || 'No description.', 56, y + 66, 540, 17, 1);
      ctx.fillStyle = c.green;
      ctx.fillRect(620, y + 16, 4, 38);
    });
    if (repos.length === 0) {
      ctx.fillStyle = c.dim;
      ctx.font = `400 18px ${c.fontFamily}`;
      ctx.fillText('No public repositories returned.', 56, 450);
    }

    // Activity column
    ctx.fillStyle = c.amber;
    ctx.font = `700 17px ${c.fontFamily}`;
    ctx.fillText('ACTIVITY', 664, 392);
    data.activity.slice(0, 4).forEach((activity, index) => {
      const y = 424 + index * 76;
      ctx.fillStyle = c.green;
      ctx.font = `700 18px ${c.fontFamily}`;
      ctx.fillText('›', 664, y);
      ctx.fillStyle = c.bright;
      ctx.font = `500 15px ${c.fontFamily}`;
      ctx.fillText(this.ellipsize(activity.repo, 300), 684, y);
      ctx.fillStyle = c.dim;
      ctx.font = `400 13px ${c.fontFamily}`;
      ctx.fillText(`${ACTIVITY_LABEL(activity.type)} · ${this.ago(activity.at)}`, 684, y + 22);
    });
    if (data.activity.length === 0) {
      ctx.fillStyle = c.dim;
      ctx.font = `400 15px ${c.fontFamily}`;
      ctx.fillText('No public activity yet.', 684, 430);
    }

    // Footer
    ctx.fillStyle = c.dim;
    ctx.globalAlpha = 0.5;
    ctx.fillRect(44, 774, 936, 1);
    ctx.globalAlpha = 1;
    ctx.fillStyle = c.dim;
    ctx.font = `400 13px ${c.fontFamily}`;
    const status = data.error ? 'OFFLINE' : data.source === 'stale' ? 'STALE' : 'ONLINE';
    ctx.fillText(`${status}  ·  ${data.source.toUpperCase()}  ·  ${this.ago(new Date(data.fetchedAt).toISOString())}  ·  RATE ${data.rateRemaining ?? '?'} / 60`, 48, 802);
    ctx.textAlign = 'right';
    ctx.fillStyle = c.green;
    ctx.fillText('[L] OPEN GITHUB PROFILE', 974, 802);
    ctx.textAlign = 'left';

    this.texture.needsUpdate = true;
  }

  private drawOffline(data: GithubData | null): void {
    const { ctx } = this;
    const c = crtConfig.content;
    this.drawChrome('NO SIGNAL');
    ctx.fillStyle = c.red;
    ctx.font = `700 62px ${c.fontFamily}`;
    ctx.textAlign = 'left';
    ctx.fillText('NO SIGNAL', 54, 320);
    ctx.fillStyle = c.amber;
    ctx.font = `400 20px ${c.fontFamily}`;
    const message = data?.error ?? 'GitHub could not be reached.';
    this.wrapText(message, 54, 370, 900, 28, 3);
    ctx.fillStyle = c.dim;
    ctx.font = `400 17px ${c.fontFamily}`;
    ctx.fillText('The terminal still works. The uplink is just shy.', 54, 470);
    ctx.fillText('Retrying automatically is disabled to protect the 60 req/h limit.', 54, 500);
    ctx.fillStyle = c.green;
    ctx.font = `500 16px ${c.fontFamily}`;
    ctx.fillText('CACHE: sessionStorage · TTL 10m · unauthenticated API', 54, 570);
    ctx.fillStyle = c.bright;
    ctx.font = `400 18px ${c.fontFamily}`;
    ctx.fillText('[ OFFLINE ]', 54, 640);
    ctx.strokeStyle = c.red;
    ctx.globalAlpha = 0.55;
    this.roundRect(44, 632, 128, 38, 5);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.textAlign = 'right';
    ctx.fillStyle = c.dim;
    ctx.font = `400 13px ${c.fontFamily}`;
    ctx.fillText(`github.com/${crtConfig.github.username}`, 972, 802);
    ctx.textAlign = 'left';
  }

  private drawChrome(badge: string): void {
    const { ctx, canvas } = this;
    const c = crtConfig.content;
    ctx.fillStyle = c.panel;
    ctx.fillRect(0, 0, canvas.width, 64);
    ctx.fillStyle = c.dim;
    ctx.globalAlpha = 0.5;
    ctx.fillRect(0, 64, canvas.width, 1);
    ctx.globalAlpha = 1;
    ctx.fillStyle = c.green;
    ctx.beginPath();
    ctx.arc(30, 32, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = c.bright;
    ctx.font = `600 18px ${c.fontFamily}`;
    ctx.textAlign = 'left';
    ctx.fillText('DOSPOINT0 // GITHUB UPLINK', 48, 38);
    ctx.textAlign = 'right';
    ctx.fillStyle = c.dim;
    ctx.font = `400 14px ${c.fontFamily}`;
    ctx.fillText(`${badge}  ·  SSH-SECURE  ·  ${new Date().toUTCString().slice(17, 25)} UTC`, 980, 38);
    ctx.textAlign = 'left';
  }

  private wrapText(text: string, x: number, y: number, maxWidth: number, lineHeight: number, maxLines: number): void {
    const { ctx } = this;
    const words = text.split(/\s+/);
    let line = '';
    let lineIndex = 0;
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && line) {
        ctx.fillText(line, x, y + lineIndex * lineHeight);
        line = word;
        lineIndex++;
        if (lineIndex >= maxLines) return;
      } else {
        line = test;
      }
    }
    if (lineIndex < maxLines) ctx.fillText(line, x, y + lineIndex * lineHeight);
  }

  private ellipsize(text: string, maxWidth: number): string {
    if (this.ctx.measureText(text).width <= maxWidth) return text;
    let output = text;
    while (output.length > 1 && this.ctx.measureText(`${output}…`).width > maxWidth) {
      output = output.slice(0, -1);
    }
    return `${output}…`;
  }

  private ago(iso: string): string {
    const then = new Date(iso).getTime();
    if (!Number.isFinite(then)) return 'unknown';
    const seconds = Math.max(1, Math.floor((Date.now() - then) / 1000));
    if (seconds < 60) return `${seconds}s ago`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days}d ago`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months}mo ago`;
    return `${Math.floor(months / 12)}y ago`;
  }

  private roundRect(x: number, y: number, w: number, h: number, r: number): void {
    const { ctx } = this;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  dispose(): void {
    this.disposed = true;
    this.unsubscribe();
    this.powerTween?.kill();
    this.warmTween?.kill();
    this.texture.dispose();
    this.material.dispose();
  }
}

const ACTIVITY_LABEL = (type: string): string => {
  switch (type) {
    case 'PushEvent': return 'push';
    case 'PullRequestEvent': return 'pull request';
    case 'IssuesEvent': return 'issue';
    case 'CreateEvent': return 'create';
    case 'WatchEvent': return 'star';
    case 'ForkEvent': return 'fork';
    default: return 'update';
  }
};
