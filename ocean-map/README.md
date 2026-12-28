# Boston ocean and river conditions map

A static map of public water data around Boston. Scheduled GitHub Actions run
the scripts in `scripts/`, which fetch public data and commit small JSON/GeoJSON
snapshots to `data/`. The page (`index.html`) reads only those files and the
static ones in `assets/` and `fonts/`; it makes no request to any other host.

No framework, no build step, no dependencies: Node 20+ with built-in `fetch`.

## The page

One file, `index.html`: a full-width map with a 7-day card, then the course line
(All rivers, each river, Harbor & bay), four summary boxes, the gauges river by
river, and the sewage overflow notices.

- **Map**: inline SVG land with HTML buttons for markers. No map library, no
  tiles. Buttons, drag, pinch, Ctrl/Cmd + wheel, arrow keys and `+`/`-` move it.
- **Colour** shows the direction of change over 24 hours only.
- **Old readings**: a river reading more than 6 hours old, or a tide or buoy reading
  more than 3 hours old, gets a dashed marker and shows when it was last read. Old
  gauges are left out of the up/down counts.
- **Left off the page**: gauges with no 24-hour comparison, and the two gauges
  on the harbor side of the dams, which follow the tide (`TIDAL_GAUGES`).
- **Overflow notices**: if a source's state in `data/status.json` is not `ok`, or
  nothing has updated for a day, the page never says "none" for it.
- The page re-reads `data/` every 10 minutes while it is open.

| File | What it is |
|---|---|
| `assets/coastline.json` | Land rings, `[[[lon, lat], …], …]`, clipped to W -71.65, S 41.95, E -70.3, N 42.65. |
| `assets/rivers.json` | Centre lines of the Charles, Mystic, Neponset, Monatiquot and Weymouth Back rivers, simplified. |
| `assets/labels.json` | Plain-English gauge names by USGS site ID, each river's default gauge, outfall short names, town labels. A gauge not listed shows its USGS name. |
| `fonts/` | Instrument Serif and Instrument Sans, with their OFL licences. |

Coastline and rivers are © OpenStreetMap contributors (ODbL). The river lines came
from the Overture Maps 2026-12-16.0 release, which republishes OpenStreetMap's
waterways.

## Scripts

| Script | Writes | Notes |
|---|---|---|
| `scripts/discover_usgs.mjs` | `data/stations.json`, `docs/DATA_GAPS.md`, `data/gaps.json` | Run by hand and weekly. Finds live USGS river gauges. |
| `scripts/fetch_rivers.mjs` | `data/rivers.geojson` | Last 7 days of discharge, gage height and water temperature. |
| `scripts/fetch_tides.mjs` | `data/tides.json` | NOAA CO-OPS 8443970: water level and predictions (MLLW, m); 48 h per pull, merged up to 7 days. |
| `scripts/fetch_buoys.mjs` | `data/buoys.json` | NDBC 44013 (text file; NERACOOS ERDDAP fallback), NERACOOS A01 and the seasonal EPA Charles River buoy (EPA CSV feed), each plotted only when recent. |
| `scripts/fetch_cso.mjs` | `data/cso.json` | MWRA and Cambridge sewage overflow notices, scraped from HTML (no feed exists); source text kept beside every parsed field. |
| `scripts/fetch_satellite.mjs` | `data/sst.geojson`, `data/chlorophyll.geojson` | EXPERIMENTAL: CoastWatch ERDDAP daily SST (Geo-polar Blended) and chlorophyll (Sentinel-3A OLCI) as GeoJSON grid cells over Massachusetts Bay; SST compared with NDBC 44013. |
| `scripts/commit_data.sh` | git commit | Used by the workflows: commits `data/` and `docs/` only when they changed. |

Workflows (`.github/workflows/`, cron in UTC): `ocean-rivers.yml` (:07/:37),
`ocean-tides.yml` (:12/:42), `ocean-buoys.yml` (hourly :30),
`ocean-cso.yml` (hourly :47), `ocean-satellite.yml` (14:23 and 22:23), `ocean-discovery.yml` (Mondays 09:17), and `ocean-deploy.yml`, which publishes
only `ocean-map/` to GitHub Pages and is called by each fetch workflow after a
data commit.

Every script also updates `data/status.json`: one entry per source with its
state (`ok`, `partial`, `error`), the error text if any, and `last_changed_at`.
Files are rewritten only when their data changed (`fetched_at`-style keys are
ignored in that comparison), so unchanged data produces no commit.

## Run locally

Preview the page at http://localhost:8000:

```bash
cd ocean-map && python3 -m http.server 8000
```

Refresh the data:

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
