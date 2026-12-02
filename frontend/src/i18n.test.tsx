import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TextEncoder, TextDecoder } from 'util';
import { detectLanguage, LANGUAGE_PREFERENCE, LANGUAGES, MESSAGES, chooseLanguage, initLanguage, language, setLanguageForTest, t } from './i18n';
import { OSM_LABELS, SMOOTHNESS_LABELS, streetOsmText, streetRating, streetWidth } from './streetDetails';
import { appGuidancePreview } from './appGuidancePreview';
import { listSteps } from './RouteInspector';
import { readTransferGpx } from './routeTransfer';
import RouteStops from './RouteStops';
import AboutDialog from './AboutDialog';
import k19 from './testFixtures/k19-crossing.json';
import k24Left from './testFixtures/k24-west-north-left-entry-4-exit-6.json';
import weissensee from './testFixtures/weissensee-medium-turns.json';

Object.assign(globalThis, { TextEncoder, TextDecoder });

const placeholders = (text: string) => (text.match(/\{\w+\}/g) || []).sort().join(',');

afterEach(() => {
  setLanguageForTest('de');
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('dictionary', () => {
  test('every key has a non-empty text with the same placeholders in both languages', () => {
    const keys = Object.keys(MESSAGES.de);
    expect(Object.keys(MESSAGES.en).sort()).toEqual([...keys].sort());
    for (const key of keys) {
      for (const lang of LANGUAGES) {
        expect([key, lang, MESSAGES[lang][key as keyof typeof MESSAGES.de].trim().length > 0]).toEqual([key, lang, true]);
      }
      expect([key, placeholders(MESSAGES.en[key as keyof typeof MESSAGES.de])])
        .toEqual([key, placeholders(MESSAGES.de[key as keyof typeof MESSAGES.de])]);
    }
  });

  test('OSM value labels cover the same tags in both languages', () => {
    expect(Object.keys(SMOOTHNESS_LABELS.en).sort()).toEqual(Object.keys(SMOOTHNESS_LABELS.de).sort());
    expect(Object.keys(OSM_LABELS.en).sort()).toEqual(Object.keys(OSM_LABELS.de).sort());
    for (const field of Object.keys(OSM_LABELS.de)) {
      expect([field, Object.keys(OSM_LABELS.en[field]).sort()]).toEqual([field, Object.keys(OSM_LABELS.de[field]).sort()]);
    }
  });

  test('placeholders are filled and German is the default', () => {
    expect(language()).toBe('de');
    expect(t('stops.label', { n: 2 })).toBe('Zwischenziel 2');
    setLanguageForTest('en');
    expect(t('stops.label', { n: 2 })).toBe('Stop 2');
  });
});

describe('language choice', () => {
  test.each([
    ['?lang=en', 'de', ['de-DE'], 'en'],
    ['?lang=de', 'en', ['en-US'], 'de'],
    ['?lang=fr', 'en', ['de-DE'], 'en'],
    ['', 'de', ['en-US'], 'de'],
    ['', null, ['en-US', 'de'], 'en'],
    ['', null, ['fr-FR'], 'en'],
    ['', null, ['de-AT'], 'de'],
    ['', null, ['DE'], 'de'],
    ['', 'xx', [], 'de'],
  ])('search %p, stored %p, browser %p → %p', (search, stored, browser, expected) => {
    expect(detectLanguage(search, stored, browser)).toBe(expected);
  });

  test('init follows the browser and sets the page language; a menu choice is remembered', () => {
    const languages = jest.spyOn(window.navigator, 'languages', 'get').mockReturnValue(['en-GB']);
    try {
      window.history.replaceState(null, '', '/?variant=direct');
      expect(initLanguage()).toBe('en');
      expect(document.documentElement.lang).toBe('en');
      window.history.replaceState(null, '', '/?variant=direct&lang=en');
      chooseLanguage('de');
      expect(window.localStorage.getItem(LANGUAGE_PREFERENCE)).toBe('de');
      expect(window.location.search).toBe('?variant=direct');
      expect(document.documentElement.lang).toBe('de');
      setLanguageForTest('en');
      expect(initLanguage()).toBe('de');
    } finally { languages.mockRestore(); }
  });
});

describe('English output', () => {
  test('street details translate labels but keep unknown values', () => {
    setLanguageForTest('en');
    expect(streetOsmText('osm_surface', 'asphalt;sett')).toBe('Asphalt; Sett');
    expect(streetOsmText('osm_surface', 'rechts:paving_stones')).toBe('right: Paving stones');
    expect(streetOsmText('osm_smoothness', 'bad')).toBe('bad');
    expect(streetOsmText('osm_surface', 'Kunstrasen')).toBe('Kunstrasen');
    expect(streetWidth('links: 1,5')).toBe('left: 1.5 m');
    expect(streetRating({ osm_class_bicycle: '-2' }).label).toBe('Very stressful');
    expect(streetRating({ munichways_color: 'grün' }).label).toBe('Green');
  });

  test('app preview uses English rules and the English catalog text', () => {
    setLanguageForTest('en');
    const medium: any = weissensee.routes[0];
    expect(appGuidancePreview(medium, listSteps(medium)).rows.find(r => r.step.name === 'Untersbergstraße')?.appSpeech)
      .toBe('Here turn left onto Untersbergstraße, then right.');
    const reviewed: any = k24Left.routes[0];
    const macro = appGuidancePreview(reviewed, listSteps(reviewed)).rows.find(r => r.previewKey)!;
    expect(macro.appSpeech).toBe(reviewed.guidance.junctions[0].instruction.advance.en);
    expect(macro.appDisplay).toBe('120/40 m ' + reviewed.guidance.junctions[0].instruction.display.en);
    const standard: any = k19.routes[0];
    const prompt = appGuidancePreview(standard, listSteps(standard)).rows.find(r => r.previewKey)!;
    expect(prompt.appSpeech).toBe('Go straight on at the big junction.');
    expect(prompt.appDisplay).toBe('120/40 m big junction straight on');
  });

  test('turn instructions come from osrm-text-instructions in English', () => {
    setLanguageForTest('en');
    const route: any = { legs: [{ steps: [{ name: 'Landsberger Straße', distance: 100, mode: 'cycling',
      maneuver: { type: 'turn', modifier: 'left', location: [11.57, 48.14] } }] }] };
    expect(listSteps(route)[0].baseInstruction).toBe('Turn left onto Landsberger Straße');
    setLanguageForTest('de');
    expect(listSteps(route)[0].baseInstruction).toBe('Links abbiegen auf Landsberger Straße');
  });

  test('GPX import errors are English', () => {
    setLanguageForTest('en');
    expect(() => readTransferGpx('<gpx')).toThrow('The GPX file is damaged.');
  });

  test('components switch language without losing their state', () => {
    const onChange = jest.fn();
    render(<RouteStops stops={[null]} onChange={onChange} />);
    expect(screen.getByRole('combobox', { name: 'Zwischenziel 1' })).toBeInTheDocument();
    act(() => setLanguageForTest('en'));
    expect(screen.getByRole('combobox', { name: 'Stop 1' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Add stop'));
    expect(onChange).toHaveBeenCalledWith([null, null]);
  });

  test('About dialog has an English version', () => {
    setLanguageForTest('en');
    render(<AboutDialog open onClose={() => undefined} />);
    expect(screen.getByRole('heading', { name: 'How bike-friendly are Munich’s streets?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explore the map' })).toBeInTheDocument();
  });
});
