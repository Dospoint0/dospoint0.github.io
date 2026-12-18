import site from './config/site.json';
import './styles/attic.css';

let dispose: (() => void) | undefined;
let stopped = false;
const params = new URLSearchParams(location.search);

async function boot() {
  if ((import.meta.env.DEV || import.meta.env.VITE_PROJECTION_DIAGNOSTICS === '1') && params.has('projection')) {
    const { mountProjectionPreview } = await import('./projection/preview');
    if (!stopped) dispose = mountProjectionPreview();
    return;
  }
  if (import.meta.env.DEV && !params.has('projected-room') &&
      (params.has('legacy') || params.has('lighting') || params.has('wallCompare') || params.has('streamDebug'))) {
    const { AtticApp } = await import('./app');
    if (stopped) return;
    const app = new AtticApp();
    dispose = () => app.dispose();
    await app.init();
    return;
  }
  const { ProjectionPortfolio } = await import('./projection/portfolio');
  if (stopped) return;
  const app = new ProjectionPortfolio();
  dispose = () => app.dispose();
  await app.init();
}

void boot().catch((error: unknown) => {
  if (stopped) return;
  console.error('[bunker]', error);
  document.querySelector('#caption')!.textContent = site.room.failed;
});
if (import.meta.hot) import.meta.hot.dispose(() => {
  stopped = true;
  dispose?.();
});
