// @ts-nocheck
import {
  ACTIVE_LEARNING_ENVELOPES,
  normalizeActiveLearningProcessId,
  normalPdf,
  normalCdf,
  computeExpectedImprovement,
  generateLhcCandidates,
  evaluateActiveLearningCandidate,
  assignParetoRanks,
  scoreActiveLearningCandidates,
  selectTopKExperiments,
  runActiveLearningPlanner,
  exportActiveLearningCsv
} from '../lib/active-learning';
import { sanitizeExternalHttpUrl, formatSafeCsvCell } from '../components/LabCalibrationPanel';
import { getChartThemeTokens } from '../lib/chart-theme';

function clampFinite(val, min, max, fallback) {
  return Number.isFinite(val) ? Math.max(min, Math.min(max, val)) : fallback;
}

function sanitizeHttpUrl(rawUrl) {
  const safe = sanitizeExternalHttpUrl(rawUrl);
  return safe.startsWith('http://') ? 'https://' + safe.slice(7) : safe;
}

  // -------------------------------------------------------
  // Peer-Reviewed Proof & Literature Backing Strip
  // -------------------------------------------------------
  function getActiveLearningProofPapers() {
    const live = typeof window !== 'undefined' && Array.isArray(window.livePapersCatalog) && window.livePapersCatalog.length > 0
      ? window.livePapersCatalog
      : null;
    const base = typeof PAPERS_DATABASE !== 'undefined' && Array.isArray(PAPERS_DATABASE) ? PAPERS_DATABASE : [];
    const catalog = live || base;

    return catalog.filter((p) => {
      if (!p) return false;
      const top = String(p.topic || '').toLowerCase();
      return Boolean(p.active_learning_proof) || top.includes('active learning');
    });
  }

  function showInLiteratureTable() {
    if (typeof document === 'undefined') return;
    if (typeof switchTab === 'function') {
      switchTab('literature', document.getElementById('navBtnLit'));
    }
    const searchEl = document.getElementById('paperSearchInput');
    if (searchEl) searchEl.value = 'Active Learning';
    if (typeof currentProcessFilter !== 'undefined') currentProcessFilter = 'ALL';
    if (typeof currentTopicFilter !== 'undefined') currentTopicFilter = 'ALL';
    document.querySelectorAll('#view_literature .mp-toggle-btn').forEach((b) => {
      b.classList.toggle('active', b.id === 'btnFilterAll');
    });
    if (typeof filterPapersTable === 'function') {
      filterPapersTable();
    }
  }

  function renderProofCard(containerEl) {
    if (typeof document === 'undefined') return;
    const target = containerEl || document.getElementById('activeLearningProofGrid');
    if (!target) return;

    const papers = getActiveLearningProofPapers();
    const countEl = document.getElementById('activeLearningProofCountBadge');
    if (countEl) {
      countEl.textContent = `${papers.length} Scopus-Verified Papers`;
    }

    if (!papers.length) {
      const empty = document.createElement('div');
      empty.style.cssText = 'font-size: 11.5px; color: #cbd5e1; padding: 10px 0;';
      empty.textContent = 'Run scripts/sync_active_learning_papers.mjs to populate verified Active Learning references.';
      target.replaceChildren(empty);
      return;
    }

    const cards = papers.map((p) => {
      const card = document.createElement('article');
      card.className = 'al-proof-item';
      card.style.cssText =
        'background: rgba(15, 23, 42, 0.72); border: 1px solid rgba(56, 189, 248, 0.25); border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; gap: 6px;';

      const topRow = document.createElement('div');
      topRow.style.cssText = 'display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; flex-wrap: wrap;';

      const authorMeta = document.createElement('div');
      authorMeta.style.cssText = 'font-size: 12px; font-weight: 800; color: #f8fafc;';
      const idStr = p.id ? `${p.id} · ` : '';
      const journalStr = p.journal ? ` · ${p.journal}` : '';
      authorMeta.textContent = `${idStr}${p.author || 'Unknown'}${journalStr}`;

      const badgeGroup = document.createElement('div');
      badgeGroup.style.cssText = 'display: flex; gap: 6px; flex-wrap: wrap; align-items: center;';

      const citeBadge = document.createElement('span');
      citeBadge.className = 'brand-badge';
      citeBadge.style.cssText = 'font-size: 10px; color: #6ee7b7; background: rgba(16, 185, 129, 0.16); border-color: rgba(16, 185, 129, 0.45);';
      const cites = Number.isFinite(Number(p.citedByCount)) ? Number(p.citedByCount) : null;
      citeBadge.textContent = cites !== null ? `Cited by ${cites}` : (p.treatment || 'Scopus Verified');
      badgeGroup.appendChild(citeBadge);

      if (p.process) {
        const procBadge = document.createElement('span');
        procBadge.className = 'brand-badge';
        procBadge.style.cssText = 'font-size: 10px; color: #bae6fd; background: rgba(56, 189, 248, 0.14); border-color: rgba(56, 189, 248, 0.38);';
        procBadge.textContent = p.process;
        badgeGroup.appendChild(procBadge);
      }

      topRow.appendChild(authorMeta);
      topRow.appendChild(badgeGroup);
      card.appendChild(topRow);

      if (p.acquisitionMethod) {
        const methodPill = document.createElement('div');
        methodPill.style.cssText = 'font-size: 10.5px; font-family: "JetBrains Mono", monospace; color: #ddd6fe; font-weight: 600;';
        methodPill.textContent = `Mode Basis: ${p.acquisitionMethod}`;
        card.appendChild(methodPill);
      }

      const descEl = document.createElement('div');
      descEl.style.cssText = 'font-size: 11px; color: #cbd5e1; line-height: 1.45;';
      descEl.textContent = p.desc || '';
      card.appendChild(descEl);

      const linksRow = document.createElement('div');
      linksRow.style.cssText = 'display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 4px;';

      const safeDoi = p.doi ? sanitizeExternalHttpUrl(`https://doi.org/${String(p.doi).trim()}`) : '';
      if (safeDoi) {
        const doiA = document.createElement('a');
        doiA.href = safeDoi;
        doiA.target = '_blank';
        doiA.rel = 'noopener noreferrer';
        doiA.style.cssText = 'font-size: 11px; font-family: "JetBrains Mono", monospace; color: #7dd3fc; text-decoration: underline;';
        doiA.textContent = `DOI: ${p.doi} ↗`;
        linksRow.appendChild(doiA);
      }

      const safeOa = sanitizeExternalHttpUrl(p.oaUrl);
      if (safeOa) {
        const oaA = document.createElement('a');
        oaA.href = safeOa;
        oaA.target = '_blank';
        oaA.rel = 'noopener noreferrer';
        oaA.style.cssText = 'font-size: 11px; font-family: "JetBrains Mono", monospace; color: #6ee7b7; text-decoration: underline;';
        oaA.textContent = 'OA PDF ↗';
        linksRow.appendChild(oaA);
      }

      const jumpBtn = document.createElement('button');
      jumpBtn.type = 'button';
      jumpBtn.className = 'step-btn';
      jumpBtn.style.cssText = 'font-size: 10.5px; padding: 3px 9px; margin-left: auto; color: #e0f2fe; border-color: rgba(56, 189, 248, 0.45);';
      jumpBtn.textContent = 'View in Literature Tab →';
      jumpBtn.addEventListener('click', showInLiteratureTable);
      linksRow.appendChild(jumpBtn);

      card.appendChild(linksRow);
      return card;
    });

    target.replaceChildren(...cards);
  }

  // -------------------------------------------------------
  // Interactive Recommender DOM State & SVG Visualizer
  // -------------------------------------------------------
  const plannerState = {
    initialized: false,
    strategy: 'uncertainty',
    axisMode: 'auto', // 'auto' | 'pv' | 'pareto'
    selectedRank: 1,
    lastResult: null,
    seed: 42
  };

  function getActiveDashboardProcess() {
    if (typeof currentProcess !== 'undefined' && currentProcess) {
      return normalizeActiveLearningProcessId(currentProcess);
    }
    return 'lpbf';
  }

  function scoreToViridisColor(score) {
    const s = clampFinite(score, 0, 1, 0.5);
    if (s < 0.35) return '#3b82f6';
    if (s < 0.65) return '#06b6d4';
    if (s < 0.85) return '#10b981';
    return '#facc15';
  }

  function getVerifiedLiteraturePlotPoints(processId) {
    const catalog = (typeof window !== 'undefined' && Array.isArray(window.livePapersCatalog) && window.livePapersCatalog.length > 0)
      ? window.livePapersCatalog
      : (typeof PAPERS_DATABASE !== 'undefined' && Array.isArray(PAPERS_DATABASE) ? PAPERS_DATABASE : []);
    return catalog
      .filter((p) => {
        if (!p || p.active_learning_proof) return false;
        const proc = normalizeActiveLearningProcessId(p.process);
        const P = Number(p.P);
        const v = Number(p.v);
        return proc === processId && Number.isFinite(P) && Number.isFinite(v) && P > 0 && v > 0;
      })
      .slice(0, 60);
  }

  function createSvgEl(tag, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) {
      Object.keys(attrs).forEach((k) => el.setAttribute(k, String(attrs[k])));
    }
    return el;
  }

  function renderAcquisitionSvg(result) {
    if (typeof document === 'undefined' || !result) return;
    const svg = document.getElementById('alAcquisitionSvg');
    if (!svg) return;

    const effectiveAxis = plannerState.axisMode === 'auto'
      ? (result.strategy === 'pareto' ? 'pareto' : 'pv')
      : plannerState.axisMode;

    const axisBtn = document.getElementById('alAxisToggleBtn');
    if (axisBtn) {
      axisBtn.textContent = effectiveAxis === 'pareto'
        ? 'Axes: Predicted UTS vs Elongation (Switch to Process Space)'
        : (result.processId === 'binder-jetting'
          ? 'Axes: Sinter Temp vs Hold (Switch to UTS vs Elongation)'
          : 'Axes: Power P vs Speed v (Switch to UTS vs Elongation)');
    }

    const W = 640;
    const H = 280;
    const pad = { l: 58, r: 22, t: 22, b: 40 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;

    const getX = (c) => {
      if (effectiveAxis === 'pareto') return c.elongation.mean;
      return result.processId === 'binder-jetting' ? (c.params.sinterTempC || 1320) : c.params.v;
    };
    const getY = (c) => {
      if (effectiveAxis === 'pareto') return c.uts.mean;
      return result.processId === 'binder-jetting' ? (c.params.sinterHoldMin || 120) : c.params.P;
    };

    const pool = result.pool || [];
    const xs = pool.map(getX);
    const ys = pool.map(getY);
    const minX = xs.length ? Math.min(...xs) : 0;
    const maxX = xs.length ? Math.max(...xs) : 100;
    const minY = ys.length ? Math.min(...ys) : 0;
    const maxY = ys.length ? Math.max(...ys) : 100;
    const spanX = Math.max(1e-6, maxX - minX);
    const spanY = Math.max(1e-6, maxY - minY);

    const sx = (val) => pad.l + ((val - minX) / spanX) * iw;
    const sy = (val) => pad.t + ih - ((val - minY) / spanY) * ih;

    const th = getChartThemeTokens();
    const nodes = [];
    // Background grid
    for (let i = 0; i <= 4; i++) {
      const gx = pad.l + (iw * i) / 4;
      const gy = pad.t + (ih * i) / 4;
      nodes.push(createSvgEl('line', { x1: gx, y1: pad.t, x2: gx, y2: pad.t + ih, stroke: th.grid, 'stroke-width': th.gridWidth }));
      nodes.push(createSvgEl('line', { x1: pad.l, y1: gy, x2: pad.l + iw, y2: gy, stroke: th.grid, 'stroke-width': th.gridWidth }));

      const xv = minX + (spanX * i) / 4;
      const xLbl = createSvgEl('text', { x: gx, y: H - 22, fill: th.axis, 'font-size': 12, 'font-weight': 700, 'text-anchor': 'middle', 'font-family': 'JetBrains Mono, monospace' });
      xLbl.textContent = effectiveAxis === 'pareto' ? xv.toFixed(1) : Math.round(xv).toString();
      nodes.push(xLbl);

      const yv = maxY - (spanY * i) / 4;
      const yLbl = createSvgEl('text', { x: pad.l - 8, y: gy + 4, fill: th.axis, 'font-size': 12, 'font-weight': 700, 'text-anchor': 'end', 'font-family': 'JetBrains Mono, monospace' });
      yLbl.textContent = Math.round(yv).toString();
      nodes.push(yLbl);
    }

    // Axes lines
    nodes.push(createSvgEl('line', { x1: pad.l, y1: pad.t + ih, x2: pad.l + iw, y2: pad.t + ih, stroke: th.axis, 'stroke-width': th.axisWidth, class: 'fx-svg-draw' }));
    nodes.push(createSvgEl('line', { x1: pad.l, y1: pad.t, x2: pad.l, y2: pad.t + ih, stroke: th.axis, 'stroke-width': th.axisWidth, class: 'fx-svg-draw' }));

    const xTitle = createSvgEl('text', { x: pad.l + iw / 2, y: H - 5, fill: th.text, 'font-size': 13.5, 'font-weight': 800, 'text-anchor': 'middle' });
    xTitle.textContent = effectiveAxis === 'pareto'
      ? 'Predicted Elongation (%)'
      : (result.processId === 'binder-jetting' ? 'Sintering Temperature (°C)' : 'Scan / Travel Speed v (mm/s)');
    nodes.push(xTitle);

    const yTitle = createSvgEl('text', { x: 16, y: pad.t + ih / 2, fill: th.text, 'font-size': 13.5, 'font-weight': 800, 'text-anchor': 'middle', transform: `rotate(-90 16 ${pad.t + ih / 2})` });
    yTitle.textContent = effectiveAxis === 'pareto'
      ? 'Predicted UTS (MPa)'
      : (result.processId === 'binder-jetting' ? 'Hold Time (min)' : 'Laser / Arc Power P (W)');
    nodes.push(yTitle);

    // Reference literature points (when in P vs v mode)
    if (effectiveAxis === 'pv' && result.processId !== 'binder-jetting') {
      const litPts = getVerifiedLiteraturePlotPoints(result.processId);
      litPts.forEach((lp) => {
        const cx = sx(clampFinite(Number(lp.v), minX, maxX, minX));
        const cy = sy(clampFinite(Number(lp.P), minY, maxY, minY));
        nodes.push(createSvgEl('circle', {
          cx: cx.toFixed(1),
          cy: cy.toFixed(1),
          r: 3.8,
          fill: th.isLight ? 'rgba(51, 65, 85, 0.35)' : 'rgba(148, 163, 184, 0.45)',
          stroke: th.axis,
          'stroke-width': th.markerStroke
        }));
      });
    }

    // Candidate pool colored by acquisition score
    pool.forEach((c) => {
      const cx = sx(getX(c));
      const cy = sy(getY(c));
      const color = scoreToViridisColor(c.acquisitionScore);
      nodes.push(createSvgEl('circle', {
        cx: cx.toFixed(1),
        cy: cy.toFixed(1),
        r: (3.0 + c.acquisitionScore * 2.4).toFixed(1),
        fill: color,
        'fill-opacity': (0.40 + c.acquisitionScore * 0.55).toFixed(2),
        stroke: th.halo,
        'stroke-width': 1.1
      }));
    });

    // Selected batch ranked markers (clickable, accessible, zero <title> tag)
    (result.recommendations || []).forEach((rec) => {
      const cx = sx(getX(rec));
      const cy = sy(getY(rec));
      const isSelected = plannerState.selectedRank === rec.rank;
      const g = createSvgEl('g', {
        class: 'al-svg-marker',
        tabindex: '0',
        role: 'button',
        'aria-label': `Recommendation Rank ${rec.rank}: ${rec.rationale}`,
        'data-rank': rec.rank,
        'data-tooltip': `#${rec.rank} · Score ${(rec.acquisitionScore * 100).toFixed(0)} · UTS ${rec.uts.mean}±${rec.uts.pi95} MPa · El ${rec.elongation.mean}±${rec.elongation.pi95}%`
      });
      g.style.cursor = 'pointer';

      const halo = createSvgEl('circle', {
        cx: cx.toFixed(1),
        cy: cy.toFixed(1),
        r: isSelected ? 14 : 11,
        fill: th.isLight ? 'rgba(180, 83, 9, 0.16)' : 'rgba(250, 204, 21, 0.24)',
        stroke: isSelected ? th.active : th.amber,
        'stroke-width': isSelected ? 2.8 : th.markerStroke
      });
      g.appendChild(halo);

      // 4-point star diamond around point
      const rOuter = isSelected ? 9.5 : 8;
      const rInner = 3.4;
      const pts = [];
      for (let k = 0; k < 8; k++) {
        const ang = (Math.PI / 4) * k - Math.PI / 2;
        const rr = k % 2 === 0 ? rOuter : rInner;
        pts.push(`${(cx + rr * Math.cos(ang)).toFixed(1)},${(cy + rr * Math.sin(ang)).toFixed(1)}`);
      }
      g.appendChild(createSvgEl('polygon', {
        points: pts.join(' '),
        fill: th.amber,
        stroke: th.active,
        'stroke-width': 1.8
      }));

      const label = createSvgEl('text', {
        x: (cx + 12).toFixed(1),
        y: (cy - 7).toFixed(1),
        fill: th.isLight ? th.amber : '#fef08a',
        'font-size': 12,
        'font-weight': 800,
        'font-family': 'JetBrains Mono, monospace'
      });
      label.textContent = `#${rec.rank}`;
      g.appendChild(label);

      const activateMarker = () => highlightRecommendedRow(rec.rank, g.getAttribute('data-tooltip'));
      g.addEventListener('click', activateMarker);
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activateMarker();
        }
      });

      nodes.push(g);
    });

    svg.replaceChildren(...nodes);
    if (typeof window !== 'undefined' && window.UiMotion && typeof window.UiMotion.triggerSvgStrokeDraw === 'function') {
      window.UiMotion.triggerSvgStrokeDraw(svg);
    }
  }

  function highlightRecommendedRow(rank, tooltipText) {
    plannerState.selectedRank = rank;
    if (typeof document === 'undefined') return;
    document.querySelectorAll('#alResultsTableBody tr').forEach((tr) => {
      const match = Number(tr.getAttribute('data-rank')) === rank;
      tr.style.background = match ? 'rgba(56, 189, 248, 0.14)' : '';
      tr.style.outline = match ? '1px solid rgba(56, 189, 248, 0.55)' : '';
    });
    const tipEl = document.getElementById('alSvgTooltip');
    if (tipEl && tooltipText) {
      tipEl.textContent = tooltipText;
      tipEl.style.display = 'block';
    }
    if (plannerState.lastResult) {
      renderAcquisitionSvg(plannerState.lastResult);
    }
  }

  function showActionToast(msg) {
    if (typeof document === 'undefined') return;
    const toast = document.getElementById('alActionToast');
    if (!toast) return;
    toast.textContent = msg;
    toast.style.display = 'inline-flex';
  }

  function loadRecommendationIntoSliders(rec) {
    if (!rec || typeof document === 'undefined') return;
    const p = rec.params;
    const pillMap = { lpbf: 0, 'ded-laser': 1, waam: 2, 'binder-jetting': 3 };
    const pills = document.querySelectorAll('.process-pill');
    const targetPill = document.querySelector(`.process-pill[onclick*="'${p.processId}'"]`) || pills[pillMap[p.processId] != null ? pillMap[p.processId] : 0];

    const currProc = typeof currentProcess !== 'undefined' ? normalizeActiveLearningProcessId(currentProcess) : 'lpbf';
    if (typeof selectProcess === 'function' && p.processId !== currProc) {
      selectProcess(p.processId, targetPill);
    }

    const postSel = document.getElementById('postProcessingSelect');
    if (postSel) postSel.value = p.post;
    if (typeof syncMaterialStateUiFromPost === 'function') {
      syncMaterialStateUiFromPost(p.post);
    }

    const prevAuto = typeof autoSync !== 'undefined' ? autoSync : false;
    if (typeof autoSync !== 'undefined') autoSync = false;

    const setInput = (id, val) => {
      const el = document.getElementById(id);
      if (!el || !Number.isFinite(Number(val))) return;
      const min = Number(el.min);
      const max = Number(el.max);
      let clamped = Number(val);
      if (Number.isFinite(min)) clamped = Math.max(min, clamped);
      if (Number.isFinite(max)) clamped = Math.min(max, clamped);
      el.value = String(clamped);
    };

    if (typeof tweakSlider === 'function') {
      tweakSlider('sl_p', p.P, true);
      tweakSlider('sl_v', p.v, true);
      tweakSlider('sl_h', p.h, true);
      tweakSlider('sl_t', p.t, true);
      tweakSlider('sl_preheat', p.T0, true);
    } else {
      setInput('sl_p', p.P);
      setInput('sl_v', p.v);
      setInput('sl_h', p.h);
      setInput('sl_t', p.t);
      setInput('sl_preheat', p.T0);
    }

    if (typeof autoSync !== 'undefined') autoSync = prevAuto;
    if (typeof calculatePhysics === 'function') calculatePhysics();
    showActionToast(`Loaded Rank #${rec.rank} (${p.processId.toUpperCase()} · P=${p.P}W, v=${p.v}mm/s, ${p.post}) into live sliders & updated KPIs.`);
  }

  function renderRecommendationsTable(result) {
    if (typeof document === 'undefined' || !result) return;
    const tbody = document.getElementById('alResultsTableBody');
    const metaEl = document.getElementById('alPlannerMeta');
    if (metaEl) {
      const stratLabel = result.strategy === 'ei' ? 'Expected Improvement' : (result.strategy === 'pareto' ? 'Pareto Front' : 'Adaptive Uncertainty');
      metaEl.textContent = `${result.processId.toUpperCase()} · ${stratLabel} · ${result.feasibleCount}/${result.totalGenerated} printable LHC candidates (${result.elapsedMs} ms)`;
    }
    if (!tbody) return;

    const recs = result.recommendations || [];
    if (!recs.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.style.cssText = 'color: #cbd5e1; text-align: center; padding: 14px;';
      td.textContent = 'No candidates matched active constraints — try disabling strict conduction or ASTM filters.';
      tr.appendChild(td);
      tbody.replaceChildren(tr);
      return;
    }

    const rows = recs.map((rec) => {
      const tr = document.createElement('tr');
      tr.id = `alRow_${rec.rank}`;
      tr.setAttribute('data-rank', String(rec.rank));
      if (plannerState.selectedRank === rec.rank) {
        tr.style.background = 'rgba(56, 189, 248, 0.12)';
      }

      const tdRank = document.createElement('td');
      tdRank.style.cssText = 'font-weight: 800; font-family: "JetBrains Mono", monospace; color: #fde047; white-space: nowrap;';
      tdRank.textContent = `#${rec.rank} (${(rec.acquisitionScore * 100).toFixed(0)}%)`;
      tr.appendChild(tdRank);

      const tdParams = document.createElement('td');
      tdParams.style.cssText = 'font-family: "JetBrains Mono", monospace; font-size: 11px; color: #f8fafc; min-width: 170px;';
      const p = rec.params;
      tdParams.textContent = p.processId === 'binder-jetting'
        ? `Sinter ${p.sinterTempC}°C / ${p.sinterHoldMin}m · P=${p.P}W · t=${p.t}µm · ${p.post}`
        : `P=${p.P}W · v=${p.v}mm/s · h=${p.h}µm · t=${p.t}µm · T₀=${p.T0}°C · ${p.post}`;
      tr.appendChild(tdParams);

      const tdPred = document.createElement('td');
      tdPred.style.cssText = 'font-family: "JetBrains Mono", monospace; font-size: 11px; color: #e2e8f0; min-width: 185px;';
      tdPred.textContent = `UTS ${rec.uts.mean}±${rec.uts.pi95} MPa · El ${rec.elongation.mean}±${rec.elongation.pi95}% · ${rec.hv.mean}±${rec.hv.pi95} HV`;
      tr.appendChild(tdPred);

      const tdRegime = document.createElement('td');
      tdRegime.style.cssText = 'font-size: 11px; min-width: 120px;';
      const regSpan = document.createElement('span');
      regSpan.style.cssText = rec.regimeSeverity === 'optimal'
        ? 'color: #6ee7b7; font-weight: 700;'
        : (rec.regimeSeverity === 'warning' ? 'color: #fcd34d; font-weight: 700;' : 'color: #fca5a5; font-weight: 700;');
      regSpan.textContent = `${rec.regimeLabel} · d_M=${rec.dM}`;
      tdRegime.appendChild(regSpan);
      tr.appendChild(tdRegime);

      const tdWhy = document.createElement('td');
      tdWhy.style.cssText = 'font-size: 11px; color: #cbd5e1; line-height: 1.4; min-width: 210px;';
      tdWhy.textContent = rec.rationale;
      tr.appendChild(tdWhy);

      const tdAct = document.createElement('td');
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'step-btn';
      loadBtn.style.cssText = 'font-size: 11px; font-weight: 700; color: #e0f2fe; border-color: rgba(56, 189, 248, 0.55); background: rgba(14, 165, 233, 0.16); padding: 5px 10px; white-space: nowrap;';
      loadBtn.textContent = 'Load into Sliders';
      loadBtn.addEventListener('click', () => {
        highlightRecommendedRow(rec.rank);
        loadRecommendationIntoSliders(rec);
      });
      tdAct.appendChild(loadBtn);
      tr.appendChild(tdAct);

      return tr;
    });

    tbody.replaceChildren(...rows);
  }

  function readPlannerDomOptions() {
    if (typeof document === 'undefined') return {};
    const targetEl = document.getElementById('alTargetSelect');
    const xiEl = document.getElementById('alXiSlider');
    const batchEl = document.getElementById('alBatchSelect');
    const condEl = document.getElementById('alReqConduction');
    const astmEl = document.getElementById('alReqAstm');
    const postEl = document.getElementById('alIncludePost');
    const defaultPostEl = document.getElementById('postProcessingSelect');

    const xi = xiEl ? parseFloat(xiEl.value) : 0.05;
    const xiReadout = document.getElementById('alXiReadout');
    if (xiReadout) xiReadout.textContent = xi.toFixed(2);

    const eiControls = document.getElementById('alEiControlsWrap');
    if (eiControls) {
      eiControls.style.display = plannerState.strategy === 'ei' ? 'contents' : 'none';
    }

    return {
      processId: getActiveDashboardProcess(),
      strategy: plannerState.strategy,
      targetProperty: targetEl ? targetEl.value : 'uts_mpa',
      xi,
      batchSize: batchEl ? parseInt(batchEl.value, 10) : 5,
      requireConductionWindow: condEl ? Boolean(condEl.checked) : true,
      requireAstmElong: astmEl ? Boolean(astmEl.checked) : true,
      includePostSearch: postEl ? Boolean(postEl.checked) : true,
      defaultPostProcessing: defaultPostEl ? defaultPostEl.value : 'HIP',
      seed: plannerState.seed,
      calibratedModels: typeof window !== 'undefined' ? window.CALIBRATED_MODELS : undefined
    };
  }

  function recomputeAndRender() {
    plannerState.initialized = true;
    try {
      const opts = readPlannerDomOptions();
      const res = runActiveLearningPlanner(opts);
      plannerState.lastResult = res;
      plannerState.selectedRank = 1;
      renderRecommendationsTable(res);
      renderAcquisitionSvg(res);
      return res;
    } catch (err) {
      const metaEl = typeof document !== 'undefined' ? document.getElementById('alPlannerMeta') : null;
      if (metaEl) metaEl.textContent = `Planner error: ${err && err.message ? err.message : String(err)}`;
      throw err;
    }
  }

  function downloadActiveLearningCsv() {
    if (typeof document === 'undefined') return;
    if (!plannerState.lastResult) recomputeAndRender();
    const recs = plannerState.lastResult ? plannerState.lastResult.recommendations : [];
    const csv = exportActiveLearningCsv(recs);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ti64_active_learning_coupons_${getActiveDashboardProcess()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showActionToast(`Exported ${recs.length} coupons to CSV with blank measured_* columns ready for LabCalibrationPanel.`);
  }

  function setStrategy(strat, btnEl) {
    plannerState.strategy = strat === 'ei' || strat === 'pareto' ? strat : 'uncertainty';
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('matsci:themechange', () => {
      if (plannerState.lastResult) renderAcquisitionSvg(plannerState.lastResult);
    });
  }

  if (typeof document !== 'undefined') {
      const track = document.getElementById('alStrategyTrack');
      if (track) {
        track.querySelectorAll('.al-strategy-btn').forEach((b) => {
          const isMatch = b === btnEl || b.getAttribute('data-strategy') === plannerState.strategy;
          b.classList.toggle('active', isMatch);
          b.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
        });
        if (window.UiMotion && typeof window.UiMotion.syncSegmentedGlider === 'function') {
          window.UiMotion.syncSegmentedGlider(track);
        }
      }
      const body = document.getElementById('alPlannerBody');
      if (body && window.UiMotion && typeof window.UiMotion.animateCurtainEnter === 'function') {
        window.UiMotion.animateCurtainEnter(body);
      }
    }
    recomputeAndRender();
  }

  function initPlanner(forceExpand) {
    if (typeof document === 'undefined') return;
    const card = document.getElementById('activeLearningPlannerCard');
    const body = document.getElementById('alPlannerBody');
    if (!card || !body) return;

    if (forceExpand) {
      body.style.display = 'block';
    }

    if (!card.dataset.alBound) {
      card.dataset.alBound = '1';
      const track = document.getElementById('alStrategyTrack');
      if (track && window.UiMotion && typeof window.UiMotion.initSegmentedTrack === 'function') {
        window.UiMotion.initSegmentedTrack(track);
      }

      document.querySelectorAll('.al-strategy-btn').forEach((btn) => {
        btn.addEventListener('click', () => setStrategy(btn.getAttribute('data-strategy'), btn));
      });

      const runBtn = document.getElementById('alRunBtn');
      if (runBtn) runBtn.addEventListener('click', recomputeAndRender);

      const csvBtn = document.getElementById('alExportCsvBtn');
      if (csvBtn) csvBtn.addEventListener('click', downloadActiveLearningCsv);

      const axisBtn = document.getElementById('alAxisToggleBtn');
      if (axisBtn) {
        axisBtn.addEventListener('click', () => {
          const eff = plannerState.axisMode === 'auto'
            ? (plannerState.strategy === 'pareto' ? 'pareto' : 'pv')
            : plannerState.axisMode;
          plannerState.axisMode = eff === 'pareto' ? 'pv' : 'pareto';
          if (plannerState.lastResult) renderAcquisitionSvg(plannerState.lastResult);
        });
      }

      const xiEl = document.getElementById('alXiSlider');
      if (xiEl) {
        xiEl.addEventListener('input', () => {
          const readout = document.getElementById('alXiReadout');
          if (readout) readout.textContent = parseFloat(xiEl.value).toFixed(2);
        });
        xiEl.addEventListener('change', recomputeAndRender);
      }

      ['alTargetSelect', 'alBatchSelect', 'alReqConduction', 'alReqAstm', 'alIncludePost'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('change', recomputeAndRender);
      });
    }

    if (window.UiMotion && typeof window.UiMotion.animateCurtainEnter === 'function') {
      window.UiMotion.animateCurtainEnter(body);
    }

    recomputeAndRender();
  }

  function jumpToPlanner() {
    if (typeof document === 'undefined') return;
    if (typeof switchTab === 'function') {
      switchTab('active-learning', document.getElementById('navBtnActiveLearning'));
    }
    initPlanner(true);
    const card = document.getElementById('activeLearningPlannerCard');
    if (card && typeof card.scrollIntoView === 'function') {
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function onProcessChanged() {
    if (plannerState.initialized) {
      recomputeAndRender();
    }
  }

  function bindLazyTriggers() {
    if (typeof document === 'undefined') return;
    renderProofCard();

    const quickJump = document.getElementById('btnJumpActiveLearningPlanner');
    if (quickJump && !quickJump.dataset.alBound) {
      quickJump.dataset.alBound = '1';
      quickJump.addEventListener('click', jumpToPlanner);
    }

    const openBtn = document.getElementById('alRunBtn');
    if (openBtn && !openBtn.dataset.alLazyBound) {
      openBtn.dataset.alLazyBound = '1';
      openBtn.addEventListener('click', () => initPlanner(true));
    }

    const navBtn = document.getElementById('navBtnActiveLearning');
    if (navBtn && !navBtn.dataset.alLazyBound) {
      navBtn.dataset.alLazyBound = '1';
      navBtn.addEventListener('click', () => {
        renderProofCard();
        initPlanner(true);
      });
    }

    const alView = document.getElementById('view_active-learning');
    if (alView && alView.classList.contains('active')) {
      initPlanner(true);
    }
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('matsci:themechange', () => {
      if (plannerState.lastResult) renderAcquisitionSvg(plannerState.lastResult);
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bindLazyTriggers);
    } else {
      bindLazyTriggers();
    }
  }

export {
  ACTIVE_LEARNING_ENVELOPES,
  normalizeActiveLearningProcessId,
  sanitizeHttpUrl,
  sanitizeExternalHttpUrl,
  formatSafeCsvCell,
  normalPdf,
  normalCdf,
  computeExpectedImprovement,
  generateLhcCandidates,
  evaluateActiveLearningCandidate,
  assignParetoRanks,
  scoreActiveLearningCandidates,
  selectTopKExperiments,
  runActiveLearningPlanner,
  exportActiveLearningCsv,
  getActiveLearningProofPapers,
  renderProofCard,
  showInLiteratureTable,
  initPlanner,
  jumpToPlanner,
  onProcessChanged,
  loadRecommendationIntoSliders,
  recomputeAndRender
};
export default {
  ACTIVE_LEARNING_ENVELOPES,
  normalizeActiveLearningProcessId,
  sanitizeHttpUrl,
  sanitizeExternalHttpUrl,
  formatSafeCsvCell,
  normalPdf,
  normalCdf,
  computeExpectedImprovement,
  generateLhcCandidates,
  evaluateActiveLearningCandidate,
  assignParetoRanks,
  scoreActiveLearningCandidates,
  selectTopKExperiments,
  runActiveLearningPlanner,
  exportActiveLearningCsv,
  getActiveLearningProofPapers,
  renderProofCard,
  showInLiteratureTable,
  initPlanner,
  jumpToPlanner,
  onProcessChanged,
  loadRecommendationIntoSliders,
  recomputeAndRender
};
