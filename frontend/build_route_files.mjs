// GPX files of the Hauptstrecken for ?strecke=<name> (munich-ways-app#343).
// The webspace sends no CORS header, so RadlNavi carries its own copy from the munichways-daten release.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { downloadSource, readConfig } from './build_street_details.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));

/** Same rule as routeSlug in munichways-daten (v21/strecken_gpx.mjs), which names the files. */
export const routeSlug = name => name.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
  .replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// null: the release has no file for this route, its course could not be routed.
async function downloadGpx(url, { fetchImpl, retryDelayMs }) {
  const attempt = async () => {
    const response = await fetchImpl(url, { cache: 'no-store', signal: AbortSignal.timeout(60000) });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`GPX download failed: HTTP ${response.status} (${url})`);
    const text = await response.text();
    if (!/<gpx[\s>]/.test(text.slice(0, 1000)) || !text.trimEnd().endsWith('</gpx>')) throw new Error(`No complete GPX file (${url})`);
    return text;
  };
  try {
    return await attempt();
  } catch (error) {
    console.warn(`${error.message}; retrying in ${retryDelayMs / 1000} s`);
    await new Promise(resolve => setTimeout(resolve, retryDelayMs));
    return attempt();
  }
}

export async function buildRouteFiles({ output = path.join(root, 'public/strecken'), fetchImpl = fetch, retryDelayMs = 60000 } = {}) {
  const { routesUrl } = await readConfig();
  const { raw } = await downloadSource('Hauptstrecken', routesUrl, { fetchImpl, retryDelayMs });
  const slugs = JSON.parse(raw).features.map(feature => routeSlug(feature.properties.name));
  const files = await Promise.all(slugs.map(async slug =>
    [slug, await downloadGpx(new URL(`${slug}.gpx`, routesUrl).href, { fetchImpl, retryDelayMs })]));
  const found = files.filter(([, gpx]) => gpx !== null), missing = files.filter(([, gpx]) => gpx === null).map(([slug]) => slug);
  // A release without any file is a mistake: stop, so that the published version stays.
  if (!found.length) throw new Error('The release has no GPX files of the Hauptstrecken');
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  for (const [slug, gpx] of found) await writeFile(path.join(output, `${slug}.gpx`), gpx);
  console.log(`GPX files: ${found.length} of ${files.length}${missing.length ? `, missing: ${missing.join(', ')}` : ''}`);
  return { found: found.map(([slug]) => slug), missing };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await buildRouteFiles();
