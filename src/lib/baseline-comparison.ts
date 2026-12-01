import type { RegimeCode } from './regime-classifier';

export interface ComparisonMetrics {
  ved: number;
  meltPoolWidth: number;
  meltPoolDepth: number;
  meltPoolLength: number;
  aspectRatio: number;
  coolingRate: number;
  defectRegime: RegimeCode;
  isOOD: boolean;
}

export interface MetricDelta {
  abs: number;
  pct: number | null;
  direction: 'up' | 'down' | 'flat';
}

export type ComparisonMetricKey = Exclude<keyof ComparisonMetrics, 'defectRegime' | 'isOOD'>;

export interface BaselineComparison {
  deltas: Record<ComparisonMetricKey, MetricDelta>;
  regimeTransition: {
    changed: boolean;
    from: RegimeCode;
    to: RegimeCode;
  };
  oodMismatch: boolean;
}

const METRIC_KEYS: readonly ComparisonMetricKey[] = [
  'ved',
  'meltPoolWidth',
  'meltPoolDepth',
  'meltPoolLength',
  'aspectRatio',
  'coolingRate'
];

export function computeComparison(
  currentMetrics: ComparisonMetrics,
  baselineMetrics: ComparisonMetrics
): BaselineComparison {
  const deltas = {} as Record<ComparisonMetricKey, MetricDelta>;

  for (const key of METRIC_KEYS) {
    const current = currentMetrics[key];
    const baseline = baselineMetrics[key];
    const abs = current - baseline;
    deltas[key] = {
      abs,
      pct: Math.abs(baseline) < 1e-6 ? null : (abs / baseline) * 100,
      direction: abs > 0 ? 'up' : abs < 0 ? 'down' : 'flat'
    };
  }

  return {
    deltas,
    regimeTransition: {
      changed: currentMetrics.defectRegime !== baselineMetrics.defectRegime,
      from: baselineMetrics.defectRegime,
      to: currentMetrics.defectRegime
    },
    oodMismatch: currentMetrics.isOOD !== baselineMetrics.isOOD
  };
}
