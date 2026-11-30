"""Conservative cross-project identity matching, independent of review status."""
import re
import unicodedata

from .geometry import distance, inside


def _street_names(site):
    return frozenset(' '.join(unicodedata.normalize('NFKC', name).casefold().split())
                     for name in site.get('name', '').split('/') if name.strip())


def _same_legacy_junction(site, other):
    # Early RadlNavi imports have named IDs and no OSM candidate nodes. Only
    # bridge that missing identity with the complete street set and an almost
    # identical centre. Proximity alone must never merge neighbouring/split
    # crossings, nor override two explicit, different OSM identities.
    nodes, other_nodes = node_ids(site), node_ids(other)
    if bool(nodes) == bool(other_nodes):
        return False
    legacy = other if nodes else site
    if (legacy.get('provenance') or {}).get('adapter') not in (
            'radlnavi-overview-v1', 'radlnavi-review-v1'):
        return False
    names = _street_names(site)
    return (len(names) >= 2 and names == _street_names(other)
            and bool(site.get('origin')) and bool(other.get('origin'))
            and distance(site['origin'], other['origin']) <= 15)


def node_ids(site):
    result = set((site.get('preparation') or {}).get('candidateNodes', []))
    provenance = site.get('provenance') or {}
    for value in (site['id'], provenance.get('sourceId'), provenance.get('draftSourceId')):
        match = re.fullmatch(r'(?:osm-junction|lane-candidate)-(\d+)', value or '')
        if match:
            result.add(int(match[1]))
    exclusion = provenance.get('exclusion') or {}
    result.update(exclusion.get('referenceNodeIds', []))
    if exclusion.get('referenceNodeId'):
        result.add(exclusion['referenceNodeId'])
    return result


REVIEWED = ('confirmed', 'excluded', 'deferred')
EDITS = ('geometry', 'geometry-and-decision')


def _seed_points(site):
    points = list((site.get('preparation') or {}).get('candidatePoints') or [])
    return points + [site['origin']] if site.get('origin') else points


def _inside_reviewed_area(site, other):
    # A reviewed polygon delimits one whole junction. Split dual carriageways
    # create several OSM seed nodes in it; any of them belongs to that
    # junction, even when the old site has no OSM node identity. Reviewed means
    # decided (also deferred) or geometry saved by hand. Untouched automatic
    # drafts are not used: their circles may cover a neighbour.
    reviewed = ((other.get('decision') or {}).get('status') in REVIEWED
                or any(event.get('action') in EDITS for event in other.get('history', [])))
    if not reviewed or len(other.get('polygon') or []) < 4:
        return False
    return any(inside(p, other['polygon']) for p in _seed_points(site))


def duplicate_of(site, existing):
    existing = list(existing)
    nodes = node_ids(site)
    for project_id, other in existing:
        if site['id'] == other['id'] or nodes & node_ids(other):
            return dict(projectId=project_id, siteId=other['id'], name=other['name'])
    for project_id, other in existing:
        if _inside_reviewed_area(site, other):
            return dict(projectId=project_id, siteId=other['id'], name=other['name'], reason='inReviewedArea')
    matches = [(project_id, other) for project_id, other in existing
               if _same_legacy_junction(site, other)]
    # Ambiguous legacy identities need review rather than an arbitrary owner.
    if len(matches) == 1:
        project_id, other = matches[0]
        return dict(projectId=project_id, siteId=other['id'], name=other['name'])
    return None
