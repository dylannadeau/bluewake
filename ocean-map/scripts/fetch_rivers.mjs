#!/usr/bin/env node
// Pull the last 7 days of discharge (00060), gage height (00065) and water
// temperature (00010) from USGS `continuous` for every live site in
// data/stations.json, and write data/rivers.geojson with the latest value and
// an hourly series per site.

import { join } from 'node:path';
import {
  DATA, chunk, errorMessage, nowIso, parseNum, readJson, toIso, updateStatus, writeJsonIfChanged,
} from './lib.mjs';
import { TARGET_PARAMS, USGS_SOURCE, usgsItems, usingApiKey } from './usgs.mjs';

const DAYS = 7;
const SITES_PER_REQUEST = 8;
const HOUR = 3_600_000;

async function main() {
  const fetchedAt = nowIso();
  const stationsDoc = await readJson(join(DATA, 'stations.json'));
  if (!stationsDoc?.stations?.length) throw new Error('data/stations.json has no stations; run discover_usgs.mjs first');
  const stations = stationsDoc.stations;

  const outPath = join(DATA, 'rivers.geojson');
  const previous = await readJson(outPath);
  const prevById = new Map((previous?.features ?? []).map((f) => [f.properties.id, f]));

  const wanted = new Map(); // time_series_id -> station series metadata
  for (const s of stations) for (const x of s.series) wanted.set(x.time_series_id, x);

  const features = [];
  const errors = [];
  const groups = chunk(stations, SITES_PER_REQUEST);
  let failedRequests = 0;
  for (const group of groups) {
    let rows, url;
    try {
      ({ features: rows, url } = await usgsItems('continuous', {
        monitoring_location_id: group.map((s) => s.id).join(','),
        parameter_code: Object.keys(TARGET_PARAMS).join(','),
        time: `P${DAYS}D`,
        limit: 50000,
        skipGeometry: 'true',
        properties: 'time_series_id,monitoring_location_id,parameter_code,time,value,unit_of_measure,approval_status,qualifier',
      }));
    } catch (err) {
      failedRequests++;
      errors.push(`request for ${group.length} sites (${group[0].id}…) failed: ${errorMessage(err).replace(/ for https?:\/\/\S+/, '')}`);
      // Keep the last good feature for these sites rather than dropping them.
      for (const s of group) if (prevById.has(s.id)) features.push(prevById.get(s.id));
      continue;
    }

    const bySeries = new Map();
    for (const r of rows) {
      const p = r.properties;
      if (!wanted.has(p.time_series_id)) continue; // e.g. a non-primary duplicate
      const v = parseNum(p.value); // values arrive as strings
      if (v === null) continue;
      if (!bySeries.has(p.time_series_id)) bySeries.set(p.time_series_id, []);
      bySeries.get(p.time_series_id).push({ t: Date.parse(p.time), v, unit: p.unit_of_measure, approval: p.approval_status, qualifier: p.qualifier });
    }

    for (const s of group) {
      const series = [];
      for (const meta of s.series) {
        const pts = (bySeries.get(meta.time_series_id) ?? []).sort((a, b) => a.t - b.t);
        if (!pts.length) continue;
        const last = pts.at(-1);
        series.push({
          time_series_id: meta.time_series_id,
          parameter_code: meta.parameter_code,
          parameter_name: TARGET_PARAMS[meta.parameter_code].label,
          sublocation: meta.sublocation,
          source: USGS_SOURCE,
          source_url: url,
          observed_at: toIso(last.t),
          fetched_at: fetchedAt,
          value: last.v,
          unit: last.unit,
          approval_status: last.approval ?? null,
          qualifier: last.qualifier ?? null,
          change_24h: change24h(pts),
          hourly: hourly(pts),
        });
      }
      if (!series.length) {
        errors.push(`${s.id}: no values returned in the last ${DAYS} days`);
        continue;
      }
      // River colour uses the 24-hour change in gage height, else discharge.
      const basis = series.find((x) => x.parameter_code === '00065' && x.change_24h !== null)
        ?? series.find((x) => x.parameter_code === '00060' && x.change_24h !== null) ?? null;
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
        properties: {
          id: s.id,
          name: s.name,
          watershed: s.watershed,
          page_url: s.page_url,
          source: USGS_SOURCE,
          source_url: url,
          observed_at: series.map((x) => x.observed_at).sort().at(-1),
          fetched_at: fetchedAt,
          color_basis: basis
            ? { parameter_code: basis.parameter_code, change_24h: basis.change_24h, unit: basis.unit, pct_change_24h: pct(basis) }
            : null,
          series,
        },
      });
    }
  }

  if (failedRequests === groups.length || !features.length) {
    throw new Error(`all ${groups.length} USGS requests failed; kept the previous rivers.geojson. First error: ${errors[0] ?? 'no data'}`);
  }

  features.sort((a, b) => a.properties.id.localeCompare(b.properties.id));
  const geojson = {
    type: 'FeatureCollection',
    generated_at: fetchedAt,
    source: USGS_SOURCE,
    window_days: DAYS,
    hourly_note: 'Hourly series: the last reading in each UTC hour; null where none.',
    features,
  };
  const wrote = await writeJsonIfChanged(outPath, geojson, { pretty: false });
  const latestObs = features.map((f) => f.properties.observed_at).sort().at(-1);
  await updateStatus('usgs_rivers', {
    layer: 'rivers',
    label: 'USGS river gauges',
    source: USGS_SOURCE,
    source_url: 'https://api.waterdata.usgs.gov/ogcapi/v1/collections/continuous',
    state: errors.length ? 'partial' : 'ok',
    error: errors.length ? errors.join(' | ').slice(0, 1000) : null,
    sites: features.length,
    latest_observed_at: latestObs,
    ...(wrote ? { last_changed_at: fetchedAt } : {}),
  });
  console.log(`fetch_rivers: ${features.length}/${stations.length} sites, wrote: ${wrote}, api key: ${usingApiKey() ? 'yes' : 'no'}`);
  if (errors.length) console.warn('  problems:\n  ' + errors.join('\n  '));
}

