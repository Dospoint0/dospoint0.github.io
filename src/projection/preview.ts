import { Vector2 } from 'three';
import { assetUrl } from '../core/urls';
import { focusByTarget } from './depth';
import { parseClockTime, parseLocalDate } from './localTime';
import { ProjectionRoom } from './room';
import './preview.css';

export function mountProjectionPreview() {
  const controller = new AbortController();
  const { signal } = controller;
  const app = document.querySelector<HTMLElement>('#app')!;
  const panel = document.createElement('main');
  panel.className = 'projection-preview';
  panel.innerHTML = `
    <header>
      <h1>Projection preview</h1>
      <a href="${assetUrl('')}">Back to portfolio</a>
      <fieldset disabled aria-label="Projection diagnostics">
        <label>Camera <select id="projection-camera"></select></label>
        <label><input type="checkbox" id="projection-pointer"> Pointer look</label>
        <label><input type="checkbox" id="projection-wire"> Landmark wireframe</label>
        <button type="button" id="projection-light">Switch to night</button>
        <label>Day mix <input type="range" id="projection-day-amount" min="0" max="1" step="0.01" value="1"></label>
        <label><input type="checkbox" id="projection-depth" checked> Static depth</label>
        <label><input type="checkbox" id="projection-content" checked> Clock &amp; calendar</label>
        <label>Probe <select id="projection-probe">
          <option value="off">Off</option>
          <option value="room">Room sweep / wall</option>
          <option value="clock">Clock glass / rim</option>
        </select></label>
        <details class="projection-content-controls">
          <summary>Clock &amp; calendar test controls</summary>
          <div>
            <label>Test time <input id="projection-time" type="time" step="1"></label>
            <button id="projection-live-time" type="button">Live time</button>
            <button type="button" data-clock-time="12:00:00">12:00</button>
            <button type="button" data-clock-time="03:00:00">03:00</button>
            <button type="button" data-clock-time="06:00:00">06:00</button>
            <button type="button" data-clock-time="09:00:00">09:00</button>
            <button type="button" data-clock-time="10:08:37">10:08:37</button>
            <label>Test date <input id="projection-date" type="date"></label>
            <button id="projection-live-date" type="button">Today</button>
          </div>
        </details>
      </fieldset>
    </header>
    <div class="projection-stage"><canvas aria-label="Fixed-origin bunker projection"></canvas></div>
    <footer>
      <p role="status">Loading projection assets…</p>
      <output id="projection-coverage" aria-live="off"></output>
      <output id="projection-content-readout" aria-live="off"></output>
    </footer>`;
  app.hidden = true;
  app.after(panel);
  const el = <T extends HTMLElement>(selector: string) => panel.querySelector<T>(selector)!;
  const cameraSelect = el<HTMLSelectElement>('#projection-camera');
  const overlayToggle = el<HTMLInputElement>('#projection-wire');
  const pointerToggle = el<HTMLInputElement>('#projection-pointer');
  const lightButton = el<HTMLButtonElement>('#projection-light');
  const dayRange = el<HTMLInputElement>('#projection-day-amount');
  const depthToggle = el<HTMLInputElement>('#projection-depth');
  const contentToggle = el<HTMLInputElement>('#projection-content');
  const timeInput = el<HTMLInputElement>('#projection-time');
  const dateInput = el<HTMLInputElement>('#projection-date');
  const probeSelect = el<HTMLSelectElement>('#projection-probe');
  const canvas = el<HTMLCanvasElement>('canvas');
  const status = el('p');
  const readout = el<HTMLOutputElement>('#projection-coverage');
  const contentReadout = el<HTMLOutputElement>('#projection-content-readout');
  const ndc = new Vector2();
  const readyHint = 'Projection ready. Click a scene target or use the camera selector.';

  const room = new ProjectionRoom(canvas, {
    viewport: canvas.parentElement!, diagnostics: true,
    configure(scene) {
      for (const name of scene.cameras.keys()) cameraSelect.add(new Option(name, name));
      cameraSelect.value = scene.master.name;
      updateContent();
    },
    onContextChange(lost) {
      status.textContent = lost ? 'Graphics context lost. Waiting for the browser to restore it…' : readyHint;
    },
    onFrame(scene) {
      if (!scene.root) return;
      const { motion, lighting, clockKey, dateKey } = scene;
      canvas.dataset.camera = motion.destination;
      canvas.dataset.moving = String(motion.moving);
      canvas.dataset.coverageMargin = String(motion.coverage.margin);
      canvas.dataset.dayAmount = String(lighting.dayAmount.value);
      if (clockKey) {
        canvas.dataset.clockTime = clockKey;
        canvas.dataset.calendarDate = dateKey;
        const label = `Clock ${clockKey} (${scene.clockOverride ? 'test' : 'live'}) · ` +
          `Calendar ${dateKey} (${scene.dateOverride ? 'test' : 'local'})`;
        if (contentReadout.value !== label) contentReadout.value = label;
      } else if (contentReadout.value) {
        delete canvas.dataset.clockTime;
        delete canvas.dataset.calendarDate;
        contentReadout.value = '';
      }
      dayRange.value = lighting.dayAmount.value.toFixed(2);
      lightButton.textContent = lighting.nextToggle === 0 ? 'Switch to night' : 'Switch to day';
      const { minU, maxU, minV, maxV } = motion.coverage;
      const percent = (n: number) => (Math.max(0, n) * 100).toFixed(2) + '%';
      readout.textContent = `UV X ${percent(minU)}–${percent(maxU)}, Y ${percent(minV)}–${percent(maxV)} (bottom-up)` +
        ` · ${scene.depthCount} depth meshes · ${scene.stats.calls} draws`;
    },
  });

  function updateContent() {
    room.contentEnabled = contentToggle.checked;
    room.clockOverride = parseClockTime(timeInput.value);
    room.dateOverride = parseLocalDate(dateInput.value);
    room.setContent();
  }

  function chooseCamera(name: string) {
    if (!room.cameras.has(name)) return;
    cameraSelect.value = name;
    room.navigate(name);
  }

  function pointer(event: MouseEvent) {
    const rect = canvas.getBoundingClientRect();
    return ndc.set(2 * (event.clientX - rect.left) / rect.width - 1, 1 - 2 * (event.clientY - rect.top) / rect.height);
  }

  const opts = { signal };
  cameraSelect.addEventListener('change', () => chooseCamera(cameraSelect.value), opts);
  overlayToggle.addEventListener('change', () => { room.wireEnabled = overlayToggle.checked; room.invalidate(); }, opts);
  depthToggle.addEventListener('change', () => { room.depthEnabled = depthToggle.checked; room.invalidate(); }, opts);
  contentToggle.addEventListener('change', updateContent, opts);
  timeInput.addEventListener('input', updateContent, opts);
  dateInput.addEventListener('input', updateContent, opts);
  el('#projection-live-time').addEventListener('click', () => { timeInput.value = ''; updateContent(); }, opts);
  el('#projection-live-date').addEventListener('click', () => { dateInput.value = ''; updateContent(); }, opts);
  for (const preset of panel.querySelectorAll<HTMLButtonElement>('[data-clock-time]')) {
    preset.addEventListener('click', () => { timeInput.value = preset.dataset.clockTime!; updateContent(); }, opts);
  }
  probeSelect.addEventListener('change', () => room.setProbe(probeSelect.value), opts);
  lightButton.addEventListener('click', () => { room.lighting.toggle(performance.now(), room.reduced.matches); room.invalidate(); }, opts);
  dayRange.addEventListener('input', () => { room.lighting.setAmount(dayRange.valueAsNumber); room.invalidate(); }, opts);
  const resetPointer = () => room.look(0, 0);
  pointerToggle.addEventListener('change', resetPointer, opts);
  canvas.addEventListener('pointermove', (event) => {
    if (!pointerToggle.checked || room.reduced.matches || event.pointerType !== 'mouse') return;
    const { x, y } = pointer(event);
    room.look(x, y);
  }, opts);
  canvas.addEventListener('pointerleave', resetPointer, opts);
  canvas.addEventListener('click', (event) => {
    if (!room.root) return;
    const hit = room.pick(pointer(event));
    status.textContent = hit ? `Picked ${hit}` : 'No interaction target at that point.';
    const focus = hit ? focusByTarget[hit] : undefined;
    if (focus) chooseCamera(focus);
  }, opts);

  void room.init().then(() => {
    if (signal.aborted) return;
    el<HTMLFieldSetElement>('fieldset').disabled = false;
    status.textContent = readyHint;
  }).catch((error: unknown) => {
    if (signal.aborted) return;
    room.dispose();
    status.textContent = `Projection unavailable: ${error instanceof Error ? error.message : String(error)}`;
    console.error('[projection]', error);
  });
  return () => {
    controller.abort();
    room.dispose();
    panel.remove();
    app.hidden = false;
  };
}
