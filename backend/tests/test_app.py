import asyncio
import importlib
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch

from starlette.requests import Request


os.environ.setdefault("OSRM_BACKEND_URL", "http://routing:8080")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
app = importlib.import_module("src.app")


class RoutingAuthenticationTest(unittest.TestCase):
    def test_local_routing_does_not_send_authorization(self):
        with patch.object(app, "OSRM_AUTH_AUDIENCE", None):
            self.assertEqual({}, app.routing_auth_headers())

    def test_cloud_routing_uses_identity_token(self):
        with (
            patch.object(app, "OSRM_AUTH_AUDIENCE", "https://routing.example"),
            patch.object(app.id_token, "fetch_id_token", return_value="token") as fetch,
        ):
            self.assertEqual(
                {"Authorization": "Bearer token"}, app.routing_auth_headers()
            )
            fetch.assert_called_once()


class RoutingTimeoutTest(unittest.TestCase):
    def test_routing_timeout_follows_configuration(self):
        # Issue #55: the Bayern services wait longer for a cold routing graph.
        with (
            patch.object(app, "ROUTING_TIMEOUT_SECONDS", 90.0),
            patch.object(app, "get") as get,
            patch.object(app, "routing_auth_headers", return_value={}),
        ):
            app.get_routing_response("http://routing:8080/route", params={})
            app.get_routing_response("http://routing:8080/route", params={}, timeout=5)

        self.assertEqual([90.0, 5], [call.kwargs["timeout"] for call in get.call_args_list])

    def test_routing_timeout_reports_504(self):
        with (
            patch.object(app, "get", side_effect=app.Timeout()),
            patch.object(app, "routing_auth_headers", return_value={}),
            self.assertRaises(app.HTTPException) as raised,
        ):
            app.get_routing_response("http://routing:8080/route", params={})

        self.assertEqual(504, raised.exception.status_code)


