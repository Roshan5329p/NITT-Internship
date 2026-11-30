/**
 * Structured Defect Process Window geometry, zone-to-defect metadata, edge-aware
 * SVG callout placement, and Scopus proof paper filtering across all 4 AM processes:
 * LPBF, L-DED, WAAM, and Binder Jetting.
 *
 * Parity guarantee: Zone IDs and boundaries align strictly with `classifyProcessRegime()`
 * in `src/lib/regime-classifier.ts`.
 */
import { normalizeCanonicalProcessId, type CanonicalProcessId, type RegimeCode } from './regime-classifier';

export type DefectProcessKey = 'lpbf' | 'ded-laser' | 'waam' | 'binder-jetting';
export type DefectLayer = 'all' | 'porosity' | 'cracks' | 'surface';

export interface DefectZoneSpec {
  id: RegimeCode;
  label: string;
  shortTitle: string;
  severity: 'optimal' | 'warning' | 'danger';
  regimeAliases: readonly string[];
  summaryPills: readonly string[];
  porosity: string;
  cracks: string;
  surface: string;
  hipStatus: string;
  layerTags: readonly Exclude<DefectLayer, 'all'>[];
}

export interface DefectProcessAxisSpec {
  processId: DefectProcessKey;
  canonicalId: CanonicalProcessId;
  paperProcessLabel: 'LPBF' | 'L-DED' | 'WAAM' | 'Binder Jetting';
  title: string;
  subtitle: string;
  xLabel: string;
  yLabel: string;
  xUnit: string;
  yUnit: string;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  xTicks: readonly number[];
  yTicks: readonly number[];
  zones: readonly DefectZoneSpec[];
}

export interface EdgeCalloutInput {
  cx: number;
  cy: number;
  viewBoxW?: number;
  viewBoxH?: number;
  boxW?: number;
  boxH?: number;
  pad?: number;
  offset?: number;
}

export interface EdgeCalloutBox {
  x: number;
  y: number;
  boxW: number;
  boxH: number;
  anchorSide: 'right' | 'left';
  verticalSide: 'top' | 'bottom';
  leaderX1: number;
  leaderY1: number;
  leaderX2: number;
  leaderY2: number;
}

export interface DefectProofPaperLike {
  id?: string;
  author?: string;
  authors?: string;
  title?: string;
  year?: number | string;
  process?: string;
  am_process?: string;
  topic?: string;
  journal?: string;
  doi?: string;
  doiUrl?: string | null;
  scopusUrl?: string | null;
  oaUrl?: string | null;
  citedByCount?: number | null;
  defect_mechanism_proof?: boolean;
  defectRegimes?: readonly string[];
  defectTags?: readonly string[];
  desc?: string;
}

export function normalizeDefectProcessKey(raw?: string | null): DefectProcessKey {
  const canonical = normalizeCanonicalProcessId(raw);
  if (canonical === 'waam') return 'waam';
  if (canonical === 'lded') return 'ded-laser';
  if (canonical === 'binder_jetting') return 'binder-jetting';
  return 'lpbf';
}

export function normalizeDefectRegimeForProcess(
  processIdInput: string | null | undefined,
  rawRegimeCode: string | null | undefined,
  metrics?: { heatInputJmm?: number | null; v?: number | null; lwRatio?: number | null }
): RegimeCode {
  const proc = normalizeDefectProcessKey(processIdInput);
  const code = String(rawRegimeCode || '').toLowerCase().trim();

  if (proc === 'binder-jetting') {
    if (code === 'under_sinter' || code === 'under_sintered' || code === 'lof' || code === 'cold') {
      return 'under_sinter';
    }
    if (code === 'over_sinter' || code === 'over_sintered' || code === 'overheating' || code === 'keyhole') {
      return 'over_sinter';
    }
    return 'sintering';
  }

  if (proc === 'waam') {
    if (code === 'lof' || code === 'transition_lof' || code === 'cold') return 'lof';
    if (code === 'overheating' || code === 'excessive_hi' || code === 'keyhole') return 'overheating';
    if (metrics && Number.isFinite(Number(metrics.heatInputJmm))) {
      const hi = Number(metrics.heatInputJmm);
      if (hi < 120) return 'lof';
      if (hi > 600) return 'overheating';
    }
    return 'conduction';
  }

  if (proc === 'ded-laser') {
    if (code === 'lof' || code === 'transition_lof' || code === 'cold') return 'lof';
    if (code === 'keyhole' || code === 'overheating' || code === 'transition') return 'keyhole';
    return 'conduction';
  }

  // LPBF
  if (code === 'balling') return 'balling';
  if (
    metrics &&
    Number.isFinite(Number(metrics.v)) &&
    Number(metrics.v) > 1650 &&
    (!Number.isFinite(Number(metrics.lwRatio)) || Number(metrics.lwRatio) > Math.PI * 0.92)
  ) {
    if (code === 'lof' || code === 'transition_lof' || code === 'conduction') return 'balling';
  }
  if (code === 'lof' || code === 'transition_lof' || code === 'cold') return 'lof';
  if (code === 'transition') return 'transition';
  if (code === 'keyhole' || code === 'overheating') return 'keyhole';
  return 'conduction';
}

