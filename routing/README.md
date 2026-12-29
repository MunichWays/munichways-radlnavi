# RadlNavi Backend

## Routing- und Ansageanalyse

Die [Analyse zu großen Kreuzungen](../docs/large-junction-analysis/README.md)
vergleicht Flächen und gerichtete Ein-/Ausgänge anhand von sechs gesicherten
Münchner Routen. Sie schlägt eine zentrale Kreuzungszuordnung im Backend und
eine kleine Erweiterung der App-Ansagen vor; noch keine Verhaltensänderung.

Die [Analyse zur OSRM-Standardbasis](../docs/osrm-standard-guidance-plan.md)
dokumentiert konkrete Münchner Problemstellen und die Zuständigkeiten von
Routing und App. Für die [Bergmannstraße/Landsberger Straße](../docs/bergmann-landsberger-guidance-analysis-2026-10-13.md)
setzt `bike.lua` die OSRM-Zusammenfassungsgrenze für kurze Manöver auf 0 m;
`direct.lua` übernimmt sie. So bleibt das Linksabbiegen 15,3 m nach dem
Rechtsabbiegen als eigener Step erhalten. Der Routing-Graph muss dafür neu
mit `osrm-extract`, `osrm-partition` und `osrm-customize` gebaut werden.

This is the routing backend for [radlnavi.de](https://www.radlnavi.de).

## Cycleway surface and smoothness

Both Standard and Direct prefer `cycleway:surface` over `surface` and
`cycleway:smoothness` over `smoothness`. Each attribute falls back independently
to its general tag only when the cycleway-specific tag is absent. The existing
surface speed limits and smoothness factors apply to the resolved values;
Direct also uses the resolved surface for its route-selection cost.

Standard and Direct also resolve `cycleway:left/right/both:surface` and
`:smoothness` independently for each direction. `cycleway:surface:left/right/both`
and the corresponding smoothness order are supported as compatibility aliases;
the canonical side-first key wins on a conflict. Side attributes override `both`,
then the unsided cycling attribute, then the general road attribute. Empty values
fall through; unrecognized nonempty values retain precedence and receive no
table-based adjustment.

Side selection follows OSM way order, driving side, road oneway and explicit
cycleway oneway tags. A one-sided two-way cycleway can supply both directions.
Explicit `no`/`separate` sides do not supply attributes to the carriageway.
Attributes never grant access. Pushing uses the general way attributes.
`surface:left/right` without the cycleway prefix is not interpreted as travel
direction: it can describe physical halves of a shared path. Width can be
resolved for inspection but has no effect on access, speeds or selection costs.

The backend uses the same contract for the existing surface distribution and
keeps return journeys separate when their surfaces differ (`segments-v3`).
See the [Munich analysis and measured acceptance results](../docs/issue-22-analysis/README.md).

Profile changes require rebuilding both OSRM datasets, starting with
`osrm-extract`; restarting the servers with old datasets is insufficient.

The synthetic regression suite checks precedence, independent fallbacks,
travel times, selection weights and route choices in both directions. After
building and starting both test profiles (ports 18081 and 18082), run:

```shell
python routing/tests/test_cycleway_tags.py
```

Shared Lua/Python resolver cases run with
`python routing/tests/test_cycling_attributes.py` (`lupa==2.6`) and the backend
unit suite. Build both profiles with
`--build-arg FIXTURE=tests/fixtures/cycling-attributes.osm`, start them on
18089/18090, then run `python routing/tests/test_sided_cycleway_tags.py`.
This checks directional speeds, weights, route choice, width neutrality,
oneway protection and the original Gerner Straße. Regenerate that fixture with
`python routing/tests/build_cycling_fixture.py` after changing shared cases.

It also checks the original Ludwigsbrücke and Golo-Mann-Weg OSM geometries;
see [fixture provenance](tests/fixtures/README.md#cycleway-attribute-examples).

## Cycling rating (Universalformel, #57)

`cycling_rating.lua` rates one way as -2/-1/1/2 (black, red, yellow, green) or
no colour. It uses `class:bicycle` when present, otherwise the MunichWays
Universalformel. Version 4 starts from a base value per way type and moves it
by steps on the scale black, red, yellow, green (there is no 0):

| Base value | Colour |
|---|---|
| path without motor traffic (cycleway, path, track; footway with bicycle permission) | green |
| sidepath beside a main road (trunk..tertiary) | red |
| sidepath beside a minor street (residential, unclassified, road) | yellow |
| crossing (`footway`/`cycleway`/`path=crossing`); of a main road | yellow; red |
| minor street; closed to motor vehicles | yellow; green |
| main road with own cycling space (lane, track); without, or advisory lane | red; black |

| Step | Steps |
|---|---|
| surface quality from the first mapped of: | |
| – `smoothness` excellent (cycle paths only) / good / intermediate / bad / very_bad or worse | +1 / 0 / -1 / -2 / -3 |
| – `tracktype` grade1 / grade2 / grade3, grade4 / grade5 | 0 / -1 / -2 / -3 |
| – `surface` cobblestone or unpaved / other | -1 / 0 |
| – none of them on a `highway=track` | -1 |
| width of a one-direction cycling space (`cycleway:width`, else `width`) < 1.0 m / ≥ 2.2 m | -1 / +1 |
| width with `oneway=no`, or of a whole path shared with pedestrians ≤ 2.2 m / ≥ 4.0 m | -1 / +1 |
| tram rails on the carriageway | -1 |
| minor street with `maxspeed` ≥ 50 on a bus route | -1 |

Version 4 (29.12.2026) rates crossings yellow, red where the crossing way
shares a node with a main road (flag `X` of the tile build); crossings take
only the surface steps. Version 3 (06.12.2026) adds `tracktype` as OSM defines it, so a track is
green, yellow, red, red, black for grade1 to grade5 and yellow without any
surface information; a wrongly mapped grade is fixed in OSM, not in the rule.
A sidepath is never black: MunichWays rates 1 % of them black, and 1.0–1.5 m
is the usual sidepath width in Munich, already part of the base value. The
reason of each result lists the base value and every step. The module only
reads tags, so the routing profile, a later tile build and the Python tests run
the same code; what only the surroundings show (sidepath, tram rails, bus
route) comes from the caller as options. Cases:
`tests/cycling-rating-cases.json`, run with
`python routing/tests/test_cycling_rating.py` (`lupa==2.6`).

**Comparison report.** `rating_report.py` rates an area twice, from
`class:bicycle` and by formula only, and writes a km confusion matrix,
agreement per rule branch and per rule step, the largest mismatches and three
GeoJSON files for QGIS/uMap, without null values: `compare-abweichung`
(colours differ), `compare-gleich` (same colour) and `compare-ohne-vergleich`
(`class:bicycle` missing or formula without colour), all in
`.local/rating-report/`. `class:bicycle` -3 and 3 stay out of the comparison.
The default area is the city of Munich, where `class:bicycle` is nearly
complete. `--v20` adds the Ist-Situation of the MunichWays V20 file
(`IST_RadlVorrangNetz_MunichWays_V20.geojson`) by OSM id:

```shell
pip install lupa==2.6 osmium==3.7.0
python routing/rating_report.py oberbayern-latest.osm.pbf --v20 v20.geojson
python routing/rating_report.py map.osm.pbf --bbox 11.5,48.1,11.6,48.2
```

The report finds the context geometrically, because tags rarely say so in
Bavaria. A path is a sidepath when a trunk..tertiary road runs parallel within
20 m over at least 60 % of its length, or else a minor street open to motor
vehicles within 15 m (`--distance`, `--minor-distance`, `--angle`, `--share`).
A carriageway has tram rails when a `railway=tram` line runs within 4 m of its
centre line over at least half its length (`--tram-distance`, `--tram-share`).
Bus routes are the members of `route=bus`/`trolleybus` relations.

**Map layer (prototype).** `--tiles` writes only `cycling-rating.geojsonl`, one
line per coloured way, as input for tippecanoe: `rating` (-2, -1, 1, 2),
`source` (`munichways` where `class:bicycle` is set, else `formel`) and the OSM
way id as feature id (`--no-ids` leaves it out). Next to it, it writes
`cycling-rating-ways.sqlite`, rating and source per way id, which the API uses
for the comfort index of a route (#321). A main road carriageway beside
a detected sidepath (within 20 m over at least half its length) stays without
colour, as do carriageways tagged with a separate sidepath; the sidepath carries
the rating. From zoom 13 the tiles hold every way. Zoomed out, only long
stretches stay, so the map draws fast: ways of one colour are joined where
exactly two of them end at a node, and a stretch needs, for zoom 10/11/12,

| Colour | Zoom 10 | Zoom 11 | Zoom 12 |
|---|---|---|---|
| green | 3 km | 1 km | 200 m |
| yellow | 5 km | 2 km | 400 m |
| red | 8 km | 3 km | 800 m |
| black | 10 km | 4 km | 1 km |

(`STRETCH_ZOOMS`): black goes first, then red, yellow, green. A map style can
hide more (the app's Radkarte hides red and yellow when zoomed out, #315).

```shell
python routing/rating_report.py map.osm.pbf --bbox all --tiles --out tiles
tippecanoe -o cycling-rating.pmtiles -l cycling_rating -Z10 -z14 \
  --maximum-tile-bytes=1048576 --drop-densest-as-needed tiles/cycling-rating.geojsonl
```

With the 1 MB tile limit no way is dropped at zoom 10 (Oberbayern: 66 MB,
largest tile 768 KB; the default 500 KB limit drops up to half of the ways in
Munich at zoom 10 and 11).

**Test profiles.** The build argument `RADLNAVI_CLASS_BICYCLE` selects the
rating source of the routing weight. Production leaves it empty:

| Value | Weight factor |
|---|---|
| empty or `use` | `class:bicycle` as before (-3 → 0 … 3 → 1.2), untagged 0.55 |
| `ignore` | 0.55 for every way: routing without any rating |
| `formula` | Universalformel instead of `class:bicycle`: -2 → 0.25, -1 → 0.45, 1 → 0.8, 2 → 1, no colour 0.55 |

With `formula` the build first runs `rating_report.py --context-only` on the
map and passes sidepaths, tram rails and bus routes per way id as
`cycling_context.lua`, which takes about 3 minutes and 1.2 GB of memory for
Oberbayern. Any other value stops the build. The build target `formel-test`
(see the [build targets](../README.md#map-geo-database-and-routing-builds-55))
deploys such a comparison with its own routing, API and frontend; a single
routing build takes `_CLASS_BICYCLE=formula` (or `ignore`) together with its
own `_ROUTING_SERVICE`. The setting affects Standard, Direct and
Discovery alike, because Direct and Discovery build on `bike.lua`, but only the Standard
pipeline passes it today.

## Seasonal bicycle access

Node tags apply only within the element's `start_date`/`end_date` lifetime
(full `YYYY-MM-DD` dates, inclusive). Expired event entrances, such as the
former Wiesn entrance OW 1 on Straße 5 (node 2467612892), therefore no longer
block cycling through their old `bicycle=no` tag. Future event nodes are also
inactive until `start_date`. The elements can remain in OSM and have their
dates advanced for the next event. Missing, partial or invalid dates do not
disable a node; reversed date ranges retain the existing node behavior.
This is evaluated at graph extraction time and requires rebuilding the routing
datasets after a boundary or tag change. Standard, Direct and Discovery share
this node handling.

The bicycle profile observes recurring seasonal prohibitions such as
`bicycle:conditional=no @ (Jul 01 - Oct 22)`. This example applies to the
Theresienwiese, which is closed to bicycle traffic in connection with the
Oktoberfest. The condition is evaluated when `osrm-extract` builds the static
routing graph. After a seasonal boundary the weekly RadlNavi build refreshes
the evaluated restriction in Standard, the monthly build in Direct and
Discovery.

Only `no @ (Mon DD - Mon DD)` month/day ranges are currently supported.
Unsupported conditions (for example weekdays, times, explicit years, or
weather) are ignored rather than risking an incorrect road closure.

For reproducible imports, set `RADLNAVI_ROUTING_DATE=YYYY-MM-DD` during
`osrm-extract`. If it is not set, the current date is used.

Run the focused unit tests from this directory with
`lua test_conditional_access.lua`.

The synthetic profile regressions exercise surface speeds, avoided ways, and
barrier handling on a small deterministic OSM fixture:

```shell
docker build -t radlnavi-routing-profile-tests \
  -f routing/tests/Dockerfile routing
docker build --build-arg ROUTING_PROFILE=direct \
  -t radlnavi-routing-direct-profile-tests \
  -f routing/tests/Dockerfile routing
docker run --rm -d -p 18081:8080 \
  --name radlnavi-profile-tests radlnavi-routing-profile-tests
docker run --rm -d -p 18082:8080 \
  --name radlnavi-direct-profile-tests radlnavi-routing-direct-profile-tests
python routing/tests/test_profile_regressions.py
python routing/tests/test_direct_profile.py
python routing/tests/test_cycleway_tags.py
python routing/tests/test_guidance_classes.py
docker stop radlnavi-profile-tests radlnavi-direct-profile-tests
```

## OSRM version and migration smoke test

The routing image uses the official
`ghcr.io/project-osrm/osrm-backend:v26.6.5-debian` image for both data
preprocessing and the routing server. Keeping both stages on the same pinned
version is required because OSRM datasets are version-specific.

Before building the full Oberbayern dataset, the complete MLD pipeline can be
checked quickly with the small Monaco extract:

```shell
docker build \
  --build-arg REGION=europe/monaco \
  --build-arg RADLNAVI_ROUTING_DATE=2026-08-24 \
  -t radlnavi-routing:osrm-26.6.5-smoke \
  -f routing/Dockerfile routing

docker run --rm -p 18080:8080 radlnavi-routing:osrm-26.6.5-smoke
```

The running server can then be checked with a route request such as:

```text
http://localhost:18080/route/v1/bike/7.42056,43.73114;7.42620,43.73840?overview=false&steps=true
```

## Munich route regressions

The data-driven regression suite records stable street corridors and broadly
tolerated distances for sensitive Munich routes. Run it against a locally
started full Oberbayern routing image with:

```shell
python routing/tests/test_route_regressions.py --endpoint http://localhost:8080
```

It can also be run against the current production baseline:

```shell
python routing/tests/test_route_regressions.py \
  --endpoint https://api.radlnavi.munichways.de
```

Distance tolerances deliberately allow ordinary OSM data changes. A changed
street sequence or a substantial detour fails and must be reviewed before an
OSRM migration is deployed.
