"""Offline regressions for junctions finished as standard cases in the review app.

batch 15: BA05 Au-Haidhausen (K110–K114). batch 16: K110 replaced in place after
Thomas added the road gates Exit-5/Entry-6 next to the non-compulsory cycleways.
batch 17: BA06/BA07 (K115–K120); K117 Elsenheimerstraße is a special case Thomas
released with its failed movements kept on normal guidance.
A junction replaced by a later activation is checked against that later
evidence only; its earlier report stays in the repository as history.
"""
import json
import unittest

import activate_app_checks as app
from junction_review.model import geometry_fingerprint
from src.big_junctions import catalog, validate_catalog

ACTIVATIONS = ('review-batch-15-ba05-app', 'review-batch-16-k110-app', 'review-batch-17-ba06-ba07-app',
               'review-batch-18-k105-app', 'review-batch-19-two-way-app',
               'review-batch-20-ba10-ba12-app', 'review-batch-21-ba13-ba15-app',
               'review-batch-22-ba14-p3-app', 'review-batch-23-ba16-app',
               'review-batch-24-ba08-p1-app', 'review-batch-25-ba17-ba20-app',
               'review-batch-26-ba19-p7-app', 'review-batch-28-ba21-ba22-app', 'review-batch-29-wiedervorlage-app')


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def superseded(prefix):
    """Site ids replaced by an activation after `prefix`."""
    later = ACTIVATIONS[ACTIVATIONS.index(prefix) + 1:]
    return {i for p in later for i in read(app.ROOT / (p + '-activation.json')).get('replaced', [])}


class AppActivation:
    PREFIX = BATCH = None
    NUMBERS = VERSION = REPLAY = None

    @classmethod
    def setUpClass(cls):
        cls.manifest = read(app.ROOT / (cls.PREFIX + '-activation.json'))
        cls.candidates = read(app.ROOT / (cls.PREFIX + '-catalog.json'))['junctions']
        cls.replaced_later = superseded(cls.PREFIX)
        cls.records, cls.sources = [], {}
        for item in cls.manifest['activated']:
            folder = app.ROOT / cls.PREFIX / item['appCheckFolder']
            report = read(folder / 'check-routes.json')
            cls.records.append(dict(next(r for r in report['junctions'] if r['id'] == item['id']), number=item['number']))
            cls.sources[item['id']] = read(folder / 'check-approved.json')['sites'][0]

    def test_numbers_and_exact_approval_binding(self):
        self.assertEqual({a['number'] for a in self.manifest['activated']}, self.NUMBERS)
        self.assertEqual(self.manifest['backendVersion'], self.VERSION)
        for item in self.manifest['activated']:
            source = self.sources[item['id']]
            self.assertEqual(geometry_fingerprint(source), item['reviewBinding']['geometryFingerprint'])
            self.assertEqual(source['reviewBinding'], item['reviewBinding'])
            result = read(app.ROOT / self.PREFIX / item['appCheckFolder'] / 'result.json')
            self.assertTrue(result['standard'])
            self.assertEqual(result['issues'], [])

    def test_no_report_number_leaks_into_the_runtime(self):
        text = json.dumps(self.candidates)
        self.assertNotIn('K900', text)
        for item, candidate in zip(self.manifest['activated'], self.candidates):
            self.assertIn(f"K{item['number']} ", candidate['review']['evidence'])

    def test_runtime_catalog_holds_exactly_the_activated_junctions(self):
        runtime = {j['id']: j for j in catalog()['junctions']}
        validate_catalog(catalog())
        for candidate in self.candidates:
            if candidate['id'] in self.replaced_later:
                self.assertNotEqual(runtime[candidate['id']], candidate)
            else:
                self.assertEqual(runtime[candidate['id']], candidate)

    def test_real_routes_replay_against_the_runtime_catalog(self):
        current = [r for r in self.records if r['id'] not in self.replaced_later]
        fixtures = app.REPO / 'backend/tests/fixtures/big-junctions' / self.BATCH
        self.assertEqual(app.replay(catalog(), current, lambda r: fixtures), self.REPLAY)


