import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import PriorityNetworkLayer from './PriorityNetworkLayer';
import { RvClass, RvRoute } from './rvRoutes';

const mockLayers: { data: any; options: any }[] = [];
const mockMarkers: { title: string; click?: () => void }[] = [];
jest.mock('leaflet', () => ({
  canvas: () => ({ addTo: () => {} }),
  geoJSON: (data: unknown, options: unknown) => { mockLayers.push({ data, options }); return { addTo: () => {} }; },
  layerGroup: () => ({ addTo: () => {}, clearLayers: () => { mockMarkers.length = 0; } }),
  divIcon: (options: unknown) => options,
  marker: (_position: unknown, options: { title: string }) => {
    const entry: { title: string; click?: () => void } = { title: options.title };
    const marker = { on: (_event: string, handler: () => void) => { entry.click = handler; return marker; },
      addTo: () => { mockMarkers.push(entry); } };
    return marker;
  },
}));
const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; mockLayers.length = 0; mockMarkers.length = 0; });

const way = (id: string, rv_class: string, rv_names: string, lat: number, osm_class_bicycle = '1') => ({ type: 'Feature', id,
  properties: { rv_class, rv_names, rv_numbers: 'RV04', osm_class_bicycle },
  geometry: { type: 'LineString', coordinates: [[11.5, lat], [11.51, lat], [11.52, lat]] } });
const collection = { type: 'FeatureCollection', features: [
  way('osm_1', 'main', 'Radl-Stammstrecke', 48.1, '-1'),
  way('osm_2', 'district', 'Laim-Pasing', 48.2),
  way('osm_3', 'district', 'Laim-Pasing|Radl-Stammstrecke', 48.3),
] };
const makeMap = (zoom = 12) => ({ removeLayer: jest.fn(), getZoom: () => zoom, getBounds: () => ({ contains: () => true }),
  latLngToContainerPoint: ([lat, lng]: [number, number]) => ({ x: lng * 1000, y: lat * 1000 }), on: jest.fn(), off: jest.fn() });
const answer = (body: unknown) => ({ ok: true, json: async () => body });
const mockData = () => { global.fetch = jest.fn().mockResolvedValueOnce(answer({ snapshot: 'a'.repeat(64) })).mockResolvedValueOnce(answer(collection)); };
const both = new Set<RvClass>(['main', 'district']), mainOnly = new Set<RvClass>(['main']), none = new Set<RvClass>();
const drawn = () => mockLayers[mockLayers.length - 1].data.features.map((f: { id: string }) => f.id);

test('supports retry, draws main routes stronger and removes everything when hidden', async () => {
  const map = makeMap();
  global.fetch = jest.fn().mockRejectedValueOnce(new Error('offline'));
  const { rerender } = render(<PriorityNetworkLayer map={map} classes={both} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('konnte nicht geladen');
  mockData();
  fireEvent.click(screen.getByRole('button', { name: 'Erneut laden' }));
  await waitFor(() => expect(mockLayers).toHaveLength(1));
  expect(global.fetch).toHaveBeenLastCalledWith(`/street-details/${'a'.repeat(64)}/priority-network-v2.json`, expect.anything());
  const { options } = mockLayers[0];
  expect(options.interactive).toBe(false);
  expect(options.style(collection.features[0])).toEqual({ color: '#F44336', weight: 3, opacity: 1, dashArray: '6 5' });
  expect(options.style(collection.features[1])).toEqual({ color: '#E6B800', weight: 1.5, opacity: 1, dashArray: undefined });
  rerender(<PriorityNetworkLayer map={map} classes={none} />);
  expect(map.removeLayer).toHaveBeenCalled();
  expect(map.off).toHaveBeenCalledWith('moveend', expect.any(Function));
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
});

test('filters by class without loading again; a selected route stays complete', async () => {
  mockData();
  const map = makeMap();
  const { rerender } = render(<PriorityNetworkLayer map={map} classes={both} />);
  await waitFor(() => expect(mockLayers).toHaveLength(1));
  expect(drawn()).toEqual(['osm_1', 'osm_2', 'osm_3']);
  rerender(<PriorityNetworkLayer map={map} classes={mainOnly} />);
  expect(drawn()).toEqual(['osm_1']);
  rerender(<PriorityNetworkLayer map={map} classes={mainOnly} selected="Radl-Stammstrecke" />);
  expect(drawn().sort()).toEqual(['osm_1', 'osm_3']);
  rerender(<PriorityNetworkLayer map={map} classes={both} selected="Radl-Stammstrecke" />);
  const { style } = mockLayers[mockLayers.length - 1].options;
  expect(style(collection.features[0])).toMatchObject({ weight: 6, opacity: 1 });
  expect(style(collection.features[1])).toMatchObject({ weight: 1.5, opacity: 0.3 });
  expect(global.fetch).toHaveBeenCalledTimes(2);
});

test('names main routes from zoom 11 and district routes from zoom 13; a click selects the route', async () => {
  mockData();
  const select = jest.fn(), routes = jest.fn();
  const first = render(<PriorityNetworkLayer map={makeMap(12)} classes={both} onSelect={select} onRoutes={routes} />);
  await waitFor(() => expect(mockMarkers.map(m => m.title)).toEqual(['Radl-Stammstrecke']));
  mockMarkers[0].click!();
  expect(select).toHaveBeenCalledWith('Radl-Stammstrecke');
  expect(routes.mock.calls.at(-1)[0].map((r: RvRoute) => [r.name, r.class])).toEqual([['Radl-Stammstrecke', 'main'], ['Laim-Pasing', 'district']]);
  first.unmount();
  mockData();
  render(<PriorityNetworkLayer map={makeMap(13)} classes={both} />);
  await waitFor(() => expect(mockMarkers.map(m => m.title)).toEqual(['Radl-Stammstrecke', 'Laim-Pasing']));
});

test('a response arriving after hiding cannot add an obsolete layer', async () => {
  let resolve: (value: unknown) => void = () => {};
  global.fetch = jest.fn().mockImplementation(() => new Promise(done => { resolve = done; }));
  const map = makeMap();
  const { rerender } = render(<PriorityNetworkLayer map={map} classes={both} />);
  rerender(<PriorityNetworkLayer map={map} classes={none} />);
  resolve(answer({ snapshot: 'a'.repeat(64) }));
  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
  resolve(answer(collection));
  await new Promise(done => setTimeout(done, 0));
  expect(mockLayers).toHaveLength(0);
});

test('without names the routes are drawn unlabelled', async () => {
  mockData();
  render(<PriorityNetworkLayer map={makeMap(13)} classes={both} names={false} />);
  await waitFor(() => expect(mockLayers).toHaveLength(1));
  expect(mockMarkers).toHaveLength(0);
});
