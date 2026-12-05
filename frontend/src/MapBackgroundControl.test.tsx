import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import MapBackgroundControl, { ALL_RATING_LAYERS, MapBackground, RatingLayer } from './MapBackgroundControl';

function Example({ onChange = () => {} }: { onChange?: (value: MapBackground) => void }) {
  const [background, setBackground] = useState<MapBackground>('standard');
  return <MapBackgroundControl value={background} onChange={value => {
    onChange(value);
    setBackground(value);
  }} />;
}

test('selects one background and closes the menu without another callback for the active choice', async () => {
  const changed = jest.fn();
  render(<Example onChange={changed} />);
  const button = screen.getByRole('button', { name: 'Kartenansicht auswählen' });
  expect(button).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(button);
  expect(screen.getByRole('menuitemradio', { name: 'Standard' })).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Reduziert' }));
  expect(changed).toHaveBeenCalledTimes(1);
  expect(changed).toHaveBeenLastCalledWith('reduced');
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
  fireEvent.click(button);
  expect(screen.getByRole('menuitemradio', { name: 'Reduziert' })).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Reduziert' }));
  expect(changed).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
  fireEvent.click(button);
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Standard' }));
  expect(changed).toHaveBeenLastCalledWith('standard');
});

test('ratings are a multiple choice that keeps the menu open, with all and none as shortcuts', () => {
  function Ratings() {
    const [ratings, setRatings] = useState<ReadonlySet<RatingLayer>>(ALL_RATING_LAYERS);
    return <>
      <MapBackgroundControl value="standard" onChange={() => {}} ratings={ratings} onRatingsChange={setRatings} />
      <output data-testid="ratings">{[...ratings].sort().join(',')}</output>
    </>;
  }
  render(<Ratings />);
  fireEvent.click(screen.getByRole('button', { name: 'Kartenansicht auswählen' }));
  const item = (name: string) => screen.getByRole('menuitemcheckbox', { name });
  expect(item('Alle Bewertungen')).toHaveAttribute('aria-checked', 'true');
  expect(item('Keine Bewertungen')).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(item('MunichWays Formel'));
  expect(screen.getByTestId('ratings')).toHaveTextContent(/^munichways,priority$/);
  expect(item('Alle Bewertungen')).toHaveAttribute('aria-checked', 'false');
  expect(screen.getByRole('menu')).toBeInTheDocument();
  fireEvent.click(item('Keine Bewertungen'));
  expect(screen.getByTestId('ratings')).toHaveTextContent(/^$/);
  expect(item('class:bicycle')).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(item('MunichWays RadlVorrang-Netz'));
  expect(screen.getByTestId('ratings')).toHaveTextContent(/^priority$/);
  fireEvent.click(item('Alle Bewertungen'));
  expect(screen.getByTestId('ratings')).toHaveTextContent(/^formel,munichways,priority$/);
});

test('Escape dismisses the menu without changing the background and restores focus', async () => {
  const changed = jest.fn();
  render(<Example onChange={changed} />);
  const button = screen.getByRole('button', { name: 'Kartenansicht auswählen' });
  act(() => button.focus());
  fireEvent.click(button);
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
  expect(changed).not.toHaveBeenCalled();
  expect(button).toHaveFocus();
});
