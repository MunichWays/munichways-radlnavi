import { coarseRouteComfort } from './coarseRouteComfort';

// Routes outside Bayern (#66): as in the app (munich-ways-app
// lib/routing/routing_service.dart, lib/api/brouter_api.dart), a route with
// any point outside the RadlNavi area is calculated as a whole by the public
// BRouter service. brouter.de allows browser requests (CORS *), so RadlNavi
// needs no backend for it. The answer is turned into the shape of a RadlNavi
// (OSRM) route, so map, turn list, navigation and GPX work unchanged.

export type RoutingVariant = 'standard' | 'direct' | 'discovery';
type Point = { lat: string | number; lon: string | number };
type Coordinate = [number, number];

const BROUTER_URL = 'https://brouter.de/brouter';
const TIMEOUT_MS = 75000;
const RETRY_DELAY_MS = 750;
// BRouter's shortest profile is a foot profile and reports walking time.
const SHORTEST_CYCLING_SPEED = 16 / 3.6;

export class BRouterError extends Error {
  constructor(message: string, readonly busy: boolean) { super(message); }
}

/** BRouter profile per RadlNavi variant, as in the app. */
export function brouterProfile(variant: RoutingVariant): string {
  return variant === 'direct' ? 'fastbike' : 'trekking';
}

const temporary = (status: number, body: string) => status === 429 || status >= 500 ||
  /thread-priority-watchdog|retry later/i.test(body);

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });
}

