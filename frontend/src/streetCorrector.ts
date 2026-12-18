// Typo correction for Munich street names, as in the app
// (munich_street_corrector.dart): "Ruppert-Meyer-str" finds the
// Rupert-Mayer-Str. of the official street directory (public/search).
// Nominatim itself does not forgive typos.

export const STREET_LIST_URL = '/search/munich_streets.txt';

let streets: Promise<string[]> | null = null;

function loadStreets(): Promise<string[]> {
  if (!streets) {
    streets = fetch(STREET_LIST_URL)
      .then(response => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.text(); })
      .then(text => text.split(/\r?\n/).map(street => street.trim()).filter(Boolean))
      // Without the list the search simply works as before; retry next time.
      .catch(() => { streets = null; return []; });
  }
  return streets;
}

/** For tests: forget the loaded list. */
export function resetStreetsForTest() { streets = null; }

/** The query with the nearest Munich street, or null if none fits clearly. */
export async function correctMunichStreet(query: string, names?: readonly string[]): Promise<string | null> {
  const comparable = comparableQuery(query);
  if (comparable.length < 5) return null;
  const maximum = comparable.length >= 9 ? 2 : 1;
  let best: string | null = null;
  let bestDistance = maximum + 1;
  let ambiguous = false;
  for (const street of names ?? await loadStreets()) {
    const candidate = normalizeStreet(street);
    if (Math.abs(candidate.length - comparable.length) > maximum) continue;
    const distance = damerauLevenshtein(comparable, candidate);
    if (distance < bestDistance) {
      best = street; bestDistance = distance; ambiguous = false;
    } else if (distance === bestDistance && candidate !== comparable) {
      ambiguous = true;
    }
  }
  if (best === null || bestDistance > maximum || ambiguous || bestDistance === 0) return null;
  const houseNumber = query.match(/\b\d+\s*[a-zA-Z]?\b/)?.[0];
  return [best, houseNumber, 'München'].filter(Boolean).join(', ');
}

function normalize(value: string): string {
  return value.toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function expandSuffix(value: string): string {
  return value.replace(/str$/, 'strasse').replace(/pl$/, 'platz');
}

function comparableQuery(query: string): string {
  const normalized = normalize(query)
    .replace(/\b(muenchen|munchen|bayern|deutschland)\b/g, '')
    .replace(/\b\d+\s*[a-z]?\b/g, '')
    .trim();
  return expandSuffix(normalized).replace(/ /g, '');
}

function normalizeStreet(street: string): string {
  return expandSuffix(normalize(street)).replace(/ /g, '');
}

function damerauLevenshtein(source: string, target: string): number {
  let before: number[] = [];
  let previous = Array.from({ length: target.length + 1 }, (_, i) => i);
  for (let i = 1; i <= source.length; i++) {
    const current = new Array<number>(target.length + 1).fill(0);
    current[0] = i;
    for (let j = 1; j <= target.length; j++) {
      const cost = source[i - 1] === target[j - 1] ? 0 : 1;
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
      if (i > 1 && j > 1 && source[i - 1] === target[j - 2] && source[i - 2] === target[j - 1]) {
        current[j] = Math.min(current[j], before[j - 2] + 1);
      }
    }
    before = previous;
    previous = current;
  }
  return previous[target.length];
}
