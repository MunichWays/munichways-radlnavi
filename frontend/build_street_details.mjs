import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const fields = ['osm_id', 'osm_name', 'osm_class_bicycle', 'osm_smoothness', 'osm_surface',
  'osm_highway', 'osm_lit', 'osm_bicycle', 'osm_width', 'osm_access', 'color',
  'munichways_id', 'munichways_name', 'munichways_color', 'munichways_current', 'munichways_target',
  'munichways_description', 'munichways_status_implementation', 'munichways_neuralgic_point',
  'munichways_net_type_plan', 'munichways_net_type_target', 'munichways_mw_rv_route',
  'munichways_route_link', 'munichways_measure_category_link', 'munichways_district_link',
  'munichways_links', 'munichways_mapillary_link'];

// Same predicate as StreetDetails.fromV20Json() in the MunichWays app.
export function isRadlVorrangNetz(properties) {
  const value = properties.munichways_mw_rv_route;
  return value !== undefined && value !== null && value !== '' && value !== '-';
}

// Class, names and numbers of the RadlVorrang routes of a way (munich-ways-app#343).
// V20 joins several Masterliste entries with "," and several routes of one entry with "|-|"
// (sometimes mistyped, such as "Starnberg|-Hirschgarten").
export function rvProperties(p) {
  const values = value => String(value ?? '').split(',').map(part => part.trim());
  const decode = text => text.replace(/<[^>]*>/g, '').replace(/&#0*39;/g, "'").replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const unique = parts => [...new Set(parts.map(part => part.trim().replace(/(?<=.)-$/, '')).filter(part => part && !part.startsWith('-')))];
  const routes = text => text.split(/\|(?:\s*-\s*\|?)?/);
  const numbers = unique(values(p.munichways_id).flatMap(id => routes(id.match(/_\d+_(.+)$/)?.[1] || '')));
  const names = unique([...String(p.munichways_route_link ?? '').matchAll(/<a\b[^>]*>(.*?)<\/a>/gs)]
    .flatMap(match => routes(decode(match[1]))));
  return {
    rv_class: values(p.munichways_mw_rv_route).includes('Premium') ? 'main' : 'district',
    // Without a name in the Masterliste the number still makes the route selectable.
    rv_names: (names.length ? names : numbers).join('|'), rv_numbers: numbers.join('|'),
  };
}

export function prepareSnapshot(raw, config, retrievedAt = new Date().toISOString()) {
  // Include the processor version so old immutable artifacts cannot hide added features.
  const snapshot = createHash('sha256').update('street-details-v2\0').update(raw).digest('hex');
  // Last-Modified describes the source; retrieval time is never invented as its creation date.
  const modified = config.lastModified ? Date.parse(config.lastModified) : NaN;
  const sourceCreatedAt = Number.isFinite(modified) && new Date(modified).toUTCString() === config.lastModified.trim()
    ? new Date(modified).toISOString().slice(0, 10) : null;
  const data = JSON.parse(raw.toString('utf8'));
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features) || !data.features.length) {
    throw new Error('V20 must be a nonempty FeatureCollection');
  }
  const ids = new Set();
  const features = [];
  const priorityFeatures = [];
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
    if (isRadlVorrangNetz(p)) {
      const shared = features[features.length - 1];
      priorityFeatures.push({ ...shared, properties: { ...summary, ...rvProperties(p) } });
    }
    if (!hasOsmId) munichWaysOnlyFeatures.push(features[features.length - 1]);
    const group = hasOsmId ? osmId.slice(-2).padStart(2, '0') : `mw-${id.slice(-2)}`;
    groups[group] ??= {};
    groups[group][id] = Object.fromEntries(fields.filter(key => typeof p[key] === 'string' || typeof p[key] === 'number')
      .map(key => [key, String(p[key])]));
  }
  return {
    manifest: { schemaVersion: 1, snapshot, sourceUrl: config.url, sourceCreatedAt, retrievedAt, bbox,
      featureCount: features.length },
    geometry: { type: 'FeatureCollection', features },
    priorityNetwork: { type: 'FeatureCollection', features: priorityFeatures }, groups,
    munichWaysOnly: { type: 'FeatureCollection', features: munichWaysOnlyFeatures },
  };
}

// Downloads V20 for the daily check and the build. munichways.de sometimes answers
// with an HTML page and HTTP 200 (maintenance or error page, 13.12.2026): that and
// any other failure is retried once after a pause, then reported clearly.
export async function downloadV20(url, { fetchImpl = fetch, retryDelayMs = 60000 } = {}) {
  const attempt = async () => {
    const response = await fetchImpl(url, { cache: 'no-store', signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error(`V20 download failed: HTTP ${response.status} (${url})`);
    const raw = Buffer.from(await response.arrayBuffer());
    const start = raw.subarray(0, 200).toString('utf8').trimStart();
    if (!start.startsWith('{')) {
      throw new Error(`V20 source returned no GeoJSON but ${JSON.stringify(start.slice(0, 40))}`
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

export async function buildSnapshot({ source, output = path.join(root, 'public/street-details'), fetchImpl = fetch,
  retryDelayMs } = {}) {
  const config = JSON.parse(await readFile(path.join(root, 'street-details-source.json'), 'utf8'));
  let raw;
  let lastModified;
  if (source) raw = await readFile(source);
  else {
    ({ raw, lastModified } = await downloadV20(config.url, { fetchImpl, retryDelayMs }));
  }
  const { manifest, geometry, priorityNetwork, munichWaysOnly, groups } = prepareSnapshot(raw, { url: config.url, lastModified });
  const versionDir = path.join(output, manifest.snapshot);
  await mkdir(path.join(versionDir, 'details'), { recursive: true });
  await writeFile(path.join(versionDir, 'geometry.json'), JSON.stringify(geometry));
  // New artifact names preserve compatibility with already cached geometry.json.
  await writeFile(path.join(versionDir, 'priority-network-v2.json'), JSON.stringify(priorityNetwork));
  await writeFile(path.join(versionDir, 'munichways-only-v1.json'), JSON.stringify(munichWaysOnly));
  await writeFile(path.join(versionDir, 'priority-ids-v2.json'), JSON.stringify({ schemaVersion: 2,
    main: priorityNetwork.features.filter(f => f.properties.rv_class === 'main').map(f => f.id),
    district: priorityNetwork.features.filter(f => f.properties.rv_class !== 'main').map(f => f.id),
  }));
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
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--source', '--output'].includes(args[i]) || !args[i + 1]) throw new Error('Usage: node build_street_details.mjs [--source FILE] [--output DIR]');
    options[args[i].slice(2)] = args[i + 1];
  }
  await buildSnapshot(options);
}
