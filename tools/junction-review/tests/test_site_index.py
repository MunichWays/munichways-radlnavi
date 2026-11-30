"""Cross-project junction search index."""
from copy import deepcopy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from test_discovery import crossing
from junction_review.discovery import prepare
from junction_review.store import ProjectStore
from junction_review.workspace import Workspace


def store(root, project_id, name, site_id, number=None):
    target = ProjectStore(Path(root) / project_id)
    site = deepcopy(prepare(crossing(), {})[0][0])
    site.update(id=site_id, number=number)
    target.import_dataset(dict(schemaVersion=1, project=dict(id=project_id, city=name), source={}, sites=[site]))
    return target


class SiteIndexTests(unittest.TestCase):
    def test_index_spans_projects_hides_removed_duplicates_and_refreshes_on_change(self):
        with tempfile.TemporaryDirectory() as root:
            main = store(root, 'munich', 'München', 'maximilian-ring', 24)
            area = store(root, 'area-ba11', 'BA11 Milbertshofen', 'osm-junction-1')
            store(root, 'area-ba12', 'BA12 Schwabing', 'osm-junction-2').remove_duplicates(
                {'osm-junction-2': dict(projectId='area-ba11', siteId='osm-junction-1')})
            workspace = Workspace(main)
            index = workspace.site_index()
            self.assertEqual({(s['projectId'], s['id']) for s in index},
                             {('munich', 'maximilian-ring'), ('area-ba11', 'osm-junction-1')})
            k24 = next(s for s in index if s['id'] == 'maximilian-ring')
            self.assertEqual((k24['number'], k24['projectName'], k24['status']), (24, 'München', 'open'))
            # Unchanged projects are served from the cache.
            with patch.object(ProjectStore, 'snapshot', side_effect=AssertionError('re-read')):
                self.assertEqual(workspace.site_index(), index)
            site = area.snapshot()['sites'][0]
            area.save(site['id'], dict(expectedVersion=site['editVersion'], status='confirmed', note='ok'))
            changed = next(s for s in workspace.site_index() if s['id'] == 'osm-junction-1')
            self.assertEqual(changed['status'], 'confirmed')


if __name__ == '__main__':
    unittest.main()
