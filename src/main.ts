import './styles/base.css';
import './styles/layout.css';
import './styles/menu.css';
import './styles/overlays.css';
import { AtticApp } from './app';

const root = document.getElementById('app');
if (!root) throw new Error('#app is missing');

const app = new AtticApp(root);
void app.init().catch((error) => {
  console.error(error);
  document.documentElement.dataset.atticError = 'true';
});

if (import.meta.hot) {
  import.meta.hot.dispose(() => app.dispose());
}
