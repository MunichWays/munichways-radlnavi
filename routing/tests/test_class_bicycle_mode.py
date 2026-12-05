"""RADLNAVI_CLASS_BICYCLE switch for #57 comparison builds, through bike.lua."""

from pathlib import Path
import unittest

from lupa import LuaError, LuaRuntime


ROOT = Path(__file__).resolve().parents[1]


def load_bike(mode):
    lua = LuaRuntime(unpack_returned_tuples=True)
    lua.globals().routing_root = ROOT.as_posix()
    lua.globals().test_mode = mode
    lua.execute("""
        package.path = routing_root .. '/?.lua;' .. package.path
        for _, name in ipairs({'lib/set', 'lib/sequence', 'lib/way_handlers',
                               'lib/maxspeed', 'lib/access'}) do
            package.preload[name] = function() return {} end
        end
        package.preload['secret_tips'] = function() return {} end
        context_loaded = false
        package.preload['cycling_context'] = function()
            context_loaded = true
            return {[42] = 'M', [43] = 'm', [44] = 'B', [45] = 'T'}
        end
        os.getenv = function(key)
            if key == 'RADLNAVI_CLASS_BICYCLE' then return test_mode end
        end
        function make_way(tags, id)
            return {get_value_by_key=function(self, key) return tags[key] end,
                    id=function(self) return id or 1 end}
        end
    """)
    return lua, lua.eval("require('bike')")[0]


class ClassBicycleModeTest(unittest.TestCase):
    def penalties(self, mode, cases):
        lua, bike = load_bike(mode)
        for tags, expected, *way_id in cases:
            with self.subTest(mode=mode, tags=tags, way_id=way_id):
                way = lua.globals().make_way(lua.table_from(tags), *way_id)
                self.assertAlmostEqual(expected, bike.munichways_rating_penalty(way))

    def test_default_is_production_class_bicycle(self):
        cases = [
            ({'highway': 'primary', 'class:bicycle': '-3'}, 0),
            ({'highway': 'primary', 'class:bicycle': '-2'}, 0.25),
            ({'highway': 'primary', 'class:bicycle': '-1'}, 0.45),
            ({'highway': 'primary', 'class:bicycle': '1'}, 0.8),
            ({'highway': 'primary', 'class:bicycle': '2'}, 1),
            ({'highway': 'primary', 'class:bicycle': '3'}, 1.2),
            ({'highway': 'primary', 'class:bicycle': '0'}, 0.55),
            ({'highway': 'cycleway'}, 0.55),
        ]
        for mode in (None, '', 'use'):
            self.penalties(mode, cases)

    def test_ignore_rates_every_way_alike(self):
        self.penalties('ignore', [
            ({'highway': 'primary', 'class:bicycle': '-3'}, 0.55),
            ({'highway': 'cycleway', 'class:bicycle': '2'}, 0.55),
            ({'highway': 'residential'}, 0.55),
        ])

    def test_formula_replaces_class_bicycle(self):
        self.penalties('formula', [
            ({'highway': 'primary', 'class:bicycle': '2'}, 0.25),
            ({'highway': 'secondary', 'cycleway:both': 'lane'}, 0.45),
            ({'highway': 'residential', 'surface': 'asphalt'}, 0.8),
            ({'highway': 'residential', 'surface': 'sett'}, 0.45),
            ({'highway': 'cycleway', 'class:bicycle': '-2'}, 1),
            ({'highway': 'primary', 'cycleway:both': 'separate'}, 0.55),
            ({'highway': 'footway'}, 0.55),
            ({'highway': 'cycleway', 'width': '3'}, 1),
            ({'highway': 'cycleway', 'width': '3'}, 0.8, 42),
            ({'highway': 'cycleway'}, 0.45, 42),
            ({'highway': 'cycleway'}, 0.8, 43),
            ({'highway': 'residential', 'maxspeed': '50'}, 0.8),
            ({'highway': 'residential', 'maxspeed': '50'}, 0.45, 44),
            ({'highway': 'residential'}, 0.45, 45),
        ])

    def test_only_formula_loads_the_context(self):
        for mode, loaded in (('use', False), ('ignore', False), ('formula', True)):
            with self.subTest(mode=mode):
                lua, _bike = load_bike(mode)
                self.assertEqual(loaded, lua.globals().context_loaded)

    def test_unknown_mode_fails_the_build(self):
        with self.assertRaises(LuaError):
            load_bike('formel')

    def test_all_profiles_use_the_bike_switch(self):
        lua, bike = load_bike('formula')
        for name in ('direct', 'discovery'):
            with self.subTest(profile=name):
                lua.globals().test_profile = name
                lua.eval("require(test_profile)")
        self.assertEqual('formula', bike.class_bicycle_mode)


if __name__ == '__main__':
    unittest.main()
