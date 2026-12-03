#!/usr/bin/env node
/**
 * Idempotent Benchmark DOI Audit & Verified Backfill Script
 *
 * Audits all benchmark-eligible Ti-6Al-4V studies in `js/dashboard-data.js` across
 * LPBF, L-DED, WAAM, and Binder Jetting, resolves missing DOIs strictly via local
 * verified Scopus catalogs, Elsevier Scopus API (SCOPUS_API_KEY), and Crossref API
 * (https://api.crossref.org/works) with strict author + year (+/-1) + normalized title
 * similarity (>= 0.85) checks. Never fabricates DOIs.
 *
 * Usage:
 *   node scripts/backfill_benchmark_dois.mjs --dry-run
 *   node scripts/backfill_benchmark_dois.mjs
 */
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { parseCsvRfc4180 } from './clean_benchmark_corpus.mjs';
import { loadDotEnvFile, escapeCsvCell, sanitizeHttpsUrl } from './sync_active_learning_papers.mjs';

const ROOT = process.cwd();
const CSV_PATH = path.join(ROOT, 'data', 'ti64_papers.csv');
const DASHBOARD_DATA_PATH = path.join(ROOT, 'js', 'dashboard-data.js');

const SCOPUS_ENDPOINT = 'https://api.elsevier.com/content/search/scopus';
const CROSSREF_ENDPOINT = 'https://api.crossref.org/works';
const REQUEST_TIMEOUT_MS = 9000;
const REQUEST_DELAY_MS = 120;
const LOOKUP_CONCURRENCY = 4;
const DOI_REGEX = /^10\.\d{4,9}\/[-._;()/:A-Z0-9]+$/i;

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'is',
  'of', 'on', 'or', 'the', 'to', 'using', 'via', 'with', 'under', 'during'
]);

export function normalizeVerifiedDoi(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let s = raw.trim();
  s = s.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '').trim();
  s = s.replace(/[.,;)\]]+$/, '');
  return DOI_REGEX.test(s) ? s : '';
}

export function buildCanonicalDoiUrl(cleanDoi) {
  const valid = normalizeVerifiedDoi(cleanDoi);
  if (!valid) return '';
  const encoded = valid
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return sanitizeHttpsUrl(`https://doi.org/${encoded}`) || '';
}

function foldAscii(str) {
  return String(str || '')
    .replace(/\s*\(\d+\s+citations\)\.?$/i, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\p{Pd}/gu, '-')
    .toLowerCase();
}

function expandDomainAliases(str) {
  return foldAscii(str)
    .replace(/ti[\s-]*6[\s-]*al[\s-]*4[\s-]*v(\s+eli)?/g, 'ti6al4v')
    .replace(/\b(selective laser melting|laser[-\s]+powder bed fusion|powder bed fusion|pbf-lb|lpbf|slm)\b/g, 'lpbf')
    .replace(/\b(additively manufactured|additive manufacturing|am)\b/g, 'am')
    .replace(/\b(coaxial wire laser metal deposition|direct laser metal deposition|laser metal deposition|laser-directed energy deposition|directed energy deposition|w-ded|l-ded|lmd|ded)\b/g, 'ded')
    .replace(/\b(wire\s*\+?\s*arc additive manufacturing|waam)\b/g, 'waam');
}

