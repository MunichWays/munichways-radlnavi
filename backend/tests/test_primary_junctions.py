"""Primary crossings, including asymmetric arms and consecutive split areas."""
from copy import deepcopy
import json
from pathlib import Path
import unittest

from unittest.mock import patch

from src.big_junctions import add_guidance, catalog, reviewed_arm_topology, validate_catalog

FIXTURES = Path(__file__).parent / 'fixtures/big-junctions'
# K35/K37 were superseded in 2.8.1 by the whole junction K146; their frozen split
# entries keep the consecutive-split-area behaviour tested.
SPLIT = json.loads((FIXTURES / 'batch-06-split-catalog.json').read_text(encoding='utf-8'))['junctions']
SUPERSEDING = 'osm-junction-295156'


def split_catalog():
    value = deepcopy(catalog())
    value['junctions'] = [j for j in value['junctions'] if j['id'] != SUPERSEDING] + deepcopy(SPLIT)
    return value


class PrimaryJunctionTests(unittest.TestCase):
    def test_superseded_split_junctions_left_the_runtime_catalog(self):
        ids = {j['id'] for j in catalog()['junctions']}
        self.assertIn(SUPERSEDING, ids)
        self.assertFalse({j['id'] for j in SPLIT} & ids)

    def test_real_routes_preserve_data_and_match_reviewed_movements(self):
        value = split_catalog()
        validate_catalog(value)
        with patch('src.big_junctions.catalog', return_value=value):
            self._real_routes()

    def _real_routes(self):
        paths = list((FIXTURES / 'batch-06').glob('*.json'))
        self.assertEqual(len(paths), 40)
        positive = right = combined = 0
        for path in paths:
            with self.subTest(route=path.name):
                payload = json.loads(path.read_text(encoding='utf-8'))
                original = deepcopy(payload)
                result = add_guidance(payload)
                if '-right-' in path.name:
                    self.assertIsNone(result)
                    right += 1
                else:
                    self.assertIsNotNone(result)
                    hits = result['routes'][0].pop('guidance')['junctions']
                    if path.name.startswith('combined-'):
                        expected = ['landsberger-trappentreu', 'landsberger-trappentreu-ost']
                        if path.name == 'combined-east-west.json':
                            expected.reverse()
                        self.assertEqual([h['id'] for h in hits], expected)
                        self.assertEqual([h['movement'] for h in hits], ['straight', 'straight'])
                        combined += 1
                    else:
                        self.assertEqual(len(hits), 1)
                        self.assertTrue(path.name.startswith(hits[0]['id'] + '-'))
                        self.assertEqual(hits[0]['movement'], 'left' if '-left-' in path.name else 'straight')
                        positive += 1
                    self.assertEqual(result, original)
                    for mode in ('walking', 'pushing bike'):
                        walking = deepcopy(payload)
                        for leg in walking['routes'][0]['legs']:
                            for step in leg['steps']:
                                step['mode'] = mode
                        self.assertIsNone(add_guidance(walking))
                self.assertEqual(payload, original)
        self.assertEqual((positive, right, combined), (26, 12, 2))

    def test_one_way_arms_require_explicit_lists_and_reject_unavailable_direction(self):
        site = deepcopy(next(j for j in SPLIT if j['id'] == 'landsberger-trappentreu'))
        self.assertEqual(site['armTopology']['gates']['north']['exits'], [])
        self.assertEqual(site['armTopology']['gates']['south']['entries'], [])
        self.assertIsNotNone(reviewed_arm_topology(site))
        for invalid in ({'entries': [], 'exits': []}, {'entries': [[11.534, 48.1403]]},
                        {'entries': [[11.534, 48.1403]], 'exits': None}):
            broken = deepcopy(site)
            broken['armTopology']['gates']['north'] = invalid
            with self.subTest(arm=invalid), self.assertRaises(ValueError):
                reviewed_arm_topology(broken)
        # One real road arm may be reviewed as closed to cycling (K94 motorroad), never two.
        closed = {'entries': [], 'exits': [], 'closedToCycling': True}
        motorroad = deepcopy(site)
        motorroad['armTopology']['gates']['north'] = closed
        self.assertIsNotNone(reviewed_arm_topology(motorroad))
        for extra in (dict(east=closed), dict(north=dict(closed, closedToCycling='yes')),
                      dict(north=dict(closed, entries=[[11.534, 48.1403]]))):
            broken = deepcopy(motorroad)
            broken['armTopology']['gates'].update(deepcopy(extra))
            with self.subTest(closed=extra), self.assertRaises(ValueError):
                reviewed_arm_topology(broken)
        movement = next(m for m in site['movements'] if m['entryArm'] == 'north')
        movement['entryArm'] = 'south'
        value = deepcopy(catalog())
        value['junctions'] = [site]
        with self.assertRaises(ValueError):
            validate_catalog(value)
