import { describe, expect, it } from 'vitest';
import { classifyProcessRegime } from '../src/lib/regime-classifier';

declare const require: (id: string) => any;
declare const process: { cwd: () => string };
const fs = require('fs');
const path = require('path');
const vm = require('vm');
import {
  DEFECT_PROCESS_SPECS,
  normalizeDefectProcessKey,
  normalizeDefectRegimeForProcess,
  deriveBinderJettingSinterPoint,
  computeEdgeAwareCalloutBox,
  sanitizeDefectProofUrl,
  filterDefectProofPapers
} from '../src/lib/defect-window-defects';

describe('defect-window-defects module', () => {
  it('maps every defect zone across all 4 processes with non-empty porosity, cracks, surface, and HIP metadata', () => {
    const expectedProcs = ['lpbf', 'ded-laser', 'waam', 'binder-jetting'] as const;
    for (const proc of expectedProcs) {
      const spec = DEFECT_PROCESS_SPECS[proc];
      expect(spec).toBeDefined();
      expect(spec.zones.length).toBeGreaterThanOrEqual(3);
      for (const zone of spec.zones) {
        expect(zone.label.trim().length).toBeGreaterThan(0);
        expect(zone.porosity.trim().length).toBeGreaterThan(10);
        expect(zone.cracks.trim().length).toBeGreaterThan(10);
        expect(zone.surface.trim().length).toBeGreaterThan(10);
        expect(zone.hipStatus.trim().length).toBeGreaterThan(5);
        expect(zone.summaryPills.length).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('maintains strict parity with classifyProcessRegime across all 4 processes', () => {
    // LPBF: LoF, Conduction, Keyhole, Balling
    const lpbfLof = classifyProcessRegime('lpbf', { P: 110, v: 1800, h: 120, t: 60 }, { ved: 18, lofIndex: 1.8 });
    expect(normalizeDefectRegimeForProcess('lpbf', lpbfLof.code)).toBe('lof');

    const lpbfCond = classifyProcessRegime('lpbf', { P: 240, v: 1000, h: 105, t: 40 }, { ved: 57.1, lofIndex: 0.68, normalizedEnthalpy: 4.8, aspectRatio: 0.5 });
    expect(normalizeDefectRegimeForProcess('lpbf', lpbfCond.code, { v: 1000, lwRatio: 2.1 })).toBe('conduction');

    const lpbfTrans = classifyProcessRegime('lpbf', { P: 330, v: 900, h: 105, t: 40 }, { ved: 92, normalizedEnthalpy: 6.1, aspectRatio: 0.65 });
    expect(normalizeDefectRegimeForProcess('lpbf', lpbfTrans.code)).toBe('transition');

    const lpbfKh = classifyProcessRegime('lpbf', { P: 420, v: 450, h: 100, t: 40 }, { ved: 145, normalizedEnthalpy: 10.5, aspectRatio: 0.95 });
    expect(normalizeDefectRegimeForProcess('lpbf', lpbfKh.code)).toBe('keyhole');

    const lpbfBall = classifyProcessRegime('lpbf', { P: 280, v: 2000, h: 100, t: 30 }, { ved: 46.7, ballingRatio: 1.25 });
    expect(normalizeDefectRegimeForProcess('lpbf', lpbfBall.code, { v: 2000, lwRatio: 3.6 })).toBe('balling');

    // L-DED
    const ldedLof = classifyProcessRegime('lded', { P: 600, v: 25, h: 1200, t: 450 });
    expect(normalizeDefectRegimeForProcess('ded-laser', ldedLof.code)).toBe('lof');

    const ldedCond = classifyProcessRegime('lded', { P: 1600, v: 15, h: 1200, t: 450 });
    expect(normalizeDefectRegimeForProcess('ded-laser', ldedCond.code)).toBe('conduction');

    const ldedKh = classifyProcessRegime('lded', { P: 2800, v: 6, h: 1200, t: 450 });
    expect(normalizeDefectRegimeForProcess('ded-laser', ldedKh.code)).toBe('keyhole');

    // WAAM
    const waamLof = classifyProcessRegime('waam', { P: 1200, v: 16, h: 3500, t: 1500 });
    expect(normalizeDefectRegimeForProcess('waam', waamLof.code, { heatInputJmm: waamLof.heatInput })).toBe('lof');

    const waamCond = classifyProcessRegime('waam', { P: 2400, v: 8, h: 3500, t: 1500 });
    expect(normalizeDefectRegimeForProcess('waam', waamCond.code, { heatInputJmm: waamCond.heatInput })).toBe('conduction');

    const waamOh = classifyProcessRegime('waam', { P: 4200, v: 4, h: 3500, t: 1500 });
    expect(normalizeDefectRegimeForProcess('waam', waamOh.code, { heatInputJmm: waamOh.heatInput })).toBe('overheating');

    // Binder Jetting
    const bjUnder = classifyProcessRegime('binder_jetting', { P: 55, v: 400, h: 50, t: 50, T0: 60 });
    expect(normalizeDefectRegimeForProcess('binder-jetting', bjUnder.code)).toBe('under_sinter');
    const bjOpt = classifyProcessRegime('binder_jetting', { P: 120, v: 400, h: 50, t: 50, T0: 150 });
    expect(normalizeDefectRegimeForProcess('binder-jetting', bjOpt.code)).toBe('sintering');
    const bjOver = classifyProcessRegime('binder_jetting', { P: 230, v: 400, h: 50, t: 50, T0: 215 });
    expect(normalizeDefectRegimeForProcess('binder-jetting', bjOver.code)).toBe('over_sinter');

    const sinterUnderPt = deriveBinderJettingSinterPoint(55, 400, 60);
    expect(sinterUnderPt.sinterTempC).toBeLessThan(1180);
    const sinterOptPt = deriveBinderJettingSinterPoint(120, 400, 150);
    expect(sinterOptPt.sinterTempC).toBeGreaterThanOrEqual(1180);
    expect(sinterOptPt.sinterTempC).toBeLessThanOrEqual(1350);
    const sinterOverPt = deriveBinderJettingSinterPoint(230, 400, 215);
    expect(sinterOverPt.sinterTempC).toBeGreaterThan(1350);
  });

  it('keeps the edge-aware SVG crosshair callout strictly within viewBox bounds at all 4 corners', () => {
    const viewBoxW = 600;
    const viewBoxH = 360;
    const pad = 8;
    const corners = [
      { cx: 0, cy: 0 },
      { cx: 600, cy: 0 },
      { cx: 0, cy: 360 },
      { cx: 600, cy: 360 },
      { cx: 70, cy: 30 },
      { cx: 560, cy: 310 },
      { cx: 300, cy: 180 }
    ];

    for (const pt of corners) {
      const box = computeEdgeAwareCalloutBox({
        cx: pt.cx,
        cy: pt.cy,
        viewBoxW,
        viewBoxH,
        boxW: 224,
        boxH: 74,
        pad
      });
      expect(box.x).toBeGreaterThanOrEqual(pad);
      expect(box.y).toBeGreaterThanOrEqual(pad);
      expect(box.x + box.boxW).toBeLessThanOrEqual(viewBoxW - pad);
      expect(box.y + box.boxH).toBeLessThanOrEqual(viewBoxH - pad);
    }
  });

  it('filters proof papers by (process, regime, layer) and strips unsafe non-HTTPS URLs', () => {
    expect(sanitizeDefectProofUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeDefectProofUrl('http://doi.org/10.1016/j.addma.2014.08.002')).toBe(
      'https://doi.org/10.1016/j.addma.2014.08.002'
    );

    const mockPapers = [
      {
        id: 'P-250',
        author: 'Khairallah S.A. et al. (2016)',
        process: 'LPBF',
        defect_mechanism_proof: true,
        defectRegimes: ['keyhole'],
        defectTags: ['porosity', 'spatter', 'denudation'],
        doi: '10.1016/j.actamat.2016.02.014',
        doiUrl: 'https://doi.org/10.1016/j.actamat.2016.02.014',
        citedByCount: 2734
      },
      {
        id: 'P-252',
        author: 'Parry L. et al. (2016)',
        process: 'LPBF',
        defect_mechanism_proof: true,
        defectRegimes: ['keyhole'],
        defectTags: ['cracking', 'distortion'],
        doi: '10.1016/j.addma.2016.05.014',
        doiUrl: 'javascript:alert(1)',
        citedByCount: 824
      },
      {
        id: 'P-257',
        author: 'Tammas-Williams S. et al. (2016)',
        process: 'LPBF',
        defect_mechanism_proof: true,
        defectRegimes: ['hip_closure'],
        defectTags: ['porosity', 'open_pores'],
        doi: '10.1007/s11661-016-3429-3',
        doiUrl: 'https://doi.org/10.1007/s11661-016-3429-3',
        citedByCount: 267
      },
      {
        id: 'P-266',
        author: 'Martina F. et al. (2012)',
        process: 'WAAM',
        defect_mechanism_proof: true,
        defectRegimes: ['excessive_hi'],
        defectTags: ['slumping', 'porosity'],
        doi: '10.1016/j.jmatprotec.2012.02.002',
        doiUrl: 'https://doi.org/10.1016/j.jmatprotec.2012.02.002',
        citedByCount: 567
      }
    ];

    const lpbfCracks = filterDefectProofPapers(mockPapers, 'lpbf', 'keyhole', 'cracks');
    expect(lpbfCracks.map((p) => p.id)).toEqual(['P-252']);
    expect(lpbfCracks[0].safeDoiUrl).toBe('https://doi.org/10.1016/j.addma.2016.05.014');

    const unsafeNoDoi = filterDefectProofPapers(
      [
        {
          id: 'P-999',
          author: 'Unsafe Test (2025)',
          process: 'LPBF',
          defect_mechanism_proof: true,
          defectRegimes: ['keyhole'],
          defectTags: ['porosity'],
          doi: '',
          doiUrl: 'javascript:alert(1)',
          scopusUrl: 'data:text/html,<script>1</script>',
          oaUrl: 'http://example.org/oa',
          citedByCount: 5
        }
      ],
      'lpbf',
      'keyhole',
      'porosity'
    );
    expect(unsafeNoDoi).toHaveLength(1);
    expect(unsafeNoDoi[0].safeDoiUrl).toBeNull();
    expect(unsafeNoDoi[0].safeScopusUrl).toBeNull();
    expect(unsafeNoDoi[0].safeOaUrl).toBe('https://example.org/oa');

    const waamOverheat = filterDefectProofPapers(mockPapers, 'waam', 'overheating', 'surface');
    expect(waamOverheat.map((p) => p.id)).toEqual(['P-266']);
    expect(normalizeDefectProcessKey('L-DED')).toBe('ded-laser');
  });

  it('persists synced defect-mechanism proof corpus with >=10 papers per process and zero LOPO-CV leakage', () => {
    const refPath = path.resolve(process.cwd(), 'data', 'defect_mechanism_references.json');
    const refData = JSON.parse(fs.readFileSync(refPath, 'utf8'));
    expect(refData.totalCount).toBeGreaterThanOrEqual(40);
    expect(refData.byProcess.LPBF).toBeGreaterThanOrEqual(11);
    expect(refData.byProcess['L-DED']).toBeGreaterThanOrEqual(10);
    expect(refData.byProcess.WAAM).toBeGreaterThanOrEqual(10);
    expect(refData.byProcess['Binder Jetting']).toBeGreaterThanOrEqual(10);

    for (const ref of refData.references) {
      expect(ref.benchmark_eligible).toBe(false);
      expect(ref.params_extracted).toBe(false);
      if (ref.doiUrl) expect(String(ref.doiUrl).startsWith('https://')).toBe(true);
    }

    const ddPath = path.resolve(process.cwd(), 'js', 'dashboard-data.js');
    const ddTxt = fs.readFileSync(ddPath, 'utf8');
    const ctx: { window: Record<string, any>; PAPERS_DATABASE?: any[] } = { window: {} };
    vm.runInNewContext(`${ddTxt}; this.PAPERS_DATABASE = PAPERS_DATABASE;`, ctx);
    const papersDb = ctx.PAPERS_DATABASE || [];

    const pureDefectProofs = papersDb.filter((p) => p && p.specimen_type === 'defect_mechanism_proof');
    expect(pureDefectProofs.length).toBeGreaterThanOrEqual(25);
    for (const entry of pureDefectProofs) {
      expect(entry.benchmark_eligible).toBe(false);
      expect(entry.params_extracted).toBe(false);
    }

    const p08 = papersDb.find((p) => p && p.id === 'P-08');
    expect(p08).toBeDefined();
    expect(p08.benchmark_eligible).toBe(true);

    const p136 = papersDb.find((p) => p && p.id === 'P-136');
    expect(p136).toBeDefined();
    expect(p136.specimen_type).toBe('pending_extraction');
    expect(p136.defect_mechanism_proof).toBe(true);
  });
});
