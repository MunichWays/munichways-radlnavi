import { safeStreetUrl, streetDetailGroup, streetLinks, streetName, streetRating, streetSearchRadius, streetText, streetTextParts, mapillaryPreview, streetSmoothness } from './streetDetails';
import { StreetSearchIndex } from './streetDetailsSearch';
import outsideMunich from './fixtures/street-outside-munich.json';

test('normalizes missing text without losing zero and falls back to MunichWays name', () => {
  expect(streetText(' - ')).toBeUndefined();
  expect(streetText(null)).toBeUndefined();
  expect(streetText(0)).toBe('0');
  expect(streetName({ osm_name: ' ', munichways_name: 'Name' })).toBe('Name');
  expect(streetName({})).toBe('Streckenabschnitt');
});
test.each([['3', 'Hervorragend'], ['2', 'Gemütlich'], ['1', 'Durchschnittlich'], ['0', 'Keine Aussage'],
  ['-1', 'Stressig'], ['-2', 'Sehr stressig'], ['-3', 'Unter allen Umständen vermeiden']])('OSM class %s overrides exported rating', (value, label) => {
  expect(streetRating({ osm_class_bicycle: value, color: 'red' }).label).toBe(label);
});
test('unknown/missing classes use known exported colors or an explicit unrated label', () => {
  expect(streetRating({ munichways_color: 'gelb' }).color).toBe('#E6B800');
  expect(streetRating({ color: 'green' }).label).toBe('Grün');
  expect(streetRating({ osm_class_bicycle: 'invalid', color: 'unknown' }).label).toBe('Nicht bewertet');
});

test('MunichWays-only geometry is searchable and uses its own detail partition', () => {
  const id = `mw_${'a'.repeat(64)}`;
  const feature = { type: 'Feature', id, properties: { munichways_name: 'MW-Weg', color: 'yellow' },
    geometry: { type: 'LineString', coordinates: [[11.5, 48.1], [11.6, 48.1]] } };
  const index = new StreetSearchIndex({ type: 'FeatureCollection', features: [feature] }, 1);
  expect(index.search(48.1, 11.55, 20)[0].id).toBe(id);
  expect(streetDetailGroup(id)).toBe('mw-aa');
});
test('extracts text and deduplicated safe links from HTML without accepting executable or relative URLs', () => {
  const links = streetLinks('<p><a href="https://example.org/a" onclick="bad()"><b>Mehr</b></a></p>' +
    '<a href="javascript:alert(1)">Bad</a><a href="data:text/html,x">Bad</a><a href="/relative">Bad</a>' +
    '<a href="https://example.org/a">Duplicate</a><a href="https://example.org/b">Zwei</a>');
  expect(links).toEqual([{ title: 'Mehr', url: 'https://example.org/a' }, { title: 'Zwei', url: 'https://example.org/b' }]);
  expect(streetLinks('https://www.mapillary.com/app/?pKey=1, https://example.org')).toHaveLength(2);
  expect(safeStreetUrl('https://user:secret@example.org')).toBeUndefined();
  expect(safeStreetUrl('//example.org')).toBeUndefined();
  expect(safeStreetUrl('javascript:https://example.org')).toBeUndefined();
});
test('uses numeric OSM IDs for group paths, rejecting traversal', () => {
  expect(streetDetailGroup('osm_123')).toBe('23');
  expect(streetDetailGroup('osm_1')).toBe('01');
  expect(() => streetDetailGroup('osm_../x')).toThrow();
});

test('only accepts Mapillary-owned image links for the preview', () => {
  expect(mapillaryPreview({ munichways_mapillary_link: '<a href="https://www.mapillary.com/app/?pKey=123&amp;focus=photo">Bild</a>' })?.id).toBe('123');
  expect(mapillaryPreview({ munichways_mapillary_link: 'https://www.mapillary.com/embed?image_key=old_key' })?.id).toBe('old_key');
  expect(mapillaryPreview({ munichways_mapillary_link: 'https://www.mapillary.com.evil.test/app/?pKey=123' })).toBeUndefined();
  expect(mapillaryPreview({ munichways_mapillary_link: 'https://www.mapillary.com/app/?pKey=../x' })).toBeUndefined();
  expect(mapillaryPreview({})).toBeUndefined();
  expect(streetSmoothness('good')).toBe('gut');
  expect(streetSmoothness('unknown')).toBe('unknown');
});

const line = (id: number, lat = 48.1) => ({ type: 'Feature', id: `osm_${id}`, properties: { munichways_id: 'shared' },
  geometry: { type: 'LineString', coordinates: [[11.5, lat], [11.502, lat]] } });
const collection = (features: any[]) => ({ type: 'FeatureCollection', features });

