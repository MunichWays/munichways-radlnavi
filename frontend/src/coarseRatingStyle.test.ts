import { featureFilter, validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import { coarseRatingLayers } from './coarseRatingStyle';

const EXTENT = 8192;

// A short east-west line at lat/lng, as a feature of the zoom-14 tile around it.
function lineAt(lat: number, lng: number, properties: Record<string, unknown>) {
  const z = 14;
  const n = 2 ** z;
  const fx = (lng + 180) / 360 * n;
  const rad = lat * Math.PI / 180;
  const fy = (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * n;
  const canonical = { z, x: Math.floor(fx), y: Math.floor(fy) };
  const x = Math.round((fx - canonical.x) * EXTENT);
  const y = Math.round((fy - canonical.y) * EXTENT);
  // MapLibre loads the geometry into the feature before a filter with "within".
  const feature = { type: 2 as const, properties, geometry: [[{ x, y }, { x: x + 50, y }]] };
  return { feature, canonical };
}

function colourAt(lat: number, lng: number, properties: Record<string, unknown>) {
  const { feature, canonical } = lineAt(lat, lng, properties);
  const hits = coarseRatingLayers().filter(layer =>
    featureFilter(layer.filter as any).filter({ zoom: 15 } as any, feature as any, canonical as any));
  return hits.map(layer => layer.paint['line-color']);
}

const BERLIN = [52.52, 13.405] as const;
const MUNICH = [48.137, 11.575] as const;

test('the layers are a valid MapLibre style', () => {
  const errors = validateStyleMin({
    version: 8,
    sources: { openmaptiles: { type: 'vector', url: 'https://example.org/tiles.json' } },
    layers: coarseRatingLayers() as any,
  } as any);
  expect(errors).toEqual([]);
});

test('outside Bayern the app rules colour each way once', () => {
  expect(colourAt(...BERLIN, { class: 'path', subclass: 'cycleway' })).toEqual(['#298a63']);
  expect(colourAt(...BERLIN, { class: 'track', surface: 'unpaved' })).toEqual(['#e6b800']);
  expect(colourAt(...BERLIN, { class: 'minor' })).toEqual(['#e6b800']);
  expect(colourAt(...BERLIN, { class: 'minor', surface: 'unpaved' })).toEqual(['#f44336']);
  expect(colourAt(...BERLIN, { class: 'primary' })).toEqual(['#f44336']);
  expect(colourAt(...BERLIN, { class: 'path', subclass: 'cycleway', oneway: 1 })).toEqual([]);
  expect(colourAt(...BERLIN, { class: 'path', subclass: 'footway' })).toEqual([]);
  expect(colourAt(...BERLIN, { class: 'service', service: 'parking_aisle' })).toEqual([]);
  expect(colourAt(...BERLIN, { class: 'motorway' })).toEqual([]);
});

test('inside Bayern the precise rating map alone carries the colour', () => {
  expect(colourAt(...MUNICH, { class: 'path', subclass: 'cycleway' })).toEqual([]);
  expect(colourAt(...MUNICH, { class: 'primary' })).toEqual([]);
});
