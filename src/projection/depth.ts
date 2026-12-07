import {
  Mesh, MeshBasicMaterial, PlaneGeometry, Raycaster, Scene,
  type Camera, type Object3D, type Side, type Vector2,
} from 'three';

// These dedicated overlay meshes still stop objects behind them. A biased depth material leaves
// room for coplanar ink/emission without lifting the source geometry or making holes in the depth.
const receivers = new Set(['NAV_computer_screen', 'CAL_day_text', 'CAL_weekday_text', 'CAL_month_text', 'about_me_paper']);
const handPivots = new Set(['time-hours', 'time-minutes', 'time-second']);
const mixedLampParts = new Set(['defaultMaterial016', 'defaultMaterial024', 'defaultMaterial029', 'defaultMaterial031']);

export const focusByTarget: Readonly<Partial<Record<string, string>>> = Object.freeze({
  NAV_wall_clock: 'CAM_clock',
  NAV_calendar: 'CAM_calendar_dossier',
  NAV_clipboard: 'CAM_calendar_dossier',
  NAV_mail: 'CAM_mail',
});

const targets = new Map([
  ['NAV_wall_clock', 'NAV_wall_clock'], ['NAV_calendar', 'NAV_calendar'], ['NAV_clipboard', 'NAV_clipboard'],
  ['NAV_mail', 'NAV_mail'], ['NAV_computer_screen', 'NAV_computer_screen'], ['NAV_radio', 'NAV_radio'],
  ['NAV_desk_lamp', 'NAV_desk_lamp'], ['industrial_wall_lamp001', 'industrial_wall_lamp.001'],
  ['industrial_wall_lamp002', 'industrial_wall_lamp.002'],
]);

function findAncestor<T>(node: Object3D, lookup: (name: string) => T | undefined) {
  for (let parent: Object3D | null = node; parent; parent = parent.parent) {
    const hit = lookup(parent.name);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

export type DepthRole = 'opaque' | 'receiver' | 'clock-hand' | 'skip';

export function depthRole(mesh: Mesh): DepthRole {
  // Clock hand materials are also used by static numbers. Inspect the hierarchy, not the name `numbers`.
  if (findAncestor(mesh, (name) => handPivots.has(name) ? true : undefined)) return 'clock-hand';
  if (receivers.has(mesh.name)) return 'receiver';
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  if (mesh.name === 'glass_low_dark_0' || (mixedLampParts.has(mesh.name) &&
    materials.some((mat) => mat.name === 'initialShadingGroup_1001'))) return 'skip';
  if (materials.some((mat) => mat.transparent || mat.alphaTest > 0 ||
    /^(ShadowMaterial|glass|transparent|industrial_wall_lamp_glass\.\d+)$/.test(mat.name))) return 'skip';
  // The radio housing shares the old alpha atlas with the glass, but the housing UVs sample opaque texels.
  // The desk lamp is similarly opaque outside the explicitly listed mixed-alpha parts above.
  return 'opaque';
}

export function makeDepthLayer(root: Object3D) {
  const scene = new Scene();
  const picker = new Raycaster();
  const pickMeshes: Mesh[] = [];
  const blockers: Mesh[] = [];
  const pickTargets = new Map<Object3D, string>();
  const materials = new Map<string, MeshBasicMaterial>();
  root.updateMatrixWorld(true);
  root.traverseVisible((node) => {
    if (!(node instanceof Mesh)) return;
    const role = depthRole(node);
    const target = findAncestor(node, (name) => targets.get(name.replace(/\./g, '')));
    if (role === 'opaque' || role === 'receiver') {
      const side = (Array.isArray(node.material) ? node.material[0].side : node.material.side) as Side;
      const key = `${role}/${side}`;
      let material = materials.get(key);
      if (!material) {
        material = new MeshBasicMaterial({
          colorWrite: false, depthWrite: true, depthTest: true, side,
          polygonOffset: role === 'receiver', polygonOffsetFactor: 1, polygonOffsetUnits: 1,
        });
        materials.set(key, material);
      }
      const proxy = new Mesh(node.geometry, material);
      proxy.name = node.name;
      proxy.matrixAutoUpdate = false;
      proxy.matrix.copy(node.matrixWorld);
      scene.add(proxy);
      blockers.push(node);
      pickMeshes.push(node);
    } else if (target && node.name === 'glass_low_dark_0') {
      // A click can hit the radio display, even though its glass must not block dynamic rendering.
      pickMeshes.push(node);
    }
    if (target) pickTargets.set(node, target);
  });

  return {
    scene,
    count: scene.children.length,
    pick(ndc: Vector2, camera: Camera) {
      picker.setFromCamera(ndc, camera);
      const hit = picker.intersectObjects(pickMeshes, false)[0];
      return hit ? pickTargets.get(hit.object) ?? null : null;
    },
    occluded(ndc: Vector2, camera: Camera, distance: number, ownTarget: string) {
      picker.setFromCamera(ndc, camera);
      return picker.intersectObjects(blockers, false).some((hit) =>
        hit.distance < distance - 0.012 && pickTargets.get(hit.object) !== ownTarget);
    },
    dispose() {
      for (const material of materials.values()) material.dispose();
      // Geometry belongs to the source GLB and is disposed with it, not by these proxies.
      scene.clear();
    },
  };
}

export function makeOcclusionProbes() {
  const scene = new Scene();
  function bar(name: string, width: number, height: number, x: number, y: number, z: number, color: number) {
    const mesh = new Mesh(new PlaneGeometry(width, height), new MeshBasicMaterial({ color, toneMapped: false }));
    mesh.name = name;
    mesh.position.set(x, y, z);
    scene.add(mesh);
    mesh.visible = false;
    return mesh;
  }
  const sweep = bar('wall-sweep', 1.46, 0.055, 0, 0.96, -0.88, 0x30ffae);
  const behindWall = bar('behind-wall', 1.2, 0.042, 0, 1.16, -1.04, 0xff48ab);
  const clock = bar('under-clock-glass', 0.45, 0.028, 0.027, 1.595, -0.95, 0x25e9ff);
  return {
    scene,
    show(which: string) {
      sweep.visible = behindWall.visible = which === 'room';
      clock.visible = which === 'clock';
    },
    dispose() {
      for (const mesh of [sweep, behindWall, clock]) {
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    },
  };
}
