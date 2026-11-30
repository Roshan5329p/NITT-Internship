// @ts-expect-error Node typings are not included in this browser-focused TypeScript project.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error API handlers are JavaScript files without TypeScript declarations.
import evaluateHandler from '../api/evaluate.js';
// @ts-expect-error API handlers are JavaScript files without TypeScript declarations.
import predictHandler from '../api/predict.js';
import { computeTi64PhaseFractions } from '../src/components/Ti64CctDiagram';
import { evaluateForwardTi64Candidate } from '../src/lib/inverse-solver';
import { evaluateOodRisk } from '../src/lib/ood-detector';
import { classifyProcessRegime } from '../src/lib/regime-classifier';
import { computeOxygenAndReuseEffects, evaluateTi64Metallurgy } from '../src/lib/ti64-metallurgy';
import { evaluateTi64Pinn } from '../src/lib/ti64-pinn';

const PROCESS_CASES = [
  {
    id: 'lpbf',
    request: { process: 'lpbf', power: '280', speed: '960', hatch: '110', layer: '40', spot: '80', preheat: '200' },
    pinn: { processId: 'lpbf', P: 280, v: 960, h: 110, t: 40, db: 80, T0: 200 },
    forward: { processId: 'lpbf', P: 280, v: 960, h: 110, t: 40, db: 80, T0: 200 }
  },
  {
    id: 'ded-laser',
    request: { process: 'ded-laser', power: '1600', speed: '15', hatch: '1200', layer: '450', spot: '1500', preheat: '120' },
    pinn: { processId: 'ded-laser', P: 1600, v: 15, h: 1200, t: 450, db: 1500, T0: 120 },
    forward: { processId: 'ded-laser', P: 1600, v: 15, h: 1200, t: 450, db: 1500, T0: 120 }
  },
  {
    id: 'waam',
    request: { process: 'waam', power: '2400', speed: '8', hatch: '3500', layer: '1500', spot: '3000', preheat: '120' },
    pinn: { processId: 'waam', P: 2400, v: 8, h: 3500, t: 1500, db: 3000, T0: 120 },
    forward: { processId: 'waam', P: 2400, v: 8, h: 3500, t: 1500, db: 3000, T0: 120 }
  },
  {
    id: 'binder-jetting',
    request: { process: 'binder-jetting', power: '120', speed: '300', hatch: '80', layer: '100', spot: '50', preheat: '180' },
    pinn: { processId: 'binder-jetting', P: 120, v: 300, h: 80, t: 100, db: 50, T0: 180 },
    forward: null
  }
] as const;

const POST_STATES = [
  { api: 'as_built', pinn: 'As-Built', forward: 'None' },
  { api: 'stress_relieved', pinn: 'Stress-relieved', forward: 'Stress-relieved' },
  { api: 'annealed', pinn: 'Annealed', forward: 'Annealed' },
  { api: 'hip', pinn: 'HIP', forward: 'HIP' }
] as const;

const PROCESS_BOUNDARY_CASES = [
  { process: 'lpbf', low: { power: '20', speed: '50', hatch: '20', layer: '10' }, high: { power: '1000', speed: '4000', hatch: '400', layer: '150' } },
  { process: 'ded-laser', low: { power: '200', speed: '2', hatch: '200', layer: '100' }, high: { power: '6000', speed: '120', hatch: '4000', layer: '2500' } },
  { process: 'waam', low: { power: '500', speed: '1', hatch: '1000', layer: '500' }, high: { power: '8000', speed: '60', hatch: '10000', layer: '5000' } },
  { process: 'binder-jetting', low: { power: '20', speed: '20', hatch: '20', layer: '30' }, high: { power: '300', speed: '1000', hatch: '250', layer: '200' } }
] as const;

function invoke(
  handler: (req: any, res: any) => unknown,
  query: Record<string, string>
): Promise<{ statusCode: number; body: any }> {
  const res = {
    statusCode: 200,
    body: undefined as any,
    setHeader() {},
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    }
  };
  return Promise.resolve(handler({ method: 'GET', query, headers: {} }, res)).then(() => res);
}

