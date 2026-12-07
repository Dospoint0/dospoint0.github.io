// Run after a normal npm run build (without VITE_PROJECTION_DIAGNOSTICS).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

const required = [
  'projection/camera.json', 'projection/interactive.optimized.glb',
  ...['day', 'night'].flatMap(state => ['2k', '4k', '6k'].map(tier => `projection/${state}_${tier}.webp`)),
  ...['crt_on', 'static', 'tick', 'tuned_chime', 'ui_click', 'ui_hover'].map(name => `audio/${name}.wav`),
  'fonts/punk-kid.ttf', 'fonts/punk-kid-license.txt', 'images/painting.jpg',
  'markdowns/Intelligence Report.md',
];
const optionalResume = 'markdowns/Resume- Software Engineering.md';
if (await stat(join('public', optionalResume)).catch((error) => {
  if (error.code !== 'ENOENT') throw error;
})) required.push(optionalResume);
const allowed = new Set([...required, 'index.html', '404.html', '.nojekyll']);
async function files(dir, prefix = '') {
  const result = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const relative = prefix + entry.name;
    if (entry.isDirectory()) result.push(...await files(join(dir, entry.name), `${relative}/`));
    else result.push(relative);
  }
  return result;
}
const output = await files('dist');
const code = output.filter(file => /^assets\/[^/]+\.js$/.test(file));
assert.ok(code.length > 0);
const html = await readFile('dist/index.html', 'utf8');
const base = (process.env.VITE_BASE || '/').replace(/\/?$/, '/');
assert.equal(await readFile('dist/404.html', 'utf8'), html, '404 shell differs from index');
assert.ok(output.includes('.nojekyll'), 'Missing .nojekyll');
const references = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]*\/assets\/[^"?#]+)"/g)];
assert.ok(references.some(([, url]) => url.endsWith('.js')), 'No entry script in the HTML');
for (const [, url] of references) {
  assert.ok(url.startsWith(`${base}assets/`), `Unexpected HTML asset URL for ${base}: ${url}`);
  assert.ok(output.includes(url.slice(base.length)), `Missing HTML asset: ${url}`);
}
for (const file of output) {
  assert.ok(allowed.has(file) || /^assets\/[a-z0-9_-]+\.(js|css)$/i.test(file), `Unexpected production file: ${file}`);
  assert.doesNotMatch(file, /(?:EXRLoader|worker-|preview-|lil-gui)/i, `Legacy or diagnostic chunk: ${file}`);
}
const bundle = (await Promise.all(code.map(file => readFile(join('dist', file), 'utf8')))).join('\n');
for (const file of required) {
  const bytes = await readFile(join('dist', file));
  assert.ok(bytes.equals(await readFile(join('public', file))), `${file} differs from approved copy`);
  if (file.startsWith('projection/')) {
    assert.ok(bundle.includes(createHash('sha256').update(bytes).digest('hex').slice(0, 16)), `${file} lacks a content version`);
  }
}
assert.doesNotMatch(bundle, /\b(?:bunker-baked\.glb|CAM_focus_laptop|night-stream\.json|__projectionRoom)\b/);
console.log(`Production allowlist, ${required.length} public assets, content versions, and absent legacy/diagnostics passed.`);