class Batch15Tests(AppActivation, unittest.TestCase):
    PREFIX, BATCH = 'review-batch-15-ba05-app', 'batch-15'
    NUMBERS, VERSION = {110, 111, 112, 113, 114}, '2.4.23'
    REPLAY = (40, 21)  # Without old K110 (8 + 4 routes), replaced in batch 16.

    def test_balanstrasse_variants_and_bypass(self):
        record = next(r for r in self.records if r['id'] == 'osm-junction-1955146')
        moves = {(m['entryLabel'], m['exitLabel']): m for m in record['movements']}
        self.assertTrue(moves[('Entry-2', 'Exit-4')]['enabled'] and moves[('Entry-2', 'Exit-5')]['enabled'])
        self.assertEqual(moves[('Entry-4', 'Exit-4')]['coverageStatus'], 'covered-equivalent-exit')
        self.assertFalse(moves[('Entry-4', 'Exit-4')]['enabled'])
        self.assertTrue(moves[('Entry-6', 'Exit-3')]['bypassesPolygon'])


class Batch16Tests(AppActivation, unittest.TestCase):
    PREFIX, BATCH = 'review-batch-16-k110-app', 'batch-16'
    NUMBERS, VERSION = {110}, '2.4.24'
    REPLAY = (12, 6)

    def test_k110_replaced_in_place_with_road_variants(self):
        self.assertEqual(self.manifest['replaced'], ['osm-junction-704607965'])
        self.assertEqual(self.manifest['assignedNumbers'], {})
        ids = [j['id'] for j in catalog()['junctions']]
        self.assertEqual(ids.count('osm-junction-704607965'), 1)
        result = read(app.ROOT / self.PREFIX / self.manifest['activated'][0]['appCheckFolder'] / 'result.json')
        self.assertEqual(result['variants'], {'exit': [['Exit-1', 'Exit-5']], 'entry': [['Entry-1', 'Entry-6']]})
        moves = {(m['entryLabel'], m['exitLabel']) for m in self.records[0]['movements'] if m.get('enabled')}
        # Road and cycleway variants get the same macro.
        for entry, exit_ in (('Entry-1', 'Exit-2'), ('Entry-6', 'Exit-2'), ('Entry-1', 'Exit-3'), ('Entry-6', 'Exit-3'),
                             ('Entry-3', 'Exit-1'), ('Entry-3', 'Exit-5'), ('Entry-5', 'Exit-1'), ('Entry-5', 'Exit-5')):
            self.assertIn((entry, exit_), moves)
        self.assertEqual(len(moves), 12)


class Batch17Tests(AppActivation, unittest.TestCase):
    PREFIX, BATCH = 'review-batch-17-ba06-ba07-app', 'batch-17'
    NUMBERS, VERSION = {115, 116, 117, 118, 119, 120}, '2.4.25'
    REPLAY = (52, 32)

    def test_numbers_and_exact_approval_binding(self):
        # K117 is the released special case; all others are standard.
        special = {'osm-junction-21134869'}
        self.assertEqual(self.manifest['acceptedSpecialCases'], sorted(special))
        self.assertEqual({a['number'] for a in self.manifest['activated']}, self.NUMBERS)
        for item in self.manifest['activated']:
            source = self.sources[item['id']]
            self.assertEqual(geometry_fingerprint(source), item['reviewBinding']['geometryFingerprint'])
            result = read(app.ROOT / self.PREFIX / item['appCheckFolder'] / 'result.json')
            self.assertEqual(result['standard'], item['id'] not in special)

    def test_k117_failures_stay_on_normal_guidance(self):
        record = next(r for r in self.records if r['id'] == 'osm-junction-21134869')
        moves = {(m['entryLabel'], m['exitLabel']): m for m in record['movements']}
        for pair in (('Entry-2', 'Exit-4'), ('Entry-3', 'Exit-4'), ('Entry-5', 'Exit-3'), ('Entry-1', 'Exit-4')):
            self.assertFalse(moves[pair]['enabled'], pair)
        self.assertEqual(sum(bool(m.get('enabled')) for m in record['movements']), 8)

    def test_foreign_macro_only_where_the_route_takes_an_enabled_movement(self):
        # Entry-2 -> Exit-4 really leaves through Exit-5 and gets the verified Entry-2 -> Exit-5 macro.
        record = next(r for r in self.records if r['id'] == 'osm-junction-21134869')
        fixtures = app.REPO / 'backend/tests/fixtures/big-junctions' / self.BATCH
        only = dict(record, movements=[m for m in record['movements'] if (m['entryLabel'], m['exitLabel']) == ('Entry-2', 'Exit-4')])
        self.assertEqual(app.replay(catalog(), [only], lambda r: fixtures), (0, 1))
        junction = next(j for j in catalog()['junctions'] if j['id'] == record['id'])
        partner = next(m for m in junction['movements'] if m['id'] == 'south-north-straight-entry-2-exit-5')
        hit = dict(movement='straight', entry=dict(location=partner['entry']), exit=dict(location=partner['exit']))
        self.assertTrue(app._matches_enabled(junction, hit))
        self.assertFalse(app._matches_enabled(junction, dict(hit, movement='left')))
        shifted = [partner['exit'][0] + 0.00013, partner['exit'][1]]  # about 10 m east
        self.assertFalse(app._matches_enabled(junction, dict(hit, exit=dict(location=shifted))))

