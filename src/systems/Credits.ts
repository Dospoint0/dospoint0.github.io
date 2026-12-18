import site from '../config/site.json';
import { assetUrl } from '../core/urls';

function renderCredits(reel: HTMLElement) {
  const sections = document.createDocumentFragment();
  const title = document.createElement('h2');
  title.textContent = site.credits.title;
  sections.append(title);
  let section: HTMLElement | undefined;
  for (const line of site.credits.entries) {
    if (line.startsWith('## ')) {
      section = document.createElement('section');
      const heading = document.createElement('h3');
      heading.textContent = line.slice(3);
      section.append(heading);
      sections.append(section);
      continue;
    }
    if (!section || !line.startsWith('- ')) continue;
    const row = document.createElement('p');
    const entry = line.slice(2);
    const linked = /^(.*?: )\[([^\]]+)\]\((https?:\/\/[^\s]+|public\/[^\s]+)\)$/.exec(entry);
    if (linked) {
      const [, asset, author, source] = linked;
      const link = document.createElement('a');
      link.href = source.startsWith('public/') ? assetUrl(source.slice(7)) : source;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = author;
      row.append(asset, link);
    } else {
      row.textContent = entry;
    }
    section.append(row);
  }
  reel.replaceChildren(sections);
}

export function bindCredits(signal: AbortSignal, onOpen: () => void) {
  const projector = document.getElementById('projector')!;
  const screen = document.getElementById('credits-screen')!;
  const handle = document.getElementById('credits-pull')!;
  const reel = document.getElementById('credits-reel')!;
  const playback = document.getElementById('credits-play')!;
  const room = document.getElementById('scene-shell')!;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const opts = { signal };
  renderCredits(reel);

  let open = false;
  let playing = false;
  let frame = 0;
  let drag: { id: number; y: number; offset: number } | null = null;

  function setPlaying(value: boolean) {
    playing = value;
    cancelAnimationFrame(frame);
    playback.textContent = value ? site.credits.pause : site.credits.play;
    if (!value) return;
    if (reel.scrollTop >= reel.scrollHeight - reel.clientHeight - 1) reel.scrollTop = 0;
    let position = reel.scrollTop;
    let last = performance.now();
    const advance = (now: number) => {
      position += Math.min(100, now - last) * .022;
      last = now;
      reel.scrollTop = position;
      if (position >= reel.scrollHeight - reel.clientHeight) setPlaying(false);
      else frame = requestAnimationFrame(advance);
    };
    frame = requestAnimationFrame(advance);
  }

  function settle(value: boolean) {
    drag = null;
    if (value && !open) projector.parentElement!.scrollIntoView({ block: 'end' });
    projector.classList.remove('dragging');
    projector.style.removeProperty('transform');
    projector.classList.toggle('open', value);
    if (open === value) return;
    open = value;
    if (open) onOpen();
    handle.focus({ preventScroll: true });
    handle.setAttribute('aria-expanded', String(open));
    handle.textContent = open ? site.credits.close : site.credits.title;
    handle.title = open ? site.credits.closeTitle : site.credits.open;
    room.inert = open;
    screen.inert = !open;
    if (open) reel.scrollTop = 0;
    setPlaying(open && !reduced.matches);
  }

  handle.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    handle.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, y: event.clientY, offset: 0 };
  }, opts);
  window.addEventListener('pointermove', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    drag.offset = event.clientY - drag.y;
    if (Math.abs(drag.offset) < 4 && !projector.classList.contains('dragging')) return;
    const height = projector.offsetHeight;
    const offset = Math.max(0, Math.min(height, (open ? 0 : height) + drag.offset));
    projector.classList.add('dragging');
    projector.style.transform = 'translate(-50%, ' + offset + 'px)';
  }, opts);
  window.addEventListener('pointerup', (event) => {
    if (!drag || drag.id !== event.pointerId) return;
    const distance = event.clientY - drag.y;
    settle(Math.abs(distance) >= 28 ? distance < 0 : Math.abs(distance) < 8 ? !open : open);
  }, opts);
  handle.addEventListener('pointercancel', () => settle(open), opts);
  handle.addEventListener('lostpointercapture', () => { if (drag) settle(open); }, opts);
  handle.addEventListener('click', (event) => {
    if (event.detail === 0) settle(!open); // Keyboard and assistive technology.
  }, opts);
  window.addEventListener('keydown', (event) => {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      settle(false);
    }
  }, opts);
  playback.addEventListener('click', () => setPlaying(!playing), opts);
  for (const type of ['wheel', 'pointerdown', 'focusin']) {
    reel.addEventListener(type, () => setPlaying(false), opts);
  }
  reduced.addEventListener('change', () => { if (reduced.matches) setPlaying(false); }, opts);
  signal.addEventListener('abort', () => { settle(false); cancelAnimationFrame(frame); }, { once: true });
}
