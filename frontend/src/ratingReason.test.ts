import { explainRating, formulaPage, stepLabel } from './ratingReason';
import { setLanguageForTest as setLanguage } from './i18n';

const lines = (reason: string, source = 'formel') =>
  explainRating(reason, source)?.lines.map(l => l.steps === undefined ? l.text : `${l.text} → ${stepLabel(l.steps)}`);

afterEach(() => setLanguage('de'));

test('formula reasons become a starting point and steps', () => {
  expect(lines('path 2 | surface=gravel -1 | width=1.5 -1')).toEqual([
    'Ausgangswert: Weg ohne Autoverkehr – Grün',
    'Oberfläche: Schotter → eine Stufe schlechter',
    'Breite: 1,5 Meter → eine Stufe schlechter',
  ]);
  expect(lines('sidepath of main road -1 | cycleway:width=0.8 -1 | sidepath at least red')).toEqual([
    'Ausgangswert: Radweg neben einer Hauptstraße – Rot',
    'Breite des Radwegs: 0,8 Meter → eine Stufe schlechter',
    'Radwege neben Straßen werden höchstens bis Rot abgewertet',
  ]);
  expect(lines('residential 1 | tram rails -1 | maxspeed 50 + bus route -1')).toEqual([
    'Ausgangswert: Wohnstraße – Gelb',
    'Straßenbahngleise auf der Fahrbahn → eine Stufe schlechter',
    'Tempo 50 und Buslinie → eine Stufe schlechter',
  ]);
  expect(lines('main road, worse side -2')).toEqual([
    'Ausgangswert: Hauptstraße ohne Radfahrstreifen oder Radweg (ein Schutzstreifen reicht nicht: Lücke im Radnetz); maßgeblich ist die schlechtere Straßenseite – Schwarz',
  ]);
  expect(lines('oneway main road -1')?.[0]).toBe('Ausgangswert: Hauptstraße mit Radfahrstreifen oder Radweg – Rot');
  expect(lines('service without motor vehicles 2')?.[0]).toContain('ohne Kfz-Verkehr – Grün');
  expect(lines('crossing 1')?.[0]).toBe('Ausgangswert: Querung einer Straße oder Bahnlinie – Gelb');
  expect(lines('crossing of main road -1')?.[0]).toBe('Ausgangswert: Querung einer Hauptstraße – Rot');
  expect(lines('path 2 | smoothness=bad -2')?.[1]).toMatch(/→ 2 Stufen schlechter$/);
  expect(lines('path 2 | something new +1')?.[1]).toBe('something new → eine Stufe besser');
  expect(lines('track 2 | tracktype=grade5 -3')).toEqual([
    'Ausgangswert: Wirtschaftsweg – Grün',
    'Wegzustand: grade5, weich → 3 Stufen schlechter',
  ]);
  expect(lines('track 2 | track without surface details -1')?.[1])
    .toBe('Keine Angaben zu Ebenheit, Wegzustand oder Oberfläche → eine Stufe schlechter');
  expect(lines('residential 1 | smoothness=good +0')?.[1]).toMatch(/^Ebenheit: .+ → keine Änderung$/);
  expect(lines('track 2 | surface=asphalt +0')?.[1]).toBe('Oberfläche: Asphalt → keine Änderung');
});

test('class:bicycle, missing and unknown reasons', () => {
  expect(lines('class:bicycle=-1', 'munichways')).toEqual([
    'Die OSM-Gemeinschaft hat diesen Weg in OpenStreetMap bewertet: OSM-Bewertungs-Level class:bicycle = -1. Es hat Vorrang vor der Formel.',
  ]);
  expect(explainRating(undefined, 'formel')).toBeNull();
  expect(explainRating('garbage', 'formel')).toBeNull();
});

test('English', () => {
  setLanguage('en');
  expect(lines('path 2 | surface=gravel -1')).toEqual([
    'Starting point: Path without motor traffic – Green',
    'Surface: Gravel → one step worse',
  ]);
});

test('the formula page follows the language, with the same section ids', () => {
  expect(formulaPage()).toBe('/formel/');
  expect(formulaPage('osm-bewertungs-level')).toBe('/formel/#osm-bewertungs-level');
  setLanguage('en');
  expect(formulaPage()).toBe('/formel/en/');
  expect(formulaPage('ausserhalb')).toBe('/formel/en/#ausserhalb');
});
