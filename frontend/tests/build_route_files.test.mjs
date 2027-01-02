import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildRouteFiles, routeSlug } from '../build_route_files.mjs';

const routes = JSON.stringify({ type: 'FeatureCollection', features: ['WürmRadweg', 'Blutenburgstraße-Fürstenrieder', 'Ostring']
  .map(name => ({ type: 'Feature', properties: { name }, geometry: null })) });
const gpx = name => `<?xml version="1.0"?>\n<gpx version="1.1"><metadata><name>${name}</name></metadata></gpx>\n`;
const server = answer => async url => url.endsWith('/Hauptstrecken.geojson') ? new Response(routes) : answer(url.split('/').pop(), url);
async function build(t, answer) {
  const output = await mkdtemp(path.join(tmpdir(), 'strecken-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'log', () => {});
  await writeFile(path.join(output, 'alt.gpx'), 'old');
  return { output, run: () => buildRouteFiles({ output, retryDelayMs: 0, fetchImpl: server(answer) }) };
}

test('names the files like munichways-daten', () => {
  assert.deepEqual(['WürmRadweg', 'Blutenburgstraße-Fürstenrieder', 'Nord-Süd-Olympiapark-Hochufer', 'Äußerer-Radlring'].map(routeSlug),
    ['wuermradweg', 'blutenburgstrasse-fuerstenrieder', 'nord-sued-olympiapark-hochufer', 'aeusserer-radlring']);
});

test('copies the files of the release, drops old ones and skips a route without a file', async t => {
  const urls = [];
  const { output, run } = await build(t, (file, url) => { urls.push(url); return file === 'ostring.gpx' ? new Response('', { status: 404 }) : new Response(gpx(file)); });
  assert.deepEqual(await run(), { found: ['wuermradweg', 'blutenburgstrasse-fuerstenrieder'], missing: ['ostring'] });
  assert.deepEqual((await readdir(output)).sort(), ['blutenburgstrasse-fuerstenrieder.gpx', 'wuermradweg.gpx']);
  assert.equal(await readFile(path.join(output, 'wuermradweg.gpx'), 'utf8'), gpx('wuermradweg.gpx'));
  assert.ok(urls.includes('https://github.com/MunichWays/munichways-daten/releases/latest/download/wuermradweg.gpx'));
});

test('retries once, then stops and keeps the old files', async t => {
  let calls = 0;
  const passing = await build(t, file => file === 'ostring.gpx' && !calls++ ? new Response('', { status: 503 }) : new Response(gpx(file)));
  assert.equal((await passing.run()).found.length, 3);
  for (const broken of [() => new Response('', { status: 503 }), () => new Response('<!DOCTYPE html><html></html>'), () => new Response('<gpx><trk>'),
    () => new Response('', { status: 404 })]) {
    const { output, run } = await build(t, broken);
    await assert.rejects(run(), /GPX/);
    assert.deepEqual(await readdir(output), ['alt.gpx']);
  }
});
