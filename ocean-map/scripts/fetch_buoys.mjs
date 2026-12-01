#!/usr/bin/env node
// Buoys in Massachusetts Bay. Writes data/buoys.json.
//
// NDBC 44013 (Boston, 16 NM east of Boston):
//   primary  https://www.ndbc.noaa.gov/data/realtime2/44013.txt (last 45 days,
//            whitespace columns, two "#" header lines: names then units; NDBC's
//            measurement-descriptions page states missing values are "MM")
//   fallback NERACOOS ERDDAP tabledap NDBC_44013 (same variable names, NaN = missing)
// NERACOOS A01 (Mass Bay, 10 m): ERDDAP A01_ocean_010m temperature and salinity.
//   Plotted only if its newest valid reading is recent; its metadata gives
//   conflicting deployment dates, so recency is checked against the data itself.

import { join } from 'node:path';
import {
  DATA, errorMessage, fetchWithRetry, hourlySeries, nowIso, parseNum, readJson,
  replaceDocSection, replaceGaps, toIso, updateStatus, writeJsonIfChanged,
} from './lib.mjs';

const DAYS = 7;
const HOUR = 3_600_000;
const RECENT_HOURS = 48; // newer than this counts as a live buoy

const NDBC_ID = '44013';
const NDBC_TXT = `https://www.ndbc.noaa.gov/data/realtime2/${NDBC_ID}.txt`;
const NDBC_PAGE = `https://www.ndbc.noaa.gov/station_page.php?station=${NDBC_ID}`;
const NDBC_POS = { lat: 42.346, lon: -70.651 }; // NDBC station page and ERDDAP actual_range
const ERDDAP = 'https://data.neracoos.org/erddap/tabledap';

// Columns we show, by NDBC header name.
const NDBC_VARS = [
  { col: 'WTMP', name: 'Sea surface temperature', unit: 'degC' },
  { col: 'WVHT', name: 'Significant wave height', unit: 'm' },
  { col: 'DPD', name: 'Dominant wave period', unit: 'sec' },
  { col: 'WSPD', name: 'Wind speed', unit: 'm/s' },
  { col: 'GST', name: 'Wind gust', unit: 'm/s' },
  { col: 'ATMP', name: 'Air temperature', unit: 'degC' },
];

const A01 = {
  id: 'NERACOOS-A01',
  dataset: 'A01_ocean_010m',
  lat: 42.52433, lon: -70.56555,
  page: 'https://oceandata.umeoce.maine.edu/buoy/A01',
};

const since = () => toIso(Date.now() - (DAYS + 1) * 24 * HOUR); // one spare day; hourlySeries trims

// ---------- NDBC realtime2 text ----------

