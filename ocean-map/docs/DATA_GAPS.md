# Data gaps

What failed verification, and why.

<!-- BEGIN discover_usgs (generated) -->
## USGS river gauges (discover_usgs.mjs)

_Checked: 2026-11-30T23:13:49Z_

Rule: a site is kept when it is a stream or estuary site in the Mystic, Charles,
Neponset or Weymouth/Weir watersheds and at least one discharge (00060), gage
height (00065) or water temperature (00010) series has an observation in the last
48 hours (USGS `latest-continuous`). Live sites: 38. Dropped: 42.

### Seed candidates

| Site | Name | Result | Live series or reason |
|---|---|---|---|
| USGS-01104500 | Charles at Waltham | live | 00060, 00065 |
| USGS-01102500 | Aberjona at Winchester | live | 00060, 00065 |
| USGS-01105556 | Neponset at Hyde Park | dropped | no continuous discharge, gage height or water temperature series found |
| USGS-01105000 | Neponset at Norwood | live | 00060, 00065 |
| USGS-011055566 | Neponset at Milton Village | live | 00060, 00065 |
| USGS-01105554 | Neponset near Canton | live | 00060, 00065 |

### Dropped: in the target watersheds (7)

| Site | Name | Last observation | Reason dropped |
|---|---|---|---|
| USGS-01104433 | HOBBS BROOK, UNNAMED TRIBUTARY 1, NEAR WESTON, MA | 2007-10-17 | no live USGS series found (no observation in the last 48 hours) |
| USGS-01104440 | HOBBS BROOK AT KENDAL GREEN, MA | 1998-10-01 | no live USGS series found (no observation in the last 48 hours) |
| USGS-01104615 | CHARLES RIVER ABOVE WATERTOWN DAM AT WATERTOWN, MA | 2000-10-01 | no live USGS series found (no observation in the last 48 hours) |
| USGS-01104850 | MINE BROOK AT WALPOLE, MA | 2009-03-03 | no live USGS series found (no observation in the last 48 hours) |
| USGS-011055525 | PONKAPOAG BRK UPSTREAM RT 138,NR CANTON, MA | 2026-11-12 | no live USGS series found (no observation in the last 48 hours) |
| USGS-01105556 (seed) | NEPONSET RIVER AT HYDE PARK, MA | 1988-06-28 (field measurement (00060)) | no continuous discharge, gage height or water temperature series found |
| USGS-01105587 | MILL RIVER NEAR RANDOLPH ST, SOUTH WEYMOUTH MA | 2019-02-04 | no live USGS series found (no observation in the last 48 hours) |

### Dropped: outside the target watersheds (27)

