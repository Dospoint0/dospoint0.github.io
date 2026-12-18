import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import site from './src/config/site.json';

function htmlCopy(section: string, key: string) {
  const group = site[section as keyof typeof site];
  const value = Object.getOwnPropertyDescriptor(group, key)?.value;
  if (typeof value !== 'string') throw new Error(`Missing site copy: ${section}.${key}`);
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

const projectionFiles = readdirSync(new URL('./public/projection/', import.meta.url))
  .filter((file) => /\.(webp|json|glb)$/.test(file));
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
  plugins: [{
    name: 'site-copy',
    transformIndexHtml(html) {
      return html.replace(/\{\{(\w+)\.(\w+)\}\}/g, (_, section, key) => htmlCopy(section, key));
    },
  }],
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
