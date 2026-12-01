/**
 * Shared TypeScript physics, metallurgy, OOD, regime, and inverse solver bundle
 * compiled via esbuild into js/ti64-solvers.js for zero-duplication browser use.
 */
export { THERMOPHYSICAL_BASELINE, VED_PROCESSING_WINDOWS } from '../config/platform-constants';
export { classifyProcessRegime } from './regime-classifier';
export { computeComparison } from './baseline-comparison';
export { evaluateOodRisk } from './ood-detector';
export {
  evaluateTi64Metallurgy,
  computeOxygenAndReuseEffects,
  computeAlphaLathKinetics,
  normalizePostProcessing,
  normalizeBuildOrientation
} from './ti64-metallurgy';
export { evaluateTi64Pinn, computePinnProcessGradients } from './ti64-pinn';
export { evaluateForwardTi64Candidate, solveInverseTi64Recipes } from './inverse-solver';
export { computeSpecimenStressField, evaluateLocalResidualStressMpa } from './specimen-stress-solver';
export {
  DEFECT_PROCESS_SPECS,
  normalizeDefectProcessKey,
  normalizeDefectRegimeForProcess,
  deriveBinderJettingSinterPoint,
  computeEdgeAwareCalloutBox,
  sanitizeDefectProofUrl,
  filterDefectProofPapers
} from './defect-window-defects';
export {
  getChartThemeTokens,
  invalidateChartThemeCache,
  detectActiveTheme,
  type ChartThemeTokens,
  type ThemeMode
} from './chart-theme';
