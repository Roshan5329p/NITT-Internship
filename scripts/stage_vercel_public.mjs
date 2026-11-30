#!/usr/bin/env node
/**
 * Stages only browser-required public web assets into ./public for Vercel static CDN serving.
 * Runs esbuild asset bundling/minification and keeps private/internal files out of static CDN output.
 */
import fs from 'fs';
import path from 'path';
import { buildAssets } from './build_assets.mjs';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public');

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

await buildAssets({
  outCssPath: path.join(OUT_DIR, 'src', 'styles', 'dashboard.css')
});

fs.copyFileSync(
  path.join(ROOT, 'process_windows_dashboard.html'),
  path.join(OUT_DIR, 'process_windows_dashboard.html')
);

for (const rootFile of ['robots.txt', 'sitemap.xml', 'methodology.html']) {
  const srcFile = path.join(ROOT, rootFile);
  if (fs.existsSync(srcFile)) {
    fs.copyFileSync(srcFile, path.join(OUT_DIR, rootFile));
  }
}

for (const dir of ['plots', 'vendor', 'js']) {
  const src = path.join(ROOT, dir);
  if (fs.existsSync(src)) {
    fs.cpSync(src, path.join(OUT_DIR, dir), { recursive: true });
  }
}

const requiredStagedAssets = [
  path.join(OUT_DIR, 'src', 'styles', 'dashboard.css'),
  path.join(OUT_DIR, 'js', 'ti64-solvers.js'),
  path.join(OUT_DIR, 'js', 'pinn-cad-showcase.js'),
  path.join(OUT_DIR, 'js', 'active-learning-ui.js'),
  path.join(OUT_DIR, 'js', 'chart-export.js'),
  path.join(OUT_DIR, 'js', 'ui-motion.js'),
  path.join(OUT_DIR, 'js', 'dashboard-data.js')
];
for (const assetPath of requiredStagedAssets) {
  if (!fs.existsSync(assetPath)) {
    throw new Error(`Expected staged asset missing from public/: ${assetPath}`);
  }
}

console.log('Staged minimal public Vercel output directory cleanly (data/, docs/, report/ excluded from CDN).');
