/**
 * Pure Ti-6Al-4V Constitutive ML Curve Synthesizer, Experimental CSV Parser & Residual Calculator.
 * Zero external dependencies; consumed by browser canvas renderers and Vitest unit tests.
 */

export const MAX_EXP_CSV_BYTES = 2 * 1024 * 1024;
export const MAX_EXP_CSV_ROWS = 10_000;

export type MechanicalCurveTopic =
  | 'Stress-Strain'
  | 'Eng. Stress-Strain'
  | 'Compression'
  | 'Fatigue HCF/LCF'
  | 'Creep'
  | 'Hardness';

export type MechanicalCurvePoint = [number, number];

export interface MlMechanicalCurveInput {
  hv: number;
  ys: number;
  uts: number;
  elongationPct: number;
  densityPct?: number;
  piHalfWidthHv?: number;
  condition?: string;
  testTempC?: number;
  topic: MechanicalCurveTopic | string;
  subMode?: string;
  alphaLathWidthUm?: number;
  htTempC?: number;
  label?: string;
}

export interface MlMechanicalCurveAnchors {
  ysPoint?: MechanicalCurvePoint;
  utsPoint?: MechanicalCurvePoint;
  fracturePoint?: MechanicalCurvePoint;
}

export interface MlMechanicalCurveResult {
  supported: boolean;
  reason?: string;
  topic: string;
  label: string;
  isScalar?: boolean;
  points: MechanicalCurvePoint[];
  upperPi: MechanicalCurvePoint[];
  lowerPi: MechanicalCurvePoint[];
  anchors?: MlMechanicalCurveAnchors;
  scalarPoint?: {
    x: number;
    y: number;
    piHalfWidth: number;
    xLabel: string;
  };
  summary: {
    ysMpa: number;
    utsMpa: number;
    elongationPct: number;
    modulusMpa: number;
    enduranceMpa?: number;
    relPiPct: number;
  };
}

export interface ParsedExperimentalCsvResult {
  valid: boolean;
  error: string | null;
  points: MechanicalCurvePoint[];
  rowCount: number;
  xHeader: string;
  yHeader: string;
  autoConvertedPctToDecimal: boolean;
  autoConvertedLogCycles: boolean;
  unitNote: string;
  ysMpa: number | null;
  utsMpa: number | null;
  maxStrain: number | null;
  elongationPct: number | null;
}

