/**
 * Automated Verification Suite for NIT Trichy AM Platform APIs
 * Tests input validation, scientific models, database stats, ML inference,
 * and Ti-6Al-4V AM Physics & ASTM F2924 Compliance Rules.
 */

const assert = require('assert');

// Mock request and response helpers
function createMockReqRes(method, query = {}, body = {}, headers = {}) {
  const req = { method, query, body, headers };
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(key, val) {
      this.headers[key] = val;
    },
    json(data) {
      this.body = data;
      return this;
    },
    end() {
      return this;
    }
  };
  return { req, res };
}

async function runTests() {
  console.log('🧪 Starting NIT Trichy AM Platform Automated API Verification Suite...\n');
  let passed = 0;
  let total = 0;

  async function test(name, fn) {
    total++;
    try {
      await fn();
      console.log(`  ✅ PASS: ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ❌ FAIL: ${name}`);
      console.error(`     Error: ${err.message}\n`);
    }
  }

  // Import handlers dynamically
  const evaluateHandler = (await import('../api/evaluate.js')).default;
  const meltpoolHandler = (await import('../api/meltpool.js')).default;
  const statsHandler = (await import('../api/stats.js')).default;
  const predictHandler = (await import('../api/predict.js')).default;
  const materialsHandler = (await import('../api/materials.js')).default;
  const papersHandler = (await import('../api/papers.js')).default;
  const scopusHandler = (await import('../api/scopus.js')).default;

  // 1. Evaluate API - Physical Input Validation
  await test('api/evaluate.js rejects invalid laser power (50000 W) with HTTP 400', async () => {
    const { req, res } = createMockReqRes('GET', { process: 'lpbf', power: '50000', speed: '960' });
    await evaluateHandler(req, res);
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.status, 'error');
    assert.strictEqual(res.body.code, 'INVALID_PHYSICAL_PARAMETER');
    assert(res.body.rejected_parameters.some(p => p.parameter === 'power'));
  });

  await test('api/evaluate.js accepts valid LPBF parameters and returns simulation_id', async () => {
    const { req, res } = createMockReqRes('GET', { process: 'lpbf', power: '280', speed: '960', hatch: '110', layer: '40', condition: 'hip' });
    await evaluateHandler(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.status, 'success');
    assert(res.body.simulation_id.startsWith('SIM-'));
    assert.strictEqual(res.body.qualification.component_class, 'Class 1');
    assert(res.body.qualification.assessment.includes('PASS') || res.body.qualification.assessment.includes('QUALIFIED'));
  });

  // 2. Meltpool API - Separate Scientific Models & Baseline Constants
  await test('api/meltpool.js calculates pure Rosenthal (1946) analytical model with aspect ratio 0.50', async () => {
    const { req, res } = createMockReqRes('GET', { model: 'rosenthal', power: '280', speed: '960', spot: '80' });
    await meltpoolHandler(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert(res.body.model_name.includes('Rosenthal (1946)'));
    assert.strictEqual(res.body.melt_pool.aspect_ratio, 0.5);
    assert.strictEqual(res.body.melt_pool.depth_um, Math.round(res.body.melt_pool.width_um * 0.5));
    assert.strictEqual(res.body.thermophysical_constants.density_kg_m3, 4430);
    assert.strictEqual(res.body.thermophysical_constants.specific_heat_j_kg_k, 670);
    assert.strictEqual(res.body.thermophysical_constants.thermal_conductivity_w_m_k, 21.9);
  });

  await test('api/meltpool.js calculates KU Leuven Coen (2022) hybrid model with normalized enthalpy', async () => {
    const { req, res } = createMockReqRes('GET', { model: 'coen', power: '280', speed: '960', spot: '80' });
    await meltpoolHandler(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert(res.body.model_name.includes('Coen et al. 2022'));
    assert(res.body.dimensionless_numbers.peclet_number_pe > 0);
    assert(res.body.dimensionless_numbers.normalized_enthalpy > 0);
  });

  await test('api/meltpool.js handles model=compare returning discrepancy and physical analysis', async () => {
    const { req, res } = createMockReqRes('GET', { model: 'compare', power: '350', speed: '800', spot: '80' });
    await meltpoolHandler(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert(res.body.comparison.rosenthal_1946);
    assert(res.body.comparison.coen_hybrid_2022);
    assert(res.body.comparison.pinn_surrogate);
    assert(Number.isFinite(res.body.comparison.depth_discrepancy_um));
  });

  await test('api/meltpool.js calculates PINN PDE thermal surrogate with verified monotonicity', async () => {
    const { req, res } = createMockReqRes('GET', { model: 'pinn', power: '280', speed: '960', spot: '80' });
    await meltpoolHandler(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert(res.body.model_name.includes('Physics-Informed Neural Network'));
    assert(res.body.melt_pool.width_um > 40);
    assert(res.body.melt_pool.depth_um > 20);
    assert.strictEqual(res.body.physics_audit.monotonicity_verified, true);
  });

  // 3. Stats API - Explicit Database Status
  await test('api/stats.js returns explicit database status without hardcoded fallback presentation', async () => {
    const { req, res } = createMockReqRes('GET');
    await statsHandler(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert(['connected', 'degraded', 'offline', 'unconfigured'].includes(res.body.service_health.database));
    assert.strictEqual(res.body.curated_benchmark_dataset.peer_reviewed_papers, 54);
    assert(res.body.curated_benchmark_dataset.experimental_alloy_variants === 289 || res.body.curated_benchmark_dataset.experimental_alloy_variants === 209);
  });

  // 4. Predict API - Machine Learning & Explainability
  await test('api/predict.js computes Super-Ensemble prediction with 95% prediction interval', async () => {
    const { req, res } = createMockReqRes('GET', { power: '280', speed: '960', hatch: '110', layer: '40', condition: 'hip', model: 'ensemble' });
    await predictHandler(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert(res.body.simulation_id.startsWith('ML-PRED-'));
    assert(Number.isFinite(res.body.predictions.vickers_hardness_hv));
    assert(res.body.predictions.prediction_interval_95.lower_hv < res.body.predictions.vickers_hardness_hv);
    assert(res.body.predictions.prediction_interval_95.upper_hv > res.body.predictions.vickers_hardness_hv);
    assert.strictEqual(res.body.metrics.training_papers_count, 54);
  });

  await test('api/predict.js generates SHAP feature attribution weights', async () => {
    const { req, res } = createMockReqRes('GET', { power: '280', speed: '960', hatch: '110', layer: '40', condition: 'hip' });
    await predictHandler(req, res);
    assert.strictEqual(res.statusCode, 200);
    const shap = res.body.explainability_shap.feature_attributions;
    assert(Number.isFinite(shap.power_w));
    assert(Number.isFinite(shap.speed_mms));
    assert(Number.isFinite(shap.material_state));
    assert(res.body.explainability_shap.primary_driving_feature);
  });

  await test('api/predict.js detects Out-of-Distribution (OOD) parameters and expands uncertainty interval', async () => {
    const { req, res } = createMockReqRes('GET', { power: '850', speed: '150', hatch: '300', layer: '120', condition: 'as_built' });
    await predictHandler(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.out_of_distribution.is_extrapolation, true);
    assert(res.body.out_of_distribution.ood_distance_score > 0.8);
    assert(res.body.predictions.prediction_interval_95.half_width_hv > 12);
  });

  // 5. Materials API - Standardized Specification & Baseline Thermophysical Constants
  await test('api/materials.js reports Grade 5 and Grade 23 ELI with validated baseline constants', async () => {
    const { req, res } = createMockReqRes('GET');
    await materialsHandler(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.total_variants, 209);
    assert.strictEqual(res.body.baseline_thermophysical_constants.density_kg_m3, 4430);
    assert.strictEqual(res.body.baseline_thermophysical_constants.specific_heat_capacity_j_kg_k, 670);
    assert.strictEqual(res.body.baseline_thermophysical_constants.thermal_conductivity_w_m_k, 21.9);
    assert.strictEqual(res.body.baseline_thermophysical_constants.solidus_temperature_c, 1604);
    assert.strictEqual(res.body.baseline_thermophysical_constants.liquidus_temperature_c, 1660);
    assert.strictEqual(res.body.baseline_thermophysical_constants.latent_heat_of_fusion_j_kg, 286000);
    assert.strictEqual(res.body.baseline_thermophysical_constants.effective_laser_absorptivity_conduction, 0.42);

    const gr5 = res.body.primary_alloys.find(a => a.id === 'ti64_gr5');
    assert(gr5);
    assert.strictEqual(gr5.beta_transus_c, 995);
    assert.strictEqual(gr5.chemistry_wt_pct.o.max, 0.20);

    const eli = res.body.primary_alloys.find(a => a.id === 'ti64_eli');
    assert(eli);
    assert.strictEqual(eli.beta_transus_c, 975);
    assert.strictEqual(eli.chemistry_wt_pct.o.max, 0.13);
  });

  // 6. Physics Rules - VED Processing Windows (Section 3)
  await test('api/evaluate.js categorizes LPBF regimes strictly per VED thresholds', async () => {
    // Ev < 40 J/mm³ -> Severe LOF
    let { req, res } = createMockReqRes('GET', { process: 'lpbf', power: '100', speed: '1500', hatch: '120', layer: '50' });
    await evaluateHandler(req, res);
    assert(res.body.defect_indices.regime.includes('Severe Lack-of-Fusion'));

    // 55 <= Ev <= 85 J/mm³ -> Optimal Conduction Window
    ({ req, res } = createMockReqRes('GET', { process: 'lpbf', power: '280', speed: '960', hatch: '110', layer: '40', condition: 'hip' }));
    await evaluateHandler(req, res);
    assert.strictEqual(res.body.defect_indices.regime, 'Optimal Conduction Window');
    assert.strictEqual(res.body.defect_indices.safe_processing_window, true);

    // Ev > 110 J/mm³ -> Severe Keyhole
    ({ req, res } = createMockReqRes('GET', { process: 'lpbf', power: '380', speed: '500', hatch: '80', layer: '30' }));
    await evaluateHandler(req, res);
    assert(res.body.defect_indices.regime.includes('Severe Keyhole'));
  });

  // 7. Compliance Rules - ASTM F2924 Guardrails & Ductility Warning (Section 4 & 5)
  await test('api/evaluate.js enforces ASTM F2924 guardrails: As-Built fails elongation, HIP passes', async () => {
    // As-built state fails elongation < 10%
    let { req, res } = createMockReqRes('GET', { process: 'lpbf', power: '280', speed: '960', hatch: '110', layer: '40', condition: 'as_built' });
    await evaluateHandler(req, res);
    assert.strictEqual(res.body.qualification.is_qualified, false);
    assert(res.body.qualification.assessment.includes('NON-COMPLIANT'));
    assert(res.body.qualification.assessment.includes('Ductility Failure'));
    assert(res.body.mechanical_properties.elongation_pct < 10.0);

    // HIP state satisfies all criteria
    ({ req, res } = createMockReqRes('GET', { process: 'lpbf', power: '280', speed: '960', hatch: '110', layer: '40', condition: 'hip' }));
    await evaluateHandler(req, res);
    assert.strictEqual(res.body.qualification.is_qualified, true);
    assert(res.body.qualification.assessment.includes('QUALIFIED'));
    assert(res.body.mechanical_properties.elongation_pct >= 10.0);
    assert(res.body.defect_indices.estimated_relative_density_pct >= 99.5);
  });

  // 8. Mechanical Rules - Tabor Scaling & ASTM E140 HRC Disclaimer (Section 3)
  await test('api/predict.js applies Tabor scaling and mandatory ASTM E140 HRC disclaimer', async () => {
    const { req, res } = createMockReqRes('GET', { power: '280', speed: '960', hatch: '110', layer: '40', condition: 'hip' });
    await predictHandler(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert(res.body.predictions.tabor_scaling.tabor_factor >= 2.95 && res.body.predictions.tabor_scaling.tabor_factor <= 3.15);
    assert(res.body.predictions.approximate_rockwell_c_hrc > 0);
    assert.strictEqual(res.body.predictions.hrc_disclaimer, '*approximate for Ti alloys via ASTM E140 steel reference');
  });

  await test('api/predict.js computes PINN model with Hall-Petch and autograd physics audit', async () => {
    const { req, res } = createMockReqRes('GET', { power: '280', speed: '960', hatch: '110', layer: '40', condition: 'hip', model: 'pinn' });
    await predictHandler(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert(res.body.model.includes('PINN'));
    assert(Number.isFinite(res.body.model_comparison.pinn_hv));
    assert(res.body.pinn_physics_audit.hall_petch_residual_mpa < 20);
    assert.strictEqual(res.body.pinn_physics_audit.monotonicity_verified, true);
  });

  // 9. Numerical Safety - Zero NaN / Infinity Tolerance (Section 6)
  await test('api/evaluate.js and api/meltpool.js guard against zero division without NaN or Infinity', async () => {
    const { req, res } = createMockReqRes('GET', { process: 'lpbf', power: '200', speed: '50', hatch: '20', layer: '10', spot: '20' });
    await evaluateHandler(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert(!Number.isNaN(res.body.inputs.ved_j_mm3));
    assert(Number.isFinite(res.body.inputs.ved_j_mm3));
    assert(!Number.isNaN(res.body.melt_pool.width_um));
    assert(Number.isFinite(res.body.melt_pool.width_um));
  });

  // 10. Calibrated Multi-Process Literature Alignment (LPBF, L-DED, WAAM, Binder Jetting)
  await test('api/predict.js returns calibrated validation_matrix_summary and bounded predictions across all 4 processes', async () => {
    const cases = [
      { process: 'lpbf', power: '280', speed: '960', hatch: '110', layer: '40', condition: 'hip' },
      { process: 'ded-laser', power: '1600', speed: '15', hatch: '1200', layer: '450', condition: 'as_built' },
      { process: 'waam', power: '2400', speed: '8', hatch: '3500', layer: '1500', condition: 'hip' },
      { process: 'binder-jetting', power: '120', speed: '300', hatch: '80', layer: '100', condition: 'hip' }
    ];
    for (const q of cases) {
      const { req, res } = createMockReqRes('GET', q);
      await predictHandler(req, res);
      assert.strictEqual(res.statusCode, 200);
      assert(Number.isFinite(res.body.predictions.vickers_hardness_hv));
      assert(Number.isFinite(res.body.predictions.yield_strength_ys_mpa));
      assert(res.body.validation_matrix_summary && res.body.validation_matrix_summary.hardness_hv);
      const cell = res.body.validation_matrix_summary.hardness_hv;
      if (q.process === 'lpbf' || q.process === 'ded-laser') {
        assert.strictEqual(cell.validationType, 'lopo_cv');
        assert(cell.accuracyPct > 90);
      } else {
        assert.strictEqual(cell.validationType, 'physics_prior_only');
        assert.strictEqual(cell.accuracyPct, null);
      }
    }
  });

  // 11. Security Hardening Checks (Filter Enum, Error Sanitization, Security Headers)
  await test('api/papers.js rejects unallowlisted process filter payloads with HTTP 400', async () => {
    const { req, res } = createMockReqRes('GET', { process: 'lpbf),or=(am_process.eq.secret' });
    await papersHandler(req, res);
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.body.code, 'INVALID_PROCESS_FILTER');
  });

  await test('api/*.js sanitizes HTTP 500 error responses without leaking internal error strings', async () => {
    const { res } = createMockReqRes('GET');
    const throwingReq = {
      method: 'GET',
      headers: {},
      get query() {
        throw new Error('SECRET_INTERNAL_STACK_PATH_DO_NOT_LEAK');
      }
    };
    const prevErr = console.error;
    console.error = () => {};
    try {
      await papersHandler(throwingReq, res);
    } finally {
      console.error = prevErr;
    }
    assert.strictEqual(res.statusCode, 500);
    assert.strictEqual(res.body.code, 'INTERNAL_ERROR');
    assert(!String(res.body.message).includes('SECRET_INTERNAL_STACK_PATH'));
    assert.strictEqual(res.body.message, 'An unexpected internal error occurred.');
  });

  await test('api/_shared.js enforces CSP, Referrer-Policy, and strict origin allowlist', async () => {
    const { req: okReq, res: okRes } = createMockReqRes('GET', {}, {}, { origin: 'https://nit-titanium-am-platform.vercel.app' });
    await materialsHandler(okReq, okRes);
    assert.strictEqual(okRes.headers['Access-Control-Allow-Origin'], 'https://nit-titanium-am-platform.vercel.app');
    assert(okRes.headers['Content-Security-Policy'] && okRes.headers['Content-Security-Policy'].includes("object-src 'none'"));

    const { req: badReq, res: badRes } = createMockReqRes('GET', {}, {}, { origin: 'https://evil-attacker.example' });
    await materialsHandler(badReq, badRes);
    assert.strictEqual(badRes.headers['Access-Control-Allow-Origin'], undefined);

    const { req: scopusReq, res: scopusRes } = createMockReqRes('GET', { query: 'Ti-6Al-4V' });
    await scopusHandler(scopusReq, scopusRes);
    assert(scopusRes.statusCode === 503 || scopusRes.statusCode === 200);
  });

  await test('api/scopus.js maps authorization, quota, timeout, and network failures to safe JSON errors', async () => {
    const originalFetch = global.fetch;
    const originalApiKey = process.env.SCOPUS_API_KEY;
    process.env.SCOPUS_API_KEY = 'test-only-scopus-key';
    const statuses = [
      [401, 'SCOPUS_UNAUTHORIZED'],
      [403, 'SCOPUS_FORBIDDEN'],
      [429, 'QUOTA_EXCEEDED']
    ];
    try {
      for (const [status, code] of statuses) {
        global.fetch = async () => ({
          ok: false,
          status,
          headers: { get: () => null }
        });
        const { req, res } = createMockReqRes('GET', { query: 'Ti-6Al-4V' });
        await scopusHandler(req, res);
        assert.strictEqual(res.statusCode, status);
        assert.strictEqual(res.body.code, code);
        assert.strictEqual(typeof res.body.message, 'string');
        assert(res.body.message.length > 10);
        assert(!JSON.stringify(res.body).includes(process.env.SCOPUS_API_KEY));
      }

      global.fetch = async () => {
        const error = new Error('timeout details');
        error.name = 'AbortError';
        throw error;
      };
      let timeout = createMockReqRes('GET', { query: 'Ti-6Al-4V' });
      await scopusHandler(timeout.req, timeout.res);
      assert.strictEqual(timeout.res.statusCode, 504);
      assert.strictEqual(timeout.res.body.code, 'UPSTREAM_TIMEOUT');

      global.fetch = async () => { throw new TypeError('private network detail'); };
      const network = createMockReqRes('GET', { query: 'Ti-6Al-4V' });
      await scopusHandler(network.req, network.res);
      assert.strictEqual(network.res.statusCode, 502);
      assert.strictEqual(network.res.body.code, 'SCOPUS_UNAVAILABLE');
      assert(!JSON.stringify(network.res.body).includes('private network detail'));
    } finally {
      global.fetch = originalFetch;
      if (originalApiKey === undefined) delete process.env.SCOPUS_API_KEY;
      else process.env.SCOPUS_API_KEY = originalApiKey;
    }
  });

  await test('dashboard HTML removes hardcoded Supabase keys and pins occt-import-js SHA-256 integrity', async () => {
    const fs = require('fs');
    const path = require('path');
    const html = fs.readFileSync(path.join(process.cwd(), 'process_windows_dashboard.html'), 'utf8');
    assert(!html.includes('SUPABASE_CLOUD_KEY'));
    assert(!html.includes('SUPABASE_CLOUD_URL'));
    assert(html.includes('626b2d27e29f079d43e2d30e035a11779dc28208df373bf4cc90e6321e559df5'));
    assert(html.includes('08201564f0954a19d55f289226c85bbe909a9f1762d5cf4c44ee626d83d8cbee'));
  });

  const pct = total > 0 ? ((passed / total) * 100).toFixed(1) : '0.0';
  console.log(`\n📊 Verification Summary: ${passed} / ${total} tests passed (${pct}% success rate).\n`);
  if (total === 0 || passed !== total) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
