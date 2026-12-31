import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const fields = ['osm_id', 'osm_name', 'osm_class_bicycle', 'osm_smoothness', 'osm_surface',
  'osm_highway', 'osm_lit', 'osm_bicycle', 'osm_width', 'osm_access', 'color',
  'munichways_id', 'munichways_name', 'munichways_color', 'munichways_current', 'munichways_target',
  'munichways_description', 'munichways_status_implementation', 'munichways_neuralgic_point',
  'munichways_net_type_plan', 'munichways_net_type_target', 'munichways_measure_category_link', 'munichways_district_link',
  'munichways_links', 'munichways_mapillary_link'];

const collection = (raw, name, schema) => {
  const data = JSON.parse(raw.toString('utf8'));
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features) || !data.features.length) {
    throw new Error(`${name} must be a nonempty FeatureCollection`);
  }
  if (schema && (data.schema !== schema || data.schemaVersion !== 1)) throw new Error(`${name} has an unknown schema`);
  return data;
};
const metres = line => line.reduce((sum, [lng, lat], i) => i
  ? sum + Math.hypot((lng - line[i - 1][0]) * Math.cos(lat * Math.PI / 180), lat - line[i - 1][1]) * 111195 : 0, 0);
const escapeHtml = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The RadlVorrang-Netz of today (munich-ways-app#343) from MunichWays_V21.geojson and Hauptstrecken.geojson.
 * Hauptstrecken follow their agreed course and carry name and number, the Bezirksnetz has no names.
 * ways: Map OSM way id → {summary, coordinates} from V20, for the rating of a way.
 * Returns the features to draw and, for every way of the network, its class and the links of its Hauptstrecken.
 */
export function prepareNetwork(entries, routes, ways) {
  const parts = new Map();      // equal pieces of several routes are drawn once
  const used = new Map();       // way id → metres on a course
  const network = new Map();    // way id → {rv_class, names}
  const links = new Map(routes.features.map(({ properties: p }) => [p.name, p.link]));
  const add = (id, rv_class, names = []) => {
    const known = network.get(id);
    if (!known) network.set(id, { rv_class, names: new Set(names) });
    else if (rv_class === 'main') { known.rv_class = 'main'; names.forEach(name => known.names.add(name)); }
  };
  for (const { geometry, properties: p } of routes.features) {
    if (!p?.name || p.name.includes('|') || geometry?.type !== 'MultiLineString' || p.osm_ids?.length !== geometry.coordinates.length) {
      throw new Error(`Invalid Hauptstrecke: ${p?.name}`);
    }
    geometry.coordinates.forEach((coordinates, i) => {
      const wayId = p.osm_ids[i], key = JSON.stringify([wayId, coordinates]);
      if (!parts.has(key)) {
        parts.set(key, { wayId, coordinates, names: [], numbers: [] });
        if (wayId !== null) used.set(wayId, (used.get(wayId) || 0) + metres(coordinates));
      }
      const part = parts.get(key);
      if (!part.names.includes(p.name)) { part.names.push(p.name); part.numbers.push(p.number || ''); }
    });
  }
  for (const { properties: p } of entries.features) for (const id of p.osm_ids) {
    if (p.munichways_netz_ist === 'Hauptstrecke') add(id, 'main', p.munichways_strecken_ist);
    else if (p.munichways_netz_ist === 'Bezirksstrecke') add(id, 'district');
  }
  // A way that a course only touches does not become part of the route.
  for (const { wayId, coordinates, names } of parts.values()) {
    const way = ways.get(wayId);
    if (way && metres(coordinates) >= metres(way.coordinates) / 2) add(wayId, 'main', names);
  }
  const features = [];
  for (const { properties: p, geometry } of entries.features) p.osm_ids.forEach((id, i) => {
    if (network.get(id)?.rv_class !== 'district' || network.get(id).drawn) return;
    network.get(id).drawn = true;
    const coordinates = ways.get(id)?.coordinates || geometry.coordinates[i];
    if ((used.get(id) || 0) >= metres(coordinates) * 0.8) return;
    features.push({ type: 'Feature', id: `osm_${id}`, properties: { ...ways.get(id)?.summary, rv_class: 'district' },
      geometry: { type: 'LineString', coordinates } });
  });
  let number = 0;
  // Hauptstrecken last, so that they lie on top.
  for (const { wayId, coordinates, names, numbers } of parts.values()) features.push({ type: 'Feature',
    id: wayId === null ? `rv_${++number}` : `osm_${wayId}`,
    properties: { ...ways.get(wayId)?.summary, rv_class: 'main', rv_names: names.join('|'), rv_numbers: numbers.join('|') },
    geometry: { type: 'LineString', coordinates } });
  return { features, details: new Map([...network].map(([id, { rv_class, names }]) => [`osm_${id}`, { rv_class,
    ...names.size && { rv_route_link: [...names].filter(name => links.get(name))
      .map(name => `<a href="${escapeHtml(links.get(name))}">${escapeHtml(name)}</a>`).join('') } }])) };
}

/** sources: {v20, v21, routes} as downloaded. */
export function prepareSnapshot({ v20, v21, routes }, config, retrievedAt = new Date().toISOString()) {
  // Include the processor version so old immutable artifacts cannot hide added features.
  const hash = createHash('sha256').update('street-details-v3\0');
  for (const raw of [v20, v21, routes]) hash.update(createHash('sha256').update(raw).digest());
  const snapshot = hash.digest('hex');
  // Last-Modified describes the source; retrieval time is never invented as its creation date.
  const modified = config.lastModified ? Date.parse(config.lastModified) : NaN;
  const sourceCreatedAt = Number.isFinite(modified) && new Date(modified).toUTCString() === config.lastModified.trim()
    ? new Date(modified).toISOString().slice(0, 10) : null;
  const data = collection(v20, 'V20');
  const entries = collection(v21, 'V21', 'munichways-v21');
  const mainRoutes = collection(routes, 'Hauptstrecken', 'munichways-hauptstrecken');
  const ids = new Set();
  const features = [];
  const ways = new Map();
  const munichWaysOnlyFeatures = [];
  const groups = {};
  const bbox = [180, 90, -180, -90];
  for (const feature of data.features) {
    const p = feature?.properties;
    if (feature?.type !== 'Feature' || !p || typeof p !== 'object' || Array.isArray(p)) {
      throw new Error('Invalid V20 feature or properties');
    }
    const osmId = String(p?.osm_id ?? '').trim();
    const hasOsmId = /^\d+$/.test(osmId);
    const mwId = String(p.munichways_id ?? '').trim();
    if (!hasOsmId && (!['', '-'].includes(osmId) || !mwId || mwId === '-')) throw new Error('Missing or invalid street ID');
    const id = hasOsmId ? `osm_${osmId}` : `mw_${createHash('sha256').update(JSON.stringify([mwId, feature.geometry])).digest('hex')}`;
    if (ids.has(id)) throw new Error(`Duplicate street ID: ${id}`);
    ids.add(id);
    const geometry = feature.geometry;
    if (geometry?.type !== 'LineString' || !Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2) {
      throw new Error(`Unsupported or invalid line geometry: ${id}`);
    }
    const coordinates = geometry.coordinates.map(c => {
      if (!Array.isArray(c) || c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1]) ||
          Math.abs(c[0]) > 180 || Math.abs(c[1]) > 90) throw new Error(`Invalid coordinate: ${id}`);
      bbox[0] = Math.min(bbox[0], c[0]); bbox[1] = Math.min(bbox[1], c[1]);
      bbox[2] = Math.max(bbox[2], c[0]); bbox[3] = Math.max(bbox[3], c[1]);
      return [c[0], c[1]];
    });
    // Only short display fields travel with the search geometry, never the full detail texts.
    const summary = {};
    for (const key of ['osm_name', 'munichways_name', 'osm_class_bicycle', 'color', 'munichways_color']) {
      if (typeof p[key] === 'string' || typeof p[key] === 'number') summary[key] = String(p[key]);
    }
    features.push({ type: 'Feature', id, properties: summary, geometry: { type: 'LineString', coordinates } });
    if (hasOsmId) ways.set(Number(osmId), { summary, coordinates });
    else munichWaysOnlyFeatures.push(features[features.length - 1]);
    const group = hasOsmId ? osmId.slice(-2).padStart(2, '0') : `mw-${id.slice(-2)}`;
    groups[group] ??= {};
    groups[group][id] = Object.fromEntries(fields.filter(key => typeof p[key] === 'string' || typeof p[key] === 'number')
      .map(key => [key, String(p[key])]));
  }
  const network = prepareNetwork(entries, mainRoutes, ways);
  for (const [id, details] of network.details) {
    const entry = groups[id.slice(-2).replace('_', '0')]?.[id];
    if (entry) Object.assign(entry, details);
  }
  return {
    manifest: { schemaVersion: 1, snapshot, sourceUrl: config.url, sourceCreatedAt, retrievedAt, bbox,
      featureCount: features.length },
    geometry: { type: 'FeatureCollection', features },
    priorityNetwork: { type: 'FeatureCollection', features: network.features }, groups,
    priorityIds: { schemaVersion: 2, ...Object.fromEntries(['main', 'district'].map(cls =>
      [cls, [...network.details].filter(([, details]) => details.rv_class === cls).map(([id]) => id)])) },
    munichWaysOnly: { type: 'FeatureCollection', features: munichWaysOnlyFeatures },
  };
}

