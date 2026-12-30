"""App technical check rules: inner connectors, road/cycleway variants, bent four-arm junctions."""
import json
import math
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import verify_app_site as app
import verify_munich_project as munich

X, Y = 11.59, 48.15


def way(identifier, *points, **tags):
    return dict(id=identifier, tags={'highway': 'secondary', **tags},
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

    def test_an_unclear_route_does_not_withhold_connectors_proven_by_other_routes(self):
        # BA14 P2: the left turn crosses on a pure footway (no legal way), the right
        # turn uses the free right-turn lane. Only the footway route stays failed.
        ring = [[X - .0003, Y - .0002], [X + .0003, Y - .0002], [X + .0003, Y + .0002], [X - .0003, Y + .0002], [X - .0003, Y - .0002]]
        site = dict(id='site', number=None, polygon=ring, onRoadWayIds=[1, 4], ways=[
            way(1, (-.0006, 0), (-.0001, 0)),
            way(2, (-.0001, 0), (.0001, 0), highway='tertiary_link'),
            way(4, (.0001, 0), (.0006, 0)),
            dict(id=9, tags=dict(highway='path', foot='designated'),
                 geometry=[dict(lon=X - .0006, lat=Y + .0001), dict(lon=X + .0006, lat=Y + .0001)]),
        ])
        routes = {'right.json': [[X + dx, Y] for dx in (-.0006, -.0001, .0001, .0006)],
                  'left.json': [[X + dx, Y + .0001] for dx in (-.0006, 0, .0006)]}
        reason = 'ValueError: Inner route lacks legal directed OSM support within 1.25m'
        report = dict(junctions=[dict(id='site', movements=[dict(fixture=f, reason=reason) for f in routes])])
        with tempfile.TemporaryDirectory() as folder:
            for name, line in routes.items():
                Path(folder, name).write_text(json.dumps(dict(routes=[dict(geometry=dict(coordinates=line))])))
            self.assertEqual(app.connector_candidates(site, report, Path(folder), {}), [2])


def gate(label, kind, way_id, dx, dy, heading):
    import math
    return dict(label=label, kind=kind, osmWayId=way_id, location=[X + dx, Y + dy],
                forward=[math.cos(math.radians(heading)), math.sin(math.radians(heading))])


class VariantTests(unittest.TestCase):
    def test_single_road_cycleway_pair_in_an_arm_with_a_further_gate(self):
        # BA14 P7: Entry-3 footway (bicycle=yes) and Entry-4 Feichtstrasse, 6 m apart, plus
        # Entry-5 on another path 20 m away in the same reviewed arm.
        site = dict(logicalArms={'Arm-3': ['Entry-3', 'Entry-4', 'Entry-5']}, ways=[
            dict(id=1, tags=dict(highway='footway', bicycle='yes')),
            dict(id=2, tags=dict(highway='residential')),
            dict(id=3, tags=dict(highway='path', bicycle='designated'))],
            gates=[gate('Entry-3', 'entry', 1, 0, 0, 60), gate('Entry-4', 'entry', 2, -.00008, .00002, 63),
                   gate('Entry-5', 'entry', 3, -.00026, .00014, -25)])
        self.assertEqual(app.road_path_variants(site), {'exit': [], 'entry': [['Entry-3', 'Entry-4']]})

    def test_two_possible_pairs_stay_unpaired(self):
        site = dict(logicalArms={'Arm-1': ['Entry-1', 'Entry-2', 'Entry-3']}, ways=[
            dict(id=1, tags=dict(highway='cycleway')), dict(id=2, tags=dict(highway='residential')),
            dict(id=3, tags=dict(highway='cycleway'))],
            gates=[gate('Entry-1', 'entry', 1, -.00005, 0, 90), gate('Entry-2', 'entry', 2, 0, 0, 90),
                   gate('Entry-3', 'entry', 3, .00005, 0, 90)])
        self.assertEqual(app.road_path_variants(site)['entry'], [])

    def test_route_through_the_equivalent_exit_is_covered_by_the_passed_partner(self):
        # BA16 P18 Wilramstraße: the Standard routes "to" road Exit-2 cross the junction and
        # leave exactly at cycleway Exit-3, 5 m away. That is the passed Exit-3 movement.
        ring = [[X - .0003, Y - .0002], [X + .0003, Y - .0002], [X + .0003, Y + .0002], [X - .0003, Y + .0002], [X - .0003, Y - .0002]]
        site = dict(polygon=ring, equivalentExitGroups=[['Exit-2', 'Exit-3']], gates=[
            dict(label='Entry-1', location=[X + .0003, Y]), dict(label='Exit-2', location=[X - .0003, Y + .00005]),
            dict(label='Exit-3', location=[X - .0003, Y]), dict(label='Exit-9', location=[X - .0003, Y - .00015])])
        moves = [dict(id='to-3', entryLabel='Entry-1', exitLabel='Exit-3', kind='straight', enabled=True, verified=True),
                 dict(id='to-2', entryLabel='Entry-1', exitLabel='Exit-2', kind='straight', fixture='through-3.json',
                      failureStage='gate-matching', reason='ValueError: Wrong exit gate'),
                 dict(id='to-9', entryLabel='Entry-1', exitLabel='Exit-9', kind='straight', fixture='through-3.json',
                      failureStage='gate-matching', reason='ValueError: Wrong exit gate')]
        report = dict(junctions=[dict(id='site', movements=moves)])
        with tempfile.TemporaryDirectory() as folder:
            line = [[X + .0006, Y], [X, Y], [X - .0006, Y]]
            Path(folder, 'through-3.json').write_text(json.dumps(dict(routes=[dict(geometry=dict(coordinates=line))])))
            rights, covered = app.accept_bypasses(report, site, Path(folder))
        self.assertEqual((rights, covered), ([], [dict(entryLabel='Entry-1', exitLabel='Exit-2', partner='Exit-3')]))
        self.assertEqual(moves[1]['coverageStatus'], 'covered-equivalent-exit')
        self.assertFalse(moves[1].get('enabled'))
        # A gate outside the variant pair stays an open issue.
        self.assertEqual(moves[2]['failureStage'], 'gate-matching')

    def test_route_through_both_equivalent_gates_is_covered_by_the_passed_cycleway_pair(self):
        # BA19 P2 Kistlerhofstraße: the Standard route from road Entry-2 to road Exit-5 changes
        # to the cycleway before the junction and crosses exactly through Entry-1 -> Exit-6.
        ring = [[X - .0003, Y - .0002], [X + .0003, Y - .0002], [X + .0003, Y + .0002], [X - .0003, Y + .0002], [X - .0003, Y - .0002]]
        site = dict(polygon=ring, equivalentEntryGroups=[['Entry-1', 'Entry-2']], equivalentExitGroups=[['Exit-5', 'Exit-6']],
                    gates=[dict(label='Entry-1', location=[X + .0003, Y + .00005]), dict(label='Entry-2', location=[X + .0003, Y]),
                           dict(label='Exit-5', location=[X - .0003, Y]), dict(label='Exit-6', location=[X - .0003, Y + .00005])])
        failed = dict(entryLabel='Entry-2', exitLabel='Exit-5', kind='straight', fixture='cycleway.json',
                      failureStage='gate-matching', reason='ValueError: Wrong entry gate')
        line = [[X + .0006, Y], [X + .0004, Y + .00005], [X - .0004, Y + .00005], [X - .0006, Y]]

        def run(*moves):
            report = dict(junctions=[dict(id='site', movements=list(moves))])
            with tempfile.TemporaryDirectory() as folder:
                Path(folder, 'cycleway.json').write_text(json.dumps(dict(routes=[dict(geometry=dict(coordinates=line))])))
                return app.accept_bypasses(report, site, Path(folder))

        passed = dict(id='pair', entryLabel='Entry-1', exitLabel='Exit-6', kind='straight', enabled=True, verified=True)
        move = dict(failed)
        self.assertEqual(run(passed, move), ([], [dict(entryLabel='Entry-2', exitLabel='Exit-5', partner='Entry-1 → Exit-6')]))
        self.assertEqual((move['coverageStatus'], move['coveredByEquivalentMovement']), ('covered-equivalent-entry-exit', 'pair'))
        self.assertFalse(move.get('enabled'))
        self.assertNotIn('failureStage', move)
        # Without a passed Entry-1 -> Exit-6 the route stays an open issue.
        alone = dict(failed)
        self.assertEqual(run(dict(passed, enabled=False, verified=False), alone), ([], []))
        self.assertEqual(alone['failureStage'], 'gate-matching')


class BentFourArmTests(unittest.TestCase):
    ARMS = {'Arm-1': ['Exit-1', 'Entry-4'], 'Arm-2': ['Exit-2', 'Entry-1'], 'Arm-3': ['Exit-3', 'Entry-2'],
            'Arm-4': ['Exit-4', 'Entry-3']}

    def groups(self, *angles):
        return [[(a, l) for l in labels] for a, labels in zip(angles, self.ARMS.values())]

    def test_bent_junction_matching_the_reviewed_arms_is_accepted(self):
        # BA15 P13 Truderinger Strasse: N 15, E 89, SE 134, W 304 -> one 170 degree gap.
        self.assertTrue(munich._bent_four_arms(dict(logicalArms=self.ARMS), self.groups(15, 89, 134, 304), [74, 45, 170, 71]))

    def test_other_arm_grouping_or_near_straight_gap_is_rejected(self):
        other = {'Arm-1': ['Exit-1', 'Entry-4', 'Exit-2'], 'Arm-2': ['Entry-1'], 'Arm-3': ['Exit-3', 'Entry-2'],
                 'Arm-4': ['Exit-4', 'Entry-3']}
        self.assertFalse(munich._bent_four_arms(dict(logicalArms=other), self.groups(15, 89, 134, 304), [74, 45, 170, 71]))
        self.assertFalse(munich._bent_four_arms(dict(logicalArms=self.ARMS), self.groups(0, 60, 100, 280), [60, 40, 180, 80]))


class ShorterSampleTests(unittest.TestCase):
    def test_displaced_route_marker_moves_only_that_reference_point_closer(self):
        # BA15 P2 An der Point: the 45 m point of Entry-2/Exit-2 almost hits a way vertex.
        def route(depart, arrive):
            step = lambda kind, y, at: dict(maneuver=dict(type=kind, location=[X, y]), geometry=dict(coordinates=[[X, at]]))
            return dict(routes=[dict(legs=[dict(steps=[step('depart', Y + depart, Y), step('arrive', Y + arrive, Y)])])])
        with tempfile.TemporaryDirectory() as root:
            moves = []
            for name, payload in (('a', route(0, .00001)), ('b', route(.00001, 0)), ('c', route(0, .000001))):
                (Path(root) / name).write_text(json.dumps(payload), encoding='utf-8')
                moves.append(dict(entryLabel='Entry-' + name, exitLabel='Exit-' + name, fixture=name))
            moves.append(dict(moves[0], entryLabel='Entry-d', exitLabel='Exit-d', verified=True))
            report = dict(junctions=[dict(movements=moves)])
            self.assertEqual(app.displaced_markers(report, Path(root)), {'Exit-a', 'Entry-b'})


class ClosedArmTests(unittest.TestCase):
    """K94 Heinrich-Wieland-/Staendlerstrasse: the western road arm is a motorroad."""
    def site(self, tags):
        lon, lat = 11.65, 48.1
        def at(x, y):
            return [lon + x / (111320 * math.cos(math.radians(lat))), lat + y / 111320]
        gate = lambda label, x, y: dict(label=label, kind=label.split('-')[0].lower(), forward=[x, y])
        return dict(origin=[lon, lat], polygon=[at(*p) for p in ((-50, -50), (50, -50), (50, 50), (-50, 50), (-50, -50))],
            logicalArms={'Arm-1': ['Exit-1', 'Entry-3'], 'Arm-2': ['Exit-2', 'Entry-1'], 'Arm-3': ['Entry-2', 'Exit-3'], 'Arm-4': []},
            gates=[gate('Exit-1', -.11, .99), gate('Entry-3', .06, -1), gate('Exit-2', .84, -.55),
                   gate('Entry-1', -.84, .55), gate('Entry-2', .46, .89), gate('Exit-3', -.34, -.94)],
            ways=[dict(id=1, tags=dict(tags, highway='secondary'), coordinates=[at(-90, 20), at(0, 0)])])

    def arms(self, site):
        with patch.object(munich, 'validate_direction'):
            return munich.technical_arms(site)

    def test_road_closed_to_cycling_is_the_empty_fourth_arm(self):
        for tags in (dict(bicycle='no'), dict(motorroad='yes'), dict(bicycle='use_sidepath')):
            arms = self.arms(self.site(tags))
            self.assertEqual({k: sorted(v) for k, v in arms.items()}, {'north': ['Entry-3', 'Exit-1'],
                'east': ['Entry-1', 'Exit-2'], 'south': ['Entry-2', 'Exit-3'], 'west': []})

    def test_t_junction_or_cyclable_fourth_road_stays_blocked(self):
        plain = self.site(dict(bicycle='no'))
        plain['ways'] = []
        three = self.site(dict(bicycle='no'))
        del three['logicalArms']['Arm-4']
        for site in (plain, three, self.site({})):
            with self.assertRaisesRegex(ValueError, '3 eindeutige'):
                self.arms(site)


if __name__ == '__main__':
    unittest.main()
