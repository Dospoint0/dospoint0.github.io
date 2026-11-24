import { Matrix4, Vector3, type Mesh, type PerspectiveCamera } from 'three';

/** Project native controls onto the exported XY display quad in homogeneous
 * coordinates. Browser hit testing inverts the same perspective transform. */
export class DisplayProjection {
  private readonly local = new Matrix4();
  private readonly viewport = new Matrix4();
  private readonly transform = new Matrix4();
  constructor(
    private mesh: Mesh,
    private host: HTMLElement,
  ) {
    mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox!;
    const size = bounds.getSize(new Vector3());
    this.local.makeScale(size.x / 360, -size.y / 293, 1);
    this.local.setPosition(bounds.min.x, bounds.max.y, bounds.max.z);
  }
  update(camera: PerspectiveCamera, width: number, height: number) {
    this.viewport.set(width / 2, 0, 0, width / 2, 0, -height / 2, 0, height / 2, 0, 0, 1, 0, 0, 0, 0, 1);
    this.transform
      .copy(this.viewport)
      .multiply(camera.projectionMatrix)
      .multiply(camera.matrixWorldInverse)
      .multiply(this.mesh.matrixWorld)
      .multiply(this.local);
    const e = this.transform.elements;
    // CSS depth belongs to the page. Preserve perspective division for x/y.
    e[2] = e[6] = e[14] = 0;
    e[10] = 1;
    this.host.style.transform = 'matrix3d(' + e.join(',') + ')';
  }
}
