import { describe, expect, it } from 'vitest';
import {
  MAX_EXP_CSV_BYTES,
  MAX_EXP_CSV_ROWS,
  computeCurveResiduals,
  parseExperimentalCurveCsv,
  synthesizeMlMechanicalCurve
} from '../src/lib/mechanical-curve-model';

describe('Ti-6Al-4V Mechanical Curve Synthesizer, CSV Parser & Residual Telemetry', () => {
  it('synthesizes monotonic elastic-plastic True Stress-Strain and 95% PI across temperatures 25–600 °C', () => {
    const rt = synthesizeMlMechanicalCurve({
      hv: 382,
      ys: 1015,
      uts: 1125,
      elongationPct: 9.2,
      densityPct: 99.6,
      piHalfWidthHv: 16.5,
      condition: 'As-Built',
      testTempC: 25,
      topic: 'Stress-Strain'
    });

    expect(rt.supported).toBe(true);
    expect(rt.points.length).toBeGreaterThan(20);
    expect(rt.upperPi.length).toBe(rt.points.length);
    expect(rt.lowerPi.length).toBe(rt.points.length);
    expect(rt.anchors?.ysPoint).toBeDefined();
    expect(rt.anchors?.fracturePoint).toBeDefined();
    for (let i = 0; i < rt.points.length; i++) {
      expect(Number.isFinite(rt.points[i][0])).toBe(true);
      expect(Number.isFinite(rt.points[i][1])).toBe(true);
      expect(rt.upperPi[i][1]).toBeGreaterThanOrEqual(rt.points[i][1]);
      expect(rt.lowerPi[i][1]).toBeLessThanOrEqual(rt.points[i][1]);
    }

    const hot = synthesizeMlMechanicalCurve({
      hv: 382,
      ys: 1015,
      uts: 1125,
      elongationPct: 9.2,
      densityPct: 99.6,
      piHalfWidthHv: 16.5,
      condition: 'As-Built',
      testTempC: 600,
      topic: 'Stress-Strain'
    });
    expect(hot.supported).toBe(true);
    expect(hot.summary.ysMpa).toBeLessThan(rt.summary.ysMpa);
    expect(hot.summary.elongationPct).toBeGreaterThan(rt.summary.elongationPct);
  });

  it('synthesizes Eng. Stress-Strain Considere necking, Compression, Fatigue HCF/LCF, Hardness scalar, and rejects Creep cleanly', () => {
    const eng = synthesizeMlMechanicalCurve({
      hv: 342,
      ys: 890,
      uts: 990,
      elongationPct: 14.5,
      condition: 'HIP',
      topic: 'Eng. Stress-Strain'
    });
    expect(eng.supported).toBe(true);
    expect(eng.anchors?.utsPoint).toBeDefined();
    expect(eng.anchors?.fracturePoint).toBeDefined();
    expect(eng.anchors!.fracturePoint![1]).toBeLessThanOrEqual(eng.anchors!.utsPoint![1] + 5);

    const comp = synthesizeMlMechanicalCurve({
      hv: 380,
      ys: 1010,
      uts: 1110,
      elongationPct: 8.5,
      topic: 'Compression',
      subMode: 'rate'
    });
    expect(comp.supported).toBe(true);
    expect(comp.points.length).toBeGreaterThan(20);

    const hcf = synthesizeMlMechanicalCurve({
      hv: 350,
      ys: 920,
      uts: 1020,
      elongationPct: 11.0,
      condition: 'Stress-relieved',
      topic: 'Fatigue HCF/LCF',
      subMode: 'hcf'
    });
    expect(hcf.supported).toBe(true);
    expect(hcf.points[0][1]).toBeGreaterThan(hcf.points[hcf.points.length - 1][1]);

    const hvScalar = synthesizeMlMechanicalCurve({
      hv: 374,
      ys: 995,
      uts: 1100,
      elongationPct: 9.0,
      piHalfWidthHv: 15.2,
      condition: 'Stress-relieved',
      topic: 'Hardness',
      subMode: 'temp'
    });
    expect(hvScalar.supported).toBe(true);
    expect(hvScalar.isScalar).toBe(true);
    expect(hvScalar.scalarPoint?.y).toBeCloseTo(374, 1);

    const creep = synthesizeMlMechanicalCurve({
      hv: 374,
      ys: 995,
      uts: 1100,
      elongationPct: 9.0,
      topic: 'Creep'
    });
    expect(creep.supported).toBe(false);
    expect(creep.reason).toContain('Literature Reference Only');
  });

  it('parses decimal and percent-strain CSVs with BOM and comment lines, and computes finite residuals', () => {
    const pctCsv = [
      '\uFEFF# Tensile data in percent strain',
      'strain_pct,stress_mpa',
      '0.0,0',
      '0.5,570',
      '1.0,1010',
      '3.0,1085',
      '6.0,1115',
      '8.5,1095'
    ].join('\r\n');

    const parsed = parseExperimentalCurveCsv(pctCsv, { topic: 'Stress-Strain' });
    expect(parsed.valid).toBe(true);
    expect(parsed.autoConvertedPctToDecimal).toBe(true);
    expect(parsed.rowCount).toBe(6);
    expect(parsed.points[5][0]).toBeCloseTo(0.085, 5);
    expect(parsed.utsMpa).toBe(1115);

    const ml = synthesizeMlMechanicalCurve({
      hv: 380,
      ys: 1010,
      uts: 1110,
      elongationPct: 8.5,
      densityPct: 99.6,
      piHalfWidthHv: 18,
      condition: 'As-Built',
      topic: 'Stress-Strain'
    });
    const residuals = computeCurveResiduals(parsed.points, ml, {
      ysMpa: parsed.ysMpa,
      utsMpa: parsed.utsMpa,
      elongationPct: parsed.elongationPct
    });
    expect(residuals.overlapCount).toBeGreaterThanOrEqual(4);
    expect(residuals.rmseMpa).not.toBeNull();
    expect(Number.isFinite(residuals.rmseMpa)).toBe(true);
    expect(residuals.maeMpa).not.toBeNull();
    expect(residuals.withinPi95Pct).toBeGreaterThan(50);
  });

  it('converts Fatigue cycle counts N_f > 20 automatically into log10(N_f)', () => {
    const fatigueCsv = [
      'cycles_nf,stress_amp_mpa',
      '20000,680',
      '100000,560',
      '1000000,470',
      '10000000,430'
    ].join('\n');
    const parsed = parseExperimentalCurveCsv(fatigueCsv, { topic: 'Fatigue HCF/LCF' });
    expect(parsed.valid).toBe(true);
    expect(parsed.autoConvertedLogCycles).toBe(true);
    expect(parsed.points[0][0]).toBeCloseTo(Math.log10(20000), 4);
    expect(parsed.points[3][0]).toBeCloseTo(7, 4);
  });

  it('rejects empty, oversized, malformed, NaN, and row-cap-exceeding CSV files cleanly', () => {
    expect(parseExperimentalCurveCsv('', { topic: 'Stress-Strain' }).valid).toBe(false);
    expect(parseExperimentalCurveCsv('strain,stress\n0.01,NaN\n0.02,abc', { topic: 'Stress-Strain' }).valid).toBe(false);
    expect(parseExperimentalCurveCsv('strain\n0.01\n0.02', { topic: 'Stress-Strain' }).valid).toBe(false);
    expect(
      parseExperimentalCurveCsv('strain,stress\n0.01,500\n0.02,800', {
        topic: 'Stress-Strain',
        fileBytes: MAX_EXP_CSV_BYTES + 10
      }).valid
    ).toBe(false);

    const tooManyRows = ['strain,stress_mpa'];
    for (let i = 0; i <= MAX_EXP_CSV_ROWS; i++) {
      tooManyRows.push(`${(i * 0.00001).toFixed(5)},500`);
    }
    const overCap = parseExperimentalCurveCsv(tooManyRows.join('\n'), { topic: 'Stress-Strain' });
    expect(overCap.valid).toBe(false);
    expect(overCap.error).toContain('10,000');
  });
});