describe('physics and ML invariants across process and material-state corners', () => {
  it('keeps API and PINN outputs finite and physically bounded across all processes and post-processing states', async () => {
    for (const process of PROCESS_CASES) {
      for (const state of POST_STATES) {
        const query = { ...process.request, condition: state.api, alloy: 'ti64_gr5' };
        const [evaluation, prediction] = await Promise.all([
          invoke(evaluateHandler, query),
          invoke(predictHandler, query)
        ]);
        expect(evaluation.statusCode).toBe(200);
        expect(prediction.statusCode).toBe(200);

        const pinn = evaluateTi64Pinn({
          ...process.pinn,
          postProcessing: state.pinn,
          oxygenWtPct: 0.11
        });
        const e = evaluation.body;
        const p = prediction.body;
        const pi = p.predictions.prediction_interval_95;
        const finiteValues = [
          p.predictions.vickers_hardness_hv,
          p.predictions.approximate_rockwell_c_hrc,
          p.predictions.yield_strength_ys_mpa,
          p.predictions.ultimate_tensile_strength_uts_mpa,
          p.predictions.elongation_pct,
          pi.lower_hv,
          pi.upper_hv,
          pi.half_width_hv,
          e.inputs.ved_j_mm3,
          e.inputs.linear_heat_input_j_mm,
          e.thermal_kinetics.cooling_rate_ks,
          e.defect_indices.estimated_relative_density_pct,
          e.melt_pool.width_um,
          pinn.meltPool.widthUm,
          pinn.meltPool.peakTempC,
          pinn.meltPool.coolingRateKs,
          evaluateOodRisk(process.pinn, process.id).mahalanobisDistance
        ];
        expect(finiteValues.every(Number.isFinite), `${process.id}/${state.api} finite output`).toBe(true);
        expect(e.defect_indices.estimated_relative_density_pct).toBeGreaterThanOrEqual(0);
        expect(e.defect_indices.estimated_relative_density_pct).toBeLessThanOrEqual(100);
        expect(p.predictions.elongation_pct).toBeGreaterThanOrEqual(0);
        expect(p.predictions.elongation_pct).toBeLessThanOrEqual(40);
        expect(p.predictions.yield_strength_ys_mpa).toBeLessThanOrEqual(p.predictions.ultimate_tensile_strength_uts_mpa);
        expect(pi.lower_hv).toBeGreaterThanOrEqual(0);
        expect(pi.upper_hv).toBeGreaterThanOrEqual(pi.lower_hv);
      }
    }

    for (const boundary of PROCESS_BOUNDARY_CASES) {
      for (const corner of [boundary.low, boundary.high]) {
        const [evaluation, prediction] = await Promise.all([
          invoke(evaluateHandler, { process: boundary.process, ...corner, condition: 'hip' }),
          invoke(predictHandler, { process: boundary.process, ...corner, condition: 'hip' })
        ]);
        expect(evaluation.statusCode).toBe(200);
        expect(prediction.statusCode).toBe(200);
        const pi = prediction.body.predictions.prediction_interval_95;
        expect([
          evaluation.body.inputs.ved_j_mm3,
          evaluation.body.inputs.linear_heat_input_j_mm,
          evaluation.body.thermal_kinetics.cooling_rate_ks,
          evaluation.body.defect_indices.estimated_relative_density_pct,
          prediction.body.predictions.vickers_hardness_hv,
          prediction.body.predictions.yield_strength_ys_mpa,
          prediction.body.predictions.ultimate_tensile_strength_uts_mpa,
          prediction.body.predictions.elongation_pct,
          pi.lower_hv,
          pi.upper_hv,
          pi.half_width_hv
        ].every(Number.isFinite)).toBe(true);
        expect(pi.lower_hv).toBeGreaterThanOrEqual(0);
        expect(pi.upper_hv).toBeGreaterThanOrEqual(pi.lower_hv);
        expect(prediction.body.predictions.yield_strength_ys_mpa)
          .toBeLessThanOrEqual(prediction.body.predictions.ultimate_tensile_strength_uts_mpa);
      }
    }
  });

  it('reduces residual stress, martensite, and never lowers elongation after annealing or HIP', () => {
    for (const process of PROCESS_CASES.filter((item) => item.forward)) {
      const candidates = POST_STATES.map((state) => evaluateForwardTi64Candidate({
        ...process.forward!,
        processId: process.id as 'lpbf' | 'ded-laser' | 'waam',
        alloyId: 'ti64_gr5',
        postProcessing: state.forward,
        oxygenWtPct: 0.11,
        buildOrientationDeg: 0,
        scanRotationDeg: 67
      }));
      const asBuilt = candidates[0];
      for (const [index, post] of [[2, 'Annealed'], [3, 'HIP']] as const) {
        expect(candidates[index].residualStressMpa).toBeLessThan(asBuilt.residualStressMpa);
        expect(candidates[index].elongationPct).toBeGreaterThanOrEqual(asBuilt.elongationPct);
        const asBuiltPhases = computeTi64PhaseFractions(asBuilt.coolingRateKs, 'As-Built');
        const treatedPhases = computeTi64PhaseFractions(candidates[index].coolingRateKs, post);
        expect(treatedPhases.alphaPrimePct).toBeLessThan(asBuiltPhases.alphaPrimePct);
      }
    }
  });

  it('preserves oxygen strengthening/ductility trends, reuse limits, and Grade 23 ELI rejection at 0.13 wt.%', async () => {
    for (const process of PROCESS_CASES) {
      const lowOxygen = evaluateTi64Metallurgy({
        alloyId: 'ti64_eli',
        processId: process.id,
        coolingRateKs: process.id === 'binder-jetting' ? 0.08 : 1000,
        postProcessing: 'HIP',
        oxygenWtPct: 0.10
      });
      const highOxygen = evaluateTi64Metallurgy({
        alloyId: 'ti64_eli',
        processId: process.id,
        coolingRateKs: process.id === 'binder-jetting' ? 0.08 : 1000,
        postProcessing: 'HIP',
        oxygenWtPct: 0.20
      });
      expect(highOxygen.hallPetchYieldStrengthMpa).toBeGreaterThan(lowOxygen.hallPetchYieldStrengthMpa);
      expect(highOxygen.predictedUtsMpa).toBeGreaterThan(lowOxygen.predictedUtsMpa);
      expect(highOxygen.oxygen.ductilityMultiplier).toBeLessThan(lowOxygen.oxygen.ductilityMultiplier);

      const [lowPrediction, highPrediction, lowEvaluation, highEvaluation] = await Promise.all([
        invoke(predictHandler, { ...process.request, condition: 'hip', alloy: 'ti64_eli', oxygen: '0.10' }),
        invoke(predictHandler, { ...process.request, condition: 'hip', alloy: 'ti64_eli', oxygen: '0.20' }),
        invoke(evaluateHandler, { ...process.request, condition: 'hip', alloy: 'ti64_eli', oxygen: '0.10' }),
        invoke(evaluateHandler, { ...process.request, condition: 'hip', alloy: 'ti64_eli', oxygen: '0.20' })
      ]);
      expect(highPrediction.body.predictions.yield_strength_ys_mpa)
        .toBeGreaterThan(lowPrediction.body.predictions.yield_strength_ys_mpa);
      expect(highPrediction.body.predictions.ultimate_tensile_strength_uts_mpa)
        .toBeGreaterThan(lowPrediction.body.predictions.ultimate_tensile_strength_uts_mpa);
      expect(highPrediction.body.predictions.elongation_pct)
        .toBeLessThan(lowPrediction.body.predictions.elongation_pct);
      expect(highEvaluation.body.mechanical_properties.yield_strength_ys_mpa)
        .toBeGreaterThan(lowEvaluation.body.mechanical_properties.yield_strength_ys_mpa);
      expect(highEvaluation.body.mechanical_properties.ultimate_tensile_strength_uts_mpa)
        .toBeGreaterThan(lowEvaluation.body.mechanical_properties.ultimate_tensile_strength_uts_mpa);
      expect(highEvaluation.body.mechanical_properties.elongation_pct)
        .toBeLessThan(lowEvaluation.body.mechanical_properties.elongation_pct);

      const reuse = computeOxygenAndReuseEffects({
        alloyId: 'ti64_eli',
        processId: process.id,
        powderReuseCycles: 30
      });
      expect(Number.isFinite(reuse.effectiveOxygenWtPct)).toBe(true);
      expect(reuse.effectiveOxygenWtPct).toBeLessThanOrEqual(0.22);
    }

    const eliAtLimit = computeOxygenAndReuseEffects({ alloyId: 'ti64_eli', oxygenWtPct: 0.13 });
    expect(eliAtLimit.astmF3001OxygenPass).toBe(false);
    const evaluateAtLimit = await invoke(evaluateHandler, {
      ...PROCESS_CASES[0].request,
      condition: 'hip',
      alloy: 'ti64_eli',
      oxygen: '0.13'
    });
    const predictAtLimit = await invoke(predictHandler, {
      ...PROCESS_CASES[0].request,
      condition: 'hip',
      alloy: 'ti64_eli',
      oxygen: '0.13'
    });
    expect(evaluateAtLimit.body.qualification.guardrail_checklist.chemistry_verified).toBe(false);
    expect(evaluateAtLimit.body.qualification.is_qualified).toBe(false);
    expect(predictAtLimit.body.qualification.assessment).toBe('NON-COMPLIANT');
    expect(predictAtLimit.body.qualification.reason).toMatch(/oxygen|chemistry/i);
  });

  it('increases VED and peak temperature with power and keeps WAAM cooling orders below LPBF', async () => {
    const powerCorners = [
      { processId: 'lpbf', low: 120, high: 380, v: 960, h: 110, t: 40, T0: 200, db: 80 },
      { processId: 'ded-laser', low: 800, high: 2600, v: 15, h: 1200, t: 450, T0: 120, db: 1500 },
      { processId: 'waam', low: 1800, high: 3800, v: 8, h: 3500, t: 1500, T0: 120, db: 3000 }
    ];
    for (const corner of powerCorners) {
      const low = evaluateTi64Pinn({ ...corner, P: corner.low });
      const high = evaluateTi64Pinn({ ...corner, P: corner.high });
      expect(high.meltPool.peakTempC).toBeGreaterThan(low.meltPool.peakTempC);
      expect(corner.high / (corner.v * corner.h * corner.t)).toBeGreaterThan(corner.low / (corner.v * corner.h * corner.t));
    }

    const [lpbf, waam] = await Promise.all([
      invoke(evaluateHandler, PROCESS_CASES[0].request),
      invoke(evaluateHandler, PROCESS_CASES[2].request)
    ]);
    expect(lpbf.body.thermal_kinetics.cooling_rate_ks / waam.body.thermal_kinetics.cooling_rate_ks).toBeGreaterThanOrEqual(100);
  });

  it('uses honest sparse-cohort counts and widens WAAM and Binder Jetting intervals', async () => {
    const waam = evaluateOodRisk(PROCESS_CASES[2].pinn, 'waam');
    const binder = evaluateOodRisk(PROCESS_CASES[3].pinn, 'binder-jetting');
    expect(waam.studyCount).toBe(1);
    expect(binder.studyCount).toBe(0);
    expect(waam.piMultiplier).toBeGreaterThan(1);
    expect(binder.piMultiplier).toBeGreaterThan(1);

    for (const process of [PROCESS_CASES[2], PROCESS_CASES[3]]) {
      const response = await invoke(predictHandler, { ...process.request, condition: 'hip' });
      const pi = response.body.predictions.prediction_interval_95;
      expect(response.body.out_of_distribution.cohort_size).toBe(process.id === 'waam' ? 1 : 0);
      expect(pi.half_width_hv).toBeGreaterThan(20);
      expect(pi.empirical_coverage_pct).toBeNull();
      expect(pi.confidence_level).toMatch(/sparse|physics-prior/i);
      expect(response.body.out_of_distribution.warning).toMatch(/Physics-Prior|sparse/i);
    }
  });

  it('keeps the TypeScript regime classifier identical to the browser classifier at 100 sampled points', () => {
    const html = readFileSync(new URL('../process_windows_dashboard.html', import.meta.url), 'utf8');
    const normalizerStart = html.indexOf('function normalizeProcessId(');
    const start = html.indexOf('function normalizeCanonicalProcessId(');
    const end = html.indexOf('window.classifyProcessRegime = classifyProcessRegime;', start);
    expect(normalizerStart).toBeGreaterThanOrEqual(0);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const browserClassify = new Function('window',
      `${html.slice(normalizerStart, end)}; return classifyProcessRegime;`
    )({}) as typeof classifyProcessRegime;
    const processes = ['lpbf', 'l-ded', 'waam', 'binder-jetting'];
    const range = (seed: number, min: number, max: number) => {
      const value = Math.sin(seed * 12.9898) * 43758.5453;
      const unit = value - Math.floor(value);
      return min + unit * (max - min);
    };

    for (let i = 0; i < 100; i++) {
      const process = processes[i % processes.length];
      const params = {
        P: range(i + 1, 0, process === 'waam' ? 5000 : 3000),
        v: range(i + 2, 1, process === 'waam' ? 30 : 2500),
        h: range(i + 3, 10, process === 'waam' ? 6000 : 2000),
        t: range(i + 4, 5, process === 'waam' ? 2500 : 1000),
        T0: range(i + 5, 20, 600)
      };
      const metrics = i % 3 === 0
        ? { ved: range(i + 6, 0, 250), heatInput: range(i + 7, 0, 800) }
        : {};
      expect(browserClassify(process, params, metrics)).toEqual(classifyProcessRegime(process, params, metrics));
    }
  });
});
