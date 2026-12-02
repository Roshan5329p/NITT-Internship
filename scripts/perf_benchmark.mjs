#!/usr/bin/env node
/**
 * Full-Stack Performance & Rendering Benchmark (Phase 1 Before / Phase 7 After).
 * Measures asset footprint (raw & gzip), Desktop & Mobile 4x CPU load/FCP/LCP/DOM nodes,
 * 50 rapid slider drags (avg & p95 frame time), 3-second idle RAF count, tab switch latency,
 * JS & Java solver throughput (1,000 iterations), and build+stage wall-clock duration.
 */
import { execSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import zlib from 'node:zlib';
import { chromium } from 'playwright';
import meltpoolHandler from '../api/meltpool.js';
import bonthaHandler from '../api/bontha.js';
import evaluateHandler from '../api/evaluate.js';

const ROOT = process.cwd();
const PUBLIC_DIR = path.join(ROOT, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm'
};

function parseArgs() {
  const idx = process.argv.indexOf('--out');
  const out = idx !== -1 && process.argv[idx + 1]
    ? process.argv[idx + 1]
    : 'reports/perf_baseline.json';
  return { outPath: path.resolve(ROOT, out) };
}

function measureFileSizes(filePath) {
  const buf = fs.readFileSync(filePath);
  const gz = zlib.gzipSync(buf, { level: 9 });
  return { rawBytes: buf.length, gzipBytes: gz.length };
}

function collectAssetsFootprint() {
  const dashHtmlPath = path.join(PUBLIC_DIR, 'process_windows_dashboard.html');
  const methHtmlPath = path.join(PUBLIC_DIR, 'methodology.html');
  const assetsDir = path.join(PUBLIC_DIR, 'assets');
  const assets = {};
  let assetsRawTotal = 0;
  let assetsGzipTotal = 0;

  if (fs.existsSync(assetsDir)) {
    for (const file of fs.readdirSync(assetsDir).sort()) {
      const fp = path.join(assetsDir, file);
      if (!fs.statSync(fp).isFile()) continue;
      const sz = measureFileSizes(fp);
      assets[file] = sz;
      assetsRawTotal += sz.rawBytes;
      assetsGzipTotal += sz.gzipBytes;
    }
  }

  // Determine critical initial CSS+JS referenced directly (non-lazy) by process_windows_dashboard.html
  const htmlContent = fs.readFileSync(dashHtmlPath, 'utf8');
  let criticalRaw = 0;
  let criticalGzip = 0;
  const criticalFiles = [];
  for (const [name, sz] of Object.entries(assets)) {
    // All assets/ entries except lazy bundles (pinn-cad-showcase, active-learning-ui)
    const isLazy = name.startsWith('pinn-cad-showcase') || name.startsWith('active-learning-ui');
    if (!isLazy && htmlContent.includes(`assets/${name}`)) {
      criticalFiles.push(name);
      criticalRaw += sz.rawBytes;
      criticalGzip += sz.gzipBytes;
    }
  }

  return {
    dashboardHtml: measureFileSizes(dashHtmlPath),
    methodologyHtml: fs.existsSync(methHtmlPath) ? measureFileSizes(methHtmlPath) : null,
    assets,
    assetsRawTotal,
    assetsGzipTotal,
    criticalInitialAssets: {
      files: criticalFiles,
      rawBytes: criticalRaw,
      gzipBytes: criticalGzip
    }
  };
}

function startStaticServer() {
  const vercelCfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const cspHeader = (vercelCfg.headers || [])
    .flatMap((r) => r.headers || [])
    .find((h) => String(h.key || '').toLowerCase() === 'content-security-policy')?.value || '';

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const pathname = (req.url || '/').split('?')[0];
      if (pathname === '/api/papers') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ papers: [] }));
        return;
      }
      const rel = pathname === '/' ? 'process_windows_dashboard.html' : pathname;
      const resolved = path.resolve(PUBLIC_DIR, rel.replace(/^\/+/, ''));
      if (resolved !== PUBLIC_DIR && !resolved.startsWith(PUBLIC_DIR + path.sep)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(resolved).toLowerCase();
      const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
      if (ext === '.html' && cspHeader) {
        headers['Content-Security-Policy'] = cspHeader;
      }
      res.writeHead(200, headers);
      fs.createReadStream(resolved).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function measureLoadProfile(browser, baseUrl, opts) {
  const context = await browser.newContext({
    viewport: opts.viewport,
    deviceScaleFactor: opts.dpr || 1,
    colorScheme: 'dark'
  });
  const page = await context.newPage();

  if (opts.cpuThrottleRate && opts.cpuThrottleRate > 1) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: opts.cpuThrottleRate });
  }

  let initialReqCount = 0;
  let initialTransferBytes = 0;
  let loadedFlag = false;
  page.on('request', () => {
    if (!loadedFlag) initialReqCount++;
  });
  page.on('response', async (resp) => {
    if (!loadedFlag) {
      try {
        const lenHdr = resp.headers()['content-length'];
        if (lenHdr) initialTransferBytes += parseInt(lenHdr, 10) || 0;
      } catch {}
    }
  });

  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.addInitScript(() => {
    window.__perfLcp = 0;
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push(`${e.violatedDirective}:${e.blockedURI}`);
    });
    try {
      const po = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        if (entries.length > 0) {
          window.__perfLcp = entries[entries.length - 1].startTime;
        }
      });
      po.observe({ type: 'largest-contentful-paint', buffered: true });
    } catch {}
  });

  const navStart = performance.now();
  await page.goto(baseUrl + '/', { waitUntil: 'load' });
  await page.waitForSelector('#kpi_hv');
  await page.waitForTimeout(200);
  loadedFlag = true;
  const wallLoadMs = Number((performance.now() - navStart).toFixed(2));

  const metrics = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0];
    const fcpEntry = performance.getEntriesByName('first-contentful-paint')[0];
    return {
      domContentLoadedMs: nav ? Number(nav.domContentLoadedEventEnd.toFixed(2)) : null,
      loadEventMs: nav ? Number(nav.loadEventEnd.toFixed(2)) : null,
      fcpMs: fcpEntry ? Number(fcpEntry.startTime.toFixed(2)) : null,
      lcpMs: window.__perfLcp ? Number(window.__perfLcp.toFixed(2)) : null,
      domNodeCount: document.querySelectorAll('*').length,
      titleCount: document.querySelectorAll('title').length,
      cspViolations: window.__cspViolations || []
    };
  });

  await context.close();
  return {
    ...metrics,
    wallLoadMs,
    initialRequests: initialReqCount,
    initialTransferBytes,
    consoleErrors,
    pageErrors
  };
}

