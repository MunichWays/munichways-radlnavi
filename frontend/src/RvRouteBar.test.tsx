import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import RvRouteBar from './RvRouteBar';
import { RvRoute } from './rvRoutes';

const route = (name: string, number: string): RvRoute => ({ name, number, comfort: 74,
  shares: [{ color: '#298A63', share: 0.6 }, { color: '#F44336', share: 0.4 }], bounds: [[48, 11], [49, 12]], features: [] });
const routes = [route('Radl-Stammstrecke', 'RV04'), route('Ostring', 'RT88')];

test('finds a route by number, reports the choice and shows its key figures', () => {
  const select = jest.fn(), close = jest.fn();
  const { rerender } = render(<RvRouteBar routes={routes} selected={null} onSelect={select} onClose={close} />);
  const input = screen.getByRole('combobox', { name: 'Strecke oder Nummer' });
  act(() => input.focus());
  fireEvent.mouseDown(input);
  expect(screen.getAllByRole('option')).toHaveLength(2);
  fireEvent.change(input, { target: { value: 'rv04' } });
  expect(screen.getAllByRole('option')).toHaveLength(1);
  fireEvent.click(screen.getByRole('option', { name: /Radl-Stammstrecke/ }));
  expect(select).toHaveBeenCalledWith('Radl-Stammstrecke');
  rerender(<RvRouteBar routes={routes} selected="Radl-Stammstrecke" onSelect={select} onClose={close} />);
  expect(screen.getByRole('region')).toHaveTextContent('Hauptstrecke · RV04Radl-Komfort: 74/100');
  expect(screen.getByRole('img', { name: 'Anteile der Bewertungen' })).toHaveTextContent('60 %40 %');
  fireEvent.click(screen.getByRole('button', { name: 'Schließen' }));
  expect(close).toHaveBeenCalled();
});