class Batch18Tests(AppActivation, unittest.TestCase):
    PREFIX, BATCH = 'review-batch-18-k105-app', 'batch-18'
    NUMBERS, VERSION = {105}, '2.4.26'
    REPLAY = (8, 7)

    def test_k105_replaced_in_place_with_supplemented_osm_ways(self):
        self.assertEqual(self.manifest['replaced'], ['osm-junction-21632176'])
        self.assertEqual(self.manifest['assignedNumbers'], {})
        ids = [j['id'] for j in catalog()['junctions']]
        self.assertEqual(ids.count('osm-junction-21632176'), 1)
        result = read(app.ROOT / self.PREFIX / self.manifest['activated'][0]['appCheckFolder'] / 'result.json')
        self.assertEqual((result['standard'], result['passed'], result['attempted']), (True, 8, 10))
        moves = {(m['entryLabel'], m['exitLabel']) for m in self.records[0]['movements'] if m.get('enabled')}
        # Previously blocked only by the three ways missing from the 22.11. snapshot.
        for pair in (('Entry-5', 'Exit-2'), ('Entry-5', 'Exit-3'), ('Entry-1', 'Exit-3'), ('Entry-1', 'Exit-4'), ('Entry-2', 'Exit-4')):
            self.assertIn(pair, moves)
        # Helmholtzstraße carriageway Entry-3 is never routed; Entry-2 covers it.
        self.assertFalse(any(entry == 'Entry-3' for entry, _ in moves))
        self.assertEqual(len(moves), 8)


class Batch19Tests(AppActivation, unittest.TestCase):
    PREFIX, BATCH = 'review-batch-19-two-way-app', 'batch-19'
    NUMBERS, VERSION = {11, 16, 21, 50, 54}, '2.4.27'
    REPLAY = (52, 26)
    TEMPLATES = {'wintrich-allacher': 2, 'dachauer-leonrod': 2, 'schwere-reiter-ackermann': 4,
                 'lane-candidate-564108': 2, 'lane-candidate-26421931': 2}

    def test_two_way_cycleway_exits_get_k24_templates_in_place(self):
        self.assertEqual(sorted(self.manifest['replaced']), sorted(self.TEMPLATES))
        self.assertEqual(self.manifest['assignedNumbers'], {})
        runtime = {j['id']: j for j in catalog()['junctions']}
        for site_id, count in self.TEMPLATES.items():
            moves = [m for m in runtime[site_id]['movements'] if m.get('enabled')]
            special = [m for m in moves if m.get('instructionTemplate')]
            self.assertEqual(len(special), count, site_id)
            for move in special:
                self.assertIn(move['instructionTemplate'], ('two-way-left-near', 'two-way-straight-opposite'))
                self.assertEqual(move['targetWayType'], 'two-way-cycleway')
                self.assertEqual(move['targetCyclingSide'], 'left-against-traffic')


class Batch20Tests(AppActivation, unittest.TestCase):
    PREFIX, BATCH = 'review-batch-20-ba10-ba12-app', 'batch-20'
    NUMBERS, VERSION = {62, 121, 122, 123, 124, 125}, '2.4.28'
    REPLAY = (68, 36)
    TEMPLATES = {'lane-candidate-1955132': 2, 'osm-junction-440608': 2, 'osm-junction-295521': 2,
                 'osm-junction-13665131': 0, 'osm-junction-429833212': 2, 'osm-junction-27323267': 2}

    def test_k62_replaced_and_new_numbers_with_two_way_templates(self):
        self.assertEqual(self.manifest['replaced'], ['lane-candidate-1955132'])
        self.assertEqual(set(self.manifest['assignedNumbers'].values()), {121, 122, 123, 124, 125})
        runtime = {j['id']: j for j in catalog()['junctions']}
        for site_id, count in self.TEMPLATES.items():
            special = [m for m in runtime[site_id]['movements'] if m.get('enabled') and m.get('instructionTemplate')]
            self.assertEqual(len(special), count, site_id)
            self.assertTrue(all(m['targetWayType'] == 'two-way-cycleway' for m in special))

    def test_p10_inner_connectors_found_via_segment_midpoints(self):
        item = next(a for a in self.manifest['activated'] if a['id'] == 'osm-junction-27323267')
        result = read(app.ROOT / self.PREFIX / item['appCheckFolder'] / 'result.json')
        self.assertEqual(result['connectors'], [19446386, 150582542, 156822492, 177207777, 1455393265])
        self.assertEqual((result['passed'], result['attempted'], result['rightVerified']), (14, 14, 8))


