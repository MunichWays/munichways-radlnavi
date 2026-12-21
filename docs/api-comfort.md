# Radl-Komfort API

(Moved from the main README.)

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
[backend/ratings](../backend/ratings/README.md)); without that file it rates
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
[implementation notes and benchmark](routing-performance-segments.md)
for compatibility limits and deliberate corrections to previous results.
