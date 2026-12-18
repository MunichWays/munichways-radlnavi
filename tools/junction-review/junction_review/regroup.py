"""Move junctions between saved projects, e.g. dissolve a city-wide group into district projects.

Nothing is lost: the frozen base data, edits, decisions, technical evidence and the
site's own technical check folders are copied into the target project; the source
project keeps its frozen import and marks the site as moved (like a removed
duplicate, with the target project). Each moved site must look exactly the same in
its new project, otherwise nothing of that target is changed.
"""
from copy import deepcopy
import json
import shutil

from .model import identifier
from .publication import district_for
from .store import Conflict, atomic_write


def _canonical(site):
    return json.dumps(site, sort_keys=True, ensure_ascii=False)


def move_sites(source, target, site_ids, reason):
    """Move the given sites from source to target; returns their ids."""
    site_ids = list(dict.fromkeys(site_ids))
    if not site_ids:
        return []
    if source.directory == target.directory:
        raise ValueError('Quelle und Ziel sind dasselbe Projekt.')
    with source.lock, target.lock:
        source_state, source_data = source._read()
        target_state, target_data = target._read()
        removed = source_state.get('removedDuplicates', {})
        bases = {s['id']: s for s in source_data['sites']}
        known = {s['id'] for s in target_data['sites']}
        for site_id in site_ids:
            if site_id not in bases or site_id in removed:
                raise KeyError(site_id)
            if site_id in known:
                raise Conflict(f'{site_id} liegt schon im Zielprojekt.')
        before = {s['id']: s for s in source.snapshot()['sites'] if s['id'] in site_ids}

        prefixes = tuple(identifier(site_id) + '-v' for site_id in site_ids)
        folder = source.directory / 'technical'
        for path in (sorted(folder.iterdir()) if folder.exists() else []):
            if path.is_dir() and path.name.startswith(prefixes) and not (target.directory / 'technical' / path.name).exists():
                shutil.copytree(path, target.directory / 'technical' / path.name)

        dataset = deepcopy(target_data)
        dataset['sites'] += [deepcopy(bases[site_id]) for site_id in site_ids]
        target.import_dataset(dataset, refresh=True)
        state, _ = target._read()
        for site_id in site_ids:
            if site_id in source_state['sites']:
                state['sites'][site_id] = deepcopy(source_state['sites'][site_id])
        atomic_write(target.directory / 'project.json', state)

        after = {s['id']: s for s in target.snapshot()['sites'] if s['id'] in site_ids}
        if any(_canonical(after[i]) != _canonical(before[i]) for i in site_ids):
            # Roll the target back; the source is still untouched.
            atomic_write(target.directory / 'project.json', target_state)
            raise ValueError('Verschobene Kreuzung sieht im Zielprojekt anders aus. Nichts übernommen.')
        source.remove_duplicates({site_id: dict(projectId=target.directory.name, siteId=site_id, reason=reason)
                                  for site_id in site_ids})
    return site_ids


def district_projects(workspace, current):
    """{'BA01': project id, ...} for the saved Munich district projects (name starts with the BA number)."""
    found = {}
    for project in workspace.projects(current):
        name = project['name'].strip()
        if name[:2].upper() == 'BA' and name[2:4].isdigit():
            found.setdefault('BA' + name[2:4], project['id'])
    return found


def dissolve_into_districts(workspace, current, source_id, reason, fallback=None):
    """Move every site of a project into the district project containing its centre.

    A site outside all districts, or in a district without project, goes to
    `fallback(site)` -> district id when given, else the move is refused.
    Returns {district id: [site ids]}.
    """
    source = workspace.store(source_id)
    targets = district_projects(workspace, current)
    plan = {}
    for site in source.snapshot()['sites']:
        district = (district_for(site['origin']) or {}).get('id')
        if district not in targets and fallback is not None:
            district = fallback(site)
        if district not in targets:
            raise ValueError(f"Kein Bezirksprojekt für {site['name']} ({district or 'außerhalb'}).")
        plan.setdefault(district, []).append(site['id'])
    for district, site_ids in sorted(plan.items()):
        move_sites(source, workspace.store(targets[district]), site_ids, reason)
    return plan
