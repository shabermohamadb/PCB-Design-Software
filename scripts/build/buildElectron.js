import esbuild from 'esbuild';
import fs from 'fs/promises';
import path from 'path';

/** Another folder can be named, which the tests do */
const output = path.resolve(process.argv[2] ?? 'dist-electron');

async function buildElectron() {
  // 1. Build Main Process
  await esbuild.build({
    entryPoints: [path.resolve('electron/main/index.ts')],
    outfile: path.join(output, 'main.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    sourcemap: false,
    minify: false,
  });

  // 2. Build Preload Script
  await esbuild.build({
    entryPoints: [path.resolve('electron/preload/index.ts')],
    outfile: path.join(output, 'preload.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    sourcemap: false,
    minify: false,
  });

  // 3. Window icon
  await fs.copyFile(path.resolve('assets/icon.png'), path.join(output, 'icon.png'));

  console.log(`✓ Electron main and preload bundled into ${output}`);
}

buildElectron().catch((err) => {
  console.error('Electron build failed:', err);
  process.exit(1);
});
