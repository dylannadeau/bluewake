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

Every script also updates `data/status.json`: one entry per source with its
state (`ok`, `partial`, `error`), the error text if any, and `last_changed_at`.
Files are rewritten only when their data changed (`fetched_at`-style keys are
ignored in that comparison), so unchanged data produces no commit.

## Run locally

```bash
cd ocean-map
node scripts/discover_usgs.mjs
node scripts/fetch_rivers.mjs
```

`USGS_API_KEY` is optional. When set, it is sent as the `X-Api-Key` header and
raises the USGS hourly rate limit. It is never written to a file or a URL.

## Data rules

- Every record carries `source`, `source_url`, `observed_at`, `fetched_at`,
  `value` and `unit`.
- No verdicts: the page never labels water safe or unsafe.
- Anything that failed verification is listed in `docs/DATA_GAPS.md` and
  `data/gaps.json`, not silently replaced.
