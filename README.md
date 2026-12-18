# radlnavi.de

This project has the code basis for frontend and backend of radlnavi.de. A webpage for regional bike navigation in and around Munich. The routing algorithm takes into account the `class:bicycle` information given by OpenStreetMap and navigates preferably via good rated route segments.

Routing is done via the [backend service](./backend/), is based on the open source projekt OSRM (Open Source Routing Machine) and uses the rules and speeds given in the [bike.lua](./routing/bike.lua) file.

The [frontend service](./frontend/) interacts with the user and shows the cycling rating map (#57): `class:bicycle` where set, otherwise the MunichWays formula, from the weekly built `cycling-rating.pmtiles` in the tiles bucket. The frontend build also publishes `/region.json` (routing area from Geofabrik's outline, [make_region.mjs](./frontend/make_region.mjs)), which the MunichWays app reads.

# Development

The independent [local junction review tool](tools/junction-review/README.md)
imports existing review batches and provides an offline map, geometry editor,
versioned review decisions and a routing-neutral export. Start the K47–K50
workspace with `python tools/junction-review/run.py demo`, or the migrated full
Munich overview with `python tools/junction-review/run.py start`.

The [opt-in big-junction backend pilot](docs/big-junction-pilot-api.md)
adds optional guidance metadata only for the reviewed Arnulfstraße west to
Steubenplatz north left turn. Existing requests and OSRM steps stay unchanged.

The [V20 street details documentation (issue #35)](docs/issue-35-v20-details/implementation.md)
describes the context-menu action, data preparation, and local verification.

The API supports [endpoint pushing access](docs/endpoint-pushing-access.md)
without changing the bicycle profiles. This feature requires a newly built
backend database and frontend; rebuilding the routing service alone is insufficient.

There are two different ways to run RadlNavi locally. Choose the workflow based
on which services you changed.

## Test frontend changes only

Use this workflow when only files in `frontend/` have changed. It starts the
React development server locally and uses the currently deployed MunichWays
production backend for routing and route analysis. A local backend, routing
engine, and Docker are not required.

Prerequisites:

- Node.js and npm
- Internet access to the production backend

From the repository root, run:

```powershell
cd frontend
npm install --legacy-peer-deps
npm start
```

Open <http://localhost:3000> if the browser does not open automatically.

In development, API requests use relative URLs. The proxy in
`frontend/src/setupProxy.js` forwards `/route`, `/tag_distribution`, `/version`
and `/shared_routes` to the deployed MunichWays API, and `/street-details` to the
deployed frontend unless local V20 data exists. The rating map is read directly
from the public tiles bucket (or `REACT_APP_CYCLING_RATING_URL`). The development proxy is used only by
`npm start`; it does not affect production builds.

Run `npm install --legacy-peer-deps` only after the initial checkout or when the
dependencies have changed. The option is currently required because the
Leaflet fork used by the project does not satisfy `leaflet.vectorgrid`'s peer
dependency declaration. For subsequent starts, `npm start` is sufficient.

## Test frontend together with backend or routing changes

Use this workflow when `backend/` or `routing/` has changed, or when an
end-to-end test of all local services is required. Docker Compose builds and
starts the local frontend, backend, and OSRM routing service together.

Prerequisites:

- Docker with Docker Compose

From the repository root, run:

```powershell
docker compose up --build
```

Open <http://localhost>. The service connections in this setup are:

- Frontend: <http://localhost>
- Backend API: <http://localhost:8000>
- Routing service: <http://localhost:8080>

The Docker frontend is built with `BACKEND_URL=http://localhost:8000`, so it
uses the local backend rather than the production backend. The local backend in
turn connects to the routing container through the Docker network.

Stop all services with `Ctrl+C`. To remove the stopped containers afterwards,
run:

```powershell
docker compose down
```

## Other variants
```powershell
docker compose build backend routing
```

```powershell
docker compose -f compose.yaml -f compose.direct.yaml build direct-routing
docker compose -f compose.yaml -f compose.direct.yaml up --no-build
```
compose.yaml enthält die Standarddienste; compose.direct.yaml ergänzt Variante Direkt für test im frontend mit:
http://localhost/?variant=direct


## Radl-Komfort API

Clients can request the centrally calculated Radl-Komfort metadata together
with an OSRM-compatible route by adding `comfort=true`:

```text
GET /route/v1/bike/{coordinates}?comfort=true&annotations=false&...
```

The backend requests node and distance annotations internally and analyzes each
leg separately, including partially traversed boundary edges. Internally added
annotations are removed before returning the response, including after an
analysis error. Each entry in `routes` receives a `comfort` object:

```json
{
  "index": 78,
  "coverage": 82,
  "sufficientCoverage": true,
  "distribution": {
    "black": 2,
    "red": 7,
    "yellow": 18,
    "green": 68,
    "unrated": 5
  },
  "sources": {
    "osm": 20,
    "formula": 75,
    "none": 5
  }
}
```

`index` is a length-weighted value from 0 to 100. It is `null` when less than
70 percent of the analyzed route is rated. `coverage` and all values in
`distribution` are integer percentages; the distribution always sums to 100.
Unknown `class:bicycle` values are included in `unrated`.

Each way is rated as the rating map shows it (#321): `class:bicycle` where set,
otherwise the MunichWays formula. `sources` gives the share of the route per
source in percent (`osm`, `formula`, `none` = not rated). The API image carries
the ratings per way from the tiles build (`cycling-rating-ways.sqlite`, see
[backend/ratings](./backend/ratings/README.md)); without that file it rates
with `class:bicycle` only, as before.

The option is explicitly opt-in: requests without `comfort=true` remain an
unchanged OSRM proxy without comfort-analysis overhead. If optional comfort
analysis fails, the valid routing response is still returned without the
`comfort` field.

The existing `POST /tag_distribution` response also contains the same
backend-calculated `comfort` object for the RadlNavi web frontend.

The original `{ "node_ids": [...] }` request remains supported. For exact
partial-edge lengths, clients can instead send `{ "legs": [...] }`. Each leg
contains OSRM's `annotation.nodes` as `nodes`, `annotation.distance` as
`distance`, and optional snapped `start`/`end` coordinates in longitude/latitude
order. Never flatten these arrays across intermediate stops. The `/route`
wrapper supplies this context as `route.analysis_legs`; the web client forwards
it to the existing analysis endpoint.

Analysis uses ordered edge occurrences and a per-request pair index. Loops and
return journeys retain every traversal. Only OSM ways with a `highway` tag and
without `area=yes` are candidates for route-edge matching. Pure area boundaries
(for example `landuse=residential`) cannot make a rated street ambiguous.
Competing highway ways remain unrated; missing nodes never create shortcut
edges. The candidate filter runs during analysis; existing `geo.db` files remain
compatible. Highlight geometries stay separate
for disconnected visits. Keys in `TagInfo.ways` identify occurrences: the first
visit uses the OSM way ID, further visits use `wayId:legIndex:segmentIndex`.
Consumers should iterate the values, as the web frontend already does.

Responses include `analysis` metadata (`comfortAnalysis` on enriched routes),
with version `segments-v2`, distance basis and unresolved-segment counts.
Node-only requests still use distances between bounding OSM nodes; they cannot
recover snapped endpoints or lost leg boundaries. See the
[implementation notes and benchmark](docs/routing-performance-segments.md)
for compatibility limits and deliberate corrections to previous results.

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
[ops/map_region.sh](./ops/map_region.sh)) has its own images:

| Image | Built by | Content |
|---|---|---|
| `map-<region>` | [cloudbuild-map.yaml](./cloudbuild-map.yaml) | the Geofabrik extract (`/data/map.osm.pbf`), downloaded once |
| `geo-base-<region>` | [cloudbuild-geo.yaml](./cloudbuild-geo.yaml) | Python environment + backend `geo.db`, from `map-<region>` |
| `routing[-bayern]` | [routing/cloudbuild.yaml](./routing/cloudbuild.yaml) | Standard graph, from `map-<region>` |
| `direct-routing[-bayern]`, `discovery-routing[-bayern]` | [cloudbuild-direct.yaml](./cloudbuild-direct.yaml), [cloudbuild-discovery.yaml](./cloudbuild-discovery.yaml) | graphs from the PBF of the *deployed* Standard graph |
| `api[-bayern]` | [cloudbuild-api.yaml](./cloudbuild-api.yaml) | app code on top of `geo-base-<region>` |

The rating map (#57, [cloudbuild-tiles.yaml](./cloudbuild-tiles.yaml)) is no
image: built from `map-<region>`, it goes as `cycling-rating.pmtiles` and
`cycling-rating.json` (rules version, OSM timestamp, km per colour) plus
`cycling-rating-ways.sqlite` (rating per way id for the comfort index, #321) to the
public bucket `gs://munichways-radlnavi-prod-tiles`, test targets as
`cycling-rating-<suffix>.*`. The frontend reads it from
`https://storage.googleapis.com/munichways-radlnavi-prod-tiles/cycling-rating.pmtiles`
(`REACT_APP_CYCLING_RATING_URL`); the bucket is set up once with
[ops/setup_tiles_bucket.sh](./ops/setup_tiles_bucket.sh). Bayern: e2-highcpu-8,
about 35 minutes.

A backend release builds on `geo-base-<region>:latest`: no download, no
database rebuild, and the base layers are reused byte for byte, so only the
app layers are uploaded. Without a `geo-base` image the release builds the
base itself. Changed Python dependencies (`poetry.lock`, `poetry.toml`,
`pyproject.toml`) are detected by checksum and installed on top of the base.
`/opt/app/geo/geo-source.txt` in the API image records region, map snapshot
and build of the database.

[ops/map_build.sh](./ops/map_build.sh) runs the builds for one target in order
(map → geo ‖ Standard ‖ rating map → API → Direct ‖ Discovery). There are three targets,
set up in [ops/build_target.sh](./ops/build_target.sh):

- `produktion`: the production services `munichways-radlnavi-*`. Their map
  region is the single line in [ops/production-region](./ops/production-region)
  (`oberbayern` or `bayern`).
- `bayern-test`: the test services `munichways-radlnavi-bayern-*`, always
  Bayern. Manual only: they were deleted on 2026-12-04 after production
  moved to Bayern; a manual run creates them again.
- `formel-test` (#57): the comparison services `munichways-radlnavi-formel-*`,
  Oberbayern, with Standard routing weighted by the Universalformel instead of
  `class:bicycle` (see [routing/README.md](./routing/README.md#cycling-rating-universalformel-57)).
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
- **manual**: switches for target (`produktion`/`bayern-test`/`beide`),
  profiles (`standard`/`direkt`/`entdecken`/`alle`/`keine`), *Karte neu laden*
  *geo.db neu bauen* and *Bewertungskarte* (rating map, default off).
  Production Direct and Discovery are built only manually (profile
  `direkt`, `entdecken` or `alle`).

The frontend deploy has no schedule: deploy it manually after a new V20
publication or junction release.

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

# Release

Each service (frontend and backend) have their own `build.sh` script that builds the respective docker container. The full system can be build via the [root build.sh](./build.sh) script. Since currently the webpage is hosted via Google's Cloud Run service, whenever new images are built, these need to be pushed to the Cloud Run registry and deployed via the Google Cloud Console.


## Discovery routing (2.4.0, MunichWays app #299)

`variant=discovery` uses a separate OSRM graph and API, with the same route,
navigation and comfort-analysis contract as Standard. The OSRM weight is
`relaxed_cycling`. Cycling access, one-way restrictions, physical speeds,
stair/pushing penalties and crossing guidance remain inherited from Standard.
Class:bicycle and quiet highway types receive stronger selection preferences;
compacted/fine_gravel is acceptable, rougher tracks still receive a penalty.
Highway types are only a proxy for quiet/green surroundings, not a safety promise.
V20 Geheimtipps add a bounded 20% preference to their mapped OSM way IDs. They
are preferences, never forced intermediate stops. Unmapped tips cannot affect
the OSRM graph. The V20 file is validated and hashed during the Discovery image
build; an empty/corrupt lookup fails that build rather than silently losing tips.
The cloud build supplies a fresh V20_SNAPSHOT build key on every rollout so
weekly refreshes cannot reuse a stale cached V20 download. Standard and Direct
do not download it or change their graph weights.

Deploy the 2.4.0 backend first, then Standard routing/Direct as usual. Run
`cloudbuild-discovery.yaml` (or manual-discovery-deploy workflow) to build from
Standard's deployed PBF, deploy the isolated services, verify the profile,
intermediate stops, guidance and comfort endpoint, then advertise Discovery.
It uses the same deployed backend image and geo database as Standard. Backend
updates synchronize enabled workers; weekly graph refresh also refreshes enabled
Discovery. The app falls back to BRouter trekking if Discovery is unavailable.
No services are deployed merely by changing source files.

For local use build the standard routing image first, then use
`docker compose -f compose.yaml -f compose.direct.yaml -f compose.discovery.yaml up --build`.
Discovery API uses port 8002. For a web test use `?variant=discovery`; the mobile
app offers Discovery tour (relaxed) as its second recommendation. Saved/shared
snapshots retain the variant. Validate phone routing, stops, shortest comparison,
network recovery and automatic rerouting before production release.

### Discovery profile finetuning (2.4.0)

Discovery reduces the previous residential selection rate by 10% and the
tertiary/tertiary_link rate by 20%. A footway bonus applies only when the shared
bicycle profile already permits cycling; pushing or prohibited directions
receive no bonus. This separates the legally rideable parallel shared path
from Schlosschmidstrasse in the frozen Munich regression. Physical speeds,
one-way/access rules and Standard/Direct remain unchanged. The routing version
is still 2.4.0. Activating the change requires rebuilding/deploying the Discovery
graph; an API/frontend-only rollout does not change graph weights.

### Discovery warm instances: disabled draft

Scheduled warm instances were evaluated but rejected because of their ongoing
cost. Production keeps minimum instances at zero. The Discovery build does not
call the draft warmup helper, create schedules or enable minimum instances.
The following files are retained only as a draft for a future explicit decision:

- `backend/configure_discovery_warmup.py`: four OAuth-authenticated Cloud Scheduler
  jobs for a minimum of one Discovery API/routing instance from 05:00 until 00:00
  Europe/Berlin, zero overnight. Includes DST and deploy-boundary reconciliation.
- `backend/setup_discovery_warmup.ps1`: one-time Scheduler/IAM prerequisites.
- `backend/tests/test_discovery_warmup.py`: time windows and failure/retry checks.

Do not run the setup script or helper with `--apply` without a new decision to
activate paid warm instances. A normal Discovery deployment leaves them disabled.
No warmup jobs or permissions were created during implementation.

Local checks: `python -m unittest discover -s backend/tests -p test_discovery_warmup.py`.
Windows Python needs `python -m pip install tzdata` for the IANA time zone data.
