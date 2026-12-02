"""K24 two-way cycle path rule for app-checked junctions (synthetic geometry)."""
import math
import unittest

import verify_munich_project  # noqa: F401  (sets up the junction_review import path)
import two_way_guidance as tw
from verify_munich_project import two_way_distinct

ORIGIN = [11.5, 48.1]
SCALE = 111320 * math.cos(math.radians(ORIGIN[1]))


def at(east, north):
    return [ORIGIN[0] + east / SCALE, ORIGIN[1] + north / 111320]


def site(road_tags, path_tags=None, east=-8):
    """Exit heading north on a path `east` metres beside a northbound-drawn road."""
    path_tags = path_tags or dict(highway='cycleway')
    return dict(
        ways=[dict(id=1, tags=road_tags, coordinates=[at(0, -40), at(0, 80)]),
              dict(id=2, tags=path_tags, coordinates=[at(east, 10), at(east, 80)])],
        gates=[dict(label='Exit-1', kind='exit', location=at(east, 30), forward=[0, 1], osmWayId=2)])


class TwoWayRuleTests(unittest.TestCase):
    def test_left_two_way_path_beside_two_way_road_is_special(self):
        found = tw.special_exits(site(dict(highway='secondary')))
        self.assertEqual(found['Exit-1']['side'], 'left')
        self.assertEqual(found['Exit-1']['roadTraffic'], 'both')

    def test_right_side_stays_standard(self):
        # K24 Exit-1: two-way path on the right side of the street keeps the standard text.
        self.assertEqual(tw.special_exits(site(dict(highway='secondary'), east=8)), {})

    def test_one_way_carriageway_decides_against_traffic(self):
        against = site(dict(highway='primary', oneway='-1'))  # cars flow south, exit heads north
        self.assertEqual(tw.special_exits(against)['Exit-1']['roadTraffic'], 'against')
        with_traffic = site(dict(highway='primary', oneway='yes'))
        self.assertEqual(tw.special_exits(with_traffic), {})

    def test_one_way_or_road_exits_are_never_special(self):
        self.assertEqual(tw.special_exits(site(dict(highway='secondary'), dict(highway='cycleway', oneway='yes'))), {})
        self.assertEqual(tw.special_exits(site(dict(highway='secondary'), dict(highway='residential'))), {})

    def test_thomas_declined_sites_keep_standard_text(self):
        for site_id in ('lane-candidate-1679671520', 'arnulf-landshuter', 'lane-candidate-1955042',
                        'osm-junction-13353278127', 'osm-junction-361803'):  # K59, K13, K66, K101, K106
            self.assertEqual(tw.special_exits(dict(site(dict(highway='secondary')), id=site_id)), {})

    def test_far_road_gives_no_evidence(self):
        self.assertEqual(tw.special_exits(site(dict(highway='secondary'), east=-40)), {})

    def test_templates_only_for_enabled_left_and_straight(self):
        s = site(dict(highway='secondary'))
        record = dict(movements=[dict(id=m, entryLabel='Entry-' + m[-1], exitLabel='Exit-1') for m in ('a1', 'b2', 'c3', 'd4')])
        candidate = dict(movements=[dict(id='a1', enabled=True, movement='left'),
                                    dict(id='b2', enabled=True, movement='straight'),
                                    dict(id='c3', enabled=False, movement='left'),
                                    dict(id='d4', enabled=True, movement='uturn')])
        items = tw.proposals(s, record, candidate)
        self.assertEqual([(i['movementId'], i['template']) for i in items],
                         [('a1', 'two-way-left-near'), ('b2', 'two-way-straight-opposite')])
        applied = {m['id']: m for m in tw.apply(candidate, items)['movements']}
        self.assertEqual(applied['a1']['targetCyclingSide'], 'left-against-traffic')
        self.assertEqual(applied['b2']['targetWayType'], 'two-way-cycleway')
        self.assertNotIn('instructionTemplate', applied['c3'])

    def test_two_exits_of_one_arm_are_distinct_only_with_one_special(self):
        s = site(dict(highway='secondary'))
        s['ways'].append(dict(id=3, tags=dict(highway='cycleway'), coordinates=[at(8, 10), at(8, 80)]))
        s['gates'].append(dict(label='Exit-2', kind='exit', location=at(8, 30), forward=[0, 1], osmWayId=3))
        self.assertTrue(two_way_distinct(s, ['Exit-1', 'Exit-2']))      # left two-way + right: K24 north arm
        s['ways'][2]['tags'] = dict(highway='cycleway')
        s['gates'][1]['location'] = at(-12, 30)
        s['ways'][2]['coordinates'] = [at(-12, 10), at(-12, 80)]
        self.assertFalse(two_way_distinct(s, ['Exit-1', 'Exit-2']))     # both special: still ambiguous
        self.assertFalse(two_way_distinct(s, ['Exit-1', 'Exit-2', 'Exit-3']))


if __name__ == '__main__':
    unittest.main()
