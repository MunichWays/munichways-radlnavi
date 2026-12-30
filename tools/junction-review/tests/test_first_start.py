from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from junction_review import __main__ as cli
from junction_review.store import ProjectStore

REPO = Path(__file__).resolve().parents[3]
EXAMPLE = 'docs/large-junction-analysis/review-batch-09-nine-lanes-images/review-data.json'


class FirstStartTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        (self.root / EXAMPLE).parent.mkdir(parents=True)
        shutil.copy2(REPO / EXAMPLE, self.root / EXAMPLE)

    def start(self, *args):
        with patch.object(cli, '__file__', str(self.root / 'tools/junction-review/junction_review/__main__.py')), \
                patch.object(cli, 'create_server', return_value=MagicMock(server_port=0)) as server, \
                patch.object(sys, 'argv', ['run.py', 'start', *args]), patch('builtins.print'):
            cli.main()
        return server

    def test_fresh_checkout_opens_the_example_and_keeps_later_edits(self):
        self.start().assert_called_once()
        store = ProjectStore(self.root / '.local/junction-review/munich')
        site = store.snapshot()['sites'][0]
        self.assertEqual([s['number'] for s in store.snapshot()['sites']], [47, 48, 49, 50])
        store.save(site['id'], dict(expectedVersion=site['editVersion'], status='confirmed', note=''))
        self.start()
        self.assertEqual(store.snapshot()['sites'][0]['status'], 'confirmed')

    def test_mistyped_project_is_not_created(self):
        with patch('sys.stderr'), self.assertRaises(SystemExit):
            self.start('--project', str(self.root / 'other'))
        self.assertFalse((self.root / 'other/project.json').exists())


if __name__ == '__main__':
    unittest.main()
