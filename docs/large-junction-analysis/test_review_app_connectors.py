"""Inner connector ways for the app's technical check (verify_app_site.connector_candidates)."""
import json
from pathlib import Path
import tempfile
import unittest

import verify_app_site as app

X, Y = 11.59, 48.15


def way(identifier, *points, **tags):
    return dict(id=identifier, tags=dict(highway='secondary', **tags),
                geometry=[dict(lon=X + dx, lat=Y + dy) for dx, dy in points])


class ConnectorTests(unittest.TestCase):
    def test_segment_midpoints_resolve_ways_meeting_at_a_shared_node(self):
        # BA12 P10: the route crosses the junction on two short carriageway pieces whose
        # only route vertex inside is a node shared with a third road. Vertices alone
        # never name a single way, so the check gave up and reported 9 failures.
        ring = [[X - .0003, Y - .0002], [X + .0003, Y - .0002], [X + .0003, Y + .0002], [X - .0003, Y + .0002], [X - .0003, Y - .0002]]
        site = dict(id='site', number=None, polygon=ring, onRoadWayIds=[1, 4], ways=[
            way(1, (-.0006, 0), (-.0001, 0)),
            way(2, (-.0001, 0), (0, 0)),
            way(3, (0, 0), (.0001, 0)),
            way(4, (.0001, 0), (.0006, 0)),
            way(5, (0, 0), (0, .0001), (0, .0006)),
        ])
        line = [[X + dx, Y] for dx in (-.0006, -.0001, 0, .0001, .0006)]
        report = dict(junctions=[dict(id='site', movements=[dict(
            fixture='route.json', reason='ValueError: Inner route lacks legal directed OSM support within 1.25m')])])
        with tempfile.TemporaryDirectory() as folder:
            Path(folder, 'route.json').write_text(json.dumps(dict(routes=[dict(geometry=dict(coordinates=line))])))
            self.assertEqual(app.connector_candidates(site, report, Path(folder), {}), [2, 3])


if __name__ == '__main__':
    unittest.main()
