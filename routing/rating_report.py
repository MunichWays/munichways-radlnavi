"""Compare the Universalformel (cycling_rating.lua) with class:bicycle (#57).

Rates every highway in an area twice with the production Lua module, once from
class:bicycle and once by formula only, and writes to --out

  report.md               km confusion matrix, agreement per rule branch, largest mismatches
  compare.geojson         every rated way with both values (QGIS, uMap, geojson.io)
  cycling_sidepaths.lua   way ids found beside a main road

Ways beside a main road are found geometrically, because is_sidepath is rarely
tagged in Bavaria: a cycleway/path/footway/track counts as sidepath when, over
most of its length, a trunk..tertiary road runs parallel within a few metres.
The routing build uses cycling_sidepaths.lua for RADLNAVI_CLASS_BICYCLE=formula
(--sidepaths-only, see Dockerfile).

  python routing/rating_report.py oberbayern-latest.osm.pbf            # Stadt München
  python routing/rating_report.py map.osm.pbf --bbox 11.5,48.1,11.6,48.2
  python routing/rating_report.py map.osm.pbf --bbox all --sidepaths-only --out /opt

Needs osmium==3.7.0 and lupa==2.6, as the routing tests.
"""

import argparse
from collections import Counter, defaultdict
import json
import math
from pathlib import Path

import osmium
from lupa import LuaRuntime


ROUTING = Path(__file__).resolve().parent
MUNICH_BBOX = (11.360, 48.061, 11.723, 48.248)
RATINGS = (-2, -1, 1, 2, None)
COLOUR = {-2: "schwarz", -1: "rot", 1: "gelb", 2: "grün", None: "ohne"}
MAIN_ROADS = {"primary", "primary_link", "secondary", "secondary_link", "tertiary",
              "tertiary_link", "trunk", "trunk_link"}
PATHS = {"cycleway", "path", "footway", "pedestrian", "bridleway", "track"}
KEY_TAGS = ("highway", "name", "class:bicycle", "bicycle", "surface", "smoothness",
            "width", "is_sidepath", "footway", "segregated", "cycleway", "cycleway:both",
            "cycleway:left", "cycleway:right", "cycleway:both:lane",
            "cycleway:right:lane", "cycleway:left:lane", "cycleway:both:width",
            "cycleway:right:width", "cycleway:left:width", "oneway", "motor_vehicle",
            "bicycle_road")
EARTH_M = 6371000.0


def load_rating():
    lua = LuaRuntime(unpack_returned_tuples=True)
    module = lua.execute((ROUTING / "cycling_rating.lua").read_text(encoding="utf-8"))
    make_way = lua.eval(
        "function(tags) return {get_value_by_key=function(self,key) return tags[key] end} end")
    return lua, module, make_way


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


class WayReader(osmium.SimpleHandler):
    """Hands highway ways inside the area to a callback as (id, tags, [(lon, lat)])."""

    def __init__(self, bbox, wanted, callback):
        super().__init__()
        self.bbox = bbox
        self.wanted = wanted
        self.callback = callback

    def way(self, w):
        highway = w.tags.get("highway")
        if highway is None or not self.wanted(highway):
            return
        try:
            pts = [(n.lon, n.lat) for n in w.nodes]
        except osmium.InvalidLocationError:
            return
        if len(pts) < 2:
            return
        if self.bbox:
            west, south, east, north = self.bbox
            if not any(west <= lon <= east and south <= lat <= north for lon, lat in pts):
                return
        self.callback(w.id, {t.k: t.v for t in w.tags}, pts)


