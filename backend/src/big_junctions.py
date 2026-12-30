"""Additional metadata for reviewed crossing movements, never a routing change."""

from copy import deepcopy
from functools import lru_cache
import json
from math import asin, atan2, ceil, cos, degrees, hypot, isfinite, radians, sin, sqrt
from pathlib import Path


JUNCTION_INSTRUCTIONS = {
    'two-way-straight-opposite': {
        'movement': 'straight',
        'advance': {'de': 'An der großen Kreuzung geradeaus auf den Zweirichtungsradweg gegenüber fahren.',
                    'en': 'At the large junction, continue straight onto the two-way cycle path opposite.'},
        'display': {'de': 'große Kreuzung gegenüber geradeaus', 'en': 'large junction straight opposite'},
    },
    'two-way-left-near': {
        'movement': 'left',
        'advance': {'de': 'An der großen Kreuzung vorne links auf den Zweirichtungsradweg abbiegen.',
                    'en': 'At the large junction, turn left onto the two-way cycle path on this side.'},
        'display': {'de': 'große Kreuzung vorne links', 'en': 'large junction near left'},
    },
}


def reviewed_arm_topology(junction):
    """Explicit four-arm order classifies a turn; local paths still match travel direction."""
    if 'armTopology' not in junction:
        return None
    topology = junction['armTopology']
    if not isinstance(topology, dict):
        raise ValueError('Invalid arm topology')
    order, gates = topology.get('clockwise', []), topology.get('gates', {})
    review = topology.get('review', {})
    if (not isinstance(order, list) or len(order) != 4
        or not all(isinstance(arm, str) and arm for arm in order) or len(set(order)) != 4
        or not isinstance(gates, dict) or set(gates) != set(order)
        or review.get('status') != 'approved' or not review.get('evidence') or not review.get('date')):
        raise ValueError('Four-arm topology requires explicit review')
    assigned = []
    for arm in order:
        if not isinstance(gates[arm], dict):
            raise ValueError('Invalid arm gates')
        # A reviewed one-way arm may supply only entries or only exits.
        # Both lists must be explicit; an entirely empty arm is still invalid,
        # except one real road arm reviewed as closed to cycling (K94: motorroad).
        closed = gates[arm].get('closedToCycling', False)
        empty = not gates[arm].get('entries') and not gates[arm].get('exits')
        if type(closed) is not bool or closed != empty:
            raise ValueError('Missing arm gates')
        for kind in ('entries', 'exits'):
            locations = gates[arm].get(kind)
            if not isinstance(locations, list):
                raise ValueError('Missing arm gates')
            for location in locations:
                points({'type': 'LineString', 'coordinates': [location]})
                if any(other != arm and meters(location, previous) < .5 for other, previous in assigned):
                    raise ValueError('Gate belongs to more than one arm')
                assigned.append((arm, location))
    if sum(gates[arm].get('closedToCycling', False) for arm in order) > 1:
        raise ValueError('Only one arm may be closed to cycling')
    return topology


