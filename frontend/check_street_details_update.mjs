import { appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { loadSources, prepareSnapshot, readConfig } from './build_street_details.mjs';

export async function hasStreetDetailsUpdate({ fetchImpl = fetch, retryDelayMs,
  manifestUrl = 'https://radlnavi.munichways.de/street-details/manifest.json' } = {}) {
  const config = await readConfig();
  async function download(url) {
    const response = await fetchImpl(url, { cache: 'no-store', signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw new Error(`Street data update check failed: HTTP ${response.status} (${url})`);
    return response;
  }
  const { sources } = await loadSources(config, { fetchImpl, retryDelayMs });
  // Use the build's validation and processor version, not Last-Modified alone.
  const { manifest } = prepareSnapshot(sources, config);
  const deployed = await (await download(manifestUrl)).json();
  if (deployed?.schemaVersion !== 1 || !/^[a-f0-9]{64}$/.test(deployed.snapshot)) {
    throw new Error('Invalid deployed street data manifest');
  }
  return manifest.snapshot !== deployed.snapshot;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const changed = await hasStreetDetailsUpdate();
  console.log(`Street data changed: ${changed}`);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
}