class SidepathFinder:
    """Grid index over main-road segments; each path is sampled every few metres."""

    def __init__(self, distance, angle, share, step=10.0):
        self.distance = distance
        self.max_sin = math.sin(math.radians(angle))
        self.share = share
        self.step = step
        self.cell = max(distance * 2, 50.0)
        self.grid = defaultdict(list)

    def add_road(self, _way_id, _tags, pts):
        xy = [project(*p) for p in pts]
        for a, b in zip(xy, xy[1:]):
            length = math.hypot(b[0] - a[0], b[1] - a[1])
            if length == 0:
                continue
            seg = (a[0], a[1], b[0], b[1], (b[0] - a[0]) / length, (b[1] - a[1]) / length)
            pad = self.distance
            for cx in range(int(math.floor((min(a[0], b[0]) - pad) / self.cell)),
                            int(math.floor((max(a[0], b[0]) + pad) / self.cell)) + 1):
                for cy in range(int(math.floor((min(a[1], b[1]) - pad) / self.cell)),
                                int(math.floor((max(a[1], b[1]) + pad) / self.cell)) + 1):
                    self.grid[(cx, cy)].append(seg)

    def beside_main_road(self, pts):
        xy = [project(*p) for p in pts]
        total = near = 0.0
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
                for ax, ay, bx, by, vx, vy in self.grid.get(key, ()):
                    if abs(ux * vy - uy * vx) > self.max_sin:
                        continue  # not parallel
                    if segment_distance(px, py, ax, ay, bx, by) <= self.distance:
                        near += piece
                        break
        return total > 0 and near / total >= self.share

    def is_sidepath(self, tags, pts):
        return (tags.get("highway") in PATHS and tags.get("is_sidepath") != "yes"
                and self.beside_main_road(pts))