def validate_catalog(value):
    """Fail closed: an enabled movement requires explicit review and complete data."""
    if value.get("schemaVersion") != 1 or not isinstance(value.get("version"), str) or not value["version"]:
        raise ValueError("Invalid catalog version")
    identifiers = set()
    excluded = {item["id"] for item in value.get("excluded", [])}
    for junction in value["junctions"]:
        identifier = junction["id"]
        if not isinstance(identifier, str) or not identifier or identifier in identifiers:
            raise ValueError("Duplicate or invalid junction id")
        identifiers.add(identifier)
        if junction.get("enabled") is not True:
            continue
        if identifier in excluded or junction.get("review", {}).get("status") != "approved":
            raise ValueError("Junction requires review")
        if not junction["review"].get("evidence") or not junction["review"].get("date"):
            raise ValueError("Missing review evidence")
        shape = junction["polygon"]
        if shape.get("type") != "Polygon" or len(shape["coordinates"]) != 1:
            raise ValueError("Simple polygon required")
        ring = points({"type": "LineString", "coordinates": shape["coordinates"][0]})
        if not 4 <= len(ring) <= 64 or ring[0] != ring[-1] or not simple_ring(ring):
            raise ValueError("Invalid polygon ring")
        low = [min(p[i] for p in ring) for i in (0, 1)]
        high = [max(p[i] for p in ring) for i in (0, 1)]
        if meters(low, high) > 300:
            raise ValueError("Crossing polygon too large")
        topology = reviewed_arm_topology(junction)
        movement_ids = set()
        for movement in junction["movements"]:
            if not isinstance(movement.get("id"), str) or not movement["id"] or movement["id"] in movement_ids:
                raise ValueError("Duplicate or invalid movement id")
            movement_ids.add(movement["id"])
            if movement.get("enabled") is not True:
                continue
            if movement.get("review", {}).get("status") != "approved" or not movement["review"].get("evidence"):
                raise ValueError("Movement requires review")
            sequence = movement.get('sequence')
            template = movement.get('instructionTemplate')
            if template is not None and (not isinstance(template, str) or template not in JUNCTION_INSTRUCTIONS or sequence is not None
                or JUNCTION_INSTRUCTIONS[template]['movement'] != movement['movement']
                or movement.get('targetCyclingSide') != 'left-against-traffic'
                or movement.get('targetWayType') != 'two-way-cycleway'):
                raise ValueError('Instruction requires a reviewed left-side two-way cycling movement')
            if movement["movement"] not in (("left", "straight", "uturn") if sequence else ("left", "straight")):
                raise ValueError("Unsupported movement")
            if not all(isinstance(movement[k], str) and movement[k] for k in ("entryArm", "exitArm")):
                raise ValueError("Missing arms")
            if movement["entryArm"] == movement["exitArm"] and not sequence:
                raise ValueError("Identical arms")
            for key in ("corridor", "approach", "departure"):
                path = points({"type": "LineString", "coordinates": movement[key]})
                if len(path) < 2 or path != movement[key]:
                    raise ValueError("Invalid reference path")
            for key in ("entry", "exit"):
                points({"type": "LineString", "coordinates": [movement[key]]})
            alternatives = movement.get('alternateCorridors', [])
            if not isinstance(alternatives, list) or len(alternatives) > 4:
                raise ValueError('Invalid alternate corridors')
            for alternative in alternatives:
                if (not isinstance(alternative, dict) or alternative.get('review', {}).get('status') != 'approved'
                        or not alternative['review'].get('evidence')):
                    raise ValueError('Alternate corridor requires review')
                path = points({'type': 'LineString', 'coordinates': alternative.get('coordinates')})
                if (len(path) < 2 or path != alternative['coordinates']
                        or meters(path[0], movement['entry']) > 2.5 or meters(path[-1], movement['exit']) > 2.5):
                    raise ValueError('Alternate corridor must join the same reviewed gates')
            mx = cos(radians(movement["entry"][1]))
            def heading(path):
                return atan2(path[-1][1] - path[0][1], (path[-1][0] - path[0][0]) * mx)
            turn = (degrees(heading(movement["departure"]) - heading(movement["approach"])) + 180) % 360 - 180
            if sequence is not None:
                from .junction_sequences import validate_sequence
                validate_sequence(sequence, movement, ring)
            elif topology is not None:
                order, gates = topology['clockwise'], topology['gates']
                before, after = movement['entryArm'], movement['exitArm']
                if before not in order or after not in order:
                    raise ValueError('Movement has an unknown arm')
                expected = {1: 'left', 2: 'straight'}.get((order.index(after) - order.index(before)) % 4)
                if expected != movement['movement']:
                    raise ValueError('Movement disagrees with reviewed arm order')
                if (not any(meters(movement['entry'], p) <= .5 for p in gates[before]['entries'])
                    or not any(meters(movement['exit'], p) <= .5 for p in gates[after]['exits'])
                    or any(meters(movement[k][0], movement[k][-1]) < 1 for k in ('approach', 'departure'))):
                    raise ValueError('Movement disagrees with reviewed arm gates')
            elif ((movement["movement"] == "straight" and abs(turn) > 30)
                or (movement["movement"] == "left" and not 45 <= turn <= 135)):
                raise ValueError("Movement disagrees with approach/departure directions")
            if (meters(movement["entry"], movement["corridor"][0]) > .5
                or meters(movement["exit"], movement["corridor"][-1]) > .5
                or sum(meters(a, b) for a, b in zip(movement["corridor"], movement["corridor"][1:])) > 600):
                raise ValueError("Invalid corridor anchors or length")
            # The crossing of each approved reference must enter and leave this polygon.
            reference = [movement["approach"][0], *movement["corridor"], movement["departure"][-1]]
            hits = crossings(reference, ring)
            if (len(hits) != 2 or inside(reference[0], ring) or inside(reference[-1], ring)
                or meters(hits[0]["location"], movement["entry"]) > .5
                or meters(hits[1]["location"], movement["exit"]) > .5):
                raise ValueError("Reference does not cross approved gates")
    return value


