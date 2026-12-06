import { comfortSourceParts } from './comfortSources';
import { setLanguageForTest as setLanguage } from './i18n';

afterEach(() => setLanguage('de'));

test('lists the rating sources of the route that occur, linked to their explanation', () => {
  expect(comfortSourceParts({ osm: 45, formula: 53, none: 2 })).toEqual([
    { key: 'osm', text: 'OSM-Bewertungs-Level 45 %', anchor: 'osm-bewertungs-level' },
    { key: 'formula', text: 'MunichWays Formel 53 %', anchor: 'formel' },
    { key: 'none', text: 'ohne Bewertung 2 %', anchor: undefined },
  ]);
  expect(comfortSourceParts({ osm: 100, formula: 0, none: 0 }).map(p => p.text)).toEqual(['OSM-Bewertungs-Level 100 %']);
  setLanguage('en');
  expect(comfortSourceParts({ osm: 0, formula: 90, none: 10 }).map(p => p.text)).toEqual(['MunichWays formula 90%', 'not rated 10%']);
});

test('shows nothing without sources (older API) or without distance', () => {
  expect(comfortSourceParts(undefined)).toEqual([]);
  expect(comfortSourceParts({ osm: 0, formula: 0, none: 0 })).toEqual([]);
});