/** Latest value minus the value closest to 24 h earlier (within ±90 min). */
function change24h(pts) {
  const last = pts.at(-1);
  const target = last.t - 24 * HOUR;
  let best = null;
  for (const p of pts) if (Math.abs(p.t - target) <= 90 * 60_000 && (!best || Math.abs(p.t - target) < Math.abs(best.t - target))) best = p;
  if (!best) return null;
  return round(last.v - best.v);
}

function pct(series) {
  const before = series.value - series.change_24h;
  if (!before) return null;
  return round((series.change_24h / Math.abs(before)) * 100);
}

/**
 * Last reading in each UTC hour, null where none. The grid ends at the hour of
 * the latest reading (not at "now"), so an idle gauge does not change the file.
 */
function hourly(pts) {
  const end = Math.floor(pts.at(-1).t / HOUR) * HOUR;
  const start = end - DAYS * 24 * HOUR;
  const n = Math.round((end - start) / HOUR) + 1;
  const values = new Array(n).fill(null);
  for (const p of pts) {
    const i = Math.floor((p.t - start) / HOUR);
    if (i >= 0 && i < n) values[i] = p.v; // pts are sorted, so the last one wins
  }
  return { start: toIso(start), step_minutes: 60, values };
}

const round = (x) => Math.round(x * 1000) / 1000;

main().catch(async (err) => {
  console.error('fetch_rivers failed:', err);
  // Leave rivers.geojson as it was; record the error for the page.
  await updateStatus('usgs_rivers', {
    layer: 'rivers', label: 'USGS river gauges', source: USGS_SOURCE, state: 'error', error: errorMessage(err),
  }).catch(() => {});
  process.exitCode = 1;
});
