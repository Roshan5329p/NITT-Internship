import { describe, expect, it } from 'vitest';
import {
  parseUrlDashboardState,
  serializeDashboardStateToQuery,
  type DashboardUrlState
} from '../src/hooks/useUrlStateSync';

describe('baseline URL state', () => {
  it('hydrates four-parameter baseline links with current beam and preheat settings', () => {
    const state = parseUrlDashboardState('?P=280&v=1200&h=100&t=30&db=90&T0=250&base=260,1100,95,35');

    expect(state.base).toEqual({ P: 260, v: 1100, h: 95, t: 35, db: 90, T0: 250 });
  });

  it('round-trips full baseline parameters and omits invalid baselines', () => {
    const state = parseUrlDashboardState('?P=280&v=960&h=110&t=40&db=80&T0=200&base=260,1100,95,35,90,250');
    const query = serializeDashboardStateToQuery(state);

    expect(parseUrlDashboardState(query).base).toEqual(state.base);
    expect(parseUrlDashboardState('?base=99999,1100,95,35').base).toBeNull();

    const stateWithoutBaseline: DashboardUrlState = { ...state, base: null };
    expect(serializeDashboardStateToQuery(stateWithoutBaseline)).not.toContain('base=');
  });
});
