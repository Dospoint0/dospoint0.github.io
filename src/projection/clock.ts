import { Color, Group, Mesh, MeshBasicMaterial, Quaternion, Vector3, type Object3D } from 'three';
import { clockAppearance } from './dynamicAppearance';
import type { ProjectionLighting } from './lighting';
import type { ClockTime } from './localTime';

export const clockPivots = ['time-hours', 'time-minutes', 'time-second'] as const;
const revolution = 2 * Math.PI;

/** Clockwise angles from 12, sampled from wall-clock time rather than from the render loop. */
export function clockAngles({ hours, minutes, seconds }: ClockTime) {
  const steppedSecond = Math.floor(seconds);
  return [
    ((hours % 12) + (minutes + steppedSecond / 60) / 60) * revolution / 12,
    (minutes + steppedSecond / 60) * revolution / 60,
    steppedSecond * revolution / 60,
  ];
}

export function calibrateHand(pivot: Object3D, face: Mesh) {
  const hand = pivot.getObjectByName(`${pivot.name}_1`);
  if (!(hand instanceof Mesh)) throw new Error(`Missing clock hand geometry: ${pivot.name}`);
  const vertices = hand.geometry.getAttribute('position');
  const point = new Vector3();
  const local = [];
  let maxY = -Infinity;
  for (let i = 0; i < vertices.count; i++) {
    // The measured exported hand planes are local XY, and their leading cap is the +Y edge.
    const p = pivot.worldToLocal(point.fromBufferAttribute(vertices, i).applyMatrix4(hand.matrixWorld)).clone();
    local.push(p);
    maxY = Math.max(maxY, p.y);
  }
  const axis = new Vector3(0, 0, 1);
  const tip = new Vector3();
  let count = 0;
  for (const p of local) {
    if (maxY - p.y < 1e-4) { tip.add(p); count++; }
  }
  tip.divideScalar(count).projectOnPlane(axis);
  const normal = new Vector3().fromBufferAttribute(face.geometry.getAttribute('normal'), 0).transformDirection(face.matrixWorld);
  const dialUp = new Vector3(0, 1, 0).projectOnPlane(normal).normalize();
  const inverseWorld = pivot.getWorldQuaternion(new Quaternion()).invert();
  const localUp = dialUp.applyQuaternion(inverseWorld).projectOnPlane(axis).normalize();
  const direction = tip.clone().normalize();
  const zeroAngle = Math.atan2(axis.dot(direction.clone().cross(localUp)), direction.dot(localUp));
  // In this export, +Z points towards the viewer, so clockwise on the face is local −Z.
  return { axis, zeroAngle, tip };
}

export function makeProjectionClock(root: Object3D, lighting: ProjectionLighting) {
  const source = root.getObjectByName('NAV_wall_clock');
  const face = source?.getObjectByName('Circle_0');
  if (!source || !(face instanceof Mesh)) throw new Error('Missing authored clock face');
  root.updateMatrixWorld(true);
  const group = new Group();
  group.name = 'projection-clock';
  group.matrixAutoUpdate = false;
  group.matrix.copy(source.matrixWorld);
  const materials = new Map<string, { material: MeshBasicMaterial; day: Color; night: Color }>();
  const hands = clockPivots.map((name) => {
    const pivot = source.getObjectByName(name);
    if (!pivot || pivot.parent !== source) throw new Error(`Missing authored pivot ${name}`);
    const calibration = calibrateHand(pivot, face);
    const clone = pivot.clone(true);
    clone.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      const original = node.material;
      if (original.name === 'transparent' && original.opacity < original.alphaTest) {
        // Keep the original zero-alpha helper and its material, but don't submit an empty draw.
        node.visible = false;
        return;
      }
      const label = original.name as keyof typeof clockAppearance;
      const tints = clockAppearance[label];
      if (!tints) throw new Error(`Unexpected hand material ${original.name}`);
      let variant = materials.get(label);
      if (!variant) {
        // A local unlit variant derived from the original albedo. The approved glTF material
        // remains on the source mesh, including where `numbers` is shared with the static dial.
        variant = {
          material: new MeshBasicMaterial({
            name: `projection-${label}`, side: original.side,
            toneMapped: false, depthWrite: true, depthTest: true,
          }),
          day: original.color.clone().multiply(new Color(...tints.day)),
          night: original.color.clone().multiply(new Color(...tints.night)),
        };
        materials.set(label, variant);
      }
      node.material = variant.material;
    });
    group.add(clone);
    return { pivot: clone, base: pivot.quaternion.clone(), ...calibration };
  });
  const turn = new Quaternion();
  let previousSecond = -1, previousLight = -1;
  return {
    group,
    hands,
    update(time: ClockTime) {
      const second = (time.hours * 60 + time.minutes) * 60 + Math.floor(time.seconds);
      if (second !== previousSecond) {
        previousSecond = second;
        const angles = clockAngles(time);
        hands.forEach(({ pivot, base, axis, zeroAngle }, i) => {
          pivot.quaternion.copy(base).multiply(turn.setFromAxisAngle(axis, zeroAngle - angles[i]));
        });
      }
      const amount = lighting.dayAmount.value;
      if (amount !== previousLight) {
        previousLight = amount;
        for (const { material, day, night } of materials.values()) material.color.copy(night).lerp(day, amount);
      }
    },
    dispose() {
      for (const { material } of materials.values()) material.dispose();
      group.clear();
    },
  };
}
