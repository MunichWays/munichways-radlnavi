import { StreetFeature } from './streetDetails';
import { groupRvRoutes, placeLabels, rvComfort } from './rvRoutes';

const way = (id: string, properties: object, length: number): StreetFeature => ({ type: 'Feature', id, properties: { ...properties },
  geometry: { type: 'LineString', coordinates: [[11.5, 48], [11.5, 48 + length]] } });

test('groups ways by Hauptstrecke, with its own number and colour shares', () => {
  const routes = groupRvRoutes([
    way('osm_1', { rv_class: 'main', rv_names: 'Ostring', rv_numbers: 'RT88', osm_class_bicycle: '-1' }, 0.01),
    way('osm_2', { rv_class: 'main', rv_names: 'Ostring|Giesing-Perlach', rv_numbers: 'RT88|RV16', osm_class_bicycle: '2' }, 0.05),
    way('osm_3', { rv_class: 'district' }, 0.03),
  ]);
  expect(routes.map(route => route.name)).toEqual(['Giesing-Perlach', 'Ostring']);
  const ostring = routes[1];
  expect(routes.map(route => route.number)).toEqual(['RV16', 'RT88']);
  expect(ostring.shares.map(s => [s.color, Math.round(s.share * 100)])).toEqual([['#298A63', 83], ['#F44336', 17]]);
  expect(ostring.comfort).toBe(89);  // (5 x 100 + 1 x 35) / 6
  expect(ostring.bounds[0]).toEqual([48, 11.5]);
  expect(ostring.bounds[1][0]).toBeCloseTo(48.05);
});

test('labels never cover a more important one', () => {
  expect(placeLabels([{ name: 'Ostring', x: 0, y: 0 }, { name: 'Westring', x: 10, y: 5 }, { name: 'NordRadweg', x: 10, y: 60 }])
    .map(l => l.name)).toEqual(['Ostring', 'NordRadweg']);
});

test('the comfort index leaves out unrated ways and needs 70 percent rated length', () => {
  const shares = (green: number, black: number, unrated: number) => [
    { color: '#298A63', share: green }, { color: '#4D4D4D', share: black }, { color: '#9E9E9E', share: unrated }];
  expect(rvComfort(shares(0.6, 0.2, 0.2))).toBe(75);
  expect(rvComfort(shares(0.6, 0, 0.4))).toBeNull();
});
