import { defineConfig } from 'vite';

/**
 * GitHub Pages note:
 *   Project pages live at /<repo>/ — build with VITE_BASE=/<repo>/ npm run build
 *   User/organisation pages live at / — the default works unchanged.
 *   public/404.html is a tiny redirect back to the app root for unknown paths.
 */
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1400,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          vendor: ['gsap'],
        },
      },
    },
  },
  server: { host: true },
});
