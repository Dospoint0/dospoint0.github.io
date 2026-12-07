import { ExternalTexture, LinearSRGBColorSpace, type WebGLRenderer } from 'three';
import type { Encoding, DecodedMip } from './streamFormat';

/** Owns the native handle. Three's public ExternalTexture API only borrows it. */
export class StreamUpload {
  readonly texture: ExternalTexture;
  private readonly gl: WebGL2RenderingContext;
  private readonly handle: WebGLTexture;
  private readonly format: number;
  private readonly type: number;
  private readonly bytesPerTexel: number;
  private level = 0;
  private row = 0;
  private fence: WebGLSync | null = null;

  constructor(private readonly renderer: WebGLRenderer, private readonly mips: DecodedMip[], encoding: Encoding) {
    const gl = this.gl = renderer.getContext() as WebGL2RenderingContext;
    const handle = gl.createTexture();
    if (!handle) throw Error('Could not allocate texture handle');
    this.handle = handle;
    this.format = encoding === 'rgb9e5' ? gl.RGB : gl.RGBA;
    this.type = encoding === 'rgb9e5' ? gl.UNSIGNED_INT_5_9_9_9_REV : gl.HALF_FLOAT;
    this.bytesPerTexel = encoding === 'rgb9e5' ? 4 : 8;
    const internal = encoding === 'rgb9e5' ? gl.RGB9_E5 : gl.RGBA16F;
    const texture = this.texture = new ExternalTexture(handle);
    texture.colorSpace = LinearSRGBColorSpace;
    try {
      gl.bindTexture(gl.TEXTURE_2D, handle);
      gl.texStorage2D(gl.TEXTURE_2D, mips.length, internal, mips[0].size, mips[0].size);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, renderer.capabilities.getMaxAnisotropy()));
      if (gl.isContextLost()) throw Error('WebGL context lost during HDR texture allocation');
    } catch (error) {
      this.dispose();
      throw error;
    } finally {
      renderer.resetState();
    }
  }

  advance(byteBudget: number) {
    const gl = this.gl;
    const start = performance.now();
    if (this.fence) {
      const status = gl.clientWaitSync(this.fence, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED) return { done: false, submitted: 0 };
      gl.deleteSync(this.fence);
      this.fence = null;
      if (status === gl.WAIT_FAILED || gl.getError() !== gl.NO_ERROR) throw Error('GPU rejected HDR mip upload');
      this.mips.length = 0;
      return { done: true, submitted: 0 };
    }
    let submitted = 0;
    try {
      gl.bindTexture(gl.TEXTURE_2D, this.handle);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      while (this.level < this.mips.length && submitted < byteBudget) {
        const { size, data } = this.mips[this.level];
        const rowBytes = size * this.bytesPerTexel;
        if (submitted && byteBudget - submitted < rowBytes) break;
        const rows = Math.min(size - this.row, Math.max(1, Math.floor((byteBudget - submitted) / rowBytes)));
        const offset = this.row * rowBytes / data.BYTES_PER_ELEMENT;
        const count = rows * rowBytes / data.BYTES_PER_ELEMENT;
        gl.texSubImage2D(gl.TEXTURE_2D, this.level, 0, this.row, size, rows,
          this.format, this.type, data.subarray(offset, offset + count));
        this.row += rows;
        submitted += rows * rowBytes;
        if (this.row === size) {
          this.row = 0;
          this.level++;
        }
      }
      if (this.level === this.mips.length) {
        this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        if (!this.fence) throw Error('Unable to synchronize the HDR mip upload');
        gl.flush();
      }
      return { done: false, submitted, ms: performance.now() - start };
    } finally {
      this.renderer.resetState();
    }
  }

  dispose() {
    this.mips.length = 0;
    if (this.fence) this.gl.deleteSync(this.fence);
    this.texture.dispose();
    this.gl.deleteTexture(this.handle);
  }
}
