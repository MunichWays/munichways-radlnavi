"""Withdraw individual movements of a live junction (branch only, no deployment).

Thomas's re-review of an old junction can keep only its clearly correct movements
(first case: K13 Arnulfstraße / Landshuter Allee, 2026-12-18 — the old four-arm
assignment merged two different western paths, so Entry-1 -> Exit-5 was announced
"geradeaus" although the route bends about 37 degrees left).

The withdrawn movements stay in the catalog with enabled=False and review status
"withdrawn": those routes get normal turn guidance again. Before anything is
written, the CURRENT Standard route of every movement in the junction's original
report is fetched from production and replayed with the production add_guidance
against the changed catalog: a kept movement yields exactly its own macro, every
withdrawn or right-turn route no macro of this junction. The routes are stored as
fixtures so the decision stays reproducible offline (test_review_withdrawals.py).

The review site gets the withdrawals as pair exclusions and its technical evidence
becomes branch-ready; mark_deployed_live.py records it live after the deployment.
"""
import argparse
from copy import deepcopy
from datetime import datetime, timezone
import json
from pathlib import Path
import urllib.request
from unittest.mock import patch

from junction_review.store import ProjectStore, atomic_write
from src.big_junctions import add_guidance, validate_catalog

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[1]
CATALOG = REPO / 'backend/src/big_junctions.json'
PROJECTS = REPO / '.local/junction-review'


def read(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def released(junction):
    """Copy of an earlier released junction with every later recorded withdrawal applied.

    Older batch tests compare the runtime with their frozen proposals; withdrawn
    movements are the only allowed difference (review-batch-*-withdrawal.json).
    """
    expected = deepcopy(junction)
    for path in sorted(ROOT.glob('review-batch-*-withdrawal.json')):
        decision = read(path)
        if decision['junctionId'] != junction['id']:
            continue
        for move in expected['movements']:
            if move['id'] in decision['withdrawn']:
                move['enabled'] = False
                move['review'] = dict(status='withdrawn', date=decision['date'], evidence=decision['reason'])
        expected['enabled'] = any(m.get('enabled') for m in expected['movements'])
    return expected


def withdraw(catalog, junction_id, movement_ids, reason, date):
    """Changed copy of the catalog; every named movement must be enabled before."""
    result = deepcopy(catalog)
    junction = next(j for j in result['junctions'] if j['id'] == junction_id)
    moves = {m['id']: m for m in junction['movements']}
    for movement_id in movement_ids:
        move = moves.get(movement_id)
        if move is None or not move.get('enabled'):
            raise ValueError('Not an enabled movement: ' + movement_id)
        move['enabled'] = False
        move['review'] = dict(status='withdrawn', date=date, evidence=reason)
    junction['enabled'] = any(m.get('enabled') for m in junction['movements'])
    validate_catalog(result)
    return result


def replay(catalog, junction_id, cases, fixtures):
    """(kept, others): kept movements yield exactly their macro, all other routes none of this junction."""
    junction = next(j for j in catalog['junctions'] if j['id'] == junction_id)
    enabled = {m['id']: m['movement'] for m in junction['movements'] if m.get('enabled')}
    kept = others = 0
    with patch('src.big_junctions.catalog', return_value=catalog):
        for case in cases:
            payload = read(Path(fixtures) / case['fixture'])
            result = add_guidance(deepcopy(payload))
            hits = [(h['id'], h['movement']) for h in (result or {}).get('routes', [{}])[0].get('guidance', {}).get('junctions', [])]
            own = [h for h in hits if h[0] == junction_id]
            if case['id'] in enabled:
                if own != [(junction_id, enabled[case['id']])]:
                    raise ValueError(f"Kept movement without its macro {hits}: {case['fixture']}")
                kept += 1
            else:
                if own:
                    raise ValueError(f"Withdrawn/other route still gets a macro {hits}: {case['fixture']}")
                others += 1
    return kept, others


def fetch(url, path):
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'MunichWays-Junction-Review/1.0'}),
                                timeout=60) as response:
        payload = json.load(response)
    if payload.get('code') != 'Ok':
        raise ValueError('Routing response ' + str(payload.get('code')))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False) + '\n', encoding='utf-8')


