import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const esbuild = require('D:/ANTIGRAVITY/TUBES IOT/node_modules/esbuild');

const here = path.resolve('ref/three_builder');
const outHtmlPath = path.resolve('lansia_iot_app/assets/3d/digital_twin.html');
fs.mkdirSync(path.dirname(outHtmlPath), { recursive: true });

// Plugin untuk mengarahkan import relatif dari file Web 3D asli (`../../store/useTelemetryStore`,
// `../../types/telemetry`, `../../utils/math`) ke shim lokal di `ref/` tanpa mengedit 1 baris pun
// dari `ElderlyTorsoModel.tsx` dan `WearableUnitModel.tsx`!
const webAliasPlugin = {
  name: 'lansia-web-alias',
  setup(build) {
    build.onResolve({ filter: /useTelemetryStore$/ }, () => ({
      path: path.join(here, 'storeShim.ts'),
    }));
    build.onResolve({ filter: /types\/telemetry$/ }, () => ({
      path: path.resolve('ref/telemetry.ts'),
    }));
    build.onResolve({ filter: /utils\/math$/ }, () => ({
      path: path.resolve('ref/three/math.ts'),
    }));
    // Hindari bundel loader GLTF eksternal saat glbUrl tidak dipakai agar bundle lebih kecil & 100% offline.
    build.onResolve({ filter: /^\.\/ModelAssetSlot$/ }, () => ({
      path: path.join(here, 'slotShim.tsx'),
    }));
  },
};

// Buat shim ModelAssetSlot super ringan (render langsung procedural Three.js asli Web)
fs.writeFileSync(
  path.join(here, 'slotShim.tsx'),
  `import type { ReactNode } from 'react';
export function ModelAssetSlot({ children }: { glbUrl?: string | null; children: ReactNode }) {
  return <group>{children}</group>;
}
`,
  'utf8',
);

const result = await esbuild.build({
  entryPoints: [path.join(here, 'entry.tsx')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2020', 'chrome80'],
  jsx: 'automatic',
  write: false,
  nodePaths: ['D:/ANTIGRAVITY/TUBES IOT/node_modules'],
  define: {
    'process.env.NODE_ENV': '"production"',
  },
  plugins: [webAliasPlugin],
});

const jsBundle = result.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');

const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no" />
  <title>LanSia IoT 3D Digital Twin</title>
  <style>
    html, body, #root {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #F3EEE0;
      -webkit-user-select: none;
      user-select: none;
      touch-action: none;
    }
  </style>
</head>
<body>
  <div id="root"></div>
  <script>${jsBundle}</script>
</body>
</html>`;

fs.writeFileSync(outHtmlPath, html, 'utf8');
const kb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
console.log(`BUILT OFFLINE 3D TWIN: ${outHtmlPath} (${kb} KB)`);

const outBundleJs = path.resolve('ref/three_builder/digital_twin_bundle.js');
fs.writeFileSync(outBundleJs, result.outputFiles[0].text, 'utf8');
console.log(`BUILT JS BUNDLE: ${outBundleJs}`);
