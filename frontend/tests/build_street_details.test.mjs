import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { prepareSnapshot, buildSnapshot, prepareNetwork } from '../build_street_details.mjs';
import { hasStreetDetailsUpdate } from '../check_street_details_update.mjs';

// Smallest valid network: one Hauptstrecke on way 90, one way of the Bezirksnetz.
const line = (lat, from = 11.5, to = 11.6) => [[from, lat], [to, lat]];
const entries = list => ({ type: 'FeatureCollection', schema: 'munichways-v21', schemaVersion: 1, features: list.map(([netz, ids, names]) => ({ type: 'Feature',
  properties: { munichways_netz_ist: netz, munichways_strecken_ist: names, osm_ids: ids }, geometry: { type: 'MultiLineString', coordinates: ids.map(id => line(48 + id / 1000)) } })) });
const mainRoutes = list => ({ type: 'FeatureCollection', schema: 'munichways-hauptstrecken', schemaVersion: 1, features: list.map(([name, number, osm_ids, coordinates]) => ({
  type: 'Feature', properties: { name, number, link: 'https://www.munichways.de/?a=1&b=2', osm_ids }, geometry: { type: 'MultiLineString', coordinates } })) });
const v21 = Buffer.from(JSON.stringify(entries([['Hauptstrecke', [90], ['Radl-Stammstrecke']], ['Bezirksstrecke', [91]]])));
const routes = Buffer.from(JSON.stringify(mainRoutes([['Radl-Stammstrecke', 'RV04', [90], [line(48.09)]]])));
const sources = v20 => ({ v20: Buffer.from(v20), v21, routes });
/** Answers all three downloads; only V20 comes from the test. */
const withNetwork = (answer, calls = []) => async (url, options) => {
  calls.push({ url, options });
  if (url.endsWith('/MunichWays_V21.geojson')) return new Response(v21);
  if (url.endsWith('/Hauptstrecken.geojson')) return new Response(routes);
  return answer(url, options);
};

test('weekly V20 check compares content with the deployed processor snapshot', async () => {
  const raw = Buffer.from(JSON.stringify({ type: 'FeatureCollection', features: [feature('8069545', { osm_class_bicycle: '-1' })] }));
  const current = prepareSnapshot(sources(raw), {}).manifest;
  for (const [snapshot, expected] of [[current.snapshot, false], ['0'.repeat(64), true]]) {
    const calls = [];
    const changed = await hasStreetDetailsUpdate({ retryDelayMs: 0, fetchImpl: withNetwork(async url =>
      new Response(url.endsWith('/manifest.json') ? JSON.stringify({ schemaVersion: 1, snapshot }) : raw), calls) });
    assert.equal(changed, expected);
    assert.deepEqual(calls.map(call => call.url), ['https://www.munichways.de/App/IST_RadlVorrangNetz_Oberbayern_V20.geojson',
      'https://github.com/MunichWays/munichways-daten/releases/latest/download/MunichWays_V21.geojson',
      'https://github.com/MunichWays/munichways-daten/releases/latest/download/Hauptstrecken.geojson',
      'https://radlnavi.munichways.de/street-details/manifest.json']);
    assert.ok(calls.every(call => call.options.cache === 'no-store'));
  }
});

test('weekly V20 check fails on unavailable or invalid data instead of deploying', async () => {
  await assert.rejects(hasStreetDetailsUpdate({ retryDelayMs: 0, fetchImpl: withNetwork(async () => new Response('', { status: 503 })) }), /V20 download failed: HTTP 503/);
  await assert.rejects(hasStreetDetailsUpdate({ retryDelayMs: 0, fetchImpl: withNetwork(async () => new Response('{"type":"FeatureCollection","features":[]}')) }), /nonempty FeatureCollection/);
  const raw = JSON.stringify({ type: 'FeatureCollection', features: [feature()] });
  await assert.rejects(hasStreetDetailsUpdate({ retryDelayMs: 0, fetchImpl: withNetwork(async url =>
    new Response(url.endsWith('/manifest.json') ? '{"snapshot":"invalid"}' : raw)) }), /Invalid deployed street data manifest/);
  await assert.rejects(hasStreetDetailsUpdate({ retryDelayMs: 0, fetchImpl: async url =>
    url.includes('releases') ? new Response('Not Found', { status: 404 }) : new Response(raw) }), /(V21|Hauptstrecken) download failed: HTTP 404/);
});

