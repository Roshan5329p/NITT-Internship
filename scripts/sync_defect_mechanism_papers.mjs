#!/usr/bin/env node
/**
 * Idempotent Ti-6Al-4V Defect-Mechanism Literature Sync
 * Fetches verified Elsevier Scopus metadata for 38 manifest papers
 * (10 LPBF + 1 HIP bonus, 10 L-DED, 10 WAAM, 7 Binder Jetting)
 * plus 3–5 Scopus-discovered Ti-6Al-4V Binder Jetting papers,
 * writes structured metadata to data/defect_mechanism_references.json, and upserts into
 * data/ti64_papers.csv, js/dashboard-data.js, and Supabase `papers` table —
 * strictly excluded from LOPO-CV training and #litMlComparatorCard for newly added papers,
 * while preserving any existing legacy benchmark entries non-destructively.
 */
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { parseCsvRfc4180 } from './clean_benchmark_corpus.mjs';
import {
  loadDotEnvFile,
  sanitizeHttpsUrl,
  serializeCsv,
  buildShortAuthorLabel,
  formatCsvPdfFilename
} from './sync_active_learning_papers.mjs';

const ROOT = process.cwd();
const CSV_PATH = path.join(ROOT, 'data', 'ti64_papers.csv');
const DASHBOARD_DATA_PATH = path.join(ROOT, 'js', 'dashboard-data.js');
const REF_JSON_PATH = path.join(ROOT, 'data', 'defect_mechanism_references.json');

const SCOPUS_ENDPOINT = 'https://api.elsevier.com/content/search/scopus';
const REQUEST_DELAY_MS = 350;
const REQUEST_TIMEOUT_MS = 15000;
const BATCH_CHUNK_SIZE = 10;
const LEGACY_PROTECTED_PAPER_MAX = 214;

export const DEFECT_TOPIC_LABEL = 'Ti-6Al-4V Defect Mechanisms';

export const BINDER_JETTING_DISCOVERY_QUERY =
  'TITLE-ABS-KEY(("Ti-6Al-4V" OR "Ti6Al4V") AND ("binder jetting" OR "binder jet") AND ("porosity" OR "sintering" OR "oxygen" OR "carbon" OR "shrinkage" OR "HIP" OR "debinding"))';

