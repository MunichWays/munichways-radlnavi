from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from test_discovery import crossing
from junction_review.discovery import prepare
from junction_review.regroup import dissolve_into_districts, move_sites
from junction_review.store import Conflict, ProjectStore
from junction_review.workspace import Workspace


def project(root, folder, name, sites):
    store = ProjectStore(Path(root) / folder)
    store.import_dataset(dict(schemaVersion=1, project=dict(id=folder, city=name), source=dict(adapter='test'), sites=sites))
    return store


def site(site_id, x=0.0):
    base = prepare(crossing(), {})[0][0]
    return dict(base, id=site_id, name=f'Kreuzung {site_id}', origin=[base['origin'][0] + x, base['origin'][1]])


class RegroupTests(unittest.TestCase):
    def test_moved_site_keeps_decision_evidence_and_check_folder(self):
        with tempfile.TemporaryDirectory() as root:
            source = project(root, 'munich', 'München Initial Teil 1', [site('a'), site('b')])
            target = project(root, 'area-1', 'BA09 Neuhausen-Nymphenburg', [site('c')])
            source.save('a', dict(expectedVersion=0, status='confirmed', note='geprüft'))
            folder = source.directory / 'technical' / 'a-v1-20261218T000000Z'
            folder.mkdir(parents=True)
            (folder / 'result.json').write_text('{}', encoding='utf-8')
            before = next(s for s in source.snapshot()['sites'] if s['id'] == 'a')
            move_sites(source, target, ['a'], 'Gruppe aufgelöst')
            moved = next(s for s in target.snapshot()['sites'] if s['id'] == 'a')
            self.assertEqual(moved, before)
            self.assertEqual(moved['decision']['note'], 'geprüft')
            self.assertTrue((target.directory / 'technical' / 'a-v1-20261218T000000Z' / 'result.json').exists())
            self.assertEqual([s['id'] for s in source.snapshot()['sites']], ['b'])
            self.assertEqual([s['id'] for s in target.snapshot()['sites']], ['c', 'a'])
            # The source keeps its frozen import and records where the site went.
            state, data = source._read()
            self.assertIn('a', {s['id'] for s in data['sites']})
            self.assertEqual(state['removedDuplicates']['a']['projectId'], 'area-1')
            with self.assertRaises(KeyError):
                move_sites(source, target, ['a'], 'zweimal')
            other = project(root, 'area-2', 'BA10 Moosach', [site('b')])
            with self.assertRaises(Conflict):
                move_sites(source, other, ['b'], 'schon vorhanden')

    def test_dissolve_assigns_every_site_to_its_district_project(self):
        with tempfile.TemporaryDirectory() as root:
            source = project(root, 'munich', 'München Initial Teil 1', [site('a', .1), site('b', .2), site('c', .3)])
            ba01 = project(root, 'area-1', 'BA01 Altstadt-Lehel', [site('x')])
            ba09 = project(root, 'area-9', 'BA09 Neuhausen-Nymphenburg', [site('y')])
            districts = {'a': 'BA01', 'b': 'BA09', 'c': None}
            with patch('junction_review.regroup.district_for', side_effect=lambda origin: None):
                with self.assertRaises(ValueError):  # Outside every district and no fallback.
                    dissolve_into_districts(Workspace(source), source, 'munich', 'test')
            self.assertEqual(len(source.snapshot()['sites']), 3)

            by_origin = {round(s['origin'][0], 6): s['id'] for s in source.snapshot()['sites']}
            lookup = lambda origin: {'id': districts[by_origin[round(origin[0], 6)]]} if districts[by_origin[round(origin[0], 6)]] else None
            with patch('junction_review.regroup.district_for', side_effect=lookup):
                plan = dissolve_into_districts(Workspace(source), source, 'munich', 'Gruppe aufgelöst',
                                               fallback=lambda s: 'BA09')
            self.assertEqual(plan, {'BA01': ['a'], 'BA09': ['b', 'c']})
            self.assertEqual(source.snapshot()['sites'], [])
            self.assertEqual({s['id'] for s in ProjectStore(ba01.directory).snapshot()['sites']}, {'x', 'a'})
            self.assertEqual({s['id'] for s in ProjectStore(ba09.directory).snapshot()['sites']}, {'y', 'b', 'c'})


if __name__ == '__main__':
    unittest.main()
