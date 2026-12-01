/**
 * Cached chart theme token reader for SVG & Canvas graph renderers.
 * Reads computed CSS `--chart-*` variables at most once per theme switch so
 * continuous slider drags and interactive orbits incur zero `getComputedStyle` layout reads.
 */

export type ThemeMode = 'dark' | 'light';

export interface ChartThemeTokens {
  theme: ThemeMode;
  isLight: boolean;
  bg: string;
  panel: string;
  border: string;
  axis: string;
  tick: string;
  text: string;
  textMuted: string;
  secondary: string;
  grid: string;
  halo: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipText: string;
  cyan: string;
  emerald: string;
  amber: string;
  red: string;
  violet: string;
  active: string;
  zoneOptimal: string;
  zoneTransition: string;
  zoneLof: string;
  zoneKeyhole: string;
  zoneBalling: string;
  zoneOod: string;
  axisWidth: number;
  gridWidth: number;
  curveWidth: number;
  thresholdWidth: number;
  markerStroke: number;
  cardBg: string;
  borderSubtle: string;
}

const DARK_DEFAULTS: ChartThemeTokens = Object.freeze({
  theme: 'dark',
  isLight: false,
  bg: '#070b14',
  panel: '#0f172a',
  border: 'rgba(148, 163, 184, 0.32)',
  axis: '#e2e8f0',
  tick: '#cbd5e1',
  text: '#f8fafc',
  textMuted: '#cbd5e1',
  secondary: '#cbd5e1',
  grid: 'rgba(148, 163, 184, 0.28)',
  halo: '#070b14',
  tooltipBg: 'rgba(11, 18, 32, 0.96)',
  tooltipBorder: 'rgba(148, 163, 184, 0.45)',
  tooltipText: '#f8fafc',
  cyan: '#22d3ee',
  emerald: '#34d399',
  amber: '#fbbf24',
  red: '#fb7185',
  violet: '#a78bfa',
  active: '#ffffff',
  zoneOptimal: '#34d399',
  zoneTransition: '#fbbf24',
  zoneLof: '#fb923c',
  zoneKeyhole: '#fb7185',
  zoneBalling: '#facc15',
  zoneOod: '#60a5fa',
  axisWidth: 2.25,
  gridWidth: 1.25,
  curveWidth: 3.25,
  thresholdWidth: 2.5,
  markerStroke: 2.25,
  cardBg: '#0f172a',
  borderSubtle: 'rgba(148, 163, 184, 0.32)'
});

const LIGHT_DEFAULTS: ChartThemeTokens = Object.freeze({
  theme: 'light',
  isLight: true,
  bg: '#ffffff',
  panel: '#f8fafc',
  border: 'rgba(15, 23, 42, 0.24)',
  axis: '#0f172a',
  tick: '#1e293b',
  text: '#020617',
  textMuted: '#334155',
  secondary: '#334155',
  grid: 'rgba(15, 23, 42, 0.18)',
  halo: '#ffffff',
  tooltipBg: 'rgba(255, 255, 255, 0.98)',
  tooltipBorder: 'rgba(15, 23, 42, 0.35)',
  tooltipText: '#020617',
  cyan: '#0369a1',
  emerald: '#047857',
  amber: '#b45309',
  red: '#be123c',
  violet: '#6d28d9',
  active: '#020617',
  zoneOptimal: '#047857',
  zoneTransition: '#b45309',
  zoneLof: '#c2410c',
  zoneKeyhole: '#be123c',
  zoneBalling: '#a16207',
  zoneOod: '#1d4ed8',
  axisWidth: 2.25,
  gridWidth: 1.25,
  curveWidth: 3.25,
  thresholdWidth: 2.5,
  markerStroke: 2.25,
  cardBg: '#f8fafc',
  borderSubtle: 'rgba(15, 23, 42, 0.24)'
});

let cachedThemeKey: string | null = null;
let cachedTokens: ChartThemeTokens | null = null;

function parseCssPx(raw: string, fallback: number): number {
  const n = parseFloat(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function invalidateChartThemeCache(): void {
  cachedThemeKey = null;
  cachedTokens = null;
}

export function detectActiveTheme(): ThemeMode {
  if (typeof document === 'undefined' || !document.documentElement) return 'dark';
  const root = document.documentElement;
  const attr = (root.getAttribute('data-theme') || '').toLowerCase();
  if (attr === 'light' || root.classList.contains('light')) return 'light';
  return 'dark';
}

export function getChartThemeTokens(forceRefresh = false): ChartThemeTokens {
  const mode = detectActiveTheme();
  const base = mode === 'light' ? LIGHT_DEFAULTS : DARK_DEFAULTS;

  if (!forceRefresh && cachedTokens && cachedThemeKey === mode) {
    return cachedTokens;
  }

  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function' || typeof document === 'undefined') {
    cachedThemeKey = mode;
    cachedTokens = base;
    return base;
  }

  try {
    const cs = getComputedStyle(document.documentElement);
    const read = (name: string, fb: string) => {
      const v = cs.getPropertyValue(name).trim();
      return v || fb;
    };
    const tokens: ChartThemeTokens = Object.freeze({
      theme: mode,
      isLight: mode === 'light',
      bg: read('--chart-bg', base.bg),
      panel: read('--chart-panel', base.panel),
      border: read('--chart-border', base.border),
      axis: read('--chart-axis', base.axis),
      tick: read('--chart-tick', base.tick),
      text: read('--chart-text', base.text),
      textMuted: read('--chart-text-muted', base.textMuted),
      secondary: read('--chart-secondary', base.secondary),
      grid: read('--chart-grid', base.grid),
      halo: read('--chart-text-halo', base.halo),
      tooltipBg: read('--chart-tooltip-bg', base.tooltipBg),
      tooltipBorder: read('--chart-tooltip-border', base.tooltipBorder),
      tooltipText: read('--chart-tooltip-text', base.tooltipText),
      cyan: read('--chart-cyan', base.cyan),
      emerald: read('--chart-emerald', base.emerald),
      amber: read('--chart-amber', base.amber),
      red: read('--chart-red', base.red),
      violet: read('--chart-violet', base.violet),
      active: read('--chart-active', base.active),
      zoneOptimal: read('--chart-zone-optimal', base.zoneOptimal),
      zoneTransition: read('--chart-zone-transition', base.zoneTransition),
      zoneLof: read('--chart-zone-lof', base.zoneLof),
      zoneKeyhole: read('--chart-zone-keyhole', base.zoneKeyhole),
      zoneBalling: read('--chart-zone-balling', base.zoneBalling),
      zoneOod: read('--chart-zone-ood', base.zoneOod),
      axisWidth: parseCssPx(read('--chart-axis-width', String(base.axisWidth)), base.axisWidth),
      gridWidth: parseCssPx(read('--chart-grid-width', String(base.gridWidth)), base.gridWidth),
      curveWidth: parseCssPx(read('--chart-curve-width', String(base.curveWidth)), base.curveWidth),
      thresholdWidth: parseCssPx(read('--chart-threshold-width', String(base.thresholdWidth)), base.thresholdWidth),
      markerStroke: parseCssPx(read('--chart-marker-stroke', String(base.markerStroke)), base.markerStroke),
      cardBg: read('--chart-panel', base.cardBg),
      borderSubtle: read('--chart-border', base.borderSubtle)
    });
    cachedThemeKey = mode;
    cachedTokens = tokens;
    return tokens;
  } catch {
    cachedThemeKey = mode;
    cachedTokens = base;
    return base;
  }
}
