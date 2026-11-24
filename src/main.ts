import './styles/attic.css';
import { AtticApp } from './app';

const app = new AtticApp();
void app.init().catch((error) => {
  console.error('[attic]', error);
  document.querySelector('#caption')!.textContent =
    'The room could not open. Use the links in the object index.';
});
if (import.meta.hot) import.meta.hot.dispose(() => app.dispose());
