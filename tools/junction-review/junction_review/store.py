"""File-based projects: immutable imports, separate edits, explicit decisions."""
from copy import deepcopy
from datetime import date, datetime, timezone
import json
import os
from pathlib import Path
import tempfile
from threading import RLock

from .geometry import relocate_gates
from .model import STATUSES, digest, effective_site as model_effective_site, geometry_fingerprint, validate_dataset, validate_site
from .discovery import describe_arms
from .gate_edit import draft_geometry, edit_gate, geometry_of, movement_changed


class Conflict(ValueError):
    pass


def effective_site(base, state):
    site = model_effective_site(base, state)
    descriptions = describe_arms(base)
    if descriptions:
        site['armDescriptions'] = deepcopy(descriptions)
    return site


def now():
    return datetime.now(timezone.utc).isoformat()


def atomic_write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temp = tempfile.mkstemp(prefix=path.name, suffix='.tmp', dir=path.parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8', newline='\n') as stream:
            json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)
            stream.write('\n')
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


class ProjectStore:
    def __init__(self, directory):
        self.directory = Path(directory).resolve()
        self.lock = RLock()

    def _read(self):
        path = self.directory / 'project.json'
        if not path.exists():
            raise ValueError('Projekt fehlt. Zuerst eine Bildrunde importieren.')
        project = json.loads(path.read_text(encoding='utf-8'))
        dataset = json.loads((self.directory / 'imports' / (project['dataset'] + '.json')).read_text(encoding='utf-8'))
        return project, dataset

    def import_dataset(self, dataset, refresh=False):
        validate_dataset(dataset)
        with self.lock:
            identity = digest(dataset)
            path = self.directory / 'project.json'
            state = dict(schemaVersion=1, dataset=identity, sites={})
            if path.exists():
                state, old = self._read()
                if old['project']['id'] != dataset['project']['id']:
                    raise Conflict('In diesem Verzeichnis liegt ein anderes Projekt.')
                if state['dataset'] == identity:
                    return False
                if not refresh:
                    raise Conflict('Import geändert. Explizit --refresh verwenden; bisherige Daten bleiben erhalten.')
                old_by_id = {s['id']: s for s in old['sites']}
                new_ids = {s['id'] for s in dataset['sites']}
                if set(old_by_id) - new_ids:
                    raise Conflict('Ein Refresh darf bestehende Kreuzungen nicht entfernen. Neues Projekt für Teilmengen anlegen.')
                for base in dataset['sites']:
                    previous = old_by_id.get(base['id'])
                    if previous and previous['sourceFingerprint'] != base['sourceFingerprint']:
                        edit = state['sites'].setdefault(base['id'], {})
                        before = effective_site(previous, edit)
                        edit.setdefault('history', []).append(dict(at=now(), action='source-refresh',
                            previousGeometry={k: before[k] for k in ('polygon', 'gates', 'logicalArms', 'geometryRevision')},
                            previousDecision=before['decision'], previousSource=previous['sourceFingerprint']))
                        edit.pop('geometry', None)
                        edit['version'] = before['editVersion'] + 1
                        edit['geometryRevision'] = max(before['geometryRevision'] + 1, base['geometryRevision'])
                state['dataset'] = identity
            # The active pointer and edits are committed together only after the immutable import exists.
            archive = self.directory / 'imports' / (identity + '.json')
            if not archive.exists():
                atomic_write(archive, dataset)
            atomic_write(path, state)
            return True

    def snapshot(self):
        with self.lock:
            project, dataset = self._read()
            metadata = deepcopy(dataset['project'])
            metadata['name'] = project.get('projectName', metadata.get('name', metadata['city']))
            return dict(project=metadata, source=dataset['source'],
                sites=[effective_site(s, project['sites'].get(s['id'], {})) for s in dataset['sites']
                       if s['id'] not in project.get('removedDuplicates', {})])

    def remove_duplicates(self, duplicates):
        """Remove from the active project; retain frozen imports, edits and decisions."""
        with self.lock:
            state, dataset = self._read()
            known = {s['id'] for s in dataset['sites']}
            if set(duplicates) - known:
                raise ValueError('Unbekannte Kreuzung beim Entfernen von Duplikaten.')
            removed = state.setdefault('removedDuplicates', {})
            for site_id, owner in duplicates.items():
                removed.setdefault(site_id, dict(**owner, at=now()))
            atomic_write(self.directory / 'project.json', state)

    def set_exclusions(self, site_id, payload):
        """Explicit human entry/exit pair exclusions with a reason; no geometry change."""
        exclusions = payload.get('exclusions')
        if not isinstance(exclusions, list) or len(exclusions) > 100:
            raise ValueError('Ungültige Ausschlussliste.')
        with self.lock:
            project, dataset = self._read()
            base = next((s for s in dataset['sites'] if s['id'] == site_id), None)
            if base is None or site_id in project.get('removedDuplicates', {}):
                raise KeyError(site_id)
            state = deepcopy(project['sites'].get(site_id, {}))
            current = effective_site(base, state)
            if type(payload.get('expectedVersion')) is not int or payload['expectedVersion'] != current['editVersion']:
                raise Conflict('Inzwischen geändert. Ansicht neu laden, bevor du speicherst.')
            kinds = {g['label']: g['kind'] for g in current['gates']}
            previous = {(m['entryLabel'], m['exitLabel']): m for m in state.get('movementExclusions', [])}
            result, seen = [], set()
            for item in exclusions:
                entry, exit, reason = (item.get(k) if isinstance(item, dict) else None for k in ('entryLabel', 'exitLabel', 'reason'))
                if kinds.get(entry) != 'entry' or kinds.get(exit) != 'exit':
                    raise ValueError('Ausschluss braucht einen vorhandenen Entry und Exit.')
                if not isinstance(reason, str) or not reason.strip() or len(reason) > 1000:
                    raise ValueError(f'Bitte einen kurzen Grund für {entry} → {exit} angeben.')
                if (entry, exit) in seen:
                    raise ValueError(f'{entry} → {exit} ist doppelt angegeben.')
                seen.add((entry, exit))
                old = previous.get((entry, exit))
                result.append(dict(entryLabel=entry, exitLabel=exit, reason=reason.strip(),
                                   at=old['at'] if old and old['reason'] == reason.strip() else now()))
            if result == state.get('movementExclusions', []):
                raise ValueError('Keine Änderung zum Speichern.')
            state['movementExclusions'] = result
            state['version'] = current['editVersion'] + 1
            state.setdefault('history', []).append(dict(at=now(), action='movement-exclusions',
                exclusions=[f"{m['entryLabel']} → {m['exitLabel']}: {m['reason']}" for m in result]))
            project['sites'][site_id] = state
            atomic_write(self.directory / 'project.json', project)
            return effective_site(base, state)

    def rename(self, name, expected_name):
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 120 or any(ord(c) < 32 for c in name):
            raise ValueError('Bitte einen Projektnamen mit 1 bis 120 Zeichen eingeben.')
        name = name.strip()
        with self.lock:
            state, _ = self._read()
            previous = self.snapshot()['project']['name']
            if previous != expected_name:
                raise Conflict('Projektname inzwischen geaendert. Ansicht neu laden.')
            if previous != name:
                state['projectName'] = name
                state.setdefault('projectHistory', []).append(dict(at=now(), action='rename', previousName=previous, name=name))
                atomic_write(self.directory / 'project.json', state)
            return self.snapshot()

    def carry_edits(self, other):
        """Explicitly preserve local work when expanding a pilot into a full project."""
        with other.lock:
            previous, source = other._read()
        with self.lock:
            project, dataset = self._read()
            old = {s['id']: s for s in source['sites']}
            new = {s['id']: s for s in dataset['sites']}
            count = 0
            for site_id, edit in previous['sites'].items():
                if not edit.get('decision') and not edit.get('geometry'):
                    continue
                if site_id not in new or old[site_id]['sourceFingerprint'] != new[site_id]['sourceFingerprint']:
                    raise Conflict('Lokale Prüfung mit abweichender Quelle separat erhalten: ' + site_id)
                existing = project['sites'].get(site_id)
                if existing and existing != edit:
                    raise Conflict('Beide Projekte haben Änderungen; getrennt erhalten: ' + site_id)
                if not existing:
                    project['sites'][site_id] = deepcopy(edit)
                    count += 1
            if count:
                atomic_write(self.directory / 'project.json', project)
            return count

    def import_technical(self, report):
        if report.get('status') != 'complete' or report.get('runtimeModified') is not False:
            raise ValueError('Nur abgeschlossene, nicht aktivierende Prüfberichte übernehmen.')
        with self.lock:
            project, dataset = self._read()
            bases = {s['id']: s for s in dataset['sites']}
            changed = 0
            for record in report['junctions']:
                base = bases[record['id']]
                edit = project['sites'].setdefault(record['id'], {})
                site = effective_site(base, edit)
                binding = record['reviewBinding']
                if site['status'] != 'confirmed' or not site['decisionCurrent'] or any(binding[k] != site[k] for k in ('geometryFingerprint', 'sourceFingerprint')):
                    raise Conflict('Prüfbericht passt nicht mehr zur bestätigten Geometrie: ' + record['id'])
                report_hash = digest(record)
                if edit.get('technicalReportFingerprint') == report_hash:
                    continue
                moves = record['movements']
                attempts = [m for m in moves if m['kind'] in ('left', 'straight')]
                passed = sum(bool(m.get('enabled')) for m in attempts)
                edit['technicalEvidence'] = dict(**binding,
                    technical=f'{passed}/{len(attempts)} Links-/Geradeausbeziehungen technisch bestanden',
                    deployment='Technisch geprüft · noch nicht aktiviert / deployed', deploymentStatus='not-live',
                    liveMovements=0, rechecks=[], movements=deepcopy(moves), fieldTests=[],
                    branchMovements=0, checkedAt=report.get('completedAt'), backendVersion=None,
                    normalGuidanceGates=record.get('normalGuidanceGates', []), logicalArms=record.get('logicalArms', {}))
                edit['technicalReportFingerprint'] = report_hash
                if record.get('guidanceReview'):
                    edit['technicalEvidence']['guidanceReview'] = deepcopy(record['guidanceReview'])
                covered = sum(m.get('coverageStatus') in ('covered-equivalent-entry', 'covered-equivalent-entry-exit') for m in moves)
                if covered:
                    edit['technicalEvidence']['technical'] += f'; {covered} weitere Routen über gleichwertige Zufahrt abgedeckt'
                edit['version'] = site['editVersion'] + 1
                edit.setdefault('history', []).append(dict(at=now(), action='technical-check', reportFingerprint=report_hash))
                changed += 1
            if changed:
                atomic_write(self.directory / 'project.json', project)
            return changed

    def save(self, site_id, payload, preview=False):
        with self.lock:
            project, dataset = self._read()
            if site_id in project.get('removedDuplicates', {}):
                raise Conflict('Dieses Duplikat wurde entfernt. Bitte das ursprüngliche Projekt öffnen.')
            base = next((s for s in dataset['sites'] if s['id'] == site_id), None)
            if base is None:
                raise KeyError(site_id)
            state = deepcopy(project['sites'].get(site_id, {}))
            current = effective_site(base, state)
            if type(payload.get('expectedVersion')) is not int or payload['expectedVersion'] != current['editVersion']:
                raise Conflict('Inzwischen geändert. Ansicht neu laden, bevor du speicherst.')
            edited = deepcopy(current)
            if 'geometry' in payload or 'gateEdit' in payload:
                if current.get('geometryMode', 'editable') != 'editable':
                    raise ValueError('Für diesen Fall liegt keine bearbeitbare Geometrie vor.')
                if 'geometry' in payload:
                    edited = draft_geometry(current,payload['geometry'])
                if 'gateEdit' in payload:
                    edited = edit_gate(edited,payload['gateEdit'])
            elif 'polygon' in payload and payload['polygon'] != current['polygon']:
                if current.get('geometryMode', 'editable') != 'editable':
                    raise ValueError('Für diesen Fall liegt noch keine bearbeitbare Geometrie vor.')
                edited['polygon'] = payload['polygon']
                edited['gates'] = relocate_gates(current, edited['polygon'])
                validate_site(edited)
            changed = geometry_fingerprint(edited) != current['geometryFingerprint']
            if changed:
                state['geometry'] = geometry_of(edited)
                state['geometryRevision'] = current['geometryRevision'] + 1
            if preview:
                return effective_site(base, state)
            status = payload.get('status')
            if status is not None:
                if status not in STATUSES:
                    raise ValueError('Unbekannter Prüfstatus.')
                if status == 'confirmed' and current.get('geometryMode', 'editable') == 'none':
                    raise ValueError('Ohne Geometrie ist keine Sichtfreigabe möglich. Zuerst Fläche und Anschlüsse vorbereiten.')
                note = payload.get('note', '').strip()
                if len(note) > 10000:
                    raise ValueError('Kommentar zu lang.')
                if status in ('deferred', 'excluded') and not note:
                    raise ValueError('Bitte einen kurzen Grund angeben.')
                deferred_until = payload.get('deferredUntil') or None
                if deferred_until:
                    date.fromisoformat(deferred_until)
                    if status != 'deferred':
                        raise ValueError('Wiedervorlage gehört zum Status Zurückgestellt.')
                state['decision'] = dict(status=status, note=note, deferredUntil=deferred_until,
                    at=now(), geometryFingerprint=geometry_fingerprint(edited), sourceFingerprint=base['sourceFingerprint'])
            elif not changed:
                raise ValueError('Keine Änderung zum Speichern.')
            state['version'] = current['editVersion'] + 1
            state.setdefault('history', []).append(dict(at=now(), action='geometry-and-decision' if changed and status else (
                'geometry' if changed else 'decision'), previousGeometryFingerprint=current['geometryFingerprint'],
                previousDecision=current['decision'], geometryFingerprint=geometry_fingerprint(edited),
                previousGeometry={k: current[k] for k in ('polygon', 'gates', 'logicalArms', 'geometryRevision')} if changed else None,
                gateChanges=dict(added=[g['label'] for g in edited['gates'] if g['id'] not in {x['id'] for x in current['gates']}],
                                 removed=[g['label'] for g in current['gates'] if g['id'] not in {x['id'] for x in edited['gates']}],
                                 moved=[g['label'] for g in edited['gates'] if g['id'] in {x['id'] for x in current['gates']} and movement_changed(next((old for old in current['gates'] if old['id']==g['id']),None),g)]) if changed else None,
                decision=deepcopy(state.get('decision')) if status else None))
            project['sites'][site_id] = state
            atomic_write(self.directory / 'project.json', project)
            return effective_site(base, state)