// Downloads one source for the weekly check and the build. munichways.de sometimes answers
// with an HTML page and HTTP 200 (maintenance or error page, 13.12.2026): that and
// any other failure is retried once after a pause, then reported clearly.
export async function downloadSource(name, url, { fetchImpl = fetch, retryDelayMs = 60000 } = {}) {
  const attempt = async () => {
    const response = await fetchImpl(url, { cache: 'no-store', signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error(`${name} download failed: HTTP ${response.status} (${url})`);
    const raw = Buffer.from(await response.arrayBuffer());
    const start = raw.subarray(0, 200).toString('utf8').trimStart();
    if (!start.startsWith('{')) {
      throw new Error(`${name} source returned no GeoJSON but ${JSON.stringify(start.slice(0, 40))}`
        + ` (content-type ${response.headers.get('content-type') || 'unknown'}), probably a maintenance or error page (${url})`);
    }
    return { raw, lastModified: response.headers.get('last-modified') };
  };
  try {
    return await attempt();
  } catch (error) {
    console.warn(`${error.message}; retrying in ${retryDelayMs / 1000} s`);
    await new Promise(resolve => setTimeout(resolve, retryDelayMs));
    return attempt();
  }
}

export const readConfig = async () => JSON.parse(await readFile(path.join(root, 'street-details-source.json'), 'utf8'));

/** files: local copies {v20, v21, routes} used instead of the download. */
export async function loadSources(config, { files = {}, ...options } = {}) {
  const load = async (key, name, url) => files[key] ? { raw: await readFile(files[key]) } : downloadSource(name, url, options);
  const [v20, v21, routes] = await Promise.all([load('v20', 'V20', config.url), load('v21', 'V21', config.v21Url),
    load('routes', 'Hauptstrecken', config.routesUrl)]);
  return { sources: { v20: v20.raw, v21: v21.raw, routes: routes.raw }, lastModified: v20.lastModified };
}

export async function buildSnapshot({ files, output = path.join(root, 'public/street-details'), fetchImpl = fetch,
  retryDelayMs } = {}) {
  const config = await readConfig();
  const { sources, lastModified } = await loadSources(config, { files, fetchImpl, retryDelayMs });
  const { manifest, geometry, priorityNetwork, priorityIds, munichWaysOnly, groups } = prepareSnapshot(sources, { url: config.url, lastModified });
  const versionDir = path.join(output, manifest.snapshot);
  await mkdir(path.join(versionDir, 'details'), { recursive: true });
  await writeFile(path.join(versionDir, 'geometry.json'), JSON.stringify(geometry));
  // New artifact names preserve compatibility with already cached geometry.json.
  await writeFile(path.join(versionDir, 'priority-network-v2.json'), JSON.stringify(priorityNetwork));
  await writeFile(path.join(versionDir, 'munichways-only-v1.json'), JSON.stringify(munichWaysOnly));
  await writeFile(path.join(versionDir, 'priority-ids-v2.json'), JSON.stringify(priorityIds));
  let largestGroupBytes = 0;
  for (const [group, entries] of Object.entries(groups)) {
    const content = JSON.stringify(entries);
    largestGroupBytes = Math.max(largestGroupBytes, Buffer.byteLength(content));
    await writeFile(path.join(versionDir, 'details', `${group}.json`), content);
  }
  // Publish the manifest last so partial/invalid downloads never advertise a new snapshot.
  await writeFile(path.join(output, 'manifest.json.tmp'), JSON.stringify(manifest));
  await rename(path.join(output, 'manifest.json.tmp'), path.join(output, 'manifest.json'));
  console.log(JSON.stringify({ ...manifest, geometryBytes: Buffer.byteLength(JSON.stringify(geometry)),
    detailGroups: Object.keys(groups).length, largestGroupBytes, priorityFeatures: priorityNetwork.features.length }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const options = { files: {} };
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].slice(2);
    if (!['--v20', '--v21', '--routes', '--output'].includes(args[i]) || !args[i + 1]) {
      throw new Error('Usage: node build_street_details.mjs [--v20 FILE] [--v21 FILE] [--routes FILE] [--output DIR]');
    }
    if (key === 'output') options.output = args[i + 1]; else options.files[key] = args[i + 1];
  }
  await buildSnapshot(options);
}
