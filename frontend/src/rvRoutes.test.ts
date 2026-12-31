import { StreetFeature } from './streetDetails';
import { groupRvRoutes, placeLabels, rvClass } from './rvRoutes';

test('the Masterliste values map to the two route classes', () => {
  expect(['Premium', 'Standard', 'Standard,-', '-,Premium', '-', '', undefined, '-,-'].map(rvClass))
    .toEqual(['main', 'district', 'district', 'main', undefined, undefined, undefined, undefined]);
});

test('groups ways by route, with class by length, numbers by frequency and colour shares', () => {
  const way = (id: string, properties: object, length: number): StreetFeature => ({ type: 'Feature', id, properties: { ...properties },
    geometry: { type: 'LineString', coordinates: [[11.5, 48], [11.5, 48 + length]] } });
  const [ostring, laim] = groupRvRoutes([
    way('osm_1', { rv_class: 'main', rv_names: 'Ostring', rv_numbers: 'RT88', osm_class_bicycle: '-1' }, 0.01),
    way('osm_2', { rv_class: 'main', rv_names: 'Ostring|Laim', rv_numbers: 'RT88', osm_class_bicycle: '2' }, 0.02),
    way('osm_3', { rv_class: 'district', rv_names: 'Laim|Ostring', rv_numbers: 'RB250W', osm_class_bicycle: '2' }, 0.03),
  ]);
  expect(ostring).toMatchObject({ name: 'Ostring', class: 'main', numbers: ['RT88', 'RB250W'] });
  expect(ostring.mainShare).toBeCloseTo(0.5);
  expect(ostring.shares.map(s => [s.color, Math.round(s.share * 100)])).toEqual([['#298A63', 83], ['#F44336', 17]]);
  expect(ostring.bounds[0]).toEqual([48, 11.5]);
  expect(ostring.bounds[1][0]).toBeCloseTo(48.03);
  expect(laim).toMatchObject({ name: 'Laim', class: 'district' });
});

test('a district route stays one where it shares sections with a main route', () => {
  const way = (id: string, cls: string, names: string, length: number): StreetFeature => ({ type: 'Feature', id, properties: { rv_class: cls, rv_names: names },
    geometry: { type: 'LineString', coordinates: [[11.5, 48], [11.5, 48 + length]] } });
  const routes = groupRvRoutes([way('osm_1', 'main', 'Radl-Stammstrecke', 0.01),
    way('osm_2', 'main', 'Blutenburg-Am Durchblick|Radl-Stammstrecke', 0.03), way('osm_3', 'district', 'Blutenburg-Am Durchblick', 0.02)]);
  expect(routes.map(route => [route.name, route.class, Math.round(route.mainShare * 100)]))
    .toEqual([['Radl-Stammstrecke', 'main', 100], ['Blutenburg-Am Durchblick', 'district', 60]]);
});

test('labels never cover a more important one', () => {
  expect(placeLabels([{ name: 'Ostring', x: 0, y: 0 }, { name: 'Westring', x: 10, y: 5 }, { name: 'NordRadweg', x: 10, y: 60 }])
    .map(l => l.name)).toEqual(['Ostring', 'NordRadweg']);
});
