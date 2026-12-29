"""Compare the Universalformel (cycling_rating.lua) with class:bicycle (#57).

Rates every highway in an area twice with the production Lua module, once from
class:bicycle and once by formula only, and writes to --out

  report.md                       km confusion matrix, agreement per rule branch
                                  and per rule step, largest mismatches
  compare-abweichung.geojson      ways whose colours differ
  compare-gleich.geojson          ways with the same colour
  compare-ohne-vergleich.geojson  class:bicycle missing or formula without colour
                                  (GeoJSON for QGIS/uMap, no null values)
  cycling_context.lua             build context per way id for the formula
  cycling-rating.geojsonl         --tiles only: every coloured way for the map
                                  layer (tippecanoe input), see routing/README.md
  cycling-rating-ways.sqlite      --tiles only: rating and source per way id, for
                                  the comfort index of the API (#321)

The rule module sees one way at a time, so this script adds what only the
surroundings show, as flags for cycling_rating.context_options:

  M / m  sidepath: a cycleway/path/footway/track runs, over most of its length,
         parallel within a few metres of a main road (trunk..tertiary), or else
         of a minor street (residential, unclassified, road) open to motor
         vehicles; is_sidepath is rarely tagged in Bavaria
  T      tram rails: a railway=tram line runs along the carriageway's centre line
  B      bus route: a minor street is a member of a route=bus/trolleybus relation
  X      crossing of a main road: a crossing way (footway/cycleway/path=crossing)
         shares a node with a main road (trunk..tertiary)

The routing build uses cycling_context.lua for RADLNAVI_CLASS_BICYCLE=formula
(--context-only, see Dockerfile). --v20 adds the Ist-Situation of the
MunichWays V20 file (IST_RadlVorrangNetz_MunichWays_V20.geojson) by OSM id.

  python routing/rating_report.py oberbayern-latest.osm.pbf            # Stadt München
  python routing/rating_report.py map.osm.pbf --bbox 11.5,48.1,11.6,48.2 --v20 v20.geojson
  python routing/rating_report.py map.osm.pbf --bbox all --context-only --out /opt
  python routing/rating_report.py map.osm.pbf --bbox all --tiles --out /tiles

Needs osmium==3.7.0 and lupa==2.6, as the routing tests.
"""

import argparse
from bisect import bisect_left
from array import array
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import re
import sqlite3
import sys

import osmium
from lupa import LuaRuntime


ROUTING = Path(__file__).resolve().parent
MUNICH_BBOX = (11.360, 48.061, 11.723, 48.248)
RATINGS = (-2, -1, 1, 2, None)
COLOUR = {-2: "schwarz", -1: "rot", 1: "gelb", 2: "grün", None: "ohne"}
MAIN_ROADS = {"primary", "primary_link", "secondary", "secondary_link", "tertiary",
              "tertiary_link", "trunk", "trunk_link"}
MINOR_STREETS = {"residential", "unclassified", "road"}
FEW_CAR = {"residential", "unclassified", "living_street", "road", "service"}
ROADS = MAIN_ROADS | {"residential", "unclassified", "living_street", "road"}
CARRIAGEWAYS = ROADS | {"service"}
QUIET_STREETS = {"residential", "unclassified", "living_street"}
PATHS = {"cycleway", "path", "footway", "pedestrian", "bridleway", "track"}
CROSSING_KEYS = ("footway", "cycleway", "path")
KEY_TAGS = ("highway", "name", "class:bicycle", "bicycle", "foot", "surface", "smoothness",
            "cycleway:surface", "cycleway:smoothness", "width", "cycleway:width",
            "is_sidepath", "is_sidepath:of", "footway", "segregated", "cycleway",
            "cycleway:both", "cycleway:left", "cycleway:right", "cycleway:both:lane",
            "cycleway:right:lane", "cycleway:left:lane", "cycleway:both:width",
            "cycleway:right:width", "cycleway:left:width", "oneway", "oneway:bicycle",
            "motor_vehicle", "bicycle_road", "maxspeed", "zone:maxspeed", "lanes", "lit",
            "parking:both", "parking:left", "parking:right", "sidewalk", "traffic_sign")
EARTH_M = 6371000.0
# Map layer, zoomed out (#57): only long stretches (ways of one colour joined
# end to end) stay, black goes first, then red, yellow, green. Minimum stretch
# length in m for zoom 10, 11 and 12; from zoom 13 every way is in the tiles.
STRETCH_ZOOMS = {2: (3000, 1000, 200), 1: (5000, 2000, 400),
                 -1: (8000, 3000, 800), -2: (10000, 4000, 1000)}