class RoutingPerformanceTest(unittest.TestCase):
    """Issue #55: the route itself must come quickly, also on a cold service."""

    def setUp(self):
        app._id_tokens.clear()
        app._last_warmup = None

    def test_identity_token_is_reused(self):
        with (
            patch.object(app, "OSRM_AUTH_AUDIENCE", "https://routing.example"),
            patch.object(app.id_token, "fetch_id_token", return_value="token") as fetch,
        ):
            app.routing_auth_headers()
            app.routing_auth_headers()
        fetch.assert_called_once()

    def test_warm_up_runs_at_most_once_a_minute(self):
        with (
            patch.object(app, "get") as get,
            patch.object(app, "routing_auth_headers", return_value={}),
        ):
            self.assertTrue(app.warm_routing())
            self.assertFalse(app.warm_routing())
        self.assertEqual(len(app.WARMUP_ROUTES), get.call_count)
        self.assertIn(app.WARMUP_ROUTES[0], get.call_args_list[0].args[0])

    def test_bayern_also_warms_the_large_cities(self):
        self.assertEqual((app.MUNICH_WARMUP,),
                         app.warmup_routes(None, "europe/germany/bayern/oberbayern/oberbayern"))
        bayern = app.warmup_routes(None, "europe/germany/bayern")
        self.assertEqual(app.MUNICH_WARMUP, bayern[0])
        self.assertEqual(5, len(bayern))
        self.assertEqual(("1,2;3,4", "5,6;7,8"), app.warmup_routes("1,2;3,4|5,6;7,8", "europe/germany/bayern"))

    def test_every_city_is_warmed_even_if_one_fails(self):
        routes = ("a", "b", "c")
        calls = []

        def fetch(url, **_):
            calls.append(url)
            if url.endswith("/a"):
                raise app.HTTPException(504, "timeout")

        with (
            patch.object(app, "WARMUP_ROUTES", routes),
            patch.object(app, "get_routing_response", side_effect=fetch),
            patch.object(app, "warm_area_later") as warm,
        ):
            self.assertTrue(app.warm_routing())
        self.assertEqual({f"{app.OSRM_BACKEND_URL}/route/v1/bike/{r}" for r in routes}, set(calls))
        self.assertEqual(3, warm.call_count)

    def test_failed_warm_up_is_harmless(self):
        with (
            patch.object(app, "get", side_effect=app.Timeout()),
            patch.object(app, "routing_auth_headers", return_value={}),
        ):
            self.assertTrue(app.warm_routing())

    def test_warmup_endpoint_answers_after_the_warm_up(self):
        # Cloud Run throttles the CPU once the answer is sent.
        with patch.object(app, "warm_routing_and_wait", return_value=True) as warm:
            result = asyncio.run(app.warmup())
        self.assertEqual({"variant": "standard"}, result)
        warm.assert_called_once_with()

    def test_warmup_request_waits_for_the_running_start_warm_up(self):
        started, release = app.Event(), app.Event()

        def slow(_):
            started.set()
            release.wait(5)

        with patch.object(app, "_warm_route", side_effect=slow):
            start = app.Thread(target=app.warm_routing)
            start.start()
            self.assertTrue(started.wait(5))
            waiting = app.Thread(target=app.warm_routing_and_wait)
            waiting.start()
            waiting.join(0.2)
            self.assertTrue(waiting.is_alive())
            release.set()
            waiting.join(5)
            start.join(5)
        self.assertFalse(waiting.is_alive())
        self.assertTrue(app._warmup_done.is_set())

    def test_background_area_warm_up_is_deduplicated_and_bounded(self):
        submitted = []
        with (
            patch.object(app._geo_warmer, "submit", side_effect=lambda *args: submitted.append(args)),
            patch.object(app, "_geo_warm_pending", set()),
        ):
            self.assertTrue(app.warm_area_later("bike", "a", [], {}))
            self.assertFalse(app.warm_area_later("bike", "a", [], {}))
            self.assertTrue(app.warm_area_later("bike", "b", [], {}))
            self.assertTrue(app.warm_area_later("bike", "c", [], {}))
            self.assertFalse(app.warm_area_later("bike", "d", [], {}))
        self.assertEqual(["a", "b", "c"], [args[2] for args in submitted])

    def test_background_area_warm_up_reads_without_routing_requests(self):
        db = Mock()
        with (
            patch.object(app, "get_geo_store", return_value=db),
            patch.object(app, "endpoint_route") as route,
            patch.object(app, "_geo_warm_pending", {"x"}),
        ):
            app._geo_warm_local.__dict__.pop("db", None)
            app._warm_area("bike", "x", [], {"code": "Ok"})
            self.assertEqual(set(), app._geo_warm_pending)
        self.assertIs(db, route.call_args.args[0])
        fetch = route.call_args.args[5]
        self.assertEqual(503, fetch("11,48;12,48", []).status_code)
        app._geo_warm_local.__dict__.pop("db", None)

    def test_slow_endpoint_access_answers_the_plain_route(self):
        import sqlite3
        db = sqlite3.connect(":memory:")
        db.execute("CREATE TABLE t (x)")
        db.executemany("INSERT INTO t VALUES (?)", [(i,) for i in range(1000)])
        plain = Mock(status_code=200)
        plain.json.return_value = {"code": "Ok", "routes": []}

        def slow_endpoint_route(store, *args):
            # A cross join long enough to exceed the budget.
            store.execute("SELECT count(*) FROM t a, t b, t c").fetchone()
            return {"code": "Ok", "routes": ["walked"]}

        with (
            patch.object(app, "geo_store", db),
            patch.object(app, "ENDPOINT_BUDGET_SECONDS", 0.2),
            patch.object(app, "get_routing_response", return_value=plain),
            patch.object(app, "endpoint_route", side_effect=slow_endpoint_route),
            patch.object(app, "warm_area_later") as warm,
        ):
            started = app.perf_counter()
            response = app._get_endpoint_routing_response("bike", "11.5,48.1;11.6,48.2", {})
            elapsed = app.perf_counter() - started
        self.assertIs(plain, response)
        self.assertLess(elapsed, 2)
        # The area is read completely in the background for the next route.
        warm.assert_called_once_with("bike", "11.5,48.1;11.6,48.2", [], {"code": "Ok", "routes": []})
        # The budget handler is removed again for other geo.db users.
        self.assertEqual(1000, db.execute("SELECT count(*) FROM t").fetchone()[0])


