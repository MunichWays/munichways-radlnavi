// @ts-ignore
import textInstructions from 'osrm-text-instructions';
import { BRouterError, brouterProfile, brouterToRoute, fetchBRouterRoute, parseVoiceHints } from './brouterRoute';
import paris from './fixtures/brouter-paris.json';

// fixtures/brouter-paris.json: a real brouter.de answer (trekking, Rue de Bercy
// to Hôtel de Ville, 10.12.2026).

test('profiles follow the app: Direkt fastbike, otherwise trekking', () => {
  expect(brouterProfile('standard')).toBe('trekking');
  expect(brouterProfile('discovery')).toBe('trekking');
  expect(brouterProfile('direct')).toBe('fastbike');
});

test('a BRouter answer becomes a RadlNavi-shaped route', () => {
  const route = brouterToRoute(paris);
  const coordinates = paris.features[0].geometry.coordinates;
  expect(route.provider).toBe('brouter');
  expect(route.geometry.coordinates).toHaveLength(coordinates.length);
  expect(route.geometry.coordinates[0]).toEqual([coordinates[0][0], coordinates[0][1]]);
  // Close to BRouter's own track length (2657 m).
  expect(Math.abs(route.distance - 2657)).toBeLessThan(15);
  expect(route.duration).toBe(444);
  // depart, 23 turn hints, arrive
  expect(route.steps).toHaveLength(25);
  expect(route.steps[0].maneuver.type).toBe('depart');
  expect(route.steps[1].maneuver).toMatchObject({ type: 'turn', modifier: 'slight left', location: route.geometry.coordinates[3] });
  expect(route.steps[24].maneuver.type).toBe('arrive');
  // Steps join up to the whole line and its length.
  const total = route.steps.reduce((sum, step) => sum + step.distance, 0);
  expect(total).toBeCloseTo(route.distance, 6);
  expect(route.steps.reduce((sum, step) => sum + step.duration, 0)).toBeCloseTo(444, 6);
  expect(route.steps[1].geometry.coordinates[0]).toEqual(route.geometry.coordinates[3]);
  // The coarse comfort comes from the way tags.
  expect(route.comfort?.estimated).toBe(true);
  // The navigation text works with these steps.
  expect(textInstructions('v5').compile('de', route.steps[1])).toMatch(/links/);
});

test('turn hints: a malformed or unknown hint disables all of them', () => {
  expect(parseVoiceHints([[3, 2, 0, 1, 0], [5, 13, 2, 1, 0]], 10)).toEqual([
    { index: 3, type: 'turn', modifier: 'left' }, { index: 5, type: 'roundabout', modifier: 'straight', exit: 2 }]);
  expect(parseVoiceHints([[3, 2, 0, 1, 0], [2, 5, 0, 1, 0]], 10)).toEqual([]);
  expect(parseVoiceHints([[3, 99, 0, 1, 0]], 10)).toEqual([]);
  expect(parseVoiceHints([[3, 13, 0, 1, 0]], 10)).toEqual([]);
  expect(parseVoiceHints(undefined, 10)).toEqual([]);
  // Hints at start or end are left to depart and arrive.
  expect(parseVoiceHints([[0, 2, 0, 1, 0], [9, 5, 0, 1, 0]], 10)).toEqual([]);
});

test('shortest reports walking time; RadlNavi assumes 16 km/h', () => {
  const route = brouterToRoute(paris, true);
  expect(route.duration).toBeCloseTo(route.distance / (16 / 3.6), 6);
});

const response = (status: number, body: unknown) => ({
  ok: status === 200, status,
  json: async () => body, text: async () => typeof body === 'string' ? body : JSON.stringify(body),
}) as Response;

test('requests the whole route with all points and the variant profile', async () => {
  const fetchImpl = jest.fn(async () => response(200, paris));
  const route = await fetchBRouterRoute([{ lat: '48.84', lon: '2.37' }, { lat: 48.85, lon: 2.36 }, { lat: '48.86', lon: '2.35' }],
    'direct', new AbortController().signal, fetchImpl as any);
  const url = decodeURIComponent((fetchImpl.mock.calls[0] as any[])[0]);
  expect(url).toContain('lonlats=2.37,48.84|2.36,48.85|2.35,48.86');
  expect(url).toContain('profile=fastbike');
  expect(url).toContain('format=geojson');
  expect(route.provider).toBe('brouter');
});

test('a stopped trekking route is retried once as shortest, then reported busy', async () => {
  const fetchImpl = jest.fn()
    .mockResolvedValueOnce(response(400, 'operation killed by thread-priority-watchdog after 4 seconds'))
    .mockResolvedValueOnce(response(200, paris));
  const route = await fetchBRouterRoute([{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }], 'standard', new AbortController().signal, fetchImpl, 0);
  expect(fetchImpl.mock.calls[1][0]).toContain('profile=shortest');
  expect(route.duration).toBeCloseTo(route.distance / (16 / 3.6), 6);

  const busy = jest.fn().mockResolvedValue(response(403, 'Please, retry later!'));
  await expect(fetchBRouterRoute([{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }], 'standard', new AbortController().signal, busy, 0))
    .rejects.toMatchObject({ busy: true });
  expect(busy).toHaveBeenCalledTimes(2);

  const broken = jest.fn().mockResolvedValue(response(400, 'target island detected'));
  const error = await fetchBRouterRoute([{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }], 'standard', new AbortController().signal, broken, 0)
    .catch(e => e);
  expect(error).toBeInstanceOf(BRouterError);
  expect(error.busy).toBe(false);
  expect(broken).toHaveBeenCalledTimes(1);
});