export const DEFECT_PROCESS_SPECS: Readonly<Record<DefectProcessKey, DefectProcessAxisSpec>> = Object.freeze({
  lpbf: {
    processId: 'lpbf',
    canonicalId: 'lpbf',
    paperProcessLabel: 'LPBF',
    title: 'Ti-6Al-4V LPBF Defect Process Window (VED & Enthalpy ΔH/hs)',
    subtitle: 'Eagar–Tsai & King Normalized Enthalpy Isolines · Click any zone to inspect defect morphology & Scopus proof',
    xLabel: 'Scan Speed v [mm/s]',
    yLabel: 'Laser Power P [W]',
    xUnit: 'mm/s',
    yUnit: 'W',
    xMin: 200,
    xMax: 2500,
    yMin: 50,
    yMax: 500,
    xTicks: [400, 800, 1200, 1650, 2100, 2500],
    yTicks: [50, 150, 250, 350, 450, 500],
    zones: [
      {
        id: 'lof',
        label: 'Lack of Fusion',
        shortTitle: 'Lack of Fusion',
        severity: 'danger',
        regimeAliases: ['lof', 'transition_lof', 'cold'],
        summaryPills: ['Jagged Interlayer Voids', 'Unmelted Powder', 'Z-Delamination'],
        porosity: 'Sharp jagged crescent LoF voids (50–300 µm) with unmelted Ti-6Al-4V powder; shallow d/t < 1.35',
        cracks: 'Interlayer Z-delamination & notch-driven fatigue crack initiation along unmelted hatch seams',
        surface: 'Rough step-down ridges, open surface crevices, and partial layer bridging defects',
        hipStatus: 'HIP: Limited on Oxidised LoF',
        layerTags: ['porosity', 'cracks', 'surface']
      },
      {
        id: 'balling',
        label: 'Balling Sub-Zone (v > 1650 mm/s, L/w > π)',
        shortTitle: 'Balling',
        severity: 'warning',
        regimeAliases: ['balling', 'lof'],
        summaryPills: ['Beaded Tracks', 'Recoater Strikes'],
        porosity: 'Sub-bead wetting pockets & inter-balling cavities beneath Plateau–Rayleigh segmented droplets',
        cracks: 'Micro-fissures from local thermo-mechanical recoater blade impact on raised melt beads',
        surface: 'Beaded discontinuous melt tracks (L/w > π) & recoater blade strike / powder wipe-out',
        hipStatus: 'HIP: Cannot Fix Surface Balling',
        layerTags: ['surface', 'porosity', 'cracks']
      },
      {
        id: 'conduction',
        label: 'Optimal Conduction',
        shortTitle: 'Optimal Conduction',
        severity: 'optimal',
        regimeAliases: ['conduction', 'transition'],
        summaryPills: ['>99.8% Density', 'Balanced Marangoni Flow'],
        porosity: 'Near-zero internal porosity (<0.2%; isolated sub-10 µm gas micropores only)',
        cracks: 'Residual α′ thermal tension controlled below cracking threshold; dense metallurgical bonding',
        surface: 'Smooth parabolic tracks (d/w < 0.60, L/w ≤ π) with low spatter & clean hatch overlap',
        hipStatus: 'HIP: Optional (Closes Micro-Voids)',
        layerTags: ['porosity', 'cracks', 'surface']
      },
      {
        id: 'transition',
        label: 'Transition Band',
        shortTitle: 'Transition',
        severity: 'warning',
        regimeAliases: ['transition', 'keyhole'],
        summaryPills: ['Shallow U-Depression', 'Mild Al Loss'],
        porosity: 'Sparse sub-40 µm micro-pores at transition fluctuations (5.5 ≤ ΔH/hs < 7.0)',
        cracks: 'Elevated prior-β thermal gradient raising α′ martensitic residual tensile stress',
        surface: 'Shallow U-shaped vapor depression ripples & selective Al vaporization (~0.2–0.4 wt%)',
        hipStatus: 'HIP: Closes Isolated Micro-Pores',
        layerTags: ['porosity', 'surface', 'cracks']
      },
      {
        id: 'keyhole',
        label: 'Keyhole Regime',
        shortTitle: 'Keyhole',
        severity: 'danger',
        regimeAliases: ['keyhole', 'hip_closure'],
        summaryPills: ['Spherical Root Pores', 'Spatter/Denudation', 'Al Loss', "α' Stress Cracks"],
        porosity: 'Deep spherical root keyhole pores (30–250 µm) pinched off at vapor cavity tip + HIP closure benchmark',
        cracks: "High cooling thermal stress & α' martensite cracking + macro part warping/support tearing",
        surface: 'Heavy laser plume spatter ejecta, adjacent track powder denudation, and selective Al evaporation',
        hipStatus: 'HIP: Closes Internal Keyhole',
        layerTags: ['porosity', 'cracks', 'surface']
      }
    ]
  },

  'ded-laser': {
    processId: 'ded-laser',
    canonicalId: 'lded',
    paperProcessLabel: 'L-DED',
    title: 'Ti-6Al-4V L-DED Defect Process Window (HI = P/v Isolines)',
    subtitle: 'Laser Directed Energy Deposition · Linear Heat Input (75 & 240 J/mm) & Dilution Boundaries',
    xLabel: 'Scan Speed v [mm/s]',
    yLabel: 'Laser Power P [W]',
    xUnit: 'mm/s',
    yUnit: 'W',
    xMin: 2,
    xMax: 30,
    yMin: 300,
    yMax: 3500,
    xTicks: [4, 8, 12, 16, 20, 25, 30],
    yTicks: [300, 1000, 1800, 2600, 3500],
    zones: [
      {
        id: 'lof',
        label: 'Lack of Fusion / Low Dilution',
        shortTitle: 'Lack of Fusion / Low Dilution',
        severity: 'danger',
        regimeAliases: ['lof', 'transition_lof', 'cold'],
        summaryPills: ['Inter-Track Voids', 'Unmelted Powder', 'Baseplate Peel-Off'],
        porosity: 'Elongated inter-track LoF tunnels & trapped unmelted blown powder (HI < 75 J/mm)',
        cracks: 'Interlayer delamination & baseplate corner peel-off from weak substrate dilution (<15%)',
        surface: 'Convex poor-wetting beads, pinch-off undercuts, and rough clad stepped walls',
        hipStatus: 'HIP: Limited on Inter-Track LoF',
        layerTags: ['porosity', 'cracks', 'surface']
      },
      {
        id: 'conduction',
        label: 'Optimal Deposition',
        shortTitle: 'Optimal Deposition',
        severity: 'optimal',
        regimeAliases: ['conduction', 'transition'],
        summaryPills: ['Controlled Dilution', 'Dense Tracks'],
        porosity: 'Dense clad tracks (>99.5% density) with 75–240 J/mm HI and balanced powder catchment',
        cracks: 'Zero delamination; low interlaminar notch density and controlled HAZ thermal cycling',
        surface: 'Uniform bead crown height, stable lateral step-over tie-in, and minimal spatter adhesion',
        hipStatus: 'HIP: Optional (Fatigue Boost)',
        layerTags: ['porosity', 'cracks', 'surface']
      },
      {
        id: 'keyhole',
        label: 'Keyhole / Over-Dilution',
        shortTitle: 'Keyhole / Over-Dilution',
        severity: 'danger',
        regimeAliases: ['keyhole', 'overheating'],
        summaryPills: ['Root Vapour/Gas Pores', 'Macro-Warping', 'Cold Cracking', 'Coarse HAZ'],
        porosity: 'Root vapor keyhole pores & entrained argon carrier-gas porosity (HI > 240 J/mm)',
        cracks: 'Cold residual-stress cracking, HAZ embrittlement & substrate delamination under high thermal strain',
        surface: 'Severe baseplate macro-warping, coarse HAZ sag, and wide over-melted clad runout',
        hipStatus: 'HIP: Closes Internal Keyhole',
        layerTags: ['porosity', 'cracks', 'surface']
      }
    ]
  },

  waam: {
    processId: 'waam',
    canonicalId: 'waam',
    paperProcessLabel: 'WAAM',
    title: 'Ti-6Al-4V WAAM Defect Process Window (Arc Power vs Travel Speed)',
    subtitle: 'Wire Arc Additive Manufacturing · HI = 120 & 600 J/mm Isolines, Bead Profile & α-Case Oxidation',
    xLabel: 'Travel Speed v [mm/s]',
    yLabel: 'Arc Power P [W]',
    xUnit: 'mm/s',
    yUnit: 'W',
    xMin: 2,
    xMax: 16,
    yMin: 800,
    yMax: 5500,
    xTicks: [2, 4, 6, 8, 10, 12, 14, 16],
    yTicks: [800, 1800, 2800, 3800, 4800, 5500],
    zones: [
      {
        id: 'lof',
        label: 'Cold Laps / Inter-Pass LoF',
        shortTitle: 'Cold Laps / Inter-Pass LoF',
        severity: 'warning',
        regimeAliases: ['lof', 'transition_lof', 'cold'],
        summaryPills: ['Steep >90° Bead Toes', 'Inter-Pass Tunnels', 'Undercut'],
        porosity: 'Linear inter-pass lack-of-fusion tunnels trapped beneath steep cold-lap bead toes (HI < 120 J/mm)',
        cracks: 'Stress-concentrated inter-pass delamination & toe-notch fatigue crack starters',
        surface: 'Steep >90° wetting angles (cold laps), side-wall undercut grooves, and erratic arc start humps',
        hipStatus: 'HIP: Cannot Heal Open Undercut',
        layerTags: ['surface', 'porosity', 'cracks']
      },
      {
        id: 'conduction',
        label: 'Stable Bead Window',
        shortTitle: 'Stable Bead Window',
        severity: 'optimal',
        regimeAliases: ['conduction', 'transition'],
        summaryPills: ['Full Fusion', 'Controlled Wall Width'],
        porosity: 'Sub-0.3% micro-gas porosity only (clean shielding <50 ppm O₂, HI 120–600 J/mm)',
        cracks: 'Smooth inter-pass tie-in with manageable residual stress (interpass rolling compatible)',
        surface: 'Flat smooth bead profile, consistent effective wall width (EWW), and bright silver finish',
        hipStatus: 'HIP: Optional (Rolling / SR Alt.)',
        layerTags: ['porosity', 'cracks', 'surface']
      },
      {
        id: 'overheating',
        label: 'Excessive HI / Overheating',
        shortTitle: 'Excessive HI / Overheating',
        severity: 'danger',
        regimeAliases: ['excessive_hi', 'overheating', 'keyhole'],
        summaryPills: ['Melt Slumping/Collapse', 'PAW Keyhole Cavities', 'α-Case Cracks (>400 °C)', 'Warping'],
        porosity: 'Deep Plasma-Arc (PAW) keyhole gas cavities & coarse inter-dendritic shrinkage voids (HI > 600 J/mm)',
        cracks: 'Brittle oxygen-enriched α-case surface cracking (>400 °C exposure) + severe distortion cracking',
        surface: 'Molten pool slumping/wall collapse, straw/blue oxidation discoloration, and macroscopic bending warp',
        hipStatus: 'HIP: Blocked by Surface α-Case',
        layerTags: ['surface', 'cracks', 'porosity']
      }
    ]
  },

  'binder-jetting': {
    processId: 'binder-jetting',
    canonicalId: 'binder_jetting',
    paperProcessLabel: 'Binder Jetting',
    title: 'Ti-6Al-4V Binder Jetting Sintering Window (Temp vs Soak Time)',
    subtitle: 'Vacuum Furnace Consolidation · Closed-Pore Transition (>94% Density) & Interstitial Control',
    xLabel: 'Soak Time [min]',
    yLabel: 'Sintering Temp [°C]',
    xUnit: 'min',
    yUnit: '°C',
    xMin: 30,
    xMax: 360,
    yMin: 1100,
    yMax: 1450,
    xTicks: [30, 90, 150, 210, 270, 330, 360],
    yTicks: [1100, 1180, 1260, 1350, 1450],
    zones: [
      {
        id: 'under_sinter',
        label: 'Under-Sintered',
        shortTitle: 'Under-Sintered',
        severity: 'warning',
        regimeAliases: ['under_sinter', 'under_sintered'],
        summaryPills: ['Open Pores (6–15%)', 'Debinding Cracks', 'Unhealable by Unencapsulated HIP'],
        porosity: 'Interconnected open sinter pore network (6–15% porosity, <94% density) resisting gas-pressure closure',
        cracks: 'Green depowdering chipping & thermal debinding polymer-outgassing cracks',
        surface: 'Chalky under-necked surface finish with incomplete shrinkage & weak green corners',
        hipStatus: 'HIP: Blocked by Open Pores',
        layerTags: ['porosity', 'cracks', 'surface']
      },
      {
        id: 'sintering',
        label: 'Optimal Vacuum Sinter',
        shortTitle: 'Optimal Vacuum Sinter',
        severity: 'optimal',
        regimeAliases: ['sintering', 'optimal_sinter'],
        summaryPills: ['Closed Pores (>94% Density)', 'HIP-Healable'],
        porosity: 'Isolated closed spherical micro-pores (>94–97% sintered density, >99.8% post-HIP)',
        cracks: 'Zero debinding delamination; equiaxed α+β grain network free of thermal quench cracks',
        surface: 'Predictable ~14–16% uniform shrinkage with clean crisp geometric edges',
        hipStatus: 'HIP: Closes Residual Closed Pores',
        layerTags: ['porosity', 'cracks', 'surface']
      },
      {
        id: 'over_sinter',
        label: 'Over-Sintered',
        shortTitle: 'Over-Sintered',
        severity: 'danger',
        regimeAliases: ['over_sinter', 'over_sintered'],
        summaryPills: ['Gravity Sag/Slumping', '15–20% Shrinkage', 'O₂/C Interstitial Cracks'],
        porosity: 'Coalesced Ostwald-ripened voids trapped inside giant >300 µm prior-β grains',
        cracks: 'Brittle O₂/C interstitial & TiC carbide grain-boundary cleavage cracks from binder residue / creep',
        surface: 'Gravity-driven overhang slumping/sagging (>1350 °C) & anisotropic 15–20% distortion shrinkage',
        hipStatus: 'HIP: Cannot Reverse Sag or O₂/C',
        layerTags: ['surface', 'cracks', 'porosity']
      }
    ]
  }
});

