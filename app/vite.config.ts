/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// Manifest and icons are filled in properly in deliverable 2.
export default defineConfig({
  base: './',
  plugins: [
    VitePWA({
      registerType: 'prompt',
      manifest: {
        name: 'myFonts',
        short_name: 'myFonts',
        display: 'standalone',
        background_color: '#000000',
        theme_color: '#000000',
        icons: [],
      },
    }),
  ],
  build: { outDir: 'dist', sourcemap: true },
  test: { environment: 'node' },
});