def stretch_minzoom(rating, meters):
    for zoom, minimum in zip((10, 11, 12), STRETCH_ZOOMS[rating]):
        if meters >= minimum:
            return zoom
    return 13


def load_rating():
    lua = LuaRuntime(unpack_returned_tuples=True)
    module = lua.execute((ROUTING / "cycling_rating.lua").read_text(encoding="utf-8"))
    make_way = lua.eval(
        "function(tags) return {get_value_by_key=function(self,key) return tags[key] end} end")
    return lua, module, make_way


def load_v20(path):
    """OSM way id -> Ist-Situation from the MunichWays V20 GeoJSON."""
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    current = {}
    for feature in data["features"]:
        props = feature.get("properties") or {}
        osm_id = str(props.get("osm_id", "")).strip()
        text = str(props.get("munichways_current") or "").strip()
        if osm_id.isdigit() and text and text != "-":
            current[int(osm_id)] = text
    return current


def project(lon, lat):
    """Local metres; the scale follows each point's latitude, so a whole region works."""
    return (math.radians(lon) * EARTH_M * math.cos(math.radians(lat)),
            math.radians(lat) * EARTH_M)


def length_m(pts):
    total = 0.0
    for (lon1, lat1), (lon2, lat2) in zip(pts, pts[1:]):
        p1, p2 = math.radians(lat1), math.radians(lat2)
        h = (math.sin((p2 - p1) / 2) ** 2
             + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2)
        total += 2 * EARTH_M * math.asin(math.sqrt(h))
    return total


def segment_distance(px, py, ax, ay, bx, by):
    dx, dy = bx - ax, by - ay
    length2 = dx * dx + dy * dy
    t = 0.0 if length2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / length2))
    return math.hypot(px - ax - t * dx, py - ay - t * dy)


def car_free(tags):
    return "no" in (tags.get("motor_vehicle"), tags.get("motorcar"), tags.get("vehicle"))


def in_bbox(bbox, pts):
    if not bbox:
        return True
    west, south, east, north = bbox
    return any(west <= lon <= east and south <= lat <= north for lon, lat in pts)


def locations(w):
    try:
        pts = [(n.lon, n.lat) for n in w.nodes]
    except osmium.InvalidLocationError:
        return None
    return pts if len(pts) >= 2 else None


class ParallelFinder:
    """Grid index over line segments (roads or tram lines). For another line,
    sampled every few metres, finds the indexed line running parallel beside
    most of it."""

    def __init__(self, distance, angle, share, step=10.0):
        self.distance = distance
        self.max_sin = math.sin(math.radians(angle))
        self.share = share
        self.step = step
        self.cell = max(distance * 2, 50.0)
        self.grid = defaultdict(list)

    def add(self, pts, attrs):
        xy = [project(*p) for p in pts]
        for a, b in zip(xy, xy[1:]):
            length = math.hypot(b[0] - a[0], b[1] - a[1])
            if length == 0:
                continue
            seg = (a[0], a[1], b[0], b[1], (b[0] - a[0]) / length, (b[1] - a[1]) / length, attrs)
            pad = self.distance
            for cx in range(int(math.floor((min(a[0], b[0]) - pad) / self.cell)),
                            int(math.floor((max(a[0], b[0]) + pad) / self.cell)) + 1):
                for cy in range(int(math.floor((min(a[1], b[1]) - pad) / self.cell)),
                                int(math.floor((max(a[1], b[1]) + pad) / self.cell)) + 1):
                    self.grid[(cx, cy)].append(seg)

    def match(self, pts):
        """(attrs, mean distance in m) of the line beside most of pts, or None."""
        xy = [project(*p) for p in pts]
        total = near = distance = 0.0
        found = Counter()
        for a, b in zip(xy, xy[1:]):
            length = math.hypot(b[0] - a[0], b[1] - a[1])
            if length == 0:
                continue
            ux, uy = (b[0] - a[0]) / length, (b[1] - a[1]) / length
            samples = max(1, int(length // self.step))
            piece = length / samples
            for i in range(samples):
                t = (i + 0.5) / samples
                px, py = a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])
                total += piece
                key = (int(math.floor(px / self.cell)), int(math.floor(py / self.cell)))
                for ax, ay, bx, by, vx, vy, attrs in self.grid.get(key, ()):
                    if abs(ux * vy - uy * vx) > self.max_sin:
                        continue  # not parallel
                    d = segment_distance(px, py, ax, ay, bx, by)
                    if d <= self.distance:
                        near += piece
                        distance += d * piece
                        found[attrs] += piece
                        break
        if total > 0 and near / total >= self.share:
            return found.most_common(1)[0][0], distance / near
        return None


