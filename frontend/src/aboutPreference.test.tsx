import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import AboutDialog from './AboutDialog';
import { ABOUT_HIDDEN_UNTIL, aboutHidden, setAboutHidden } from './aboutPreference';
import { setLanguageForTest } from './i18n';

const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => setLanguageForTest('de'));
afterEach(() => { jest.restoreAllMocks(); window.localStorage.clear(); });

test('hiding lasts 30 days, then the start window shows again', () => {
  const now = Date.UTC(2026, 11, 18);
  expect(aboutHidden(now)).toBe(false);
  setAboutHidden(true, now);
  expect(aboutHidden(now + 29 * DAY)).toBe(true);
  expect(aboutHidden(now + 30 * DAY + 1)).toBe(false);
  setAboutHidden(false, now);
  expect(window.localStorage.getItem(ABOUT_HIDDEN_UNTIL)).toBeNull();
  expect(aboutHidden(now)).toBe(false);
});

test('junk or blocked storage shows the start window', () => {
  window.localStorage.setItem(ABOUT_HIDDEN_UNTIL, 'bogus');
  expect(aboutHidden()).toBe(false);
  jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(aboutHidden()).toBe(false);
  expect(() => setAboutHidden(true)).not.toThrow();
});

test('the checkbox stores the choice and can be undone from the menu', () => {
  const { unmount } = render(<AboutDialog open onClose={() => undefined} />);
  const box = screen.getByRole('checkbox', { name: /Beim Start nicht mehr anzeigen \(30 Tage\)/ });
  expect((box as HTMLInputElement).checked).toBe(false);
  fireEvent.click(box);
  expect(aboutHidden()).toBe(true);
  unmount();
  render(<AboutDialog open onClose={() => undefined} />);
  const again = screen.getByRole('checkbox', { name: /Beim Start nicht mehr anzeigen/ });
  expect((again as HTMLInputElement).checked).toBe(true);
  fireEvent.click(again);
  expect(aboutHidden()).toBe(false);
});