@lru_cache(maxsize=1)
def catalog():
    return validate_catalog(json.loads(Path(__file__).with_name("big_junctions.json").read_text(encoding="utf-8")))


def approved_movements(value=None):
    value = catalog() if value is None else validate_catalog(value)
    return [dict(m, junctionId=j["id"], polygon=j["polygon"])
            for j in value["junctions"] if j.get("enabled") is True
            for m in j["movements"] if m.get("enabled") is True]


def simple_ring(ring):
    """Reject degenerate/self-intersecting polygons, including nonadjacent touches."""
    def orientation(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    def on(a, b, c):
        return abs(orientation(a, b, c)) < 1e-16 and all(min(a[i], b[i]) <= c[i] <= max(a[i], b[i]) for i in (0, 1))
    edges = list(zip(ring, ring[1:]))
    if len(set(map(tuple, ring[:-1]))) != len(ring) - 1:
        return False
    if abs(sum((b[0] - a[0]) * (b[1] + a[1]) for a, b in edges)) < 1e-12:
        return False
    for i, (a, b) in enumerate(edges):
        for j in range(i + 1, len(edges)):
            if j == i + 1 or (i == 0 and j == len(edges) - 1):
                continue
            c, d = edges[j]
            if (orientation(a, b, c) * orientation(a, b, d) < 0
                and orientation(c, d, a) * orientation(c, d, b) < 0) or any((on(a, b, c), on(a, b, d), on(c, d, a), on(c, d, b))):
                return False
    return True


def points(geometry):
    if not isinstance(geometry, dict) or geometry.get("type") != "LineString":
        raise ValueError("Full GeoJSON required")
    result = []
    for p in geometry["coordinates"]:
        if len(p) != 2 or not all(isinstance(v, (int, float)) and isfinite(v) for v in p):
            raise ValueError("Invalid coordinate")
        if not (-180 <= p[0] <= 180 and -85 <= p[1] <= 85):
            raise ValueError("Invalid coordinate")
        if not result or p != result[-1]:
            result.append(list(p))
    return result


def meters(a, b):
    lat1, lat2 = radians(a[1]), radians(b[1])
    h = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin(radians(b[0] - a[0]) / 2) ** 2
    return 6371008.8 * 2 * asin(min(1, sqrt(h)))


def inside(p, ring):
    x, y = p
    value = False
    for a, b in zip(ring, ring[1:]):
        if (a[1] > y) != (b[1] > y) and x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]:
            value = not value
    return value


def interpolate(a, b, t):
    return [a[i] + (b[i] - a[i]) * t for i in (0, 1)]


def point_at(line, target):
    for a, b in zip(line, line[1:]):
        length = meters(a, b)
        if target <= length and length:
            return interpolate(a, b, target / length)
        target -= length
    return line[-1]


def aligned(a, b, reference):
    mx = cos(radians(a[1]))
    x, y = (b[0] - a[0]) * mx, b[1] - a[1]
    rx = (reference[-1][0] - reference[0][0]) * mx
    ry = reference[-1][1] - reference[0][1]
    scale = hypot(x, y) * hypot(rx, ry)
    return scale > 0 and (x * rx + y * ry) / scale >= cos(radians(30))


