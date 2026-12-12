/**
 * GitHub Pages: serve the same app shell for unknown paths.
 * The app is a single scene with no client-side routes; a 404.html copy means
 * deep links still boot into the attic instead of GitHub's default 404.
 */
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { productionAssets as files } from './production-assets.mjs';

await Promise.all(files.map(async (file) => {
  const destination = `dist/${file}`;
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(`public/${file}`, destination);
}));
console.log(`[build] copied ${files.length} production public assets`);
await copyFile('dist/index.html', 'dist/404.html');
await writeFile('dist/.nojekyll', '');
console.log('[build] dist/404.html and dist/.nojekyll written');
