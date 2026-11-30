#!/usr/bin/env node
// Discover live USGS river gauges around Boston.
// Run by hand (`node scripts/discover_usgs.mjs`) and weekly by ocean-discovery.yml.
//
// 1. Candidates = seed list + every site in the bbox with a discharge, gage height
//    or water-temperature series (from latest-continuous and time-series-metadata).
// 2. Keep river/estuary sites in the target watersheds whose series has an
//    observation in the last 48 hours (checked against latest-continuous).
// 3. Write live sites to data/stations.json; every dropped site, with its last
//    observation date, to docs/DATA_GAPS.md; in-scope drops to data/gaps.json.

import { join } from 'node:path';
import {
  DATA, chunk, errorMessage, nowIso, toIso, readJson,
  replaceDocSection, replaceGaps, updateStatus, writeJsonIfChanged,
} from './lib.mjs';
import { TARGET_PARAMS, USGS_SOURCE, usgsItems, usgsPageUrl, usgsUrl, usingApiKey } from './usgs.mjs';

// [west, south, east, north]. The starting box from the brief already covers the
// Charles, Mystic and Neponset basins; it also reaches the Concord, Shawsheen,
// Ipswich and North Shore basins, which the HUC filter below drops.
const BBOX = [-71.6, 42.1, -70.8, 42.6];
const LIVE_HOURS = 48;

const SEEDS = {
  'USGS-01104500': 'Charles at Waltham',
  'USGS-01102500': 'Aberjona at Winchester',
  'USGS-01105556': 'Neponset at Hyde Park',
  'USGS-01105000': 'Neponset at Norwood',
  'USGS-011055566': 'Neponset at Milton Village',
  'USGS-01105554': 'Neponset near Canton',
};

// Target watersheds by 10-digit hydrologic unit code prefix (all in HUC8 01090001).
const WATERSHEDS = [
  ['0109000105', 'Mystic River'],
  ['0109000106', 'Charles River'],
  ['0109000107', 'Charles River'],
  ['0109000108', 'Neponset River'],
  ['0109000109', 'Weymouth and Weir rivers (Boston Harbor south)'],
];
const RIVER_SITE_TYPES = new Set(['ST', 'ST-TS', 'ST-CA', 'ST-DCH', 'ES']);

const watershedOf = (huc) => WATERSHEDS.find(([p]) => String(huc ?? '').startsWith(p))?.[1] ?? null;
const PCODES = Object.keys(TARGET_PARAMS).join(',');

