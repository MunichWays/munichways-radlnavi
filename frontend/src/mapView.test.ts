import { DEFAULT_MAP_VIEW, MAP_VIEW_PREFERENCE, readMapView, rememberMapView } from './mapView';

afterEach(() => { jest.restoreAllMocks(); window.localStorage.clear(); });

function fakeMap(lat: number, lng: number, zoom: number) {
  const handlers: Record<string, () => void> = {};
  return {
    getCenter: () => ({ lat, lng }), getZoom: () => zoom,
    on: (event: string, h: () => void) => { handlers[event] = h; },
    off: (event: string) => { delete handlers[event]; },
    fire: (event: string) => handlers[event]?.(),
  };
}

test('the last view is stored after a move and read on the next start', () => {
  expect(readMapView()).toEqual(DEFAULT_MAP_VIEW);
  const map = fakeMap(47.6612345678, 10.987654321, 15.5);
  const stop = rememberMapView(map);
  map.fire('moveend');
  expect(readMapView()).toEqual({ lat: 47.661235, lng: 10.987654, zoom: 15.5 });
  stop();
  expect(map.fire('moveend')).toBeUndefined();
});

test('invalid or blocked storage falls back to Munich', () => {
  for (const stored of ['garbage', '{"lat":200,"lng":11,"zoom":14}', '{"lat":48,"lng":11}']) {
    window.localStorage.setItem(MAP_VIEW_PREFERENCE, stored);
    expect(readMapView()).toEqual(DEFAULT_MAP_VIEW);
  }
  jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(readMapView()).toEqual(DEFAULT_MAP_VIEW);
});
