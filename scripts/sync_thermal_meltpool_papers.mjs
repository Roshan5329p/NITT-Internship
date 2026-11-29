#!/usr/bin/env node
/**
 * Idempotent Ti-6Al-4V Melt Pool & Thermal Gradient Literature Sync
 * Fetches verified Elsevier Scopus metadata for 30 Ti-6Al-4V thermal gradient (G),
 * cooling rate (T-dot), and temperature-field papers in quota-safe batches of 10 DOIs,
 * writes structured metadata to data/thermal_meltpool_references.json, and upserts into
 * data/ti64_papers.csv, js/dashboard-data.js, and Supabase `papers` table —
 * strictly excluded from LOPO-CV training and #litMlComparatorCard.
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
const REF_JSON_PATH = path.join(ROOT, 'data', 'thermal_meltpool_references.json');

const SCOPUS_ENDPOINT = 'https://api.elsevier.com/content/search/scopus';
const REQUEST_DELAY_MS = 350;
const REQUEST_TIMEOUT_MS = 15000;
const BATCH_CHUNK_SIZE = 10;
const LEGACY_PROTECTED_PAPER_MAX = 214;

export const THERMAL_TOPIC_LABEL = 'Thermal Gradients & Melt Pool';

export const THERMAL_THEME_LABELS = Object.freeze({
  thermal_gradients_cfd: 'Thermal Gradients & CFD',
  thermal_cycles_cct: 'Thermal Cycles & CCT',
  insitu_thermography: 'In-Situ Thermography',
  cross_process_review: 'Cross-Process Reviews'
});

export const THERMAL_MELTPOOL_SPECS = Object.freeze([
  // 1. thermal_gradients_cfd (10)
  {
    doi: '10.3390/met9121270',
    theme: 'thermal_gradients_cfd',
    process: 'LPBF',
    fallbackAuthor: 'Ding Y.',
    fallbackYear: 2019
  },
  {
    doi: '10.1089/3dp.2021.0161',
    theme: 'thermal_gradients_cfd',
    process: 'LPBF',
    fallbackAuthor: 'Du W.',
    fallbackYear: 2023
  },
  {
    doi: '10.1089/3dp.2021.0159',
    theme: 'thermal_gradients_cfd',
    process: 'L-DED',
    fallbackAuthor: 'Wang Z.',
    fallbackYear: 2023
  },
  {
    doi: '10.3390/met15010083',
    theme: 'thermal_gradients_cfd',
    process: 'LPBF',
    fallbackAuthor: 'Fang Z.',
    fallbackYear: 2025
  },
  {
    doi: '10.3390/ma18020368',
    theme: 'thermal_gradients_cfd',
    process: 'LPBF',
    fallbackAuthor: 'Mohammadkamal K.',
    fallbackYear: 2025
  },
  {
    doi: '10.3390/ma15082850',
    theme: 'thermal_gradients_cfd',
    process: 'LPBF',
    fallbackAuthor: 'Ao X.',
    fallbackYear: 2022
  },
  {
    doi: '10.3390/ma15217585',
    theme: 'thermal_gradients_cfd',
    process: 'LPBF',
    fallbackAuthor: 'Xu Z.',
    fallbackYear: 2022
  },
  {
    doi: '10.3390/ma14133749',
    theme: 'thermal_gradients_cfd',
    process: 'LPBF',
    fallbackAuthor: 'Wu T.',
    fallbackYear: 2021
  },
  {
    doi: '10.3390/coatings12111610',
    theme: 'thermal_gradients_cfd',
    process: 'L-DED',
    fallbackAuthor: 'Liu J.',
    fallbackYear: 2022
  },
  {
    doi: '10.3390/coatings12060808',
    theme: 'thermal_gradients_cfd',
    process: 'L-DED',
    fallbackAuthor: 'Zhai X.',
    fallbackYear: 2022
  },

  // 2. thermal_cycles_cct (5)
  {
    doi: '10.3390/ma14112985',
    theme: 'thermal_cycles_cct',
    process: 'L-DED',
    fallbackAuthor: 'Tchuindjang J.T.',
    fallbackYear: 2021
  },
  {
    doi: '10.3390/met8080633',
    theme: 'thermal_cycles_cct',
    process: 'Multi-AM',
    fallbackAuthor: 'Salsi E.',
    fallbackYear: 2018
  },
  {
    doi: '10.3390/ma13214935',
    theme: 'thermal_cycles_cct',
    process: 'L-DED',
    fallbackAuthor: 'Chua B.L.',
    fallbackYear: 2020
  },
  {
    doi: '10.3390/ma17133307',
    theme: 'thermal_cycles_cct',
    process: 'L-DED',
    fallbackAuthor: 'Halder C.',
    fallbackYear: 2024
  },
  {
    doi: '10.3390/ma14092278',
    theme: 'thermal_cycles_cct',
    process: 'LPBF',
    fallbackAuthor: 'Xing W.',
    fallbackYear: 2021
  },

  // 3. insitu_thermography (7)
  {
    doi: '10.1016/j.dib.2016.02.084',
    theme: 'insitu_thermography',
    process: 'L-DED',
    fallbackAuthor: 'Marshall G.J.',
    fallbackYear: 2016
  },
  {
    doi: '10.1038/s41598-017-16760-0',
    theme: 'insitu_thermography',
    process: 'LPBF',
    fallbackAuthor: 'Kenel C.',
    fallbackYear: 2017
  },
  {
    doi: '10.3390/s24155020',
    theme: 'insitu_thermography',
    process: 'L-DED',
    fallbackAuthor: 'Wang Y.',
    fallbackYear: 2024
  },
  {
    doi: '10.1038/s41598-022-26758-y',
    theme: 'insitu_thermography',
    process: 'L-DED',
    fallbackAuthor: 'Yoon Y.',
    fallbackYear: 2022
  },
  {
    doi: '10.3390/ma16144920',
    theme: 'insitu_thermography',
    process: 'LPBF',
    fallbackAuthor: 'Akwaboa S.',
    fallbackYear: 2023
  },
  {
    doi: '10.1038/s41598-017-11243-8',
    theme: 'insitu_thermography',
    process: 'EBM',
    fallbackAuthor: 'Smith D.H.',
    fallbackYear: 2017
  },
  {
    doi: '10.3791/56966-v',
    fallbackDoi: '10.3791/56966',
    theme: 'insitu_thermography',
    process: 'L-DED',
    fallbackAuthor: 'Saboori A.',
    fallbackYear: 2018
  },

  // 4. cross_process_review (8)
  {
    doi: '10.3390/met13020287',
    theme: 'cross_process_review',
    process: 'Multi-AM',
    fallbackAuthor: 'Yadav D.K.',
    fallbackYear: 2023
  },
  {
    doi: '10.3390/met12060986',
    theme: 'cross_process_review',
    process: 'LPBF',
    fallbackAuthor: 'Bartolomeu F.',
    fallbackYear: 2022
  },
  {
    doi: '10.1080/17452759.2024.2446952',
    theme: 'cross_process_review',
    process: 'LPBF',
    fallbackAuthor: 'Ni W.',
    fallbackYear: 2025
  },
  {
    doi: '10.3390/app10030764',
    theme: 'cross_process_review',
    process: 'L-DED',
    fallbackAuthor: 'Zhong Y.',
    fallbackYear: 2020
  },
  {
    doi: '10.1371/journal.pone.0221198',
    theme: 'cross_process_review',
    process: 'LPBF',
    fallbackAuthor: 'Majumdar T.',
    fallbackYear: 2019
  },
  {
    doi: '10.3390/ma17081862',
    theme: 'cross_process_review',
    process: 'WAAM',
    fallbackAuthor: 'Chen X.',
    fallbackYear: 2024
  },
  {
    doi: '10.3390/met10060701',
    theme: 'cross_process_review',
    process: 'WAAM',
    fallbackAuthor: 'Mishurova T.',
    fallbackYear: 2020
  },
  {
    doi: '10.1080/17452759.2024.2368659',
    theme: 'cross_process_review',
    process: 'L-DED',
    fallbackAuthor: 'Fu Z.',
    fallbackYear: 2024
  }
]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchScopusWithViewFallback({ query, count = 25, apiKey, instToken }) {
  const headers = {
    Accept: 'application/json',
    'X-ELS-APIKey': apiKey
  };
  if (instToken) headers['X-ELS-Insttoken'] = instToken;

  for (const view of ['COMPLETE', 'STANDARD']) {
    const params = new URLSearchParams({ query, count: String(count), view });
    const url = `${SCOPUS_ENDPOINT}?${params.toString()}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let res;
    try {
      res = await fetch(url, { headers, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }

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
    return { entries: entries.filter((e) => e && !e.error), viewUsed: view };
  }
  throw new Error('Exhausted Scopus views without valid response.');
}

function normalizeThermalEntry(entry, spec, { viewUsed = 'STANDARD', fetchedAt = new Date().toISOString() } = {}) {
  const e = entry || {};
  const returnedDoi = typeof e['prism:doi'] === 'string' ? e['prism:doi'].trim() : '';
  const doi = returnedDoi || spec.doi;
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

  const doiUrl = sanitizeHttpsUrl(`https://doi.org/${doi}`);
  const scopusUrl = sanitizeHttpsUrl(rawScopusLink) || doiUrl;
  const isOa = e.openaccessFlag === true || e.openaccess === '1' || e.openaccess === 1;
  const oaUrl = sanitizeHttpsUrl(spec.oaUrl || '') || (isOa ? sanitizeHttpsUrl(rawOaLink || doiUrl) : null);

  const coverDate = typeof e['prism:coverDate'] === 'string' ? e['prism:coverDate'].trim() : '';
  const yearMatch = coverDate.match(/^(\d{4})/);
  const year = yearMatch ? parseInt(yearMatch[1], 10) : (spec.fallbackYear || 2024);
  const citedByCount = Number.isFinite(parseInt(e['citedby-count'], 10)) ? parseInt(e['citedby-count'], 10) : 0;
  const journal = (typeof e['prism:publicationName'] === 'string' && e['prism:publicationName'].trim()) || '';
  const title = (typeof e['dc:title'] === 'string' && e['dc:title'].trim()) || `${spec.fallbackAuthor} (${year}) Ti-6Al-4V Thermal Reference`;
  const abstractBody = typeof e['dc:description'] === 'string' ? e['dc:description'].trim() : '';

  return {
    eid: typeof e.eid === 'string' && e.eid.trim() ? e.eid.trim() : null,
    scopusId: typeof e['dc:identifier'] === 'string' && e['dc:identifier'].trim() ? e['dc:identifier'].trim() : null,
    doi,
    doiLower,
    manifestDoi: spec.doi,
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
    process: spec.process || 'Multi-AM',
    theme: spec.theme,
    themeLabel: THERMAL_THEME_LABELS[spec.theme] || spec.theme,
    topic: THERMAL_TOPIC_LABEL,
    abstract: viewUsed === 'COMPLETE' && abstractBody ? abstractBody : (abstractBody || null),
    viewUsed,
    fetchedAt
  };
}

function buildThermalSupabaseAbstract(rec) {
  const parts = [
    'Elsevier Scopus Indexed',
    `Topic: ${THERMAL_TOPIC_LABEL}`,
    `Theme: ${rec.theme}`,
    `Cited: ${rec.citedByCount}`,
    `Journal: ${rec.journal || 'Peer-Reviewed'}`,
    `DOI: ${rec.doi}`
  ];
  if (rec.oaUrl) parts.push(`OA: ${rec.oaUrl}`);
  if (rec.scopusUrl) parts.push(`Scopus: ${rec.scopusUrl}`);
  const header = `[${parts.join(' | ')}]`;
  const summary = rec.abstract || rec.title;
  return `${header} ${summary}`;
}

function determinePublicationType(theme) {
  if (theme === 'cross_process_review') return 'REV';
  if (theme === 'insitu_thermography') return 'EXP';
  return 'MOD';
}

function normalizeTitleKey(title) {
  return String(title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export async function main() {
  loadDotEnvFile();
  const dryRun = process.argv.includes('--dry-run');

  const apiKey = (process.env.SCOPUS_API_KEY || process.env.ELSEVIER_API_KEY || '').trim();
  const instToken = (process.env.SCOPUS_INST_TOKEN || '').trim();
  const supabaseUrl = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const supabaseKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();

  if (!apiKey) {
    console.error('Missing SCOPUS_API_KEY in .env or environment variables.');
    process.exit(1);
  }
  if (!supabaseUrl || !supabaseKey) {
    console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.');
    process.exit(1);
  }

  const fetchedAt = new Date().toISOString();
  const scopusByDoi = new Map();
  let batchRequests = 0;
  let retryRequests = 0;

  // 1. Chunked Scopus batch retrieval (10 DOIs per request, count=25)
  for (let i = 0; i < THERMAL_MELTPOOL_SPECS.length; i += BATCH_CHUNK_SIZE) {
    if (batchRequests > 0) await sleep(REQUEST_DELAY_MS);
    const chunk = THERMAL_MELTPOOL_SPECS.slice(i, i + BATCH_CHUNK_SIZE);
    const query = chunk.map((spec) => `DOI("${spec.doi}")`).join(' OR ');
    batchRequests++;
    const { entries, viewUsed } = await fetchScopusWithViewFallback({
      query,
      count: 25,
      apiKey,
      instToken
    });
    for (const entry of entries) {
      const d = String(entry['prism:doi'] || '').trim().toLowerCase();
      if (d) scopusByDoi.set(d, { entry, viewUsed });
    }
  }

  // 2. Individual fallback for any missed DOI (including 10.3791/56966-v -> 10.3791/56966)
  const missedSpecs = [];
  for (const spec of THERMAL_MELTPOOL_SPECS) {
    const primary = spec.doi.toLowerCase();
    const alt = spec.fallbackDoi ? spec.fallbackDoi.toLowerCase() : '';
    const hit = scopusByDoi.get(primary) || (alt ? scopusByDoi.get(alt) : null);
    if (!hit) {
      await sleep(REQUEST_DELAY_MS);
      retryRequests++;
      let found = null;
      const { entries, viewUsed } = await fetchScopusWithViewFallback({
        query: `DOI("${spec.doi}")`,
        count: 5,
        apiKey,
        instToken
      });
      if (entries.length > 0) {
        found = { entry: entries[0], viewUsed };
      } else if (spec.fallbackDoi) {
        await sleep(REQUEST_DELAY_MS);
        retryRequests++;
        const retryRes = await fetchScopusWithViewFallback({
          query: `DOI("${spec.fallbackDoi}")`,
          count: 5,
          apiKey,
          instToken
        });
        if (retryRes.entries.length > 0) {
          found = { entry: retryRes.entries[0], viewUsed: retryRes.viewUsed };
        }
      }
      if (found) {
        const retDoi = String(found.entry['prism:doi'] || spec.doi).trim().toLowerCase();
        scopusByDoi.set(primary, found);
        if (retDoi) scopusByDoi.set(retDoi, found);
      } else {
        missedSpecs.push(spec.doi);
      }
    }
  }

  if (missedSpecs.length > 0) {
    throw new Error(`Scopus returned 0 hits after retry for ${missedSpecs.length} DOI(s): ${missedSpecs.join(', ')}`);
  }

  const allRecords = THERMAL_MELTPOOL_SPECS.map((spec) => {
    const primary = spec.doi.toLowerCase();
    const alt = spec.fallbackDoi ? spec.fallbackDoi.toLowerCase() : '';
    const hit = scopusByDoi.get(primary) || (alt ? scopusByDoi.get(alt) : null);
    return normalizeThermalEntry(hit.entry, spec, { viewUsed: hit.viewUsed, fetchedAt });
  });

  // 3. Load local CSV & js/dashboard-data.js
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

  // 4. Fetch existing Supabase rows so upserts remain strictly idempotent
  const sbGet = await fetch(`${supabaseUrl}/rest/v1/papers?select=id,paper_number,title,abstract&limit=500`, {
    headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` }
  });
  if (!sbGet.ok) {
    throw new Error(`Supabase GET papers failed with HTTP ${sbGet.status}`);
  }
  const sbExisting = await sbGet.json();

  const summaryRows = [];

  for (const rec of allRecords) {
    const manifestLower = rec.manifestDoi.toLowerCase();
    // Match PAPERS_DATABASE strictly by DOI so legacy benchmark entries (e.g. P-08 Halder) are never overwritten
    const dbIdx = papersDb.findIndex((p) => {
      const pDoi = String(p.doi || '').trim().toLowerCase();
      return pDoi && (pDoi === rec.doiLower || pDoi === manifestLower);
    });

    const titleNorm = normalizeTitleKey(rec.title);
    let existingNum = null;
    if (dbIdx >= 0) {
      existingNum = parseInt(String(papersDb[dbIdx].id || '').replace(/^P-0*/, ''), 10) || null;
    }

    const assignedNum = existingNum || ++maxNum;
    const formattedId = `P-${assignedNum < 10 ? '0' + assignedNum : assignedNum}`;
    const localStatus = dbIdx >= 0 ? 'updated' : 'inserted';

    // CSV upsert: protect legacy rows (paper_number <= 214, e.g. #19 Halder) from duplication or number changes
    let csvIdx = csvRows.findIndex((r) => (parseInt(r.paper_number, 10) || 0) === assignedNum);
    let legacyCsvProtected = false;
    if (csvIdx < 0) {
      const titleMatchIdx = csvRows.findIndex((r) => normalizeTitleKey(r.title) === titleNorm);
      if (titleMatchIdx >= 0) {
        const legacyNum = parseInt(csvRows[titleMatchIdx].paper_number, 10) || 0;
        if (legacyNum > 0 && legacyNum <= LEGACY_PROTECTED_PAPER_MAX) {
          legacyCsvProtected = true;
        } else {
          csvIdx = titleMatchIdx;
        }
      }
    }

    if (!legacyCsvProtected) {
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

    const dbEntry = {
      id: formattedId,
      author: buildShortAuthorLabel(rec.authors, rec.year),
      process: rec.process,
      topic: THERMAL_TOPIC_LABEL,
      thermalTheme: rec.theme,
      doi: rec.doi,
      ...(rec.doiUrl ? { doiUrl: rec.doiUrl } : {}),
      ...(rec.oaUrl ? { oaUrl: rec.oaUrl } : {}),
      ...(rec.scopusUrl ? { scopusUrl: rec.scopusUrl } : {}),
      journal: rec.journal,
      year: rec.year,
      citedByCount: rec.citedByCount,
      type: determinePublicationType(rec.theme),
      treatment: `Scopus (${rec.citedByCount} citations)`,
      desc: `${rec.title} — ${rec.journal || 'Peer-Reviewed'} (${rec.year}, ${rec.citedByCount} citations).`,
      density: null,
      ys: null,
      uts: null,
      el: null,
      alloy: 'ti64_gr5',
      thermal_meltpool_proof: true,
      benchmark_eligible: false,
      params_extracted: false,
      specimen_type: 'thermal_meltpool_proof',
      exclusion_reason: 'Thermal gradient, cooling rate & melt pool reference (excluded from LOPO-CV)'
    };

    if (dbIdx >= 0) papersDb[dbIdx] = dbEntry;
    else papersDb.push(dbEntry);

    // Supabase upsert: match by DOI in abstract OR assigned paper_number (>214) OR non-legacy title match
    const sbPayload = {
      paper_number: assignedNum,
      title: rec.title,
      authors: rec.authors,
      year: rec.year,
      am_process: rec.process,
      material: 'Ti-6Al-4V',
      pdf_filename: formatCsvPdfFilename(rec),
      abstract: buildThermalSupabaseAbstract(rec)
    };

    const sbMatch = sbExisting.find((row) => {
      const absLow = String(row.abstract || '').toLowerCase();
      const tNorm = normalizeTitleKey(row.title);
      const rowNum = Number(row.paper_number);
      const matchesDoi =
        (rec.doiLower && absLow.includes(rec.doiLower)) ||
        (manifestLower && absLow.includes(manifestLower));
      const matchesAssignedNum = Number.isFinite(rowNum) && rowNum === assignedNum;
      const matchesNonLegacyTitle =
        Number.isFinite(rowNum) && rowNum > LEGACY_PROTECTED_PAPER_MAX && tNorm === titleNorm;
      return matchesDoi || matchesAssignedNum || matchesNonLegacyTitle;
    });

    let supabaseStatus = 'dry-run';
    if (!dryRun) {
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

    summaryRows.push({
      paper_id: formattedId,
      doi: rec.doi,
      theme: rec.theme,
      process: rec.process,
      year: rec.year,
      citedByCount: rec.citedByCount,
      localStatus: legacyCsvProtected ? `${localStatus} (csv-legacy)` : localStatus,
      supabaseStatus
    });
  }

  const byTheme = {
    thermal_gradients_cfd: allRecords.filter((r) => r.theme === 'thermal_gradients_cfd').length,
    thermal_cycles_cct: allRecords.filter((r) => r.theme === 'thermal_cycles_cct').length,
    insitu_thermography: allRecords.filter((r) => r.theme === 'insitu_thermography').length,
    cross_process_review: allRecords.filter((r) => r.theme === 'cross_process_review').length
  };

  if (!dryRun) {
    fs.writeFileSync(CSV_PATH, serializeCsv(csvHeaders, csvRows), 'utf8');

    const serializedDb = 'var PAPERS_DATABASE = [\n  ' + papersDb.map((o) => JSON.stringify(o)).join(',\n  ') + '\n];';
    ddTxt = ddTxt.replace(dbMatch[0], serializedDb);
    fs.writeFileSync(DASHBOARD_DATA_PATH, ddTxt, 'utf8');

    const proofOut = {
      generatedAt: fetchedAt,
      source: 'Elsevier Scopus Search API',
      topic: THERMAL_TOPIC_LABEL,
      totalCount: allRecords.length,
      byTheme,
      references: allRecords.map((r, i) => ({
        paperId: summaryRows[i].paper_id,
        ...r
      }))
    };
    fs.writeFileSync(REF_JSON_PATH, JSON.stringify(proofOut, null, 2) + '\n', 'utf8');
  }

  console.log(`\n${dryRun ? '[DRY RUN] ' : ''}Thermal & Melt Pool Scopus + Supabase Sync Summary (${summaryRows.length} papers | batches=${batchRequests}, retries=${retryRequests}):`);
  console.log('Theme breakdown:', byTheme);
  console.table(summaryRows);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('Thermal Melt Pool sync failed:', err && err.message ? err.message : err);
    process.exit(1);
  });
}