async function main() {
  const now = Date.now();
  const checkedAt = nowIso();
  const bbox = BBOX.join(',');

  // Latest value of every continuous series in the bbox.
  const latest = await usgsItems('latest-continuous', {
    bbox, parameter_code: PCODES, limit: 5000, skipGeometry: 'true',
    properties: 'time_series_id,monitoring_location_id,parameter_code,statistic_id,time,value,unit_of_measure',
  });
  // Series metadata (labels, sublocations, period of record) in the bbox.
  const tsm = await usgsItems('time-series-metadata', {
    bbox, parameter_code: PCODES, computation_identifier: 'Instantaneous', limit: 5000, skipGeometry: 'true',
  });
  // Seeds might lie outside the bbox or have no series: ask for them by id too.
  const seedTsm = await usgsItems('time-series-metadata', {
    monitoring_location_id: Object.keys(SEEDS).join(','), parameter_code: PCODES,
    computation_identifier: 'Instantaneous', limit: 5000, skipGeometry: 'true',
  });
  const seedLatest = await usgsItems('latest-continuous', {
    monitoring_location_id: Object.keys(SEEDS).join(','), parameter_code: PCODES, limit: 5000, skipGeometry: 'true',
  });

  const latestBySeries = new Map();
  for (const f of [...latest.features, ...seedLatest.features]) latestBySeries.set(f.properties.time_series_id, f.properties);
  const metaBySeries = new Map();
  for (const f of [...tsm.features, ...seedTsm.features]) metaBySeries.set(f.properties.id ?? f.id, f.properties);

  const siteIds = new Set(Object.keys(SEEDS));
  for (const p of latestBySeries.values()) siteIds.add(p.monitoring_location_id);
  for (const p of metaBySeries.values()) siteIds.add(p.monitoring_location_id);

  // Site metadata, 50 ids per request.
  const sites = new Map();
  for (const ids of chunk([...siteIds].sort(), 50)) {
    const r = await usgsItems('monitoring-locations', {
      id: ids.join(','), limit: 100,
      properties: 'monitoring_location_name,site_type_code,site_type,hydrologic_unit_code,drainage_area',
    });
    for (const f of r.features) sites.set(f.id, { ...f.properties, coords: f.geometry?.coordinates ?? null });
  }

  // Group series per site.
  const seriesBySite = new Map();
  const allSeriesIds = new Set([...latestBySeries.keys(), ...metaBySeries.keys()]);
  for (const sid of allSeriesIds) {
    const l = latestBySeries.get(sid);
    const m = metaBySeries.get(sid);
    const site = l?.monitoring_location_id ?? m?.monitoring_location_id;
    const pc = l?.parameter_code ?? m?.parameter_code;
    if (!site || !TARGET_PARAMS[pc]) continue;
    const lastObs = l?.time ?? m?.end ?? null;
    const ageH = lastObs ? (now - Date.parse(lastObs)) / 3_600_000 : Infinity;
    if (!seriesBySite.has(site)) seriesBySite.set(site, []);
    seriesBySite.get(site).push({
      time_series_id: sid,
      parameter_code: pc,
      parameter_name: m?.parameter_name ?? TARGET_PARAMS[pc].label,
      unit: l?.unit_of_measure ?? m?.unit_of_measure ?? null,
      sublocation: m?.sublocation_identifier ?? null,
      description: m?.web_description ?? null,
      primary: m ? m.primary === 'Primary' : null,
      last_observed_at: lastObs ? toIso(lastObs) : null,
      live: ageH <= LIVE_HOURS,
    });
  }

  const live = [];
  const dropped = [];
  for (const id of [...siteIds].sort()) {
    const s = sites.get(id);
    const series = (seriesBySite.get(id) ?? []).sort((a, b) =>
      (a.parameter_code + (a.sublocation ?? '')).localeCompare(b.parameter_code + (b.sublocation ?? '')));
    const watershed = watershedOf(s?.hydrologic_unit_code);
    const lastObs = series.map((x) => x.last_observed_at).filter(Boolean).sort().at(-1) ?? null;
    const base = {
      id,
      name: s?.monitoring_location_name ?? SEEDS[id] ?? id,
      seed: Boolean(SEEDS[id]),
      site_type: s?.site_type_code ?? null,
      huc: s?.hydrologic_unit_code ?? null,
      watershed,
      lat: s?.coords?.[1] ?? null,
      lon: s?.coords?.[0] ?? null,
    };
    let reason = null;
    if (!s) reason = 'monitoring location not found in the USGS API';
    else if (!RIVER_SITE_TYPES.has(s.site_type_code)) reason = `not a river or estuary site (site type ${s.site_type_code}: ${s.site_type ?? 'unknown'})`;
    else if (!watershed) reason = `outside the target watersheds (HUC ${s.hydrologic_unit_code})`;
    else if (!series.length) reason = 'no continuous discharge, gage height or water temperature series found';
    else if (!series.some((x) => x.live)) reason = `no live USGS series found (no observation in the last ${LIVE_HOURS} hours)`;

    if (reason) {
      dropped.push({ ...base, reason, last_observed_at: lastObs, last_observation_kind: lastObs ? 'continuous' : null });
    } else {
      live.push({
        ...base,
        page_url: usgsPageUrl(id),
        series: series.filter((x) => x.live).map(({ live: _l, ...x }) => x),
        dropped_series: series.filter((x) => !x.live).map(({ live: _l, ...x }) => x),
      });
    }
  }

  // Sites with no continuous series at all: report their latest field visit.
  for (const d of dropped.filter((x) => !x.last_observed_at)) {
    try {
      const r = await usgsItems('field-measurements', {
        monitoring_location_id: d.id, limit: 1, sortby: '-time', skipGeometry: 'true',
        properties: 'time,parameter_code',
      }, { maxPages: 1 });
      const t = r.features[0]?.properties?.time;
      if (t) Object.assign(d, { last_observed_at: toIso(t), last_observation_kind: `field measurement (${r.features[0].properties.parameter_code})` });
    } catch (err) {
      d.last_observation_error = errorMessage(err);
    }
  }

  const stations = {
    generated_at: checkedAt,
    source: USGS_SOURCE,
    source_url: latest.url,
    criteria: {
      bbox: BBOX,
      parameter_codes: TARGET_PARAMS,
      live_hours: LIVE_HOURS,
      watersheds_huc10: Object.fromEntries(WATERSHEDS),
      site_types: [...RIVER_SITE_TYPES],
    },
    seeds: Object.fromEntries(Object.entries(SEEDS).map(([id, n]) => [id, { name: n, live: live.some((s) => s.id === id) }])),
    stations: live,
  };
  const wroteStations = await writeJsonIfChanged(join(DATA, 'stations.json'), stations);

  // gaps.json: drops that matter on the map: seeds, and in-scope river sites
  // with continuous data in the last two years.
  const twoYears = now - 2 * 365 * 86_400_000;
  const mapGaps = dropped
    .filter((d) => d.seed || (d.watershed && RIVER_SITE_TYPES.has(d.site_type) && d.last_observed_at && Date.parse(d.last_observed_at) > twoYears))
    .map((d) => ({
      id: `usgs:${d.id}`,
      layer: 'rivers',
      area: `${d.name}${d.watershed ? ` (${d.watershed})` : ''}`,
      missing: 'River gauge readings (discharge, gage height, water temperature)',
      reason: d.reason,
      last_observed_at: d.last_observed_at,
      source: USGS_SOURCE,
      source_url: usgsUrl('monitoring-locations', { id: d.id }),
      lat: d.lat,
      lon: d.lon,
    }));
  const wroteGaps = await replaceGaps('discover_usgs', mapGaps);

  const wroteDoc = await replaceDocSection('discover_usgs', renderDoc({ checkedAt, live, dropped }));

  await updateStatus('usgs_discovery', {
    layer: 'rivers',
    label: 'USGS station discovery',
    source: USGS_SOURCE,
    source_url: latest.url,
    state: 'ok',
    error: null,
    live_sites: live.length,
    dropped_sites: dropped.length,
    ...(wroteStations ? { last_changed_at: checkedAt } : {}),
  });

  console.log(`discover_usgs: ${live.length} live, ${dropped.length} dropped; api key: ${usingApiKey() ? 'yes' : 'no'}`);
  console.log(`  seeds: ${Object.entries(stations.seeds).map(([id, s]) => `${id} ${s.live ? 'LIVE' : 'dropped'}`).join(', ')}`);
  console.log(`  wrote stations.json: ${wroteStations}, gaps.json: ${wroteGaps}, DATA_GAPS.md: ${wroteDoc}`);
}

