import { describe, expect, it } from 'vitest';
// @ts-expect-error Untyped ESM Node script imported for unit testing
import * as ThermalSync from '../scripts/sync_thermal_meltpool_papers.mjs';

const { THERMAL_MELTPOOL_SPECS, THERMAL_TOPIC_LABEL } = ThermalSync;

declare const require: (id: string) => any;
declare const process: { cwd: () => string };
const fs = require('fs');
const path = require('path');
const vm = require('vm');

describe('Thermal & Melt Pool Scopus Literature Corpus', () => {
  it('stores all 30 Scopus-verified papers in data/thermal_meltpool_references.json with strict https URLs', () => {
    const refPath = path.resolve(process.cwd(), 'data', 'thermal_meltpool_references.json');
    expect(fs.existsSync(refPath)).toBe(true);

    const json = JSON.parse(fs.readFileSync(refPath, 'utf8'));
    expect(json.topic).toBe(THERMAL_TOPIC_LABEL);
    expect(json.totalCount).toBe(30);
    expect(json.byTheme).toEqual({
      thermal_gradients_cfd: 10,
      thermal_cycles_cct: 5,
      insitu_thermography: 7,
      cross_process_review: 8
    });
    expect(Array.isArray(json.references)).toBe(true);
    expect(json.references).toHaveLength(30);

    for (const ref of json.references) {
      expect(typeof ref.doi).toBe('string');
      expect(ref.doi.length).toBeGreaterThan(3);
      expect(ref.doiUrl).toMatch(/^https:\/\//);
      expect(ref.scopusUrl).toMatch(/^https:\/\//);
      if (ref.oaUrl !== null && ref.oaUrl !== undefined) {
        expect(ref.oaUrl).toMatch(/^https:\/\//);
      }
    }

    const savedManifestDois = new Set(json.references.map((r: any) => String(r.manifestDoi || r.doi).toLowerCase()));
    for (const spec of THERMAL_MELTPOOL_SPECS) {
      expect(savedManifestDois.has(spec.doi.toLowerCase())).toBe(true);
    }
  });

  it('keeps all 30 thermal papers excluded from LOPO-CV training and preserves P-08 Halder benchmark in js/dashboard-data.js', () => {
    const dbPath = path.resolve(process.cwd(), 'js', 'dashboard-data.js');
    const ctx: { window: Record<string, any> } = { window: {} };
    vm.runInNewContext(fs.readFileSync(dbPath, 'utf8'), ctx);

    const papersDb = ctx.window.PAPERS_DATABASE as any[];
    expect(Array.isArray(papersDb)).toBe(true);

    const thermalEntries = papersDb.filter((p) => p && p.thermal_meltpool_proof === true);
    expect(thermalEntries).toHaveLength(30);

    for (const entry of thermalEntries) {
      expect(entry.topic).toBe(THERMAL_TOPIC_LABEL);
      expect(entry.benchmark_eligible).toBe(false);
      expect(entry.params_extracted).toBe(false);
      expect(entry.specimen_type).toBe('thermal_meltpool_proof');
    }

    const p08 = papersDb.find((p) => p && p.id === 'P-08');
    expect(p08).toBeDefined();
    expect(p08.author).toContain('Halder');
    expect(p08.benchmark_eligible).toBe(true);

    const p19 = papersDb.find((p) => p && p.id === 'P-19');
    expect(p19).toBeDefined();
    expect(p19.author).toContain('Fereiduni');
  });

  it('appends rows 219..248 cleanly into data/ti64_papers.csv without duplicate paper numbers', () => {
    const csvPath = path.resolve(process.cwd(), 'data', 'ti64_papers.csv');
    const lines = fs.readFileSync(csvPath, 'utf8').trim().split(/\r?\n/);
    expect(lines.length).toBeGreaterThanOrEqual(234);

    const paperNums = lines.slice(1).map((line: string) => line.split(',')[0]);
    const uniqueNums = new Set(paperNums);
    expect(uniqueNums.size).toBe(paperNums.length);

    for (let n = 219; n <= 248; n++) {
      expect(uniqueNums.has(String(n))).toBe(true);
    }
  });
});