class Batch21Tests(AppActivation, unittest.TestCase):
    PREFIX, BATCH = 'review-batch-21-ba13-ba15-app', 'batch-21'
    NUMBERS, VERSION = set(range(126, 142)), '2.6.1'
    REPLAY = (138, 81)
    SPECIAL = {'osm-junction-335664152', 'osm-junction-17419572', 'osm-junction-428724'}  # BA13 P1, P4, BA14 P2

    def test_numbers_and_exact_approval_binding(self):
        self.assertEqual(self.manifest['acceptedSpecialCases'], sorted(self.SPECIAL))
        self.assertEqual({a['number'] for a in self.manifest['activated']}, self.NUMBERS)
        self.assertEqual(self.manifest['backendVersion'], self.VERSION)
        for item in self.manifest['activated']:
            self.assertEqual(geometry_fingerprint(self.sources[item['id']]), item['reviewBinding']['geometryFingerprint'])
            result = read(app.ROOT / self.PREFIX / item['appCheckFolder'] / 'result.json')
            self.assertEqual(result['standard'], item['id'] not in self.SPECIAL)

    def test_special_cases_keep_failed_movements_on_normal_guidance(self):
        runtime = {j['id']: j for j in catalog()['junctions']}
        for record in self.records:
            if record['id'] not in self.SPECIAL:
                continue
            enabled = {m['id'] for m in runtime[record['id']]['movements'] if m.get('enabled')}
            failed = {m['id'] for m in record['movements'] if not m.get('verified') and not m.get('coverageStatus')}
            self.assertTrue(failed)
            self.assertFalse(enabled & failed)

    def test_rule_extensions_from_this_round(self):
        def result(site_id):
            item = next(a for a in self.manifest['activated'] if a['id'] == site_id)
            return read(app.ROOT / self.PREFIX / item['appCheckFolder'] / 'result.json')
        self.assertEqual((result('osm-junction-1954788')['passed'], result('osm-junction-1954788')['attempted']), (8, 8))  # bent BA15 P13
        self.assertEqual(result('osm-junction-363058')['variants']['entry'], [['Entry-3', 'Entry-4']])  # BA14 P7
        self.assertEqual(result('osm-junction-428724')['connectors'], [1576972896])  # BA14 P2 free right-turn lane


class Batch22Tests(AppActivation, unittest.TestCase):
    PREFIX, BATCH = 'review-batch-22-ba14-p3-app', 'batch-22'
    NUMBERS, VERSION = {142}, '2.6.2'
    REPLAY = (13, 9)

    def test_north_road_gate_and_parallel_path_are_one_entry(self):
        result = read(app.ROOT / self.PREFIX / self.manifest['activated'][0]['appCheckFolder'] / 'result.json')
        self.assertIn(['Entry-2', 'Entry-7'], result['variants']['entry'])
        self.assertEqual((result['passed'], result['attempted']), (13, 15))


class Batch23Tests(AppActivation, unittest.TestCase):
    PREFIX, BATCH = 'review-batch-23-ba16-app', 'batch-23'
    NUMBERS, VERSION = {143, 144, 145}, '2.8.1'
    REPLAY = (22, 14)

    def test_wilramstrasse_road_and_path_are_one_exit(self):
        # BA16 P18 / K145: routes to road Exit-2 cross through cycleway Exit-3 (covered, not failed).
        item = next(i for i in self.manifest['activated'] if i['id'] == 'osm-junction-633552775')
        result = read(app.ROOT / self.PREFIX / item['appCheckFolder'] / 'result.json')
        self.assertEqual(result['variants']['exit'], [['Exit-2', 'Exit-3']])
        self.assertEqual({c['exitLabel'] for c in result['coveredByVariant']}, {'Exit-2'})
        self.assertEqual((result['passed'], result['attempted'], result['rightVerified']), (6, 8, 4))


