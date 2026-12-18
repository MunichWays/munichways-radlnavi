"""Offline regression for movements withdrawn from live junctions (withdraw_live_movements.py).

batch 27: K13 Arnulfstraße / Landshuter Allee, Thomas 2026-12-18. The old four-arm
assignment merged the south-west path (Entry-4/Exit-5) with Arnulfstraße west
(Entry-5/Exit-6); its 31-42 degree half turns were announced as straight/left.
"""
from copy import deepcopy
import json
import unittest

import withdraw_live_movements as tool
from src.big_junctions import catalog

FIXTURES = tool.REPO / 'backend/tests/fixtures/big-junctions'


class K13WithdrawalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.decision = tool.read(tool.ROOT / 'review-batch-27-k13-withdrawal.json')

    def test_runtime_keeps_only_the_clear_movements(self):
        junction = next(j for j in catalog()['junctions'] if j['id'] == 'arnulf-landshuter')
        enabled = {m['id'] for m in junction['movements'] if m.get('enabled')}
        self.assertEqual(len(enabled), 12)
        self.assertFalse(enabled & set(self.decision['withdrawn']))
        self.assertEqual(set(self.decision['withdrawn']), {
            'east-west-straight-entry-1-exit-5', 'west-east-straight-entry-4-exit-2',
            'west-east-straight-entry-4-exit-3', 'west-north-left-entry-4-exit-1'})
        for move in junction['movements']:
            if move['id'] in self.decision['withdrawn']:
                self.assertEqual(move['review']['status'], 'withdrawn')

    def test_current_routes_replay_against_the_runtime_catalog(self):
        cases = self.decision['cases']
        self.assertEqual(len(cases), 27)
        self.assertEqual(tool.replay(catalog(), 'arnulf-landshuter', cases, FIXTURES / 'batch-27'), (12, 15))

    def test_withdrawing_twice_or_an_unknown_movement_is_refused(self):
        with self.assertRaises(ValueError):
            tool.withdraw(catalog(), 'arnulf-landshuter', ['east-west-straight-entry-1-exit-5'], 'x', '2026-12-18')
        with self.assertRaises(ValueError):
            tool.withdraw(catalog(), 'arnulf-landshuter', ['no-such-movement'], 'x', '2026-12-18')

    def test_replay_rejects_a_withdrawn_route_that_still_gets_its_macro(self):
        # Against the catalog before the withdrawal, Entry-1 -> Exit-5 still gets "straight".
        live = deepcopy(catalog())
        junction = next(j for j in live['junctions'] if j['id'] == 'arnulf-landshuter')
        for move in junction['movements']:
            if move['id'] in self.decision['withdrawn']:
                move['enabled'] = True
        case = next(c for c in self.decision['cases'] if c['id'] == 'east-west-straight-entry-1-exit-5')
        self.assertEqual(tool.replay(live, 'arnulf-landshuter', [case], FIXTURES / 'batch-27'), (1, 0))
        with self.assertRaises(ValueError):
            tool.replay(live, 'arnulf-landshuter', [dict(case, id='other')], FIXTURES / 'batch-27')


if __name__ == "__main__":
    unittest.main()
