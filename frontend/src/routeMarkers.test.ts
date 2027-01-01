import { existsSync } from 'fs';
import { join } from 'path';
import { destinationMarkerIcon, startMarkerIcon, stopMarkerIcon } from './routeMarkers';

test('start and destination use different, existing symbols', () => {
  const urls = [startMarkerIcon, destinationMarkerIcon].map(icon => icon.options.iconUrl);
  expect(new Set(urls).size).toBe(2);
  urls.forEach(url => expect(existsSync(join(__dirname, '..', 'public', url))).toBe(true));
});

test('stops show their number', () => {
  expect(decodeURIComponent(stopMarkerIcon(2).options.iconUrl)).toContain('>2</text>');
  expect(stopMarkerIcon(2)).toBe(stopMarkerIcon(2));
});
