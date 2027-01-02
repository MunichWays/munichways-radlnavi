import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import RouteSummary, { summaryPadding } from './RouteSummary';

test('folds down to the comfort value and opens again', () => {
  render(<RouteSummary comfort="78/100"><p>Balken</p></RouteSummary>);
  expect(screen.getByText('Balken')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Verkleinern' }));
  expect(screen.queryByText('Balken')).not.toBeInTheDocument();
  expect(screen.getByText('78/100')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Aufklappen' }));
  expect(screen.getByText('Balken')).toBeInTheDocument();
});

test('the route is shown beside the panel on a wide map, above it on a phone', () => {
  const box = (left: number, top: number, right: number, bottom: number) =>
    ({ left, top, right, bottom, width: right - left, height: bottom - top }) as DOMRect;
  expect(summaryPadding(box(0, 0, 1900, 900), box(15, 740, 375, 885))).toEqual({ left: 0, bottom: 160 });
  expect(summaryPadding(box(0, 0, 1900, 700), box(15, 500, 375, 685))).toEqual({ left: 375, bottom: 0 });
  expect(summaryPadding(box(0, 0, 390, 800), box(15, 640, 375, 785))).toEqual({ left: 0, bottom: 160 });
  // Never more than half of the map.
  expect(summaryPadding(box(0, 0, 390, 300), box(15, 40, 375, 285))).toEqual({ left: 0, bottom: 150 });
  expect(summaryPadding(box(0, 0, 390, 800), null)).toEqual({ left: 0, bottom: 0 });
});
