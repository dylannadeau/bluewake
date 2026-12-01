#!/usr/bin/env node
// Combined sewer overflow (CSO) notices from MWRA and the City of Cambridge.
// Both publish HTML only (no feed), so this is a deliberately tolerant scraper:
// - every parsed field keeps the exact source text beside it;
// - a value is parsed only when it is unambiguous, otherwise it is null and the
//   page shows the source text alone;
// - notes such as "(retracted - no activation)" are kept, never interpreted;
// - nothing is labelled safe or unsafe. Public-health wording is quoted verbatim.
// Outfall positions come from the map data MWRA embeds in its page (it maps
// MWRA and community outfalls, including Cambridge's). Writes data/cso.json.

import { join } from 'node:path';
import {
  DATA, errorMessage, fetchWithRetry, nowIso, readJson, replaceDocSection, replaceGaps, toIso,
  updateStatus, writeJsonIfChanged,
} from './lib.mjs';

const DAYS = 7;
const TZ = 'America/New_York';
const MWRA = {
  page: 'https://www.mwra.com/node/1127',
  html: 'https://www.mwra.com/harbor/html/cso_reporting.htm', // the iframe the page embeds
  source: 'MWRA CSO notifications',
};
const CAM = {
  page: 'https://www.cambridgema.gov/departments/publicworks/combinedseweroverflowreporting',
  source: 'City of Cambridge CSO reporting',
};

// ---------- HTML helpers (no dependencies) ----------

const ENT = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—' };
export function decode(s) {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENT[e.toLowerCase()] ?? m;
  });
}
export const text = (html) => decode(html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

// ---------- time helpers ----------

/** UTC epoch ms for a wall-clock time in America/New_York. */
function nyToUtc(y, mo, d, h, mi) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const offset = (t) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(t).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - t;
  };
  return guess - offset(guess - offset(guess));
}

/** One clock time like "10:50PM", "4:30 PM", "8:54 am". Returns null if absent or ambiguous. */
function oneTime(s) {
  const all = [...s.matchAll(/(\d{1,2}):(\d{2})\s*([ap])\.?\s*m\.?/gi)];
  if (all.length !== 1) return null; // none, or several (e.g. "8:54 am (8:45 am)")
  let h = +all[0][1] % 12;
  if (all[0][3].toLowerCase() === 'p') h += 12;
  return { h, mi: +all[0][2] };
}

// ---------- MWRA ----------

async function mwra(fetchedAt, since) {
  const html = await fetchWithRetry(MWRA.html, { as: 'text' });

  // Outfall positions and MWRA's own status wording, from the embedded map settings.
  const m = /<script type="application\/json" data-drupal-selector="drupal-settings-json">([\s\S]*?)<\/script>/.exec(html);
  if (!m) throw new Error('MWRA page has no drupal-settings-json block (layout changed?)');
  const maps = JSON.parse(m[1]).leaflet ?? {};
  const outfalls = new Map();
  for (const map of Object.values(maps)) {
    for (const f of map.features ?? []) {
      const popup = text(f.popup?.value ?? '');
      const id = /^([A-Z]{3}\d{3}[A-Z]?)/.exec(popup)?.[1];
      if (!id || !Number.isFinite(f.lat)) continue;
      const status = /Status:\s*(.+?)(?:$| Image )/.exec(popup)?.[1]?.trim() ?? null;
      const prev = outfalls.get(id);
      outfalls.set(id, { id, lat: f.lat, lon: f.lon, status_text: status ?? prev?.status_text ?? null, label: popup.split(' Image ')[0].slice(0, 160) });
    }
  }
  if (!outfalls.size) throw new Error('MWRA map data has no outfalls (layout changed?)');

  // Discharge details: one views-row per event, "<strong>Label: </strong>value" fields.
  const start = html.indexOf('Discharge Details');
  if (start < 0) throw new Error('MWRA page has no "Discharge Details" section (layout changed?)');
  const section = html.slice(start);
  const rows = section.split('<div class="views-row">').slice(1);
  const events = [];
  for (const row of rows) {
    const fields = [];
    for (const fm of row.matchAll(/<strong>\s*([^<:]+?)\s*:\s*<\/strong>([\s\S]*?)<\/div>/g)) {
      const label = text(fm[1]);
      const raw = fm[2];
      const src = text(raw);
      const dt = /datetime="([^"]+)"/.exec(raw)?.[1] ?? null; // machine-readable time when MWRA provides it
      fields.push({ label, text: src, iso: dt ? toIso(dt) : null });
    }
    if (!fields.length) continue;
    const get = (l) => fields.find((f) => f.label.toLowerCase() === l.toLowerCase());
    const csoText = get('CSO Number')?.text ?? '';
    const outfallId = /^([A-Z]{3}\d{3}[A-Z]?)/.exec(csoText)?.[1] ?? null;
    const startIso = get('Start Time')?.iso ?? null;
    const stopIso = get('Stop Time')?.iso ?? null;
    if (startIso && Date.parse(startIso) < since) break; // newest first; older rows are out of the window
    const vol = get('Volume (million gallons)');
    const volNum = vol ? /^\s*([\d.]+)\b/.exec(vol.text)?.[1] : null;
    const pos = outfallId ? outfalls.get(outfallId) : null;
    events.push({
      id: `mwra:${outfallId ?? csoText}:${startIso ?? 'unknown'}`,
      operator: 'MWRA',
      source: MWRA.source,
      source_url: MWRA.page,
      outfall_id: outfallId,
      outfall_name: csoText,
      lat: pos?.lat ?? null, lon: pos?.lon ?? null,
      position_source: pos ? 'MWRA CSO map' : null,
      start: startIso, stop: stopIso,
      observed_at: stopIso ?? startIso,
      fetched_at: fetchedAt,
      value: volNum ? Number(volNum) : null,
      unit: 'million gallons',
      fields: fields.map((f) => ({
        label: f.label,
        source_text: f.text,
        parsed: f.iso ?? (f.label === 'Volume (million gallons)' && volNum ? Number(volNum) : null),
      })),
    });
  }
  return { events, outfalls };
}

