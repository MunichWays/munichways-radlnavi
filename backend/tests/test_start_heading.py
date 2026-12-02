"""Issue #51: recalculations start in the travel direction (OSRM `bearings`)."""

import json
import unittest
from unittest.mock import patch

import httpx
from fastapi import HTTPException
from requests import Response

from test_app import app
from test_endpoint_access import database, node, way
from src.endpoint_access import AccessGraph, deviation
from src.endpoint_routes import endpoint_route, start_heading


def corridor():
    """Footway 10-11-12 between a western (9-10) and an eastern (12-13) cycleway."""
    db = database()
    for i, lon in ((9, 10.999), (10, 11.0), (11, 11.001), (12, 11.002), (13, 11.003)):
        node(db, i, lon)
    way(db, 1, [10, 11, 12], highway="footway", bicycle="no")
    way(db, 2, [9, 10], highway="cycleway")
    way(db, 3, [12, 13], highway="cycleway")
    return db


START = (11.0008, 48)


class HeadingParsingTest(unittest.TestCase):
    def test_only_a_valid_first_entry_is_a_start_heading(self):
        self.assertEqual((270, 45), start_heading([("bearings", "270,45;")]))
        self.assertEqual((0, 30), start_heading({"bearings": "360,30;90,10"}))
        for params in ([], [("bearings", ";90,45")], [("bearings", "abc;")],
                       [("bearings", "90;")], [("bearings", "400,45;")],
                       [("bearings", "90,200;")], [("bearings", "90,45,1;")]):
            with self.subTest(params=params):
                self.assertIsNone(start_heading(params))

    def test_deviation_wraps_around_north(self):
        self.assertEqual(20, deviation(350, 10))
        self.assertEqual(180, deviation(90, 270))
        self.assertEqual(0, deviation(0, 360))


class HeadingAccessGraphTest(unittest.TestCase):
    def exits(self, heading):
        with corridor() as db:
            graph = AccessGraph(db, START, 501)
            return sorted(c.nodes[-1] for c in graph.connections(START, heading=heading))

    def test_heading_selects_the_footway_direction(self):
        self.assertEqual([10, 12], self.exits(None))
        self.assertEqual([12], self.exits((90, 45)))
        self.assertEqual([10], self.exits((270, 45)))

    def test_without_a_matching_direction_all_directions_remain(self):
        self.assertEqual([10, 12], self.exits((0, 45)))

    def test_one_way_footway_against_the_heading_is_still_usable(self):
        with corridor() as db:
            db.execute("UPDATE ways SET tags=? WHERE id=1", (json.dumps({
                "highway": "footway", "bicycle": "no", "oneway:foot": "-1"}),))
            graph = AccessGraph(db, START, 501)
            self.assertEqual([10], [c.nodes[-1] for c in graph.connections(START, heading=(90, 45))])

    def test_heading_never_applies_to_the_destination(self):
        with corridor() as db:
            graph = AccessGraph(db, START, 501)
            self.assertEqual([10, 12], sorted(c.nodes[0] for c in graph.connections(
                START, incoming=True, heading=(90, 45))))

    def test_wholly_walked_route_leaves_in_the_travel_direction(self):
        with database() as db:
            node(db, 1, 11)
            node(db, 2, 11.001)
            way(db, 1, [1, 2], highway="footway", bicycle="no")
            graph = AccessGraph(db, (11.0005, 48), 501)
            ahead = graph.walking_route((11.0005, 48), (11.0008, 48), (90, 45))
            self.assertEqual(1, len(ahead.edges))
            behind = graph.walking_route((11.0005, 48), (11.0008, 48), (270, 45))
            self.assertEqual(1, behind.nodes[1])
            self.assertGreater(behind.distance, 70)


def core_from(points, query):
    """A bicycle core from the walked exit (node 10 or 12) east to node 13."""
    start = [float(v) for v in points.split(";")[0].split(",")]
    exit_node = {11.0: 10, 11.002: 12}[round(start[0], 6)]
    length = 74.4 * (11.003 - start[0]) * 1000
    end = [11.003, 48.0]
    payload = {"code": "Ok", "waypoints": [{"location": start, "distance": 0},
        {"location": end, "distance": 0}], "routes": [{
        "geometry": {"type": "LineString", "coordinates": [start, end]},
        "distance": length, "duration": length, "weight": length,
        "weight_name": "cyclability", "legs": [{
            "distance": length, "duration": length, "weight": length, "summary": "",
            "annotation": {"nodes": [exit_node, 13], "distance": [length],
                "duration": [length], "weight": [length], "speed": [4],
                "datasources": [0]},
            "steps": [{"name": "", "mode": "cycling", "distance": length,
                "duration": length, "weight": length, "intersections": [],
                "maneuver": {"type": "depart", "location": start, "bearing_after": 90},
                "geometry": {"type": "LineString", "coordinates": [start, end]}},
                {"name": "", "mode": "cycling", "distance": 0, "duration": 0, "weight": 0,
                 "intersections": [], "maneuver": {"type": "arrive", "location": end},
                 "geometry": {"type": "LineString", "coordinates": [end, end]}}]}]}]}
    return type("Fetched", (), {"status_code": 200, "json": lambda self: payload})()


