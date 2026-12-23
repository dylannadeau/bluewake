#!/usr/bin/env node
// For today's calendar date (Boston time), fetch each river gauge's historical day-of-year
// percentiles of daily mean flow (discharge, else gage height) from the USGS Water Data
// Statistics API, and write data/normals.json. The page compares the latest 24-hour mean
// with these thresholds. Facts only: percentile bands, no judgement about what they mean.
//
// Usage: node scripts/fetch_normals.mjs [--date=YYYY-MM-DD] [--probe]
//   --date   compute for another date (default: today in America/New_York)
//   --probe  print the first raw records of the response and exit, to inspect the API's layout

import { join } from 'node:path';
import {
  DATA, chunk, errorMessage, fetchWithRetry, nowIso, readJson, updateStatus, writeJsonIfChanged,
} from './lib.mjs';
import { STATS_SOURCE, STATS_URL, buildSiteNormals, extractRows, monthDay } from './normals.mjs';

const SITES_PER_REQUEST = 20;
const MAX_PAGES = 10;
const PARAMS = ['00060', '00065'];

const args = process.argv.slice(2);
const argVal = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const probe = args.includes('--probe');

function bostonDate() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date()); // en-CA gives YYYY-MM-DD
}

// Optional key, sent as a header (never in the URL), like the other USGS scripts.
const headers = () => ({ Accept: 'application/json', ...(process.env.USGS_API_KEY ? { 'X-Api-Key': process.env.USGS_API_KEY } : {}) });

function requestUrl(siteIds, md) {
  const u = new URL(STATS_URL);
  for (const id of siteIds) u.searchParams.append('monitoring_location_id', id);
  for (const p of PARAMS) u.searchParams.append('parameter_code', p);
  u.searchParams.set('computation_type', 'percentile');
  u.searchParams.set('normal_type', 'DOY');
  u.searchParams.set('start_date', md);
  u.searchParams.set('end_date', md);
  u.searchParams.set('page_size', '1000');
  return u.toString();
}

async function fetchAllPages(firstUrl) {
  const docs = [];
  let url = firstUrl;
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const doc = await fetchWithRetry(url, { headers: headers() });
    docs.push(doc);
    const next = doc?.links?.find?.((l) => l.rel === 'next')?.href ?? doc?.next ?? null;
    url = typeof next === 'string' && next !== url ? next : null;
  }
  return docs;
}

async function main() {
  const fetchedAt = nowIso();
  const date = argVal('date') ?? bostonDate();
  const md = monthDay(date);
  if (!md) throw new Error(`bad --date: ${date}`);

  const stationsDoc = await readJson(join(DATA, 'stations.json'));
  const stations = (stationsDoc?.stations ?? []).filter((s) => s.series.some((x) => PARAMS.includes(x.parameter_code)));
  if (!stations.length) throw new Error('data/stations.json has no stations with discharge or gage height; run discover_usgs.mjs first');

  if (probe) {
    const docs = await fetchAllPages(requestUrl(stations.slice(0, 2).map((s) => s.id), md));
    console.log(JSON.stringify(docs[0], null, 2).slice(0, 4000));
    console.log('\nparsed rows (first 12):', JSON.stringify(extractRows(docs[0]).slice(0, 12), null, 1));
    return;
  }

  const rowsBySite = new Map();
  const errors = [];
  let failed = 0;
  const groups = chunk(stations, SITES_PER_REQUEST);
  for (const group of groups) {
    try {
      const docs = await fetchAllPages(requestUrl(group.map((s) => s.id), md));
      for (const doc of docs) for (const r of extractRows(doc)) {
        if (!r.site) continue;
        if (!rowsBySite.has(r.site)) rowsBySite.set(r.site, []);
        rowsBySite.get(r.site).push(r);
      }
    } catch (err) {
      failed++;
      errors.push(`request for ${group.length} sites (${group[0].id}…) failed: ${errorMessage(err).replace(/ for https?:\/\/\S+/, '')}`);
      for (const s of group) rowsBySite.set(s.id, null); // distinguishes "request failed" from "nothing returned"
    }
  }
  if (failed === groups.length) {
    throw new Error(`all ${groups.length} USGS statistics requests failed; kept the previous normals.json. First error: ${errors[0]}`);
  }

  const sites = {};
  const unavailable = [];
  for (const s of stations) {
    const rows = rowsBySite.get(s.id);
    if (rows === null) { unavailable.push({ id: s.id, name: s.name, reason: 'statistics request failed' }); continue; }
    const { entry, reason } = buildSiteNormals(rows ?? [], md);
    if (entry) sites[s.id] = { ...entry, source_url: `https://waterdata.usgs.gov/monitoring-location/${s.id}/statistics/` };
    else unavailable.push({ id: s.id, name: s.name, reason });
  }
  if (!Object.keys(sites).length) {
    throw new Error(`the API answered but no site produced usable percentiles for ${md}; kept the previous normals.json. Run with --probe to inspect the response. First reason: ${unavailable[0]?.reason}`);
  }

  const doc = {
    generated_at: fetchedAt,
    date,
    month_day: md,
    source: STATS_SOURCE,
    source_url: 'https://api.waterdata.usgs.gov/statistics/v0/observationNormals',
    note: 'Percentiles of daily mean values for this calendar day over each gauge\'s approved record (discharge where the gauge has it, otherwise gage height).',
    sites,
    unavailable: unavailable.sort((a, b) => a.id.localeCompare(b.id)),
  };
  const wrote = await writeJsonIfChanged(join(DATA, 'normals.json'), doc);
  await updateStatus('usgs_normals', {
    layer: 'rivers',
    label: 'USGS historical percentiles for the date',
    source: STATS_SOURCE,
    source_url: 'https://api.waterdata.usgs.gov/statistics/v0/observationNormals',
    state: errors.length ? 'partial' : 'ok',
    error: errors.length ? errors.join(' | ').slice(0, 1000) : null,
    sites: Object.keys(sites).length,
    latest_observed_at: null,
    ...(wrote ? { last_changed_at: fetchedAt } : {}),
  });
  console.log(`fetch_normals ${date}: ${Object.keys(sites).length}/${stations.length} sites with percentiles, ${unavailable.length} without, wrote: ${wrote}`);
  for (const u of unavailable) console.warn(`  ${u.id} ${u.name}: ${u.reason}`);
}

main().catch(async (err) => {
  console.error('fetch_normals failed:', err);
  await updateStatus('usgs_normals', {
    layer: 'rivers', label: 'USGS historical percentiles for the date', source: STATS_SOURCE, state: 'error', error: errorMessage(err),
  }).catch(() => {});
  process.exitCode = 1;
});
