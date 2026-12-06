import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Commonplace — second brain',
        short_name: 'Commonplace',
        description: 'Offline-first notes, databases and a thought graph.',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#f2f4f7',
        theme_color: '#2f5da8',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,wasm,woff2,svg,png}'],
        globIgnores: ['**/ort-*', '**/*.onnx'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: 'index.html',
        runtimeCaching: [
          {
            // Whisper runtime + model files: downloaded once on first voice use, then offline.
            urlPattern: ({ url }) =>
              url.hostname.endsWith('huggingface.co') ||
              url.hostname.endsWith('hf.co') ||
              url.hostname === 'cdn.jsdelivr.net' ||
              url.pathname.includes('/assets/ort-'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'voice-model',
              expiration: { maxEntries: 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  optimizeDeps: { exclude: ['@sqlite.org/sqlite-wasm', '@huggingface/transformers'] },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  server: { host: true },
});