test('an HTML page instead of V20 is retried once, then reported clearly (13.12.2026)', async t => {
  t.mock.method(console, 'warn', () => {});
  const html = () => new Response('<!DOCTYPE html><html>Wartung</html>', { headers: { 'content-type': 'text/html' } });
  let calls = 0;
  await assert.rejects(hasStreetDetailsUpdate({ retryDelayMs: 0, fetchImpl: withNetwork(async () => { calls++; return html(); }) }),
    /no GeoJSON but "<!DOCTYPE html><html>Wartung<\/html>" \(content-type text\/html\), probably a maintenance/);
  assert.equal(calls, 2);
  // A passing hiccup is bridged: the second download is valid.
  const raw = JSON.stringify({ type: 'FeatureCollection', features: [feature()] });
  const snapshot = prepareSnapshot(sources(raw), {}).manifest.snapshot;
  const answers = [html(), new Response(raw), new Response(JSON.stringify({ schemaVersion: 1, snapshot }))];
  assert.equal(await hasStreetDetailsUpdate({ retryDelayMs: 0, fetchImpl: withNetwork(async () => answers.shift()) }), false);
  assert.equal(answers.length, 0);
});

const feature = (id = '123', properties = {}) => ({ type: 'Feature', properties: { osm_id: id,
  osm_name: 'Testweg', munichways_id: 'shared', munichways_current: 'Text', ...properties },
geometry: { type: 'LineString', coordinates: [[11.5, 48.1], [11.6, 48.2]] } });

test('keeps Jahnstraße in Olching red without class:bicycle or MunichWays details', async () => {
  const jahnstrasse = JSON.parse(await readFile(new URL('../src/fixtures/street-olching-jahnstrasse.json', import.meta.url)));
  const result = prepare([jahnstrasse]);
  assert.equal(result.geometry.features[0].id, 'osm_8059921');
  assert.equal(result.geometry.features[0].properties.color, 'red');
  assert.equal(result.geometry.features[0].properties.osm_class_bicycle, undefined);
  assert.equal(result.groups['21'].osm_8059921.munichways_id, '');
  assert.equal(result.groups['21'].osm_8059921.rv_class, undefined);
});
function prepare(features, modifyConfig = {}) {
  return prepareSnapshot(sources(JSON.stringify({ type: 'FeatureCollection', features })), { url: 'https://example.org/v20', lastModified: 'Mon, 26 Oct 2026 18:55:33 GMT', ...modifyConfig }, '2026-10-31T10:00:00Z');
}

test('keeps distinct OSM ways sharing a MunichWays ID and partitions details without copying text into geometry', () => {
  const result = prepare([feature('123'), feature('224')]);
  assert.equal(result.manifest.featureCount, 2);
  assert.equal(result.manifest.sourceCreatedAt, '2026-10-26');
  assert.equal(result.manifest.retrievedAt, '2026-10-31T10:00:00Z');
  assert.deepEqual(result.manifest.bbox, [11.5, 48.1, 11.6, 48.2]);
  assert.equal(result.groups['23'].osm_123.munichways_current, 'Text');
  assert.equal(result.groups['24'].osm_224.munichways_id, 'shared');
  assert.equal(result.geometry.features[0].properties.munichways_current, undefined);
});
test('keeps zero and drops unrecognized structured properties', () => {
  const result = prepare([feature('1', { osm_class_bicycle: 0, ignored: { html: 'x' } })]);
  assert.equal(result.groups['01'].osm_1.osm_class_bicycle, '0');
  assert.equal(result.groups['01'].osm_1.ignored, undefined);
});