// ---------- Cambridge ----------

async function cambridge(fetchedAt, since, outfalls) {
  const html = await fetchWithRetry(CAM.page, { as: 'text' });
  const tables = [...html.matchAll(/<table[\s\S]*?<\/table>/gi)].map((m) => m[0]);
  const events = [];
  let tablesRead = 0;
  for (const tb of tables) {
    const rows = [...tb.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((r) => [...r[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => text(c[1])));
    if (!rows.length) continue;
    const header = rows[0].map((h) => h.toLowerCase());
    const col = (name) => header.findIndex((h) => h.includes(name));
    const ci = { date: col('event date'), cso: col('cso number'), loc: col('outfall location'), area: col('affected area'),
      start: col('start time'), stop: col('stop time'), dur: col('duration'), vol: col('volume'), rain: col('rainfall'), notice: col('notice') };
    if (ci.date < 0 || ci.cso < 0) continue; // not an activation table
    tablesRead++;
    for (const r of rows.slice(1)) {
      const cell = (k) => (ci[k] >= 0 ? r[ci[k]] ?? '' : '');
      const dateText = cell('date');
      const dm = /(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(dateText);
      if (!dm) continue;
      const [mo, d, y] = [+dm[1], +dm[2], +dm[3]];
      const dayStart = nyToUtc(y, mo, d, 0, 0);
      if (dayStart < since - 86_400_000) continue;

      const st = oneTime(cell('start'));
      const sp = oneTime(cell('stop'));
      const startMs = st ? nyToUtc(y, mo, d, st.h, st.mi) : null;
      let stopMs = sp ? nyToUtc(y, mo, d, sp.h, sp.mi) : null;
      if (startMs && stopMs && stopMs < startMs) stopMs += 86_400_000; // e.g. 11:50PM to 12:25AM
      if ((startMs ?? dayStart) < since) continue;

      const volume = parseCamVolume(cell('vol'));
      const rainText = cell('rain');
      const rain = /^\s*(\d*\.?\d+)\s*"?\s*$/.exec(rainText)?.[1];
      const id = cell('cso').replace(/\s+/g, '');
      const pos = outfalls.get(id);
      const dateNote = dateText.replace(dm[0], '').trim().replace(/^\((.*)\)$/, '$1') || null;
      const f = (label, source_text, parsed) => ({ label, source_text, parsed });
      events.push({
        id: `cam:${id}:${startMs ? toIso(startMs) : `${y}-${mo}-${d}`}`,
        operator: 'City of Cambridge',
        source: CAM.source,
        source_url: CAM.page,
        outfall_id: id,
        outfall_name: `${id}: ${cell('loc')}`,
        lat: pos?.lat ?? null, lon: pos?.lon ?? null,
        position_source: pos ? 'MWRA CSO map' : null,
        start: startMs ? toIso(startMs) : null,
        stop: stopMs ? toIso(stopMs) : null,
        observed_at: stopMs ? toIso(stopMs) : startMs ? toIso(startMs) : toIso(dayStart),
        fetched_at: fetchedAt,
        value: volume.reported,
        unit: 'million gallons',
        date_note: dateNote,
        fields: [
          f('Event Date', dateText, `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`),
          f('CSO Number', cell('cso'), id),
          f('Outfall Location', cell('loc'), null),
          f('Potentially Affected Area', cell('area'), null),
          f('Start Time', cell('start'), startMs ? toIso(startMs) : null),
          f('Stop Time', cell('stop'), stopMs ? toIso(stopMs) : null),
          f('Duration', cell('dur'), null),
          f('Volume (million gallons)', cell('vol'), volume.reported),
          f('Volume, estimated average of last three years (million gallons)', cell('vol'), volume.threeYearAverage),
          f('Event Rainfall (inches)', rainText, rain ? Number(rain) : null),
          ...(ci.notice >= 0 ? [f('Notice', cell('notice'), null)] : []),
        ],
      });
    }
  }
  if (!tablesRead) throw new Error('Cambridge page has no table with "Event Date" and "CSO Number" columns (layout changed?)');
  return events;
}

/**
 * Cambridge volume cells mix formats, e.g.
 *   "0.22 MG (Estimated Average of Last Three Years)"          -> average only
 *   "0.14 MG 0.22 MG (Estimated Average of Last Three Years)"  -> reported + average
 *   "<0.01 MG (0.22 MG Estimated Average of Last Three Years)"  -> "<0.01" kept as text only
 *   "0.75 MG (estimated average of last three years) (0.21 MG)" -> ambiguous: text only
 * A number is assigned a meaning only when the wording next to it says what it is.
 */
function parseCamVolume(s) {
  const out = { reported: null, threeYearAverage: null };
  const AVG = /^\s*(?:MG)?\s*\(?\s*estimated average of last three years/i;
  const candidates = [];
  for (const m of s.matchAll(/(<\s*)?(\d*\.?\d+)/g)) {
    const before = s.slice(0, m.index);
    const after = s.slice(m.index + m[0].length);
    const insideParen = (before.match(/\(/g) ?? []).length > (before.match(/\)/g) ?? []).length;
    if (AVG.test(after)) {
      // "0.22 MG (Estimated Average ...)" or "(0.22 MG Estimated Average ...)"
      if (out.threeYearAverage === null && !m[1]) out.threeYearAverage = Number(m[2]);
      continue;
    }
    candidates.push({ less: Boolean(m[1]), value: Number(m[2]), insideParen });
  }
  // A reported volume only when exactly one other number exists, it is outside
  // parentheses (bare "(0.21 MG)" values are unexplained), and it is not "<x".
  if (candidates.length === 1 && !candidates[0].insideParen && !candidates[0].less) out.reported = candidates[0].value;
  return out;
}

// ---------- verbatim notices ----------

function healthNotice(html) {
  const t = text(html);
  const m = /Public health officials recommend[^.]*\./.exec(t);
  return m ? m[0] : null;
}

// ---------- main ----------

async function main() {
  const fetchedAt = nowIso();
  const since = Date.now() - DAYS * 86_400_000;
  const errors = [];
  const sources = {};
  let events = [];
  let outfalls = new Map();
  const notices = [];
  const prevDoc = await readJson(join(DATA, 'cso.json'));

  try {
    const r = await mwra(fetchedAt, since);
    outfalls = r.outfalls;
    events.push(...r.events);
    sources.mwra = { state: 'ok', events: r.events.length, outfalls: r.outfalls.size };
  } catch (err) {
    errors.push(`MWRA: ${errorMessage(err)}`);
    sources.mwra = { state: 'error', error: errorMessage(err) };
    events.push(...(prevDoc?.events ?? []).filter((e) => e.operator === 'MWRA'));
  }
  try {
    const camEvents = await cambridge(fetchedAt, since, outfalls);
    events.push(...camEvents);
    sources.cambridge = { state: 'ok', events: camEvents.length };
  } catch (err) {
    errors.push(`Cambridge: ${errorMessage(err)}`);
    sources.cambridge = { state: 'error', error: errorMessage(err) };
    events.push(...(prevDoc?.events ?? []).filter((e) => e.operator === 'City of Cambridge'));
  }

  if (Object.values(sources).every((x) => x.state === 'error')) {
    for (const [key, x] of Object.entries(sources)) {
      await updateStatus(`cso_${key}`, { layer: 'sewage overflows', label: `${(key === 'mwra' ? MWRA : CAM).source} (scraped HTML)`, state: 'error', error: x.error });
    }
    throw new Error(`all CSO sources failed; kept the previous cso.json: ${errors.join(' | ')}`);
  }

  // Quote each source's public-health wording exactly, with a link.
  for (const [src, url, page] of [[MWRA.source, MWRA.page, MWRA.html], [CAM.source, CAM.page, CAM.page]]) {
    try {
      const t = healthNotice(await fetchWithRetry(page, { as: 'text' }));
      if (t) notices.push({ source: src, source_url: url, text: t });
    } catch { /* the event fetch above already recorded any failure */ }
  }

  events = events
    .filter((e) => !e.start || Date.parse(e.start) >= since)
    .sort((a, b) => (b.start ?? '').localeCompare(a.start ?? ''));

  const doc = {
    generated_at: fetchedAt,
    window_days: DAYS,
    note: 'Scraped from HTML notice pages. Every field keeps the exact source text; parsed values are filled only when unambiguous. Positions from MWRA\'s CSO map.',
    notices,
    events,
  };
  const wrote = await writeJsonIfChanged(join(DATA, 'cso.json'), doc);

  // Events whose outfall has no published position cannot be mapped: list them as gaps.
  const unmapped = events.filter((e) => e.lat === null);
  await replaceGaps('fetch_cso', unmapped.map((e) => ({
    id: `cso-position:${e.outfall_id ?? e.outfall_name}`,
    layer: 'sewage overflows',
    area: e.outfall_name,
    missing: 'Map position for this outfall',
    reason: 'outfall not found on MWRA\'s CSO map; the notice is listed in the panel only',
    source: e.source, source_url: e.source_url,
  })));
  await replaceDocSection('fetch_cso', `## Sewage overflow notices (fetch_cso.mjs)

_Checked: ${fetchedAt}_

MWRA (${MWRA.page}, map iframe ${MWRA.html}) and Cambridge (${CAM.page}) publish
CSO notices as HTML only; there is no machine-readable feed. The scraper keeps
the source text of every field and parses only unambiguous values. Cambridge's
older rows (2025 and earlier) put a second value in parentheses without saying
what it is; those values are kept as text and not parsed.
${unmapped.length ? `\nOutfalls without a published position: ${[...new Set(unmapped.map((e) => e.outfall_id))].join(', ')}.` : ''}
${errors.length ? `\nLast run problems: ${errors.join(' | ')}` : ''}
`);

  for (const [key, s] of Object.entries(sources)) {
    const meta = key === 'mwra' ? MWRA : CAM;
    const latest = events.filter((e) => (key === 'mwra' ? e.operator === 'MWRA' : e.operator !== 'MWRA')).map((e) => e.observed_at).sort().at(-1) ?? null;
    await updateStatus(`cso_${key}`, {
      layer: 'sewage overflows',
      label: `${meta.source} (scraped HTML)`,
      source: meta.source,
      source_url: meta.page,
      state: s.state,
      error: s.error ?? null,
      events_in_window: s.events ?? null,
      latest_observed_at: latest,
      ...(wrote && s.state === 'ok' ? { last_changed_at: fetchedAt } : {}),
    });
  }

  console.log(`fetch_cso: ${events.length} events in the last ${DAYS} days, ${notices.length} notices, wrote: ${wrote}`);
  for (const e of events) console.log(`  ${e.operator} ${e.outfall_id} ${e.start} → ${e.stop} value=${e.value} ${e.lat ? '' : '(no position)'}${e.date_note ? ` note="${e.date_note}"` : ''}`);
  if (errors.length) { console.warn('  problems:\n  ' + errors.join('\n  ')); }
}

main().catch(async (err) => {
  console.error('fetch_cso failed:', err);
  process.exitCode = 1;
});