def crossings(line, ring, index=None):
    """Ordered polygon-boundary crossings along a line.

    With a LegIndex of that line only segments near the ring are examined;
    distances come from the same sequential sums, so results are identical.
    """
    if index is None:
        lengths = [meters(a, b) for a, b in zip(line, line[1:])]
        starts = cumulative(lengths)
        candidates = range(len(lengths))
    else:
        lengths, starts = index.lengths, index.starts
        candidates = index.segments_near(ring)
    hits = []
    for segment in candidates:
        a, b = line[segment], line[segment + 1]
        length, distance, index_value = lengths[segment], starts[segment], segment
        for c, d in zip(ring, ring[1:]):
            rx, ry, sx, sy = b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]
            denominator = rx * sy - ry * sx
            if abs(denominator) < 1e-18:
                continue
            dx, dy = c[0] - a[0], c[1] - a[1]
            t, u = (dx * sy - dy * sx) / denominator, (dx * ry - dy * rx) / denominator
            if -1e-9 <= t <= 1 + 1e-9 and -1e-9 <= u <= 1 + 1e-9:
                hits.append({"location": interpolate(a, b, t), "geometrySegmentIndex": index_value,
                    "segmentFraction": t, "distanceAlongLegMeters": distance + length * t})
    ordered = []
    for hit in sorted(hits, key=lambda h: h["distanceAlongLegMeters"]):
        if not ordered or hit["distanceAlongLegMeters"] - ordered[-1]["distanceAlongLegMeters"] > 0.05:
            ordered.append(hit)
    return ordered


def cumulative(lengths):
    """Distance at the start of each segment, summed in route order."""
    starts, distance = [], 0.0
    for length in lengths:
        starts.append(distance)
        distance += length
    return starts


