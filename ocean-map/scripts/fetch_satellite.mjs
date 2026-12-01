#!/usr/bin/env node
// EXPERIMENTAL satellite layers for Massachusetts Bay from NOAA CoastWatch ERDDAP.
// Commits derived grid-cell values as GeoJSON polygons (one square per cell),
// never rasters. For each variable it takes the newest day, within the last 8,
// with enough cloud-free cells. Writes data/sst.geojson and data/chlorophyll.geojson.
//
// SST: NOAA Geo-polar Blended Analysis Day+Night, 5 km, gap-free analysis
//      (noaacwBLENDEDsstDNDaily); `mask` 1 = water, 2 = land.
// Chlorophyll: Copernicus Sentinel-3A OLCI, 4 km, Level 3 (noaacwS3AOLCIchlaDaily).
//      Cloud gaps are common; coastal values can be unrealistically high.
// The SST file also carries a plain numeric comparison with NDBC buoy 44013's
// water temperature for the same day. Both layers stay labelled experimental.

import { join } from 'node:path';
import {
  DATA, errorMessage, fetchWithRetry, nowIso, readJson, replaceDocSection, replaceGaps, toIso,
  updateStatus, writeJsonIfChanged,
} from './lib.mjs';

const ERDDAP = 'https://coastwatch.noaa.gov/erddap/griddap';
const INFO = 'https://coastwatch.noaa.gov/erddap/info';
const BOX = { south: 42.05, north: 42.75, west: -71.05, east: -70.25 }; // Massachusetts Bay
const MIN_VALID_FRACTION = 0.1;
const NDBC_44013 = { lat: 42.346, lon: -70.651 };

const LAYERS = [
  {
    key: 'sst',
    file: 'sst.geojson',
    dataset: 'noaacwBLENDEDsstDNDaily',
    variable: 'analysed_sst',
    label: 'Sea surface temperature (satellite, experimental)',
    // latitude ascending in this dataset; no altitude dimension
    query: (b) => `analysed_sst[last-7:1:last][(${b.south}):1:(${b.north})][(${b.west}):1:(${b.east})],mask[last-7:1:last][(${b.south}):1:(${b.north})][(${b.west}):1:(${b.east})]`,
    keep: (row, c) => row[c.indexOf('mask')] === 1, // water only
    digits: 2,
    notes: 'NOAA Geo-polar Blended SST analysis (day+night, 5 km). An analysis blends several satellites and fills cloud gaps by interpolation.',
  },
  {
    key: 'chlorophyll',
    file: 'chlorophyll.geojson',
    dataset: 'noaacwS3AOLCIchlaDaily',
    variable: 'chlor_a',
    label: 'Chlorophyll a (satellite, experimental)',
    // latitude descending in this dataset; altitude dimension of one value
    query: (b) => `chlor_a[last-7:1:last][(0.0)][(${b.north}):1:(${b.south})][(${b.west}):1:(${b.east})]`,
    keep: () => true,
    digits: 3,
    notes: 'Contains modified Copernicus Sentinel data. Copernicus Sentinel-3A OLCI Level 3 chlorophyll (4 km). Values near the coast can be affected by sediment, shallow bottom and land adjacency.',
  },
];

async function layer(cfg, fetchedAt) {
  const url = `${ERDDAP}/${cfg.dataset}.json?${cfg.query(BOX)}`;
  const doc = await fetchWithRetry(url, { timeoutMs: 120_000 });
  const { columnNames: c, columnUnits: u, rows } = doc.table;
  const ti = c.indexOf('time'), la = c.indexOf('latitude'), lo = c.indexOf('longitude'), vi = c.indexOf(cfg.variable);
  if ([ti, la, lo, vi].some((i) => i < 0)) throw new Error(`${cfg.dataset}: unexpected columns ${c.join(',')}`);
  const unit = u[vi];

  const byDay = new Map();
  for (const r of rows) {
    if (!cfg.keep(r, c)) continue;
    if (!byDay.has(r[ti])) byDay.set(r[ti], []);
    byDay.get(r[ti]).push(r);
  }
  const days = [...byDay.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([t, rs]) => {
    const valid = rs.filter((r) => typeof r[vi] === 'number' && Number.isFinite(r[vi]));
    return { t, cells: rs.length, valid };
  });
  const checked = days.map((d) => ({ date: d.t.slice(0, 10), cells: d.cells, valid_cells: d.valid.length }));
  const pick = days.find((d) => d.cells && d.valid.length / d.cells >= MIN_VALID_FRACTION);
  if (!pick) return { checked, url, unit, gap: true };

  // Cell size from the grid spacing actually returned.
  const lats = [...new Set(pick.valid.map((r) => r[la]))].sort((a, b) => a - b);
  const lons = [...new Set(pick.valid.map((r) => r[lo]))].sort((a, b) => a - b);
  const step = (v) => Math.min(...v.slice(1).map((x, i) => x - v[i]).filter((d) => d > 1e-6));
  const dLat = step(lats) || 0.05, dLon = step(lons) || 0.05;
  const r5 = (x) => Math.round(x * 1e5) / 1e5;
  const observedAt = toIso(pick.t);
  const features = pick.valid.map((r) => {
    const [lat, lon] = [r[la], r[lo]];
    return {
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [[
        [r5(lon - dLon / 2), r5(lat - dLat / 2)], [r5(lon + dLon / 2), r5(lat - dLat / 2)],
        [r5(lon + dLon / 2), r5(lat + dLat / 2)], [r5(lon - dLon / 2), r5(lat + dLat / 2)],
        [r5(lon - dLon / 2), r5(lat - dLat / 2)],
      ]] },
      properties: {
        value: Number(r[vi].toFixed(cfg.digits)), unit, observed_at: observedAt,
        source: `NOAA CoastWatch ERDDAP ${cfg.dataset}`, source_url: url, fetched_at: fetchedAt,
        cell_center: [r5(lon), r5(lat)],
      },
    };
  });
  return { features, observedAt, checked, url, unit, cellSize: [r5(dLon), r5(dLat)] };
}

