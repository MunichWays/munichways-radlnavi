import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { HOUSE_NUMBER_LAYER_ID, houseNumberBeforeId, houseNumberLayer } from './houseNumberStyle';

test('the house number layer is a valid MapLibre style', () => {
  const errors = validateStyleMin({
    version: 8,
    glyphs: 'https://example.org/fonts/{fontstack}/{range}.pbf',
    sources: { openmaptiles: { type: 'vector', url: 'https://example.org/tiles.json' } },
    layers: [houseNumberLayer()] as any,
  } as any);
  expect(errors).toEqual([]);
});

test('house numbers appear only close up (Leaflet zoom 17)', () => {
  const layer = houseNumberLayer();
  expect(layer.id).toBe(HOUSE_NUMBER_LAYER_ID);
  expect(layer['source-layer']).toBe('housenumber');
  expect(layer.minzoom).toBe(16);
});

test('house numbers go below the first label, so street names win', () => {
  const layers = [
    { id: 'building', type: 'fill' },
    { id: 'road_one_way_arrow', type: 'symbol' },
    { id: 'highway-name-path', type: 'symbol' },
  ];
  expect(houseNumberBeforeId(layers)).toBe('road_one_way_arrow');
  expect(houseNumberBeforeId([{ id: 'building', type: 'fill' }])).toBeUndefined();
});