export interface CurveResidualSummary {
  overlapCount: number;
  rmseMpa: number | null;
  maeMpa: number | null;
  deltaYsMpa: number | null;
  deltaUtsMpa: number | null;
  deltaElongPct: number | null;
  withinPi95Pct: number | null;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function resolveTempFactors(rawTempC: number | undefined): {
  tempC: number;
  modulusMpa: number;
  flowFactor: number;
  ductilityFactor: number;
} {
  const t = Number.isFinite(rawTempC) ? clamp(Number(rawTempC), 20, 950) : 25;
  // Calibrated piecewise linear fit matching literature anchors:
  // 25°C -> E=114 GPa, tf=1.00, ef=1.00
  // 400°C -> E=94 GPa, tf=0.72, ef=1.30
  // 600°C -> E=78 GPa, tf=0.46, ef=1.80
  if (t <= 25) {
    return { tempC: t, modulusMpa: 114000, flowFactor: 1.0, ductilityFactor: 1.0 };
  }
  if (t <= 400) {
    const f = (t - 25) / (400 - 25);
    return {
      tempC: t,
      modulusMpa: 114000 - f * (114000 - 94000),
      flowFactor: 1.0 - f * (1.0 - 0.72),
      ductilityFactor: 1.0 + f * (1.3 - 1.0)
    };
  }
  const f = clamp((t - 400) / (600 - 400), 0, 1.5);
  return {
    tempC: t,
    modulusMpa: Math.max(42000, 94000 - f * (94000 - 78000)),
    flowFactor: Math.max(0.18, 0.72 - f * (0.72 - 0.46)),
    ductilityFactor: 1.3 + f * (1.8 - 1.3)
  };
}

function defaultHtTempForCondition(condition: string): number {
  const s = condition.toLowerCase();
  if (s.includes('hip')) return 920;
  if (s.includes('solution') || s.includes('sta') || s.includes('bi-modal')) return 740;
  if (s.includes('anneal')) return 730;
  if (s.includes('stress')) return 650;
  return 25;
}

/**
 * Synthesizes an ML-predicted constitutive mechanical curve + calibrated 95% PI envelope
 * across all supported Ti-6Al-4V characterization topics.
 */
export function synthesizeMlMechanicalCurve(input: MlMechanicalCurveInput): MlMechanicalCurveResult {
  const topic = String(input.topic || 'Stress-Strain').trim();
  const subMode = String(input.subMode || '').toLowerCase().trim();
  const hv = clamp(Number.isFinite(input.hv) ? input.hv : 340, 220, 520);
  const ysBase = clamp(Number.isFinite(input.ys) ? input.ys : 880, 450, 1450);
  const utsBase = clamp(Math.max(ysBase * 1.04, Number.isFinite(input.uts) ? input.uts : 965), 500, 1550);
  const elongBase = clamp(Number.isFinite(input.elongationPct) ? input.elongationPct : 12.0, 1.0, 28.0);
  const densityPct = clamp(Number.isFinite(input.densityPct) ? Number(input.densityPct) : 99.8, 80.0, 100.0);
  const piHalfHv = clamp(Number.isFinite(input.piHalfWidthHv) ? Number(input.piHalfWidthHv) : 17.2, 6.0, 75.0);
  const relPi = clamp(piHalfHv / Math.max(250, hv), 0.025, 0.14);
  const condition = String(input.condition || 'HIP');
  const label = input.label || 'ML-Predicted Constitutive Curve (Live Sliders)';
  const tf = resolveTempFactors(input.testTempC);

  if (topic === 'Creep') {
    return {
      supported: false,
      reason: 'Literature Reference Only — No ML Creep Surrogate',
      topic,
      label,
      points: [],
      upperPi: [],
      lowerPi: [],
      summary: {
        ysMpa: ysBase,
        utsMpa: utsBase,
        elongationPct: elongBase,
        modulusMpa: tf.modulusMpa,
        relPiPct: Number((relPi * 100).toFixed(1))
      }
    };
  }

  const ysT = ysBase * tf.flowFactor;
  const utsEngT = Math.max(ysT * 1.04, utsBase * tf.flowFactor);
  const elongEngPctT = clamp(elongBase * tf.ductilityFactor, 1.2, 32.0);
  const epsEngF = elongEngPctT / 100;
  const epsTrueF = Math.log(1 + epsEngF);
  // Considere-bounded uniform engineering strain fraction
  const epsEngU = clamp(epsEngF * 0.56, 0.015, Math.max(0.025, epsEngF * 0.82));
  const epsTrueU = Math.log(1 + epsEngU);
  const sigmaTrueU = utsEngT * (1 + epsEngU);
  const epsY = ysT / tf.modulusMpa;

  if (topic === 'Hardness') {
    const lathUm = clamp(Number.isFinite(input.alphaLathWidthUm) ? Number(input.alphaLathWidthUm) : 2.2, 0.25, 8.0);
    const htTemp = Number.isFinite(input.htTempC) ? Number(input.htTempC) : defaultHtTempForCondition(condition);
    const isHallPetch = subMode === 'hallpetch';
    const xVal = isHallPetch ? Number((1 / Math.sqrt(lathUm)).toFixed(3)) : htTemp;
    return {
      supported: true,
      topic,
      label,
      isScalar: true,
      points: [[xVal, hv]],
      upperPi: [[xVal, hv + piHalfHv]],
      lowerPi: [[xVal, Math.max(200, hv - piHalfHv)]],
      scalarPoint: {
        x: xVal,
        y: hv,
        piHalfWidth: piHalfHv,
        xLabel: isHallPetch ? 'λ_α^-0.5' : 'HT Temp (°C)'
      },
      summary: {
        ysMpa: Math.round(ysT),
        utsMpa: Math.round(utsEngT),
        elongationPct: Number(elongEngPctT.toFixed(2)),
        modulusMpa: Math.round(tf.modulusMpa),
        relPiPct: Number((relPi * 100).toFixed(1))
      }
    };
  }

  if (topic === 'Fatigue HCF/LCF') {
    const condLow = condition.toLowerCase();
    const isHipOrSta = condLow.includes('hip') || condLow.includes('sta') || condLow.includes('bi-modal');
    const isAnnealOrSr = condLow.includes('anneal') || condLow.includes('stress');
    const defectPenalty = densityPct < 99.2 ? Math.max(0.58, 1 - (99.2 - densityPct) * 0.14) : 1.0;
    const condFactor = isHipOrSta ? 0.52 : isAnnealOrSr ? 0.42 : 0.26;

    if (subMode === 'lcf') {
      const pts: MechanicalCurvePoint[] = [];
      const up: MechanicalCurvePoint[] = [];
      const lo: MechanicalCurvePoint[] = [];
      const sigmaFPrime = utsEngT * 1.42;
      const epsFPrime = clamp(0.18 + epsEngF * 1.15, 0.15, 0.55) * defectPenalty;
      const bExp = isHipOrSta ? -0.082 : -0.095;
      const cExp = -0.58;
      for (let i = 0; i <= 44; i++) {
        const x = 1.6 + i * 0.1;
        const rev = Math.pow(10, x);
        const ee = (sigmaFPrime / tf.modulusMpa) * Math.pow(rev, bExp);
        const ep = epsFPrime * Math.pow(rev, cExp);
        const y = clamp(ee + ep, 0.0008, 0.025);
        pts.push([x, y]);
        up.push([x, clamp(y * (1 + relPi * 1.15), 0.0008, 0.026)]);
        lo.push([x, clamp(y * (1 - relPi * 1.15), 0.0005, 0.025)]);
      }
      return {
        supported: true,
        topic,
        label,
        points: pts,
        upperPi: up,
        lowerPi: lo,
        summary: {
          ysMpa: Math.round(ysT),
          utsMpa: Math.round(utsEngT),
          elongationPct: Number(elongEngPctT.toFixed(2)),
          modulusMpa: Math.round(tf.modulusMpa),
          enduranceMpa: Math.round(utsEngT * condFactor * defectPenalty),
          relPiPct: Number((relPi * 100).toFixed(1))
        }
      };
    }

    // HCF S-N Basquin-Stromeyer
    const enduranceLimit = clamp(utsEngT * condFactor * defectPenalty, 140, 620);
    const sfPrime = utsEngT * 1.44;
    const basquinExp = isHipOrSta ? -0.068 : isAnnealOrSr ? -0.086 : -0.112;
    const pts: MechanicalCurvePoint[] = [];
    const up: MechanicalCurvePoint[] = [];
    const lo: MechanicalCurvePoint[] = [];
    for (let i = 0; i <= 32; i++) {
      const logN = 4.0 + i * 0.1;
      const rev = 2 * Math.pow(10, logN);
      const y = Math.max(enduranceLimit, sfPrime * Math.pow(rev, basquinExp));
      pts.push([logN, y]);
      up.push([logN, y * (1 + relPi * 1.25)]);
      lo.push([logN, Math.max(80, y * (1 - relPi * 1.25))]);
    }
    return {
      supported: true,
      topic,
      label,
      points: pts,
      upperPi: up,
      lowerPi: lo,
      anchors: {
        utsPoint: [7.0, enduranceLimit]
      },
      summary: {
        ysMpa: Math.round(ysT),
        utsMpa: Math.round(utsEngT),
        elongationPct: Number(elongEngPctT.toFixed(2)),
        modulusMpa: Math.round(tf.modulusMpa),
        enduranceMpa: Math.round(enduranceLimit),
        relPiPct: Number((relPi * 100).toFixed(1))
      }
    };
  }

  if (topic === 'Compression') {
    const compScale = 1.06;
    const ysComp = ysT * compScale;
    const modComp = tf.modulusMpa * 1.02;
    const pts: MechanicalCurvePoint[] = [];
    const up: MechanicalCurvePoint[] = [];
    const lo: MechanicalCurvePoint[] = [];

    if (subMode === 'hot') {
      const maxC = 0.62;
      const pk = ysComp * 0.45;
      const ss = pk * 0.68;
      for (let i = 0; i <= 64; i++) {
        const e = (i / 64) * maxC;
        const y = e < 0.04 ? pk * (e / 0.04) : ss + (pk - ss) * Math.exp(-(e - 0.04) * 5.0);
        pts.push([e, y]);
        up.push([e, y * (1 + relPi)]);
        lo.push([e, y * (1 - relPi)]);
      }
    } else {
      const maxC = 0.34;
      const eyComp = ysComp / modComp;
      const kComp = Math.max(260, (sigmaTrueU * compScale - ysComp) / Math.pow(Math.max(0.015, epsTrueU - eyComp), 0.42));
      for (let i = 0; i <= 64; i++) {
        const e = (i / 64) * maxC;
        const y = e <= eyComp ? e * modComp : ysComp + kComp * Math.pow(Math.max(0, e - eyComp), 0.42);
        pts.push([e, y]);
        up.push([e, y * (1 + relPi)]);
        lo.push([e, y * (1 - relPi)]);
      }
    }
    return {
      supported: true,
      topic,
      label,
      points: pts,
      upperPi: up,
      lowerPi: lo,
      anchors: {
        ysPoint: [ysComp / modComp, ysComp]
      },
      summary: {
        ysMpa: Math.round(ysComp),
        utsMpa: Math.round(utsEngT * compScale),
        elongationPct: Number(elongEngPctT.toFixed(2)),
        modulusMpa: Math.round(modComp),
        relPiPct: Number((relPi * 100).toFixed(1))
      }
    };
  }

  // Hollomon / Ramberg-Osgood hardening parameters fitted through (epsY, ysT) and (epsTrueU, sigmaTrueU)
  const plasticSpan = Math.max(0.015, epsTrueU - epsY);
  const nHard = 0.46;
  const kHard = Math.max(120, (sigmaTrueU - ysT) / Math.pow(plasticSpan, nHard));
  const trueStressAt = (eT: number): number => {
    if (eT <= epsY) return eT * tf.modulusMpa;
    return ysT + kHard * Math.pow(Math.max(0, eT - epsY), nHard);
  };

  if (topic === 'Eng. Stress-Strain') {
    const pts: MechanicalCurvePoint[] = [];
    const up: MechanicalCurvePoint[] = [];
    const lo: MechanicalCurvePoint[] = [];
    const N = 80;
    const neckDropFrac = 0.22;
    for (let i = 0; i <= N; i++) {
      const e = (i / N) * epsEngF;
      let s: number;
      if (e <= epsY) {
        s = e * tf.modulusMpa;
      } else if (e <= epsEngU) {
        const eT = Math.log(1 + e);
        const sT = trueStressAt(eT);
        s = Math.min(utsEngT, sT / Math.exp(eT));
        // Smooth blend at uniform elongation peak
        const fracU = (e - epsY) / Math.max(1e-5, epsEngU - epsY);
        s = ysT + (utsEngT - ysT) * Math.pow(clamp(fracU, 0, 1), 0.44);
      } else {
        const neckFrac = (e - epsEngU) / Math.max(1e-5, epsEngF - epsEngU);
        s = utsEngT * (1 - neckDropFrac * Math.pow(clamp(neckFrac, 0, 1), 1.55));
      }
      pts.push([e, s]);
      const bandFrac = e <= epsY ? relPi * 0.45 : relPi;
      up.push([e, s * (1 + bandFrac)]);
      lo.push([e, Math.max(0, s * (1 - bandFrac))]);
    }
    return {
      supported: true,
      topic,
      label,
      points: pts,
      upperPi: up,
      lowerPi: lo,
      anchors: {
        ysPoint: [epsY, ysT],
        utsPoint: [epsEngU, utsEngT],
        fracturePoint: [epsEngF, pts[pts.length - 1][1]]
      },
      summary: {
        ysMpa: Math.round(ysT),
        utsMpa: Math.round(utsEngT),
        elongationPct: Number(elongEngPctT.toFixed(2)),
        modulusMpa: Math.round(tf.modulusMpa),
        relPiPct: Number((relPi * 100).toFixed(1))
      }
    };
  }

  // Default: 1. Stress vs Strain (True)
  const pts: MechanicalCurvePoint[] = [];
  const up: MechanicalCurvePoint[] = [];
  const lo: MechanicalCurvePoint[] = [];
  const N = 75;
  for (let i = 0; i <= N; i++) {
    const eT = (i / N) * epsTrueF;
    const sT = trueStressAt(eT);
    pts.push([eT, sT]);
    const bandFrac = eT <= epsY ? relPi * 0.45 : relPi;
    up.push([eT, sT * (1 + bandFrac)]);
    lo.push([eT, Math.max(0, sT * (1 - bandFrac))]);
  }
  return {
    supported: true,
    topic: 'Stress-Strain',
    label,
    points: pts,
    upperPi: up,
    lowerPi: lo,
    anchors: {
      ysPoint: [epsY, ysT],
      utsPoint: [epsTrueU, sigmaTrueU],
      fracturePoint: [epsTrueF, pts[pts.length - 1][1]]
    },
    summary: {
      ysMpa: Math.round(ysT),
      utsMpa: Math.round(sigmaTrueU),
      elongationPct: Number(elongEngPctT.toFixed(2)),
      modulusMpa: Math.round(tf.modulusMpa),
      relPiPct: Number((relPi * 100).toFixed(1))
    }
  };
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if ((ch === ',' || ch === ';' || ch === '\t') && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function detectCsvColumns(headerCells: string[], topic: string): {
  hasHeader: boolean;
  xIdx: number;
  yIdx: number;
  xHeader: string;
  yHeader: string;
  headerIndicatesPct: boolean;
} {
  const firstNumeric = headerCells.every((c) => c !== '' && Number.isFinite(Number(c)));
  if (firstNumeric && headerCells.length >= 2) {
    return {
      hasHeader: false,
      xIdx: 0,
      yIdx: 1,
      xHeader: 'Column 1',
      yHeader: 'Column 2',
      headerIndicatesPct: false
    };
  }

  const lower = headerCells.map((h) => h.toLowerCase().trim());
  let xIdx = -1;
  let yIdx = -1;

  if (topic === 'Fatigue HCF/LCF') {
    xIdx = lower.findIndex((h) => /(cycles|nf|log_n|^n$|reversals)/.test(h));
    yIdx = lower.findIndex((h) => /(stress|amplitude|sigma_a|mpa)/.test(h));
  } else if (topic === 'Hardness') {
    xIdx = lower.findIndex((h) => /(temp|ht_temp|lath|lambda)/.test(h));
    yIdx = lower.findIndex((h) => /(hv|hardness|vickers)/.test(h));
  }

  if (xIdx < 0) xIdx = lower.findIndex((h) => /(true_strain|eng_strain|strain_pct|strain|eps)/.test(h));
  if (yIdx < 0) yIdx = lower.findIndex((h) => /(true_stress|eng_stress|stress|sigma|mpa|hv|hardness)/.test(h));

  if (xIdx < 0) xIdx = 0;
  if (yIdx < 0 || yIdx === xIdx) yIdx = xIdx === 0 ? 1 : 0;

  const xRaw = headerCells[xIdx] || 'x';
  const yRaw = headerCells[yIdx] || 'y';
  const headerIndicatesPct = /(%|pct|percent)/i.test(xRaw);
  return {
    hasHeader: true,
    xIdx,
    yIdx,
    xHeader: xRaw,
    yHeader: yRaw,
    headerIndicatesPct
  };
}

function estimateYsAndUts(
  points: MechanicalCurvePoint[],
  topic: string
): { ysMpa: number | null; utsMpa: number | null; maxStrain: number | null; elongationPct: number | null } {
  if (!points.length) {
    return { ysMpa: null, utsMpa: null, maxStrain: null, elongationPct: null };
  }
  if (topic === 'Fatigue HCF/LCF' || topic === 'Hardness') {
    const peakY = Math.max(...points.map((p) => p[1]));
    return {
      ysMpa: null,
      utsMpa: Number(peakY.toFixed(1)),
      maxStrain: null,
      elongationPct: null
    };
  }

  let peakStress = -Infinity;
  for (const [, s] of points) {
    if (s > peakStress) peakStress = s;
  }
  const maxStrain = points[points.length - 1][0];
  const elongPct = topic === 'Stress-Strain' ? (Math.exp(maxStrain) - 1) * 100 : maxStrain * 100;

  // Estimate 0.2% offset yield strength on tensile/compression curves
  const E = 114000;
  let ysEst: number | null = null;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const g0 = y0 - E * (x0 - 0.002);
    const g1 = y1 - E * (x1 - 0.002);
    if (x1 >= 0.002 && g0 >= 0 && g1 <= 0) {
      const t = g0 / Math.max(1e-9, g0 - g1);
      ysEst = y0 + t * (y1 - y0);
      break;
    }
  }
  if (ysEst === null) {
    // Fallback if sparse points start near yield
    const candidate = points.find(([x, y]) => x >= 0.005 && x <= 0.025 && y > 300);
    if (candidate) ysEst = candidate[1];
  }

  return {
    ysMpa: ysEst !== null ? Number(ysEst.toFixed(1)) : null,
    utsMpa: Number.isFinite(peakStress) ? Number(peakStress.toFixed(1)) : null,
    maxStrain: Number(maxStrain.toFixed(4)),
    elongationPct: Number(elongPct.toFixed(2))
  };
}

/**
 * Validates and parses a user-uploaded experimental curve CSV.
 */
export function parseExperimentalCurveCsv(
  rawText: string,
  options: { topic?: string; fileBytes?: number } = {}
): ParsedExperimentalCsvResult {
  const fail = (error: string): ParsedExperimentalCsvResult => ({
    valid: false,
    error,
    points: [],
    rowCount: 0,
    xHeader: '',
    yHeader: '',
    autoConvertedPctToDecimal: false,
    autoConvertedLogCycles: false,
    unitNote: '',
    ysMpa: null,
    utsMpa: null,
    maxStrain: null,
    elongationPct: null
  });

  if (typeof rawText !== 'string') {
    return fail('CSV input is empty or unreadable.');
  }
  const byteSize = typeof options.fileBytes === 'number' ? options.fileBytes : rawText.length;
  if (byteSize > MAX_EXP_CSV_BYTES) {
    return fail('CSV exceeds 2 MB size cap. Reduce file size and retry.');
  }

  const cleanText = rawText.replace(/^\uFEFF/, '');
  const lines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  if (!lines.length) {
    return fail('CSV contains no data rows.');
  }
  if (lines.length > MAX_EXP_CSV_ROWS + 1) {
    return fail(`CSV exceeds ${MAX_EXP_CSV_ROWS.toLocaleString()} row limit.`);
  }

  const topic = String(options.topic || 'Stress-Strain').trim();
  const firstCells = splitCsvLine(lines[0]);
  if (firstCells.length < 2) {
    return fail('Line 1: expected at least 2 columns (e.g. strain,stress_mpa).');
  }

  const colSpec = detectCsvColumns(firstCells, topic);
  const startLineIdx = colSpec.hasHeader ? 1 : 0;
  if (lines.length - startLineIdx < (topic === 'Hardness' ? 1 : 2)) {
    return fail('CSV must contain at least 2 valid numeric data rows to plot a curve.');
  }

  const parsedPts: MechanicalCurvePoint[] = [];
  for (let i = startLineIdx; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    if (cells.length <= Math.max(colSpec.xIdx, colSpec.yIdx)) {
      return fail(`Row ${i + 1}: missing required numeric column.`);
    }
    const rawX = cells[colSpec.xIdx];
    const rawY = cells[colSpec.yIdx];
    const x = Number(rawX);
    const y = Number(rawY);
    if (rawX === '' || rawY === '' || !Number.isFinite(x) || !Number.isFinite(y)) {
      return fail(`Row ${i + 1}: non-numeric value encountered ("${rawX}", "${rawY}").`);
    }
    if (x < 0 && topic !== 'Fatigue HCF/LCF') {
      return fail(`Row ${i + 1}: negative x-axis value (${x}) is invalid for ${topic}.`);
    }
    if (y < 0 || y > 5000) {
      return fail(`Row ${i + 1}: y value (${y}) outside valid physical range [0, 5000].`);
    }
    parsedPts.push([x, y]);
  }

  // Smart unit conversions
  let autoConvertedPctToDecimal = false;
  let autoConvertedLogCycles = false;
  let unitNote = '';

  const maxRawX = Math.max(...parsedPts.map((p) => p[0]));
  if (topic === 'Stress-Strain' || topic === 'Eng. Stress-Strain' || topic === 'Compression') {
    if (colSpec.headerIndicatesPct || (maxRawX > 1.0 && maxRawX <= 100)) {
      for (const pt of parsedPts) pt[0] = pt[0] / 100;
      autoConvertedPctToDecimal = true;
      unitNote = 'Auto-converted % strain → decimal';
    }
    // Reject severely non-monotonic curves (backwards jumps > 0.02 strain)
    for (let i = 1; i < parsedPts.length; i++) {
      if (parsedPts[i][0] < parsedPts[i - 1][0] - 0.02) {
        return fail(`Row ${startLineIdx + i + 1}: strain is severely non-monotonic (${parsedPts[i][0].toFixed(4)} < ${parsedPts[i - 1][0].toFixed(4)}).`);
      }
    }
  } else if (topic === 'Fatigue HCF/LCF' && maxRawX > 20) {
    for (const pt of parsedPts) {
      if (pt[0] <= 0) return fail('Fatigue cycles N_f must be positive (> 0).');
      pt[0] = Math.log10(pt[0]);
    }
    autoConvertedLogCycles = true;
    unitNote = 'Auto-converted N_f → log10(N_f)';
  }

  // Sort strictly ascending on x after validation
  parsedPts.sort((a, b) => a[0] - b[0]);
  const summary = estimateYsAndUts(parsedPts, topic);

  return {
    valid: true,
    error: null,
    points: parsedPts,
    rowCount: parsedPts.length,
    xHeader: colSpec.xHeader,
    yHeader: colSpec.yHeader,
    autoConvertedPctToDecimal,
    autoConvertedLogCycles,
    unitNote,
    ysMpa: summary.ysMpa,
    utsMpa: summary.utsMpa,
    maxStrain: summary.maxStrain,
    elongationPct: summary.elongationPct
  };
}

function interpolateSeries(pts: MechanicalCurvePoint[], targetX: number): number | null {
  if (!pts.length) return null;
  const xMin = pts[0][0];
  const xMax = pts[pts.length - 1][0];
  const eps = Math.max(1e-6, (xMax - xMin) * 0.01);
  if (targetX < xMin - eps || targetX > xMax + eps) return null;
  const x = clamp(targetX, xMin, xMax);
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0] || i === pts.length - 1) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      const t = Math.abs(x1 - x0) < 1e-12 ? 0 : (x - x0) / (x1 - x0);
      return y0 + t * (y1 - y0);
    }
  }
  return pts[pts.length - 1][1];
}

