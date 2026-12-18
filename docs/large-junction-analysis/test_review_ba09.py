"""Real-route regression evidence for the proposed, not yet deployed BA09 catalog."""

from copy import deepcopy
import json
import unittest
from unittest.mock import patch

import verify_ba09_movements as review
from withdraw_live_movements import released


class BA09MovementTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.report = json.loads(review.REPORT.read_text(encoding='utf-8'))
        cls.proposed = json.loads((review.ROOT / 'review-batch-02-ba09-proposed-catalog.json').read_text(encoding='utf-8'))
        cls.sites = json.loads((review.ROOT / 'review-batch-02-ba09-images/review-data.json').read_text(encoding='utf-8'))['sites']

    def test_evidence_matches_approved_geometry(self):
        review.validate_catalog(self.proposed)
        self.assertEqual(self.report['status'], 'complete')
        for site in self.sites:
            with self.subTest(site=site['number']):
                record = next(j for j in self.report['junctions'] if j['id'] == site['id'])
                proposed = next(j for j in self.proposed['junctions'] if j['id'] == site['id'])
                self.assertTrue(site['polygonApproved'])
                self.assertEqual(record['geometryRevision'], site['version'])
                self.assertEqual(proposed['polygon']['coordinates'][0], site['polygon'])
                self.assertEqual(len(record['movements']), len({m['id'] for m in record['movements']}))

    def test_runtime_catalog_matches_release_and_keeps_k13_exclusions(self):
        actual = {j["id"]: j for j in review.catalog()["junctions"]}
        # Later app activations replace a junction in place after re-approval and recheck.
        replaced = {i for path in review.ROOT.glob('review-batch-*-app-activation.json')
                    for i in json.loads(path.read_text(encoding='utf-8')).get('replaced', [])}
        for junction in self.proposed["junctions"]:
            if junction['id'] in replaced:
                self.assertIn(junction['id'], actual)
                continue
            if junction['id'] in {'nymphenburger-waisenhaus', 'lane-candidate-361786', 'lane-candidate-428767'}:
                # Batch 12/13 adds the separately verified Lachnerstrasse and
                # post-OSM rechecks, without changing these approved polygons.
                self.assertEqual(actual[junction['id']]['polygon'], junction['polygon'])
                self.assertEqual(sum(bool(m.get('enabled')) for m in actual[junction['id']]['movements']), 8)
                continue
            if junction['id'] == 'arnulf-landshuter':
                # K13 re-review 2026-12-18: four half-turn movements withdrawn, the rest unchanged.
                self.assertEqual(actual[junction['id']], released(junction))
                continue
            if junction['id'] == 'romanplatz-nord':
                from verify_review_updates import ROOT
                approved = json.loads((ROOT / 'review-updates-2026-11-14-proposed-catalog.json').read_text(encoding='utf-8'))
                self.assertEqual(actual[junction['id']], next(j for j in approved['junctions'] if j['id'] == junction['id']))
                continue
            if junction['id'] == 'thomasiusplatz':
                # K10 now has separately approved v4 geometry and protocol-v2 sequences.
                current = actual[junction['id']]
                classic = [m for m in current['movements'] if not m.get('sequence')]
                sequences = [m for m in current['movements'] if m.get('sequence')]
                self.assertEqual({m['id'] for m in classic}, {m['id'] for m in junction['movements']})
                self.assertEqual((len(classic), len(sequences)), (8, 5))
                self.assertTrue(all(m.get('enabled') for m in sequences))
                continue
            self.assertEqual(actual[junction["id"]], junction)
        self.assertEqual(len(review.catalog()['junctions']), 126)
        self.assertEqual(sum(m.get('enabled', False) for j in review.catalog()['junctions'] for m in j['movements']), 1064)
        junction = next(j for j in review.catalog()['junctions'] if j['id'] == 'arnulf-landshuter')
        disabled = [m for m in junction['movements'] if not m.get('enabled') and m.get('review', {}).get('status') != 'withdrawn']
        self.assertEqual({(m['entryLabel'], m['exitLabel']) for m in disabled},
                         {('Entry-2', 'Exit-5'), ('Entry-3', 'Exit-5')})
        self.assertTrue(all(m['disabledReason'] for m in disabled))
        self.assertNotIn('landsberger-barth', actual)

    def test_post_deployment_check_includes_all_positive_and_negative_cases(self):
        from check_review_batch_live import review_cases
        cases = review_cases()
        self.assertEqual((len(cases), sum(c['expectGuidance'] for c in cases)), (271, 166))
        k21 = [c for c in cases if c.get('junctionId') == 'schwere-reiter-ackermann']
        self.assertEqual(len(k21), 18)
        self.assertEqual(sum(c['expectGuidance'] for c in k21), 10)
        k13 = [c for c in cases if c.get('junctionId') == 'arnulf-landshuter' and not c['expectGuidance'] and c['kind'] != 'right']
        # Two never-enabled lefts plus the four movements withdrawn on 2026-12-18.
        self.assertEqual({(c['entryLabel'], c['exitLabel']) for c in k13}, {('Entry-2', 'Exit-5'), ('Entry-3', 'Exit-5'),
            ('Entry-1', 'Exit-5'), ('Entry-4', 'Exit-2'), ('Entry-4', 'Exit-3'), ('Entry-4', 'Exit-1')})

    def test_all_real_routes_against_whole_catalog(self):
        positives = controls = rejected = 0
        with patch('src.big_junctions.catalog', return_value=self.proposed):
            for site in self.report['junctions']:
                for item in site['movements']:
                    with self.subTest(site=site['number'], movement=item['id']):
                        payload = json.loads((review.FIXTURES / item['fixture']).read_text(encoding='utf-8'))
                        result = review.add_guidance(payload)
                        if not item.get('enabled'):
                            self.assertIsNone(result)
                            controls += item['kind'] == 'right'
                            rejected += item['kind'] != 'right'
                            continue
                        positives += 1
                        self.assertIsNotNone(result)
                        guidance = result['routes'][0].pop('guidance')
                        hit, = guidance['junctions']
                        self.assertEqual(hit['movement'], item['kind'])
                        self.assertEqual(result, payload)
                        walking = deepcopy(payload)
                        for leg in walking['routes'][0]['legs']:
                            for step in leg['steps']:
                                step['mode'] = 'pushing bike'
                        self.assertIsNone(review.add_guidance(walking))
        self.assertEqual((positives, controls, rejected), (70, 36, 2))

    def test_arm_classification_requires_review_and_matching_gates(self):
        for fault in ('unreviewed', 'reversed', 'duplicate_arm', 'unknown_arm', 'wrong_gate', 'missing_gate', 'zero_heading'):
            proposed = deepcopy(self.proposed)
            junction = next(j for j in proposed['junctions'] if j['id'] == 'arnulf-landshuter')
            movement = junction['movements'][0]
            topology = junction['armTopology']
            if fault == 'unreviewed':
                topology['review']['status'] = 'draft'
            elif fault == 'reversed':
                topology['clockwise'].reverse()
            elif fault == 'duplicate_arm':
                topology['clockwise'][0] = topology['clockwise'][1]
            elif fault == 'unknown_arm':
                movement['entryArm'] = 'other'
            elif fault == 'wrong_gate':
                movement['entry'] = movement['exit']
            elif fault == 'missing_gate':
                topology['gates'][movement['entryArm']]['entries'] = []
            else:
                movement['approach'] = [movement['entry'], movement['entry']]
            with self.subTest(fault=fault), self.assertRaises(ValueError):
                review.validate_catalog(proposed)

    def test_curved_arm_order_does_not_relax_unreviewed_catalogs(self):
        proposed = deepcopy(self.proposed)
        for junction in proposed['junctions']:
            junction.pop('armTopology', None)
        with self.assertRaisesRegex(ValueError, 'directions'):
            review.validate_catalog(proposed)

    def test_arm_order_does_not_bypass_local_direction_matching(self):
        item = next(m for j in self.report['junctions'] if j['number'] == 13
                    for m in j['movements'] if m['entryLabel'] == 'Entry-1' and m['exitLabel'] == 'Exit-5')
        payload = json.loads((review.FIXTURES / item['fixture']).read_text(encoding='utf-8'))
        proposed = deepcopy(self.proposed)
        junction = next(j for j in proposed['junctions'] if j['id'] == item['junctionId'])
        movement = next(m for m in junction['movements'] if m['id'] == item['id'])
        movement['approach'].reverse()
        with patch('src.big_junctions.catalog', return_value=proposed):
            self.assertIsNone(review.add_guidance(payload))

    def test_short_reference_samples_leave_runtime_evidence_margin(self):
        for site in self.report['junctions']:
            for label, evidence in site['gateEvidence'].items():
                with self.subTest(site=site['number'], gate=label):
                    self.assertGreaterEqual(evidence['distanceMeters'], 12)

    def test_internal_connector_cannot_override_access_restrictions(self):
        source = next(s for s in self.sites if s['number'] == 17)
        for key, value in [('bicycle', 'no'), ('bicycle', 'use_sidepath'), ('access', 'private')]:
            site = deepcopy(source)
            next(w for w in site['ways'] if w['id'] == 38349617)['tags'][key] = value
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                review.corridor_graph(site)