test('finds the middle of a line, selects parallel ways separately and applies the meter radius', () => {
  const index = new StreetSearchIndex(collection([line(1), line(2, 48.1001), line(3, 48.101)]), 3);
  const results = index.search(48.1, 11.501, 20);
  expect(results.map(c => c.id)).toEqual(['osm_1', 'osm_2']);
  expect(results[0].distance).toBeLessThan(0.01);
  expect(index.search(48.1, 11.501, 5).map(c => c.id)).toEqual(['osm_1']);
  expect(index.search(11.501, 48.1, 20)).toEqual([]);
  expect(index.search(48.3, 11.5, 20)).toEqual([]);
});
test('bbox overlap alone is not a hit and degenerate segments do not break distance calculation', () => {
  const diagonal = { ...line(1), geometry: { type: 'LineString', coordinates: [[11.5, 48.1], [11.502, 48.102]] } };
  const pointLine = { ...line(2), geometry: { type: 'LineString', coordinates: [[11.501, 48.1], [11.501, 48.1]] } };
  const index = new StreetSearchIndex(collection([diagonal, pointLine]), 2);
  expect(index.search(48.1, 11.501, 5).map(c => c.id)).toEqual(['osm_2']);
});
test('rejects malformed collections, duplicate IDs and disconnected geometry formats', () => {
  expect(() => new StreetSearchIndex(collection([line(1)]), 2)).toThrow();
  expect(() => new StreetSearchIndex(collection([line(1), line(1)]), 2)).toThrow();
  expect(() => new StreetSearchIndex(collection([{ ...line(1), geometry: { type: 'MultiLineString', coordinates: [] } }]), 1)).toThrow();
});
test('search tolerance shrinks with zoom and never exceeds twenty meters', () => {
  expect(streetSearchRadius(48.1, 14)).toBe(20);
  expect(streetSearchRadius(48.1, 19)).toBeLessThan(2);
});

test('finds an added Oberbayern way outside Munich without a MunichWays master-list ID', () => {
  const index = new StreetSearchIndex(collection([outsideMunich]), 1);
  const [a, b] = outsideMunich.geometry.coordinates;
  const results = index.search((a[1] + b[1]) / 2, (a[0] + b[0]) / 2, 20);
  expect(results.map(result => result.id)).toEqual(['osm_171431838']);
  expect(streetName(results[0].properties)).toBe('Wuhrweg');
  expect(streetRating(results[0].properties).label).toBe('Gemütlich');
});

test('priority search excludes nearby non-network ways and all mode restores them', () => {
  const index = new StreetSearchIndex(collection([line(1), line(2, 48.1001)]), 2);
  expect(index.search(48.1, 11.501, 20, new Set(['osm_2'])).map(c => c.id)).toEqual(['osm_2']);
  expect(index.search(48.1, 11.501, 20, new Set())).toEqual([]);
  expect(index.search(48.1, 11.501, 20).map(c => c.id)).toEqual(['osm_1', 'osm_2']);
});

test('text fields: HTML becomes text and safe links, plain text stays as it is', () => {
  // unique_id 14728
  expect(streetTextParts('siehe <a href="https://docs.google.com/document/d/1/edit#heading=h.y" target="_blank"> Konzept: Zwergerstraße in Neubiberg</a>'))
    .toEqual([{ text: 'siehe ' }, { text: 'Konzept: Zwergerstraße in Neubiberg', url: 'https://docs.google.com/document/d/1/edit#heading=h.y' }]);
  // unique_id 11018: the image is dropped, its link stays
  expect(streetTextParts('Musterlösung. <img src="https://example.org/a.jpg" height="300" /> <a href="https://example.org/a.jpg"> Bild</a>'))
    .toEqual([{ text: 'Musterlösung. ' }, { text: 'Bild', url: 'https://example.org/a.jpg' }]);
  expect(streetTextParts('<p>Siehe <b>hier</b>:<br><a href="https://example.org/">Seite</a>, danach &amp; mehr</p>'))
    .toEqual([{ text: 'Siehe hier: ' }, { text: 'Seite', url: 'https://example.org/' }, { text: ', danach & mehr' }]);
  for (const plain of ['Breite < 2 m & Gegenverkehr > 30', 'Zeile 1\nZeile 2']) expect(streetTextParts(plain)).toEqual([{ text: plain }]);
  for (const empty of ['-', '', null, '<p></p>']) expect(streetTextParts(empty)).toEqual([]);
});
test('text fields: unsafe links and scripts are not carried over', () => {
  expect(streetTextParts('Text <a href="javascript:bad()">Link</a><script>bad()</script>')).toEqual([{ text: 'Text Link' }]);
});