/** Buoy 44013 daily-mean water temperature vs the satellite cell containing the buoy, same UTC day. */
async function compareSst(features, observedAt) {
  const buoys = await readJson(join(DATA, 'buoys.json'));
  const wtmp = buoys?.stations?.find((s) => s.id === 'NDBC-44013')?.series?.find((x) => x.key === 'WTMP');
  if (!wtmp?.hourly) return { note: 'no NDBC 44013 water temperature in data/buoys.json to compare with' };
  const day = observedAt.slice(0, 10);
  const start = Date.parse(wtmp.hourly.start);
  const vals = wtmp.hourly.values.filter((v, i) => v !== null && toIso(start + i * 3_600_000).slice(0, 10) === day);
  const cell = features.find((f) => {
    const ring = f.geometry.coordinates[0];
    return NDBC_44013.lon >= ring[0][0] && NDBC_44013.lon <= ring[1][0] && NDBC_44013.lat >= ring[0][1] && NDBC_44013.lat <= ring[2][1];
  });
  if (!vals.length || !cell) return { date: day, note: !cell ? 'no satellite cell contains the buoy position' : 'no buoy readings on that day' };
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  return {
    date: day,
    buoy: 'NDBC 44013 (Boston buoy), WTMP',
    buoy_daily_mean: Number(mean.toFixed(2)),
    buoy_hours: vals.length,
    satellite_cell_value: cell.properties.value,
    satellite_minus_buoy: Number((cell.properties.value - mean).toFixed(2)),
    unit: 'degC',
    note: 'One day at one point. Shown for information; not an assessment of the satellite product.',
  };
}

async function main() {
  const fetchedAt = nowIso();
  const gaps = [];
  const docLines = [];
  let failures = 0;
  for (const cfg of LAYERS) {
    try {
      const r = await layer(cfg, fetchedAt);
      docLines.push(`- **${cfg.label}** (${INFO}/${cfg.dataset}/index.html): days checked ${r.checked.map((d) => `${d.date} ${d.valid_cells}/${d.cells}`).join(', ')}.`);
      if (r.gap) {
        gaps.push({
          id: `satellite:${cfg.key}`, layer: 'satellite', area: 'Massachusetts Bay',
          missing: cfg.label,
          reason: `no day in the last 8 with at least ${MIN_VALID_FRACTION * 100}% cloud-free cells (newest data ${r.checked[0]?.date ?? 'none'})`,
          source: `NOAA CoastWatch ERDDAP ${cfg.dataset}`, source_url: `${INFO}/${cfg.dataset}/index.html`,
        });
        await updateStatus(`satellite_${cfg.key}`, { layer: 'satellite', label: cfg.label, state: 'ok', error: null, latest_observed_at: null });
        continue;
      }
      const out = {
        type: 'FeatureCollection',
        experimental: true,
        label: cfg.label,
        dataset: cfg.dataset,
        dataset_info: `${INFO}/${cfg.dataset}/index.html`,
        observed_at: r.observedAt,
        generated_at: fetchedAt,
        unit: r.unit,
        cell_size_deg: r.cellSize,
        notes: cfg.notes,
        days_checked: r.checked,
        ...(cfg.key === 'sst' ? { buoy_comparison: await compareSst(r.features, r.observedAt) } : {}),
        features: r.features,
      };
      const wrote = await writeJsonIfChanged(join(DATA, cfg.file), out, { pretty: false });
      await updateStatus(`satellite_${cfg.key}`, {
        layer: 'satellite', label: cfg.label, source: `NOAA CoastWatch ERDDAP ${cfg.dataset}`,
        source_url: `${INFO}/${cfg.dataset}/index.html`, state: 'ok', error: null,
        cells: r.features.length, latest_observed_at: r.observedAt,
        ...(wrote ? { last_changed_at: fetchedAt } : {}),
      });
      console.log(`${cfg.key}: ${r.features.length} cells for ${r.observedAt.slice(0, 10)}, wrote: ${wrote}`);
      if (out.buoy_comparison) console.log('  comparison:', JSON.stringify(out.buoy_comparison));
    } catch (err) {
      failures++;
      console.error(`${cfg.key} failed:`, errorMessage(err));
      await updateStatus(`satellite_${cfg.key}`, { layer: 'satellite', label: cfg.label, state: 'error', error: errorMessage(err) });
    }
  }
  await replaceGaps('fetch_satellite', gaps);
  await replaceDocSection('fetch_satellite', `## Satellite (fetch_satellite.mjs), experimental

_Checked: ${fetchedAt}_

Searched ${'https://coastwatch.noaa.gov/erddap/'} for daily SST and chlorophyll over
Massachusetts Bay. Chosen: noaacwBLENDEDsstDNDaily (SST) and noaacwS3AOLCIchlaDaily
(chlorophyll). Not used: noaacwN21ACSPOSSTL3GCDaily (newest day 2026-01-12),
S-NPP VIIRS chlorophyll datasets (mission ended 2026-11-02), NOAA-20/21 NIR-SWIR
chlorophyll (750 m, newest day 2026-11-25 when checked). Both layers stay labelled
experimental until compared with in-water measurements.

${docLines.join('\n')}
${gaps.map((g) => `- Gap: ${g.missing}: ${g.reason}.`).join('\n')}
`);
  if (failures === LAYERS.length) process.exitCode = 1;
}

main().catch((err) => {
  console.error('fetch_satellite failed:', err);
  process.exitCode = 1;
});