/**
 * Derives Binder Jetting `(sinterTempC, sinterHoldMin)` coordinates for the
 * `(Soak Time [min], Sintering Temp [°C])` Defect Process Window SVG while keeping
 * strict regime parity with `classifyProcessRegime('binder_jetting', ...)`.
 */
export function deriveBinderJettingSinterPoint(
  pCureW: number,
  vTraverseMmS: number,
  t0BedC: number,
  explicitTempC?: number | null,
  explicitHoldMin?: number | null
): { sinterTempC: number; sinterHoldMin: number } {
  const p = Number.isFinite(Number(pCureW)) ? Number(pCureW) : 120;
  const v = Number.isFinite(Number(vTraverseMmS)) ? Number(vTraverseMmS) : 400;
  const t0 = Number.isFinite(Number(t0BedC)) ? Number(t0BedC) : 150;
  const binderSat = (p / 120.0) * 65.0;

  let sinterTempC: number;
  if (Number.isFinite(Number(explicitTempC)) && Number(explicitTempC) > 900) {
    sinterTempC = Number(explicitTempC);
  } else if (p < 70 || t0 < 80 || binderSat < 40) {
    // Maps low binder / low drying into Under-Sintered band (< 1180 °C)
    const pTerm = Math.max(0, Math.min(1, p / 70));
    const tTerm = Math.max(0, Math.min(1, t0 / 80));
    sinterTempC = Math.round(1115 + 55 * Math.min(pTerm, tTerm));
  } else if (p > 200 || t0 > 210 || binderSat > 110) {
    // Maps excess saturation / curing temp into Over-Sintered band (> 1350 °C)
    const overP = Math.max(0, (p - 200) / 50);
    const overT = Math.max(0, (t0 - 210) / 40);
    sinterTempC = Math.min(1440, Math.round(1365 + 60 * Math.max(overP, overT)));
  } else {
    // Optimal nominal window (1200–1335 °C) centered at ~1270 °C for defaults (P=120, T0=150)
    const pNorm = (p - 70) / 130;
    const tNorm = (t0 - 80) / 130;
    sinterTempC = Math.round(1210 + 115 * (0.55 * pNorm + 0.45 * tNorm));
  }

  let sinterHoldMin: number;
  if (Number.isFinite(Number(explicitHoldMin)) && Number(explicitHoldMin) >= 15) {
    sinterHoldMin = Math.round(Number(explicitHoldMin));
  } else {
    // Lower traverse speed implies denser residence/soak; maps [150..900] -> [280..60 min]
    const vClamped = Math.max(150, Math.min(900, v));
    sinterHoldMin = Math.round(280 - ((vClamped - 150) / 750) * 210);
  }

  return {
    sinterTempC: Math.max(1105, Math.min(1445, sinterTempC)),
    sinterHoldMin: Math.max(35, Math.min(350, sinterHoldMin))
  };
}

