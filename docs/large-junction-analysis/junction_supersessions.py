"""Explicit, human-decided replacement of live catalog junctions by one new site.

A split junction (e.g. K35/K37 Landsberger Straße / Trappentreustraße) can be
reviewed again as ONE whole junction under a new site id. Its polygon then
overlaps the live halves, so the complete-catalog check would always reject it
as ambiguous. Only the pairs listed in junction-supersessions.json are taken
out of the comparison catalog while that new site is checked; nothing is
inferred from geometry.
"""
import json
from pathlib import Path

PATH = Path(__file__).resolve().parent / 'junction-supersessions.json'


def load():
    return json.loads(PATH.read_text(encoding='utf-8')) if PATH.exists() else {}


def superseded_by(site_ids):
    """Live catalog ids replaced by any of the given site ids."""
    data = load()
    return {old for site_id in site_ids for old in data.get(site_id, {}).get('supersedes', [])}
