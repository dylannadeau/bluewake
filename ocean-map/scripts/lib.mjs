// Shared helpers for the ocean-map fetch scripts.
// Node 20+, built-in fetch, ES modules, no dependencies.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = join(ROOT, 'data');
export const DOCS = join(ROOT, 'docs');

export const USER_AGENT =
  'boston-ocean-dashboard/1.0 (+https://github.com/dylannadeau/bluewake; ' +
  'static map of public water data, updated by scheduled GitHub Actions)';

export const MAX_RETRIES = 2; // polite client: at most two retries per request

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * GET a URL with a descriptive User-Agent, a timeout, and at most MAX_RETRIES
 * retries on network errors, 429 and 5xx. Throws on final failure.
 * Never logs request headers (an API key may be in them).
 */
export async function fetchWithRetry(url, { headers = {}, timeoutMs = 60_000, as = 'json' } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (attempt > 0) await sleep(2_000 * 2 ** (attempt - 1));
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, ...headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return as === 'text' ? await res.text() : await res.json();
      const body = (await res.text()).slice(0, 300).replace(/\s+/g, ' ');
      lastErr = new HttpError(res.status, `HTTP ${res.status} for ${url}: ${body}`);
      if (res.status !== 429 && res.status < 500) break; // not retryable
    } catch (err) {
      lastErr = err instanceof HttpError ? err : new Error(`${err.name}: ${err.message} for ${url}`);
    }
  }
  throw lastErr;
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------- change-aware file writing ----------

// Keys whose value changes on every run even when the data has not.
// They are ignored when deciding whether a file changed, so unchanged data
// produces no git diff and no commit.
const VOLATILE_KEYS = new Set(['fetched_at', 'generated_at', 'checked_at']);

function stripVolatile(v) {
  if (Array.isArray(v)) return v.map(stripVolatile);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) if (!VOLATILE_KEYS.has(k)) out[k] = stripVolatile(val);
    return out;
  }
  return v;
}

export async function readJson(path, fallback = null) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return fallback;
  }
}

/** Write JSON only if it differs from the file on disk (ignoring volatile keys). Returns true if written. */
export async function writeJsonIfChanged(path, obj, { pretty = true } = {}) {
  const prev = await readJson(path);
  if (prev && JSON.stringify(stripVolatile(prev)) === JSON.stringify(stripVolatile(obj))) return false;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, (pretty ? JSON.stringify(obj, null, 2) : JSON.stringify(obj)) + '\n');
  return true;
}

// ---------- status.json ----------

/**
 * Merge one source's status into data/status.json.
 * status.updated_at is the latest time any source's data actually changed, so the
 * file (and the repo) only changes when data or a source's state changes.
 */
export async function updateStatus(key, patch) {
  const path = join(DATA, 'status.json');
  const status = (await readJson(path)) ?? { updated_at: null, sources: {} };
  const prev = status.sources[key] ?? {};
  status.sources[key] = { ...prev, ...patch };
  const times = Object.values(status.sources)
    .map((s) => s.last_changed_at)
    .filter(Boolean)
    .sort();
  status.updated_at = times.at(-1) ?? null;
  status.sources = Object.fromEntries(Object.entries(status.sources).sort(([a], [b]) => a.localeCompare(b)));
  return writeJsonIfChanged(path, status);
}

// ---------- gaps.json and DATA_GAPS.md ----------

/** Replace every gap entry owned by `owner` in data/gaps.json. */
export async function replaceGaps(owner, entries) {
  const path = join(DATA, 'gaps.json');
  const doc = (await readJson(path)) ?? { gaps: [] };
  const others = doc.gaps.filter((g) => g.owner !== owner);
  const mine = entries.map((e) => ({ owner, ...e }));
  doc.gaps = [...others, ...mine].sort((a, b) => (a.layer + a.id).localeCompare(b.layer + b.id));
  return writeJsonIfChanged(path, doc);
}

/** Replace the generated section for `owner` in docs/DATA_GAPS.md (between markers). */
export async function replaceDocSection(owner, markdown) {
  const path = join(DOCS, 'DATA_GAPS.md');
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    text = '# Data gaps\n\nWhat failed verification, and why.\n';
  }
  const begin = `<!-- BEGIN ${owner} (generated) -->`;
  const end = `<!-- END ${owner} -->`;
  const block = `${begin}\n${markdown.trim()}\n${end}`;
  const re = new RegExp(`${escapeRe(begin)}[\\s\\S]*?${escapeRe(end)}`);
  const next = re.test(text) ? text.replace(re, block) : `${text.trimEnd()}\n\n${block}\n`;
  // Ignore the "Checked:" line when deciding whether anything changed.
  const norm = (s) => s.replace(/^_Checked: .*_$/gm, '');
  if (norm(next) === norm(text)) return false;
  await mkdir(DOCS, { recursive: true });
  await writeFile(path, next);
  return true;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- small utilities ----------

export const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

export const toIso = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');

/** Parse a numeric string from an API; returns null for blanks, sentinels and non-numbers. */
export function parseNum(s) {
  if (s === null || s === undefined) return null;
  const t = String(s).trim();
  if (t === '' || t === 'MM') return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n <= -999998) return null;
  return n;
}

export function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

export function errorMessage(err) {
  return String(err?.message ?? err).slice(0, 500);
}

// ---------- hourly series ----------

export const HOUR_MS = 3_600_000;

/**
 * Last reading in each UTC hour over `days` days, null where none. The grid
 * ends at the hour of the latest reading (not "now"), so an idle station does
 * not change the file. `previous` (an earlier {start, step_minutes, values})
 * is merged in first, so sources that only serve a short window (e.g. 48 h)
 * still build up to `days` of history; nothing older than `days` is kept.
 * pts: [{ t: epoch ms, v: number }] sorted ascending.
 */
export function hourlySeries(pts, { days = 7, previous = null } = {}) {
  const byHour = new Map();
  if (previous?.values?.length && previous.step_minutes === 60) {
    const s = Date.parse(previous.start);
    previous.values.forEach((v, i) => { if (v !== null) byHour.set(s + i * HOUR_MS, v); });
  }
  for (const p of pts) byHour.set(Math.floor(p.t / HOUR_MS) * HOUR_MS, p.v);
  if (!byHour.size) return null;
  const end = Math.max(...byHour.keys());
  const start = end - days * 24 * HOUR_MS;
  const values = [];
  for (let t = start; t <= end; t += HOUR_MS) values.push(byHour.has(t) ? byHour.get(t) : null);
  return { start: toIso(start), step_minutes: 60, values };
}