/**
 * Pure geometry helper keeping the floating SVG operating-point callout strictly
 * inside `[pad, viewBoxW - pad]` × `[pad, viewBoxH - pad]` at all 4 plot corners.
 */
export function computeEdgeAwareCalloutBox({
  cx,
  cy,
  viewBoxW = 600,
  viewBoxH = 360,
  boxW = 224,
  boxH = 74,
  pad = 8,
  offset = 14
}: EdgeCalloutInput): EdgeCalloutBox {
  const safeW = Math.max(80, Math.min(boxW, viewBoxW - pad * 2));
  const safeH = Math.max(40, Math.min(boxH, viewBoxH - pad * 2));

  const fitsRight = cx + offset + safeW <= viewBoxW - pad;
  const fitsLeft = cx - offset - safeW >= pad;
  let anchorSide: 'right' | 'left' = 'right';
  let rawX: number;

  if (fitsRight) {
    anchorSide = 'right';
    rawX = cx + offset;
  } else if (fitsLeft) {
    anchorSide = 'left';
    rawX = cx - offset - safeW;
  } else {
    anchorSide = cx > viewBoxW * 0.5 ? 'left' : 'right';
    rawX = anchorSide === 'left' ? cx - offset - safeW : cx + offset;
  }

  const fitsAbove = cy - offset * 0.5 - safeH >= pad;
  const fitsBelow = cy + offset * 0.5 + safeH <= viewBoxH - pad;
  let verticalSide: 'top' | 'bottom' = 'top';
  let rawY: number;

  if (cy > viewBoxH * 0.55 && fitsAbove) {
    verticalSide = 'top';
    rawY = cy - safeH - 10;
  } else if (fitsBelow) {
    verticalSide = 'bottom';
    rawY = cy + 10;
  } else {
    verticalSide = 'top';
    rawY = cy - safeH - 10;
  }

  const x = Math.max(pad, Math.min(viewBoxW - pad - safeW, Number(rawX.toFixed(1))));
  const y = Math.max(pad, Math.min(viewBoxH - pad - safeH, Number(rawY.toFixed(1))));

  const leaderX2 = anchorSide === 'right' ? x : x + safeW;
  const leaderY2 = Math.max(y + 10, Math.min(y + safeH - 10, cy));

  return {
    x,
    y,
    boxW: safeW,
    boxH: safeH,
    anchorSide,
    verticalSide,
    leaderX1: Number(cx.toFixed(1)),
    leaderY1: Number(cy.toFixed(1)),
    leaderX2: Number(leaderX2.toFixed(1)),
    leaderY2: Number(leaderY2.toFixed(1))
  };
}

