import { defineConfig } from 'vite';

export default defineConfig({
  base: './', // works from any sub-path (GitHub Pages, Cloudflare Pages, a NAS share…)
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  optimizeDeps: { exclude: ['@mediabunny/ac3', '@mediabunny/dts', '@mediabunny/truehd', '@mediabunny/aac-encoder'] },
});
