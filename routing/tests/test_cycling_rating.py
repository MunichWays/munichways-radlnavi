"""Run the production Lua rating (Universalformel, #57) against its cases."""

import json
from pathlib import Path
import unittest

from lupa import LuaRuntime


ROOT = Path(__file__).resolve().parent


def load_module():
    lua = LuaRuntime(unpack_returned_tuples=True)
    module = lua.execute((ROOT.parent / "cycling_rating.lua").read_text(encoding="utf-8"))
    make_way = lua.eval(
        "function(tags) return {get_value_by_key=function(self,key) "
        "return tags[key] end} end"
    )
    return lua, module, make_way


class CyclingRatingTest(unittest.TestCase):
    def setUp(self):
        self.lua, self.module, self.make_way = load_module()

    def rate(self, tags, options=None):
        way = self.make_way(self.lua.table_from(tags))
        return self.module.rate(way, self.lua.table_from(options or {}))

    def test_cases(self):
        cases = json.loads((ROOT / "cycling-rating-cases.json").read_text(encoding="utf-8"))
        self.assertEqual(len({case["id"] for case in cases}), len(cases))
        for case in cases:
            with self.subTest(case=case["id"]):
                result = self.rate(case["tags"], case.get("options"))
                self.assertEqual(case["rating"], result.rating, result.reason)
                if "source" in case:
                    self.assertEqual(case["source"], result.source)

    def test_zero_never_occurs(self):
        for highway in ("cycleway", "residential", "primary", "track", "path"):
            for surface in ("asphalt", "sett", "gravel", None):
                tags = {"highway": highway}
                if surface:
                    tags["surface"] = surface
                with self.subTest(highway=highway, surface=surface):
                    self.assertNotEqual(0, self.rate(tags).rating)

    def test_context_flags_from_the_build(self):
        expected = {
            None: {},
            "": {"tram": False, "bus_route": False, "crossing_main_road": False},
            "M": {"sidepath": "major", "tram": False, "bus_route": False, "crossing_main_road": False},
            "m": {"sidepath": "minor", "tram": False, "bus_route": False, "crossing_main_road": False},
            "Mm": {"sidepath": "major", "tram": False, "bus_route": False, "crossing_main_road": False},
            "TB": {"tram": True, "bus_route": True, "crossing_main_road": False},
            "X": {"tram": False, "bus_route": False, "crossing_main_road": True},
        }
        for flags, options in expected.items():
            with self.subTest(flags=flags):
                table = self.module.context_options(flags)
                self.assertEqual(options, dict(table.items()))

    def test_reason_lists_base_and_steps(self):
        result = self.rate(
            {"highway": "path", "segregated": "yes", "oneway": "yes",
             "cycleway:width": "2.5", "smoothness": "excellent"}, {"sidepath": "major"})
        self.assertEqual(
            "sidepath of main road -1 | smoothness=excellent +1 | cycleway:width=2.5 +1",
            result.reason)
        result = self.rate({"highway": "cycleway", "smoothness": "bad"}, {"sidepath": "major"})
        self.assertEqual(
            "sidepath of main road -1 | smoothness=bad -2 | sidepath at least red", result.reason)

    def test_class_bicycle_mapping_matches_tile_colours(self):
        expected = {"-3": -2, "-2": -2, "-1": -1, "1": 1, "2": 2, "3": 2,
                    "0": None, "x": None, "1.5": None, "4": None}
        for value, rating in expected.items():
            with self.subTest(value=value):
                self.assertEqual(rating, self.module.from_class_bicycle(value))


if __name__ == "__main__":
    unittest.main()
