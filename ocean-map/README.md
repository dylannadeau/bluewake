# Boston ocean and river conditions map

A static map of public water data around Boston. Scheduled GitHub Actions run
the scripts in `scripts/`, which fetch public data and commit small JSON/GeoJSON
snapshots to `data/`. The page reads only those files.

No framework, no build step, no dependencies: Node 20+ with built-in `fetch`.

## Scripts

| Script | Writes | Notes |
|---|---|---|
| `scripts/discover_usgs.mjs` | `data/stations.json`, `docs/DATA_GAPS.md`, `data/gaps.json` | Run by hand and weekly. Finds live USGS river gauges. |
| `scripts/fetch_rivers.mjs` | `data/rivers.geojson` | Last 7 days of discharge, gage height and water temperature. |
| `scripts/fetch_normals.mjs` | `data/normals.json` | USGS Statistics API: percentiles of daily mean flow for today's date (discharge, else gage height), used to compare each gauge's latest 24-hour mean. `--probe` prints the raw API response. Gauges with under 10 years of record or no percentiles are listed under `unavailable` in the file, not in `gaps.json`, because the gauge itself is live. |
| `scripts/fetch_tides.mjs` | `data/tides.json` | NOAA CO-OPS 8443970: water level and predictions (MLLW, m); 48 h per pull, merged up to 7 days. |
| `scripts/fetch_buoys.mjs` | `data/buoys.json` | NDBC 44013 (text file; NERACOOS ERDDAP fallback), NERACOOS A01 and the seasonal EPA Charles River buoy (EPA CSV feed), each plotted only when recent. |
| `scripts/fetch_cso.mjs` | `data/cso.json` | MWRA and Cambridge sewage overflow notices, scraped from HTML (no feed exists); source text kept beside every parsed field. |
| `scripts/fetch_satellite.mjs` | `data/sst.geojson`, `data/chlorophyll.geojson` | EXPERIMENTAL: CoastWatch ERDDAP daily SST (Geo-polar Blended) and chlorophyll (Sentinel-3A OLCI) as GeoJSON grid cells over Massachusetts Bay; SST compared with NDBC 44013. |
| `scripts/commit_data.sh` | git commit | Used by the workflows: commits `data/` and `docs/` only when they changed. |

Workflows (`.github/workflows/`, cron in UTC): `ocean-rivers.yml` (:07/:37),
`ocean-tides.yml` (:12/:42), `ocean-buoys.yml` (hourly :30),
`ocean-cso.yml` (hourly :47), `ocean-normals.yml` (daily 06:23), `ocean-satellite.yml` (14:23 and 22:23), `ocean-discovery.yml` (Mondays 09:17), and `ocean-deploy.yml`, which publishes
only `ocean-map/` to GitHub Pages and is called by each fetch workflow after a
data commit.

Every script also updates `data/status.json`: one entry per source with its
state (`ok`, `partial`, `error`), the error text if any, and `last_changed_at`.
Files are rewritten only when their data changed (`fetched_at`-style keys are
ignored in that comparison), so unchanged data produces no commit.

Pure parsing/classification lives in `scripts/normals.mjs`; test it with
`node --test scripts/normals.test.mjs`. The tests use fixtures, not recordings of the live API.

## Run locally

```bash
cd ocean-map
node scripts/discover_usgs.mjs
node scripts/fetch_rivers.mjs
node scripts/fetch_tides.mjs
node scripts/fetch_buoys.mjs
```

`USGS_API_KEY` is optional. When set, it is sent as the `X-Api-Key` header and
raises the USGS hourly rate limit. It is never written to a file or a URL.

## Data rules

- Every record carries `source`, `source_url`, `observed_at`, `fetched_at`,
  `value` and `unit`.
- No verdicts: the page never labels water safe or unsafe.
- Anything that failed verification is listed in `docs/DATA_GAPS.md` and
  `data/gaps.json`, not silently replaced.