test('keeps MunichWays-only lines, including separate geometries with the same master ID', () => {
  const first = feature('', { munichways_id: 'LHM_42', osm_class_bicycle: '-', munichways_color: 'gelb' });
  const second = { ...first, geometry: { type: 'LineString', coordinates: [[11.6, 48.2], [11.7, 48.3]] } };
  const result = prepare([feature('123'), first, second]);
  assert.equal(result.geometry.features.length, 3);
  assert.equal(result.munichWaysOnly.features.length, 2);
  const [a, b] = result.munichWaysOnly.features;
  assert.match(a.id, /^mw_[a-f0-9]{64}$/);
  assert.notEqual(a.id, b.id);
  assert.equal(prepare([first]).geometry.features[0].id, a.id);
  assert.equal(result.groups[`mw-${a.id.slice(-2)}`][a.id].munichways_id, 'LHM_42');
  assert.equal(a.properties.munichways_color, 'gelb');
  assert.throws(() => prepare([first, first]), /Duplicate/);
});
test('rejects missing/duplicate IDs and unsupported/invalid coordinates', () => {
  assert.throws(() => prepare([null]), /feature/);
  assert.throws(() => prepare([{ ...feature(), properties: [] }]), /properties/);
  assert.throws(() => prepare([feature('', { munichways_id: '-' })]), /ID/);
  assert.throws(() => prepare([feature(), feature()]), /Duplicate/);
  assert.throws(() => prepare([{ ...feature(), geometry: { type: 'MultiLineString', coordinates: [] } }]), /geometry/);
  assert.throws(() => prepare([{ ...feature(), geometry: { type: 'LineString', coordinates: [[200, 48], [11, 48]] } }]), /coordinate/);
});

test('network: Hauptstrecken follow their course with name and number, the Bezirksnetz has no names', () => {
  const result = prepare([feature('90', { osm_class_bicycle: '2' }), feature('91', { munichways_mw_rv_route: 'Premium' }), feature('92', { munichways_mw_rv_route: 'Premium' })]);
  assert.deepEqual(result.priorityNetwork.features.map(f => [f.id, f.properties.rv_class, f.properties.rv_names, f.properties.rv_numbers]),
    [['osm_91', 'district', undefined, undefined], ['osm_90', 'main', 'Radl-Stammstrecke', 'RV04']]);
  assert.equal(result.priorityNetwork.features[1].properties.osm_class_bicycle, '2');
  assert.deepEqual(result.priorityNetwork.features[1].geometry.coordinates, line(48.09));
  assert.deepEqual(result.priorityIds, { schemaVersion: 2, main: ['osm_90'], district: ['osm_91'] });
  assert.equal(result.groups['90'].osm_90.rv_class, 'main');
  assert.equal(result.groups['90'].osm_90.rv_route_link, '<a href="https://www.munichways.de/?a=1&amp;b=2">Radl-Stammstrecke</a>');
  assert.deepEqual([result.groups['91'].osm_91.rv_class, result.groups['91'].osm_91.rv_route_link], ['district', undefined]);
  // The old column no longer decides anything.
  assert.deepEqual([result.groups['92'].osm_92.rv_class, result.groups['92'].osm_92.munichways_mw_rv_route], [undefined, undefined]);
});

test('network: shared pieces once, touched ways stay in the Bezirksnetz, covered ones are not doubled', () => {
  const ways = new Map([1, 2, 3, 4].map(id => [id, { summary: { osm_class_bicycle: '1' }, coordinates: line(48 + id / 1000) }]));
  const { features, details } = prepareNetwork(
    entries([['Hauptstrecke', [1], ['A']], ['Bezirksstrecke', [2, 3, 4, 5]], ['Bezirksstrecke', [4]], [undefined, [6]]]),
    mainRoutes([['A', 'RV1', [1, 2, null], [line(48.001), line(48.002, 11.5, 11.51), line(48.5)]], ['B', 'RV2', [1, 3], [line(48.001), line(48.003)]]]), ways);
  const drawn = cls => features.filter(f => f.properties.rv_class === cls).map(f => [f.id, f.properties.rv_names]);
  assert.deepEqual(drawn('district').map(([id]) => id), ['osm_2', 'osm_4', 'osm_5']);
  assert.equal(features.find(f => f.id === 'osm_1').properties.rv_numbers, 'RV1|RV2');
  assert.deepEqual(drawn('main'), [['osm_1', 'A|B'], ['osm_2', 'A'], ['rv_1', 'A'], ['osm_3', 'B']]);
  assert.deepEqual([...details].map(([id, { rv_class }]) => [id, rv_class]),
    [['osm_1', 'main'], ['osm_2', 'district'], ['osm_3', 'main'], ['osm_4', 'district'], ['osm_5', 'district']]);
  assert.equal((details.get('osm_1').rv_route_link.match(/<a /g)).length, 2);
});