def run(args):
    now = datetime.now(timezone.utc)
    report = read(ROOT / args.report)
    record = next(r for r in report['junctions'] if r['id'] == args.junction)
    cases = [dict(id=m['id'], fixture=f"{args.junction}-{m['id']}.json", url=m['url'], kind=m['kind'],
                  entryLabel=m['entryLabel'], exitLabel=m['exitLabel']) for m in record['movements'] if m.get('url')]
    fixtures = REPO / 'backend/tests/fixtures/big-junctions' / args.batch
    manifest_path = ROOT / (args.prefix + '-withdrawal.json')
    if fixtures.exists() or manifest_path.exists():
        raise ValueError(args.batch + ' evidence already exists')
    current = read(CATALOG)
    result = withdraw(current, args.junction, args.movement, args.reason, now.date().isoformat())
    result['version'] = args.catalog_version
    staging = Path(str(fixtures) + '.staging')
    for case in cases:
        fetch(case['url'], staging / case['fixture'])
    kept, others = replay(result, args.junction, cases, staging)
    print(f'Replay: {kept} kept movements exact, {others} other routes without a macro of {args.junction}.', flush=True)

    store = ProjectStore(PROJECTS / args.project)
    with store.lock:
        state, dataset = store._read()
        base = next(s for s in dataset['sites'] if s['id'] == args.junction)
        edit = state['sites'].setdefault(args.junction, {})
        site = next(s for s in store.snapshot()['sites'] if s['id'] == args.junction)
        if not site['evidenceCurrent']:
            raise ValueError('Review evidence is not current: ' + args.junction)
        evidence = edit.setdefault('technicalEvidence', deepcopy(base.get('evidence') or {}))
        labels = {}
        for move in evidence['movements']:
            if move['id'] in args.movement:
                move.update(enabled=False, reason=args.reason, reviewDecision='withdrawn')
                labels[move['id']] = (move['entryLabel'], move['exitLabel'])
        if set(labels) != set(args.movement):
            raise ValueError('Movement missing in the review evidence')
        count = sum(bool(m.get('enabled')) for m in next(j for j in result['junctions'] if j['id'] == args.junction)['movements'])
        evidence.update(branchMovements=count, deploymentStatus='branch-ready', backendVersion=args.version,
                        deployment=f'Im Branch geändert: {len(args.movement)} Fahrbeziehungen zurückgezogen, '
                                   f'{count} bleiben; Backend {args.version}; Deployment ausstehend')
        known = {(m['entryLabel'], m['exitLabel']) for m in edit.get('movementExclusions', [])}
        edit['movementExclusions'] = edit.get('movementExclusions', []) + [
            dict(entryLabel=entry, exitLabel=exit_, reason=args.reason, at=now.isoformat())
            for entry, exit_ in labels.values() if (entry, exit_) not in known]
        edit['version'] = site['editVersion'] + 1
        edit.setdefault('history', []).append(dict(at=now.isoformat(), action='live-movements-withdrawn',
            movements=sorted(args.movement), backendVersion=args.version, authorization=args.authorization))
        staging.rename(fixtures)
        atomic_write(CATALOG, result)
        atomic_write(manifest_path, dict(junctionId=args.junction, number=site.get('number'), backendVersion=args.version,
            catalogVersion=args.catalog_version, status='branch-ready', date=now.date().isoformat(),
            authorization=args.authorization, reason=args.reason, batch=args.batch, withdrawn=sorted(args.movement),
            keptMovements=count, cases=[{k: v for k, v in c.items() if k != 'url'} | dict(url=c['url']) for c in cases],
            replay=dict(kept=kept, others=others)))
        atomic_write(store.directory / 'project.json', state)
    print(f'Withdrawn {len(args.movement)} movements of {args.junction}; {count} stay enabled.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--junction', required=True)
    parser.add_argument('--movement', action='append', required=True)
    parser.add_argument('--project', required=True, help='review project folder, e.g. munich')
    parser.add_argument('--report', required=True, help='original route report with the movement URLs')
    parser.add_argument('--batch', required=True)
    parser.add_argument('--prefix', required=True)
    parser.add_argument('--version', required=True)
    parser.add_argument('--catalog-version', required=True)
    parser.add_argument('--reason', required=True)
    parser.add_argument('--authorization', required=True)
    run(parser.parse_args())