class RouteTest(unittest.TestCase):
    def test_osrm_proxy_preserves_path_query_response_and_error_status(self):
        response = Mock()
        response.status_code = 400
        response.content = b'{"code":"InvalidOptions"}'
        response.headers = {"content-type": "application/json"}
        request = Request(
            {
                "type": "http",
                "method": "GET",
                "path": "/route/v1/bike/coordinates",
                "query_string": (
                    b"alternatives=false&steps=true&exclude=ferry&exclude=motorway"
                ),
                "headers": [],
            }
        )

        with (
            patch.object(app, "get", return_value=response) as get,
            patch.object(
                app,
                "routing_auth_headers",
                return_value={"Authorization": "Bearer token"},
            ),
        ):
            result = asyncio.run(
                app.osrm_route_proxy(
                    request,
                    "bike",
                    "11.5,48.1;11.55,48.15;11.6,48.2",
                )
            )

        self.assertEqual(400, result.status_code)
        self.assertEqual(b'{"code":"InvalidOptions"}', result.body)
        self.assertEqual("application/json", result.headers["content-type"])
        get.assert_called_once_with(
            "http://routing:8080/route/v1/bike/" "11.5,48.1;11.55,48.15;11.6,48.2",
            params=[
                ("alternatives", "false"),
                ("steps", "true"),
                ("exclude", "ferry"),
                ("exclude", "motorway"),
            ],
            headers={"Authorization": "Bearer token"},
            timeout=30,
        )


class VersionTest(unittest.TestCase):
    def test_version_reports_backend_routing_and_osrm_builds(self):
        with (
            patch.object(app, "APP_VERSION", "backend-commit"),
            patch.object(app, "APP_COMMIT", "abcdef123456"),
            patch.object(app, "ROUTING_VERSION", "routing-commit"),
            patch.object(app, "ROUTING_COMMIT", "123456abcdef"),
            patch.object(app, "OSRM_VERSION", "26.6.5"),
        ):
            self.assertEqual(
                {
                    "backend": "backend-commit",
                    "backendCommit": "abcdef123456",
                    "routing": "routing-commit",
                    "routingCommit": "123456abcdef",
                    "osrm": "26.6.5",
                },
                asyncio.run(app.version()),
            )


