import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import MapBackgroundControl, { ALL_BOUNDARY_LAYERS, ALL_RATING_LAYERS, BoundaryLayer, MapBackground, RatingLayer } from './MapBackgroundControl';

function Example({ onChange = () => {} }: { onChange?: (value: MapBackground) => void }) {
  const [background, setBackground] = useState<MapBackground>('radkarte');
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
  expect(screen.getByRole('menuitemradio', { name: 'Radkarte' })).toHaveAttribute('aria-checked', 'true');
  expect(screen.getAllByRole('menuitemradio').map(item => item.textContent))
    .toEqual(['Radkarte', 'OSM', 'Reduziert', 'Luftbild Bayern', 'Alle Bewertungen', 'Keine Bewertungen']);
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
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'OSM' }));
  expect(changed).toHaveBeenLastCalledWith('osm');
});

test('ratings are a multiple choice that keeps the menu open, with all and none as shortcuts', () => {
  function Ratings() {
    const [ratings, setRatings] = useState<ReadonlySet<RatingLayer>>(ALL_RATING_LAYERS);
    return <>
      <MapBackgroundControl value="radkarte" onChange={() => {}} ratings={ratings} onRatingsChange={setRatings} />
      <output data-testid="ratings">{[...ratings].sort().join(',')}</output>
    </>;
  }
  render(<Ratings />);
  fireEvent.click(screen.getByRole('button', { name: 'Kartenansicht auswählen' }));
  const item = (name: string) => screen.getByRole('menuitemcheckbox', { name });
  const preset = (name: string) => screen.getByRole('menuitemradio', { name });
  expect(preset('Alle Bewertungen')).toHaveAttribute('aria-checked', 'true');
  expect(preset('Keine Bewertungen')).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(item('MunichWays Formel'));
  expect(screen.getByTestId('ratings')).toHaveTextContent(/^munichways,rvDistrict,rvMain$/);
  // A selection of layers is neither all nor none.
  expect(preset('Alle Bewertungen')).toHaveAttribute('aria-checked', 'false');
  expect(preset('Keine Bewertungen')).toHaveAttribute('aria-checked', 'false');
  expect(screen.getByRole('menu')).toBeInTheDocument();
  fireEvent.click(preset('Keine Bewertungen'));
  expect(preset('Keine Bewertungen')).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByTestId('ratings')).toHaveTextContent(/^$/);
  expect(item('OSM-Bewertungs-Level')).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(item('RadlVorrang: Hauptstrecken'));
  expect(screen.getByTestId('ratings')).toHaveTextContent(/^rvMain$/);
  fireEvent.click(item('RadlVorrang: Bezirksstrecken'));
  expect(screen.getByTestId('ratings')).toHaveTextContent(/^rvDistrict,rvMain$/);
  fireEvent.click(preset('Alle Bewertungen'));
  expect(screen.getByTestId('ratings')).toHaveTextContent(/^formel,munichways,rvDistrict,rvMain$/);
});

test('boundaries are a third section below the ratings, with explanations behind an i icon', async () => {
  function Boundaries() {
    const [boundaries, setBoundaries] = useState<ReadonlySet<BoundaryLayer>>(ALL_BOUNDARY_LAYERS);
    return <>
      <MapBackgroundControl value="radkarte" onChange={() => {}} boundaries={boundaries} onBoundariesChange={setBoundaries} />
      <output data-testid="boundaries">{[...boundaries].sort().join(',')}</output>
    </>;
  }
  render(<Boundaries />);
  fireEvent.click(screen.getByRole('button', { name: 'Kartenansicht auswählen' }));
  expect(screen.getAllByRole('menuitemcheckbox').map(item => item.getAttribute('aria-label')).slice(-2))
    .toEqual(['München', 'Bayern']);
  expect(screen.getByText('Grenzen')).toBeInTheDocument();
  expect(screen.queryByText(/Stadtbezirke/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Bayern' }));
  expect(screen.getByTestId('boundaries')).toHaveTextContent(/^districts$/);
  expect(screen.getByRole('menu')).toBeInTheDocument();
  // Tapping the i icon shows the explanation and leaves the layer as it is.
  fireEvent.click(screen.getByRole('button', { name: 'Info zu München' }));
  expect(await screen.findByRole('tooltip')).toHaveTextContent(/Stadtbezirke: BA-Nummern ab Zoom 12/);
  expect(screen.getByTestId('boundaries')).toHaveTextContent(/^districts$/);
  fireEvent.click(screen.getByRole('button', { name: 'Info zu Bayern' }));
  expect(await screen.findByRole('tooltip')).toHaveTextContent(/außerhalb mit BRouter/);
  expect(screen.getByRole('menuitemcheckbox', { name: 'Bayern' })).toHaveAttribute('aria-checked', 'false');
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
