"""#321: the tile build exports the rating of every coloured way for the API."""

from array import array
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from rating_report import Report  # noqa: E402


class WayRatingsExportTest(unittest.TestCase):
    def test_writes_rating_and_source_per_way(self):
        report = Report.__new__(Report)
        report.tile_ends = (array("b", [2, -1, -2, 1]), array("q"), array("q"), array("f"))
        # Way 7 twice (written per part): the first row counts.
        report.way_ratings = (array("q", [7, 8, 9, 7]), array("b", [True, False, True, False]))
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "cycling-rating-ways.sqlite"
            path.write_text("old")
            report.write_way_ratings(path, {"rules_version": "v20", "osm_timestamp": "2026-12-01", "km": 1})
            con = sqlite3.connect(path)
            rows = con.execute("SELECT id, rating, formula FROM way_rating ORDER BY id").fetchall()
            meta = dict(con.execute("SELECT key, value FROM meta"))
            con.close()
        self.assertEqual([(7, 2, 1), (8, -1, 0), (9, -2, 1)], rows)
        self.assertEqual({"rules_version": "v20", "osm_timestamp": "2026-12-01"}, meta)


if __name__ == "__main__":
    unittest.main()