/** Calculates the whole route with BRouter; throws BRouterError if it cannot. */
export async function fetchBRouterRoute(points: Point[], variant: RoutingVariant, signal: AbortSignal,
    fetchImpl: typeof fetch = fetch, retryDelay = RETRY_DELAY_MS) {
  const timeout = new AbortController();
  const abort = () => timeout.abort(signal.reason);
  if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => timeout.abort(new BRouterError('BRouter timeout', true)), TIMEOUT_MS);
  try {
    const profile = brouterProfile(variant);
    const lonlats = points.map(p => `${Number(p.lon)},${Number(p.lat)}`).join('|');
    for (let attempt = 0; ; attempt++) {
      // As in the app: a stopped trekking route is tried once more as shortest.
      const attemptProfile = attempt === 1 && profile === 'trekking' ? 'shortest' : profile;
      const url = `${BROUTER_URL}?lonlats=${encodeURIComponent(lonlats)}&profile=${attemptProfile}` +
        '&alternativeidx=0&format=geojson&timode=2';
      const response = await fetchImpl(url, { signal: timeout.signal, headers: { Accept: 'application/geo+json, application/json' } });
      if (response.ok) return brouterToRoute(await response.json(), attemptProfile === 'shortest');
      const body = await response.text().catch(() => '');
      const busy = temporary(response.status, body);
      if (attempt === 0 && busy) {
        await delay(retryDelay, timeout.signal);
        continue;
      }
      throw new BRouterError(`BRouter HTTP ${response.status}: ${body.slice(0, 200)}`, busy);
    }
  } catch (error) {
    if (signal.aborted) throw error;
    if (error instanceof BRouterError) throw error;
    if (timeout.signal.reason instanceof BRouterError) throw timeout.signal.reason;
    throw new BRouterError(String(error), false);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

const RADIUS = 6371008.8;
const rad = (deg: number) => deg * Math.PI / 180;

function metres(a: Coordinate, b: Coordinate): number {
  const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bearing(a: Coordinate, b: Coordinate): number {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return Math.round((Math.atan2(y, x) * 180 / Math.PI + 360) % 360);
}

type Hint = { index: number; type: string; modifier?: string; exit?: number };

// BRouter's Locus command codes (timode=2), as the app maps them.
function instruction(command: number): [string, string] | null {
  switch (command) {
    case 1: return ['continue', 'straight'];
    case 2: return ['turn', 'left'];
    case 3: return ['turn', 'slight left'];
    case 4: return ['turn', 'sharp left'];
    case 5: return ['turn', 'right'];
    case 6: return ['turn', 'slight right'];
    case 7: return ['turn', 'sharp right'];
    case 8: return ['fork', 'slight left'];
    case 9: return ['fork', 'slight right'];
    case 10: case 11: case 15: return ['turn', 'uturn'];
    case 13: case 14: return ['roundabout', 'straight'];
    case 17: return ['off ramp', 'left'];
    case 18: return ['off ramp', 'right'];
    default: return null;
  }
}

/** Turn hints; none at all if one is malformed, rather than a silently missing turn. */
export function parseVoiceHints(raw: unknown, pointCount: number): Hint[] {
  if (!Array.isArray(raw)) return [];
  const hints: Hint[] = [];
  let previous = 0;
  for (const hint of raw) {
    if (!Array.isArray(hint) || hint.length < 5) return [];
    const [index, command, exit] = hint;
    if (!Number.isInteger(index) || !Number.isInteger(command) || !Number.isInteger(exit) ||
        index < previous || index >= pointCount) return [];
    // Start and end carry depart and arrive already.
    if (index === 0 || index === pointCount - 1) continue;
    const kind = instruction(command);
    if (!kind) return [];
    const roundabout = kind[0] === 'roundabout';
    if (roundabout && exit === 0) return [];
    if (index === previous && hints.length) return [];
    hints.push({ index, type: kind[0], modifier: kind[1], ...(roundabout ? { exit: Math.abs(exit) } : {}) });
    previous = index;
  }
  return hints;
}

/** A RadlNavi-shaped route from a BRouter GeoJSON answer. */
export function brouterToRoute(json: any, shortest = false) {
  const feature = json?.features?.[0];
  const raw = feature?.geometry?.coordinates;
  if (feature?.geometry?.type !== 'LineString' || !Array.isArray(raw) || raw.length < 2) {
    throw new BRouterError('Invalid BRouter response', false);
  }
  const coordinates: Coordinate[] = raw.map((p: number[]) => [Number(p[0]), Number(p[1])]);
  if (!coordinates.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))) {
    throw new BRouterError('Invalid BRouter coordinates', false);
  }
  const properties = feature.properties || {};
  const lengths = coordinates.slice(1).map((p, i) => metres(coordinates[i], p));
  const distance = lengths.reduce((sum, value) => sum + value, 0);
  const totalTime = Number(properties['total-time']);
  const duration = shortest || !Number.isFinite(totalTime) ? distance / SHORTEST_CYCLING_SPEED : totalTime;
  const last = coordinates.length - 1;
  const maneuvers: Hint[] = [{ index: 0, type: 'depart' }, ...parseVoiceHints(properties.voicehints, coordinates.length),
    { index: last, type: 'arrive' }];
  const steps = maneuvers.map((m, i) => {
    const end = i + 1 < maneuvers.length ? maneuvers[i + 1].index : last;
    const stepDistance = lengths.slice(m.index, end).reduce((sum, value) => sum + value, 0);
    const location = coordinates[m.index];
    return {
      distance: stepDistance,
      duration: distance > 0 ? stepDistance / distance * duration : 0,
      name: '',
      mode: 'cycling',
      geometry: { type: 'LineString', coordinates: m.type === 'arrive' ? [location, location] : coordinates.slice(m.index, end + 1) },
      maneuver: {
        type: m.type, location,
        ...(m.modifier ? { modifier: m.modifier } : {}),
        ...(m.exit ? { exit: m.exit } : {}),
        bearing_before: m.index > 0 ? bearing(coordinates[m.index - 1], location) : 0,
        bearing_after: m.index < last ? bearing(location, coordinates[m.index + 1]) : 0,
      },
    };
  });
  return {
    provider: 'brouter' as const,
    geometry: { type: 'LineString', coordinates },
    distance,
    duration,
    steps,
    legs: [{ steps, distance, duration }],
    comfort: coarseRouteComfort(properties.messages),
  };
}
