/**
 * GitHub Pages: serve the same app shell for unknown paths.
 * The app is a single scene with no client-side routes; a 404.html copy means
 * deep links still boot into the attic instead of GitHub's default 404.
 */
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

// Legacy experiments and source/recovery assets may remain in public/ for local development.
// Ship only what the current site, accessible transcripts, and credits actually reference.
const files = [
  'projection/camera.json', 'projection/interactive.optimized.glb',
  ...['day', 'night'].flatMap((state) => ['2k', '4k', '6k'].map((tier) => `projection/${state}_${tier}.webp`)),
  ...['crt_on', 'static', 'tick', 'tuned_chime', 'ui_click', 'ui_hover'].map((name) => `audio/${name}.wav`),
  'fonts/punk-kid.ttf', 'fonts/punk-kid-license.txt', 'images/painting.jpg',
  'markdowns/Intelligence Report.md',
];
const optionalResume = 'markdowns/Resume- Software Engineering.md';
const copied = await Promise.all([...files, optionalResume].map(async (file) => {
  const destination = `dist/${file}`;
  await mkdir(dirname(destination), { recursive: true });
  try {
    await copyFile(`public/${file}`, destination);
    return true;
  } catch (error) {
    if (file !== optionalResume || error.code !== 'ENOENT') throw error;
    return false;
  }
}));
console.log(`[build] copied ${copied.filter(Boolean).length} production public assets`);
await copyFile('dist/index.html', 'dist/404.html');
await writeFile('dist/.nojekyll', '');
console.log('[build] dist/404.html and dist/.nojekyll written');
