import { createCyclingRatingLayer, dataTile, nearestWay, overzoom } from './cyclingRatingLayer';

test('nearestWay finds the closest way of a visible source within the radius', () => {
  const layer = { extent: 4096, features: [
    { id: 1, properties: { rating: 2, source: 'formel' as const }, geometry: [[{ x: 0, y: 100 }, { x: 1000, y: 100 }]] },
    { id: 2, properties: { rating: -1, source: 'munichways' as const }, geometry: [[{ x: 0, y: 130 }, { x: 1000, y: 130 }]] },
  ] };
  const both = new Set(['formel', 'munichways'] as const);
  expect(nearestWay(layer, { x: 500, y: 125 }, 50, both)).toEqual({ id: 2, rating: -1, source: 'munichways' });
  expect(nearestWay(layer, { x: 500, y: 125 }, 50, new Set(['formel'] as const))).toEqual({ id: 1, rating: 2, source: 'formel' });
  expect(nearestWay(layer, { x: 500, y: 300 }, 50, both)).toBeNull();
});

jest.mock('pmtiles', () => ({ PMTiles: function () { return { getZxy: jest.fn() }; } }));

test('zooms up to 14 read their own tile, deeper zooms the zoom-14 ancestor', () => {
  expect(dataTile({ z: 14, x: 8719, y: 5687 })).toEqual({ z: 14, x: 8719, y: 5687, scale: 1 });
  expect(dataTile({ z: 16, x: 34879, y: 22750 })).toEqual({ z: 14, x: 8719, y: 5687, scale: 4 });
});

test('overzoom moves ancestor geometry into the extent of the map tile', () => {
  const tile = { layers: { cycling_rating: { extent: 4096, features: [
    { geometry: [[{ x: 1024, y: 2048 }, { x: 3072, y: 4096 }]] },
  ] } } };
  // Zoom 15 tile (1, 1) inside zoom-14 tile (0, 0): its lower right quarter.
  overzoom(tile, { z: 15, x: 1, y: 1 });
  expect(tile.layers.cycling_rating.features[0].geometry).toEqual(
    [[{ x: -2048, y: 0 }, { x: 2048, y: 4096 }]]);
  const same = { layers: { cycling_rating: { extent: 4096, features: [{ geometry: [[{ x: 1, y: 2 }]] }] } } };
  expect(overzoom(same, { z: 14, x: 3, y: 4 }).layers.cycling_rating.features[0].geometry).toEqual([[{ x: 1, y: 2 }]]);
});

test('the chosen sources are drawn, the others skipped', () => {
  const made: any[] = [];
  (globalThis as any).L = { VectorGrid: { Protobuf: { prototype: {}, extend: () => function (this: any, url: string, options: any) {
    Object.assign(this, { url, options, redraw: jest.fn() });
    made.push(this);
  } } } };
  const layer = createCyclingRatingLayer(({ rating }) => ({ rating }), { zIndex: 2 }, 'https://tiles.example/r.pmtiles');
  const style = made[0].options.vectorTileLayerStyles.cycling_rating;
  expect(made[0].options.zIndex).toBe(2);
  expect(style({ rating: -1, source: 'formel' })).toEqual({ rating: -1 });
  layer.setSources(new Set(['munichways']));
  expect(made[0].redraw).toHaveBeenCalled();
  expect(style({ rating: -1, source: 'formel' })).toEqual([]);
  expect(style({ rating: 2, source: 'munichways' })).toEqual({ rating: 2 });
});
