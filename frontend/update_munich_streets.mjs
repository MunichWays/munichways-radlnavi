// Updates public/search/munich_streets.txt, the Munich street directory used
// to correct typos in the address search (src/streetCorrector.ts), from the
// official address dataset of the City of Munich (updated weekly):
//   node update_munich_streets.mjs           show new and removed streets
//   node update_munich_streets.mjs --write   also update the list
// Existing lines keep their order; new streets are inserted alphabetically.
// A renamed street shows up as one new and one removed name.
import { readFileSync, writeFileSync } from 'fs';

const SOURCE = 'https://karten.muenchen.de/resources/gsm/__docs/adressen_aktuell.txt';
const LIST = new URL('./public/search/munich_streets.txt', import.meta.url);

const response = await fetch(SOURCE);
if (!response.ok) throw new Error(`${SOURCE}: HTTP ${response.status}`);
const [header, ...rows] = (await response.text()).replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
const column = header.split(',').indexOf('STRANAM');
if (column < 0) throw new Error(`Column STRANAM missing in: ${header}`);
// Street names contain no commas, so a simple split is enough.
const official = new Set(rows.map(row => row.split(',')[column]?.trim()).filter(Boolean));
if (official.size < 5000) throw new Error(`Only ${official.size} streets – dataset looks incomplete`);

const current = readFileSync(LIST, 'utf8').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
const known = new Set(current);
const added = [...official].filter(name => !known.has(name)).sort((a, b) => a.localeCompare(b, 'de'));
const removed = current.filter(name => !official.has(name));

console.log(`${rows.length} addresses, ${official.size} streets (list: ${current.length})`);
console.log(`New (${added.length}):`, added.join(' | ') || '–');
console.log(`Removed (${removed.length}):`, removed.join(' | ') || '–');

if (process.argv.includes('--write') && (added.length || removed.length)) {
  const next = current.filter(name => official.has(name));
  for (const name of added) {
    const at = next.findIndex(other => other.localeCompare(name, 'de') > 0);
    next.splice(at < 0 ? next.length : at, 0, name);
  }
  writeFileSync(LIST, next.join('\r\n') + '\r\n');
  console.log(`Written: ${next.length} streets`);
}