test('network files of another kind are refused', () => {
  const v20 = JSON.stringify({ type: 'FeatureCollection', features: [feature()] });
  assert.throws(() => prepareSnapshot({ ...sources(v20), v21: Buffer.from(v20) }, {}), /V21 has an unknown schema/);
  assert.throws(() => prepareSnapshot({ ...sources(v20), routes: v21 }, {}), /Hauptstrecken has an unknown schema/);
  assert.throws(() => prepareNetwork(entries([['Bezirksstrecke', [1]]]), mainRoutes([['A', 'RV1', [1, 2], [line(48)]]]), new Map()), /Invalid Hauptstrecke: A/);
  assert.notEqual(prepareSnapshot(sources(v20), {}).manifest.snapshot, prepareSnapshot({ ...sources(v20),
    routes: Buffer.from(JSON.stringify(mainRoutes([['Ostring', 'RT88', [90], [line(48.09)]]]))) }, {}).manifest.snapshot);
});

test('weekly content changes get fresh content hashes without a pinned approval', () => {
  const first = prepare([feature('1')]);
  const next = prepare([feature('2')], { lastModified: 'Sun, 01 Nov 2026 22:42:14 GMT' });
  assert.notEqual(first.manifest.snapshot, next.manifest.snapshot);
  assert.equal(next.manifest.sourceCreatedAt, '2026-11-01');
  assert.equal(prepare([feature('2')]).manifest.snapshot, next.manifest.snapshot);
  for (const lastModified of [undefined, '', 'invalid', 'Tue, 31 Feb 2026 00:00:00 GMT']) {
    assert.equal(prepare([feature('2')], {lastModified}).manifest.sourceCreatedAt, null);
  }
});

test('valid weekly downloads publish matching artifacts; failure preserves the old manifest and retry recovers', async t => {
  const output = await mkdtemp(path.join(tmpdir(), 'v20-build-test-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  const publish = (features, status = 200) => buildSnapshot({ output, retryDelayMs: 0, fetchImpl: withNetwork(async (url, options) => {
    assert.match(url, /Oberbayern_V20/);
    assert.equal(options.cache, 'no-store');
    return new Response(JSON.stringify({type:'FeatureCollection',features}), {
      status, headers: {'Last-Modified':'Sun, 01 Nov 2026 22:42:14 GMT'},
    });
  })});
  await publish([feature('1')]);
  const readManifest = () => readFile(path.join(output, 'manifest.json'), 'utf8');
  const original = await readManifest();
  await assert.rejects(publish([feature('1'),feature('1')]), /Duplicate/);
  assert.equal(await readManifest(), original);
  await assert.rejects(publish([], 503), /HTTP 503/);
  assert.equal(await readManifest(), original);
  await assert.rejects(buildSnapshot({output, retryDelayMs: 0, fetchImpl: async () => { throw new Error('offline'); }}), /offline/);
  assert.equal(await readManifest(), original);
  await publish([feature('2')]);
  const manifest = JSON.parse(await readManifest());
  assert.notEqual(manifest.snapshot, JSON.parse(original).snapshot);
  const version = path.join(output, manifest.snapshot);
  const geometry = JSON.parse(await readFile(path.join(version, 'geometry.json')));
  const details = JSON.parse(await readFile(path.join(version, 'details/02.json')));
  assert.equal(geometry.features[0].id, 'osm_2');
  assert.equal(details.osm_2.osm_name, 'Testweg');
  assert.equal(manifest.sourceCreatedAt, '2026-11-01');
  assert.equal(manifest.snapshot, prepareSnapshot(sources(JSON.stringify({type:'FeatureCollection',features:[feature('2')]})), {}).manifest.snapshot);
  await publish([feature('3'), feature('', { munichways_id: 'MW_ONLY', color: 'yellow' })]);
  const withMw = JSON.parse(await readManifest());
  const mwVersion = path.join(output, withMw.snapshot);
  const onlyMw = JSON.parse(await readFile(path.join(mwVersion, 'munichways-only-v1.json')));
  assert.equal(onlyMw.features.length, 1);
  const mwId = onlyMw.features[0].id;
  const mwDetails = JSON.parse(await readFile(path.join(mwVersion, 'details', `mw-${mwId.slice(-2)}.json`)));
  assert.equal(mwDetails[mwId].munichways_id, 'MW_ONLY');
});