class HeadingEndpointRouteTest(unittest.TestCase):
    def depart(self, bearings=None):
        calls = []

        def fetch(points, query):
            calls.append(dict(query))
            return core_from(points, query)
        params = [("geometries", "geojson"), ("steps", "true"), ("annotations", "true")]
        if bearings:
            params.append(("bearings", bearings))
        with corridor() as db:
            payload = endpoint_route(db, "bike", "11.0008,48;11.003,48", params,
                {"code": "NoSegment"}, fetch, "standard")
        step = payload["routes"][0]["legs"][0]["steps"][0]
        return step["mode"], step["maneuver"]["bearing_after"], calls

    def test_walked_start_follows_the_heading_and_core_has_no_start_bearing(self):
        self.assertEqual(("pushing bike", 90), self.depart()[:2])
        mode, heading, calls = self.depart("270,45;")
        self.assertEqual(("pushing bike", 270), (mode, heading))
        self.assertTrue(all(call["bearings"] == ";" for call in calls))
        self.assertEqual(("pushing bike", 90), self.depart("90,45;")[:2])


def routing_response(*, code="Ok", duration=100, depart=90, status=200, later=()):
    """`later`: further (distance before it, type, modifier) maneuvers after depart."""
    response = Response()
    response.status_code = status
    payload = {"code": code}
    if code == "Ok":
        steps = [{"distance": 0, "maneuver": {"type": "depart", "bearing_after": depart}}]
        for distance, kind, modifier in later:
            steps[-1]["distance"] = distance
            steps.append({"distance": 0, "maneuver": {"type": kind, "modifier": modifier}})
        payload["routes"] = [{"duration": duration, "geometry": {"type": "LineString",
            "coordinates": [[11, 48], [11.001, 48]]},
            "legs": [{"steps": steps}]}]
        payload["waypoints"] = [{"location": [11, 48]}, {"location": [11.001, 48]}]
    response._content = json.dumps(payload).encode()
    response.headers["content-type"] = "application/json"
    return response