class Network(osmium.SimpleHandler):
    """First pass: roads and tram lines for the finders, bus routes and, for
    the report, which road types meet at each node and street lengths by name."""

    def __init__(self, bbox, finders, with_context):
        super().__init__()
        self.bbox = bbox
        self.major, self.minor, self.tram = finders
        self.with_context = with_context
        self.nodes = {}                  # node id -> [roads, service ways]
        self.street_m = Counter()        # street name -> m
        self.bus_ways = set()
        self.main_road_nodes = array("q")  # node ids of main roads, sorted by finish()

    def finish(self):
        self.main_road_nodes = array("q", sorted(self.main_road_nodes))

    def on_main_road(self, refs):
        nodes = self.main_road_nodes
        for ref in refs:
            i = bisect_left(nodes, ref)
            if i < len(nodes) and nodes[i] == ref:
                return True
        return False

    def way(self, w):
        highway = w.tags.get("highway")
        tram = w.tags.get("railway") == "tram" and w.tags.get("tunnel") != "yes"
        if not tram and highway not in CARRIAGEWAYS:
            return
        pts = locations(w)
        if pts is None or not in_bbox(self.bbox, pts):
            return
        if tram:
            self.tram.add(pts, ("tram",))
            return
        road = (highway, w.tags.get("maxspeed"), w.tags.get("lanes"))
        if highway in MAIN_ROADS:
            self.major.add(pts, road)
            self.main_road_nodes.extend(n.ref for n in w.nodes)
        elif highway in MINOR_STREETS and not car_free(w.tags):
            self.minor.add(pts, road)
        if not self.with_context:
            return
        slot = 0 if highway in ROADS else 1
        for n in w.nodes:
            self.nodes.setdefault(n.ref, [0, 0])[slot] += 1
        name = w.tags.get("name")
        if name and highway in QUIET_STREETS:
            self.street_m[name] += length_m(pts)

    def relation(self, r):
        if r.tags.get("route") in ("bus", "trolleybus"):
            self.bus_ways.update(m.ref for m in r.members if m.type == "w")


class WayReader(osmium.SimpleHandler):
    """Hands highway ways inside the area to a callback as (id, tags, [(lon, lat)], node ids)."""

    def __init__(self, bbox, wanted, callback):
        super().__init__()
        self.bbox = bbox
        self.wanted = wanted
        self.callback = callback

    def way(self, w):
        highway = w.tags.get("highway")
        if highway is None or not self.wanted(highway):
            return
        pts = locations(w)
        if pts is None or not in_bbox(self.bbox, pts):
            return
        self.callback(w.id, {t.k: t.v for t in w.tags}, pts, [n.ref for n in w.nodes])


STEP = re.compile(r"^(.*) ([+-]\d+)$")


def rule_steps(reason):
    """The base and every step of a formula reason, grouped for the report:
    'path 2 | smoothness=bad -2 | width=0.8 -1' -> ['path 2', 'smoothness=bad -2', 'width -1']."""
    keys = []
    for part in reason.split(" | "):
        match = STEP.match(part)
        if not match:
            keys.append(part)
            continue
        label, steps = match.groups()
        if label.startswith(("width=", "cycleway:width=")):
            label = label.split("=")[0]
        elif label.startswith(("surface=", "cycleway:surface=")):
            label = "surface ohne smoothness"
        elif label.startswith("maxspeed "):
            label = "maxspeed >= 50 + bus route"
        keys.append(f"{label} {steps}")
    return keys


