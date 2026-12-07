import {
  Box3, DoubleSide, Matrix4, Mesh, MeshDistanceMaterial, MeshPhysicalMaterial,
  MeshStandardMaterial, PCFShadowMap, PointLight, SkinnedMesh, Vector3,
  type Object3D, type WebGLRenderer,
} from 'three';

function isGlass(mesh: Mesh, material: MeshStandardMaterial) {
  return (material instanceof MeshPhysicalMaterial && material.transmission > 0) ||
    /^(glass(?:_|$)|glass_low)/i.test(mesh.name) ||
    /^(glass(?:_|$)|industrial_wall_lamp_glass)/i.test(material.name);
}

class MeshState {
  private readonly matrix = new Matrix4();
  private geometry: Mesh['geometry'];
  private version = -1;
  private visible = false;
  private casts = false;
  private receives = false;
  private readonly morph: number[] = [];

  constructor(readonly mesh: Mesh) {
    this.geometry = mesh.geometry;
  }

  changed() {
    const mesh = this.mesh;
    let visible = mesh.visible;
    for (let parent = mesh.parent; visible && parent; parent = parent.parent) visible = parent.visible;
    const position = mesh.geometry.getAttribute('position');
    const version = 'version' in position ? position.version : position.data.version;
    const influences = mesh.morphTargetInfluences ?? [];
    const changed = !this.matrix.equals(mesh.matrixWorld) || this.geometry !== mesh.geometry ||
      version !== this.version || visible !== this.visible || mesh.castShadow !== this.casts ||
      mesh.receiveShadow !== this.receives || influences.length !== this.morph.length ||
      influences.some((weight, i) => weight !== this.morph[i]) || (visible && mesh instanceof SkinnedMesh);
    this.matrix.copy(mesh.matrixWorld);
    if (version !== this.version && mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    if (visible && mesh instanceof SkinnedMesh) mesh.computeBoundingBox();
    this.geometry = mesh.geometry;
    this.version = version;
    this.visible = visible;
    this.casts = mesh.castShadow;
    this.receives = mesh.receiveShadow;
    this.morph.length = influences.length;
    influences.forEach((weight, i) => { this.morph[i] = weight; });
    return changed;
  }

  includesInBounds() {
    return this.visible && (this.casts || this.receives);
  }
}

export class BunkerShadows {
  private readonly meshes: MeshState[] = [];
  private readonly materials = new Set<MeshDistanceMaterial>();
  private readonly lightPositions = new Map<PointLight, Vector3>();
  private readonly bounds = new Box3();
  private readonly meshBounds = new Box3();
  private readonly point = new Vector3();
  private dirty = true;

  constructor(root: Object3D, private readonly renderer: WebGLRenderer) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    renderer.shadowMap.autoUpdate = false;
    root.traverse(node => {
      if (node instanceof PointLight) {
        const shadow = node.shadow;
        node.castShadow = true;
        shadow.autoUpdate = false;
        const nearby = node.name === 'desk_lamp_light';
        shadow.mapSize.setScalar(nearby && renderer.capabilities.maxTextureSize >= 4096 ? 1024 : 512);
        shadow.bias = -0.00004;
        shadow.normalBias = nearby ? 0.001 : 0.0015;
        shadow.radius = node.name.startsWith('wall_light') ? 1.5 : 1;
        this.lightPositions.set(node, new Vector3());
      }
      if (!(node instanceof Mesh) || !(node.material instanceof MeshStandardMaterial)) return;
      const material = node.material;
      if (isGlass(node, material)) return;
      node.receiveShadow = true;
      // These two atlases contain opaque lamp hardware and radio housing, besides cutout pixels.
      const cutout = material.transparent && (material.name === 'initialShadingGroup_1001' || node.name === 'final_low_dark_0');
      node.castShadow = !material.transparent || cutout;
      if (cutout || node.name === 'floor' || node.name === 'front_wall') {
        const depth = new MeshDistanceMaterial();
        node.customDistanceMaterial = depth;
        // Three copies the visible material's settings onto the distance material before this hook.
        node.onBeforeShadow = () => {
          depth.side = DoubleSide;
          if (cutout) depth.alphaTest = 0.5;
        };
        this.materials.add(depth);
      }
      this.meshes.push(new MeshState(node));
    });
    this.update(root);
  }

  invalidate() {
    this.dirty = true;
  }

  update(root: Object3D) {
    root.updateMatrixWorld();
    let meshesChanged = this.dirty;
    for (const state of this.meshes) {
      if (state.changed()) meshesChanged = true;
    }
    const moved: PointLight[] = [];
    for (const [light, position] of this.lightPositions) {
      this.point.setFromMatrixPosition(light.matrixWorld);
      if (!position.equals(this.point)) {
        position.copy(this.point);
        moved.push(light);
      }
    }
    const lights = meshesChanged ? [...this.lightPositions.keys()] : moved;
    this.dirty = false;
    if (!lights.length) return false;
    this.renderer.shadowMap.needsUpdate = true;
    for (const light of lights) {
      const position = this.lightPositions.get(light)!;
      let near = Infinity;
      let far = 0;
      for (const state of this.meshes) {
        if (!state.includesInBounds()) continue;
        this.bounds.makeEmpty().setFromObject(state.mesh);
        if (this.bounds.isEmpty()) continue;
        near = Math.min(near, this.bounds.distanceToPoint(position));
        this.meshBounds.copy(this.bounds).translate(this.point.copy(position).negate());
        const { min, max } = this.meshBounds;
        far = Math.max(far, Math.hypot(
          Math.max(Math.abs(min.x), Math.abs(max.x)),
          Math.max(Math.abs(min.y), Math.abs(max.y)),
          Math.max(Math.abs(min.z), Math.abs(max.z)),
        ));
      }
      if (far > 0) {
        const camera = light.shadow.camera;
        // Each face sees 90 degrees. The nearest face-space depth can be distance / sqrt(3).
        camera.near = Math.max(0.005, Math.min(0.05, near * 0.5 / Math.sqrt(3)));
        camera.far = far + 0.08;
        camera.updateProjectionMatrix();
      }
      light.shadow.needsUpdate = true;
    }
    return true;
  }

  dispose() {
    for (const material of this.materials) material.dispose();
    for (const light of this.lightPositions.keys()) light.shadow.dispose();
  }
}