class HeadingSelectionTest(unittest.TestCase):
    def select(self, params, free, restricted=None):
        calls = []

        def fetch(profile, coordinates, query):
            calls.append(list(query.items()) if isinstance(query, dict) else list(query))
            if len(calls) == 1:
                return free
            if isinstance(restricted, Exception):
                raise restricted
            return restricted
        with patch.object(app, "_get_endpoint_routing_response", side_effect=fetch):
            result = app.get_endpoint_routing_response("bike", "11,48;11.01,48", params)
        return result, calls

    def test_route_already_leaving_along_the_heading_needs_one_query(self):
        free = routing_response(depart=100)
        result, calls = self.select([("steps", "true"), ("bearings", "90,45;")], free)
        self.assertIs(free, result)
        self.assertEqual([[("steps", "true")]], calls)

    def test_route_against_the_heading_is_replaced_by_one_along_it(self):
        free = routing_response(depart=270)
        along = routing_response(duration=150, depart=90)
        result, calls = self.select([("bearings", "90,45;")], free, along)
        self.assertIs(along, result)
        self.assertEqual([], calls[0])
        self.assertEqual([("bearings", "90,45;"), ("radiuses", "25;unlimited")], calls[1])

    def test_route_along_the_heading_is_used_only_when_not_clearly_longer(self):
        for duration, chosen in ((160, "along"), (161, "free")):
            with self.subTest(duration=duration):
                free = routing_response(depart=270)
                along = routing_response(duration=duration, depart=90)
                result, _ = self.select([("bearings", "90,45;")], free, along)
                self.assertIs({"along": along, "free": free}[chosen], result)
        free = routing_response(duration=1000, depart=270)
        along = routing_response(duration=1200, depart=90)
        self.assertIs(along, self.select([("bearings", "90,45;")], free, along)[0])

    def test_no_way_along_the_heading_answers_as_without_bearings(self):
        for restricted in (routing_response(code="NoSegment", status=400),
                           routing_response(code="NoRoute", status=400),
                           HTTPException(504, "Routing timed out")):
            with self.subTest(restricted=restricted):
                free = routing_response(depart=270)
                self.assertIs(free, self.select([("bearings", "90,45;")], free, restricted)[0])

    def test_heading_route_must_actually_leave_along_the_heading(self):
        # Augustenstraße live: a short E-W edge matched 90° within 25 m, but the
        # route still left southwards (204°) with two extra turns.
        free = routing_response(depart=203)
        snapped_aside = routing_response(duration=110, depart=204)
        self.assertIs(free, self.select([("bearings", "90,45;")], free, snapped_aside)[0])

    def test_heading_route_turning_around_right_after_the_start_is_not_used(self):
        # #53, 01.12. 08:15 below Hackerbrücke: right into Bernhard-Wicki-Straße
        # after 13 m, around its turning loop (continue/uturn) after 36 m.
        free = routing_response(depart=6)
        hidden_turn = routing_response(duration=95, depart=186, later=(
            (13, "turn", "right"), (23, "continue", "uturn"), (39, "turn", "right")))
        self.assertIs(free, self.select([("bearings", "180,45;")], free, hidden_turn)[0])

    def test_turning_around_later_on_the_route_is_kept(self):
        free = routing_response(depart=6)
        along = routing_response(depart=186, later=((100, "turn", "right"), (60, "continue", "uturn")))
        self.assertIs(along, self.select([("bearings", "180,45;")], free, along)[0])

    def test_slow_first_pass_skips_the_heading_pass(self):
        free = routing_response(depart=6)
        along = routing_response(depart=186)
        with patch.object(app, "HEADING_SECOND_PASS_BUDGET_MS", -1):
            result, calls = self.select([("bearings", "180,45;")], free, along)
        self.assertIs(free, result)
        self.assertEqual(1, len(calls))
        # Without a usable free route the heading pass still runs.
        failed = routing_response(code="NoRoute", status=400)
        with patch.object(app, "HEADING_SECOND_PASS_BUDGET_MS", -1):
            self.assertIs(along, self.select([("bearings", "180,45;")], failed, along)[0])

    def test_failed_free_route_keeps_even_an_early_turn(self):
        free = routing_response(code="NoRoute", status=400)
        along = routing_response(depart=186, later=((20, "continue", "uturn"),))
        self.assertIs(along, self.select([("bearings", "180,45;")], free, along)[0])

    def test_failed_free_route_may_still_use_the_heading(self):
        free = routing_response(code="NoRoute", status=400)
        along = routing_response(depart=90)
        self.assertIs(along, self.select([("bearings", "90,45;")], free, along)[0])

    def test_caller_radiuses_and_further_bearings_are_kept(self):
        free = routing_response(depart=270)
        along = routing_response(depart=90)
        _, calls = self.select({"bearings": "90,45;180,20", "radiuses": "10;5"}, free, along)
        self.assertEqual([("radiuses", "10;5"), ("bearings", ";180,20")], calls[0])
        self.assertEqual([("bearings", "90,45;180,20"), ("radiuses", "10;5")], calls[1])

    def test_without_a_valid_start_heading_the_request_is_unchanged(self):
        for params in ([("steps", "true")], [("bearings", ";90,45")], [("bearings", "abc;")]):
            with self.subTest(params=params):
                free = routing_response(depart=270)
                result, calls = self.select(params, free)
                self.assertIs(free, result)
                self.assertEqual([params], calls)


class HeadingApiTest(unittest.IsolatedAsyncioTestCase):
    async def test_osrm_api_starts_recalculation_in_travel_direction(self):
        def upstream(url, *, params, **kwargs):
            options = dict(params)
            return routing_response(depart=90 if options.get("bearings") else 270,
                                    duration=120 if options.get("bearings") else 100)
        with (patch.object(app, "geo_store", None),
              patch.object(app, "routing_auth_headers", return_value={}),
              patch.object(app, "get", side_effect=upstream) as get):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app.app),
                                         base_url="http://test") as client:
                response = await client.get(
                    "/route/v1/bike/11,48;11.01,48?steps=true&bearings=90,45;")
                self.assertEqual(200, response.status_code)
                self.assertEqual(90, response.json()["routes"][0]["legs"][0]["steps"][0]
                                 ["maneuver"]["bearing_after"])
                self.assertEqual(2, get.call_count)
                unchanged = await client.get("/route/v1/bike/11,48;11.01,48?steps=true")
                self.assertEqual(270, unchanged.json()["routes"][0]["legs"][0]["steps"][0]
                                 ["maneuver"]["bearing_after"])


if __name__ == "__main__":
    unittest.main()
