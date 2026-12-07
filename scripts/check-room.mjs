// Run against a local Vite dev/preview server and a dedicated Chromium CDP port.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const base = new URL(process.argv[2] || 'http://127.0.0.1:5173/');
const debuggerUrl = new URL(process.argv[3] || 'http://127.0.0.1:9222/');
for (const url of [base, debuggerUrl]) assert(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
base.searchParams.set('debug', '');
const tab = await (await fetch(new URL('json/new?about:blank', debuggerUrl), { method: 'PUT' })).json();
const socket = new WebSocket(tab.webSocketDebuggerUrl);
const pending = new Map();
const errors = [];
let sequence = 0;

socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.id) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(Error(message.error.message));
    else resolve(message.result);
  }
  if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text);
  if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
    errors.push(message.params.args.map((arg) => arg.value ?? arg.description).join(' '));
  }
  if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error')
    errors.push(message.params.entry.text);
};

function call(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await call('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  });
  if (result.exceptionDetails)
    throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
async function until(condition) {
  const deadline = Date.now() + 30000;
  do {
    if (await evaluate(condition)) return;
    await delay(100);
  } while (Date.now() < deadline);
  throw Error('Timed out waiting for ' + condition);
}
const click = (selector) => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()');
async function sceneClick(point) {
  const { x, y } = await evaluate(point);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
}
function modelCenter(name) {
  return `(() => {
    const mesh=__attic.root.getObjectByName(${JSON.stringify(name)});
    mesh.geometry.computeBoundingBox();
    const center=mesh.geometry.boundingBox.getCenter(mesh.position.clone());
    const p=mesh.localToWorld(center).project(__attic.camera);
    return {x:(1+p.x)*innerWidth/2,y:(1-p.y)*innerHeight/2};
  })()`;
}
async function clickModel(name) {
  await sceneClick(modelCenter(name));
}
async function focus(id) {
  await click('#room-menu');
  await click('#list [data-object="' + id + '"]');
}
try {
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  for (const domain of ['Page', 'Runtime', 'Log']) await call(domain + '.enable');
  await call('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await call('Page.navigate', { url: base.href });
  await until('Boolean(window.__attic)');
  const baseline = await evaluate(`(() => {
    const {root,camera,renderer} = window.__attic;
    const home = root.getObjectByName('CAM_home');
    const gl = renderer.getContext();
    const driverInfo = gl.getExtension('WEBGL_debug_renderer_info');
    return { driver:driverInfo ? gl.getParameter(driverInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), readyObservedMs:Math.round(performance.now()), lensError:Math.abs(camera.fov-home.fov), helper:root.getObjectByName('LABEL_anchor').visible,
      intensity:root.getObjectByName('Light').intensity, drawCalls:renderer.info.render.calls,
      markers:document.querySelectorAll('.marker:not([hidden])').length,
      detail:performance.getEntriesByType('resource').filter(r=>r.name.includes('/detail/')).length };
  })()`);
  await evaluate("window.atticLowClock = __attic.root.getObjectByName('mantel_clock_01').material.map");
  assert.equal(
    await evaluate("Array.from(document.fonts).some(f=>f.family==='AtticWall' && f.status==='loaded')"),
    true,
  );
  await click('#room-menu');
  await delay(550);
  assert(
    await evaluate(
      "document.querySelector('#directory').getBoundingClientRect().right >= innerWidth-1 && document.querySelector('#scene-shell').getBoundingClientRect().width < innerWidth*.9",
    ),
  );
  await click('#directory [data-close]');
  await click('#legend');
  assert(await evaluate("document.querySelector('#legend').getAttribute('aria-pressed') === 'false' && getComputedStyle(document.querySelector('.marker-tip')).display === 'none' && localStorage.getItem('attic.tooltips') === 'off'"));
  await click('#legend');
  assert(await evaluate("document.querySelector('#legend').getAttribute('aria-pressed') === 'true' && !document.querySelector('#directory').open"));
  await delay(550);
  assert.equal(baseline.detail, 0);
  assert.equal(baseline.helper, false);
  assert.equal(baseline.markers, 4);
  assert.equal(await evaluate("document.querySelectorAll('[data-object=picture]').length"), 0);
  const picture = await evaluate(modelCenter('attic_painting_surface'));
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...picture });
  await delay(350);
  assert(await evaluate("document.querySelector('#room').style.cursor !== 'pointer' && !document.querySelector('.marker.active')"));
  await clickModel('attic_painting_surface');
  await until("document.querySelector('#markers').hidden");
  await delay(1200);
  assert.equal(await evaluate("document.querySelector('#app').dataset.focus"), 'picture');
  assert.equal(await evaluate("location.href"), base.href);
  assert.equal(await evaluate("document.querySelector('#app').classList.contains('depart')"), false);
  await clickModel('attic_painting_surface');
  assert(await evaluate("document.querySelector('#app').classList.contains('depart')"));
  await click('#home');
  await delay(1000);
  assert.equal(baseline.intensity, 1.527890550034619);
  assert(baseline.lensError < 0.001);
  const markerCenter = await evaluate(`(() => {
    const r=document.querySelector('.marker[data-object=clock]').getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...markerCenter });
  await until("document.querySelector('.marker[data-object=clock]').classList.contains('active')");
  await delay(850);
  const tipOpacity = await evaluate(`Object.fromEntries([...document.querySelectorAll('.marker')].map(marker =>
    [marker.dataset.object, Number(getComputedStyle(marker.querySelector('.marker-tip')).opacity)]))`);
  assert.equal(tipOpacity.clock, 1);
  assert(tipOpacity.radio > 0 && tipOpacity.radio < tipOpacity.clock);
  // Retarget the real rig during hover, focus travel and return travel.
  await evaluate(`(() => {
    window.atticFrameIntervals = [];
    let previous = performance.now();
    const sample = now => {
      window.atticFrameIntervals.push(now-previous);
      previous = now;
      if (window.atticFrameIntervals.length<30) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  })()`);
  await focus('laptop');
  await delay(140);
  const discontinuity = await evaluate(`(() => {
    const {camera}=window.__attic;
    const snapshot=()=>[...camera.position.toArray(),...camera.quaternion.toArray(),camera.fov];
    const before=snapshot();
    document.querySelector('#home').click();
    document.querySelector('#room-menu').click();
    document.querySelector('#list [data-object=notebook]').click();
    return Math.max(...snapshot().map((v,i)=>Math.abs(v-before[i])));
  })()`);
  assert.equal(discontinuity, 0);
  await until("!document.querySelector('#read-note').hidden");
  await delay(500);
  const poseError = await evaluate(`(() => {
    const {root,camera}=window.__attic, target=root.getObjectByName('CAM_focus_notebook');
    return [camera.position.distanceTo(target.position),camera.quaternion.angleTo(target.quaternion.clone().normalize())];
  })()`);
  assert(poseError.every((value) => value < 0.001));
  const pageCount = await evaluate("Number(document.querySelector('#caption').textContent.split(' of ')[1])");
  assert(pageCount > 1);
  assert(await evaluate("document.querySelector('#previous-page').disabled"));
  for (let page = 2; page <= pageCount; page++) {
    await click('#next-page');
    assert.equal(
      await evaluate("document.querySelector('#caption').textContent"),
      `Résumé · Page ${page} of ${pageCount}`,
    );
  }
  assert(await evaluate("document.querySelector('#next-page').disabled"));
  await click('#previous-page');
  assert.equal(await evaluate("document.querySelector('#next-page').disabled"), false);
  await clickModel('binder_notebook');
  await until("document.querySelector('#note').open");
  assert(await evaluate("document.querySelector('#resume-transcript').innerText.includes('Three.js')"));
  assert(await evaluate("document.querySelector('#resume-transcript').innerText.includes('SpacetimeDB')"));
  assert(await evaluate("document.querySelector('#resume-transcript').innerText.includes('Education')"));
  await click('#note [data-close]');
  const pose = () =>
    evaluate(
      '[...__attic.camera.position.toArray(),...__attic.camera.quaternion.toArray(),__attic.camera.fov]',
    );
  const stationary = await pose();
  await focus('clock');
  await until("document.documentElement.classList.contains('day')");
  await focus('radio');
  await delay(600);
  assert.equal(await evaluate("document.querySelector('#app').dataset.focus"), 'notebook');
  assert((await pose()).every((v, i) => Math.abs(v - stationary[i]) < 0.001));
  await click('#home');
  await delay(1600);
  assert.equal(
    await evaluate("document.querySelector('#list [data-object=clock] span').textContent"),
    'Lamplight',
  );
  await clickModel('mantel_clock_01');
  await until("!document.documentElement.classList.contains('day')");
  assert.equal(
    await evaluate("document.querySelector('#list [data-object=clock] span').textContent"),
    'Daylight',
  );
  await until("__attic.root.getObjectByName('mantel_clock_01').material.map !== window.atticLowClock");
  const radioLabel = await evaluate("document.querySelector('#list [data-object=radio]').textContent");
  await clickModel('vintage_radio_transceiver');
  assert.notEqual(
    await evaluate("document.querySelector('#list [data-object=radio]').textContent"),
    radioLabel,
  );
  assert.equal(await evaluate("document.querySelector('#app').dataset.focus"), undefined);
  const painting = await evaluate(`(() => {
    const mesh = __attic.root.getObjectByName('attic_painting_surface');
    const {image, repeat, offset} = mesh.material.map;
    const {width, height} = mesh.geometry.parameters;
    return {
      cropAspect: image.naturalWidth * repeat.x / (image.naturalHeight * repeat.y),
      frameAspect: width / height,
      fullAxis: Math.max(repeat.x, repeat.y),
      center: [offset.x + repeat.x / 2, offset.y + repeat.y / 2],
    };
  })()`);
  assert(Math.abs(painting.cropAspect - painting.frameAspect) < 1e-6);
  assert.equal(painting.fullAxis, 1);
  assert.deepEqual(painting.center, [0.5, 0.5]);
  await focus('laptop');
  await until("!document.querySelector('#display').hidden");
  await click('.crt-launchers [aria-label="Contact me"]');
  assert.equal(await evaluate("document.querySelector('.crt-mail').checkValidity()"), false);
  await click('.crt-toolbar button');
  for (const [app, host] of [
    ['GitHub', 'github.com'],
    ['LinkedIn', 'www.linkedin.com'],
    ['Scheduler', 'dospoint0.github.io'],
  ]) {
    await click('.crt-launchers [aria-label="' + app + '"]');
    assert.equal(await evaluate("document.querySelector('.crt-profile a').hostname"), host);
    assert.equal(
      await evaluate(
        "document.querySelectorAll('.crt-toolbar a, .crt-toolbar [aria-label=Back], .crt-toolbar [aria-label=Forward], .crt-content iframe').length",
      ),
      0,
    );
    await click('.crt-toolbar button');
  }
  await click('#home');
  // Travel and the last on-demand texture upload can settle at different times.
  await until(`(async () => {
    const before = __attic.renderer.info.render.frame;
    await new Promise(resolve => setTimeout(resolve, 500));
    return before === __attic.renderer.info.render.frame;
  })()`);
  const details = await evaluate(
    "performance.getEntriesByType('resource').filter(r=>r.name.includes('/detail/')).length",
  );
  assert(details > 0);
  const frameIntervals = await evaluate(`(() => {
    const samples=window.atticFrameIntervals.slice(1).sort((a,b)=>a-b);
    return {samples:samples.length,medianMs:samples[Math.floor(samples.length*.5)],p95Ms:samples[Math.floor(samples.length*.95)]};
  })()`);
  await call('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await click('#room-menu');
  await delay(550);
  assert(
    await evaluate(
      "document.querySelector('#directory').getBoundingClientRect().left > 0 && document.querySelector('#directory').getBoundingClientRect().right <= innerWidth+1",
    ),
  );
  await call('Input.dispatchKeyEvent', {
    type: 'keyDown',
    key: 'Escape',
    code: 'Escape',
    windowsVirtualKeyCode: 27,
  });
  await call('Input.dispatchKeyEvent', {
    type: 'keyUp',
    key: 'Escape',
    code: 'Escape',
    windowsVirtualKeyCode: 27,
  });
  await until("!document.querySelector('#directory').open");
  for (const width of [320, 390]) {
    await call('Emulation.setDeviceMetricsOverride', {width, height: 844, deviceScaleFactor: 1, mobile: true});
    await delay(650);
    const tips = await evaluate(`Array.from(document.querySelectorAll('.marker:not([hidden]) .marker-tip'), tip => tip.getBoundingClientRect().toJSON())`);
    assert.equal(tips.length, 4);
    for (const [i, box] of tips.entries()) {
      assert(box.left >= 0 && box.right <= width && box.width > 0);
      assert(tips.slice(i + 1).every(other =>
        box.right <= other.left || box.left >= other.right || box.bottom <= other.top || box.top >= other.bottom
      ));
    }
  }
  const handleCenter = () => evaluate(`(() => {
    const rect = document.querySelector('#credits-pull').getBoundingClientRect();
    return {x: rect.left + rect.width/2, y: rect.top + rect.height/2};
  })()`);
  const handle = await handleCenter();
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', ...handle, button: 'left', buttons: 1, clickCount: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: handle.x, y: handle.y - 85, buttons: 1 });
  assert(await evaluate("document.querySelector('#projector').classList.contains('dragging')"));
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: handle.x, y: handle.y - 85, button: 'left', clickCount: 1 });
  await until("document.querySelector('#credits-reel').scrollTop > 2");
  assert(await evaluate("document.querySelector('#scene-shell').inert && document.querySelectorAll('#credits-reel section').length === 5 && document.querySelector('#credits-reel a').href.startsWith('https://polyhaven.com/a/')"));
  await click('#credits-play');
  const paused = await evaluate("document.querySelector('#credits-reel').scrollTop");
  await delay(550);
  assert.equal(await evaluate("document.querySelector('#credits-reel').scrollTop"), paused);
  const raised = await handleCenter();
  for (const clickCount of [1, 2]) {
    for (const type of ['mousePressed', 'mouseReleased'])
      await call('Input.dispatchMouseEvent', { type, ...raised, button: 'left', clickCount });
  }
  await until("!document.querySelector('#scene-shell').inert");
  await call('Emulation.setEmulatedMedia', { features: [{name: 'prefers-reduced-motion', value: 'reduce'}] });
  await click('#credits-pull');
  assert(await evaluate("document.querySelector('#credits-play').textContent === 'Play roll' && !document.querySelector('#credits-screen').inert"));
  await call('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27});
  await until("document.querySelector('#credits-screen').inert");
  // Complete the second-click navigation against a local fixture.
  await call('Fetch.enable', {patterns: [{urlPattern: 'https://foundry.naiflohani.com/*', resourceType: 'Document'}]});
  socket.addEventListener('message', ({data}) => {
    const message = JSON.parse(data);
    if (message.method === 'Fetch.requestPaused') {
      void call('Fetch.fulfillRequest', {
        requestId: message.params.requestId, responseCode: 200,
        responseHeaders: [{name: 'Content-Type', value: 'text/html'}],
        body: Buffer.from('<title>Foundry navigation check</title><link rel="icon" href="data:,">').toString('base64'),
      });
    }
  });
  const aim = await evaluate(modelCenter('attic_painting_surface'));
  assert.equal(await evaluate(`document.elementFromPoint(${aim.x},${aim.y})?.id`), 'room');
  await clickModel('attic_painting_surface');
  await until("document.querySelector('#app').dataset.focus === 'picture' && document.querySelector('#markers').hidden");
  await clickModel('attic_painting_surface');
  await until("document.title === 'Foundry navigation check'");
  assert.equal(await evaluate("location.href"), 'https://foundry.naiflohani.com/');
  assert.deepEqual(errors, []);
  console.log({
    baseline,
    resumePages: pageCount,
    discontinuity,
    poseError,
    frameIntervals,
    detailRequests: details,
    idleGpuFrames: 0,
    browserErrors: errors,
  });
} finally {
  socket.close();
  await fetch(new URL('json/close/' + tab.id, debuggerUrl));
}