export const DEFECT_MECHANISM_SPECS = Object.freeze([
  // LPBF (10 + 1 HIP bonus = 11)
  { doi: '10.1016/j.jmatprotec.2014.06.005', process: 'LPBF', regime: ['keyhole'], defect_tags: ['porosity'], fallbackAuthor: 'King W.E.', fallbackYear: 2014 },
  { doi: '10.1016/j.addma.2014.08.002', process: 'LPBF', regime: ['lof', 'keyhole'], defect_tags: ['porosity'], fallbackAuthor: 'Gong H.', fallbackYear: 2014 },
  { doi: '10.1016/j.actamat.2015.06.004', process: 'LPBF', regime: ['lof', 'balling'], defect_tags: ['porosity', 'balling', 'spatter'], fallbackAuthor: 'Qiu C.', fallbackYear: 2015 },
  { doi: '10.1016/j.actamat.2016.02.014', process: 'LPBF', regime: ['keyhole'], defect_tags: ['porosity', 'spatter', 'denudation'], fallbackAuthor: 'Khairallah S.A.', fallbackYear: 2016 },
  { doi: '10.1016/j.matdes.2016.05.070', process: 'LPBF', regime: ['lof', 'keyhole'], defect_tags: ['porosity'], fallbackAuthor: 'Kasperovich G.', fallbackYear: 2016 },
  { doi: '10.1016/j.addma.2016.05.014', process: 'LPBF', regime: ['keyhole'], defect_tags: ['cracking', 'distortion'], fallbackAuthor: 'Parry L.', fallbackYear: 2016 },
  { doi: '10.1016/j.msea.2017.11.103', process: 'LPBF', regime: ['keyhole'], defect_tags: ['cracking', 'distortion'], fallbackAuthor: 'Ali H.', fallbackYear: 2018 },
  { doi: '10.1126/science.aav4687', process: 'LPBF', regime: ['transition', 'keyhole'], defect_tags: ['porosity'], fallbackAuthor: 'Cunningham R.', fallbackYear: 2019 },
  { doi: '10.1016/j.addma.2019.100835', process: 'LPBF', regime: ['keyhole'], defect_tags: ['porosity'], fallbackAuthor: 'Bayat M.', fallbackYear: 2019 },
  { doi: '10.3390/ma17184548', process: 'LPBF', regime: ['lof', 'keyhole'], defect_tags: ['porosity', 'cracking'], fallbackAuthor: 'Ramirez D.A.', fallbackYear: 2024 },
  { doi: '10.1007/s11661-016-3429-3', process: 'LPBF', regime: ['hip_closure'], defect_tags: ['porosity', 'open_pores'], fallbackAuthor: 'Tammas-Williams S.', fallbackYear: 2016 },

  // L-DED (10)
  { doi: '10.1016/j.actamat.2014.12.054', process: 'L-DED', regime: ['lof'], defect_tags: ['porosity', 'delamination'], fallbackAuthor: 'Carroll B.E.', fallbackYear: 2015 },
  { doi: '10.1016/j.jmatprotec.2014.07.030', process: 'L-DED', regime: ['keyhole'], defect_tags: ['distortion', 'cracking'], fallbackAuthor: 'Denlinger E.R.', fallbackYear: 2015 },
  { doi: '10.1016/j.msea.2015.12.026', process: 'L-DED', regime: ['lof', 'keyhole'], defect_tags: ['porosity', 'cracking'], fallbackAuthor: 'Sterling A.J.', fallbackYear: 2016 },
  { doi: '10.3390/ma11020284', process: 'L-DED', regime: ['lof'], defect_tags: ['porosity', 'delamination'], fallbackAuthor: 'Materials', fallbackYear: 2018 },
  { doi: '10.1016/j.addma.2019.02.001', process: 'L-DED', regime: ['keyhole'], defect_tags: ['distortion', 'delamination'], fallbackAuthor: 'Lu X.', fallbackYear: 2019 },
  { doi: '10.1007/s11837-020-04469-x', process: 'L-DED', regime: ['lof', 'keyhole'], defect_tags: ['porosity'], fallbackAuthor: 'Wolff S.J.', fallbackYear: 2020 },
  { doi: '10.1016/j.ijmachtools.2021.103743', process: 'L-DED', regime: ['keyhole'], defect_tags: ['porosity'], fallbackAuthor: 'Wolff S.J.', fallbackYear: 2021 },
  { doi: '10.1016/j.promfg.2021.06.019', process: 'L-DED', regime: ['keyhole'], defect_tags: ['porosity'], fallbackAuthor: 'Wang Q.', fallbackYear: 2021 },
  {
    doi: '',
    titleLookup: 'The Effect of Process-Induced Porosity on Fatigue Properties of Ti6Al4V Alloy via High-Power Direct Energy Deposition',
    scopusQuery: 'TITLE("The Effect of Process-Induced Porosity on Fatigue Properties of Ti6Al4V Alloy via High-Power Direct Energy Deposition")',
    process: 'L-DED',
    regime: ['lof', 'keyhole'],
    defect_tags: ['porosity', 'cracking'],
    fallbackAuthor: 'Lv F.',
    fallbackYear: 2022,
    fallbackJournal: 'Coatings'
  },
  { doi: '10.1089/3dp.2021.0101', process: 'L-DED', regime: ['lof'], defect_tags: ['porosity', 'cracking'], fallbackAuthor: 'Peng H.', fallbackYear: 2023 },

  // WAAM (10)
  { doi: '10.1016/j.jmatprotec.2012.02.002', process: 'WAAM', regime: ['excessive_hi'], defect_tags: ['slumping', 'porosity'], fallbackAuthor: 'Martina F.', fallbackYear: 2012 },
  { doi: '10.1007/s11661-012-1444-6', process: 'WAAM', regime: ['lof', 'excessive_hi'], defect_tags: ['porosity'], fallbackAuthor: 'Wang F.', fallbackYear: 2013 },
  { doi: '10.1016/j.jmatprotec.2013.04.012', process: 'WAAM', regime: ['excessive_hi'], defect_tags: ['distortion', 'cracking'], fallbackAuthor: 'Colegrove P.A.', fallbackYear: 2013 },
  { doi: '10.1179/1743284715Y.0000000073', process: 'WAAM', regime: ['lof', 'excessive_hi'], defect_tags: ['porosity', 'distortion'], fallbackAuthor: 'Williams S.W.', fallbackYear: 2016 },
  { doi: '10.1080/02670836.2016.1142704', process: 'WAAM', regime: ['excessive_hi'], defect_tags: ['distortion', 'cracking'], fallbackAuthor: 'Martina F.', fallbackYear: 2016 },
  { doi: '10.1016/j.jmatprotec.2018.03.014', process: 'WAAM', regime: ['excessive_hi'], defect_tags: ['oxidation_alpha_case', 'cracking'], fallbackAuthor: 'Bermingham M.J.', fallbackYear: 2018 },
  { doi: '10.1016/j.jmapro.2018.08.001', process: 'WAAM', regime: ['lof', 'excessive_hi'], defect_tags: ['porosity', 'delamination', 'cracking', 'distortion'], fallbackAuthor: 'Wu B.', fallbackYear: 2018 },
  { doi: '10.1016/j.addma.2018.08.004', process: 'WAAM', regime: ['excessive_hi'], defect_tags: ['slumping'], fallbackAuthor: 'Wu B.', fallbackYear: 2018 },
  { doi: '10.1016/j.addma.2019.04.026', process: 'WAAM', regime: ['lof', 'excessive_hi'], defect_tags: ['porosity', 'cracking'], fallbackAuthor: 'Biswal R.', fallbackYear: 2019 },
  { doi: '10.3390/pr11020612', process: 'WAAM', regime: ['excessive_hi'], defect_tags: ['slumping', 'oxidation_alpha_case'], fallbackAuthor: 'Baier D.', fallbackYear: 2023 },

  // Binder Jetting (7 verified)
  { doi: '10.1016/j.addma.2018.06.017', process: 'Binder Jetting', regime: ['under_sintered'], defect_tags: ['open_sinter_pores', 'porosity'], fallbackAuthor: 'Stevens E.', fallbackYear: 2018 },
  { doi: '10.1016/j.pmatsci.2020.100707', process: 'Binder Jetting', regime: ['under_sintered', 'over_sintered'], defect_tags: ['open_sinter_pores', 'cracking', 'slumping', 'distortion'], fallbackAuthor: 'Mostafaei A.', fallbackYear: 2021 },
  { doi: '10.3390/ma17153825', process: 'Binder Jetting', regime: ['under_sintered', 'over_sintered'], defect_tags: ['open_sinter_pores', 'interstitial_embrittlement', 'distortion'], fallbackAuthor: 'Materials', fallbackYear: 2024 },
  {
    doi: '',
    titleLookup: 'Influence of Different Powder Conditioning Strategies on Metal',
    scopusQuery: 'TITLE("Influence of Different Powder Conditioning Strategies on Metal") AND TITLE-ABS-KEY("Ti" OR "binder")',
    process: 'Binder Jetting',
    regime: ['under_sintered'],
    defect_tags: ['porosity', 'open_sinter_pores'],
    fallbackAuthor: 'Materials',
    fallbackYear: 2024,
    fallbackJournal: 'Materials'
  },
  { doi: '10.1016/j.cirp.2025.03.037', process: 'Binder Jetting', regime: ['under_sintered'], defect_tags: ['open_sinter_pores', 'cracking'], fallbackAuthor: 'Bhaduri D.', fallbackYear: 2025 },
  { doi: '10.1016/j.jallcom.2025.182196', process: 'Binder Jetting', regime: ['under_sintered', 'over_sintered'], defect_tags: ['porosity', 'interstitial_embrittlement'], fallbackAuthor: 'Zhu J.', fallbackYear: 2025 },
  { doi: '10.1080/17452759.2025.2547091', process: 'Binder Jetting', regime: ['over_sintered'], defect_tags: ['slumping', 'distortion', 'porosity'], fallbackAuthor: 'Virtual Phys. Prototyp.', fallbackYear: 2025 }
]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeTitleKey(title) {
  return String(title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function fetchScopusWithViewFallback({ query, count = 25, sort = '', apiKey, instToken }) {
  const headers = {
    Accept: 'application/json',
    'X-ELS-APIKey': apiKey
  };
  if (instToken) headers['X-ELS-Insttoken'] = instToken;

  for (const view of ['COMPLETE', 'STANDARD']) {
    const params = new URLSearchParams({ query, count: String(count), view });
    if (sort) params.set('sort', sort);
    const url = `${SCOPUS_ENDPOINT}?${params.toString()}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let res;
    try {
      res = await fetch(url, { headers, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }

    const rateRemaining = res.headers.get('x-ratelimit-remaining');
    const rateLimit = res.headers.get('x-ratelimit-limit');

    if ((res.status === 401 || res.status === 403) && view === 'COMPLETE') {
      await res.text().catch(() => '');
      await sleep(REQUEST_DELAY_MS);
      continue;
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Scopus HTTP ${res.status} (${view}): ${txt.slice(0, 180)}`);
    }

    const json = await res.json();
    const sr = json['search-results'] || {};
    const entries = Array.isArray(sr.entry) ? sr.entry : [];
    return {
      entries: entries.filter((e) => e && !e.error),
      viewUsed: view,
      rateRemaining,
      rateLimit
    };
  }
  throw new Error('Exhausted Scopus views without valid response.');
}

function inferDiscoveredBjTags(entry) {
  const hay = `${entry['dc:title'] || ''} ${entry['dc:description'] || ''}`.toLowerCase();
  const regimes = new Set();
  const tags = new Set(['porosity']);

  if (/under[- ]?sinter|open pore|green strength|low sinter|densification|neck/.test(hay)) {
    regimes.add('under_sintered');
    tags.add('open_sinter_pores');
  }
  if (/over[- ]?sinter|slump|sag|creep|shrinkage|distortion|warpage/.test(hay)) {
    regimes.add('over_sintered');
    if (/slump|sag|creep/.test(hay)) tags.add('slumping');
    if (/shrinkage|distortion|warp/.test(hay)) tags.add('distortion');
  }
  if (/oxygen|carbon|interstitial|embrittle|debind|burnout|alpha[- ]?case/.test(hay)) {
    tags.add('interstitial_embrittlement');
    if (/debind|crack/.test(hay)) tags.add('cracking');
  }
  if (/hip|hot isostatic/.test(hay)) {
    regimes.add('under_sintered');
    tags.add('open_sinter_pores');
  }
  if (regimes.size === 0) regimes.add('under_sintered');
  return {
    regime: Array.from(regimes),
    defect_tags: Array.from(tags)
  };
}

function normalizeDefectEntry(entry, spec, { viewUsed = 'STANDARD', fetchedAt = new Date().toISOString(), discovered = false } = {}) {
  const e = entry || {};
  const returnedDoi = typeof e['prism:doi'] === 'string' ? e['prism:doi'].trim() : '';
  const doi = returnedDoi || spec.doi || '';
  const doiLower = doi.toLowerCase();

  let authors = '';
  if (Array.isArray(e.author) && e.author.length > 0) {
    authors = e.author
      .map((a) => (a && (a.authname || `${a['given-name'] || ''} ${a.surname || ''}`.trim())) || '')
      .filter(Boolean)
      .join(', ');
  }
  if (!authors) {
    authors = (typeof e['dc:creator'] === 'string' && e['dc:creator'].trim()) || spec.fallbackAuthor || 'Unknown Authors';
  }

  let rawScopusLink = null;
  let rawOaLink = null;
  if (Array.isArray(e.link)) {
    const relScopus = e.link.find((l) => l && l['@ref'] === 'scopus' && l['@href']);
    if (relScopus) rawScopusLink = relScopus['@href'];
    const relFull = e.link.find((l) => l && l['@ref'] === 'scidir' && l['@href']);
    if (relFull) rawOaLink = relFull['@href'];
  }

  const doiUrl = doi ? sanitizeHttpsUrl(`https://doi.org/${doi}`) : null;
  const scopusUrl = sanitizeHttpsUrl(rawScopusLink) || doiUrl;
  const isOa = e.openaccessFlag === true || e.openaccess === '1' || e.openaccess === 1;
  const oaUrl = sanitizeHttpsUrl(spec.oaUrl || '') || (isOa ? sanitizeHttpsUrl(rawOaLink || doiUrl) : null);

  const coverDate = typeof e['prism:coverDate'] === 'string' ? e['prism:coverDate'].trim() : '';
  const yearMatch = coverDate.match(/^(\d{4})/);
  const year = yearMatch ? parseInt(yearMatch[1], 10) : (spec.fallbackYear || 2024);
  const citedByCount = Number.isFinite(parseInt(e['citedby-count'], 10)) ? parseInt(e['citedby-count'], 10) : 0;
  const journal = (typeof e['prism:publicationName'] === 'string' && e['prism:publicationName'].trim()) || spec.fallbackJournal || '';
  const title = (typeof e['dc:title'] === 'string' && e['dc:title'].trim()) || spec.titleLookup || `${spec.fallbackAuthor} (${year}) Ti-6Al-4V Defect Reference`;
  const abstractBody = typeof e['dc:description'] === 'string' ? e['dc:description'].trim() : '';

  return {
    eid: typeof e.eid === 'string' && e.eid.trim() ? e.eid.trim() : null,
    scopusId: typeof e['dc:identifier'] === 'string' && e['dc:identifier'].trim() ? e['dc:identifier'].trim() : null,
    doi,
    doiLower,
    manifestDoi: spec.doi || doi,
    title,
    authors,
    journal,
    year,
    coverDate: coverDate || null,
    citedByCount,
    openAccess: Boolean(isOa || oaUrl),
    oaUrl,
    scopusUrl,
    doiUrl,
    process: spec.process,
    regime: Array.from(new Set(spec.regime || [])),
    defect_tags: Array.from(new Set(spec.defect_tags || [])),
    discoveredFromScopus: Boolean(discovered),
    topic: DEFECT_TOPIC_LABEL,
    benchmark_eligible: false,
    params_extracted: false,
    abstract: viewUsed === 'COMPLETE' && abstractBody ? abstractBody : (abstractBody || null),
    viewUsed,
    fetchedAt
  };
}

function buildDefectSupabaseAbstract(rec) {
  const parts = [
    'Elsevier Scopus Indexed',
    `Topic: ${DEFECT_TOPIC_LABEL}`,
    `Process: ${rec.process}`,
    `Regime: ${rec.regime.join(',')}`,
    `Defects: ${rec.defect_tags.join(',')}`,
    `Cited: ${rec.citedByCount}`,
    `Journal: ${rec.journal || 'Peer-Reviewed'}`
  ];
  if (rec.doi) parts.push(`DOI: ${rec.doi}`);
  if (rec.oaUrl) parts.push(`OA: ${rec.oaUrl}`);
  if (rec.scopusUrl) parts.push(`Scopus: ${rec.scopusUrl}`);
  parts.push('Policy: benchmark_eligible=false,params_extracted=false');
  const header = `[${parts.join(' | ')}]`;
  const summary = rec.abstract || rec.title;
  return `${header} ${summary}`;
}

export async function main() {
  loadDotEnvFile();
  const dryRun = process.argv.includes('--dry-run');
  const localOnly = process.argv.includes('--local-only');

  const apiKey = (process.env.SCOPUS_API_KEY || process.env.ELSEVIER_API_KEY || '').trim();
  const instToken = (process.env.SCOPUS_INST_TOKEN || '').trim();
  const supabaseUrl = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supabaseKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();

  if (!apiKey) {
    console.error('Missing SCOPUS_API_KEY in .env or environment variables.');
    process.exit(1);
  }
  if (!localOnly && !dryRun && (!supabaseUrl || !supabaseKey)) {
    console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env (or pass --local-only).');
    process.exit(1);
  }

  const fetchedAt = new Date().toISOString();
  const scopusByDoi = new Map();
  const scopusByTitle = new Map();
  let batchRequests = 0;
  let retryRequests = 0;
  let lastRateRemaining = null;
  let lastRateLimit = null;

  const updateRateInfo = (res) => {
    if (res && res.rateRemaining !== null && res.rateRemaining !== undefined) {
      lastRateRemaining = res.rateRemaining;
    }
    if (res && res.rateLimit !== null && res.rateLimit !== undefined) {
      lastRateLimit = res.rateLimit;
    }
  };

  // 1. Batch DOI lookups in groups of 10 (count=25)
  const doiSpecs = DEFECT_MECHANISM_SPECS.filter((s) => Boolean(s.doi));
  const titleSpecs = DEFECT_MECHANISM_SPECS.filter((s) => !s.doi && s.titleLookup);

  for (let i = 0; i < doiSpecs.length; i += BATCH_CHUNK_SIZE) {
    if (batchRequests > 0) await sleep(REQUEST_DELAY_MS);
    const chunk = doiSpecs.slice(i, i + BATCH_CHUNK_SIZE);
    const query = chunk.map((spec) => `DOI("${spec.doi}")`).join(' OR ');
    batchRequests++;
    const res = await fetchScopusWithViewFallback({
      query,
      count: 25,
      apiKey,
      instToken
    });
    updateRateInfo(res);
    for (const entry of res.entries) {
      const d = String(entry['prism:doi'] || '').trim().toLowerCase();
      if (d) scopusByDoi.set(d, { entry, viewUsed: res.viewUsed });
    }
  }

  // 2. Individual fallback for any missed DOI
  const missedDois = [];
  for (const spec of doiSpecs) {
    const primary = spec.doi.toLowerCase();
    if (!scopusByDoi.has(primary)) {
      await sleep(REQUEST_DELAY_MS);
      retryRequests++;
      try {
        const res = await fetchScopusWithViewFallback({
          query: `DOI("${spec.doi}")`,
          count: 5,
          apiKey,
          instToken
        });
        updateRateInfo(res);
        if (res.entries.length > 0) {
          const entry = res.entries[0];
          const retDoi = String(entry['prism:doi'] || spec.doi).trim().toLowerCase();
          scopusByDoi.set(primary, { entry, viewUsed: res.viewUsed });
          if (retDoi) scopusByDoi.set(retDoi, { entry, viewUsed: res.viewUsed });
        } else {
          missedDois.push(spec.doi);
        }
      } catch (err) {
        console.warn(`Retry warning for DOI ${spec.doi}: ${err.message}`);
        missedDois.push(spec.doi);
      }
    }
  }

  // 3. Title lookups for Lv et al. (2022) and Materials (2024) powder conditioning
  for (const spec of titleSpecs) {
    await sleep(REQUEST_DELAY_MS);
    retryRequests++;
    let hit = null;
    try {
      const res = await fetchScopusWithViewFallback({
        query: spec.scopusQuery || `TITLE("${spec.titleLookup}")`,
        count: 5,
        apiKey,
        instToken
      });
      updateRateInfo(res);
      if (res.entries.length > 0) {
        const targetNorm = normalizeTitleKey(spec.titleLookup);
        const best = res.entries.find((e) => normalizeTitleKey(e['dc:title']).includes(targetNorm.slice(0, 28))) || res.entries[0];
        hit = { entry: best, viewUsed: res.viewUsed };
      } else {
        // Broader fallback query for title fragments
        await sleep(REQUEST_DELAY_MS);
        retryRequests++;
        const broader = await fetchScopusWithViewFallback({
          query: `TITLE-ABS-KEY("${spec.titleLookup.split(/\s+/).slice(0, 6).join(' ')}")`,
          count: 5,
          apiKey,
          instToken
        });
        updateRateInfo(broader);
        if (broader.entries.length > 0) {
          hit = { entry: broader.entries[0], viewUsed: broader.viewUsed };
        }
      }
    } catch (err) {
      console.warn(`Title lookup warning for "${spec.titleLookup}": ${err.message}`);
    }
    if (hit) {
      scopusByTitle.set(spec.titleLookup, hit);
    } else {
      console.warn(`Using manifest fallback metadata for unresolved title lookup: ${spec.titleLookup}`);
      scopusByTitle.set(spec.titleLookup, {
        entry: {
          'dc:title': spec.titleLookup,
          'dc:creator': spec.fallbackAuthor,
          'prism:coverDate': `${spec.fallbackYear}-01-01`,
          'prism:publicationName': spec.fallbackJournal || 'MDPI',
          'citedby-count': '0'
        },
        viewUsed: 'MANIFEST_FALLBACK'
      });
    }
  }

  const allRecords = [];
  const seenDoiSet = new Set();
  const seenTitleSet = new Set();

  for (const spec of DEFECT_MECHANISM_SPECS) {
    let hit;
    if (spec.doi) {
      hit = scopusByDoi.get(spec.doi.toLowerCase());
      if (!hit) {
        hit = {
          entry: {
            'prism:doi': spec.doi,
            'dc:creator': spec.fallbackAuthor,
            'prism:coverDate': `${spec.fallbackYear}-01-01`,
            'citedby-count': '0'
          },
          viewUsed: 'MANIFEST_FALLBACK'
        };
      }
    } else {
      hit = scopusByTitle.get(spec.titleLookup);
    }
    const rec = normalizeDefectEntry(hit.entry, spec, { viewUsed: hit.viewUsed, fetchedAt, discovered: false });
    if (rec.doiLower) seenDoiSet.add(rec.doiLower);
    seenTitleSet.add(normalizeTitleKey(rec.title));
    allRecords.push(rec);
  }

  // 4. Binder Jetting Auto-Discovery Query (fill to >= 10 BJ papers; append 3-5 top deduplicated hits)
  await sleep(REQUEST_DELAY_MS);
  batchRequests++;
  const bjDiscoveryRes = await fetchScopusWithViewFallback({
    query: BINDER_JETTING_DISCOVERY_QUERY,
    count: 10,
    sort: '-citedby-count',
    apiKey,
    instToken
  });
  updateRateInfo(bjDiscoveryRes);

  const currentBjCount = () => allRecords.filter((r) => r.process === 'Binder Jetting').length;
  let appendedBj = 0;
  for (const entry of bjDiscoveryRes.entries) {
    if (appendedBj >= 5 || (appendedBj >= 3 && currentBjCount() >= 10)) break;
    const rawDoi = typeof entry['prism:doi'] === 'string' ? entry['prism:doi'].trim() : '';
    const doiLower = rawDoi.toLowerCase();
    const tKey = normalizeTitleKey(entry['dc:title']);
    const hay = `${entry['dc:title'] || ''} ${entry['dc:description'] || ''}`.toLowerCase();
    if (!doiLower || seenDoiSet.has(doiLower) || (tKey && seenTitleSet.has(tKey))) continue;
    if (!/ti[- ]?6al[- ]?4v|ti6al4v|titanium/.test(hay) || !/binder/.test(hay)) continue;

    const inferred = inferDiscoveredBjTags(entry);
    const rec = normalizeDefectEntry(
      entry,
      {
        doi: rawDoi,
        process: 'Binder Jetting',
        regime: inferred.regime,
        defect_tags: inferred.defect_tags
      },
      { viewUsed: bjDiscoveryRes.viewUsed, fetchedAt, discovered: true }
    );
    seenDoiSet.add(doiLower);
    if (tKey) seenTitleSet.add(tKey);
    allRecords.push(rec);
    appendedBj++;
  }

  // 5. Load local CSV & js/dashboard-data.js
  const csvHeaders = ['paper_number', 'title', 'authors', 'year', 'am_process', 'material', 'pdf_filename'];
  const csvRaw = fs.readFileSync(CSV_PATH, 'utf8');
  const csvRows = parseCsvRfc4180(csvRaw);

  let ddTxt = fs.readFileSync(DASHBOARD_DATA_PATH, 'utf8');
  const dbMatch = ddTxt.match(/var PAPERS_DATABASE = (\[[\s\S]*?\n\]);/);
  if (!dbMatch) {
    throw new Error('Could not locate var PAPERS_DATABASE in js/dashboard-data.js');
  }
  const papersDb = JSON.parse(dbMatch[1]);

  let maxNum = Math.max(
    0,
    ...csvRows.map((r) => parseInt(r.paper_number, 10) || 0),
    ...papersDb.map((p) => parseInt(String(p.id || '').replace(/^P-0*/, ''), 10) || 0)
  );

  // Fetch existing Supabase rows if live cloud upsert is enabled
  let sbExisting = [];
  if (!localOnly && supabaseUrl && supabaseKey) {
    const sbGet = await fetch(`${supabaseUrl}/rest/v1/papers?select=id,paper_number,title,abstract&limit=500`, {
      headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` }
    });
    if (!sbGet.ok) {
      throw new Error(`Supabase GET papers failed with HTTP ${sbGet.status}`);
    }
    sbExisting = await sbGet.json();
  }

  const summaryRows = [];

  for (const rec of allRecords) {
    const titleNorm = normalizeTitleKey(rec.title);
    const manifestLower = String(rec.manifestDoi || '').toLowerCase();

    // Match existing PAPERS_DATABASE by DOI first, then normalized title
    const dbIdx = papersDb.findIndex((p) => {
      const pDoi = String(p.doi || '').trim().toLowerCase();
      if (pDoi && rec.doiLower && (pDoi === rec.doiLower || (manifestLower && pDoi === manifestLower))) {
        return true;
      }
      return titleNorm && normalizeTitleKey(p.title || '') === titleNorm;
    });

    let existingNum = null;
    if (dbIdx >= 0) {
      existingNum = parseInt(String(papersDb[dbIdx].id || '').replace(/^P-0*/, ''), 10) || null;
    }

    const assignedNum = existingNum || ++maxNum;
    const formattedId = `P-${assignedNum < 10 ? '0' + assignedNum : assignedNum}`;
    const existingEntry = dbIdx >= 0 ? papersDb[dbIdx] : null;
    const isExistingProtected = Boolean(
      existingEntry &&
      (existingEntry.benchmark_eligible === true ||
        existingEntry.params_extracted === true ||
        existingEntry.thermal_meltpool_proof === true ||
        existingEntry.active_learning_proof === true ||
        (existingNum && existingNum <= LEGACY_PROTECTED_PAPER_MAX))
    );

    let localStatus;
    if (dbIdx >= 0 && isExistingProtected) {
      // Non-destructive tag enrichment ONLY — never disturb LOPO-CV benchmark or Comparator rows!
      const mergedRegimes = Array.from(new Set([...(existingEntry.defectRegimes || []), ...rec.regime]));
      const mergedTags = Array.from(new Set([...(existingEntry.defectTags || []), ...rec.defect_tags]));
      papersDb[dbIdx] = {
        ...existingEntry,
        defect_mechanism_proof: true,
        defectRegimes: mergedRegimes,
        defectTags: mergedTags,
        ...(existingEntry.doi ? {} : rec.doi ? { doi: rec.doi } : {}),
        ...(existingEntry.doiUrl ? {} : rec.doiUrl ? { doiUrl: rec.doiUrl } : {}),
        ...(existingEntry.scopusUrl ? {} : rec.scopusUrl ? { scopusUrl: rec.scopusUrl } : {}),
        ...(existingEntry.oaUrl ? {} : rec.oaUrl ? { oaUrl: rec.oaUrl } : {}),
        ...(Number.isFinite(Number(existingEntry.citedByCount)) && Number(existingEntry.citedByCount) > 0
          ? {}
          : { citedByCount: rec.citedByCount })
      };
      localStatus = 'enriched-existing';
    } else {
      const dbEntry = {
        id: formattedId,
        author: buildShortAuthorLabel(rec.authors, rec.year),
        process: rec.process,
        topic: DEFECT_TOPIC_LABEL,
        defectRegimes: rec.regime,
        defectTags: rec.defect_tags,
        ...(rec.doi ? { doi: rec.doi } : {}),
        ...(rec.doiUrl ? { doiUrl: rec.doiUrl } : {}),
        ...(rec.oaUrl ? { oaUrl: rec.oaUrl } : {}),
        ...(rec.scopusUrl ? { scopusUrl: rec.scopusUrl } : {}),
        journal: rec.journal,
        year: rec.year,
        citedByCount: rec.citedByCount,
        type: 'DEFECT',
        treatment: `Scopus (${rec.citedByCount} citations)`,
        desc: `${rec.title} — ${rec.journal || 'Peer-Reviewed'} (${rec.year}, ${rec.citedByCount} citations).`,
        density: null,
        ys: null,
        uts: null,
        el: null,
        alloy: 'ti64_gr5',
        defect_mechanism_proof: true,
        benchmark_eligible: false,
        params_extracted: false,
        specimen_type: 'defect_mechanism_proof',
        exclusion_reason: 'Defect mechanism & porosity reference (excluded from LOPO-CV)'
      };
      if (dbIdx >= 0) {
        papersDb[dbIdx] = dbEntry;
        localStatus = 'updated';
      } else {
        papersDb.push(dbEntry);
        localStatus = 'inserted';
      }
    }

    // CSV upsert: protect legacy rows (paper_number <= 214) and existing DOI/title matches
    let csvIdx = csvRows.findIndex((r) => {
      const rNum = parseInt(r.paper_number, 10) || 0;
      if (rNum === assignedNum) return true;
      if (titleNorm && normalizeTitleKey(r.title) === titleNorm) return true;
      if (rec.doiLower && String(r.pdf_filename || '').toLowerCase().includes(rec.doiLower.replace(/[^a-z0-9]+/g, '_'))) {
        return true;
      }
      return false;
    });
    const matchedCsvNum = csvIdx >= 0 ? (parseInt(csvRows[csvIdx].paper_number, 10) || 0) : 0;
    const legacyCsvProtected = matchedCsvNum > 0 && matchedCsvNum <= LEGACY_PROTECTED_PAPER_MAX;

    if (!legacyCsvProtected && !(csvIdx >= 0 && isExistingProtected)) {
      const csvEntry = {
        paper_number: String(assignedNum),
        title: rec.title,
        authors: rec.authors,
        year: String(rec.year),
        am_process: rec.process,
        material: 'Ti-6Al-4V',
        pdf_filename: formatCsvPdfFilename(rec)
      };
      if (csvIdx >= 0) csvRows[csvIdx] = csvEntry;
      else csvRows.push(csvEntry);
    }

    // Supabase upsert
    let supabaseStatus = dryRun ? 'dry-run' : (localOnly ? 'local-only' : 'pending');
    if (!dryRun && !localOnly) {
      const sbMatch = sbExisting.find((row) => {
        const absLow = String(row.abstract || '').toLowerCase();
        const tNorm = normalizeTitleKey(row.title);
        const rowNum = Number(row.paper_number);
        const matchesDoi =
          (rec.doiLower && absLow.includes(rec.doiLower)) ||
          (manifestLower && absLow.includes(manifestLower));
        const matchesAssignedNum = Number.isFinite(rowNum) && rowNum === assignedNum;
        const matchesTitle = titleNorm && tNorm === titleNorm;
        return matchesDoi || matchesAssignedNum || matchesTitle;
      });

      const sbRowNum = sbMatch ? Number(sbMatch.paper_number) : assignedNum;
      const sbLegacyProtected = Boolean(
        sbMatch &&
        ((Number.isFinite(sbRowNum) && sbRowNum <= LEGACY_PROTECTED_PAPER_MAX) ||
          isExistingProtected)
      );

      if (sbLegacyProtected) {
        supabaseStatus = 'legacy-preserved';
      } else {
        const sbPayload = {
          paper_number: assignedNum,
          title: rec.title,
          authors: rec.authors,
          year: rec.year,
          am_process: rec.process,
          material: 'Ti-6Al-4V',
          pdf_filename: formatCsvPdfFilename(rec),
          abstract: buildDefectSupabaseAbstract(rec)
        };

        let sbRes;
        if (sbMatch && sbMatch.id) {
          sbRes = await fetch(`${supabaseUrl}/rest/v1/papers?id=eq.${encodeURIComponent(sbMatch.id)}`, {
            method: 'PATCH',
            headers: {
              apikey: supabaseKey,
              Authorization: `Bearer ${supabaseKey}`,
              'Content-Type': 'application/json',
              Prefer: 'return=representation'
            },
            body: JSON.stringify(sbPayload)
          });
        } else {
          sbRes = await fetch(`${supabaseUrl}/rest/v1/papers`, {
            method: 'POST',
            headers: {
              apikey: supabaseKey,
              Authorization: `Bearer ${supabaseKey}`,
              'Content-Type': 'application/json',
              Prefer: 'resolution=merge-duplicates,return=representation'
            },
            body: JSON.stringify(sbPayload)
          });
        }

        if (!sbRes.ok) {
          const errBody = await sbRes.text().catch(() => '');
          throw new Error(`Supabase upsert failed for ${formattedId} (${rec.doi}): HTTP ${sbRes.status} ${errBody.slice(0, 180)}`);
        }
        supabaseStatus = String(sbRes.status);
      }
    }

    summaryRows.push({
      paper_id: formattedId,
      process: rec.process,
      regime: rec.regime.join(','),
      defect_tags: rec.defect_tags.join(','),
      doi: rec.doi || '(title-only)',
      year: rec.year,
      citedByCount: rec.citedByCount,
      localStatus,
      supabaseStatus
    });
  }

  const byProcess = {
    LPBF: allRecords.filter((r) => r.process === 'LPBF').length,
    'L-DED': allRecords.filter((r) => r.process === 'L-DED').length,
    WAAM: allRecords.filter((r) => r.process === 'WAAM').length,
    'Binder Jetting': allRecords.filter((r) => r.process === 'Binder Jetting').length
  };

  if (!dryRun) {
    fs.writeFileSync(CSV_PATH, serializeCsv(csvHeaders, csvRows), 'utf8');

    const serializedDb = 'var PAPERS_DATABASE = [\n  ' + papersDb.map((o) => JSON.stringify(o)).join(',\n  ') + '\n];';
    ddTxt = ddTxt.replace(dbMatch[0], serializedDb);
    fs.writeFileSync(DASHBOARD_DATA_PATH, ddTxt, 'utf8');

    const proofOut = {
      generatedAt: fetchedAt,
      source: 'Elsevier Scopus Search API',
      topic: DEFECT_TOPIC_LABEL,
      totalCount: allRecords.length,
      discoveredBinderJettingCount: appendedBj,
      byProcess,
      references: allRecords.map((r, i) => ({
        paperId: summaryRows[i].paper_id,
        ...r
      }))
    };
    fs.writeFileSync(REF_JSON_PATH, JSON.stringify(proofOut, null, 2) + '\n', 'utf8');
  }

  console.log(`\n${dryRun ? '[DRY RUN] ' : ''}Defect-Mechanism Scopus + Supabase Sync Summary (${summaryRows.length} papers | batches=${batchRequests}, retries=${retryRequests}, discoveredBJ=${appendedBj}):`);
  console.log('Process breakdown:', byProcess);
  if (lastRateRemaining !== null) {
    console.log(`Scopus X-RateLimit-Remaining: ${lastRateRemaining}${lastRateLimit ? ` / ${lastRateLimit}` : ''}`);
  }
  if (missedDois.length > 0) {
    console.warn(`Fallback DOIs (0 Scopus hits): ${missedDois.join(', ')}`);
  }
  console.table(summaryRows);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('Defect-mechanism sync failed:', err && err.message ? err.message : err);
    process.exit(1);
  });
}