/**
 * Computes curve-level residuals (RMSE, MAE, ΔYS, ΔUTS, ΔElong, % within 95% PI)
 * over the overlapping domain of experimental points vs. synthesized ML curve.
 */
export function computeCurveResiduals(
  expPoints: MechanicalCurvePoint[],
  mlCurve: MlMechanicalCurveResult,
  expMeta: { ysMpa?: number | null; utsMpa?: number | null; elongationPct?: number | null } = {}
): CurveResidualSummary {
  if (!mlCurve.supported || !mlCurve.points.length || !expPoints.length) {
    return {
      overlapCount: 0,
      rmseMpa: null,
      maeMpa: null,
      deltaYsMpa: null,
      deltaUtsMpa: null,
      deltaElongPct: null,
      withinPi95Pct: null
    };
  }

  let sqSum = 0;
  let absSum = 0;
  let overlapCount = 0;
  let inPiCount = 0;
  let piTotal = 0;

  for (const [ex, ey] of expPoints) {
    const mlY = interpolateSeries(mlCurve.points, ex);
    if (mlY === null) continue;
    const diff = mlY - ey;
    sqSum += diff * diff;
    absSum += Math.abs(diff);
    overlapCount++;

    const hi = interpolateSeries(mlCurve.upperPi, ex);
    const lo = interpolateSeries(mlCurve.lowerPi, ex);
    if (hi !== null && lo !== null) {
      piTotal++;
      if (ey >= lo && ey <= hi) inPiCount++;
    }
  }

  const rmseMpa = overlapCount > 0 ? Number(Math.sqrt(sqSum / overlapCount).toFixed(1)) : null;
  const maeMpa = overlapCount > 0 ? Number((absSum / overlapCount).toFixed(1)) : null;
  const withinPi95Pct = piTotal > 0 ? Number(((inPiCount / piTotal) * 100).toFixed(1)) : null;

  const deltaYsMpa =
    typeof expMeta.ysMpa === 'number' && Number.isFinite(expMeta.ysMpa)
      ? Number((mlCurve.summary.ysMpa - expMeta.ysMpa).toFixed(1))
      : null;
  const deltaUtsMpa =
    typeof expMeta.utsMpa === 'number' && Number.isFinite(expMeta.utsMpa)
      ? Number((mlCurve.summary.utsMpa - expMeta.utsMpa).toFixed(1))
      : null;
  const deltaElongPct =
    typeof expMeta.elongationPct === 'number' && Number.isFinite(expMeta.elongationPct)
      ? Number((mlCurve.summary.elongationPct - expMeta.elongationPct).toFixed(2))
      : null;

  return {
    overlapCount,
    rmseMpa,
    maeMpa,
    deltaYsMpa,
    deltaUtsMpa,
    deltaElongPct,
    withinPi95Pct
  };
}