| Site | Name | Last observation | Reason dropped |
|---|---|---|---|
| USGS-01096835 | ASSABET RIVER AT PORT STREET AT HUDSON, MA | 2009-10-01 | outside the target watersheds (HUC 010700050202) |
| USGS-01096840 | ASSABET RIVER 200 FT BELOW RT 85 AT HUDSON, MA | 2009-10-01 | outside the target watersheds (HUC 010700050202) |
| USGS-01096870 | ASSABET RIVER AT COX ST NEAR HUDSON, MA | 2019-04-29 | outside the target watersheds (HUC 010700050202) |
| USGS-01096885 | ASSABET RIVER AT SUDBURY RD NEAR STOW, MA | 2009-10-01 | outside the target watersheds (HUC 010700050202) |
| USGS-01097000 | ASSABET RIVER AT MAYNARD, MA | 2026-11-30 | outside the target watersheds (HUC 010700050204) |
| USGS-01097021 | ASSABET RIVER, US MAYNARD WASTEWATER TREATMENT PLT | 2019-02-08 | outside the target watersheds (HUC 010700050204) |
| USGS-01097300 | NASHOBA BROOK NEAR ACTON, MA | 2026-11-30 | outside the target watersheds (HUC 010700050203) |
| USGS-01097380 | NASHOBA BROOK, COMMONWEALTH AVE AT W. CONCORD, MA | 2009-10-01 | outside the target watersheds (HUC 010700050203) |
| USGS-01097480 | SUDBURY RIVER AT ASHLAND, MA | 2026-11-30 | outside the target watersheds (HUC 010700050101) |
| USGS-01098500 | COCHITUATE BK BL LAKE COCHITUATE AT FRAMINGHAM, MA | 2026-11-30 | outside the target watersheds (HUC 010700050103) |
| USGS-01098530 | SUDBURY RIVER AT SAXONVILLE, MA | 2026-11-30 | outside the target watersheds (HUC 010700050103) |
| USGS-01100568 | SHAWSHEEN RIVER AT HANSCOM FIELD NEAR BEDFORD, MA | 2025-02-03 | outside the target watersheds (HUC 010700061301) |
| USGS-01100571 | SHAWSHEEN RIVER AT GREAT RD AT BEDFORD, MA | 2024-10-11 | outside the target watersheds (HUC 010700061301) |
| USGS-0110057120 | ELM BROOK AT ROUTE 2A NEAR LINCOLN, MA | 2024-10-11 | outside the target watersheds (HUC 010700061301) |
| USGS-0110057380 | HARTWELL BROOK AT BEDFORD, MA | 2024-10-08 | outside the target watersheds (HUC 010700061301) |
| USGS-01100574 | ELM BROOK AT BEDFORD, MA | 2024-10-11 | outside the target watersheds (HUC 010700061301) |
| USGS-01100580 | SPRING BROOK NEAR BEDFORD, MA | 2024-10-07 | outside the target watersheds (HUC 010700061301) |
| USGS-01100600 | SHAWSHEEN RIVER NEAR WILMINGTON, MA | 2026-11-30 | outside the target watersheds (HUC 01070002) |
| USGS-01101296 | SAWMILL BROOK AT CHESTNUT ST, WILMINGTON MA | 2019-02-07 | outside the target watersheds (HUC 010900010201) |
| USGS-01101344 | IPSWICH RIVER AT MILL STREET NR NORTH READING, MA | 2009-09-25 | outside the target watersheds (HUC 010900010201) |
| USGS-01101400 | MARTINS BROOK NEAR NORTH READING, MA | 2009-10-01 | outside the target watersheds (HUC 010900010201) |
| USGS-01101500 | IPSWICH RIVER AT SOUTH MIDDLETON, MA | 2026-11-30 | outside the target watersheds (HUC 010900010202) |
| USGS-011020635 | PROCTOR BROOK NR VETERANS MEM PARK, PEABODY, MA | 2026-11-30 | outside the target watersheds (HUC 010900011003) |
| USGS-01102345 | SAUGUS RIVER AT SAUGUS IRONWORKS AT SAUGUS, MA | 2026-11-30 | outside the target watersheds (HUC 010900010402) |
| USGS-01105730 | INDIAN HEAD RIVER AT HANOVER, MA | 2026-11-30 | outside the target watersheds (HUC 010900020102) |
| USGS-011058065 | THIRD HERRING BROOK POND ST NEAR HANOVER, MA | 2019-02-05 | outside the target watersheds (HUC 010900020102) |
| USGS-423223070531001 | DANVERS RIVER AT BEVERLY PIER AT BEVERLY MA | 2026-10-20 | outside the target watersheds (HUC 010900011003) |

### Dropped: not a river or estuary site (8)

| Site | Name | Last observation | Reason dropped |
|---|---|---|---|
| USGS-01104425 | HOBBS BRK AT TRAPELO RD AT LINCOLN, MA | 2026-11-30 | not a river or estuary site (site type LK: Lake, Reservoir, Impoundment) |
| USGS-421326070485802 | LILY POND DEEP HOLE (SHALLOW) | 2018-12-20 | not a river or estuary site (site type LK: Lake, Reservoir, Impoundment) |
| USGS-421650071120401 | MA-HWY-I95S-HMA-STATION 00567 NEEDHAM, MA | 2026-08-07 | not a river or estuary site (site type FA-STS: Storm sewer) |
| USGS-421652071120601 | MA-HWY-I95S-OGFC-STATION 00568 NEEDHAM, MA | 2026-08-07 | not a river or estuary site (site type FA-STS: Storm sewer) |
| USGS-422025071154501 | BRIDGE-I90W-WESTON, MA | 2016-09-22 | not a river or estuary site (site type FA-OF: Outfall) |
| USGS-422302071083801 | FRESH POND IN GATE HOUSE AT CAMBRIDGE, MA | 2026-11-30 | not a river or estuary site (site type LK: Lake, Reservoir, Impoundment) |
| USGS-422303071084301 | FRESH POND BUOY, NEAR INTAKE AT CAMBRIDGE, MA | 2026-10-20 | not a river or estuary site (site type LK: Lake, Reservoir, Impoundment) |
| USGS-424317071263001 | Upper Hobbs Brook Reservoir Buoy 1 | 2021-10-05 | not a river or estuary site (site type LK: Lake, Reservoir, Impoundment) |
<!-- END discover_usgs -->