class Report:
    def __init__(self, finders, network, with_features, v20):
        self.major, self.minor, self.tram = finders
        self.network = network
        self.lua, self.module, self.make_way = load_rating()
        self.with_features = with_features
        self.v20 = v20
        self.matrix = Counter()                 # (class:bicycle, formula) -> m
        self.branches = defaultdict(Counter)    # branch -> total/both/agree m
        self.steps = defaultdict(Counter)       # rule step -> both/agree/better/worse/severe m
        self.found = Counter()                  # context found -> m
        self.flags = {}                         # way id -> context flags
        self.features = []
        self.mismatches = []
        self.tiles = None                       # --tiles: open GeoJSON lines file
        self.tile_ids = True
        self.main_roads = []                    # --tiles: rated after all sidepaths
        self.sidepaths = None                   # --tiles: finder over rated sidepaths
        # --tiles, per written way: rating, first and last node, length in m
        self.tile_ends = (array("b"), array("q"), array("q"), array("f"))
        # --tiles, per written way: id and 1 if the formula rated it (else class:bicycle)
        self.way_ratings = (array("q"), array("b"))

    def context(self, way_id, tags, pts, refs):
        """Context flags of one way and the road beside a sidepath."""
        highway = tags.get("highway")
        flags, beside = "", None
        if highway in PATHS and any(tags.get(key) == "crossing" for key in CROSSING_KEYS):
            # A crossing is no sidepath; at a main road it is rated red.
            if self.network.on_main_road(refs):
                flags = "X"
        elif highway in PATHS:
            beside = self.major.match(pts)
            if beside:
                flags = "M"
            else:
                beside = self.minor.match(pts)
                flags = "m" if beside else ""
        elif highway in CARRIAGEWAYS:
            if self.tram.match(pts):
                flags += "T"
            if highway in FEW_CAR and way_id in self.network.bus_ways:
                flags += "B"
        if flags:
            self.flags[way_id] = flags
        return flags, beside

    def context_only(self, way_id, tags, pts, refs):
        self.context(way_id, tags, pts, refs)

    def junctions(self, refs, meters):
        """Side streets and service ways (driveways, parking access) meeting the
        path, per km. Ends count half: the neighbouring piece shares them."""
        streets = services = 0.0
        last = len(refs) - 1
        for i, ref in enumerate(refs):
            roads, service = self.network.nodes.get(ref, (0, 0))
            weight = 0.5 if i in (0, last) else 1.0
            if roads:
                streets += weight
            elif service:
                services += weight
        km = max(meters, 1.0) / 1000
        return round(streets / km, 1), round(services / km, 1)

    def street_context(self, tags, refs):
        name = tags.get("name")
        props = {}
        if name and tags.get("highway") in QUIET_STREETS:
            props["strasse_laenge_m"] = round(self.network.street_m[name])
        ends = (self.network.nodes.get(refs[0], (0, 0)), self.network.nodes.get(refs[-1], (0, 0)))
        props["sackgasse"] = "ja" if any(sum(end) <= 1 for end in ends) else "nein"
        return props

    def way(self, way_id, tags, pts, refs):
        meters = length_m(pts)
        flags, beside = self.context(way_id, tags, pts, refs)
        way = self.make_way(self.lua.table_from(tags))
        options = self.module.context_options(
            flags or None, self.lua.table_from({"ignore_class_bicycle": True}))
        result = self.module.rate(way, options)
        formula = result.rating
        if formula is not None:
            for flag, name in (("M", "Begleitweg an Hauptstraße"), ("m", "Begleitweg an Nebenstraße"),
                               ("T", "Tramgleise auf der Fahrbahn"), ("B", "Nebenstraße mit Buslinie")):
                if flag in flags:
                    self.found[name] += meters
        # class:bicycle -3 and 3 are special cases and stay out of the comparison.
        cb = self.module.from_class_bicycle(tags.get("class:bicycle", ""))
        if tags.get("class:bicycle") in ("-3", "3"):
            cb = None
        if cb is None and formula is None:
            return
        self.matrix[(cb, formula)] += meters
        branch = self.branches[result.branch]
        branch["total"] += meters
        if cb is not None and formula is not None:
            branch["both"] += meters
            if cb == formula:
                branch["agree"] += meters
            # Steps on the scale -2, -1, 1, 2 (no 0): 1 vs -1 = 1 step.
            diff_simple = abs(cb - formula) - (1 if cb * formula < 0 else 0)
            for key in rule_steps(result.reason):
                step = self.steps[key]
                step["both"] += meters
                step["agree"] += meters if cb == formula else 0
                step["better"] += meters if cb > formula else 0
                step["worse"] += meters if cb < formula else 0
                step["severe"] += meters if diff_simple >= 2 else 0
        # No null values: uMap handles missing keys better than nulls.
        props = {"id": way_id, "class_bicycle": cb, "formula": formula,
                 "class_bicycle_farbe": COLOUR[cb], "formel_farbe": COLOUR[formula],
                 "diff": None if cb is None or formula is None else formula - cb,
                 "branch": result.branch, "reason": result.reason,
                 "sidepath_geo": beside is not None, "length_m": round(meters, 1)}
        if beside:
            (props["main_road"], props["main_road_maxspeed"], props["main_road_lanes"]), distance = beside
            props["abstand_m"] = round(distance, 1)
            props["einmuendungen_km"], props["zufahrten_km"] = self.junctions(refs, meters)
        if result.branch == "few_car":
            props.update(self.street_context(tags, refs))
        props["buslinie"] = "ja" if way_id in self.network.bus_ways else "nein"
        if "T" in flags:
            props["tram"] = "ja"
        if cb is not None and formula is not None:
            props["diff_simple"] = diff_simple
        if way_id in self.v20:
            props["ist_situation"] = self.v20[way_id]
        props.update({k: tags[k] for k in KEY_TAGS if k in tags})
        props = {k: v for k, v in props.items() if v is not None}
        if props.get("diff", 0) != 0:
            self.mismatches.append(props)
        if self.with_features:
            self.features.append({
                "type": "Feature", "properties": props,
                "geometry": {"type": "LineString",
                             "coordinates": [[round(x, 5), round(y, 5)] for x, y in pts]}})

    def tile_way(self, way_id, tags, pts, refs):
        """--tiles: one way of the map layer. Main roads wait for finish_tiles,
        which needs every sidepath of the area."""
        flags, _ = self.context(way_id, tags, pts, refs)
        if tags.get("highway") in MAIN_ROADS and "class:bicycle" not in tags:
            self.main_roads.append((way_id, tags, pts, refs, flags))
            return
        rating = self.emit(way_id, tags, pts, refs, flags)
        if rating is not None and "M" in flags:
            self.sidepaths.add(pts, ("sidepath",))

    def finish_tiles(self):
        """The carriageway beside a sidepath stays without colour (#57): the
        sidepath carries the main road's rating."""
        for way_id, tags, pts, refs, flags in self.main_roads:
            if self.sidepaths.match(pts):
                self.found["Fahrbahn neben Begleitweg, ohne Farbe"] += length_m(pts)
            else:
                self.emit(way_id, tags, pts, refs, flags)
        self.main_roads = []
        self.tiles.close()
        self.add_minzoom(Path(self.tiles.name))

    def stretch_lengths(self):
        """Length of the stretch of every written way: ways of one colour are
        joined where exactly two of them end at a node, so a stretch ends at
        every junction of its colour and at every change of colour."""
        ratings, firsts, lasts, meters = self.tile_ends
        parent = array("q", range(len(ratings)))

        def root(i):
            while parent[i] != i:
                parent[i] = parent[parent[i]]
                i = parent[i]
            return i

        first_at, joins = {}, []      # (node, colour) -> way, or -1 - index in joins
        for i, rating in enumerate(ratings):
            for node in {firsts[i], lasts[i]}:
                key = node * 5 + rating + 2
                seen = first_at.get(key)
                if seen is None:
                    first_at[key] = i
                elif seen >= 0:
                    first_at[key] = -1 - len(joins)
                    joins.append((seen, i))
                else:
                    joins[-1 - seen] = None   # a third way: junction
        del first_at
        for pair in joins:
            if pair:
                parent[root(pair[0])] = root(pair[1])
        total = defaultdict(float)
        for i, m in enumerate(meters):
            total[root(i)] += m
        return [total[root(i)] for i in range(len(ratings))]

    def add_minzoom(self, path):
        """Rewrites the GeoJSON lines with each way's minimum zoom (STRETCH_ZOOMS)."""
        lengths = self.stretch_lengths()
        ratings = self.tile_ends[0]
        staged = path.with_suffix(".staged")
        with path.open(encoding="utf-8") as source, \
                staged.open("w", encoding="utf-8", newline="\n") as target:
            for i, line in enumerate(source):
                zoom = stretch_minzoom(ratings[i], lengths[i])
                self.found[f"ab Zoom {zoom}"] += self.tile_ends[3][i]
                target.write(line.rstrip("\n")[:-1] + ',"tippecanoe":{"minzoom":%d}}\n' % zoom)
        staged.replace(path)

    def emit(self, way_id, tags, pts, refs, flags):
        """Writes one coloured way as a GeoJSON line for tippecanoe. class:bicycle
        counts where set (source munichways), else the formula (source formel)."""
        result = self.module.rate(self.make_way(self.lua.table_from(tags)),
                                  self.module.context_options(flags or None))
        rating = result.rating
        if rating is None:
            return None
        source = "munichways" if result.source == "munichways" else "formel"
        meters = length_m(pts)
        self.found[f"{COLOUR[rating]} ({source})"] += meters
        for column, value in zip(self.tile_ends, (rating, refs[0], refs[-1], meters)):
            column.append(value)
        self.way_ratings[0].append(way_id)
        self.way_ratings[1].append(source == "formel")
        # reason: base and steps of the rating ('path 2 | surface=gravel -1'),
        # explained in the RadlNavi details (frontend/src/ratingReason.ts).
        feature = {"type": "Feature",
                   "properties": {"rating": rating, "source": source, "reason": result.reason},
                   "geometry": {"type": "LineString",
                                "coordinates": [[round(x, 6), round(y, 6)] for x, y in pts]}}
        if self.tile_ids:
            feature["id"] = way_id
        self.tiles.write(json.dumps(feature, separators=(",", ":")) + "\n")
        return rating

    def write_way_ratings(self, path, meta):
        """Rating and source of every coloured way (#321): the API rates the
        ways of a route with it, as the map shows them."""
        path.unlink(missing_ok=True)
        ids, formula = self.way_ratings
        con = sqlite3.connect(path)
        with con:
            con.execute("CREATE TABLE way_rating (id INTEGER PRIMARY KEY, rating INTEGER NOT NULL, "
                        "formula INTEGER NOT NULL) WITHOUT ROWID")
            con.executemany("INSERT OR IGNORE INTO way_rating VALUES (?, ?, ?)",
                            zip(ids, self.tile_ends[0], formula))
            con.execute("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)")
            con.executemany("INSERT INTO meta VALUES (?, ?)",
                            [(key, str(value)) for key, value in meta.items() if key != "km"])
        con.execute("VACUUM")
        con.close()

    def write_context(self, out):
        stale = out / "cycling_sidepaths.lua"
        if stale.exists():
            stale.unlink()
        (out / "cycling_context.lua").write_text(
            "-- Generated by rating_report.py (#57): context flags per way id,\n"
            "-- see cycling_rating.context_options.\nreturn {\n"
            + "".join(f'  [{i}] = "{f}",\n' for i, f in sorted(self.flags.items())) + "}\n",
            encoding="utf-8")

    def write(self, out, bbox, args):
        if self.with_features:
            # Three files, small enough for uMap: different colour, same colour,
            # no comparison (class:bicycle missing or formula without colour).
            files = {"compare-abweichung.geojson": lambda p: p.get("diff", 0) != 0,
                     "compare-gleich.geojson": lambda p: p.get("diff") == 0,
                     "compare-ohne-vergleich.geojson": lambda p: "diff" not in p}
            stale = out / "compare.geojson"
            if stale.exists():
                stale.unlink()
            for name, keep in files.items():
                features = [f for f in self.features if keep(f["properties"])]
                (out / name).write_text(
                    json.dumps({"type": "FeatureCollection", "features": features},
                               ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        both = sum(v for (cb, f), v in self.matrix.items() if cb is not None and f is not None)
        agree = sum(v for (cb, f), v in self.matrix.items() if cb is not None and cb == f)
        near = sum(v for (cb, f), v in self.matrix.items()
                   if cb is not None and f is not None and cb != f and f * cb > 0)
        severe = sum(v for (cb, f), v in self.matrix.items()
                     if cb is not None and f is not None and abs(cb - f) - (cb * f < 0) >= 2)
        lines = [
            "# Universalformel gegen class:bicycle",
            "",
            f"Gebiet {bbox or 'ganze Datei'}, Regelversion {self.module.VERSION}, "
            f"class:bicycle ±3 nicht verglichen. Begleitweg: Straße parallel (≤ {args.angle:g}°) "
            f"innerhalb {args.distance:g} m (Hauptstraße) bzw. {args.minor_distance:g} m "
            f"(Nebenstraße) auf ≥ {args.share:.0%} der Weglänge. Tramgleise: innerhalb "
            f"{args.tram_distance:g} m der Fahrbahnachse auf ≥ {args.tram_share:.0%} der Länge.",
            "",
            f"- Wege mit beiden Werten: {both / 1000:,.1f} km. Gleiche Farbe: "
            f"{agree / max(both, 1):.0%}. Nur grün↔gelb oder rot↔schwarz verschieden: "
            f"weitere {near / max(both, 1):.0%}. Zwei oder mehr Stufen verschieden "
            f"(diff_simple ≥ 2): {severe / 1000:,.1f} km.",
        ]
        for name, meters in self.found.most_common():
            lines.append(f"- {name} (Formel bewertet): {meters / 1000:,.1f} km")
        lines += [
            "",
            "## Kilometer je Farbe (Zeilen class:bicycle, Spalten Formel)",
            "",
            "| class:bicycle | " + " | ".join(COLOUR[c] for c in RATINGS) + " | Summe |",
            "|" + "---|" * (len(RATINGS) + 2),
        ]
        for r in RATINGS:
            values = [self.matrix[(r, c)] / 1000 for c in RATINGS]
            lines.append(f"| {COLOUR[r]} | " + " | ".join(f"{v:,.1f}" for v in values)
                         + f" | {sum(values):,.1f} |")
        lines += ["", "## Übereinstimmung je Regelzweig der Formel", "",
                  "| Zweig | km gesamt | km mit beiden Werten | gleiche Farbe |",
                  "|---|---|---|---|"]
        for name, c in sorted(self.branches.items(), key=lambda kv: -kv[1]["total"]):
            share = f"{c['agree'] / c['both']:.0%}" if c["both"] else "–"
            lines.append(f"| {name} | {c['total'] / 1000:,.1f} | {c['both'] / 1000:,.1f} | {share} |")
        lines += ["", "## Wirkung der Regelschritte (Wege mit beiden Werten)", "",
                  "Grundwert und jeder Schritt, über den ein Weg seine Farbe bekommt. "
                  "MunichWays besser/schlechter: class:bicycle liegt über/unter der Formel.", "",
                  "| Grundwert oder Schritt | km | gleiche Farbe | MunichWays besser "
                  "| MunichWays schlechter | diff_simple ≥ 2 |", "|---|---|---|---|---|---|"]
        for key, c in sorted(self.steps.items(), key=lambda kv: -kv[1]["both"]):
            if c["both"] < 1000:
                continue
            lines.append(
                f"| {key} | {c['both'] / 1000:,.1f} | {c['agree'] / c['both']:.0%} "
                f"| {c['better'] / c['both']:.0%} | {c['worse'] / c['both']:.0%} "
                f"| {c['severe'] / 1000:,.1f} km |")
        # Severity = |formula - class:bicycle|: 1 = green↔yellow or red↔black
        # (same direction, less important), 2 = yellow↔red, 3 and 4 = further apart.
        pairs = Counter()
        for m in self.mismatches:
            key = tuple(sorted((m["class_bicycle"], m["formula"]), reverse=True))
            pairs[key] += m["length_m"]
        lines += ["", "## Abweichungen nach Differenz", "",
                  "| Differenz | Farben | km | Wege in der Top-Liste |", "|---|---|---|---|"]
        for (a, b), meters in sorted(pairs.items(), key=lambda kv: (-(kv[0][0] - kv[0][1]), -kv[1])):
            listed = "ja" if a - b > 1 else "nein"
            lines.append(f"| {a - b} | {COLOUR[a]} ↔ {COLOUR[b]} | {meters / 1000:,.1f} | {listed} |")
        # One top list per colour pair with difference >= 2, longest ways first.
        for (a, b), meters in sorted(pairs.items(), key=lambda kv: (-(kv[0][0] - kv[0][1]), -kv[1])):
            if a - b < 2:
                continue
            ways = [m for m in self.mismatches
                    if tuple(sorted((m["class_bicycle"], m["formula"]), reverse=True)) == (a, b)]
            lines += ["", f"## {COLOUR[a]} ↔ {COLOUR[b]} (Differenz {a - b}, {meters / 1000:,.1f} km): "
                      f"Top {min(args.top, len(ways))} nach Länge", "",
                      "| OSM-Weg | Name | highway | class:bicycle | Formel | Grund | m |",
                      "|---|---|---|---|---|---|---|"]
            for m in sorted(ways, key=lambda p: -p["length_m"])[: args.top]:
                lines.append(
                    f"| [{m['id']}](https://www.openstreetmap.org/way/{m['id']}) | {m.get('name', '')} "
                    f"| {m.get('highway', '')} | {COLOUR[m['class_bicycle']]} | {COLOUR[m['formula']]} "
                    f"| {m['reason']} | {m['length_m']:,.0f} |")
        (out / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
        return lines


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("pbf", type=Path)
    parser.add_argument("--bbox", default=",".join(map(str, MUNICH_BBOX)),
                        help="west,south,east,north or 'all' (default: Stadt München)")
    parser.add_argument("--out", type=Path, default=ROUTING.parent / ".local/rating-report")
    parser.add_argument("--context-only", action="store_true",
                        help="write only cycling_context.lua (routing build)")
    parser.add_argument("--tiles", action="store_true",
                        help="write only cycling-rating.geojsonl, the input of the map tiles")
    parser.add_argument("--no-ids", action="store_true",
                        help="--tiles without OSM way ids (smaller tiles)")
    parser.add_argument("--no-geojson", action="store_true")
    parser.add_argument("--v20", type=Path,
                        help="MunichWays V20 GeoJSON: adds ist_situation to the GeoJSON")
    parser.add_argument("--distance", type=float, default=20.0,
                        help="max. distance path to main-road centre line in m")
    parser.add_argument("--minor-distance", type=float, default=15.0,
                        help="max. distance path to minor-street centre line in m")
    parser.add_argument("--angle", type=float, default=25.0, help="max. angle in degrees")
    parser.add_argument("--share", type=float, default=0.6,
                        help="share of the path length beside the road")
    parser.add_argument("--tram-distance", type=float, default=4.0,
                        help="max. distance tram line to carriageway centre line in m")
    parser.add_argument("--tram-share", type=float, default=0.5,
                        help="share of the carriageway length with tram rails")
    parser.add_argument("--top", type=int, default=20, help="ways per colour pair")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")  # report lines contain ≤ and ↔

    bbox = None if args.bbox == "all" else tuple(float(v) for v in args.bbox.split(","))
    # The road pass reaches a bit beyond the area, so paths at its edge find their road.
    road_bbox = bbox and (bbox[0] - 0.003, bbox[1] - 0.002, bbox[2] + 0.003, bbox[3] + 0.002)
    finders = (ParallelFinder(args.distance, args.angle, args.share),
               ParallelFinder(args.minor_distance, args.angle, args.share),
               ParallelFinder(args.tram_distance, args.angle, args.tram_share))
    network = Network(road_bbox, finders, with_context=not (args.context_only or args.tiles))
    network.apply_file(str(args.pbf), locations=True, idx="flex_mem")
    network.finish()

    only = args.context_only or args.tiles
    v20 = load_v20(args.v20) if args.v20 and not only else {}
    report = Report(finders, network, not (args.no_geojson or only), v20)
    args.out.mkdir(parents=True, exist_ok=True)
    if args.tiles:
        tiles = args.out / "cycling-rating.geojsonl"
        report.tiles = tiles.open("w", encoding="utf-8", newline="\n")
        report.tile_ids = not args.no_ids
        report.sidepaths = ParallelFinder(args.distance, args.angle, 0.5)
        WayReader(bbox, lambda _h: True, report.tile_way).apply_file(
            str(args.pbf), locations=True, idx="flex_mem")
        report.finish_tiles()
        reader = osmium.io.Reader(str(args.pbf), osmium.osm.osm_entity_bits.NOTHING)
        header = reader.header()
        reader.close()
        meta = {"rules_version": report.module.VERSION,
                "osm_timestamp": header.get("osmosis_replication_timestamp") or None,
                "km": {name: round(meters / 1000) for name, meters in sorted(report.found.items())}}
        (args.out / "cycling-rating.json").write_text(
            json.dumps(meta, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        report.write_way_ratings(args.out / "cycling-rating-ways.sqlite", meta)
        print(f"Karte -> {tiles}")
        print(json.dumps(meta, ensure_ascii=False, indent=1))
        return
    if args.context_only:
        reader = WayReader(bbox, (PATHS | CARRIAGEWAYS).__contains__, report.context_only)
    else:
        reader = WayReader(bbox, lambda _h: True, report.way)
    reader.apply_file(str(args.pbf), locations=True, idx="flex_mem")

    report.write_context(args.out)
    print(f"{len(report.flags)} Wege mit Kontext -> {args.out / 'cycling_context.lua'}")
    if not args.context_only:
        print("\n".join(report.write(args.out, bbox, args)[:12]))


if __name__ == "__main__":
    main()
