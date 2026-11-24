/**
 * GitHub Pages: serve the same app shell for unknown paths.
 * The app is a single scene with no client-side routes; a 404.html copy means
 * deep links still boot into the attic instead of GitHub's default 404.
 */
import { copyFile, writeFile } from 'node:fs/promises';
await copyFile('dist/index.html', 'dist/404.html');
await writeFile('dist/.nojekyll', '');
console.log('[build] dist/404.html and dist/.nojekyll written');
