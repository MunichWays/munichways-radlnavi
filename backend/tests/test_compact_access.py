"""#55: the compact access_ways table answers exactly like the scattered tables.

Every endpoint access test also runs on access_ways. Each AccessGraph there is
built twice, from the old tables and from the compact copy, and both must be
identical.
"""

import io
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch

import test_endpoint_access as access_tests
import test_start_heading as heading_tests
from test_endpoint_access import database, network, node, way
from src import endpoint_access
from src.endpoint_access import AccessGraph
from src.geo_store import build_access_ways


ORIGINAL_INIT = AccessGraph.__init__


def compact(db):
    """(Re)build access_ways from the fixture as it is now."""
    db.execute("DROP TABLE IF EXISTS access_ways")
    db.execute("DROP TABLE IF EXISTS access_way_index")
    with redirect_stdout(io.StringIO()):
        build_access_ways(db)


def state(graph):
    return (graph.nodes, graph.ways, graph.cycling_ways, graph.edges, graph.exits)


def compared_init(self, db, point, radius):
    if db is None or not db.execute(
        "SELECT 1 FROM sqlite_master WHERE name='ways'"
    ).fetchone():
        return ORIGINAL_INIT(self, db, point, radius)
    db.execute("DROP TABLE IF EXISTS access_ways")
    db.execute("DROP TABLE IF EXISTS access_way_index")
    reference = AccessGraph.__new__(AccessGraph)
    ORIGINAL_INIT(reference, db, point, radius)
    compact(db)
    ORIGINAL_INIT(self, db, point, radius)
    if state(self) != state(reference):
        raise AssertionError(f"access_ways differs: {state(self)} != {state(reference)}")


class CompactLayout:
    def setUp(self):
        super().setUp()
        patcher = patch.object(AccessGraph, "__init__", compared_init)
        patcher.start()
        self.addCleanup(patcher.stop)


class CompactAccessGraphTest(CompactLayout, access_tests.AccessGraphTest):
    pass


class CompactEndpointRoutingTest(CompactLayout, access_tests.EndpointRoutingTest):
    pass


class CompactHeadingAccessGraphTest(CompactLayout, heading_tests.HeadingAccessGraphTest):
    pass


class CompactHeadingEndpointRouteTest(CompactLayout, heading_tests.HeadingEndpointRouteTest):
    pass


class CompactAccessTableTest(unittest.TestCase):
    def test_lookup_needs_neither_nodes_nor_ways(self):
        with network() as db:
            compact(db)
            db.execute("DROP TABLE nodes")
            db.execute("DROP TABLE ways")
            connections = AccessGraph(db, (11.0001, 48), 501).connections((11.0001, 48))
            self.assertEqual([2], [c.nodes[-1] for c in connections])

    def test_missing_and_tagged_nodes_match_the_old_tables(self):
        with network() as db:
            node(db, 5, 11.0035, crossing="marked", highway="crossing")
            node(db, 6, 11.0005, lat=48.0005, barrier="fence")
            # 99 is outside the extract; 7 has no imported node at all.
            way(db, 4, [4, 5, 99], highway="footway", bicycle="no")
            way(db, 5, [1, 6], highway="footway", bicycle="no")
            way(db, 6, [3, 5], highway="service")
            way(db, 7, [1, 3], building="yes")
            db.execute("INSERT INTO ways VALUES (8, '[98, 97]', '{\"highway\": \"path\"}')")
            reference = AccessGraph(db, (11.002, 48), 501)
            compact(db)
            graph = AccessGraph(db, (11.002, 48), 501)
            self.assertEqual(state(reference), state(graph))
            self.assertEqual({"barrier": "fence"}, graph.nodes[6].tags)
            self.assertNotIn(99, graph.nodes)
            self.assertIn(99, graph.ways[4][0])
            # Like access_way_bounds: no building (7), no way without any node (8).
            self.assertEqual(6, db.execute("SELECT COUNT(*) FROM access_ways").fetchone()[0])

    def test_too_many_ways_is_empty_as_before(self):
        with network() as db, patch.object(endpoint_access, "MAX_WAYS", 2):
            compact(db)
            graph = AccessGraph(db, (11.0001, 48), 501)
            self.assertEqual(({}, {}, {}, {}, set()), state(graph))

    def test_rows_of_one_area_lie_together(self):
        with database() as db:
            for i, lon in ((1, 11), (2, 11.0001), (3, 13), (4, 13.0001), (5, 11.0002), (6, 11.0003)):
                node(db, i, lon)
            way(db, 1, [1, 2], highway="footway")
            way(db, 2, [3, 4], highway="footway")
            way(db, 3, [5, 6], highway="footway")
            compact(db)
            order = [row[0] for row in db.execute("SELECT way_id FROM access_ways ORDER BY id")]
            self.assertEqual(1, abs(order.index(1) - order.index(3)))
            self.assertEqual({1, 2, 3}, set(order))
            ids = {row[0] for row in db.execute(
                "SELECT a.way_id FROM access_way_index b JOIN access_ways a ON a.id=b.id "
                "WHERE b.max_lon>=12.9 AND b.min_lon<=13.1")}
            self.assertEqual({2}, ids)


if __name__ == "__main__":
    unittest.main()
