// USGS Water Data OGC API client (https://api.waterdata.usgs.gov/ogcapi/v1/).
// Filter names verified against openapi?f=json: monitoring_location_id and
// parameter_code are query parameters on continuous, latest-continuous and
// time-series-metadata; both accept comma-separated lists. `time` accepts
// RFC 3339 intervals or ISO 8601 durations (e.g. P7D). Values are strings.

import { fetchWithRetry } from './lib.mjs';

export const USGS_BASE = 'https://api.waterdata.usgs.gov/ogcapi/v1';
export const USGS_SOURCE = 'USGS Water Data OGC API';

// The key is optional: without it the API works at a lower hourly rate limit.
// It is sent as a header (never in the URL), so URLs can be logged and stored.
function headers() {
  const key = process.env.USGS_API_KEY;
  return key ? { 'X-Api-Key': key } : {};
}

export const usingApiKey = () => Boolean(process.env.USGS_API_KEY);

export function usgsUrl(collection, params) {
  const u = new URL(`${USGS_BASE}/collections/${collection}/items`);
  u.searchParams.set('f', 'json');
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) u.searchParams.set(k, v);
  // Keep commas readable in stored source URLs.
  return u.toString().replace(/%2C/g, ',');
}

/** Fetch every page of an items query, following rel=next cursor links. */
export async function usgsItems(collection, params, { maxPages = 50 } = {}) {
  let url = usgsUrl(collection, params);
  const first = url;
  const features = [];
  for (let page = 0; url && page < maxPages; page++) {
    const doc = await fetchWithRetry(url, { headers: headers() });
    features.push(...(doc.features ?? []));
    url = doc.links?.find((l) => l.rel === 'next')?.href ?? null;
  }
  return { features, url: first };
}

/** Public, human-facing page for a monitoring location. */
export const usgsPageUrl = (id) => `https://waterdata.usgs.gov/monitoring-location/${id}/`;

export const TARGET_PARAMS = {
  '00060': { key: 'discharge', label: 'Discharge', unit: 'ft³/s' },
  '00065': { key: 'gage_height', label: 'Gage height', unit: 'ft' },
  '00010': { key: 'water_temp', label: 'Water temperature', unit: '°C' },
};