class RouteForwardingTest(unittest.TestCase):
    def test_internal_annotations_are_filtered_for_success_and_failure(self):
        for query, expected in (
            (b"annotations=nodes&comfort=true", {"nodes": [1, 2]}),
            (b"annotations=duration&comfort=true", {"duration": [2.0]}),
            (
                b"annotations=true&comfort=true",
                {"nodes": [1, 2], "distance": [12.0], "duration": [2.0]},
            ),
        ):
            for failed in (False, True):
                with self.subTest(query=query, failed=failed):
                    payload = {
                        "code": "Ok",
                        "routes": [
                            {
                                "distance": 12.0,
                                "duration": 2.0,
                                "geometry": "unchanged",
                                "legs": [
                                    {
                                        "distance": 12.0,
                                        "steps": [{"maneuver": {"type": "arrive"}}],
                                        "annotation": {
                                            "nodes": [1, 2],
                                            "distance": [12.0],
                                            "duration": [2.0],
                                        },
                                    }
                                ],
                            }
                        ],
                    }
                    response = Mock(
                        status_code=200,
                        headers={"content-type": "application/json"},
                        content=json.dumps(payload).encode(),
                    )
                    response.json.return_value = payload
                    request = Request(
                        {
                            "type": "http",
                            "method": "GET",
                            "path": "/route/v1/bike/test",
                            "query_string": query,
                            "headers": [],
                        }
                    )
                    with (
                        patch.object(app, "get", return_value=response),
                        patch.object(app, "routing_auth_headers", return_value={}),
                        patch.object(
                            app,
                            "analyze_route",
                            return_value={"comfort": {}, "analysis": {}},
                            side_effect=(
                                ValueError("bad annotations") if failed else None
                            ),
                        ),
                        patch.object(app.logger, "exception"),
                    ):
                        result = asyncio.run(
                            app.osrm_route_proxy(request, "bike", "test")
                        )
                    route = json.loads(result.body)["routes"][0]
                    self.assertEqual(expected, route["legs"][0]["annotation"])
                    self.assertEqual("unchanged", route["geometry"])
                    self.assertEqual(12.0, route["distance"])
                    self.assertEqual(
                        [{"maneuver": {"type": "arrive"}}], route["legs"][0]["steps"]
                    )
                    self.assertEqual(not failed, "comfort" in route)

    def test_plain_proxy_has_no_analysis_work(self):
        response = Mock(status_code=200, headers={}, content=b'{"code":"Ok"}')
        request = Request(
            {
                "type": "http",
                "method": "GET",
                "path": "/route/v1/bike/test",
                "query_string": b"steps=true&annotations=nodes",
                "headers": [],
            }
        )
        with (
            patch.object(app, "get", return_value=response),
            patch.object(app, "routing_auth_headers", return_value={}),
            patch.object(app, "analyze_route") as analyze,
        ):
            result = asyncio.run(app.osrm_route_proxy(request, "bike", "test"))
        self.assertEqual(response.content, result.body)
        response.json.assert_not_called()
        analyze.assert_not_called()

    def test_route_forwards_coordinates_and_osrm_options(self):
        response = Mock()
        response.status_code = 200
        response.json.return_value = {
            "routes": [
                {
                    "legs": [{"annotation": {"nodes": []}, "steps": []}],
                    "geometry": {"type": "LineString", "coordinates": []},
                    "duration": 12,
                    "distance": 34,
                }
            ]
        }

        with (
            patch.object(app, "get", return_value=response) as get,
            patch.object(app, "routing_auth_headers", return_value={}),
        ):
            result = asyncio.run(app.route(48.1, 11.5, 48.2, 11.6))

        self.assertTrue(result["ok"])
        self.assertEqual([{"nodes": []}], result["route"]["analysis_legs"])
        get.assert_called_once_with(
            "http://routing:8080/route/v1/bike/11.5,48.1;11.6,48.2",
            params={
                "overview": "full",
                "alternatives": "true",
                "steps": "true",
                "geometries": "geojson",
                "annotations": "true",
            },
            headers={},
            timeout=30,
        )

    def test_comfort_option_enriches_route_without_exposing_internal_nodes(self):
        payload = {
            "code": "Ok",
            "routes": [
                {
                    "distance": 100,
                    "legs": [
                        {"annotation": {"nodes": [1, 2, 3]}, "steps": []},
                        {"annotation": {"nodes": [3, 4]}, "steps": []},
                    ],
                }
            ],
        }
        response = Mock(
            status_code=200,
            content=json.dumps(payload).encode(),
            headers={"content-type": "application/json"},
        )
        response.json.return_value = payload
        request = Request(
            {
                "type": "http",
                "method": "GET",
                "path": "/route/v1/bike/coordinates",
                "query_string": b"steps=true&annotations=false&comfort=true",
                "headers": [],
            }
        )
        comfort = {
            "index": 80,
            "coverage": 90,
            "sufficientCoverage": True,
            "distribution": {
                "black": 0,
                "red": 10,
                "yellow": 20,
                "green": 60,
                "unrated": 10,
            },
        }

        with (
            patch.object(app, "get", return_value=response) as get,
            patch.object(app, "routing_auth_headers", return_value={}),
            patch.object(
                app, "analyze_route", return_value={"comfort": comfort, "analysis": {}}
            ) as calculate,
        ):
            result = asyncio.run(app.osrm_route_proxy(request, "bike", "coordinates"))

        body = json.loads(result.body)
        self.assertEqual(comfort, body["routes"][0]["comfort"])
        self.assertNotIn("annotation", body["routes"][0]["legs"][0])
        calculate.assert_called_once_with(
            [app.AnalysisLeg(nodes=[1, 2, 3]), app.AnalysisLeg(nodes=[3, 4])]
        )
        get.assert_called_once_with(
            "http://routing:8080/route/v1/bike/coordinates",
            params=[("steps", "true"), ("annotations", "distance,nodes")],
            headers={},
            timeout=30,
        )

    def test_comfort_failure_does_not_break_valid_route(self):
        payload = {
            "code": "Ok",
            "routes": [{"legs": [{"annotation": {"nodes": [1, 2]}}]}],
        }
        content = json.dumps(payload).encode()
        response = Mock(
            status_code=200,
            content=content,
            headers={"content-type": "application/json"},
        )
        response.json.return_value = payload
        request = Request(
            {
                "type": "http",
                "method": "GET",
                "path": "/route/v1/bike/coordinates",
                "query_string": b"comfort=true",
                "headers": [],
            }
        )

        with self.assertLogs(app.logger, level="ERROR") as logs:
            with (
                patch.object(app, "get", return_value=response),
                patch.object(app, "routing_auth_headers", return_value={}),
                patch.object(
                    app,
                    "analyze_route",
                    side_effect=RuntimeError("analysis unavailable"),
                ),
            ):
                result = asyncio.run(
                    app.osrm_route_proxy(request, "bike", "coordinates")
                )

        self.assertEqual(200, result.status_code)
        self.assertEqual(
            {"code": "Ok", "routes": [{"legs": [{}]}]}, json.loads(result.body)
        )
        self.assertIn("Could not add comfort information", logs.output[0])


