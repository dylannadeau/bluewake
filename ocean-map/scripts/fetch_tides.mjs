#!/usr/bin/env node
// NOAA CO-OPS tides for Boston (station 8443970): observed water level and tide
// predictions over the last 48 hours (MLLW, metres, GMT), and one attempt at
// water temperature. A product the station does not offer becomes a gap entry,
// not an error. Writes data/tides.json; keeps up to 7 days of hourly history
// by merging each 48-hour pull into the previous file.

import { join } from 'node:path';
import {
  DATA, HttpError, errorMessage, fetchWithRetry, hourlySeries, nowIso, parseNum, readJson,
  replaceDocSection, replaceGaps, toIso, updateStatus, writeJsonIfChanged,
} from './lib.mjs';

const STATION = '8443970';
const API = 'https://api.tidesandcurrents.noaa.gov/api/prod/datagetter';
const SOURCE = 'NOAA CO-OPS Tides & Currents';
const PAGE = `https://tidesandcurrents.noaa.gov/stationhome.html?id=${STATION}`;
const HOURS = 48;
const HISTORY_DAYS = 7;

// CO-OPS dates: "yyyyMMdd HH:mm" in the requested time zone (GMT here).
const coopsDate = (ms) => new Date(ms).toISOString().slice(0, 16).replace(/-/g, '').replace('T', ' ');
// CO-OPS times come back as "2026-11-29 02:48" (GMT because time_zone=gmt).
const coopsTime = (t) => Date.parse(t.replace(' ', 'T') + ':00Z');

const PRODUCTS = [
  { product: 'water_level', datum: 'MLLW', key: 'water_level', name: 'Water level (observed, above MLLW)' },
  { product: 'predictions', datum: 'MLLW', key: 'prediction', name: 'Tide prediction (above MLLW)' },
  { product: 'water_temperature', key: 'water_temp', name: 'Water temperature' },
];
const UNITS = { water_level: 'm', predictions: 'm', water_temperature: 'degC' }; // units=metric

