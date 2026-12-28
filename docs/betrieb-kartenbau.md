# Betrieb: Builds, Kartenregionen und Deployment

(Moved from the main README; English as before.)

## Local build versions

Frontend, backend, and routing are built and deployed independently. The
frontend displays all three build versions and the OSRM version. To label local
Docker images with the currently checked-out Git commit in PowerShell, run:

```powershell
$env:VERSION = git rev-parse --short HEAD
docker compose build frontend backend routing
docker compose up -d --no-build --force-recreate frontend backend routing
```

The backend also exposes the same information as JSON at
`http://localhost:8000/version`. Without the `VERSION` environment variable,
local images are identified as `local`.

## Map, geo database and routing builds (#55)

Each map region (`oberbayern`, `bayern`; Geofabrik paths in
[ops/map_region.sh](../ops/map_region.sh)) has its own images:

| Image | Built by | Content |
|---|---|---|
| `map-<region>` | [cloudbuild-map.yaml](../cloudbuild-map.yaml) | the Geofabrik extract (`/data/map.osm.pbf`), downloaded once |
| `geo-base-<region>` | [cloudbuild-geo.yaml](../cloudbuild-geo.yaml) | Python environment + backend `geo.db`, from `map-<region>` |
| `routing[-bayern]` | [routing/cloudbuild.yaml](../routing/cloudbuild.yaml) | Standard graph, from `map-<region>` |
| `direct-routing[-bayern]`, `discovery-routing[-bayern]` | [cloudbuild-direct.yaml](../cloudbuild-direct.yaml), [cloudbuild-discovery.yaml](../cloudbuild-discovery.yaml) | graphs from the PBF of the *deployed* Standard graph |
| `api[-bayern]` | [cloudbuild-api.yaml](../cloudbuild-api.yaml) | app code on top of `geo-base-<region>` |