function callApi(handler, query) {
  let code = 200;
  let body = null;
  const req = { method: 'GET', query, headers: {} };
  const res = {
    setHeader() {},
    status(c) { code = c; return this; },
    json(b) { body = b; return this; },
    end() { return this; }
  };
  handler(req, res);
  if (code !== 200 || !body || body.status !== 'success') {
    throw new Error(`API failed ${code}: ${JSON.stringify(body)}`);
  }
  return body;
}

function benchmarkJsSolvers() {
  const iterations = 1000;
  const powers = [160, 170, 180, 195, 210, 230, 250, 280, 310, 350];

  // Warmup
  for (let i = 0; i < 50; i++) {
    const p = String(powers[i % powers.length]);
    callApi(meltpoolHandler, { model: 'coen', process: 'lpbf', power: p, speed: '1000', spot: '100', layer: '40', hatch: '105', preheat: '80' });
    callApi(bonthaHandler, { dim: '3d-bulky', process: 'lpbf', power: p, speed: '1000', preheat: '80' });
    callApi(evaluateHandler, { process: 'lpbf', power: p, speed: '1000', hatch: '105', layer: '40', spot: '100', preheat: '80', post: 'as-built', alloy: 'ti64_gr5' });
  }

  const bench = (name, fn) => {
    const t0 = performance.now();
    for (let i = 0; i < iterations; i++) {
      fn(String(powers[i % powers.length]));
    }
    const ms = performance.now() - t0;
    return {
      iterations,
      totalMs: Number(ms.toFixed(2)),
      opsPerSec: Math.round((iterations / Math.max(0.001, ms)) * 1000)
    };
  };

  return {
    meltpool: bench('meltpool', (p) => callApi(meltpoolHandler, { model: 'coen', process: 'lpbf', power: p, speed: '1000', spot: '100', layer: '40', hatch: '105', preheat: '80' })),
    bontha: bench('bontha', (p) => callApi(bonthaHandler, { dim: '3d-bulky', process: 'lpbf', power: p, speed: '1000', preheat: '80' })),
    evaluate: bench('evaluate', (p) => callApi(evaluateHandler, { process: 'lpbf', power: p, speed: '1000', hatch: '105', layer: '40', spot: '100', preheat: '80', post: 'as-built', alloy: 'ti64_gr5' }))
  };
}

