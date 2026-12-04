import { searchViewbox, setVisibleSearchArea } from './searchArea';

afterEach(() => setVisibleSearchArea(null));

test('address search prefers Munich until the map is shown', () => {
  expect(searchViewbox()).toBe('11.1,48.5,12,47.8');
});

test('address search prefers the visible map area', () => {
  setVisibleSearchArea({ west: 10.6, south: 48.2, east: 11.2, north: 48.5 });
  expect(searchViewbox()).toBe('10.6000,48.5000,11.2000,48.2000');
});

test('a view of a few streets is widened around its centre', () => {
  setVisibleSearchArea({ west: 11.57, south: 48.13, east: 11.58, north: 48.14 });
  expect(searchViewbox()).toBe('11.4250,48.2350,11.7250,48.0350');
});
