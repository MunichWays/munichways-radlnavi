import { coarseRouteComfort, coarseWayRating, wayTags } from './coarseRouteComfort';

// Same cases as munich-ways-app test/routing/coarse_route_comfort_test.dart.
const HEADER = ['Longitude', 'Latitude', 'Elevation', 'Distance', 'CostPerKm', 'ElevCost', 'TurnCost', 'NodeCost',
  'InitialCost', 'WayTags', 'NodeTags', 'Time', 'Energy'];
const row = (distance: number, tags: string) => ['0', '0', '0', String(distance), '0', '0', '0', '0', '0', tags, '', '0', '0'];
const rate = (tags: string) => coarseWayRating(wayTags(tags));

test('rates ways with the stage 1 rules of the Radkarte', () => {
  expect(rate('highway=cycleway surface=asphalt')).toBe('green');
  expect(rate('highway=path bicycle=designated')).toBe('green');
  expect(rate('highway=footway bicycle=yes surface=sett')).toBe('green');
  expect(rate('highway=track surface=gravel')).toBe('yellow');
  expect(rate('highway=residential surface=asphalt')).toBe('yellow');
  expect(rate('highway=service')).toBe('yellow');
  expect(rate('highway=unclassified surface=dirt')).toBe('red');
  expect(rate('highway=secondary surface=asphalt')).toBe('red');
  expect(rate('highway=primary_link')).toBe('red');
  // Closed to bicycles: nearly always a cycle track beside.
  expect(rate('highway=primary bicycle=no')).toBe('red');
  // One-way cycle paths are sidepaths, like the main road beside them.
  expect(rate('highway=cycleway oneway=yes')).toBe('red');
});

test('leaves ways unrated that the map leaves uncoloured', () => {
  expect(rate('highway=trunk')).toBeNull();
  expect(rate('highway=footway')).toBeNull();
  expect(rate('highway=steps bicycle=yes')).toBeNull();
  expect(rate('highway=residential bicycle=dismount')).toBeNull();
  expect(rate('highway=service service=driveway')).toBeNull();
  expect(rate('highway=track access=private')).toBeNull();
  expect(rate('highway=track access=no bicycle=yes')).toBe('green');
  expect(rate('route=ferry')).toBeNull();
});

test('aggregates like the RadlNavi backend', () => {
  const comfort = coarseRouteComfort([HEADER,
    row(500, 'highway=cycleway surface=asphalt'),
    row(300, 'highway=residential surface=asphalt'),
    row(100, 'highway=secondary'),
    row(100, 'highway=footway'),
  ])!;
  expect(comfort.estimated).toBe(true);
  expect(comfort.coverage).toBe(90);
  expect(comfort.sufficientCoverage).toBe(true);
  // (500 * 100 + 300 * 70 + 100 * 35) / 900 = 82.8
  expect(comfort.index).toBe(83);
  expect(comfort.distribution).toEqual({ green: 50, yellow: 30, red: 10, black: 0, unrated: 10 });
});

test('no index below 70 % rated, nothing without usable messages', () => {
  const comfort = coarseRouteComfort([HEADER, row(600, 'highway=footway'), row(400, 'highway=cycleway')])!;
  expect(comfort.coverage).toBe(40);
  expect(comfort.sufficientCoverage).toBe(false);
  expect(comfort.index).toBeNull();
  expect(coarseRouteComfort(null)).toBeNull();
  expect(coarseRouteComfort([HEADER])).toBeNull();
  expect(coarseRouteComfort([['Distance'], ['5']])).toBeNull();
  expect(coarseRouteComfort([HEADER, row(0, 'highway=cycleway')])).toBeNull();
});

test('percentages always add up to 100', () => {
  const d = coarseRouteComfort([HEADER, row(1, 'highway=cycleway'), row(1, 'highway=residential'), row(1, 'highway=primary')])!
    .distribution;
  expect(d.black + d.red + d.yellow + d.green + d.unrated).toBe(100);
});