class LegIndex:
    """Per-leg precomputation shared by all catalog movements (issue #54).

    Matching used to measure the whole route once per movement (~800) and
    intersect every route segment with every polygon. A coarse grid of the
    segment bounding boxes limits that to segments near a junction; crossings
    per polygon are computed once and copied for each of its movements.
    """
    CELL = 0.002  # degrees, roughly 150 x 220 m in Munich
    MARGIN = 1e-7  # degrees; covers the 1e-9 parameter tolerance in crossings

    def __init__(self, line):
        self.line = line
        self.lengths = [meters(a, b) for a, b in zip(line, line[1:])]
        self.starts = cumulative(self.lengths)
        self.total = sum(self.lengths)
        self.low = [min(p[i] for p in line) for i in (0, 1)]
        self.high = [max(p[i] for p in line) for i in (0, 1)]
        self.boxes, self.grid, self.hits = [], {}, {}
        for segment, (a, b) in enumerate(zip(line, line[1:])):
            low = [min(a[i], b[i]) for i in (0, 1)]
            high = [max(a[i], b[i]) for i in (0, 1)]
            self.boxes.append((low, high))
            for cell in self.cells(low, high):
                self.grid.setdefault(cell, []).append(segment)

    def cells(self, low, high):
        # Segments longer than the pilot limit are rejected later by dense().
        x0, y0 = (int(low[i] // self.CELL) for i in (0, 1))
        x1, y1 = (int(high[i] // self.CELL) for i in (0, 1))
        if (x1 - x0 + 1) * (y1 - y0 + 1) > 10000:
            raise ValueError("Unexpected pilot segment length")
        return ((x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1))

    def segments_near(self, ring):
        low = [min(p[i] for p in ring) - self.MARGIN for i in (0, 1)]
        high = [max(p[i] for p in ring) + self.MARGIN for i in (0, 1)]
        found = set()
        for cell in self.cells(low, high):
            found.update(self.grid.get(cell, ()))
        return sorted(s for s in found if all(
            self.boxes[s][0][i] <= high[i] and self.boxes[s][1][i] >= low[i] for i in (0, 1)))

    def crossings(self, ring):
        key = tuple(map(tuple, ring))
        if key not in self.hits:
            self.hits[key] = crossings(self.line, ring, self)
        # Callers add route offsets to their hits; never share the dicts.
        return [dict(hit, location=list(hit["location"])) for hit in self.hits[key]]


def dense(line):
    for a, b in zip(line, line[1:]):
        count = max(1, ceil(meters(a, b) / 2))
        if count > 1000:
            raise ValueError("Unexpected pilot segment length")
        for i in range(count):
            yield interpolate(a, b, i / count)
    yield line[-1]


def corridor_matches(line, reference, tolerance):
    # Local metric projection for a roughly 100 m corridor, not route distance.
    origin = reference[0]
    mx = 111320 * cos(radians(origin[1]))
    def xy(p):
        return ((p[0] - origin[0]) * mx, (p[1] - origin[1]) * 111320)
    def station(p, path):
        x, y = xy(p)
        best, along, at = float("inf"), 0.0, 0.0
        for a, b in zip(path, path[1:]):
            ax, ay = xy(a)
            bx, by = xy(b)
            dx, dy = bx - ax, by - ay
            length = hypot(dx, dy)
            t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / (length * length))) if length else 0
            gap = hypot(x - ax - t * dx, y - ay - t * dy)
            if gap < best:
                best, at = gap, along + t * length
            along += length
        return best, at
    progress = 0.0
    for point in dense(line):
        gap, at = station(point, reference)
        if gap > tolerance or at < progress - 1:
            return False
        progress = max(progress, at)
    return all(station(point, line)[0] <= tolerance for point in dense(reference))


def leg_geometry(leg):
    steps = leg.get("steps", [])
    if not steps:
        return None
    line, step_locations, step_distances, distance = [], [], [], 0.0
    for index, step in enumerate(steps):
        part = points(step.get("geometry"))
        if not part or (line and line[-1] != part[0]):
            return None
        maneuver = step.get("maneuver", {})
        if maneuver.get("location") != part[0]:
            # A real OSRM depart marker can precede the first retained geometry
            # point by < 0.75 m. It is outside the crossing and never suppressed.
            # Keep every internal maneuver and all geometry joins exact.
            depart_offset = not line and maneuver.get('type') == 'depart'
            # OSRM can place the terminal marker slightly beyond its last
            # retained coordinate. Only a final, zero-length arrive is allowed.
            arrive_offset = (index == len(steps) - 1 and maneuver.get('type') == 'arrive'
                             and len(part) == 1 and step.get('distance', 0) == 0
                             and step.get('duration', 0) == 0)
            if (not (depart_offset or arrive_offset)
                or meters(maneuver["location"], part[0]) > .75):
                return None
        step_locations.append(part[0])
        step_distances.append(distance)
        distance += sum(meters(a, b) for a, b in zip(part, part[1:]))
        line.extend(part if not line else part[1:])
    return line, step_locations, step_distances


def match_leg(leg, config, geometry=None, index=None):
    geometry = leg_geometry(leg) if geometry is None else geometry
    if geometry is None:
        return []
    line, step_locations, step_distances = geometry
    ring = config["polygon"]["coordinates"][0]
    if len(line) < 2 or inside(line[0], ring) or inside(line[-1], ring):
        return []
    index = LegIndex(line) if index is None else index
    # Broad phase only; geometric gate/corridor checks below remain authoritative.
    if any(index.high[i] < min(p[i] for p in ring)
        or index.low[i] > max(p[i] for p in ring) for i in (0, 1)):
        return []
    hits = index.crossings(ring)
    if len(hits) % 2:
        return []
    total = index.total
    matches = []
    for entry, exit in zip(hits[::2], hits[1::2]):
        # Require cycling throughout the crossing and its direction evidence.
        # Walking access elsewhere must not disable later safe crossings.
        evidence_start = entry["distanceAlongLegMeters"] - 10
        evidence_end = exit["distanceAlongLegMeters"] + 10
        if any(step.get("mode") != "cycling"
            and step_distances[i] <= evidence_end
            and (step_distances[i + 1] if i + 1 < len(step_distances) else total) >= evidence_start
            for i, step in enumerate(leg["steps"])):
            continue
        if meters(entry["location"], config["entry"]) > 2.5 or meters(exit["location"], config["exit"]) > 2.5:
            continue
        if entry["distanceAlongLegMeters"] < 10 or total - exit["distanceAlongLegMeters"] < 10:
            continue
        if (not aligned(point_at(line, entry["distanceAlongLegMeters"] - 10), entry["location"], config["approach"])
            or not aligned(exit["location"], point_at(line, exit["distanceAlongLegMeters"] + 10), config["departure"])):
            continue
        start, end = entry["geometrySegmentIndex"], exit["geometrySegmentIndex"]
        traversed = [entry["location"], *line[start + 1:end + 1], exit["location"]]
        references = [config['corridor'], *[a['coordinates'] for a in config.get('alternateCorridors', [])]]
        if not any(corridor_matches(traversed, reference, 2.5) for reference in references):
            continue
        contained = [i for i, location in enumerate(step_locations)
            if inside(location, ring) and steps_type(leg, i) not in ("depart", "arrive")
            and entry["distanceAlongLegMeters"] <= step_distances[i] <= exit["distanceAlongLegMeters"]]
        # Straight crossings can legitimately have only depart/arrive steps.
        # Their geometry/gates/corridor still require the same full validation.
        if contained or config["movement"] == "straight":
            matches.append((entry, exit, contained))
    return matches


def steps_type(leg, index):
    return leg["steps"][index]["maneuver"].get("type")


def add_guidance(payload, *, sequence_guidance=False, instruction_guidance=False):
    """Return an enriched copy, or None; the caller retains the raw response."""
    if payload.get("code") != "Ok":
        return None
    data = catalog()
    configs = approved_movements()
    result = None
    for route_index, route in enumerate(payload.get("routes", [])):
        try:
            whole = points(route.get("geometry"))
            # Metadata indices must address the unchanged response geometry.
            if len(whole) != len(route["geometry"]["coordinates"]):
                continue
            legs = route.get("legs", [])
            matches, reconstructed, offset, distance = [], [], 0, 0.0
            for leg_index, leg in enumerate(legs):
                # Build all leg geometries to establish unambiguous route indices.
                line = []
                for step in leg.get("steps", []):
                    part = points(step.get("geometry"))
                    if not part or (line and line[-1] != part[0]):
                        raise ValueError("Discontinuous leg")
                    line.extend(part if not line else part[1:])
                if not line or (reconstructed and reconstructed[-1] != line[0]):
                    raise ValueError("Discontinuous route")
                geometry = leg_geometry(leg)
                if geometry is not None:
                    index = LegIndex(geometry[0]) if len(geometry[0]) >= 2 else None
                    for config in configs:
                        if config.get('sequence') and not (sequence_guidance or instruction_guidance):
                            continue
                        if config.get('instructionTemplate') and not instruction_guidance:
                            continue
                        for visit, (entry, exit, contained) in enumerate(match_leg(leg, config, geometry, index)):
                            for hit in (entry, exit):
                                hit["geometrySegmentIndex"] += offset
                                hit["distanceAlongRouteMeters"] = distance + hit["distanceAlongLegMeters"]
                            matches.append({"id": config["junctionId"],
                                "occurrenceId": f"{config['junctionId']}:{config['id']}:leg:{leg_index}:visit:{visit}",
                                "legIndex": leg_index, "movement": config["movement"],
                                "entryArm": config["entryArm"], "exitArm": config["exitArm"],
                                "entry": entry, "exit": exit, "polygon": deepcopy(config["polygon"]),
                                "suppressedStepIndices": contained})
                            if config.get('sequence'):
                                from .junction_sequences import route_sequence
                                matches[-1]['sequence'] = route_sequence(config['sequence'], geometry[0], offset, distance,
                                    entry['distanceAlongLegMeters'], exit['distanceAlongLegMeters'])
                            if config.get('instructionTemplate'):
                                template = config['instructionTemplate']
                                matches[-1]['instruction'] = dict(version=1, templateId=template,
                                    **deepcopy({k: JUNCTION_INSTRUCTIONS[template][k] for k in ('advance', 'display')}))
                reconstructed.extend(line if not reconstructed else line[1:])
                offset += len(line) - 1
                distance += sum(meters(a, b) for a, b in zip(line, line[1:]))
            matches.sort(key=lambda m: m["entry"]["distanceAlongRouteMeters"])
            # Ambiguous/overlapping matches fall back to ordinary guidance for this route.
            if any(a["exit"]["distanceAlongRouteMeters"] >= b["entry"]["distanceAlongRouteMeters"]
                for a, b in zip(matches, matches[1:])):
                continue
            if reconstructed != whole or not matches:
                continue
        except (ValueError, TypeError, KeyError, IndexError, OverflowError):
            continue
        if result is None:
            result = deepcopy(payload)
        version = ('big-junctions-v3' if any(m.get('instruction') for m in matches) else
                   'big-junctions-v2' if any(m.get('sequence') for m in matches) else 'big-junctions-v1')
        result["routes"][route_index]["guidance"] = {"version": version,
            "catalogVersion": data["version"], "junctions": matches}
    return result
