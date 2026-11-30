#!/usr/bin/env node
/**
 * Stages only browser-required public web assets into ./public for Vercel static CDN serving.
 * Runs esbuild bundling/minification, emits content-hashed filenames into public/assets/,
 * and rewrites HTML <link>/<script> + lazy bundle manifest references automatically.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { buildAssets } from './build_assets.mjs';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public');
const ASSETS_DIR = path.join(OUT_DIR, 'assets');

function contentHash10(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').slice(0, 10);
}

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(ASSETS_DIR, { recursive: true });

const stagedCssRaw = path.join(OUT_DIR, 'src', 'styles', 'dashboard.css');
await buildAssets({ outCssPath: stagedCssRaw });

for (const dir of ['plots', 'vendor', 'js']) {
  const src = path.join(ROOT, dir);
  if (fs.existsSync(src)) {
    fs.cpSync(src, path.join(OUT_DIR, dir), { recursive: true });
  }
}

const hashedMap = {};
const hashTargets = [
  { key: 'src/styles/dashboard.css', src: stagedCssRaw, base: 'dashboard', ext: '.css' },
  { key: 'js/dashboard-data.js?v=20261129a', src: path.join(OUT_DIR, 'js', 'dashboard-data.js'), base: 'dashboard-data', ext: '.js' },
  { key: 'js/ti64-solvers.js', src: path.join(OUT_DIR, 'js', 'ti64-solvers.js'), base: 'ti64-solvers', ext: '.js' },
  { key: 'js/pinn-cad-showcase.js', src: path.join(OUT_DIR, 'js', 'pinn-cad-showcase.js'), base: 'pinn-cad-showcase', ext: '.js' },
  { key: 'js/active-learning-ui.js', src: path.join(OUT_DIR, 'js', 'active-learning-ui.js'), base: 'active-learning-ui', ext: '.js' },
  { key: 'js/chart-export.js', src: path.join(OUT_DIR, 'js', 'chart-export.js'), base: 'chart-export', ext: '.js' },
  { key: 'js/ui-motion.js', src: path.join(OUT_DIR, 'js', 'ui-motion.js'), base: 'ui-motion', ext: '.js' }
];

for (const item of hashTargets) {
  if (!fs.existsSync(item.src)) {
    throw new Error(`Expected asset missing before hashing: ${item.src}`);
  }
  const hash = contentHash10(item.src);
  const hashedName = `${item.base}.${hash}${item.ext}`;
  fs.copyFileSync(item.src, path.join(ASSETS_DIR, hashedName));
  hashedMap[item.key] = `assets/${hashedName}`;
}

let dashHtml = fs.readFileSync(path.join(ROOT, 'process_windows_dashboard.html'), 'utf8');
for (const [orig, hashed] of Object.entries(hashedMap)) {
  dashHtml = dashHtml.split(orig).join(hashed);
}
fs.writeFileSync(path.join(OUT_DIR, 'process_windows_dashboard.html'), dashHtml, 'utf8');

for (const rootFile of ['robots.txt', 'sitemap.xml', 'methodology.html']) {
  const srcFile = path.join(ROOT, rootFile);
  if (fs.existsSync(srcFile)) {
    let content = fs.readFileSync(srcFile, 'utf8');
    if (rootFile === 'methodology.html') {
      content = content.split('js/ui-motion.js').join(hashedMap['js/ui-motion.js']);
    }
    fs.writeFileSync(path.join(OUT_DIR, rootFile), content, 'utf8');
  }
}

console.log(`Staged minimal public Vercel output directory with ${Object.keys(hashedMap).length} content-hashed immutable assets in public/assets/.`);
