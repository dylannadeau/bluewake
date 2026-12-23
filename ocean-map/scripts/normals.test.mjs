// Run: node --test scripts/normals.test.mjs   (from ocean-map/; Node 20+, no dependencies)
// Fixtures mimic the plausible response layouts of the USGS statistics API; none is a
// recording of a live response, so run `node scripts/fetch_normals.mjs --probe` once against
// the real API to confirm the layout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN_SAMPLES, bandFor, buildSiteNormals, extractRows, monthDay } from './normals.mjs';

const PCTS = [5, 10, 25, 50, 75, 90, 95];
const VALS = ['10', '20', '40', '80', '150', '300', '500'];

// A: GeoJSON feature, rows nested under properties.data with parallel arrays.
const nested = {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    properties: {
      monitoring_location_id: 'USGS-01', parameter_code: '00060', unit_of_measure: 'ft^3/s',
      data: [
        { time_of_year: '12-06', time_of_year_type: 'day_of_year', computation: 'percentile', percentiles: PCTS, values: VALS, sample_count: 62 },
        { time_of_year: '12', time_of_year_type: 'month_of_year', computation: 'percentile', percentiles: PCTS, values: VALS.map((v) => String(Number(v) * 9)), sample_count: 62 },
      ],
    },
  }],
};

// B: flat, one row per percentile.
const flat = {
  features: PCTS.map((q, i) => ({
    properties: {
      monitoring_location_id: 'USGS-02', parameter_code: '00065', unit_of_measure: 'ft',
      time_of_year: '12-06', time_of_year_type: 'day_of_year', computation: 'percentile',
      percentile: String(q), value: VALS[i], sample_count: '30',
    },
  })),
};

// C: values as objects.
const objects = {
  data: [{
    monitoring_location_id: 'USGS-03', parameter_code: '00060',
    time_of_year: '12-06', time_of_year_type: 'day_of_year', computation: 'percentile', sample_count: 15,
    values: PCTS.map((q, i) => ({ percentile: q, value: VALS[i] })),
  }],
};

test('monthDay accepts dates and month-days', () => {
  assert.equal(monthDay('2026-12-06'), '12-06');
  assert.equal(monthDay('12-6'), '12-06');
  assert.equal(monthDay('13-01'), null);
  assert.equal(monthDay(null), null);
});

test('nested layout: day-of-year rows only, strings parsed', () => {
  const rows = extractRows(nested);
  const { entry } = buildSiteNormals(rows, '12-06');
  assert.equal(entry.parameter_code, '00060');
  assert.equal(entry.sample_count, 62);
  assert.equal(entry.percentiles['90'], 300); // not the month-of-year 2700
  assert.equal(entry.unit, 'ft^3/s');
});

test('flat layout', () => {
  const { entry } = buildSiteNormals(extractRows(flat), '12-06');
  assert.equal(entry.parameter_code, '00065');
  assert.deepEqual(Object.keys(entry.percentiles), ['5', '10', '25', '50', '75', '90', '95']);
});

test('object-values layout', () => {
  const { entry } = buildSiteNormals(extractRows(objects), '12-06');
  assert.equal(entry.percentiles['25'], 40);
});

test('discharge is preferred over gage height', () => {
  const rows = [...extractRows(nested), ...extractRows(flat).map((r) => ({ ...r, site: 'USGS-01' }))];
  assert.equal(buildSiteNormals(rows.filter((r) => r.site === 'USGS-01'), '12-06').entry.parameter_code, '00060');
});

test('gage height is the fallback when discharge is unusable', () => {
  const bad = extractRows(nested).map((r) => ({ ...r, sample_count: 3 })); // too short
  const good = extractRows(flat).map((r) => ({ ...r, site: 'USGS-01' }));
  assert.equal(buildSiteNormals([...bad, ...good], '12-06').entry.parameter_code, '00065');
});

test('short record is refused with a reason', () => {
  const rows = extractRows(objects).map((r) => ({ ...r, sample_count: MIN_SAMPLES - 1 }));
  const { entry, reason } = buildSiteNormals(rows, '12-06');
  assert.equal(entry, undefined);
  assert.match(reason, /only 9 years/);
});

test('missing required percentiles are refused', () => {
  const rows = extractRows(flat).filter((r) => r.percentile !== 90);
  assert.match(buildSiteNormals(rows, '12-06').reason, /not returned/);
});

test('out-of-order percentiles are refused', () => {
  const rows = extractRows(flat).map((r) => (r.percentile === 50 ? { ...r, value: 9999 } : r));
  assert.match(buildSiteNormals(rows, '12-06').reason, /increasing order/);
});

test('wrong day and empty responses give a reason, not a crash', () => {
  assert.match(buildSiteNormals(extractRows(flat), '01-15').reason, /^no day-of-year percentiles returned for 01-15/);
  assert.match(buildSiteNormals([], '12-06').reason, /no day-of-year percentiles returned/);
  assert.deepEqual(extractRows(null), []);
  assert.deepEqual(extractRows({}), []);
});

test('bands are exact at the thresholds', () => {
  const p = { 10: 20, 25: 40, 75: 150, 90: 300 };
  const P = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v]));
  assert.equal(bandFor(19.9, P), 'lo2');
  assert.equal(bandFor(20, P), 'lo1');
  assert.equal(bandFor(39.9, P), 'lo1');
  assert.equal(bandFor(40, P), 'mid');
  assert.equal(bandFor(150, P), 'mid');
  assert.equal(bandFor(150.1, P), 'hi1');
  assert.equal(bandFor(300, P), 'hi1');
  assert.equal(bandFor(300.1, P), 'hi2');
  assert.equal(bandFor(NaN, P), null);
  assert.equal(bandFor(5, null), null);
});
