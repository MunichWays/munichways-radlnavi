// Coarse Radl-Komfort for BRouter routes outside Bayern (#66). Port of the
// app's lib/routing/coarse_route_comfort.dart (munich-ways-app #321): keep
// both in step. Every section of the route is rated with the stage 1 rules of
// the Radkarte (coarseRatingStyle.ts) on the OSM tags BRouter reports per
// section (`messages`, column `WayTags`), and aggregated like the RadlNavi
// backend: scores black 0, red 35, yellow 70, green 100, index from 70 % rated
// length.
//
// - green: cycle paths, paths open to bicycles, tracks
// - yellow: residential, minor and service streets
// - red: primary, secondary and tertiary roads (also closed to bicycles:
//   nearly always with a cycle track beside)
// - unpaved one level worse; motorways, trunks, ways closed to bicycles,
//   steps, driveways and parking aisles stay unrated
// - one-way cycle paths are nearly always sidepaths: the map colours the
//   street beside them, a main road red. Riding them counts red as well.

export type CoarseRating = 'green' | 'yellow' | 'red';
type Category = 'black' | 'red' | 'yellow' | 'green' | 'unrated';

export type RouteComfort = {
  index: number | null;
  coverage: number;
  sufficientCoverage: boolean;
  estimated: true;
  distribution: Record<Category, number>;
};

type Kind = 'path' | 'track' | 'minor' | 'service' | 'main';

// OSM highway values in the OpenMapTiles classes the map rules use.
const KINDS: Record<string, Kind> = {
  cycleway: 'path', path: 'path', footway: 'path', pedestrian: 'path', bridleway: 'path', steps: 'path',
  track: 'track',
  residential: 'minor', living_street: 'minor', unclassified: 'minor', road: 'minor',
  service: 'service',
  primary: 'main', secondary: 'main', tertiary: 'main',
};
const SCORES: Record<Exclude<Category, 'unrated'>, number> = { black: 0, red: 35, yellow: 70, green: 100 };
const BICYCLE_ALLOWED = new Set(['yes', 'designated', 'permissive']);
const NO_ACCESS = new Set(['no', 'private']);
const NO_ROUTE = new Set(['driveway', 'parking_aisle']);
const ONEWAY = new Set(['yes', '1', 'true', '-1']);
// OpenMapTiles' unpaved surfaces.
const UNPAVED = new Set(['unpaved', 'compacted', 'dirt', 'earth', 'fine_gravel', 'grass', 'grass_paver', 'gravel',
  'gravel_turf', 'ground', 'ice', 'mud', 'pebblestone', 'salt', 'sand', 'snow', 'woodchips']);

/** 'green', 'yellow', 'red' or null (unrated) for the OSM tags of one way. */
export function coarseWayRating(tags: Record<string, string>): CoarseRating | null {
  const highway = (tags.highway ?? '').replace('_link', '');
  const bicycle = tags.bicycle ?? '';
  const bicycleAllowed = BICYCLE_ALLOWED.has(bicycle);
  const kind = KINDS[highway];
  if (!kind) return null;
  const mainRoad = kind === 'main';
  if ((bicycle === 'no' || bicycle === 'dismount') && !(mainRoad && bicycle === 'no')) return null;
  if (NO_ACCESS.has(tags.access) && !bicycleAllowed) return null;
  if (kind === 'service' && NO_ROUTE.has(tags.service ?? '')) return null;
  if (kind === 'path') {
    if (highway !== 'cycleway' && (!bicycleAllowed || highway === 'steps')) return null;
    if (ONEWAY.has(tags.oneway)) return 'red';
  }
  const unpaved = UNPAVED.has(tags.surface);
  switch (kind) {
    case 'path': case 'track': return unpaved ? 'yellow' : 'green';
    case 'minor': case 'service': return unpaved ? 'red' : 'yellow';
    default: return 'red';
  }
}

export function wayTags(text: string): Record<string, string> {
  const tags: Record<string, string> = {};
  for (const tag of text.split(' ')) {
    const at = tag.indexOf('=');
    if (at > 0) tags[tag.slice(0, at)] = tag.slice(at + 1);
  }
  return tags;
}

/** Whole percentages that add up to 100 (largest remainders, as the backend). */
function percentages(distances: Record<Category, number>): Record<Category, number> {
  const keys = Object.keys(distances) as Category[];
  const total = keys.reduce((sum, key) => sum + distances[key], 0);
  const exact = Object.fromEntries(keys.map(key => [key, distances[key] / total * 100])) as Record<Category, number>;
  const result = Object.fromEntries(keys.map(key => [key, Math.floor(exact[key])])) as Record<Category, number>;
  let remainder = 100 - keys.reduce((sum, key) => sum + result[key], 0);
  for (const key of [...keys].sort((a, b) => (exact[b] - result[b]) - (exact[a] - result[a]))) {
    if (remainder-- <= 0) break;
    result[key] += 1;
  }
  return result;
}

/** The comfort of a BRouter route from its `messages`, or null without usable data. */
export function coarseRouteComfort(messages: unknown): RouteComfort | null {
  if (!Array.isArray(messages) || messages.length < 2) return null;
  const header = messages[0];
  if (!Array.isArray(header)) return null;
  const distanceColumn = header.indexOf('Distance');
  const tagsColumn = header.indexOf('WayTags');
  if (distanceColumn < 0 || tagsColumn < 0) return null;
  const distances: Record<Category, number> = { black: 0, red: 0, yellow: 0, green: 0, unrated: 0 };
  for (const row of messages.slice(1)) {
    if (!Array.isArray(row) || row.length <= distanceColumn || row.length <= tagsColumn) return null;
    const distance = Number(String(row[distanceColumn]));
    if (!Number.isFinite(distance) || distance < 0) return null;
    distances[coarseWayRating(wayTags(String(row[tagsColumn]))) ?? 'unrated'] += distance;
  }
  const total = Object.values(distances).reduce((sum, value) => sum + value, 0);
  if (total <= 0) return null;
  const rated = total - distances.unrated;
  const coverage = rated / total;
  const sufficient = coverage >= 0.7;
  const score = (Object.keys(SCORES) as (keyof typeof SCORES)[])
    .reduce((sum, key) => sum + distances[key] * SCORES[key], 0);
  return {
    index: sufficient ? Math.floor(score / rated + 0.5) : null,
    coverage: Math.floor(coverage * 100 + 0.5),
    sufficientCoverage: sufficient,
    estimated: true,
    distribution: percentages(distances),
  };
}