export function sanitizeDefectProofUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const normalized = trimmed.startsWith('http://') ? `https://${trimmed.slice(7)}` : trimmed;
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch (_err) {
    return null;
  }
}

function matchesDefectLayer(tags: readonly string[], layer: DefectLayer): boolean {
  if (layer === 'all') return true;
  if (layer === 'porosity') {
    return tags.some((t) => /porosity|pore|open_pores|open_sinter/i.test(t));
  }
  if (layer === 'cracks') {
    return tags.some((t) => /crack|delamination|interstitial|alpha_case/i.test(t));
  }
  if (layer === 'surface') {
    return tags.some((t) => /balling|spatter|denudation|slump|distort|oxidation/i.test(t));
  }
  return true;
}

/**
 * Filters synced Scopus papers for the Defect Process Window proof strip by
 * `(processId, regimeKey, defectLayer)` with strict `https://` URL sanitization.
 */
export function filterDefectProofPapers<T extends DefectProofPaperLike>(
  papers: readonly T[],
  processIdInput: string,
  regimeKeyInput: string,
  defectLayer: DefectLayer = 'all'
): Array<T & { safeDoiUrl: string | null; safeScopusUrl: string | null; safeOaUrl: string | null }> {
  const proc = normalizeDefectProcessKey(processIdInput);
  const spec = DEFECT_PROCESS_SPECS[proc];
  const zone =
    spec.zones.find(
      (z) =>
        z.id === regimeKeyInput ||
        z.regimeAliases.includes(String(regimeKeyInput || '').toLowerCase())
    ) || spec.zones[0];

  const targetAliases = new Set<string>([
    zone.id,
    ...zone.regimeAliases.map((a) => a.toLowerCase())
  ]);
  if (proc === 'lpbf' && (zone.id === 'keyhole' || zone.id === 'lof' || defectLayer === 'porosity')) {
    targetAliases.add('hip_closure');
  }

  const deduped = [];
  const seenKeys = new Set<string>();

  for (const p of papers) {
    if (!p) continue;
    const isDefectRef =
      Boolean(p.defect_mechanism_proof) ||
      (Array.isArray(p.defectRegimes) && p.defectRegimes.length > 0) ||
      /defect mechanisms?/i.test(String(p.topic || ''));
    if (!isDefectRef) continue;

    const pProc = normalizeDefectProcessKey(p.process || p.am_process);
    if (pProc !== proc) continue;

    const regimes = Array.isArray(p.defectRegimes) ? p.defectRegimes.map((r) => String(r).toLowerCase()) : [];
    const regimeMatches =
      zone.id === 'conduction' || zone.id === 'sintering'
        ? regimes.length > 0
        : regimes.some((r) => targetAliases.has(r));
    if (!regimeMatches) continue;

    const doiKey = String(p.doi || p.title || p.author || p.id || '').toLowerCase().trim();
    if (doiKey && seenKeys.has(doiKey)) continue;
    if (doiKey) seenKeys.add(doiKey);

    const tags = Array.isArray(p.defectTags) ? p.defectTags.map((t) => String(t)) : [];
    const layerHit = matchesDefectLayer(tags, defectLayer);

    const safeDoiUrl = sanitizeDefectProofUrl(p.doiUrl) || sanitizeDefectProofUrl(p.doi ? `https://doi.org/${p.doi}` : null);
    const safeScopusUrl = sanitizeDefectProofUrl(p.scopusUrl);
    const safeOaUrl = sanitizeDefectProofUrl(p.oaUrl);

    deduped.push({
      ...p,
      _layerHit: layerHit ? 1 : 0,
      safeDoiUrl,
      safeScopusUrl,
      safeOaUrl
    });
  }

  deduped.sort((a, b) => {
    if (b._layerHit !== a._layerHit) return b._layerHit - a._layerHit;
    const cb = Number(b.citedByCount) || 0;
    const ca = Number(a.citedByCount) || 0;
    return cb - ca;
  });

  if (defectLayer !== 'all') {
    const exactLayer = deduped.filter((item) => item._layerHit === 1);
    if (exactLayer.length > 0) {
      return exactLayer.map(({ _layerHit: _, ...rest }) => rest as unknown as T & {
        safeDoiUrl: string | null;
        safeScopusUrl: string | null;
        safeOaUrl: string | null;
      });
    }
  }

  return deduped.map(({ _layerHit: _, ...rest }) => rest as unknown as T & {
    safeDoiUrl: string | null;
    safeScopusUrl: string | null;
    safeOaUrl: string | null;
  });
}
