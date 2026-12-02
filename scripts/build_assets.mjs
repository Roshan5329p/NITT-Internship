#!/usr/bin/env node
/**
 * Builds minified browser CSS and JS bundles from src/styles and src/lib/*.ts via esbuild.
 * Zero external CDNs; preserves UMD/ESM compatibility for Vitest and browser <script defer>.
 */
import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const ROOT = process.cwd();

export async function buildAssets({ outCssPath = null } = {}) {
  const cssEntry = path.join(ROOT, 'src', 'styles', 'dashboard.css');
  if (!fs.existsSync(cssEntry)) {
    throw new Error(`Missing CSS source: ${cssEntry}`);
  }

  const tasks = [];

  if (outCssPath) {
    fs.mkdirSync(path.dirname(outCssPath), { recursive: true });
    tasks.push(esbuild.build({
      entryPoints: [cssEntry],
      bundle: false,
      minify: true,
      outfile: outCssPath,
      logLevel: 'silent'
    }));
  }

  tasks.push(
    esbuild.build({
      entryPoints: [path.join(ROOT, 'src', 'lib', 'browser-solvers.ts')],
      bundle: true,
      treeShaking: true,
      minify: true,
      platform: 'browser',
      target: ['es2020'],
      format: 'iife',
      globalName: '__ti64SolversBundle',
      outfile: path.join(ROOT, 'js', 'ti64-solvers.js'),
      footer: {
        js: 'if(typeof module==="object"&&module.exports){module.exports=__ti64SolversBundle;}if(typeof window!=="undefined"){window.Ti64Solvers=__ti64SolversBundle;}'
      },
      logLevel: 'silent'
    }),
    esbuild.build({
      entryPoints: [path.join(ROOT, 'src', 'browser', 'pinn-cad-showcase.ts')],
      bundle: true,
      treeShaking: true,
      minify: true,
      platform: 'browser',
      target: ['es2020'],
      format: 'iife',
      globalName: '__pinnShowcaseBundle',
      outfile: path.join(ROOT, 'js', 'pinn-cad-showcase.js'),
      footer: {
        js: 'if(typeof module==="object"&&module.exports){module.exports=__pinnShowcaseBundle.default||__pinnShowcaseBundle;}if(typeof window!=="undefined"){window.PinnCadShowcase=__pinnShowcaseBundle.default||__pinnShowcaseBundle;}'
      },
      logLevel: 'silent'
    }),
    esbuild.build({
      entryPoints: [path.join(ROOT, 'src', 'browser', 'active-learning-ui.ts')],
      bundle: true,
      treeShaking: true,
      minify: true,
      platform: 'browser',
      target: ['es2020'],
      format: 'iife',
      globalName: '__activeLearningBundle',
      outfile: path.join(ROOT, 'js', 'active-learning-ui.js'),
      footer: {
        js: 'if(typeof module==="object"&&module.exports){module.exports=__activeLearningBundle;}if(typeof window!=="undefined"){window.ActiveLearningUi=__activeLearningBundle.default||__activeLearningBundle;}'
      },
      logLevel: 'silent'
    })
  );

  await Promise.all(tasks);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await buildAssets();
  console.log('Built minified browser bundles via esbuild (js/ti64-solvers.js, js/pinn-cad-showcase.js, js/active-learning-ui.js).');
}
