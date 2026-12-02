"""Issue #54: big-junction guidance must not scale with route length x catalog size."""

import json
import random
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from requests import Response

from test_app import app
from src import big_junctions
from src.big_junctions import LegIndex, crossings

# Raw OSRM response Hauptbahnhof -> Messestadt West (12.3 km), 02.12.2026.
ROUTE = Path(__file__).with_name("fixtures") / "route-hbf-messestadt-20261202.json"


def all_segments(index, ring):
    """The previous behaviour: every route segment against every polygon."""
    return list(range(len(index.lengths)))


class LegIndexTest(unittest.TestCase):
    def test_indexed_crossings_equal_full_crossings(self):
        rng = random.Random(54)
        for case in range(300):
            # Lines with short and very long segments across many grid cells.
            line, point = [], [11.5 + rng.random() * 0.02, 48.1 + rng.random() * 0.02]
            for _ in range(rng.randint(2, 40)):
                step = rng.choice((0.00005, 0.0005, 0.004))
                point = [point[0] + rng.uniform(-step, step), point[1] + rng.uniform(-step, step)]
                line.append(point)
            centre = rng.choice(line)
            ring = [[centre[0] + 0.0004 * dx, centre[1] + 0.0003 * dy]
                    for dx, dy in ((-1, -1), (1, -1.2), (1.1, 1), (-1, 1), (-1, -1))]
            with self.subTest(case=case):
                self.assertEqual(crossings(line, ring), crossings(line, ring, LegIndex(line)))

    def test_hits_are_copies_for_each_movement(self):
        line = [[11.0, 48.0], [11.002, 48.0]]
        ring = [[11.0009, 47.9999], [11.0011, 47.9999], [11.0011, 48.0001], [11.0009, 48.0001], [11.0009, 47.9999]]
        index = LegIndex(line)
        first = index.crossings(ring)
        first[0]["geometrySegmentIndex"] += 7
        first[0]["location"][0] = 0
        self.assertEqual(crossings(line, ring), index.crossings(ring))


class GuidancePerformanceTest(unittest.TestCase):
    def setUp(self):
        self.payload = json.loads(ROUTE.read_text(encoding="utf-8"))

    def guidance(self):
        return big_junctions.add_guidance(self.payload, sequence_guidance=True, instruction_guidance=True)

    def test_long_route_guidance_is_unchanged_by_the_index(self):
        indexed = self.guidance()
        with patch.object(LegIndex, "segments_near", all_segments):
            reference = self.guidance()
        self.assertEqual(reference, indexed)
        self.assertGreaterEqual(len(indexed["routes"][0]["guidance"]["junctions"]), 3)

    def test_work_no_longer_scales_with_route_length_times_catalog(self):
        examined, original = [], LegIndex.segments_near

        def counting(index, ring):
            found = original(index, ring)
            examined.append(len(found))
            return found
        with patch.object(LegIndex, "segments_near", counting):
            self.guidance()
        segments = len(self.payload["routes"][0]["geometry"]["coordinates"]) - 1
        movements = len(big_junctions.approved_movements())
        # Before #54: every segment for every movement near the route's bounding
        # box (~10^5 here). Now: once per polygon, only segments next to it.
        self.assertLess(len(examined), movements / 2)
        self.assertLess(sum(examined), segments)

    def test_long_route_guidance_is_fast(self):
        self.guidance()  # catalog loaded outside the measurement
        started = time.perf_counter()
        self.guidance()
        # 1.06 s before #54 on a developer laptop, ~0.03 s after; generous for CI.
        self.assertLess(time.perf_counter() - started, 0.5)


class ServerTimingTest(unittest.IsolatedAsyncioTestCase):
    async def test_route_api_reports_coordinate_free_timings(self):
        payload = json.loads(ROUTE.read_text(encoding="utf-8"))

        def upstream(url, **kwargs):
            response = Response()
            response.status_code = 200
            response._content = json.dumps(payload).encode()
            response.headers["content-type"] = "application/json"
            return response
        with (patch.object(app, "geo_store", None),
              patch.object(app, "routing_auth_headers", return_value={}),
              patch.object(app, "get", side_effect=upstream),
              patch.object(app, "SLOW_ROUTE_MS", -1),
              self.assertLogs(app.logger, "WARNING") as logs):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app.app),
                                         base_url="http://test") as client:
                response = await client.get(
                    "/route/v1/bike/11.5591,48.1399;11.6755,48.1338?geometries=geojson&overview=full"
                    "&steps=true&junction_guidance=true", headers={"x-junction-guidance-version": "3"})
        self.assertEqual(200, response.status_code)
        self.assertIn("guidance", response.json()["routes"][0])
        timing = response.headers["server-timing"]
        self.assertRegex(timing, r"^routing;dur=\d+, junctions;dur=\d+$")
        self.assertEqual(1, len(logs.output))
        self.assertNotRegex(logs.output[0], r"\d+\.\d{3,}")  # no coordinates in the log


if __name__ == "__main__":
    unittest.main()
