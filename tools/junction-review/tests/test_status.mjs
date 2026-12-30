import test from 'node:test';
import assert from 'node:assert/strict';
import {specialCase, totalOverview, viewStatus} from '../junction_review/web/app.js';

const confirmed = {status: 'confirmed', evidenceCurrent: false, technicalStatus: 'not-run'};
test('a confirmation counts as technically checked only with current evidence', () => {
  assert.equal(viewStatus(confirmed), 'confirmed');
  assert.equal(viewStatus({...confirmed, evidenceCurrent: true, technicalStatus: '8/8 Links-/Geradeausbeziehungen technisch bestanden'}), 'checked');
  // Changed geometry: old evidence is no longer current.
  assert.equal(viewStatus({...confirmed, evidenceCurrent: false, technicalStatus: 'not-run', evidence: {technical: 'alt'}}), 'confirmed');
  assert.equal(viewStatus({status: 'open', evidenceCurrent: true, technicalStatus: 'x'}), 'open');
  assert.equal(viewStatus({status: 'excluded', evidenceCurrent: true, technicalStatus: 'Keine Aktivierung vorgesehen: ausgeschlossen'}), 'excluded');
});
test('live only for the current geometry, branch activation stays checked', () => {
  const current = {...confirmed, evidenceCurrent: true, technicalStatus: '8/8 bestanden'};
  assert.equal(viewStatus({...current, deploymentStatus: 'live'}), 'live');
  assert.equal(viewStatus({...current, deploymentStatus: 'branch-ready'}), 'checked');
  assert.equal(viewStatus({...current, technicalStatus: 'not-run', deploymentStatus: 'live'}), 'live');
  assert.equal(viewStatus({...confirmed, deploymentStatus: 'older-geometry'}), 'confirmed');
  assert.equal(viewStatus({status: 'excluded', evidenceCurrent: true, deploymentStatus: 'live'}), 'excluded');
  assert.equal(specialCase({...current, deploymentStatus: 'live', evidence: {appCheck: {standard: false}}}), false);
});
test('special cases stay visible among checked junctions', () => {
  const checked = {...confirmed, evidenceCurrent: true, technicalStatus: '3/8 … · Sonderfall'};
  assert.equal(specialCase({...checked, evidence: {appCheck: {standard: false}}}), true);
  assert.equal(specialCase({...checked, evidence: {appCheck: {standard: true}}}), false);
  assert.equal(specialCase({...checked, technicalStatus: 'Technisch zurückgestellt: 5 Richtungen', evidence: {}}), true);
  assert.equal(specialCase(confirmed), false);
});
test('overview lists unfinished junctions of all projects, due ones first', () => {
  const site = (projectName, name, extra) => ({projectId: projectName, projectName, id: name, name, status: 'open', ...extra});
  const live = {status: 'confirmed', evidenceCurrent: true, deploymentStatus: 'live', technicalStatus: '8/8'};
  const result = totalOverview([
    site('BA16', 'Wartet', {status: 'deferred', deferredUntil: '2027-02-01'}),
    site('BA16', 'Heute', {status: 'deferred', deferredUntil: '2026-12-30'}),
    site('BA16', 'Ohne Datum', {status: 'deferred'}), site('BA16', 'Offen', {}),
    site('BA02', 'Technik fehlt', {status: 'confirmed'}), site('BA02', 'Fertig', live),
    site('BA03', 'Raus', {status: 'excluded'})], '2026-12-30');
  assert.deepEqual(result.projects.map(p => [p.name, p.total, p.todo.map(s => s.name)]),
    [['BA02', 2, ['Technik fehlt']], ['BA03', 1, []], ['BA16', 4, ['Offen', 'Heute', 'Ohne Datum', 'Wartet']]]);
  assert.deepEqual([result.due, result.waiting, result.projects[0].counts.live], [4, 1, 1]);
});
