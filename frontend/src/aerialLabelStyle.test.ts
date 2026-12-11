import { applyAerialLabels } from './aerialLabelStyle';

test('over the aerial images only labels stay, white with a dark halo', () => {
  const layers = [
    { id: 'background', type: 'background' },
    { id: 'building', type: 'fill' },
    { id: 'road_one_way_arrow', type: 'symbol', layout: { 'icon-image': 'arrow' } },
    { id: 'munichways_housenumber', type: 'symbol', layout: { 'text-field': ['get', 'housenumber'] } },
    { id: 'highway-name-minor', type: 'symbol', layout: { 'text-field': '{name}' } },
  ];
  const hidden: string[] = [];
  const paint: Record<string, Record<string, unknown>> = {};
  applyAerialLabels({
    getStyle: () => ({ layers }),
    setLayoutProperty: (id, name, value) => { if (name === 'visibility' && value === 'none') hidden.push(id); },
    setPaintProperty: (id, name, value) => { (paint[id] ??= {})[name] = value; },
  });
  expect(hidden).toEqual(['background', 'building', 'road_one_way_arrow']);
  expect(Object.keys(paint)).toEqual(['munichways_housenumber', 'highway-name-minor']);
  expect(paint['highway-name-minor']['text-color']).toBe('#ffffff');
});