class Report:
    def __init__(self, finder, with_features):
        self.finder = finder
        self.lua, self.module, self.make_way = load_rating()
        self.formula = self.lua.table_from({"ignore_class_bicycle": True})
        self.formula_sidepath = self.lua.table_from(
            {"ignore_class_bicycle": True, "sidepath_of_major": True})
        self.with_features = with_features
        self.matrix = Counter()                 # (class:bicycle, formula) -> m
        self.branches = defaultdict(Counter)    # branch -> total/both/agree m
        self.geo = Counter()
        self.sidepath_ids = []
        self.features = []
        self.mismatches = []

    def sidepath_only(self, way_id, tags, pts):
        if self.finder.is_sidepath(tags, pts):
            self.sidepath_ids.append(way_id)

    def way(self, way_id, tags, pts):
        meters = length_m(pts)
        way = self.make_way(self.lua.table_from(tags))
        geo = self.finder.is_sidepath(tags, pts)
        result = self.module.rate(way, self.formula_sidepath if geo else self.formula)
        formula = result.rating
        if geo:
            self.sidepath_ids.append(way_id)
            if formula is not None:
                self.geo["sidepath"] += meters
                if self.module.rate(way, self.formula).rating != formula:
                    self.geo["changed"] += meters
        cb = self.module.from_class_bicycle(tags["class:bicycle"]) if "class:bicycle" in tags else None
        if cb is None and formula is None:
            return
        self.matrix[(cb, formula)] += meters
        branch = self.branches[result.branch]
        branch["total"] += meters
        if cb is not None and formula is not None:
            branch["both"] += meters
            if cb == formula:
                branch["agree"] += meters
        props = {"id": way_id, "class_bicycle": cb, "formula": formula,
                 "diff": None if cb is None or formula is None else formula - cb,
                 "branch": result.branch, "reason": result.reason, "sidepath_geo": geo,
                 "length_m": round(meters, 1)}
        props.update({k: tags[k] for k in KEY_TAGS if k in tags})
        if props["diff"] not in (None, 0):
            self.mismatches.append(props)
        if self.with_features:
            self.features.append({
                "type": "Feature", "properties": props,
                "geometry": {"type": "LineString",
                             "coordinates": [[round(x, 6), round(y, 6)] for x, y in pts]}})

    def write_sidepaths(self, out):
        (out / "cycling_sidepaths.lua").write_text(
            "-- Generated by rating_report.py: ways beside a main road (#57).\nreturn {\n"
            + "".join(f"  [{i}] = true,\n" for i in sorted(self.sidepath_ids)) + "}\n",
            encoding="utf-8")

    def write(self, out, bbox, args):
        if self.with_features:
            (out / "compare.geojson").write_text(
                json.dumps({"type": "FeatureCollection", "features": self.features},
                           ensure_ascii=False), encoding="utf-8")
        both = sum(v for (cb, f), v in self.matrix.items() if cb is not None and f is not None)
        agree = sum(v for (cb, f), v in self.matrix.items() if cb is not None and cb == f)
        near = sum(v for (cb, f), v in self.matrix.items()
                   if cb is not None and f is not None and cb != f and f * cb > 0)
        lines = [
            "# Universalformel gegen class:bicycle",
            "",
            f"Gebiet {bbox or 'ganze Datei'}, Regelversion {self.module.VERSION}. "
            f"Begleitweg-Erkennung: Hauptstraße parallel (≤ {args.angle:g}°) innerhalb "
            f"{args.distance:g} m auf ≥ {args.share:.0%} der Weglänge.",
            "",
            f"- Wege mit beiden Werten: {both / 1000:,.1f} km. Gleiche Farbe: "
            f"{agree / max(both, 1):.0%}. Nur grün↔gelb oder rot↔schwarz verschieden: "
            f"weitere {near / max(both, 1):.0%}.",
            f"- Geometrisch als Begleitweg erkannt und bewertet: {self.geo['sidepath'] / 1000:,.1f} km, "
            f"davon durch die Erkennung andere Farbe: {self.geo['changed'] / 1000:,.1f} km.",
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
        lines += ["", f"## Größte Abweichungen (Top {args.top} nach Länge)", "",
                  "| OSM-Weg | Name | highway | class:bicycle | Formel | Zweig | Grund | m |",
                  "|---|---|---|---|---|---|---|---|"]
        for m in sorted(self.mismatches, key=lambda p: -p["length_m"])[: args.top]:
            lines.append(
                f"| [{m['id']}](https://www.openstreetmap.org/way/{m['id']}) | {m.get('name', '')} "
                f"| {m.get('highway', '')} | {COLOUR[m['class_bicycle']]} | {COLOUR[m['formula']]} "
                f"| {m['branch']} | {m['reason']} | {m['length_m']:,.0f} |")
        (out / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
        return lines


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("pbf", type=Path)
    parser.add_argument("--bbox", default=",".join(map(str, MUNICH_BBOX)),
                        help="west,south,east,north or 'all' (default: Stadt München)")
    parser.add_argument("--out", type=Path, default=ROUTING.parent / ".local/rating-report")
    parser.add_argument("--sidepaths-only", action="store_true",
                        help="write only cycling_sidepaths.lua (routing build)")
    parser.add_argument("--no-geojson", action="store_true")
    parser.add_argument("--distance", type=float, default=20.0,
                        help="max. distance path to main-road centre line in m")
    parser.add_argument("--angle", type=float, default=25.0, help="max. angle in degrees")
    parser.add_argument("--share", type=float, default=0.6,
                        help="share of the path length beside a main road")
    parser.add_argument("--top", type=int, default=40)
    args = parser.parse_args()

    bbox = None if args.bbox == "all" else tuple(float(v) for v in args.bbox.split(","))
    # The road pass reaches a bit beyond the area, so paths at its edge find their road.
    road_bbox = bbox and (bbox[0] - 0.003, bbox[1] - 0.002, bbox[2] + 0.003, bbox[3] + 0.002)
    finder = SidepathFinder(args.distance, args.angle, args.share)
    WayReader(road_bbox, MAIN_ROADS.__contains__, finder.add_road).apply_file(
        str(args.pbf), locations=True, idx="flex_mem")

    report = Report(finder, with_features=not (args.no_geojson or args.sidepaths_only))
    if args.sidepaths_only:
        reader = WayReader(bbox, PATHS.__contains__, report.sidepath_only)
    else:
        reader = WayReader(bbox, lambda _h: True, report.way)
    reader.apply_file(str(args.pbf), locations=True, idx="flex_mem")

    args.out.mkdir(parents=True, exist_ok=True)
    report.write_sidepaths(args.out)
    print(f"{len(report.sidepath_ids)} Begleitwege -> {args.out / 'cycling_sidepaths.lua'}")
    if not args.sidepaths_only:
        print("\n".join(report.write(args.out, bbox, args)[:8]))


if __name__ == "__main__":
    main()
