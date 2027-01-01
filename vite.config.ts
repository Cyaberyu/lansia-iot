import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    host: true,
    watch: {
      ignored: ['**/FIRMWARE/**', '**/.pio/**', '**/MOBILE/**'],
    },
  },
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (!normalized.includes('/node_modules/')) {
            return undefined;
          }

          if (normalized.includes('/node_modules/three/')) {
            return 'three-core';
          }

          if (
            normalized.includes('/node_modules/@react-three/') ||
            normalized.includes('/node_modules/three-stdlib/') ||
            normalized.includes('/node_modules/troika-') ||
            normalized.includes('/node_modules/camera-controls/')
          ) {
            return 'r3f-drei';
          }

          if (
            normalized.includes('/node_modules/echarts/') ||
            normalized.includes('/node_modules/zrender/')
          ) {
            return 'echarts';
          }

          if (
            normalized.includes('/node_modules/firebase/') ||
            normalized.includes('/node_modules/@firebase/')
          ) {
            return 'firebase';
          }

          return undefined;
        },
      },
    },
  },
});