<!-- BEGIN fetch_tides (generated) -->
## Tides (fetch_tides.mjs)

_Checked: 2026-12-01T02:48:26Z_

Station NOAA CO-OPS 8443970 (Boston). Products requested: water_level (MLLW),
predictions (MLLW), water_temperature.

- **Water temperature**: NOAA CO-OPS said: "No data was found. This product may not be offered at this station at the requested time.". Request: https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=water_temperature&application=boston-ocean-dashboard&station=8443970&units=metric&time_zone=gmt&format=json
<!-- END fetch_tides -->

<!-- BEGIN fetch_buoys (generated) -->
## Buoys (fetch_buoys.mjs)

_Checked: 2026-12-01T03:25:40Z_

NDBC 44013 from https://www.ndbc.noaa.gov/data/realtime2/44013.txt (fallback: NERACOOS ERDDAP NDBC_44013).
NERACOOS A01 at 10 m from ERDDAP A01_ocean_010m; plotted only when its newest
valid reading is under 48 hours old.

- **Mass Bay buoy A01 (NERACOOS), 10 m**: Water temperature and salinity at 10 m. no recent readings: newest valid value 2026-10-04; rows through 2026-12-01 are empty (NaN). Dataset metadata says buoy A0147 was recovered 2024-08-16, which conflicts with values after that date. Check: https://data.neracoos.org/erddap/tabledap/A01_ocean_010m.csv?time,temperature,salinity&temperature!=NaN&orderByMax("time")
- **EPA Charles River buoy (Museum of Science)**: Charles River water quality (temperature, dissolved oxygen, pH, conductance, turbidity, chlorophyll, phycocyanin). no recent readings in EPA's feed: newest 2026-10-19T16:15:00Z. The buoy is seasonal; EPA's live-data page reported "The Buoy is currently off-line for the season." when checked on 2026-12-01. Check: https://www.epa.gov/charlesriver/live-water-quality-data-lower-charles-river
<!-- END fetch_buoys -->

<!-- BEGIN fetch_cso (generated) -->
## Sewage overflow notices (fetch_cso.mjs)

_Checked: 2026-12-01T21:58:22Z_

MWRA (https://www.mwra.com/node/1127, map iframe https://www.mwra.com/harbor/html/cso_reporting.htm) and Cambridge (https://www.cambridgema.gov/departments/publicworks/combinedseweroverflowreporting) publish
CSO notices as HTML only; there is no machine-readable feed. The scraper keeps
the source text of every field and parses only unambiguous values. Cambridge's
older rows (2025 and earlier) put a second value in parentheses without saying
what it is; those values are kept as text and not parsed.

Outfalls without a published position: CAM401B, CAM005, CAM401A.

Last run problems: MWRA: MWRA page has no drupal-settings-json block (layout changed?)
<!-- END fetch_cso -->

<!-- BEGIN fetch_satellite (generated) -->
## Satellite (fetch_satellite.mjs), experimental

_Checked: 2026-12-01T12:34:33Z_

Searched https://coastwatch.noaa.gov/erddap/ for daily SST and chlorophyll over
Massachusetts Bay. Chosen: noaacwBLENDEDsstDNDaily (SST) and noaacwS3AOLCIchlaDaily
(chlorophyll). Not used: noaacwN21ACSPOSSTL3GCDaily (newest day 2026-01-12),
S-NPP VIIRS chlorophyll datasets (mission ended 2026-11-02), NOAA-20/21 NIR-SWIR
chlorophyll (750 m, newest day 2026-11-25 when checked). Both layers stay labelled
experimental until compared with in-water measurements.

- **Sea surface temperature (satellite, experimental)** (https://coastwatch.noaa.gov/erddap/info/noaacwBLENDEDsstDNDaily/index.html): days checked 2026-11-29 207/207, 2026-11-28 207/207, 2026-11-27 207/207, 2026-11-26 207/207, 2026-11-25 207/207, 2026-11-24 207/207, 2026-11-23 207/207, 2026-11-22 207/207.
- **Chlorophyll a (satellite, experimental)** (https://coastwatch.noaa.gov/erddap/info/noaacwS3AOLCIchlaDaily/index.html): days checked 2026-11-28 324/418, 2026-11-27 112/418, 2026-11-26 0/418, 2026-11-25 150/418, 2026-11-24 0/418, 2026-11-23 0/418, 2026-11-22 0/418, 2026-11-21 330/418.
<!-- END fetch_satellite -->