class Batch24Tests(AppActivation, unittest.TestCase):
    PREFIX, BATCH = 'review-batch-24-ba08-p1-app', 'batch-24'
    NUMBERS, VERSION = {146}, '2.8.1'
    REPLAY = (8, 4)

    def test_whole_junction_supersedes_the_split_halves(self):
        superseded = {(s['id'], s['number'], s['supersededBy']) for s in self.manifest['superseded']}
        self.assertEqual(superseded, {('landsberger-trappentreu', 35, 'osm-junction-295156'),
                                      ('landsberger-trappentreu-ost', 37, 'osm-junction-295156')})
        self.assertFalse({'landsberger-trappentreu', 'landsberger-trappentreu-ost'} & {j['id'] for j in catalog()['junctions']})



class Batch25Tests(AppActivation, unittest.TestCase):
    PREFIX, BATCH = 'review-batch-25-ba17-ba20-app', 'batch-25'
    NUMBERS, VERSION = set(range(147, 157)), '2.10.0'
    REPLAY = (82, 55)

    def test_numbers_and_exact_approval_binding(self):
        # K147 (BA17 P4) is the released special case; BA19 P7/P8 (same crossing twice) held back.
        special = {'osm-junction-102765626'}
        self.assertEqual(self.manifest['acceptedSpecialCases'], sorted(special))
        self.assertEqual(self.manifest['skipped'], ['osm-junction-290507567', 'osm-junction-290511239'])
        # Thomas kept P7 (K157, batch 26); P8 is excluded as its duplicate and never active.
        self.assertNotIn('osm-junction-290511239', {j['id'] for j in catalog()['junctions']})
        self.assertEqual({a['number'] for a in self.manifest['activated']}, self.NUMBERS)
        for item in self.manifest['activated']:
            source = self.sources[item['id']]
            self.assertEqual(geometry_fingerprint(source), item['reviewBinding']['geometryFingerprint'])
            result = read(app.ROOT / self.PREFIX / item['appCheckFolder'] / 'result.json')
            self.assertEqual(result['standard'], item['id'] not in special)

    def test_k147_failures_stay_on_normal_guidance(self):
        record = next(r for r in self.records if r['id'] == 'osm-junction-102765626')
        moves = {(m['entryLabel'], m['exitLabel']): m for m in record['movements']}
        for pair in (('Entry-6', 'Exit-3'), ('Entry-6', 'Exit-2'), ('Entry-4', 'Exit-3')):
            self.assertFalse(moves[pair].get('enabled'), pair)
        self.assertEqual(sum(bool(m.get('enabled')) for m in record['movements']), 3)

    def test_k152_road_to_road_route_through_both_cycleway_gates_is_covered(self):
        # BA19 P2 Kistlerhofstrasse: Entry-2 -> Exit-5 (road) crosses as Entry-1 -> Exit-6 (cycleway).
        record = next(r for r in self.records if r['id'] == 'osm-junction-290490209')
        moves = {(m['entryLabel'], m['exitLabel']): m for m in record['movements']}
        move = moves[('Entry-2', 'Exit-5')]
        self.assertEqual(move['coverageStatus'], 'covered-equivalent-entry-exit')
        self.assertEqual(move['coveredByEquivalentMovement'], moves[('Entry-1', 'Exit-6')]['id'])
        self.assertTrue(moves[('Entry-1', 'Exit-6')]['enabled'])
        self.assertFalse(move.get('enabled'))



class Batch26Tests(AppActivation, unittest.TestCase):
    PREFIX, BATCH = 'review-batch-26-ba19-p7-app', 'batch-26'
    NUMBERS, VERSION = {157}, '2.10.0'
    REPLAY = (8, 4)

    def test_p7_kept_and_its_duplicate_p8_held_back(self):
        self.assertEqual(self.manifest['skipped'], ['osm-junction-290511239'])
        self.assertEqual(self.manifest['catalogVersion'], 'munich-big-junctions-v34')
        ids = {j['id'] for j in catalog()['junctions']}
        self.assertIn('osm-junction-290507567', ids)
        self.assertNotIn('osm-junction-290511239', ids)



class Batch28Tests(AppActivation, unittest.TestCase):
    PREFIX, BATCH = 'review-batch-28-ba21-ba22-app', 'batch-28'
    NUMBERS, VERSION = {158, 159, 160}, '2.10.0'
    REPLAY = (33, 20)


class Batch29Tests(AppActivation, unittest.TestCase):
    PREFIX, BATCH = 'review-batch-29-wiedervorlage-app', 'batch-29'
    NUMBERS, VERSION = {94, 95, 161, 162, 163, 164, 165}, '2.11.1'
    REPLAY = (68, 42)


if __name__ == '__main__':
    unittest.main()
