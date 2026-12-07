import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const projectionFiles = [
  'camera.json', 'interactive.optimized.glb',
  ...['day', 'night'].flatMap((state) => ['2k', '4k', '6k'].map((tier) => `${state}_${tier}.webp`)),
];
const projectionVersions = Object.fromEntries(projectionFiles.map((file) => {
  const bytes = readFileSync(new URL(`./public/projection/${file}`, import.meta.url));
  return [file, createHash('sha256').update(bytes).digest('hex').slice(0, 16)];
}));

/**
 * GitHub Pages note:
 *   Project pages live at /<repo>/ — build with VITE_BASE=/<repo>/ npm run build
 *   User/organisation pages live at / — the default works unchanged.
 *   The Pages workflow reads the base path from GitHub; postbuild creates dist/404.html.
 */
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  define: { __PROJECTION_VERSIONS__: JSON.stringify(projectionVersions) },
  build: {
    copyPublicDir: false, // postbuild copies an explicit production allowlist; dev still serves all public assets.
    target: 'es2020',
    chunkSizeWarningLimit: 1400,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
        },
      },
    },
  },
  server: { host: true },
});
