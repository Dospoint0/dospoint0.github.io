import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { Matrix4, Vector3 } from 'three';

const usage = `Usage (Node 22.12+ with project dependencies installed):
  node scripts/check-projection-browser.mjs <preview-url> <firefox-bidi-websocket-url>

Start the project locally, e.g. npm run dev -- --host 127.0.0.1 --port 4178.
Start a dedicated Firefox instance with an unused port and temporary profile, e.g. on Linux:
  profile=$(mktemp -d)
  __EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/50_mesa.json \\
  __GLX_VENDOR_LIBRARY_NAME=mesa LIBGL_ALWAYS_SOFTWARE=1 GSETTINGS_BACKEND=memory \\
  MOZ_ENABLE_WAYLAND=0 xvfb-run -a -s '-screen 0 2560x1600x24' \\
  firefox --no-remote --profile "$profile" --remote-debugging-port 9222 about:blank

Then run, from the project directory:
  node scripts/check-projection-browser.mjs 'http://127.0.0.1:4178/?projection' ws://127.0.0.1:9222/session

The script uses the existing Firefox tab and ends its BiDi session. It leaves screenshots in memory.
Close the dedicated Firefox process when finished. Use a normal-motion Firefox profile.
`;

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(usage);
  process.exit(0);
}
if (args.length !== 2) {
  console.error(usage);
  process.exit(2);
}
const previewUrl = new URL(args[0]);
const socketUrl = new URL(args[1]);
assert.match(previewUrl.protocol, /^https?:$/, 'Expected an HTTP(S) preview URL');
assert.match(socketUrl.protocol, /^wss?:$/, 'Expected a WebSocket BiDi URL');
assert.equal(socketUrl.pathname, '/session', 'Expected Firefox’s /session WebSocket endpoint');
assert.equal(typeof WebSocket, 'function', 'Node 22+ with built-in WebSocket is required');