function tokenizeTitle(str) {
  return foldAscii(str)
    .replace(/ti[\s-]*6[\s-]*al[\s-]*4[\s-]*v/g, 'ti6al4v')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

function cleanNormStr(str) {
  return foldAscii(str)
    .replace(/ti[\s-]*6[\s-]*al[\s-]*4[\s-]*v/g, 'ti6al4v')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function computeTitleSimilarity(expectedTitle, candidateTitle) {
  const a = cleanNormStr(expectedTitle);
  const b = cleanNormStr(candidateTitle);
  if (!a || !b) return 0;
  if (a === b) return 1.0;

  // Bigram Dice coefficient on normalized string
  const bigrams = (s) => {
    const map = new Map();
    for (let i = 0; i < s.length - 1; i++) {
      const bg = s.slice(i, i + 2);
      map.set(bg, (map.get(bg) || 0) + 1);
    }
    return map;
  };
  const mapA = bigrams(a);
  const mapB = bigrams(b);
  let overlap = 0;
  for (const [bg, countA] of mapA.entries()) {
    if (mapB.has(bg)) overlap += Math.min(countA, mapB.get(bg));
  }
  const diceScore = (2 * overlap) / Math.max(1, a.length - 1 + (b.length - 1));

  // Content-token Jaccard + recall
  const toksA = new Set(tokenizeTitle(expectedTitle));
  const toksB = new Set(tokenizeTitle(candidateTitle));
  if (toksA.size === 0 || toksB.size === 0) return diceScore;
  let shared = 0;
  for (const t of toksA) {
    if (toksB.has(t)) shared++;
  }
  const jaccard = shared / (toksA.size + toksB.size - shared);
  const containment = shared / Math.min(toksA.size, toksB.size);

  // Guard short subtitles when candidate contains whole title cleanly
  if ((a.includes(b) || b.includes(a)) && containment >= 0.9) {
    return Math.max(0.92, diceScore);
  }
  return Math.max(diceScore, 0.55 * jaccard + 0.45 * diceScore);
}

function parseAuthorYear(authorLabel) {
  const raw = String(authorLabel || '').trim();
  const yrMatch = raw.match(/\((\d{4})\)/);
  const year = yrMatch ? parseInt(yrMatch[1], 10) : null;
  const authPart = raw.replace(/\(\d{4}\)/, '').replace(/et al\.?/gi, '').trim();
  const rawTokens = foldAscii(authPart)
    .replace(/[^a-z\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  // Support hyphenated names (Barriobero-Vila) and multi-word names (Xueyang Chen, van Houtum)
  const surnames = new Set(rawTokens);
  for (const tok of rawTokens) {
    for (const part of tok.split('-')) {
      if (part.length >= 3) surnames.add(part);
    }
  }
  const primarySurname = rawTokens[rawTokens.length - 1] || '';
  const firstToken = rawTokens[0] || '';
  return { year, surnames, primarySurname, firstToken, rawAuth: foldAscii(authPart) };
}

function authorMatchesCandidate(parsedAuth, candidateAuthorsStr) {
  const cand = foldAscii(candidateAuthorsStr);
  if (!cand) return false;
  if (parsedAuth.firstToken && cand.includes(parsedAuth.firstToken)) return true;
  if (parsedAuth.primarySurname && cand.includes(parsedAuth.primarySurname)) return true;
  for (const s of parsedAuth.surnames) {
    if (s.length >= 4 && cand.includes(s)) return true;
  }
  return false;
}

function findCsvMatchForBenchmarkPaper(paper, csvRows) {
  const parsed = parseAuthorYear(paper.author);
  const descToks = new Set(tokenizeTitle(paper.desc || ''));
  let best = null;
  let bestScore = -1;

  for (const row of csvRows) {
    const csvYr = parseInt(row.year, 10) || null;
    if (parsed.year && csvYr && Math.abs(parsed.year - csvYr) > 1) continue;

    const authHit =
      authorMatchesCandidate(parsed, row.authors) ||
      authorMatchesCandidate(parsed, row.pdf_filename);
    if (!authHit) continue;

    const titleToks = new Set(tokenizeTitle(row.title));
    let overlap = 0;
    for (const t of descToks) {
      if (titleToks.has(t)) overlap++;
    }
    const recall = descToks.size > 0 ? overlap / descToks.size : 0;
    const exactYrBonus = parsed.year && csvYr === parsed.year ? 0.5 : 0;
    const firstTokBonus =
      parsed.firstToken && foldAscii(row.authors).startsWith(parsed.firstToken) ? 0.25 : 0;
    const score = recall + exactYrBonus + firstTokBonus;

    if (score > bestScore) {
      bestScore = score;
      best = { row, score, recall };
    }
  }
  return best && best.score >= 0.45 ? best.row : null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonWithTimeout(url, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) {
      return { ok: false, status: res.status, data: null };
    }
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || String(err), data: null };
  } finally {
    clearTimeout(timer);
  }
}

async function queryScopus(queryStr, apiKey) {
  if (!apiKey) return [];
  const url = `${SCOPUS_ENDPOINT}?query=${encodeURIComponent(queryStr)}&count=6`;
  const resp = await fetchJsonWithTimeout(url, {
    Accept: 'application/json',
    'X-ELS-APIKey': apiKey
  });
  if (!resp.ok || !resp.data) return [];
  const entries = resp.data?.['search-results']?.entry;
  if (!Array.isArray(entries)) return [];
  return entries
    .map((e) => {
      const doi = normalizeVerifiedDoi(e['prism:doi']);
      const title = String(e['dc:title'] || '').trim();
      const author = String(e['dc:creator'] || '').trim();
      const coverDate = String(e['prism:coverDate'] || '');
      const year = coverDate ? parseInt(coverDate.slice(0, 4), 10) : null;
      return { source: 'Scopus API', doi, title, authors: author, year };
    })
    .filter((c) => c.doi && c.title);
}

async function queryCrossref(title, surname, year) {
  const seen = new Set();
  const combined = [];
  const queries = [
    new URLSearchParams({ rows: '5', 'query.title': title, ...(surname ? { 'query.author': surname } : {}) }),
    new URLSearchParams({ rows: '5', 'query.bibliographic': `${title} ${surname || ''} ${year || ''}`.trim() })
  ];
  for (const params of queries) {
    const url = `${CROSSREF_ENDPOINT}?${params.toString()}`;
    const resp = await fetchJsonWithTimeout(url, {
      Accept: 'application/json',
      'User-Agent': 'NIT-Ti64-AM-Platform/2.5 (mailto:research@nitt.edu)'
    });
    if (!resp.ok || !resp.data) continue;
    const items = resp.data?.message?.items;
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      const doi = normalizeVerifiedDoi(item.DOI);
      if (!doi || seen.has(doi.toLowerCase())) continue;
      seen.add(doi.toLowerCase());
      const candTitle = Array.isArray(item.title) ? String(item.title[0] || '').trim() : String(item.title || '').trim();
      if (!candTitle) continue;
      const authors = Array.isArray(item.author)
        ? item.author.map((a) => `${a.family || ''} ${a.given || ''}`.trim()).join(', ')
        : '';
      const issued = item.issued?.['date-parts']?.[0]?.[0] || item['published-print']?.['date-parts']?.[0]?.[0] || item['published-online']?.['date-parts']?.[0]?.[0] || null;
      const candYear = issued ? parseInt(issued, 10) : null;
      combined.push({ source: 'Crossref API', doi, title: candTitle, authors, year: candYear });
    }
    if (combined.length >= 5) break;
  }
  return combined;
}

function evaluateCandidate(cand, expectedTitle, parsedAuth) {
  if (!cand || !cand.doi || !cand.title) return null;
  if (!authorMatchesCandidate(parsedAuth, cand.authors)) return null;
  if (parsedAuth.year && cand.year && Math.abs(parsedAuth.year - cand.year) > 1) return null;
  const rawSim = computeTitleSimilarity(expectedTitle, cand.title);
  const aliasSim = computeTitleSimilarity(expandDomainAliases(expectedTitle), expandDomainAliases(cand.title));
  const sim = Math.max(rawSim, aliasSim);
  if (sim < 0.85) return null;
  const exactYearBonus = parsedAuth.year && cand.year === parsedAuth.year ? 0.02 : 0;
  return {
    ...cand,
    similarity: Number(sim.toFixed(4)),
    rankScore: sim + exactYearBonus
  };
}

function serializePapersCsv(headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const r of rows) {
    lines.push(headers.map((h) => escapeCsvCell(r[h] ?? '')).join(','));
  }
  return lines.join('\n') + '\n';
}

