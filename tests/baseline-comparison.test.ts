import { describe, expect, it } from 'vitest';
import { computeComparison, type ComparisonMetrics } from '../src/lib/baseline-comparison';

const metrics = (overrides: Partial<ComparisonMetrics> = {}): ComparisonMetrics => ({
  ved: 60,
  meltPoolWidth: 140,
  meltPoolDepth: 80,
  meltPoolLength: 320,
  aspectRatio: 80 / 140,
  coolingRate: 1e6,
  defectRegime: 'conduction',
  isOOD: false,
  ...overrides
});

describe('computeComparison', () => {
  it('returns null percent change for zero and near-zero baselines', () => {
    const result = computeComparison(
      metrics({ ved: 10, aspectRatio: 1 }),
      metrics({ ved: 0, aspectRatio: 1e-7 })
    );

    expect(result.deltas.ved).toEqual({ abs: 10, pct: null, direction: 'up' });
    expect(result.deltas.aspectRatio.pct).toBeNull();
  });

  it('reports the direction and percent change for numeric metrics', () => {
    const result = computeComparison(metrics({ ved: 66, meltPoolWidth: 120 }), metrics({ ved: 60 }));

    expect(result.deltas.ved).toEqual({ abs: 6, pct: 10, direction: 'up' });
    expect(result.deltas.meltPoolWidth).toEqual({
      abs: -20,
      pct: (-20 / 140) * 100,
      direction: 'down'
    });
    expect(result.deltas.coolingRate.direction).toBe('flat');
  });

  it('tracks regime transitions and OOD mismatches', () => {
    const result = computeComparison(
      metrics({ defectRegime: 'conduction', isOOD: true }),
      metrics({ defectRegime: 'lof', isOOD: false })
    );

    expect(result.regimeTransition).toEqual({
      changed: true,
      from: 'lof',
      to: 'conduction'
    });
    expect(result.oodMismatch).toBe(true);
  });
});
