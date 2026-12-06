import { readFileSync } from 'fs';
import { join } from 'path';
import { routingAreaFrom } from './routingArea';

describe('routing area', () => {
  const area = routingAreaFrom(JSON.parse(readFileSync(join(__dirname, '../public/region.json'), 'utf8')));

  // The repository file is the Oberbayern dev region; the frontend build
  // replaces it with the deployed region (Bayern), see make_region.mjs.
  it('contains places in the region', () => {
    expect(area.contains(48.137, 11.575)).toBe(true); // München
    expect(area.contains(47.866, 12.122)).toBe(true); // Rosenheim
  });

  it('rejects places outside Bavaria', () => {
    expect(area.contains(52.52, 13.405)).toBe(false); // Berlin
    expect(area.contains(48.775, 9.182)).toBe(false); // Stuttgart
    expect(area.contains(47.267, 11.393)).toBe(false); // Innsbruck
  });

  it('honours holes and multipolygons', () => {
    const square = (x: number, y: number, d: number) => [[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]];
    const multi = routingAreaFrom({ type: 'MultiPolygon', coordinates: [[square(0, 0, 10), square(4, 4, 2)], [square(20, 20, 1)]] });
    expect(multi.contains(1, 1)).toBe(true);
    expect(multi.contains(5, 5)).toBe(false);
    expect(multi.contains(20.5, 20.5)).toBe(true);
    expect(() => routingAreaFrom({ type: 'FeatureCollection', features: [] })).toThrow();
  });
});