async function connect(url) {
  const socket = new WebSocket(url);
  const pending = new Map();
  const errors = [];
  let nextId = 0;
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === 'log.entryAdded' && message.params.level === 'error') {
      errors.push(message.params.text);
    }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timer);
    if (message.type === 'success') request.resolve(message.result);
    else request.reject(new Error(`${request.method}: ${message.error}: ${message.message}`));
  });
  socket.addEventListener('close', ({ code, reason }) => {
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error(`${request.method}: BiDi socket closed (${code} ${reason})`));
    }
    pending.clear();
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(`Timed out connecting to ${url}`));
    }, 15_000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', (event) => {
      clearTimeout(timer);
      reject(new Error(`Could not connect to ${url}: ${event.message || 'WebSocket error'}`));
    }, { once: true });
  });
  return {
    errors,
    close: () => socket.close(),
    call(method, params = {}, timeout = 50_000) {
      assert.equal(socket.readyState, WebSocket.OPEN, `${method}: BiDi socket is not open`);
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Timed out waiting for ${method}`));
        }, timeout);
        pending.set(id, { method, resolve, reject, timer });
        try { socket.send(JSON.stringify({ id, method, params })); }
        catch (error) { pending.delete(id); clearTimeout(timer); reject(error); }
      });
    },
  };
}

const canvasSelector = '.projection-stage canvas';
const shotWidth = 1920;
const shotHeight = 1080;
const cameras = {
  CAM_viewport: 0,
  CAM_home: .0989,
  CAM_mail: .0119,
  CAM_calendar_dossier: .0032,
  CAM_clock: .0162,
};

// This code is evaluated in the tab. Sample after each animation frame rather than
// issuing one BiDi request per frame (which can miss the motion on fast runs).
const pageHelpers = `
  const get = selector => {
    const el = document.querySelector(selector);
    if (!el) throw new Error('Missing preview element: ' + selector);
    return el;
  };
  const canvas = get(${JSON.stringify(canvasSelector)});
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const paint = async () => { await frame(); await frame(); await frame(); };
  const set = (selector, value, event = 'change') => {
    const el = get(selector);
    if (el.disabled) throw new Error(selector + ' is disabled');
    if (typeof value === 'boolean') el.checked = value;
    else el.value = value;
    el.dispatchEvent(new Event(event, { bubbles: true }));
  };
  const pose = () => {
    const { camera, moving, coverageMargin } = canvas.dataset;
    const margin = Number(coverageMargin);
    if (!camera || !['true', 'false'].includes(moving) || !coverageMargin || !Number.isFinite(margin)) {
      throw new Error('Invalid canvas camera state: ' + JSON.stringify({ camera, moving, coverageMargin }));
    }
    if (margin < -0.00001) throw new Error(camera + ' exceeds master coverage: ' + margin);
    return { camera, moving: moving === 'true', margin };
  };
  const waitFor = async (read, accept, label, onFrame = () => {}) => {
    const deadline = performance.now() + 10000;
    let last;
    do {
      await frame();
      last = read();
      onFrame(last);
      if (accept(last)) return last;
    } while (performance.now() < deadline);
    throw new Error(label + ' timed out, last state: ' + JSON.stringify(last));
  };
  const clockTime = () => canvas.dataset.clockTime;
  const calendarDate = () => canvas.dataset.calendarDate;
  const localNow = () => {
    const now = new Date();
    const pad = value => String(value).padStart(2, '0');
    return {
      time: [now.getHours(), now.getMinutes(), now.getSeconds()].map(pad).join(':'),
      date: [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join('-'),
    };
  };
`;

const linear = Uint8Array.from({ length: 256 }, (_, value) => value);
const decode = Float64Array.from(linear, value => {
  const s = value / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
});
const encode = x => Math.round(255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055));
const midpoints = Uint8Array.from({ length: 65536 }, (_, i) => encode((decode[i >> 8] + decode[i & 255]) / 2));

function compareLighting(night, mid, day) {
  let endpointDifference = 0, linearError = 0, srgbError = 0, outsideTolerance = 0;
  for (let i = 0; i < mid.length; i++) {
    endpointDifference += Math.abs(night[i] - day[i]);
    const error = Math.abs(mid[i] - midpoints[(night[i] << 8) | day[i]]);
    linearError += error;
    srgbError += Math.abs(mid[i] - Math.round((night[i] + day[i]) / 2));
    if (error > 2) outsideTolerance++;
  }
  const summary = {
    endpointMeanDifference: endpointDifference / mid.length,
    linearMeanError: linearError / mid.length,
    srgbMeanError: srgbError / mid.length,
    fractionOutsideTwoCodes: outsideTolerance / mid.length,
  };
  console.log('Lighting screenshot comparison:', summary);
  assert.ok(summary.endpointMeanDifference > 8, 'Lighting endpoints must look different');
  assert.ok(summary.linearMeanError < .8 && summary.fractionOutsideTwoCodes < .01,
    '0.5 lighting must match the CPU linear-light mix, within 8-bit endpoint quantization');
  assert.ok(linearError < srgbError * .5, 'Midpoint must be closer to linear-light than sRGB mixing');
}

const cool = (r, g, b) => g > 110 && b > 100 && Math.min(g, b) > r + 45;
const magenta = (r, g, b) => r > 120 && b > 120 && Math.min(r, b) > g + 55;

function countProbe(shot, unprobed, matches, [x0, y0, x1, y1]) {
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * shotWidth + x) * 3;
      const r = shot[i], g = shot[i + 1], b = shot[i + 2];
      if (matches(r, g, b) && Math.max(Math.abs(r - unprobed[i]), Math.abs(g - unprobed[i + 1]),
        Math.abs(b - unprobed[i + 2])) > 20) count++;
    }
  }
  return count;
}

const clockCenter = new Vector3(.0273576, 1.59493, -.95);
const handLengths = { hour: .087, minute: .1197, second: .108 };
const dialTurn = 2 * Math.PI;

function screenProjection({ matrix_world: world, projection_matrix: projection }) {
  const viewProjection = new Matrix4().set(...projection.flat()).multiply(new Matrix4().set(...world.flat()).invert());
  // glTF world (Y up) → Blender world (Z up) → screenshot pixels (top left).
  return ({ x, y, z }) => {
    const ndc = new Vector3(x, -z, y).applyMatrix4(viewProjection);
    return [(1 + ndc.x) * shotWidth / 2, (1 - ndc.y) * shotHeight / 2];
  };
}

function isHandInk(shot, baseline, i, hand) {
  const redGreen = shot[i] - shot[i + 1];
  const red = redGreen > 24 && redGreen - (baseline[i] - baseline[i + 1]) > 10;
  const greenDrop = baseline[i + 1] - shot[i + 1];
  const blueDrop = baseline[i + 2] - shot[i + 2];
  return hand === 'second' ? red && greenDrop > 10 : !red && greenDrop + blueDrop > 30;
}

function countHandInk(shot, baseline, project, hand, angle) {
  const [cx, cy] = project(clockCenter);
  const length = handLengths[hand];
  const [tx, ty] = project(clockCenter.clone().add(new Vector3(length * Math.sin(angle), length * Math.cos(angle), 0)));
  const dx = tx - cx, dy = ty - cy;
  const radius = Math.hypot(dx, dy);
  const halfWidth = Math.max(2, radius * .09);
  // Count ink through three broad bands of the projected shaft. Skip the hub/counterweight
  // and don't rely on individual tip pixels, which can be thin or miss the sample grid.
  const bands = [0, 0, 0];
  const start = .38, step = .17;
  for (let y = Math.floor(Math.min(cy, ty) - halfWidth); y < Math.ceil(Math.max(cy, ty) + halfWidth); y++) {
    for (let x = Math.floor(Math.min(cx, tx) - halfWidth); x < Math.ceil(Math.max(cx, tx) + halfWidth); x++) {
      const px = x + .5 - cx, py = y + .5 - cy;
      if (Math.abs(px * dy - py * dx) / radius > halfWidth) continue;
      const band = Math.floor(((px * dx + py * dy) / radius ** 2 - start) / step);
      if (band < 0 || band >= bands.length) continue;
      if (isHandInk(shot, baseline, (y * shotWidth + x) * 3, hand)) bands[band]++;
    }
  }
  return bands;
}

function checkClockPixels(shot, baseline, project, camera, time) {
  const [hours, minutes, seconds] = time.split(':').map(Number);
  const angles = {
    hour: ((hours % 12) + minutes / 60 + seconds / 3600) / 12 * dialTurn,
    minute: (minutes + seconds / 60) / 60 * dialTurn,
    second: seconds / 60 * dialTurn,
  };
  const counts = {};
  const near = dialTurn / 8;
  const sum = bands => bands.reduce((total, value) => total + value, 0);
  for (const [hand, angle] of Object.entries(angles)) {
    if (hand === 'hour' && time === '12:00:00') continue; // Noon's minute hand can hide the hour hand.
    const expected = countHandInk(shot, baseline, project, hand, angle);
    const offAxis = Math.max(...[-near, near].map(offset => sum(countHandInk(shot, baseline, project, hand, angle + offset))));
    counts[hand] = { expected, offAxis };
    assert.ok(expected.filter(n => n >= 2).length >= 2 && sum(expected) > Math.max(5, offAxis * 1.5),
      `${camera} ${time}: ${hand} ink must follow its projected ray, got ${JSON.stringify(counts[hand])}`);
  }
  console.log(`${camera} ${time}: clock hand pixels`, counts);
}

// Conservative 1920×1080 CAM_calendar_dossier crops from the projected GLB
// CAL_day_text, CAL_month_text and CAL_weekday_text receivers (including a 1–2 px pad).
const calendarRegions = {
  day: [1010, 503, 1109, 570],
  month: [994, 571, 1115, 600],
  weekday: [1002, 616, 1102, 636],
};
const pixelDelta = (a, b, i) => Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));

function checkCalendarPixels(shot, baseline, label) {
  const counts = { day: 0, month: 0, weekday: 0, outside: 0 };
  const regions = Object.entries(calendarRegions);
  for (let y = 0; y < shotHeight; y++) {
    for (let x = 0; x < shotWidth; x++) {
      if (pixelDelta(shot, baseline, (y * shotWidth + x) * 3) <= 7) continue;
      const region = regions.find(([, [x0, y0, x1, y1]]) => x >= x0 && x < x1 && y >= y0 && y < y1);
      counts[region?.[0] ?? 'outside']++;
    }
  }
  console.log(`Calendar ${label}: changed pixels`, counts);
  assert.equal(counts.outside, 0, `${label}: calendar pixels outside the three receiver crops`);
  for (const name of Object.keys(calendarRegions)) {
    assert.ok(counts[name] >= 8, `${label}: no distinct ink in the ${name} receiver (${counts[name]} changed pixels)`);
  }
}

async function run() {
  const bidi = await connect(socketUrl);
  let session = false;
  let context;
  const call = (method, params) => bidi.call(method, { context, ...params });
  async function evaluate(expression) {
    const result = await bidi.call('script.evaluate', { expression, target: { context }, awaitPromise: true });
    if (result.type !== 'success') {
      const { text, stackTrace } = result.exceptionDetails ?? {};
      throw new Error(`Browser evaluation failed: ${text ?? JSON.stringify(result)}\n${JSON.stringify(stackTrace ?? {})}`);
    }
    return result.result;
  }
  async function page(body, helpers = true) {
    const result = await evaluate(`(async () => JSON.stringify(await (async () => {
      ${helpers ? pageHelpers : ''}
      ${body}
    })()))()`);
    return result.type === 'undefined' ? undefined : JSON.parse(result.value);
  }
  async function screenshot(label) {
    const element = await evaluate(`document.querySelector(${JSON.stringify(canvasSelector)})`);
    assert.ok(element.sharedId, `${label}: preview canvas has no BiDi sharedId`);
    const { data } = await call('browsingContext.captureScreenshot', {
      clip: { type: 'element', element: { sharedId: element.sharedId } },
    });
    const image = await sharp(Buffer.from(data, 'base64')).toColourspace('srgb').removeAlpha().raw()
      .toBuffer({ resolveWithObject: true });
    assert.deepEqual([image.info.width, image.info.height, image.info.channels], [shotWidth, shotHeight, 3], label);
    return image.data;
  }
  async function selectCamera(camera) {
    const settled = await page(`
      const camera = ${JSON.stringify(camera)};
      set('#projection-camera', camera);
      await waitFor(pose, p => p.camera === camera && !p.moving, camera);
      await paint();
      return pose();
    `);
    assert.equal(settled.camera, camera);
    assert.equal(settled.moving, false, `${camera} did not stay settled`);
    assert.ok(Math.abs(settled.margin - cameras[camera]) <= .0015,
      `${camera}: expected settled coverage margin ~${cameras[camera]}, got ${settled.margin}`);
  }
  async function viewport(width, height, dpr, fullscreen = false) {
    await call('browsingContext.setViewport', { viewport: { width, height }, devicePixelRatio: dpr });
    const dims = await page(`
      const stage = get('.projection-stage');
      stage.style.cssText = ${JSON.stringify(fullscreen ? 'position:fixed;inset:0' : '')};
      await paint();
      const rect = canvas.getBoundingClientRect();
      return [innerWidth, innerHeight, devicePixelRatio, rect.width, rect.height, stage.clientWidth, stage.clientHeight];
    `);
    assert.deepEqual(dims.slice(0, 3), [width, height, dpr], 'BiDi viewport');
    const [, , , w, h, sw, sh] = dims;
    assert.ok(w > 0 && h > 0 && Math.abs(w / h - 16 / 9) < .003, `Canvas must stay 16:9: ${w}×${h}`);
    assert.ok(Math.abs(w - Math.min(sw, sh * 16 / 9)) < .1, `Canvas must fit ${sw}×${sh} stage: ${w}×${h}`);
    if (fullscreen) assert.deepEqual([w, h], [shotWidth, shotHeight], 'Pixel-exact fullscreen fixture');
  }
  async function lighting(amount) {
    const actual = await page(`
      set('#projection-day-amount', ${amount}, 'input');
      const measure = () => Number(canvas.dataset.dayAmount);
      await waitFor(measure, n => Math.abs(n - ${amount}) <= 1e-6, 'Set lighting to ${amount}');
      await paint();
      return measure();
    `);
    assert.ok(typeof actual === 'number' && Math.abs(actual - amount) <= 1e-6, `Expected day amount ${amount}, got ${actual}`);
  }
  async function probe(kind, depth) {
    await page(`
      set('#projection-probe', ${JSON.stringify(kind)});
      set('#projection-depth', ${depth});
      await paint();
    `);
    return screenshot(`${kind} probe, depth ${depth ? 'on' : 'off'}`);
  }

  try {
    await bidi.call('session.new', { capabilities: { alwaysMatch: {} } });
    session = true;
    await bidi.call('session.subscribe', { events: ['log.entryAdded'] });
    const { contexts } = await bidi.call('browsingContext.getTree');
    assert.ok(contexts.length, 'Start Firefox with an about:blank tab');
    context = contexts[0].context;
    await call('browsingContext.navigate', { url: previewUrl.href, wait: 'complete' });
    const boot = await page(`
      const deadline = performance.now() + 30000;
      do {
        const status = document.querySelector('.projection-preview [role=status]')?.textContent;
        if (status?.startsWith('Projection unavailable')) throw new Error(status);
        const camera = document.querySelector('#projection-camera');
        const canvas = document.querySelector(${JSON.stringify(canvasSelector)});
        if (camera && !camera.disabled && canvas?.dataset.camera) {
          return { camera: canvas.dataset.camera, depth: document.querySelector('#projection-depth')?.checked };
        }
        await new Promise(resolve => setTimeout(resolve, 50));
      } while (performance.now() < deadline);
      throw new Error('Preview did not become ready: ' + document.body.innerText.slice(0, 300));
    `, false);
    assert.deepEqual(boot, { camera: 'CAM_viewport', depth: true });
    assert.deepEqual(await page(`
      const content = get('#projection-content');
      const time = get('#projection-time');
      const date = get('#projection-date');
      return [content.type, content.checked, time.type, time.step, time.value, date.type, date.value];
    `), ['checkbox', true, 'time', '1', '', 'date', ''], 'Content defaults to the browser’s local time and date');
    await page(`
      set('#projection-content', false); // Phase 2 uses the unmodified bakes and depth probes.
      set('#projection-wire', false);
      set('#projection-pointer', false);
      set('#projection-probe', 'off');
      await paint();
    `);

    for (const [width, height, dpr] of [[1920, 1080, 1], [390, 844, 2], [1800, 540, 1]]) {
      await viewport(width, height, dpr);
      await selectCamera('CAM_viewport');
      const interrupted = await page(`
        const samples = [];
        for (const name of ['CAM_clock', 'CAM_mail', 'CAM_calendar_dossier']) {
          set('#projection-camera', name);
          const pending = await waitFor(pose, p => p.camera === name && p.moving, name + ' in flight');
          samples.push(pending);
        }
        set('#projection-camera', 'CAM_home');
        samples.push(await waitFor(pose, p => p.camera === 'CAM_home' && !p.moving, 'last camera settled'));
        return samples;
      `);
      assert.deepEqual(interrupted.map(p => [p.camera, p.moving]), [
        ['CAM_clock', true], ['CAM_mail', true], ['CAM_calendar_dossier', true], ['CAM_home', false],
      ]);
      for (const name of Object.keys(cameras)) await selectCamera(name);
      console.log(`${width}×${height} @ ${dpr} DPR: 16:9 fit, interrupted transitions and all five settled views in bounds`);
    }

    await selectCamera('CAM_home');
    const pointer = await page(`
      const initial = pose().margin;
      set('#projection-pointer', true);
      const r = canvas.getBoundingClientRect();
      canvas.dispatchEvent(new PointerEvent('pointermove', {
        pointerType: 'mouse', clientX: r.right - 2, clientY: r.bottom - 2,
      }));
      const moved = await waitFor(pose, p => Math.abs(p.margin - initial) > .003, 'Pointer moves with spare coverage');
      canvas.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
      const settled = await waitFor(pose, p => Math.abs(p.margin - initial) < 1e-7, 'Pointer recenters');
      set('#projection-pointer', false);
      return { moved, settled };
    `);
    assert.equal(pointer.moved.camera, 'CAM_home');
    assert.equal(pointer.settled.moving, false);
    console.log('Pointer look: moved within coverage and returned to the authored framing.');

    for (const [target, x, y] of [['NAV_clipboard', .29996, .84686], ['NAV_calendar', .33906, .74738]]) {
      await selectCamera('CAM_viewport');
      const picked = await page(`
        const r = canvas.getBoundingClientRect();
        canvas.dispatchEvent(new MouseEvent('click', {
          clientX: r.left + r.width * ${x}, clientY: r.top + r.height * ${y},
        }));
        await waitFor(pose, p => p.camera === 'CAM_calendar_dossier' && !p.moving, 'Shared dossier camera');
        return get('.projection-preview [role=status]').textContent;
      `);
      assert.equal(picked, 'Picked ' + target);
    }
    console.log('Clipboard and calendar picks both use CAM_calendar_dossier.');

    const requestedAssets = await page(`return performance.getEntriesByType('resource')
      .map(r => new URL(r.name).pathname.split('/projection/')[1])
      .filter(name => name && /\\.(glb|json|webp)$/.test(name)).sort();`, false);
    assert.deepEqual(requestedAssets, ['camera.json', 'day_2k.webp', 'interactive.optimized.glb', 'night_2k.webp']);
    await viewport(shotWidth, shotHeight, 1, true);
    await selectCamera('CAM_viewport');
    await lighting(0);
    const night = await screenshot('Night endpoint');
    await lighting(.5);
    const mid = await screenshot('Exact 0.5 midpoint');
    await lighting(1);
    const day = await screenshot('Day endpoint');
    compareLighting(night, mid, day);

    const lightTransition = await page(`
      const levels = [];
      get('#projection-light').click();
      await waitFor(() => Number(canvas.dataset.dayAmount), n => Math.abs(n) <= 1e-6,
        'Light button settles at night', n => levels.push(n));
      return levels;
    `);
    assert.ok(lightTransition.every((n, i) => typeof n === 'number' && n >= 0 && n <= 1 && (!i || n <= lightTransition[i - 1] + 1e-6)),
      'Light button must transition monotonically from day to night');
    assert.ok(lightTransition.some(n => n > .01 && n < .99), 'Light button must pass through an intermediate lighting amount');
    console.log('Light button: eased through intermediate values and settled at night');
    const reversal = await page(`
      const amount = () => Number(canvas.dataset.dayAmount);
      get('#projection-light').click();
      const from = await waitFor(amount, n => n >= .3 && n < .9, 'light fade in flight');
      get('#projection-light').click();
      const samples = [];
      await waitFor(amount, n => n === 0, 'reversed fade settles at night', n => samples.push(n));
      return { from, samples };
    `);
    assert.ok(Math.abs(reversal.samples[0] - reversal.from) < .15, 'Reversing day/night must not snap');
    assert.ok(reversal.samples.every((n, i) => i === 0 || n <= reversal.samples[i - 1] + 1e-6));
    await lighting(1);

    const noDepth = await probe('off', false);
    assert.ok(day.equals(noDepth), 'Depth-only geometry changed the image with probes and wireframe off');
    const roomOff = await probe('room', false);
    const roomOn = await probe('room', true);
    const roomCounts = (shot) => ({
      teal: countProbe(shot, day, cool, [0, 0, shotWidth, shotHeight]),
      wallMagenta: countProbe(shot, day, magenta, [0, 0, shotWidth, shotHeight]),
      foregroundTeal: countProbe(shot, day, cool, [900, 650, 1040, 690]),
    });
    const unoccluded = roomCounts(roomOff), occluded = roomCounts(roomOn);
    console.log('Room probe pixels:', { unoccluded, occluded });
    assert.ok(unoccluded.teal > 500 && unoccluded.wallMagenta > 500 && unoccluded.foregroundTeal > 100,
      'Depth off must expose both actual stripes, including teal over the foreground terminal');
    assert.ok(occluded.wallMagenta < unoccluded.wallMagenta * .01,
      'The wall must occlude the magenta stripe behind it');
    assert.ok(occluded.teal > 100 && occluded.foregroundTeal < unoccluded.foregroundTeal * .25,
      'The teal stripe must survive in front of the wall but be occluded by the foreground terminal');

    await page(`set('#projection-probe', 'off');`);
    await selectCamera('CAM_clock');
    const clockBase = await probe('off', true);
    const clockOff = await probe('clock', false);
    const clockOn = await probe('clock', true);
    // 1920×1080 authored CAM_clock: the probe crosses the dial around y=476;
    // these interior windows stay away from the numerals, spindle and rim boundaries.
    const clockRegions = {
      glass: [[930, 453, 980, 499], [1025, 453, 1075, 499]],
      rim: [[709, 453, 728, 499], [1280, 453, 1299, 499]],
      outside: [[662, 453, 682, 499], [1326, 453, 1346, 499]],
    };
    for (const [name, regions] of Object.entries(clockRegions)) {
      for (const [i, region] of regions.entries()) {
        const off = countProbe(clockOff, clockBase, cool, region);
        const on = countProbe(clockOn, clockBase, cool, region);
        console.log(`Clock probe ${name} (${i + 1}): ${off} → ${on} cyan pixels with depth`);
        assert.ok(off > 250, `${name}: the cyan bar must cross this window with depth disabled`);
        assert.ok(name === 'rim' ? on < off * .15 : on > off * .75,
          `${name}: ${name === 'rim' ? 'opaque clock rim must occlude the probe' : 'cyan must remain visible'}`);
      }
    }
    await page(`set('#projection-probe', 'off');`);
    await selectCamera('CAM_calendar_dossier');
    const calendarBase = await screenshot('Calendar dossier without dynamic content');
    await page(`set('#projection-content', true); await paint();`);
    const cameraFile = new URL('../public/projection/camera.json', import.meta.url);
    const { cameras: cameraMetadata } = JSON.parse(await readFile(cameraFile, 'utf8'));
    const setContentValue = (kind, input, expected = input) => page(`
      set('#projection-${kind}', ${JSON.stringify(input)}, 'input');
      const read = ${kind === 'time' ? 'clockTime' : 'calendarDate'};
      const expected = ${JSON.stringify(expected)};
      await waitFor(read, value => value === expected, '${kind} override ' + expected);
      await paint();
      if (read() !== expected) throw new Error('${kind} override did not stay fixed: ' + read());
    `);

    const clockPresets = ['12:00:00', '03:00:00', '06:00:00', '09:00:00', '10:08:37'];
    for (const [camera, baseline] of [['CAM_viewport', day], ['CAM_clock', clockBase]]) {
      await selectCamera(camera);
      const project = screenProjection(cameraMetadata[camera]);
      for (const time of clockPresets) {
        await page(`
          const expected = ${JSON.stringify(time)};
          get('[data-clock-time="' + expected + '"]').click();
          await waitFor(clockTime, value => value === expected, 'Clock preset ' + expected);
          await paint();
          if (clockTime() !== expected) throw new Error('Preset did not stay fixed: ' + clockTime());
        `);
        const shot = await screenshot(`${camera} clock preset ${time}`);
        checkClockPixels(shot, baseline, project, camera, time);
      }
    }

    await setContentValue('time', '21:24', '21:24:00');
    const manualClock = await screenshot('Clock time input 21:24 (normalized to 21:24:00)');
    checkClockPixels(manualClock, clockBase, screenProjection(cameraMetadata.CAM_clock), 'CAM_clock', '21:24:00');
    const readLiveClock = `() => ({ shown: clockTime(), local: localNow().time })`;
    const firstTick = await page(`
      get('#projection-live-time').click();
      if (get('#projection-time').value !== '') throw new Error('Live time did not clear the time input');
      return waitFor(${readLiveClock}, ({ shown, local }) => shown === local && shown !== '21:24:00',
        'Clock returns to local time');
    `);
    const liveClock = await screenshot('Live clock after clearing the time override');
    const nextTick = await page(`
      const first = ${JSON.stringify(firstTick.shown)};
      return waitFor(${readLiveClock}, ({ shown, local }) => shown === local && shown !== first,
        'Live clock advances without input');
    `);
    const nextClock = await screenshot('Live clock after another local tick');
    assert.ok(!manualClock.equals(liveClock), 'Clearing the time override must change the rendered clock');
    // If capture crossed the first tick, it may match the next capture. In that case wait for a fresh tick.
    if (liveClock.equals(nextClock)) {
      await page(`
        const afterCapture = clockTime();
        await waitFor(${readLiveClock}, ({ shown, local }) => shown === local && shown !== afterCapture,
          'Next live clock draw');
      `);
      assert.ok(!nextClock.equals(await screenshot('Live clock one tick later')), 'Live seconds must move the rendered hand');
    }
    console.log(`Live clock: manual override cleared, followed browser ticks ${firstTick.shown} → ${nextTick.shown}.`);

    await selectCamera('CAM_calendar_dossier');
    const calendarShots = new Map();
    for (const date of ['2024-03-01', '2024-09-28', '2024-02-29']) {
      await setContentValue('date', date);
      const shot = await screenshot(`Calendar date override ${date}`);
      checkCalendarPixels(shot, calendarBase, date);
      for (const [previous, previousShot] of calendarShots) {
        checkCalendarPixels(shot, previousShot, `${date} versus ${previous}`);
      }
      calendarShots.set(date, shot);
    }

    const clearDate = () => page(`
      get('#projection-live-date').click();
      if (get('#projection-date').value !== '') throw new Error('Live date did not clear the date input');
      return waitFor(calendarDate, shown => shown === localNow().date, 'Calendar returns to browser local today');
    `);
    let today = await clearDate();
    let liveDate = await screenshot(`Live calendar for ${today}`);
    if (today !== await page(`return localNow().date;`)) {
      // A run spanning local midnight should compare two shots of the same civil day.
      today = await clearDate();
      liveDate = await screenshot(`Live calendar after midnight for ${today}`);
    }
    checkCalendarPixels(liveDate, calendarBase, `live ${today}`);
    await setContentValue('date', today);
    assert.ok(liveDate.equals(await screenshot(`Calendar with explicit date ${today}`)),
      'Live calendar must render exactly like an override for browser local today');
    await clearDate();
    console.log(`Live calendar: date override cleared, following browser local today (${today}).`);

    // No OS clock mutation: advance the tab's wall clock and exercise the actual wake/resume handlers.
    const recovered = await page(`
      const RealDate = window.Date;
      const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
      let simulated = new RealDate(2024, 11, 31, 23, 59, 59, 600).getTime();
      let hidden = false;
      window.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : [simulated])); }
        static now() { return simulated; }
      };
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      const visibility = () => document.dispatchEvent(new Event('visibilitychange'));
      const civil = () => calendarDate() + 'T' + clockTime();
      try {
        visibility();
        await waitFor(civil, value => value === '2024-12-31T23:59:59', 'Pre-midnight live display');
        simulated += 700;
        await waitFor(civil, value => value === '2025-01-01T00:00:00', 'Automatic local midnight update');
        await paint();
        hidden = true;
        visibility();
        simulated = new RealDate(2028, 1, 29, 2, 34, 56).getTime();
        await paint();
        if (civil() !== '2025-01-01T00:00:00') throw new Error('Hidden preview should stay idle');
        hidden = false;
        visibility();
        return await waitFor(civil, value => value === '2028-02-29T02:34:56', 'Resumed at current wall time');
      } finally {
        window.Date = RealDate;
        if (hiddenDescriptor) Object.defineProperty(document, 'hidden', hiddenDescriptor);
        else delete document.hidden;
        visibility();
      }
    `);
    assert.equal(recovered, '2028-02-29T02:34:56');
    console.log('Visible midnight rollover and immediate catch-up after simulated tab inactivity passed.');

    await setContentValue('time', '10:08:37');
    await setContentValue('date', '2024-09-28');
    await lighting(0);
    await page(`set('#projection-content', false); await paint();`);
    const calendarNightBase = await screenshot('Night calendar without ink');
    await page(`set('#projection-content', true); await paint();`);
    checkCalendarPixels(await screenshot('Night calendar ink'), calendarNightBase, 'night');
    await selectCamera('CAM_clock');
    await page(`set('#projection-content', false); await paint();`);
    const clockNightBase = await screenshot('Night dial without hands');
    await page(`set('#projection-content', true); await paint();`);
    const clockNight = await screenshot('Night dial with hands');
    const [cx, cy] = screenProjection(cameraMetadata.CAM_clock)(clockCenter);
    let changedOnDial = 0, changedOutside = 0, redPixels = 0;
    for (let y = 0; y < shotHeight; y++) {
      for (let x = 0; x < shotWidth; x++) {
        const i = (y * shotWidth + x) * 3;
        if (pixelDelta(clockNight, clockNightBase, i) < 7) continue;
        if (Math.hypot(x - cx, y - cy) < 210) {
          changedOnDial++;
          if (clockNight[i] - clockNight[i + 1] > 32) redPixels++;
        } else changedOutside++;
      }
    }
    assert.ok(changedOnDial > 500 && changedOutside === 0, 'Night hands must be visible, confined to the dial');
    assert.ok(redPixels > 60, 'The second hand should still read as red at night');
    console.log(`Night clock: ${changedOnDial} hand pixels (${redPixels} red), none off the dial.`);

    assert.deepEqual(bidi.errors, [], 'Browser console errors');
    console.log('Projection browser checks passed.');
  } catch (error) {
    if (bidi.errors.length) console.error('Browser console errors:', bidi.errors);
    throw error;
  } finally {
    try { if (session) await bidi.call('session.end', {}, 5_000); }
    catch (error) { console.warn(`Could not end BiDi session: ${error.message}`); }
    finally { bidi.close(); }
  }
}

await run();