function parseNdbcText(text) {
  const lines = text.split('\n').filter((l) => l.trim());
  const header = lines.find((l) => l.startsWith('#'));
  if (!header) throw new Error('NDBC file has no "#" header line');
  const names = header.replace(/^#/, '').trim().split(/\s+/);
  const idx = (n) => names.indexOf(n);
  for (const n of ['YY', 'MM', 'DD', 'hh', 'mm']) if (idx(n) < 0) throw new Error(`NDBC header lacks ${n}: ${header}`);
  // The second "#" line holds units; check it agrees with what we label.
  const unitsLine = lines.filter((l) => l.startsWith('#'))[1]?.replace(/^#/, '').trim().split(/\s+/) ?? [];
  const rows = [];
  for (const l of lines) {
    if (l.startsWith('#')) continue;
    const c = l.trim().split(/\s+/);
    if (c.length !== names.length) continue;
    // Note: the header's "MM" is the month column; data cells equal to "MM" mean missing.
    const t = Date.UTC(+c[idx('YY')], +c[idx('MM')] - 1, +c[idx('DD')], +c[idx('hh')], +c[idx('mm')]);
    const rec = { t };
    for (const v of NDBC_VARS) if (idx(v.col) >= 0) rec[v.col] = parseNum(c[idx(v.col)]); // parseNum maps "MM" to null
    rows.push(rec);
  }
  const units = Object.fromEntries(names.map((n, i) => [n, unitsLine[i]]));
  return { rows: rows.sort((a, b) => a.t - b.t), units };
}

async function ndbcFromText() {
  const text = await fetchWithRetry(NDBC_TXT, { as: 'text' });
  const { rows, units } = parseNdbcText(text);
  const mismatch = NDBC_VARS.filter((v) => units[v.col] && units[v.col] !== v.unit);
  if (mismatch.length) throw new Error(`NDBC unit header changed: ${mismatch.map((v) => `${v.col}=${units[v.col]}`).join(', ')}`);
  return { rows, source: 'NOAA National Data Buoy Center (realtime2)', source_url: NDBC_TXT };
}

async function ndbcFromErddap() {
  const vars = NDBC_VARS.map((v) => v.col).join(',');
  const url = `${ERDDAP}/NDBC_${NDBC_ID}.json?time,${vars}&time>=${since()}`;
  const doc = await fetchWithRetry(url);
  const cols = doc.table.columnNames;
  const rows = doc.table.rows.map((r) => {
    const rec = { t: Date.parse(r[cols.indexOf('time')]) };
    for (const v of NDBC_VARS) rec[v.col] = parseNum(r[cols.indexOf(v.col)]);
    return rec;
  });
  return { rows: rows.sort((a, b) => a.t - b.t), source: 'NERACOOS ERDDAP (copy of NDBC 44013)', source_url: url };
}

function seriesFrom(rows, vars, src, fetchedAt) {
  // No clock-based cutoff here: hourlySeries keeps the 7 days before each
  // series' latest reading, so an idle buoy does not change the file.
  const out = [];
  for (const v of vars) {
    const pts = rows.filter((r) => r[v.col] !== null && r[v.col] !== undefined).map((r) => ({ t: r.t, v: r[v.col] }));
    if (!pts.length) continue;
    const last = pts.at(-1);
    out.push({
      key: v.col,
      parameter_name: v.name,
      source: src.source,
      source_url: src.source_url,
      observed_at: toIso(last.t),
      fetched_at: fetchedAt,
      value: last.v,
      unit: v.unit,
      hourly: hourlySeries(pts, { days: DAYS }),
    });
  }
  return out;
}

// ---------- main ----------

async function main() {
  const fetchedAt = nowIso();
  const prev = await readJson(join(DATA, 'buoys.json'));
  const prevById = new Map((prev?.stations ?? []).map((s) => [s.id, s]));
  const stations = [];
  const gaps = [];
  const errors = [];
  const notes = [];

  // NDBC 44013: text file first, ERDDAP copy if that fails.
  let ndbc = null;
  try {
    ndbc = await ndbcFromText();
  } catch (err) {
    notes.push(`NDBC text file failed (${errorMessage(err)}); used the NERACOOS ERDDAP copy.`);
    try {
      ndbc = await ndbcFromErddap();
    } catch (err2) {
      errors.push(`NDBC ${NDBC_ID}: text file failed (${errorMessage(err)}); ERDDAP fallback failed (${errorMessage(err2)})`);
    }
  }
  if (ndbc) {
    const series = seriesFrom(ndbc.rows, NDBC_VARS, ndbc, fetchedAt);
    if (series.length) {
      stations.push({
        id: `NDBC-${NDBC_ID}`, name: `Boston buoy (NDBC ${NDBC_ID})`, subtitle: '16 NM east of Boston',
        ...NDBC_POS, page_url: NDBC_PAGE, series,
      });
    } else {
      gaps.push({ id: `ndbc:${NDBC_ID}`, layer: 'buoys', area: `Boston buoy NDBC ${NDBC_ID}`, missing: 'Buoy readings',
        reason: `no values in the last ${DAYS} days`, source: ndbc.source, source_url: ndbc.source_url, ...NDBC_POS });
    }
  } else if (prevById.has(`NDBC-${NDBC_ID}`)) {
    stations.push(prevById.get(`NDBC-${NDBC_ID}`)); // keep last good data; status shows the error
  }

  // NERACOOS A01 at 10 m.
  const a01Url = `${ERDDAP}/${A01.dataset}.csv?time,temperature,salinity&time>=${since()}`;
  const a01LastUrl = `${ERDDAP}/${A01.dataset}.csv?time,temperature,salinity&temperature!=NaN&orderByMax("time")`;
  try {
    const csv = await fetchWithRetry(a01Url, { as: 'text' });
    const [head, units, ...lines] = csv.trim().split('\n');
    const cols = head.split(',');
    const unitRow = units.split(',');
    const rows = lines.map((l) => {
      const c = l.split(',');
      return { t: Date.parse(c[cols.indexOf('time')]), temperature: parseNum(c[cols.indexOf('temperature')]), salinity: parseNum(c[cols.indexOf('salinity')]) };
    }).filter((r) => Number.isFinite(r.t));
    const valid = rows.filter((r) => r.temperature !== null || r.salinity !== null);
    const newest = valid.at(-1)?.t ?? null;
    const recent = newest && Date.now() - newest <= RECENT_HOURS * HOUR;
    if (recent) {
      const src = { source: 'NERACOOS ERDDAP (University of Maine buoy A01)', source_url: a01Url };
      const vars = [
        { col: 'temperature', name: 'Water temperature (10 m)', unit: unitRow[cols.indexOf('temperature')] },
        { col: 'salinity', name: 'Salinity (10 m)', unit: unitRow[cols.indexOf('salinity')] },
      ];
      stations.push({ id: A01.id, name: 'Mass Bay buoy A01 (NERACOOS)', subtitle: 'SE of Gloucester · 10 m depth',
        lat: A01.lat, lon: A01.lon, page_url: A01.page, series: seriesFrom(rows, vars, src, fetchedAt) });
    } else {
      // Rows exist but carry no values: find the newest valid reading to report it.
      let lastValid = newest;
      if (!lastValid) {
        try {
          const last = await fetchWithRetry(a01LastUrl, { as: 'text' });
          const t = last.trim().split('\n')[2]?.split(',')[0];
          lastValid = t ? Date.parse(t) : null;
        } catch { /* reported below as unknown */ }
      }
      const latestStamp = rows.at(-1)?.t;
      gaps.push({
        id: 'neracoos:A01', layer: 'buoys', area: 'Mass Bay buoy A01 (NERACOOS), 10 m',
        missing: 'Water temperature and salinity at 10 m',
        reason: `no recent readings: newest valid value ${lastValid ? toIso(lastValid).slice(0, 10) : 'unknown'}` +
          (latestStamp ? `; rows through ${toIso(latestStamp).slice(0, 10)} are empty (NaN)` : '') +
          '. Dataset metadata says buoy A0147 was recovered 2024-08-16, which conflicts with values after that date.',
        last_observed_at: lastValid ? toIso(lastValid) : null,
        source: 'NERACOOS ERDDAP', source_url: a01LastUrl, lat: A01.lat, lon: A01.lon,
      });
    }
  } catch (err) {
    errors.push(`A01: ${errorMessage(err)}`);
    if (prevById.has(A01.id)) stations.push(prevById.get(A01.id));
  }

  if (!stations.length && errors.length) throw new Error(errors.join(' | '));

  const doc = { generated_at: fetchedAt, notes: notes.length ? notes : undefined, stations };
  const wrote = await writeJsonIfChanged(join(DATA, 'buoys.json'), doc);
  await replaceGaps('fetch_buoys', gaps);
  await replaceDocSection('fetch_buoys', renderDoc(gaps, notes, fetchedAt));
  await updateStatus('buoys', {
    layer: 'buoys',
    label: 'Buoys (NDBC 44013, NERACOOS A01)',
    source: ndbc?.source ?? 'NOAA NDBC / NERACOOS',
    source_url: NDBC_PAGE,
    state: errors.length ? 'partial' : 'ok',
    error: errors.length ? errors.join(' | ').slice(0, 1000) : null,
    stations: stations.length,
    gaps: gaps.length,
    latest_observed_at: stations.flatMap((s) => s.series.map((x) => x.observed_at)).sort().at(-1) ?? null,
    ...(wrote ? { last_changed_at: fetchedAt } : {}),
  });
  console.log(`fetch_buoys: ${stations.length} stations, ${gaps.length} gaps, wrote: ${wrote}`);
  for (const s of stations) for (const x of s.series) console.log(`  ${s.id} ${x.key}: ${x.value} ${x.unit} at ${x.observed_at} (${x.source})`);
  for (const g of gaps) console.log(`  gap: ${g.area}: ${g.reason}`);
  for (const n of notes) console.log(`  note: ${n}`);
  if (errors.length) console.warn('  problems:\n  ' + errors.join('\n  '));
}

function renderDoc(gaps, notes, checkedAt) {
  return `## Buoys (fetch_buoys.mjs)

_Checked: ${checkedAt}_

NDBC ${NDBC_ID} from ${NDBC_TXT} (fallback: NERACOOS ERDDAP NDBC_${NDBC_ID}).
NERACOOS A01 at 10 m from ERDDAP ${A01.dataset}; plotted only when its newest
valid reading is under ${RECENT_HOURS} hours old.

${gaps.length ? gaps.map((g) => `- **${g.area}**: ${g.missing}. ${g.reason} Check: ${g.source_url}`).join('\n') : 'No gaps.'}
${notes.map((n) => `- Note: ${n}`).join('\n')}
`;
}

main().catch(async (err) => {
  console.error('fetch_buoys failed:', err);
  await updateStatus('buoys', { layer: 'buoys', label: 'Buoys (NDBC 44013, NERACOOS A01)', state: 'error', error: errorMessage(err) }).catch(() => {});
  process.exitCode = 1;
});
