import { Vector3, type Mesh, type PerspectiveCamera } from 'three';

/**
 * A rectangular HTML surface laid over the authored CRT. A transformed iframe layer is
 * unreliable in software compositors and under site isolation, so this keeps the iframe in
 * ordinary 2D pixels at the projected screen bounds. The terminal close-up is near fronto-
 * parallel, making the difference from the curved mesh negligible at this size.
 */
export class BunkerScreen {
  private readonly frame = document.createElement('iframe');
  private readonly point = new Vector3();
  private readonly bounds = { left: 0, top: 0, width: 1, height: 1 };

  constructor(mesh: Mesh, camera: PerspectiveCamera, private readonly host: HTMLElement, title = 'Interactive résumé') {
    const position = mesh.geometry.getAttribute('position');
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < position.count; i++) {
      const p = this.point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).project(camera);
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    this.bounds.left = Math.max(0, (minX + 1) / 2);
    this.bounds.top = Math.max(0, (1 - maxY) / 2);
    this.bounds.width = Math.min(1 - this.bounds.left, (maxX - minX) / 2);
    this.bounds.height = Math.min(1 - this.bounds.top, (maxY - minY) / 2);
    this.frame.title = title;
    this.frame.referrerPolicy = 'no-referrer';
    this.frame.allow = 'clipboard-write';
    host.style.transform = 'none';
    host.style.left = `${this.bounds.left * 100}%`;
    host.style.top = `${this.bounds.top * 100}%`;
    host.style.width = `${this.bounds.width * 100}%`;
    host.style.height = `${this.bounds.height * 100}%`;
    // CRT glass over the page: scanlines, aperture grille, phosphor flicker, a rolling refresh
    // band, tube vignette and a power-on strike. Pointer events pass through to the iframe.
    const glass = document.createElement('div');
    glass.className = 'crt-glass';
    glass.setAttribute('aria-hidden', 'true');
    host.append(this.frame, glass);
  }

  open(url: string) {
    this.frame.src = url;
    this.host.hidden = false;
  }

  close() {
    this.host.hidden = true;
    this.frame.removeAttribute('src');
  }

  update(_camera?: PerspectiveCamera, width = 1, height = 1) {
    if (this.host.hidden) return;
    const style = this.host.style;
    style.transform = 'none';
    style.left = `${this.bounds.left * width}px`;
    style.top = `${this.bounds.top * height}px`;
    style.width = `${this.bounds.width * width}px`;
    style.height = `${this.bounds.height * height}px`;
  }
}
