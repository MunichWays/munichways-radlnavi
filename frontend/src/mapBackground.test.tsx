import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MAP_BACKGROUND_PREFERENCE, useMapBackground } from './mapBackground';

function Example() {
  const [background, setBackground] = useMapBackground();
  return <button onClick={() => setBackground(background === 'osm' ? 'reduced' : 'osm')}>{background}</button>;
}

afterEach(() => { jest.restoreAllMocks(); window.localStorage.clear(); });

test('unknown stored choices and the former default Standard become the Radkarte', () => {
  for (const stored of ['obsolete', 'standard']) {
    window.localStorage.setItem(MAP_BACKGROUND_PREFERENCE, stored);
    const { unmount } = render(<Example />);
    expect(screen.getByRole('button').textContent).toBe('radkarte');
    unmount();
  }
  window.localStorage.setItem(MAP_BACKGROUND_PREFERENCE, 'osm');
  render(<Example />);
  expect(screen.getByRole('button').textContent).toBe('osm');
});

test('blocked storage keeps selection usable and recovers when storage returns', () => {
  const read = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
  const write = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  render(<Example />);
  expect(screen.getByRole('button').textContent).toBe('radkarte');
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('button').textContent).toBe('osm');
  read.mockRestore();
  write.mockRestore();
  fireEvent.click(screen.getByRole('button'));
  expect(window.localStorage.getItem(MAP_BACKGROUND_PREFERENCE)).toBe('reduced');
  fireEvent.click(screen.getByRole('button'));
  expect(window.localStorage.getItem(MAP_BACKGROUND_PREFERENCE)).toBe('osm');
});
