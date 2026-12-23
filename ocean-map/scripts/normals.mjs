// Parsing and validation for the USGS Water Data Statistics API (observationNormals),
// kept free of network and file access so it can be tested with fixtures.
//
// The API is documented at https://api.waterdata.usgs.gov/statistics/v0/docs. It is not an
// OGC API, and its response layout is read here defensively: records may arrive as GeoJSON
// features or plain objects, with the percentile rows nested under `data`, as parallel
// `percentiles`/`values` arrays, or as one row per percentile. Values arrive as strings.
// Anything that does not parse is dropped, never guessed.

import { parseNum } from './lib.mjs';

export const STATS_URL = process.env.USGS_STATS_URL ?? 'https://api.waterdata.usgs.gov/statistics/v0/observationNormals'; // env override is for tests
export const STATS_SOURCE = 'USGS Water Data Statistics API';

// Percentiles the page needs (bands: <10, 10-25, 25-75, 75-90, >90). Others are kept if returned.
export const REQUIRED_PERCENTILES = [10, 25, 75, 90];
// Fewer years than this and a "percentile for the date" says little.
export const MIN_SAMPLES = 10;

/** "12-06", "2026-12-06" or Date parts -> "12-06" (month-day), or null. */
export function monthDay(s) {
  const m = /(?:^|-)(\d{1,2})-(\d{1,2})$/.exec(String(s ?? '').trim());
  if (!m) return null;
  const mm = Number(m[1]), dd = Number(m[2]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  return `${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

/** Flatten a response into rows: { site, parameter_code, unit, time_of_year, type, computation, percentile, value, sample_count }. */
export function extractRows(doc) {
  const items = Array.isArray(doc) ? doc : doc?.features ?? doc?.data ?? doc?.results ?? [];
  const rows = [];
  for (const it of items) {
    const p = it?.properties ?? it ?? {};
    const base = {
      site: p.monitoring_location_id ?? p.monitoring_location_number ?? it?.id ?? null,
      parameter_code: p.parameter_code ?? null,
      unit: p.unit_of_measure ?? null,
    };
    const inner = Array.isArray(p.data) ? p.data : [p];
    for (const d of inner) {
      const meta = {
        ...base,
        time_of_year: d.time_of_year ?? p.time_of_year ?? null,
        type: d.time_of_year_type ?? p.time_of_year_type ?? null,
        computation: d.computation ?? p.computation ?? null,
        sample_count: parseNum(d.sample_count ?? p.sample_count),
      };
      const values = d.values;
      if (Array.isArray(values) && Array.isArray(d.percentiles)) {
        values.forEach((v, i) => rows.push({ ...meta, percentile: parseNum(d.percentiles[i]), value: parseNum(v) }));
      } else if (Array.isArray(values) && values.length && values.every((v) => v && typeof v === 'object')) {
        for (const v of values) rows.push({ ...meta, percentile: parseNum(v.percentile), value: parseNum(v.value), sample_count: parseNum(v.sample_count) ?? meta.sample_count });
      } else {
        rows.push({ ...meta, percentile: parseNum(d.percentile ?? p.percentile), value: parseNum(d.value ?? p.value) });
      }
    }
  }
  return rows;
}

/**
 * Build one site's entry for `md` (e.g. "12-06") from its rows, preferring discharge
 * (00060) over gage height (00065). Returns { entry } or { reason }.
 */
export function buildSiteNormals(rows, md, { minSamples = MIN_SAMPLES, preferred = ['00060', '00065'] } = {}) {
  const usable = rows.filter((r) => {
    if (r.percentile === null || r.value === null) return false;
    if (r.computation && !/percentile/i.test(r.computation)) return false;
    if (r.type && !/day/i.test(r.type)) return false; // ignore month-of-year rows
    const rmd = monthDay(r.time_of_year);
    return rmd ? rmd === md : true;
  });
  const reasons = [];
  for (const code of preferred) {
    const mine = usable.filter((r) => r.parameter_code === code);
    if (!mine.length) continue;
    const percentiles = {};
    for (const r of mine) percentiles[String(r.percentile)] = r.value;
    const samples = Math.max(...mine.map((r) => r.sample_count ?? 0));
    const missing = REQUIRED_PERCENTILES.filter((q) => percentiles[String(q)] === undefined);
    if (missing.length) { reasons.push(`parameter ${code}: percentiles ${missing.join(', ')} not returned`); continue; }
    const keys = Object.keys(percentiles).map(Number).sort((a, b) => a - b);
    const vals = keys.map((k) => percentiles[String(k)]);
    if (vals.some((v, i) => i > 0 && v < vals[i - 1])) { reasons.push(`parameter ${code}: percentiles are not in increasing order`); continue; }
    if (samples < minSamples) { reasons.push(`parameter ${code}: only ${samples || 'an unknown number of'} years of record for ${md} (need ${minSamples})`); continue; }
    return {
      entry: {
        parameter_code: code,
        unit: mine.find((r) => r.unit)?.unit ?? null,
        sample_count: samples,
        percentiles: Object.fromEntries(keys.map((k) => [String(k), percentiles[String(k)]])),
      },
    };
  }
  return { reason: reasons.length ? reasons.join('; ') : `no day-of-year percentiles returned for ${md}` };
}

/**
 * Which band a value falls in, given a site's percentile thresholds. Bands are exact (no
 * interpolation): below the 10th, 10th-25th, 25th-75th, 75th-90th, above the 90th.
 */
export function bandFor(value, pcts) {
  if (!Number.isFinite(value) || !pcts) return null;
  if (value < pcts['10']) return 'lo2';
  if (value < pcts['25']) return 'lo1';
  if (value <= pcts['75']) return 'mid';
  if (value <= pcts['90']) return 'hi1';
  return 'hi2';
}