function renderDoc({ checkedAt, live, dropped }) {
  const fmt = (t) => (t ? t.slice(0, 10) : 'none found');
  const rows = (list) => list.map((d) =>
    `| ${d.id}${d.seed ? ' (seed)' : ''} | ${d.name} | ${fmt(d.last_observed_at)}${d.last_observation_kind && d.last_observation_kind !== 'continuous' ? ` (${d.last_observation_kind})` : ''} | ${d.reason} |`).join('\n');
  const head = '| Site | Name | Last observation | Reason dropped |\n|---|---|---|---|';
  const inScope = dropped.filter((d) => d.watershed && RIVER_SITE_TYPES.has(d.site_type));
  const notRiver = dropped.filter((d) => !RIVER_SITE_TYPES.has(d.site_type));
  const outside = dropped.filter((d) => RIVER_SITE_TYPES.has(d.site_type) && !d.watershed);
  const seeds = Object.keys(SEEDS).map((id) => {
    const l = live.find((s) => s.id === id);
    const d = dropped.find((s) => s.id === id);
    return `| ${id} | ${SEEDS[id]} | ${l ? 'live' : 'dropped'} | ${l ? l.series.map((x) => x.parameter_code).join(', ') : d?.reason ?? 'not checked'} |`;
  }).join('\n');
  return `## USGS river gauges (discover_usgs.mjs)

_Checked: ${checkedAt}_

Rule: a site is kept when it is a stream or estuary site in the Mystic, Charles,
Neponset or Weymouth/Weir watersheds and at least one discharge (00060), gage
height (00065) or water temperature (00010) series has an observation in the last
${LIVE_HOURS} hours (USGS \`latest-continuous\`). Live sites: ${live.length}. Dropped: ${dropped.length}.

### Seed candidates

| Site | Name | Result | Live series or reason |
|---|---|---|---|
${seeds}

### Dropped: in the target watersheds (${inScope.length})

${inScope.length ? `${head}\n${rows(inScope)}` : 'None.'}

### Dropped: outside the target watersheds (${outside.length})

${outside.length ? `${head}\n${rows(outside)}` : 'None.'}

### Dropped: not a river or estuary site (${notRiver.length})

${notRiver.length ? `${head}\n${rows(notRiver)}` : 'None.'}
`;
}

main().catch(async (err) => {
  console.error('discover_usgs failed:', err);
  // Keep the previous stations.json; record the failure.
  await updateStatus('usgs_discovery', { layer: 'rivers', label: 'USGS station discovery', source: USGS_SOURCE, state: 'error', error: errorMessage(err) }).catch(() => {});
  process.exitCode = 1;
});