function url(p, begin, end) {
  const u = new URL(API);
  const params = {
    product: p.product, application: 'boston-ocean-dashboard', station: STATION,
    begin_date: coopsDate(begin), end_date: coopsDate(end),
    ...(p.datum ? { datum: p.datum } : {}),
    units: 'metric', time_zone: 'gmt', format: 'json',
  };
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

async function main() {
  const fetchedAt = nowIso();
  const end = Date.now();
  const begin = end - HOURS * 3_600_000;
  const prev = await readJson(join(DATA, 'tides.json'));
  const prevSeries = new Map((prev?.stations?.[0]?.series ?? []).map((s) => [s.key, s]));

  const series = [];
  const gaps = [];
  const errors = [];
  let meta = null;

  for (const p of PRODUCTS) {
    const u = url(p, begin, end);
    let doc;
    try {
      doc = await fetchWithRetry(u);
    } catch (err) {
      errors.push(`${p.product}: ${errorMessage(err)}`);
      // Keep the last good series for this product.
      if (prevSeries.has(p.key)) series.push(prevSeries.get(p.key));
      continue;
    }
    if (doc.error) {
      // CO-OPS answers 200 with {"error":{"message":...}} when the station lacks the product.
      gaps.push({
        id: `coops:${STATION}:${p.product}`,
        layer: 'tides',
        area: `Boston tide station ${STATION}`,
        missing: p.name,
        reason: `NOAA CO-OPS said: "${doc.error.message}"`,
        source: SOURCE,
        source_url: u,
        lat: 42.3539, lon: -71.0503,
      });
      continue;
    }
    meta ??= doc.metadata;
    const rows = doc.data ?? doc.predictions ?? [];
    const pts = rows
      .map((r) => ({ t: coopsTime(r.t), v: parseNum(r.v), q: r.q, f: r.f }))
      .filter((r) => r.v !== null && Number.isFinite(r.t))
      .sort((a, b) => a.t - b.t);
    if (!pts.length) {
      gaps.push({
        id: `coops:${STATION}:${p.product}`, layer: 'tides', area: `Boston tide station ${STATION}`,
        missing: p.name, reason: `no values in the last ${HOURS} hours`, source: SOURCE, source_url: u,
        lat: 42.3539, lon: -71.0503,
      });
      continue;
    }
    // Predictions are served up to end_date; report the one closest to now.
    const last = pts.at(-1);
    const flags = last.f ? flagText(last.f) : null;
    series.push({
      key: p.key,
      parameter_name: p.name,
      source: SOURCE,
      source_url: u,
      observed_at: toIso(last.t),
      fetched_at: fetchedAt,
      value: last.v,
      unit: UNITS[p.product],
      approval_status: last.q === 'p' ? 'Preliminary' : last.q === 'v' ? 'Verified' : p.product === 'predictions' ? 'Prediction' : null,
      qualifier: flags,
      hourly: hourlySeries(pts, { days: HISTORY_DAYS, previous: prevSeries.get(p.key)?.hourly }),
    });
  }

  const lat = parseNum(meta?.lat) ?? prev?.stations?.[0]?.lat ?? 42.3539;
  const lon = parseNum(meta?.lon) ?? prev?.stations?.[0]?.lon ?? -71.0503;
  for (const g of gaps) Object.assign(g, { lat, lon });

  if (!series.length && errors.length) throw new Error(`all CO-OPS requests failed: ${errors.join(' | ')}`);

  const doc = {
    generated_at: fetchedAt,
    source: SOURCE,
    notes: 'Heights in metres above Mean Lower Low Water (MLLW). Times UTC. Hourly series: last reading in each hour, up to 7 days.',
    stations: [{
      id: `NOAA-${STATION}`,
      name: meta?.name ? `${meta.name}, MA (NOAA ${STATION})` : `Boston, MA (NOAA ${STATION})`,
      subtitle: `Tide station ${STATION}`,
      lat, lon,
      page_url: PAGE,
      series,
    }],
  };
  const wrote = await writeJsonIfChanged(join(DATA, 'tides.json'), doc);
  await replaceGaps('fetch_tides', gaps);
  await replaceDocSection('fetch_tides', renderDoc(gaps, fetchedAt));
  await updateStatus('coops_tides', {
    layer: 'tides',
    label: 'NOAA CO-OPS tides (Boston 8443970)',
    source: SOURCE,
    source_url: PAGE,
    state: errors.length ? 'partial' : 'ok',
    error: errors.length ? errors.join(' | ').slice(0, 1000) : null,
    series: series.length,
    gaps: gaps.length,
    latest_observed_at: series.map((s) => s.observed_at).sort().at(-1) ?? null,
    ...(wrote ? { last_changed_at: fetchedAt } : {}),
  });
  console.log(`fetch_tides: ${series.length} series, ${gaps.length} gaps, wrote: ${wrote}`);
  for (const s of series) console.log(`  ${s.key}: ${s.value} ${s.unit} at ${s.observed_at}`);
  for (const g of gaps) console.log(`  gap: ${g.missing}: ${g.reason}`);
  if (errors.length) console.warn('  problems:\n  ' + errors.join('\n  '));
}

// Preliminary water level flags, in order: O (outlier count), F (flat tolerance),
// R (rate of change), L (max/min limit). Reported only when set.
function flagText(f) {
  const [o, fl, r, l] = String(f).split(',');
  const out = [];
  if (Number(o) > 0) out.push(`${o} outlier sample(s)`);
  if (fl === '1') out.push('flat tolerance exceeded');
  if (r === '1') out.push('rate-of-change tolerance exceeded');
  if (l === '1') out.push('expected max/min limit exceeded');
  return out.length ? out : null;
}

function renderDoc(gaps, checkedAt) {
  return `## Tides (fetch_tides.mjs)

_Checked: ${checkedAt}_

Station NOAA CO-OPS ${STATION} (Boston). Products requested: water_level (MLLW),
predictions (MLLW), water_temperature.

${gaps.length ? gaps.map((g) => `- **${g.missing}**: ${g.reason}. Request: ${g.source_url.replace(/begin_date=[^&]+&end_date=[^&]+&/, '')}`).join('\n') : 'No gaps.'}
`;
}

main().catch(async (err) => {
  console.error('fetch_tides failed:', err);
  await updateStatus('coops_tides', {
    layer: 'tides', label: 'NOAA CO-OPS tides (Boston 8443970)', source: SOURCE, state: 'error', error: errorMessage(err),
  }).catch(() => {});
  process.exitCode = 1;
});
