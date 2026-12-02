#!/usr/bin/env node
/**
 * Stages only browser-required public web assets into ./public for Vercel static CDN serving.
 * Runs concurrent esbuild bundling/minification, incrementally copies unchanged static assets,
 * emits content-hashed immutable bundles into public/assets/ while pruning stale hashes,
 * and rewrites HTML <link>/<script> + lazy bundle manifest references automatically.
 */
import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { buildAssets } from './build_assets.mjs';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public');
const ASSETS_DIR = path.join(OUT_DIR, 'assets');

async function copyFileIfChanged(src, dst) {
  const [srcBuf, srcStat] = await Promise.all([fsp.readFile(src), fsp.stat(src)]);
  try {
    const dstStat = await fsp.stat(dst);
    if (dstStat.size === srcStat.size) {
      const dstBuf = await fsp.readFile(dst);
      if (Buffer.compare(srcBuf, dstBuf) === 0) return;
    }
  } catch {
    // Destination missing; proceed to write
  }
  await fsp.mkdir(path.dirname(dst), { recursive: true });
  await fsp.writeFile(dst, srcBuf);
}

async function syncDirIncremental(srcDir, dstDir) {
  if (!fs.existsSync(srcDir)) return;
  await fsp.mkdir(dstDir, { recursive: true });
  const srcEntries = await fsp.readdir(srcDir, { withFileTypes: true });
  const srcNames = new Set(srcEntries.map((e) => e.name));

  // Remove stale entries no longer present in source
  const dstEntries = await fsp.readdir(dstDir, { withFileTypes: true }).catch(() => []);
  await Promise.all(
    dstEntries
      .filter((e) => !srcNames.has(e.name))
      .map((e) => fsp.rm(path.join(dstDir, e.name), { recursive: true, force: true }))
  );

  await Promise.all(
    srcEntries.map((entry) => {
      const s = path.join(srcDir, entry.name);
      const d = path.join(dstDir, entry.name);
      return entry.isDirectory() ? syncDirIncremental(s, d) : copyFileIfChanged(s, d);
    })
  );
}

async function writeTextIfChanged(dst, text) {
  try {
    const prev = await fsp.readFile(dst, 'utf8');
    if (prev === text) return;
  } catch {}
  await fsp.mkdir(path.dirname(dst), { recursive: true });
  await fsp.writeFile(dst, text, 'utf8');
}

await Promise.all([
  fsp.mkdir(OUT_DIR, { recursive: true }),
  fsp.mkdir(ASSETS_DIR, { recursive: true })
]);

const stagedCssRaw = path.join(OUT_DIR, 'src', 'styles', 'dashboard.css');
await buildAssets({ outCssPath: stagedCssRaw });

await Promise.all(
  ['plots', 'vendor', 'js'].map((dir) => syncDirIncremental(path.join(ROOT, dir), path.join(OUT_DIR, dir)))
);

const hashTargets = [
  { key: 'src/styles/dashboard.css', src: stagedCssRaw, base: 'dashboard', ext: '.css' },
  { key: 'js/dashboard-data.js?v=20261129a', src: path.join(OUT_DIR, 'js', 'dashboard-data.js'), base: 'dashboard-data', ext: '.js' },
  { key: 'js/ti64-solvers.js', src: path.join(OUT_DIR, 'js', 'ti64-solvers.js'), base: 'ti64-solvers', ext: '.js' },
  { key: 'js/pinn-cad-showcase.js', src: path.join(OUT_DIR, 'js', 'pinn-cad-showcase.js'), base: 'pinn-cad-showcase', ext: '.js' },
  { key: 'js/active-learning-ui.js', src: path.join(OUT_DIR, 'js', 'active-learning-ui.js'), base: 'active-learning-ui', ext: '.js' },
  { key: 'js/chart-export.js', src: path.join(OUT_DIR, 'js', 'chart-export.js'), base: 'chart-export', ext: '.js' },
  { key: 'js/ui-motion.js', src: path.join(OUT_DIR, 'js', 'ui-motion.js'), base: 'ui-motion', ext: '.js' }
];

const hashedMap = {};
const activeHashedNames = new Set();

await Promise.all(
  hashTargets.map(async (item) => {
    if (!fs.existsSync(item.src)) {
      throw new Error(`Expected asset missing before hashing: ${item.src}`);
    }
    const buf = await fsp.readFile(item.src);
    const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);
    const hashedName = `${item.base}.${hash}${item.ext}`;
    const dst = path.join(ASSETS_DIR, hashedName);
    activeHashedNames.add(hashedName);
    if (!fs.existsSync(dst)) {
      await fsp.writeFile(dst, buf);
    }
    hashedMap[item.key] = `assets/${hashedName}`;
  })
);

// Prune stale content-hashed bundles from public/assets/
const existingAssets = await fsp.readdir(ASSETS_DIR);
await Promise.all(
  existingAssets
    .filter((name) => !activeHashedNames.has(name))
    .map((name) => fsp.rm(path.join(ASSETS_DIR, name), { force: true }))
);

let dashHtml = await fsp.readFile(path.join(ROOT, 'process_windows_dashboard.html'), 'utf8');
for (const [orig, hashed] of Object.entries(hashedMap)) {
  dashHtml = dashHtml.split(orig).join(hashed);
}
await writeTextIfChanged(path.join(OUT_DIR, 'process_windows_dashboard.html'), dashHtml);

await Promise.all(
  ['robots.txt', 'sitemap.xml', 'methodology.html'].map(async (rootFile) => {
    const srcFile = path.join(ROOT, rootFile);
    if (!fs.existsSync(srcFile)) return;
    let content = await fsp.readFile(srcFile, 'utf8');
    if (rootFile === 'methodology.html') {
      content = content.split('js/ui-motion.js').join(hashedMap['js/ui-motion.js']);
    }
    await writeTextIfChanged(path.join(OUT_DIR, rootFile), content);
  })
);

console.log(`Staged minimal public Vercel output directory with ${Object.keys(hashedMap).length} content-hashed immutable assets in public/assets/.`);
