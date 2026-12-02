"""Two-way cycle path guidance (K24 rule) for app-checked junctions.

Thomas' K24 rule: only riding on a two-way cycle path on the LEFT side of the
outgoing street, against the street's regular traffic, is a special case. A
two-way path on the right side, with the traffic, keeps the standard text.

Geometric evidence per exit gate, from the approved review geometry only:
the gate's OSM way is a cycle path (not a road) open to cycling in both
directions, and the nearest carriageway running parallel to the exit
(within 25 m) lies to its right, with car traffic against the exit
direction (one-way opposite flow, or a two-way road). Reproduces exactly
K24 Exit-3 and Exit-6 and leaves K24 Exit-1 (two-way, right side) standard.

Enabled left movements to such an exit get "two-way-left-near" (vorne links),
straight movements "two-way-straight-opposite" (gegenüber). The backend
serves these texts only to clients with protocol v3; older clients keep
normal turn guidance for these movements.
"""
from copy import deepcopy
import math

from junction_review.cycling import direction
from junction_review.split_entries import is_path, is_road

ROADS = {'primary', 'secondary', 'tertiary', 'primary_link', 'secondary_link', 'tertiary_link',
         'trunk', 'trunk_link', 'residential', 'unclassified', 'living_street'}
SEARCH_M = 25
PARALLEL = .85
TEMPLATES = {'left': 'two-way-left-near', 'straight': 'two-way-straight-opposite'}
# Reviewed by Thomas (2026-11-30): geometric match, but no two-way special text.
DECLINED = {
    'lane-candidate-1679671520': 'K59: parallele Unterführung, Standardansage beibehalten',
    'arnulf-landshuter': 'K13: Donnersberger/Arnulfstraße einzeln testen, vorerst Standardansage',
    'lane-candidate-1955042': 'K66: Sondersituation mit Isarradweg, Standardansage beibehalten',
    'osm-junction-13353278127': 'K101: Sondersituation mit Isarradweg, Standardansage beibehalten',
    'osm-junction-361803': 'K106: nur Entry-3 -> Exit-1 betroffen, Standardansage reicht',
}


def _coordinates(way):
    if 'coordinates' in way:
        return way['coordinates']
    return [[p['lon'], p['lat']] for p in way['geometry']]


def car_flow(tags):
    """+1 along the OSM way, -1 against it, 0 both directions (car traffic)."""
    one = tags.get('oneway', 'no')
    if tags.get('junction') in ('roundabout', 'circular') and one == 'no':
        one = 'yes'
    return 1 if one in ('yes', '1', 'true') else -1 if one == '-1' else 0


def exit_side(site, gate):
    """Position of an exit relative to the nearest parallel carriageway, or None."""
    origin = gate['location']
    scale = math.cos(math.radians(origin[1]))
    fx, fy = gate['forward']
    best = None
    for way in site['ways']:
        if way['tags'].get('highway') not in ROADS:
            continue
        points = [((p[0] - origin[0]) * scale * 111320, (p[1] - origin[1]) * 111320) for p in _coordinates(way)]
        for (ax, ay), (bx, by) in zip(points, points[1:]):
            dx, dy = bx - ax, by - ay
            length = math.hypot(dx, dy)
            if length < .5 or abs((dx * fx + dy * fy) / length) < PARALLEL:
                continue
            t = max(0, min(1, -(ax * dx + ay * dy) / (length * length)))
            px, py = ax + t * dx, ay + t * dy
            gap = math.hypot(px, py)
            if gap <= SEARCH_M and (best is None or gap < best[0]):
                best = (gap, px, py, dx / length, dy / length, way)
    # A gate on the carriageway itself has no side.
    if best is None or best[0] < 1:
        return None
    gap, px, py, ux, uy, way = best
    side = 'left' if fx * -py - fy * -px > 0 else 'right'
    flow = car_flow(way['tags']) * (1 if ux * fx + uy * fy > 0 else -1)
    return dict(side=side, roadWayId=way['id'], roadDistanceMeters=round(gap, 1),
                roadTraffic={1: 'with', -1: 'against', 0: 'both'}[flow])


def special_exits(site):
    """{exit label: evidence} for exits onto a left-side two-way path against traffic."""
    if site.get('id') in DECLINED:
        return {}
    ways = {w['id']: w for w in site['ways']}
    found = {}
    for gate in site['gates']:
        if gate['kind'] != 'exit':
            continue
        tags = ways[gate['osmWayId']]['tags']
        if len(direction(tags)) != 2 or not is_path(tags) or is_road(tags):
            continue
        evidence = exit_side(site, gate)
        if evidence and evidence['side'] == 'left' and evidence['roadTraffic'] in ('against', 'both'):
            found[gate['label']] = dict(evidence, osmWayId=gate['osmWayId'])
    return found


def proposals(site, record, candidate):
    """Template proposals for the candidate's enabled left/straight movements."""
    exits = special_exits(site)
    moves = {m['id']: m for m in record['movements']}
    result = []
    for movement in candidate['movements']:
        source = moves.get(movement['id'])
        if (not movement.get('enabled') or source is None or movement['movement'] not in TEMPLATES
                or source['exitLabel'] not in exits or movement.get('sequence')):
            continue
        result.append(dict(movementId=movement['id'], entryLabel=source['entryLabel'], exitLabel=source['exitLabel'],
                           kind=movement['movement'], template=TEMPLATES[movement['movement']],
                           exitEvidence=exits[source['exitLabel']]))
    return result


def apply(candidate, items):
    """Candidate junction with the K24 template fields on the proposed movements."""
    candidate = deepcopy(candidate)
    by_id = {item['movementId']: item for item in items}
    for movement in candidate['movements']:
        item = by_id.get(movement['id'])
        if item:
            movement.update(instructionTemplate=item['template'], targetCyclingSide='left-against-traffic',
                            targetWayType='two-way-cycleway')
    return candidate