class ComfortIndexTest(unittest.TestCase):
    @staticmethod
    def distribution(**distances):
        return {
            bicycle_class: app.TagInfo(distance=distance)
            for bicycle_class, distance in distances.items()
        }

    def test_calculates_weighted_index_coverage_and_distribution(self):
        result = app.calculate_comfort_index(
            self.distribution(**{"-2": 10, "-1": 20, "1": 30, "2": 40})
        )

        self.assertEqual(68, result["index"])
        self.assertEqual(100, result["coverage"])
        self.assertTrue(result["sufficientCoverage"])
        self.assertEqual(
            {"black": 10, "red": 20, "yellow": 30, "green": 40, "unrated": 0},
            result["distribution"],
        )

    def test_excludes_unrated_distance_and_hides_index_below_threshold(self):
        result = app.calculate_comfort_index(
            self.distribution(**{"2": 69, "0": 10, "unknown": 20, "unexpected": 1})
        )

        self.assertIsNone(result["index"])
        self.assertEqual(69, result["coverage"])
        self.assertFalse(result["sufficientCoverage"])
        self.assertEqual(31, result["distribution"]["unrated"])

    def test_returns_index_at_exact_coverage_threshold(self):
        result = app.calculate_comfort_index(
            self.distribution(**{"1": 70, "unknown": 30})
        )

        self.assertEqual(70, result["index"])
        self.assertEqual(70, result["coverage"])
        self.assertTrue(result["sufficientCoverage"])

    def test_handles_empty_distribution(self):
        result = app.calculate_comfort_index({})

        self.assertIsNone(result["index"])
        self.assertEqual(0, result["coverage"])
        self.assertFalse(result["sufficientCoverage"])
        self.assertEqual(
            {"black": 0, "red": 0, "yellow": 0, "green": 0, "unrated": 0},
            result["distribution"],
        )

    def test_rounded_distribution_always_sums_to_one_hundred(self):
        result = app.calculate_comfort_index(
            self.distribution(**{"-2": 1, "-1": 1, "1": 1})
        )

        self.assertEqual(100, sum(result["distribution"].values()))


class TagDistributionComfortTest(unittest.TestCase):
    def test_response_includes_backend_calculated_comfort(self):
        nodes = {
            1: app.Node(1, 48.1, 11.5, {}),
            2: app.Node(2, 48.101, 11.501, {}),
        }
        ways = {
            10: app.Way(
                10,
                [1, 2],
                {
                    "highway": "residential",
                    "class:bicycle": "2",
                    "surface": "asphalt",
                    "lit": "yes",
                },
            )
        }

        with (
            patch.object(app, "geo_store", Mock()),
            patch.object(app, "retrieve_nodes_by_id", return_value=nodes),
            patch.object(app, "retrieve_ways_by_node_ids", return_value=ways),
            patch.object(
                app.distance,
                "geodesic",
                return_value=Mock(measure=Mock(return_value=0.1)),
            ) as calculate_distance,
        ):
            result = asyncio.run(app.tag_distribution(app.NodeList(node_ids=[1, 2])))

        self.assertTrue(result["ok"])
        self.assertEqual(100, result["comfort"]["index"])
        self.assertEqual(100, result["comfort"]["coverage"])
        self.assertEqual(100, result["comfort"]["distribution"]["green"])
        calculate_distance.assert_called_once()


if __name__ == "__main__":
    unittest.main()