The rating map (#57, [cloudbuild-tiles.yaml](../cloudbuild-tiles.yaml)) is no
image: built from `map-<region>`, it goes as `cycling-rating.pmtiles` and
`cycling-rating.json` (rules version, OSM timestamp, km per colour) plus
`cycling-rating-ways.sqlite` (rating per way id for the comfort index, #321) to the
public bucket `gs://munichways-radlnavi-prod-tiles`, test targets as
`cycling-rating-<suffix>.*`. The frontend reads it from
`https://storage.googleapis.com/munichways-radlnavi-prod-tiles/cycling-rating.pmtiles`
(`REACT_APP_CYCLING_RATING_URL`); the bucket is set up once with
[ops/setup_tiles_bucket.sh](../ops/setup_tiles_bucket.sh). Bayern: e2-highcpu-8,
about 35 minutes.

A backend release builds on `geo-base-<region>:latest`: no download, no
database rebuild, and the base layers are reused byte for byte, so only the
app layers are uploaded. Without a `geo-base` image the release builds the
base itself. Changed Python dependencies (`poetry.lock`, `poetry.toml`,
`pyproject.toml`) are detected by checksum and installed on top of the base.
`/opt/app/geo/geo-source.txt` in the API image records region, map snapshot
and build of the database.

[ops/map_build.sh](../ops/map_build.sh) runs the builds for one target in order
(map → (rating map → geo) ‖ Standard → API → Direct ‖ Discovery). There are three targets,
set up in [ops/build_target.sh](../ops/build_target.sh):

- `produktion`: the production services `munichways-radlnavi-*`. Their map
  region is the single line in [ops/production-region](../ops/production-region)
  (`oberbayern` or `bayern`).
- `bayern-test`: the test services `munichways-radlnavi-bayern-*`, always
  Bayern. Manual only: they were deleted on 2026-12-04 after production
  moved to Bayern; a manual run creates them again.
- `formel-test` (#57): the comparison services `munichways-radlnavi-formel-*`,
  Oberbayern, with Standard routing weighted by the Universalformel instead of
  `class:bicycle` (see [routing/README.md](../routing/README.md#cycling-rating-universalformel-57)).
  Manual only: *Karten- und Routing-Build* with target `formel-test`, profile
  `standard`, without new map and geo database (routing and API), then
  *Deploy frontend* with target `formel-test`. Delete the services and their
  images after the comparison.

Sizes, timeouts and build machines follow the map region, so production on
Bayern gets the Bayern test settings (see below). The workflow
*Karten- und Routing-Build* (`weekly-routing-build.yaml`) calls it:

- **weekly** (Sunday): production map, geo database, Standard routing and
  rating map.
  The production API is not deployed; the next backend release picks up the
  new geo database.
- **monthly** (1st): production Direct and Discovery (if enabled).
- **manual**: switches for target (`produktion`/`bayern-test`/`beide`),
  profiles (`standard`/`direkt`/`entdecken`/`alle`/`keine`), *Karte neu laden*
  *geo.db neu bauen* and *Bewertungskarte* (rating map, default off).

The backend and frontend deploys build production with its map region as
well; the frontend deploy can also build the Bayern test frontend. The
manual backend deploy has the option *Karte neu laden* (`refresh_geo`): new
map and geo database of the production region before the release (Oberbayern
+ ~35 min, Bayern + ~75 min).

Switching production to all of Bayern (and back the same way):

1. Set `ops/production-region` to `bayern`, commit and push on the branch.
2. *Deploy backend* from the branch (without *Karte neu laden*: it uses
   `geo-base-bayern:latest` from the Bayern test builds). The production API
   then runs with the Bayern geo database, 2 GiB, `gen2` and the Bayern
   timeouts.
3. *Karten- und Routing-Build* from the branch: target `produktion`, profile
   `alle`, without new map and geo database (~45 min). Standard, Direct and
   Discovery routing then run the Bayern graph with `OSRM_MMAP=1`, 2 CPU.
4. *Deploy frontend* from the branch, target `produktion`: Bayern overlay and
   map bounds.
5. Test live, then merge to main. Until the merge the weekly build (main)
   would rebuild Oberbayern.

Between steps 2 and 3 the API knows Bayern while routing still has
Oberbayern: routes outside Oberbayern fail for those minutes. A previous
state comes back in seconds by sending the Cloud Run traffic to the previous
revisions.

Bayern test setup:

- The Bayern routing builds run on `e2-highcpu-32` in the Cloud Build region
  `global`: that machine type is blocked by quota in the European regions for
  this project. Images and services stay in `europe-west3`.
- Bayern routing maps its graph instead of loading it (`OSRM_MMAP=1`,
  `_OSRM_MMAP`; Oberbayern still loads): ready in ~1 s instead of ~40 s,
  ~1.2 GiB used, so 2 GiB / 2 CPU. The first route after a start reads its
  part of the graph (measured 5–15 s), later cold routes 1–3 s, warm routes
  as before. The Bayern APIs still wait up to 90 s for routing
  (`ROUTING_TIMEOUT_SECONDS`, default 30; Cloud Run 150 s, default 60).
- `GET /warmup?variant=…` (202, at most one warm-up per minute and instance)
  sends short routes to the routing service; the frontend calls it when the
  page opens, and an API start does the same. Routing is then warm while start
  and destination are entered. The mapped graph is read per area, so on Bayern
  (geo.db region `europe/germany/bayern`) Munich comes first and Nürnberg,
  Augsburg, Regensburg and Würzburg follow, two at a time; Oberbayern warms
  Munich only. `WARMUP_COORDINATES` (routes separated by `|`) overrides this.
  The answer comes after the warm-up, because Cloud Run throttles the CPU once
  a request is answered; callers do not wait for it.
- The walking access at the route ends (geo.db) has a budget of
  `ENDPOINT_BUDGET_SECONDS` (default 2 s): after it the plain bicycle route is
  answered. The Bayern geo.db is 11.4 GB and read lazily from the image, so the
  first route in a new area could otherwise wait several seconds (~20 s on a
  fresh instance). A background thread with its own connection then reads that
  area completely, so the next route there is complete and fast; the warm-up
  also reads the shared index pages. Cloud Run throttles the CPU between
  requests, so this mostly progresses during later requests: the Bayern APIs
  run on `gen2` (`_API_EXECUTION_ENV`), where a new area is complete after
  about 3–4 routes; on `gen1` it never caught up.
- The geo.db also holds `access_ways`: every highway with its nodes (id,
  coordinates, tags of tagged nodes), the rows of one area next to each other
  (Z-order), with its own R-tree `access_way_index`. The walking access reads
  only this small part of the file instead of index, ways and nodes spread over
  11 GB. Without the table (older geo.db) it reads the old tables as before;
  `access_way_bounds` stays for older code. The route analysis (rating colours,
  comfort, surface) still reads `ways`, `nodes` and `node_to_ways`.
- The test frontend `munichways-radlnavi-bayern-frontend` is built by
  *Deploy frontend* with region `bayern`: Bayern overlay and region mask,
  backend = the Bayern test API. The V20 street details stay Oberbayern-only.
- Address search (start, destination, stops) prefers the visible map area,
  widened to at least ~20 km; before the map is shown it prefers Munich
  (Bayern build: all of Bayern). Start and destination only offer places
  within the map bounds.
- Measured (issue #55): complete Bayern build ~1 h 40 min with a new map,
  42 min without a new geo database; routing uses ~4.8 of 8 GiB; warm routes
  0.7–2 s.

Cloud Build needs `DOCKER_BUILDKIT=1`; the legacy builder would also build the
unused download stages. Local `docker compose build` keeps downloading the
extract itself; `--build-arg GEO_REGION=europe/monaco` (backend) or
`REGION=europe/monaco` (routing) gives tiny data for quick packaging tests.

## Release

Releases run as GitHub Actions workflows, not by hand in the Cloud Console:

- `manual-frontend-deploy.yaml` (*Deploy frontend*, also checks Monday and Tuesday for a new V20 snapshot)
- `manual-backend-deploy.yaml` (*Deploy backend*, option *Karte neu laden*)
- `weekly-routing-build.yaml` (*Karten- und Routing-Build*, weekly and monthly)
- `manual-discovery-deploy.yaml` (Discovery routing)

Module versions: see [RELEASES.md](../RELEASES.md).