async function syncSupabasePapers(resolvedList, dryRun) {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseKey) {
    return { status: 'skipped', reason: 'SUPABASE_URL or key not configured' };
  }
  const getRes = await fetchJsonWithTimeout(`${supabaseUrl}/rest/v1/papers?select=id,paper_number,title,abstract&limit=400`, {
    apikey: supabaseKey,
    Authorization: `Bearer ${supabaseKey}`
  });
  if (!getRes.ok || !Array.isArray(getRes.data)) {
    return { status: 'skipped', reason: `Supabase GET returned HTTP ${getRes.status}` };
  }
  if (dryRun) {
    return { status: 'dry-run', matched: resolvedList.length };
  }

  let updated = 0;
  let blocked = 0;
  for (const item of resolvedList) {
    const titleNorm = cleanNormStr(item.title);
    const sbRow = getRes.data.find((r) => cleanNormStr(r.title) === titleNorm);
    if (!sbRow || !sbRow.id) continue;
    const abs = String(sbRow.abstract || '');
    if (abs.toLowerCase().includes(item.doi.toLowerCase())) continue;
    const nextAbs = abs ? `${abs} | DOI: ${item.doi}` : `DOI: ${item.doi}`;
    try {
      const patchRes = await fetch(`${supabaseUrl}/rest/v1/papers?id=eq.${encodeURIComponent(sbRow.id)}`, {
        method: 'PATCH',
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal'
        },
        body: JSON.stringify({ abstract: nextAbs })
      });
      if (patchRes.ok) updated++;
      else blocked++;
    } catch {
      blocked++;
    }
  }
  return { status: blocked > 0 && updated === 0 ? 'read-only/skipped' : 'synced', updated, blocked };
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  loadDotEnvFile();
  const scopusApiKey = process.env.SCOPUS_API_KEY || '';

  const ddRaw = fs.readFileSync(DASHBOARD_DATA_PATH, 'utf8');
  const dbMatch = ddRaw.match(/var PAPERS_DATABASE = (\[[\s\S]*?\n\]);/);
  if (!dbMatch) {
    throw new Error('Could not locate var PAPERS_DATABASE in js/dashboard-data.js');
  }

  const sandbox = { window: {} };
  vm.runInNewContext(ddRaw, sandbox);
  const papersDb = JSON.parse(dbMatch[1]);

  const csvRaw = fs.readFileSync(CSV_PATH, 'utf8');
  const csvRows = parseCsvRfc4180(csvRaw);
  const originalCsvHeaders = Object.keys(csvRows[0] || {
    paper_number: '', title: '', authors: '', year: '', am_process: '', material: '', pdf_filename: ''
  });
  const csvHeaders = originalCsvHeaders.includes('doi')
    ? originalCsvHeaders
    : [...originalCsvHeaders, 'doi'];

  // Collect already verified local Scopus CSV candidates to avoid redundant API hits
  const localCatalogCandidates = [];
  for (const fname of ['scopus_100_multimodal_papers.csv', 'scopus_6topics_papers.csv', 'scopus_ti64_solidification_papers.csv']) {
    const fpath = path.join(ROOT, 'data', fname);
    if (!fs.existsSync(fpath)) continue;
    for (const r of parseCsvRfc4180(fs.readFileSync(fpath, 'utf8'))) {
      const doi = normalizeVerifiedDoi(r.doi);
      if (doi && r.title) {
        localCatalogCandidates.push({
          source: `Local (${fname})`,
          doi,
          title: r.title,
          authors: r.authors || '',
          year: parseInt(r.year, 10) || null
        });
      }
    }
  }

  const benchmarkPapers = papersDb.filter(
    (p) =>
      p.benchmark_eligible === true ||
      Number(p.p) > 0 ||
      Number(p.P) > 0 ||
      Number(p.sinter_temp_c) > 0 ||
      Number(p.sinterTempC) > 0
  );

  let alreadyPresentCount = 0;
  const resolved = [];
  const unresolved = [];
  const pendingLookups = [];

  for (const paper of benchmarkPapers) {
    const existingDoi = normalizeVerifiedDoi(paper.doi || paper.DOI || paper.doi_id || paper.doiUrl || '');
    const csvRow = findCsvMatchForBenchmarkPaper(paper, csvRows);
    const fullTitle = csvRow?.title || paper.title || paper.desc || '';

    if (existingDoi) {
      alreadyPresentCount++;
      paper.doi = existingDoi;
      if (csvRow && !normalizeVerifiedDoi(csvRow.doi)) {
        csvRow.doi = existingDoi;
      }
      continue;
    }

    const parsedAuth = parseAuthorYear(paper.author);
    let bestMatch = null;

    if (csvRow && csvRow.title) {
      // 1. Check local Scopus CSVs first
      for (const cand of localCatalogCandidates) {
        const hit = evaluateCandidate(cand, csvRow.title, parsedAuth);
        if (hit && (!bestMatch || hit.rankScore > bestMatch.rankScore)) {
          bestMatch = hit;
        }
      }
    }

    if (bestMatch) {
      paper.doi = bestMatch.doi;
      if (csvRow) csvRow.doi = bestMatch.doi;
      resolved.push({
        id: paper.id,
        process: paper.process,
        author: paper.author,
        title: fullTitle,
        doi: bestMatch.doi,
        similarity: bestMatch.similarity,
        source: bestMatch.source
      });
    } else if (csvRow && csvRow.title) {
      pendingLookups.push({ paper, csvRow, fullTitle, parsedAuth });
    } else {
      unresolved.push({
        id: paper.id,
        process: paper.process,
        author: paper.author,
        title: fullTitle,
        reason: 'No matching full title in data/ti64_papers.csv'
      });
    }
  }

  console.error(`[backfill] Present=${alreadyPresentCount}, LocalResolved=${resolved.length}, RemoteLookups=${pendingLookups.length}`);

  let nextIdx = 0;
  async function worker(workerId) {
    while (true) {
      const idx = nextIdx++;
      if (idx >= pendingLookups.length) break;
      const { paper, csvRow, fullTitle, parsedAuth } = pendingLookups[idx];
      let bestMatch = null;

      const cleanTitle = csvRow.title.replace(/\s*\(\d+\s+citations\)\.?$/i, '').trim();
      if (scopusApiKey) {
        const cleanTitleForQuery = cleanTitle.replace(/[":()]/g, ' ').replace(/\s+/g, ' ').trim();
        let scopusCands = await queryScopus(`TITLE("${cleanTitleForQuery}")`, scopusApiKey);
        if (scopusCands.length === 0 && parsedAuth.primarySurname && parsedAuth.year) {
          scopusCands = await queryScopus(
            `AUTH(${parsedAuth.primarySurname}) AND PUBYEAR IS ${parsedAuth.year} AND TITLE-ABS-KEY(Ti-6Al-4V OR Ti6Al4V OR titanium OR lattice)`,
            scopusApiKey
          );
        }
        for (const cand of scopusCands) {
          const hit = evaluateCandidate(cand, cleanTitle, parsedAuth);
          if (hit && (!bestMatch || hit.rankScore > bestMatch.rankScore)) {
            bestMatch = hit;
          }
        }
        await sleep(REQUEST_DELAY_MS);
      }

      if (!bestMatch) {
        const crCands = await queryCrossref(cleanTitle, parsedAuth.primarySurname, parsedAuth.year);
        for (const cand of crCands) {
          const hit = evaluateCandidate(cand, cleanTitle, parsedAuth);
          if (hit && (!bestMatch || hit.rankScore > bestMatch.rankScore)) {
            bestMatch = hit;
          }
        }
        await sleep(REQUEST_DELAY_MS);
      }

      if (bestMatch) {
        paper.doi = bestMatch.doi;
        csvRow.doi = bestMatch.doi;
        resolved.push({
          id: paper.id,
          process: paper.process,
          author: paper.author,
          title: fullTitle,
          doi: bestMatch.doi,
          similarity: bestMatch.similarity,
          source: bestMatch.source
        });
      } else {
        unresolved.push({
          id: paper.id,
          process: paper.process,
          author: paper.author,
          title: fullTitle,
          reason: 'No candidate passed strict author + year + >=0.85 title similarity'
        });
      }
      if ((idx + 1) % 10 === 0 || idx + 1 === pendingLookups.length) {
        console.error(`[worker ${workerId}] progress ${idx + 1}/${pendingLookups.length}`);
      }
    }
  }

  await Promise.all(Array.from({ length: LOOKUP_CONCURRENCY }, (_, i) => worker(i + 1)));

  // Also ensure every local Scopus CSV match populates `doi` in `ti64_papers.csv` where blank
  for (const row of csvRows) {
    if (normalizeVerifiedDoi(row.doi)) continue;
    const hit = localCatalogCandidates.find(
      (c) => computeTitleSimilarity(row.title, c.title) >= 0.95 && String(row.year) === String(c.year || row.year)
    );
    if (hit) row.doi = hit.doi;
  }

  const sbResult = await syncSupabasePapers(resolved, dryRun);

  if (!dryRun) {
    const serializedDb = 'var PAPERS_DATABASE = [\n  ' + papersDb.map((o) => JSON.stringify(o)).join(',\n  ') + '\n];';
    const nextDd = ddRaw.replace(/var PAPERS_DATABASE = \[[\s\S]*?\n\];/, serializedDb);
    fs.writeFileSync(DASHBOARD_DATA_PATH, nextDd, 'utf8');
    fs.writeFileSync(CSV_PATH, serializePapersCsv(csvHeaders, csvRows), 'utf8');
  }

  console.log(`\n=== Benchmark DOI Audit (${dryRun ? 'DRY RUN' : 'APPLIED'}) ===`);
  console.log(`Total benchmark-eligible papers: ${benchmarkPapers.length}`);
  console.log(`Already had valid DOI: ${alreadyPresentCount}`);
  console.log(`Newly verified & resolved: ${resolved.length}`);
  console.log(`Left blank (unverified): ${unresolved.length}`);
  console.log(`Supabase sync:`, JSON.stringify(sbResult));

  console.log('\n--- Newly Verified DOIs ---');
  for (const r of resolved) {
    console.log(`${r.id} | ${r.process} | ${r.author} | DOI=${r.doi} | sim=${r.similarity} | ${r.source} | ${r.title}`);
  }
  if (unresolved.length > 0) {
    console.log('\n--- Unverified / Left Blank ---');
    for (const u of unresolved) {
      console.log(`${u.id} | ${u.process} | ${u.author} | ${u.reason} | ${u.title}`);
    }
  }
}

main().catch((err) => {
  console.error('[backfill_benchmark_dois] Fatal error:', err);
  process.exit(1);
});