function benchmarkJavaSolvers() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ti64-java-bench-'));
  const classesDir = path.join(tmpDir, 'classes');
  fs.mkdirSync(classesDir, { recursive: true });

  const benchSrc = path.join(tmpDir, 'JavaPerfRunner.java');
  fs.writeFileSync(benchSrc, `
import com.nit.am.physics.ThermalPhysicsEngine;
import com.nit.am.physics.MeltPoolPhysicsEngine;
import com.nit.am.physics.BonthaSolidificationModel;
import com.nit.am.prediction.PropertyPredictor;

public class JavaPerfRunner {
    public static void main(String[] args) {
        double[] powers = {160, 170, 180, 195, 210, 230, 250, 280, 310, 350};
        double sink = 0.0;
        for (int i = 0; i < 200; i++) {
            double p = powers[i % powers.length];
            sink += ThermalPhysicsEngine.evaluateForProcess("lpbf", p, 1000.0, 40.0, 105.0, 100.0, 80.0, 0.42).normalizedEnthalpy;
            sink += MeltPoolPhysicsEngine.calculate("coen", p, 1000.0, 100.0, 40.0, 105.0, "lpbf").widthUm;
            sink += BonthaSolidificationModel.evaluate("3d-bulky", "rosenthal", "laser", p, 1000.0).surfaceCoolingRateKs;
            sink += PropertyPredictor.predictForProcess("lpbf", 0.45, "As-Built", 20.0).vickersHardnessHv;
        }
        int N = 1000;
        long t0 = System.nanoTime();
        for (int i = 0; i < N; i++) {
            sink += ThermalPhysicsEngine.evaluateForProcess("lpbf", powers[i % powers.length], 1000.0, 40.0, 105.0, 100.0, 80.0, 0.42).normalizedEnthalpy;
        }
        long tThermal = System.nanoTime() - t0;

        long t1 = System.nanoTime();
        for (int i = 0; i < N; i++) {
            sink += MeltPoolPhysicsEngine.calculate("coen", powers[i % powers.length], 1000.0, 100.0, 40.0, 105.0, "lpbf").widthUm;
        }
        long tMelt = System.nanoTime() - t1;

        long t2 = System.nanoTime();
        for (int i = 0; i < N; i++) {
            sink += BonthaSolidificationModel.evaluate("3d-bulky", "rosenthal", "laser", powers[i % powers.length], 1000.0).surfaceCoolingRateKs;
        }
        long tBontha = System.nanoTime() - t2;

        long t3 = System.nanoTime();
        for (int i = 0; i < N; i++) {
            sink += PropertyPredictor.predictForProcess("lpbf", 0.45, "As-Built", 20.0).vickersHardnessHv;
        }
        long tPred = System.nanoTime() - t3;

        System.out.printf("{\\"thermalMs\\":%.3f,\\"meltpoolMs\\":%.3f,\\"bonthaMs\\":%.3f,\\"predictorMs\\":%.3f,\\"sink\\":%.3f}%n",
            tThermal / 1e6, tMelt / 1e6, tBontha / 1e6, tPred / 1e6, sink);
    }
}
`, 'utf8');

  try {
    const javaFiles = [];
    const walk = (d) => {
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, ent.name);
        if (ent.isDirectory()) walk(p);
        else if (ent.name.endsWith('.java')) javaFiles.push(p);
      }
    };
    walk(path.join(ROOT, 'src', 'com'));
    javaFiles.push(benchSrc);

    const comp = spawnSync('javac', ['--release', '21', '-encoding', 'UTF-8', '-d', classesDir, ...javaFiles], {
      cwd: ROOT,
      encoding: 'utf8'
    });
    if (comp.status !== 0) {
      throw new Error(`Java compile failed: ${comp.stderr || comp.stdout}`);
    }
    const run = spawnSync('java', ['-cp', classesDir, 'JavaPerfRunner'], {
      cwd: ROOT,
      encoding: 'utf8'
    });
    if (run.status !== 0) {
      throw new Error(`JavaPerfRunner failed: ${run.stderr || run.stdout}`);
    }
    const parsed = JSON.parse(run.stdout.trim());
    const toStat = (ms) => ({
      iterations: 1000,
      totalMs: Number(ms.toFixed(2)),
      opsPerSec: Math.round((1000 / Math.max(0.001, ms)) * 1000)
    });
    return {
      thermalPhysics: toStat(parsed.thermalMs),
      meltPoolPhysics: toStat(parsed.meltpoolMs),
      bonthaSolidification: toStat(parsed.bonthaMs),
      propertyPredictor: toStat(parsed.predictorMs)
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function measureBuildPipeline() {
  const t0 = performance.now();
  execSync('npm.cmd run build && node scripts/stage_vercel_public.mjs', { cwd: ROOT, stdio: 'pipe' });
  return { totalMs: Math.round(performance.now() - t0) };
}

async function main() {
  const { outPath } = parseArgs();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const buildTiming = measureBuildPipeline();
  const footprint = collectAssetsFootprint();
  const { server, baseUrl } = await startStaticServer();
  const browser = await chromium.launch({ headless: true });

  try {
    const desktopLoad = await measureLoadProfile(browser, baseUrl, {
      viewport: { width: 1280, height: 800 },
      dpr: 1
    });
    const mobile4xLoad = await measureLoadProfile(browser, baseUrl, {
      viewport: { width: 375, height: 812 },
      dpr: 2,
      cpuThrottleRate: 4
    });

    // Interactive Desktop benchmarks: 50 rapid slider drags + 3s idle RAF check + tab-switch latency
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.__appRafCount = 0;
      const origRaf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) => {
        if (!cb || cb.name !== '__benchIdleProbe') {
          window.__appRafCount++;
        }
        return origRaf(cb);
      };
    });
    await page.goto(baseUrl + '/', { waitUntil: 'load' });
    await page.waitForSelector('#sl_p');
    await page.waitForTimeout(300);

    // 50 rapid slider drags: 25 steps on #sl_p (160 -> 380) + 25 steps on #sl_v (800 -> 1600)
    const sliderTimings = await page.evaluate(async () => {
      const slP = document.getElementById('sl_p');
      const slV = document.getElementById('sl_v');
      const frameTimes = [];
      const nextFrame = () => new Promise((r) => requestAnimationFrame(r));

      for (let i = 0; i < 25; i++) {
        const t0 = performance.now();
        slP.value = String(Math.round(160 + (220 * i) / 24));
        slP.dispatchEvent(new Event('input', { bubbles: true }));
        await nextFrame();
        frameTimes.push(performance.now() - t0);
      }
      for (let i = 0; i < 25; i++) {
        const t0 = performance.now();
        slV.value = String(Math.round(800 + (800 * i) / 24));
        slV.dispatchEvent(new Event('input', { bubbles: true }));
        await nextFrame();
        frameTimes.push(performance.now() - t0);
      }
      const sorted = [...frameTimes].sort((a, b) => a - b);
      const avg = frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length;
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(0.95 * sorted.length))];
      return {
        steps: frameTimes.length,
        avgMs: Number(avg.toFixed(2)),
        p95Ms: Number(p95.toFixed(2)),
        maxMs: Number(sorted[sorted.length - 1].toFixed(2))
      };
    });

    // Tab switch latencies (also make sure animation is paused before idle probe on default or current state)
    const tabSelectors = [
      { id: 'melt-pool', sel: '#navBtnMeltPool' },
      { id: 'digital-twin', sel: '#navBtnDigitalTwin' },
      { id: 'cad-analyzer', sel: '#navBtnCadAnalyzer' },
      { id: 'active-learning', sel: '#navBtnActiveLearning' },
      { id: 'literature', sel: '#navBtnLit' }
    ];
    const tabSwitchMs = {};
    for (const t of tabSelectors) {
      const t0 = performance.now();
      await page.locator(t.sel).click();
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.waitForTimeout(80);
      tabSwitchMs[t.id] = Number((performance.now() - t0).toFixed(2));
    }

    // Switch back to Predictions and check 3-second idle RAF count
    await page.locator('#navBtnPredictions').click();
    await page.waitForTimeout(600);
    const rafBefore = await page.evaluate(() => window.__appRafCount || 0);
    await page.waitForTimeout(3000);
    const rafAfter = await page.evaluate(() => window.__appRafCount || 0);
    const idleRafCallbacks3s = rafAfter - rafBefore;

    await context.close();

    const jsSolvers = benchmarkJsSolvers();
    const javaSolvers = benchmarkJavaSolvers();

    const report = {
      timestamp: new Date().toISOString(),
      buildAndStage: buildTiming,
      footprint,
      desktopLoad,
      mobile4xLoad,
      sliderDrag50: sliderTimings,
      tabSwitchMs,
      idleRafCallbacks3s,
      jsSolvers,
      javaSolvers
    };

    fs.writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
