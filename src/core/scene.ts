import {
  Box3,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  SRGBColorSpace,
  Texture,
  Vector3,
  type Material,
  type Object3D,
} from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { pagesConfig } from '../config/pages.config';
import { sceneConfig } from '../config/scene.config';
import type { NavGroup, SceneModel, SceneWarning } from '../types';

interface BuildOptions {
  anisotropy?: number;
}

const normalizeName = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

/** Find a node by exact name, then by a GLTF-sanitised normalised name. */
export function findNode(root: Object3D, name: string): Object3D | null {
  const direct = root.getObjectByName(name);
  if (direct) return direct;
  const wanted = normalizeName(name);
  let match: Object3D | null = null;
  root.traverse((child) => {
    if (match) return;
    if (normalizeName(child.name) === wanted) match = child;
  });
  return match;
}

function meshMaterialList(mesh: Mesh): Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

function isGlassMesh(mesh: Mesh): boolean {
  return mesh.name.toLowerCase().includes('glass') || meshMaterialList(mesh).some((m) => m.name.toLowerCase().includes('glass'));
}

/**
 * Convert every baked PBR material to an unlit MeshBasicMaterial that shares the
 * existing base-colour map. This is the whole lighting model: never add lights.
 */
export function buildSceneModel(gltf: GLTF, options: BuildOptions = {}): SceneModel {
  const root = gltf.scene;
  root.updateMatrixWorld(true);

  const warnings: SceneWarning[] = [];
  const byName = new Map<string, Object3D>();
  const cameras = new Map<string, PerspectiveCamera>();
  const allMeshes: Mesh[] = [];
  const basicMaterials: MeshBasicMaterial[] = [];
  const textures = new Set<Texture>();
  const geometries = new Set<import('three').BufferGeometry>();
  const anisotropy = Math.max(1, options.anisotropy ?? sceneConfig.texture.anisotropy);

  root.traverse((child) => {
    if (child.name) byName.set(child.name, child);
    if ((child as PerspectiveCamera).isPerspectiveCamera) {
      cameras.set(child.name, child as PerspectiveCamera);
    }
    if ((child as Mesh).isMesh) allMeshes.push(child as Mesh);
  });

  for (const name of sceneConfig.nonInteractive) {
    const object = findNode(root, name);
    if (object) object.userData.nonInteractive = true;
  }

  const sourceMaterials = new Set<Material>();
  const convertMaterial = (source: Material, mesh: Mesh): Material => {
    if (isGlassMesh(mesh)) {
      const glass = new MeshBasicMaterial({
        name: `${source.name || mesh.name}_glass_runtime`,
        color: sceneConfig.glass.color,
        transparent: true,
        opacity: sceneConfig.glass.opacity,
        depthWrite: sceneConfig.glass.depthWrite,
        side: DoubleSide,
        toneMapped: true,
      });
      basicMaterials.push(glass);
      return glass;
    }

    const pbr = source as Material & {
      map?: Texture | null;
      color?: import('three').Color;
      opacity?: number;
      transparent?: boolean;
      alphaTest?: number;
      side?: import('three').Side;
      depthWrite?: boolean;
    };
    const map = pbr.map ?? null;
    if (map) {
      map.colorSpace = SRGBColorSpace;
      // GLTFLoader sets flipY=false for glTF textures; make it explicit.
      map.flipY = sceneConfig.texture.flipY;
      map.anisotropy = Math.min(anisotropy, 16);
      map.needsUpdate = true;
      textures.add(map);
    }
    const basic = new MeshBasicMaterial({
      name: `${source.name || mesh.name}_unlit`,
      map,
      color: pbr.color ?? 0xffffff,
      transparent: pbr.transparent ?? false,
      opacity: pbr.opacity ?? 1,
      alphaTest: pbr.alphaTest ?? 0,
      side: pbr.side,
      depthWrite: pbr.depthWrite,
      toneMapped: true,
      fog: false,
    });
    basicMaterials.push(basic);
    sourceMaterials.add(source);
    return basic;
  };

  for (const mesh of allMeshes) {
    if (mesh.geometry) geometries.add(mesh.geometry);
    const materials = meshMaterialList(mesh);
    const converted = materials.map((material) => convertMaterial(material, mesh));
    mesh.material = converted.length === 1 ? converted[0]! : converted;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = true;
  }
  for (const material of sourceMaterials) material.dispose();

  const nav = new Map<string, NavGroup>();
  const interactiveMeshes: Mesh[] = [];
  for (const page of pagesConfig) {
    const group = findNode(root, page.objectName);
    if (!group) {
      warnings.push({
        kind: 'object',
        name: page.objectName,
        detail: `Missing interactive group for page "${page.id}". This page will be hidden.`,
      });
      continue;
    }
    const meshes: Mesh[] = [];
    const materials: Material[] = [];
    group.traverse((child) => {
      if (!(child as Mesh).isMesh) return;
      const mesh = child as Mesh;
      mesh.userData.navId = page.id;
      mesh.userData.pageId = page.id;
      meshes.push(mesh);
      interactiveMeshes.push(mesh);
      for (const material of meshMaterialList(mesh)) materials.push(material);
    });
    const box = new Box3().setFromObject(group);
    nav.set(page.id, { id: page.id, page, root: group, meshes, materials, box });
  }

  const labelAnchor = findNode(root, 'LABEL_anchor');
  if (labelAnchor) {
    labelAnchor.updateMatrixWorld(true);
    labelAnchor.visible = false;
  } else {
    warnings.push({
      kind: 'object',
      name: 'LABEL_anchor',
      detail: 'Missing wall-text anchor; using text.config.ts fallback placement.',
    });
  }

  const canvasMesh = findNode(root, 'fancy_picture_frame_01_canvas') as Mesh | null;
  if (!canvasMesh) {
    warnings.push({ kind: 'object', name: 'fancy_picture_frame_01_canvas', detail: 'Missing painting canvas mesh.' });
  }
  const displayMesh = findNode(root, 'classic_laptop_display') as Mesh | null;
  if (!displayMesh) {
    warnings.push({ kind: 'object', name: 'classic_laptop_display', detail: 'Missing laptop display mesh.' });
  }
  const glassMesh = findNode(root, 'mantel_clock_01_glass') as Mesh | null;
  if (!glassMesh) {
    warnings.push({ kind: 'object', name: 'mantel_clock_01_glass', detail: 'Missing clock glass mesh.' });
  } else {
    const glass = new MeshBasicMaterial({
      name: 'clock_glass_runtime',
      color: sceneConfig.glass.color,
      transparent: true,
      opacity: sceneConfig.glass.opacity,
      depthWrite: sceneConfig.glass.depthWrite,
      side: DoubleSide,
      toneMapped: true,
    });
    glassMesh.material = glass;
    basicMaterials.push(glass);
  }

  const cableCurve = findNode(root, 'vintage_radio_transceiver_cable_curve');
  if (cableCurve) cableCurve.visible = false;

  const expectedCameras = ['CAM_home', ...pagesConfig.map((p) => p.focusCamera)];
  const seen = new Set<string>();
  for (const name of expectedCameras) {
    if (seen.has(name)) continue;
    seen.add(name);
    if (!cameras.has(name)) {
      warnings.push({
        kind: 'camera',
        name,
        detail: 'Missing from the GLB; using a config fallback pose extracted from the Blender file.',
      });
    }
  }

  // Surface contract mismatches once, clearly, at startup.
  for (const warning of warnings) {
    const level = warning.kind === 'optional' ? 'info' : 'warn';
    console[level](`[scene] ${warning.name}: ${warning.detail}`);
  }
  if (warnings.some((w) => w.kind === 'camera')) {
    console.warn('[scene] The exported GLB contains no cameras. Fallback CAM_ poses live in src/config/camera.config.ts.');
  }
  console.info(
    `[scene] ${allMeshes.length} meshes, ${nav.size} NAV groups, ${cameras.size} cameras, ${warnings.length} contract warning(s).`,
  );

  const dispose = (): void => {
    for (const geometry of geometries) geometry.dispose();
    for (const texture of textures) texture.dispose();
    for (const material of basicMaterials) material.dispose();
    root.removeFromParent();
  };

  return {
    root,
    byName,
    cameras,
    nav,
    interactiveMeshes,
    labelAnchor,
    canvasMesh,
    displayMesh,
    glassMesh,
    allMeshes,
    basicMaterials,
    textures: [...textures],
    geometries: [...geometries],
    warnings,
    dispose,
  };
}

/** Compute the world-space axes/size of the LABEL_anchor plane. */
export function labelAnchorMetrics(anchor: Object3D): {
  position: Vector3;
  normal: Vector3;
  up: Vector3;
  right: Vector3;
  width: number;
  height: number;
} {
  anchor.updateMatrixWorld(true);
  const position = anchor.getWorldPosition(new Vector3());
  // LABEL_anchor is a Blender plane in local XZ (normal +Y).
  const normal = new Vector3(0, 1, 0).transformDirection(anchor.matrixWorld).normalize();
  const worldUp = new Vector3(0, 1, 0);
  const up = worldUp.clone().sub(normal.clone().multiplyScalar(worldUp.dot(normal))).normalize();
  const right = new Vector3().crossVectors(up, normal).normalize();
  const box = new Box3().setFromObject(anchor);
  const size = box.getSize(new Vector3());
  // The two largest dimensions are the in-plane width/height.
  const dims = [size.x, size.y, size.z].sort((a, b) => a - b);
  const height = dims[1] ?? size.y;
  const width = dims[2] ?? size.x;
  return { position, normal, up, right, width, height };
}
