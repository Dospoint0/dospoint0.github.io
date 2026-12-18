import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Box3, Mesh, Raycaster, Vector2, Vector3, Vector4 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createServer } from 'vite';

const assets = new URL('../public/projection/', import.meta.url);
const metadata = JSON.parse(await readFile(new URL('camera.json', assets), 'utf8'));
const glb = await readFile(new URL('interactive.optimized.glb', assets));
const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(glb).buffer, '');
scene.updateMatrixWorld(true);
const vite = await createServer({ optimizeDeps: { noDiscovery: true }, server: { middlewareMode: true, ws: false } });
try {
  const { readCameras, currentToMaster, masterCoverage } = await vite.ssrLoadModule('/src/projection/cameras.ts');
  const { cameras, master } = readCameras(metadata);
  const landmarks = ['NAV_wall_clock', 'NAV_calendar', 'NAV_clipboard', 'NAV_mail', 'NAV_computer_screen'];
  const anchors = landmarks.map((name) => {
    const mesh = scene.getObjectByName(name);
    assert.ok(mesh, `Missing ${name}`);
    return new Box3().setFromObject(mesh).getCenter(new Vector3());
  });
  const expectedCoverage = {
    CAM_viewport: [0, 1, 0, 1],
    CAM_home: [0.05646, 0.94354, 0.03819, 0.92333],
    CAM_mail: [0.47228, 0.87631, 0.02285, 0.43797],
    CAM_calendar_dossier: [0.13388, 0.53723, 0.01528, 0.42977],
    CAM_clock: [0.23004, 0.62238, 0.48886, 0.88305],
  };
  const near = (actual, expected, epsilon, label) =>
    assert.ok(Math.abs(actual - expected) <= epsilon, `${label}: expected ${expected}, got ${actual}`);
  assert.deepEqual([...cameras.keys()].sort(), Object.keys(expectedCoverage).sort());
  for (const [name, camera] of cameras) {
    const gltfCamera = scene.getObjectByName(name);
    assert.ok(gltfCamera?.isPerspectiveCamera, name);
    assert.ok(camera.position.distanceTo(master.position) <= 1e-6, `${name} translated`);
    const transform = currentToMaster(master, camera);
    const { minU, maxU, minV, maxV, margin } = masterCoverage(transform);
    assert.ok(margin >= -1e-6, `${name} exceeds master bounds`);
    const coverage = [minU, maxU, minV, maxV];
    coverage.forEach((bound, i) => near(bound, expectedCoverage[name][i], .0002, `${name} UV bound ${i}`));
    for (const [i, anchor] of anchors.entries()) {
      // Check the metadata pose against the GLB's independently loaded camera and GLB world points.
      const output = anchor.clone().project(camera);
      const exported = anchor.clone().project(gltfCamera);
      assert.ok(output.distanceTo(exported) < 1e-5, `${name} differs from GLB at ${landmarks[i]}`);
      // Compare the shader's reprojected output to the same 3D point's direct master projection.
      const source = new Vector4(output.x, output.y, 1, 1).applyMatrix4(transform);
      const direct = anchor.clone().project(master);
      near(source.x / source.w, direct.x, 1e-6, `${name} ${landmarks[i]} master X`);
      near(source.y / source.w, direct.y, 1e-6, `${name} ${landmarks[i]} master Y`);
    }
    console.log(name, coverage.map((bound) => bound.toFixed(5)).join(' '));
  }
  const { ProjectionMotion } = await vite.ssrLoadModule('/src/projection/motion.ts');
  const rig = new ProjectionMotion(master, cameras);
  const sample = (label) => {
    assert.ok(rig.camera.position.equals(master.position), `${label}: camera translated`);
    assert.ok(rig.coverage?.margin >= -1e-9, `${label}: outside master coverage`);
    const uv = masterCoverage(currentToMaster(master, rig.camera));
    assert.ok(uv?.margin >= -1e-9, `${label}: displayed pose outside master coverage`);
  };
  let pairCount = 0;
  for (const [from, start] of cameras) {
    for (const [to, end] of cameras) {
      if (from === to) continue;
      rig.goTo(from, 0, true);
      rig.goTo(to, 0);
      let previousRotation = start.quaternion.clone();
      let previousScale = start.projectionMatrix.elements[5];
      for (let t = 0; t <= 760; t++) {
        rig.step(t, 1);
        sample(`${from} -> ${to} at ${t}ms`);
        assert.ok(previousRotation.angleTo(rig.camera.quaternion) < 0.004, 'rotation discontinuity');
        assert.ok(Math.abs(rig.camera.projectionMatrix.elements[5] - previousScale) < .08, 'lens discontinuity');
        previousRotation.copy(rig.camera.quaternion);
        previousScale = rig.camera.projectionMatrix.elements[5];
      }
      assert.equal(rig.moving, false);
      assert.deepEqual(rig.camera.projectionMatrix.toArray(), end.projectionMatrix.toArray());
      assert.ok(rig.camera.quaternion.angleTo(end.quaternion) < 1e-6);
      pairCount++;
    }
    rig.goTo(from, 0, true);
    for (const [x, y] of [[1, 1], [-1, -1], [1, -1], [-1, 1], [0, 0]]) {
      rig.setPointer(x, y);
      for (let t = 0; t <= 800; t += 8) {
        rig.step(t, 8);
        sample(`${from} pointer ${x},${y} at ${t}ms`);
        assert.deepEqual(rig.camera.projectionMatrix.toArray(), start.projectionMatrix.toArray());
      }
    }
  }
  assert.equal(pairCount, 20);
  rig.goTo('CAM_viewport', 0, true);
  rig.goTo('CAM_mail', 0);
  for (const [t, name] of [[100, 'CAM_clock'], [240, 'CAM_calendar_dossier'], [310, 'CAM_home']]) {
    rig.step(t, 16);
    const orientation = rig.camera.quaternion.clone();
    const lens = rig.camera.projectionMatrix.clone();
    rig.goTo(name, t);
    rig.step(t, 0);
    assert.ok(rig.camera.quaternion.angleTo(orientation) < 1e-6, 'interrupted orientation jumped');
    assert.ok(rig.camera.projectionMatrix.equals(lens), 'interrupted lens jumped');
    sample('interruption');
  }
  rig.step(1070, 16);
  assert.equal(rig.destination, 'CAM_home');
  assert.equal(rig.moving, false);
  assert.ok(rig.camera.projectionMatrix.equals(cameras.get('CAM_home').projectionMatrix));
  rig.setPointer(1, 1);
  rig.step(1100, 30);
  assert.ok(rig.camera.quaternion.angleTo(cameras.get('CAM_home').quaternion) > .001, 'pointer must move within available coverage');
  rig.step(1116, 16, true);
  assert.ok(rig.camera.quaternion.angleTo(cameras.get('CAM_home').quaternion) < 1e-6, 'reduce motion must reset pointer rotation');
  rig.goTo('CAM_clock', 1116, true);
  assert.equal(rig.moving, false);
  assert.ok(rig.camera.quaternion.angleTo(cameras.get('CAM_clock').quaternion) < 1e-6, 'reduce motion must arrive immediately');
  console.log('20 directed transitions, interruption, bounded pointer motion and reduced motion passed.');
  // Confirm r180's GLTFLoader mappings on the supplied GLB, not just its JSON schema.
  for (const name of ['CAL_day_text', 'CAL_weekday_text', 'CAL_month_text', 'NAV_computer_screen']) {
    const mesh = scene.getObjectByName(name);
    assert.ok(mesh.geometry.hasAttribute('uv1'), `${name} missing TEXCOORD_1/uv1`);
    assert.equal(mesh.material.userData.projectionProxy, true);
  }
  const screen = scene.getObjectByName('NAV_computer_screen');
  assert.equal(screen.geometry.attributes.position.count, 35);
  assert.equal(scene.getObjectByName('about_me_paper').geometry.attributes.position.count, 7);
  const { deriveTerminalCamera } = await vite.ssrLoadModule('/src/projection/terminalCamera.ts');
  const terminal = deriveTerminalCamera(master, screen);
  assert.ok(terminal.camera.position.equals(master.position));
  near(terminal.coverage.margin, .21243, .0002, 'terminal margin at 38.5 mm');
  for (const point of [terminal.screenBounds.min, terminal.screenBounds.max]) {
    assert.ok(Math.abs(point.x) < .75 && Math.abs(point.y) < .75, 'curved screen is fully in view');
  }
  const expanded = new Map([...cameras, [terminal.camera.name, terminal.camera]]);
  const terminalRig = new ProjectionMotion(master, expanded);
  for (const authored of cameras.values()) {
    for (const [a, b] of [[authored, terminal.camera], [terminal.camera, authored]]) {
      terminalRig.goTo(a.name, 0, true);
      terminalRig.goTo(b.name, 0);
      for (let t = 0; t <= 760; t++) {
        terminalRig.step(t, 1);
        assert.ok(terminalRig.camera.position.equals(master.position));
        assert.ok(terminalRig.coverage.margin >= -1e-9, `${a.name} to ${b.name} at ${t}`);
      }
      assert.deepEqual(terminalRig.camera.projectionMatrix.toArray(), b.projectionMatrix.toArray());
    }
  }
  console.log('Derived terminal framing and all 10 directed terminal transitions passed.');
  const { ProjectionLighting } = await vite.ssrLoadModule('/src/projection/lighting.ts');
  const lighting = new ProjectionLighting();
  const uniform = lighting.dayAmount;
  lighting.toggle(0);
  assert.equal(lighting.dayAmount.value, 1);
  lighting.step(450);
  assert.equal(lighting.dayAmount.value, 0.5);
  lighting.toggle(450);
  assert.equal(lighting.dayAmount.value, 0.5, 'reversing the fade snapped its blend factor');
  lighting.step(675);
  assert.equal(lighting.dayAmount.value, 0.75);
  lighting.step(900);
  assert.equal(lighting.dayAmount.value, 1);
  lighting.toggle(900);
  lighting.step(1800);
  assert.equal(lighting.dayAmount.value, 0);
  assert.equal(lighting.moving, false);
  lighting.toggle(1800, true);
  assert.equal(lighting.dayAmount.value, 1);
  lighting.toggle(1900);
  lighting.setAmount(0.35);
  assert.equal(lighting.step(4000), false);
  assert.equal(uniform.value, 0.35, 'existing uniform binding did not see new blend amount');
  console.log('Shared lighting amount, smooth reversal, scrubbing and reduced-motion snap passed.');

  const { depthRole, focusByTarget, makeDepthLayer } = await vite.ssrLoadModule('/src/projection/depth.ts');
  const depth = makeDepthLayer(scene);
  assert.equal(focusByTarget.NAV_clipboard, 'CAM_calendar_dossier');
  assert.equal(focusByTarget.NAV_calendar, focusByTarget.NAV_clipboard);
  const checkDepth = (name, role, present) => {
    const mesh = scene.getObjectByName(name);
    assert.ok(mesh?.isMesh, name);
    assert.equal(depthRole(mesh), role, name);
    const proxy = depth.scene.getObjectByName(name);
    assert.equal(Boolean(proxy), present, name);
    if (present) {
      assert.equal(proxy.geometry, mesh.geometry);
      assert.equal(proxy.material.colorWrite, false);
      assert.equal(proxy.material.depthWrite, true);
      assert.equal(proxy.material.depthTest, true);
      assert.equal(proxy.material.polygonOffset, role === 'receiver');
      if (role === 'receiver') assert.ok(proxy.material.polygonOffsetUnits > 0);
    }
  };
  for (const mesh of ['front_wall', 'floor', 'Circle_0', 'Text_0', 'final_low_dark_0', 'defaultMaterial023']) {
    checkDepth(mesh, 'opaque', true);
  }
  for (const mesh of ['NAV_computer_screen', 'about_me_paper', 'CAL_day_text', 'CAL_weekday_text', 'CAL_month_text']) {
    checkDepth(mesh, 'receiver', true);
  }
  for (const mesh of ['glass_0', 'glass_low_dark_0', 'Sphere001_1', 'Sphere002_1', 'Plane_ShadowMaterial_0',
    'defaultMaterial016', 'defaultMaterial024', 'defaultMaterial029', 'defaultMaterial031']) {
    checkDepth(mesh, 'skip', false);
  }
  for (const name of ['time-hours', 'time-minutes', 'time-second']) {
    const pivot = scene.getObjectByName(name);
    assert.equal(pivot.parent.name, 'NAV_wall_clock');
    assert.equal(pivot.children.length, 2);
    for (const [i, expectedMat] of ['transparent', name === 'time-second' ? 'second-hand' : 'numbers'].entries()) {
      const hand = pivot.children[i];
      assert.ok(hand instanceof Mesh && hand.visible);
      assert.equal(hand.material.name, expectedMat);
      assert.notEqual(hand.material.userData.projectionProxy, true);
      checkDepth(hand.name, 'clock-hand', false);
    }
  }
  for (const [target, position] of [
    ['NAV_wall_clock', [-0.224, 1.595, -0.972]], ['NAV_clipboard', [-0.447, 0.745, -0.466]],
    ['NAV_calendar', [-0.415, 0.823, -0.8]],
    ['NAV_computer_screen', [-0.039, 0.908, -0.668]], ['NAV_radio', [0.469, 0.802, -0.468]],
  ]) {
    const p = new Vector3(...position).project(master);
    assert.equal(depth.pick(new Vector2(p.x, p.y), master), target, `${target} remained pickable`);
  }
  const wall = new Vector3(0.25, 1.3, -1).project(master);
  assert.equal(depth.pick(new Vector2(wall.x, wall.y), master), null);
  depth.dispose();
  console.log('Depth classifications, shared mesh geometry, picking, and the six preserved clock meshes passed.');

  const { clockAngles, makeProjectionClock } = await vite.ssrLoadModule('/src/projection/clock.ts');
  const { clockTimeKey, parseClockTime, parseLocalDate, localDateKey, formatCalendarDate, nextLocalMidnight } =
    await vite.ssrLoadModule('/src/projection/localTime.ts');
  assert.equal(clockTimeKey(parseClockTime('03:04')), '03:04:00');
  assert.equal(clockTimeKey(parseClockTime('21:24:37')), '21:24:37');
  for (const invalid of ['24:00', '11:60', '11:30:60', '1:00', '']) assert.equal(parseClockTime(invalid), null);
  const toDegrees = (rad) => rad * 180 / Math.PI;
  const clock = makeProjectionClock(scene, lighting);
  const initialTransforms = clock.hands.map(({ pivot }) => {
    const original = scene.getObjectByName(pivot.name);
    assert.ok(pivot.position.equals(original.position) && pivot.scale.equals(original.scale));
    assert.equal(pivot.children[0].material, original.children[0].material);
    assert.equal(pivot.children[0].visible, false);
    assert.equal(pivot.children[1].geometry, original.children[1].geometry);
    assert.equal(pivot.children[1].material.depthTest, true);
    assert.equal(pivot.children[1].material.depthWrite, true);
    assert.ok(original.children[0].visible, 'original helper geometry must not be hidden in the GLB scene');
    return original.quaternion.clone();
  });
  const directions = [
    ['12:00:00', [0, 0, 0]], ['03:00:00', [90, 0, 0]], ['06:00:00', [180, 0, 0]], ['09:00:00', [270, 0, 0]],
    ['10:08:37', [304.3083333333, 51.7, 222]], ['23:59:59', [359.9916666667, 359.9, 354]], ['00:00:00', [0, 0, 0]],
  ];
  for (const [key, wanted] of directions) {
    const testTime = parseClockTime(key);
    clockAngles(testTime).forEach((angle, i) => near(toDegrees(angle), wanted[i], 1e-8, key));
    clock.update(testTime);
    clock.group.updateMatrixWorld(true);
    clock.hands.forEach(({ pivot, axis, tip }, i) => {
      assert.deepEqual(axis.toArray(), [0, 0, 1]);
      const vector = pivot.localToWorld(tip.clone()).sub(pivot.getWorldPosition(new Vector3()));
      const observed = toDegrees(Math.atan2(vector.x, vector.y));
      const difference = (observed - wanted[i] + 900) % 360 - 180;
      near(difference, 0, 0.02, `${pivot.name} points at ${key}`);
      assert.ok(scene.getObjectByName(pivot.name).quaternion.equals(initialTransforms[i]), 'authored rotation was modified');
    });
  }
  assert.deepEqual(clockAngles({ hours: 10, minutes: 8, seconds: 37.99 }), clockAngles({ hours: 10, minutes: 8, seconds: 37 }));
  const chrono = parseClockTime('09:38:29');
  const material = clock.hands[0].pivot.children[1].material;
  lighting.setAmount(0); clock.update(chrono);
  const nightColor = material.color.clone();
  lighting.setAmount(1); clock.update(chrono);
  const dayColor = material.color.clone();
  assert.ok(dayColor.r > nightColor.r);
  lighting.setAmount(0.5); clock.update(chrono);
  assert.ok(material.color.equals(nightColor.lerp(dayColor, 0.5)));
  console.log('Clock geometry zero corrections (+Z degrees):', clock.hands.map((hand) => toDegrees(hand.zeroAngle).toFixed(3)).join(', '));
  clock.dispose();

  for (const [key, day, weekday, month] of [
    ['2024-03-01', '1', 'FRIDAY', 'MARCH'], ['2024-09-28', '28', 'SATURDAY', 'SEPTEMBER'],
    ['2024-02-29', '29', 'THURSDAY', 'FEBRUARY'], ['2024-12-31', '31', 'TUESDAY', 'DECEMBER'],
    ['2025-01-01', '1', 'WEDNESDAY', 'JANUARY'],
  ]) {
    const date = parseLocalDate(key);
    assert.equal(date.getHours(), 12);
    assert.equal(localDateKey(date), key);
    assert.deepEqual(formatCalendarDate(date), { day, weekday, month });
  }
  for (const invalid of ['2023-02-29', '2024-02-30', '2024-13-01', '2024-12-32', '']) assert.equal(parseLocalDate(invalid), null);
  const late = new Date(2024, 11, 31, 23, 59, 59, 900);
  assert.equal(nextLocalMidnight(late) - late.getTime(), 100);
  assert.equal(localDateKey(new Date(nextLocalMidnight(late))), '2025-01-01');

  const calendarCamera = cameras.get('CAM_calendar_dossier');
  const uvRay = new Raycaster();
  for (const name of ['CAL_day_text', 'CAL_weekday_text', 'CAL_month_text']) {
    const mesh = scene.getObjectByName(name);
    const projected = new Box3();
    const positions = mesh.geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) projected.expandByPoint(
      new Vector3().fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld).project(calendarCamera));
    const uv = (x, y) => {
      uvRay.setFromCamera(new Vector2(
        projected.min.x + (projected.max.x - projected.min.x) * x,
        projected.max.y - (projected.max.y - projected.min.y) * y,
      ), calendarCamera);
      return uvRay.intersectObject(mesh, false)[0]?.uv1;
    };
    const topLeft = uv(.3, .3), topRight = uv(.7, .3), bottomLeft = uv(.3, .7);
    assert.ok(topLeft && topRight && bottomLeft, `${name}: no TextUV ray hits`);
    assert.ok(topRight.x - topLeft.x > .25 && bottomLeft.y - topLeft.y > .25, `${name}: TextUV orientation`);
  }
  console.log('Clock angles, original pivots, linear hand colors, local overrides, rollover and visible TextUV orientation passed.');
} finally {
  await vite.close();
}
