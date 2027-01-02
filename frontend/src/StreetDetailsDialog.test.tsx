import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import StreetDetailsControl from './StreetDetailsDialog';

const mockSearch = jest.fn();
const mockDetails = jest.fn();
const mockDispose = jest.fn();
jest.mock('./streetDetailsClient', () => ({ StreetDetailsClient: function () {
  return { search: mockSearch, details: mockDetails, dispose: mockDispose };
} }));
const manifest = { snapshot: 'a'.repeat(64), retrievedAt: '2026-10-31T10:00:00Z', sourceCreatedAt: '2026-10-26',
  sourceUrl: 'https://www.munichways.de/App/IST_RadlVorrangNetz_Oberbayern_V20.geojson' };
const candidate = (id = '123', name = 'Altostraße') => ({ id: `osm_${id}`, properties: { osm_name: name },
  geometry: { type: 'LineString', coordinates: [[11.5, 48.1], [11.502, 48.1]] }, distance: 0 });
const query = { lat: 48.1, lng: 11.501, zoom: 16 };
beforeEach(() => {
  jest.clearAllMocks();
  mockSearch.mockResolvedValue({ manifest, candidates: [candidate()] });
  mockDetails.mockResolvedValue({ osm_id: '123', osm_name: 'Altostraße', osm_class_bicycle: '-2',
    osm_highway: 'residential', osm_surface: 'asphalt', osm_smoothness: 'good', osm_lit: 'yes',
    osm_bicycle: 'designated', osm_access: 'agricultural;forestry',
    munichways_status_implementation: 'offen', munichways_current: 'Viel befahrene Straße', munichways_target: 'Radweg verbreitern', osm_width: '2.5',
    munichways_links: '<a href="https://example.org">Weiterlesen</a><a href="javascript:bad()">Unsicher</a>' });
});

test('opens details, highlights the full line, preserves fields and safe links, and clears on Escape', async () => {
  const highlight = jest.fn();
  render(<StreetDetailsControl query={query} onHighlight={highlight} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Details anzeigen' }));
  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByText('Altostraße')).toBeInTheDocument();
  expect(dialog).toHaveTextContent('Sehr stressig · OSM-Bewertungs-Level: -2');
  expect(dialog).toHaveTextContent('Viel befahrene Straße');
  expect(dialog).toHaveTextContent('Radweg verbreitern');
  expect(within(dialog).getByText('offen')).toHaveAttribute('href', 'https://www.munichways.de/karte-status-umsetzung/');
  expect(dialog).toHaveTextContent('2,5 Meter');
  expect(dialog).toHaveTextContent('Straßenart: Wohnstraße');
  expect(dialog).toHaveTextContent('Oberfläche: Asphalt');
  expect(dialog).toHaveTextContent('Ebenheit: gut');
  expect(dialog).toHaveTextContent('Beleuchtung: Ja');
  expect(dialog).toHaveTextContent('Fahrradregelung: Für Radverkehr vorgesehen');
  expect(dialog).toHaveTextContent('Zugang: Landwirtschaftlicher Verkehr; Forstwirtschaftlicher Verkehr');
  expect(dialog).toHaveTextContent('Datenstand 26.10.2026, Quelle IST_RadlVorrangNetz_Oberbayern_V20.geojson.');
  expect(dialog).not.toHaveTextContent('V20-Streckendetails');
  const link = within(dialog).getByRole('link', { name: 'Weiterlesen', hidden: true });
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  expect(within(dialog).queryByText('Unsicher')).not.toBeInTheDocument();
  expect(highlight).toHaveBeenLastCalledWith(candidate());
  fireEvent.keyDown(dialog, { key: 'Escape', code: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(highlight).toHaveBeenLastCalledWith(null);
});
test('a rated way without V20 data shows its rating, why, and the OSM link', async () => {
  mockSearch.mockResolvedValue({ manifest, candidates: [] });
  const ratedWayAt = jest.fn().mockResolvedValue({ id: 4711, rating: 1, source: 'formel',
    reason: 'path 2 | surface=gravel -1' });
  render(<StreetDetailsControl query={query} onHighlight={jest.fn()} ratedWayAt={ratedWayAt} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Details anzeigen' }));
  const dialog = await screen.findByRole('dialog');
  expect(ratedWayAt).toHaveBeenCalledWith(48.1, 11.501);
  expect(dialog).toHaveTextContent('berechnet mit der MunichWays Formel');
  expect(within(dialog).getByRole('link', { name: 'So rechnet die MunichWays Formel', hidden: true }))
    .toHaveAttribute('href', '/formel/');
  expect(dialog).toHaveTextContent('Warum diese Farbe?');
  expect(dialog).toHaveTextContent('Ausgangswert: Weg ohne Autoverkehr – Grün');
  expect(dialog).toHaveTextContent('Oberfläche: Schotter → eine Stufe schlechter');
  expect(dialog).not.toHaveTextContent('Masterliste');
  expect(within(dialog).getByRole('link', { name: 'Weg 4711 in OpenStreetMap ansehen', hidden: true }))
    .toHaveAttribute('href', 'https://www.openstreetmap.org/way/4711');
  expect(mockDetails).not.toHaveBeenCalled();
});
test('V20 data take precedence over the rated way', async () => {
  const ratedWayAt = jest.fn().mockResolvedValue({ id: 4711, rating: 2, source: 'munichways' });
  render(<StreetDetailsControl query={query} onHighlight={jest.fn()} ratedWayAt={ratedWayAt} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Details anzeigen' }));
  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByText('Altostraße')).toBeInTheDocument();
  expect(dialog).not.toHaveTextContent('Weg 4711 in OpenStreetMap');
});
test('a Bezirksstrecke links to the overview of the RadlVorrang routes, a Hauptstrecke keeps its own links', async () => {
  mockDetails.mockResolvedValueOnce({ osm_name: 'Altostraße', rv_class: 'district' });
  const view = render(<StreetDetailsControl query={query} onHighlight={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Details anzeigen' }));
  expect(await screen.findByRole('link', { name: 'Bezirksstrecke' }))
    .toHaveAttribute('href', 'https://www.munichways.de/unsere-radlvorrang-strecken/');
  view.unmount();
  mockDetails.mockResolvedValueOnce({ osm_name: 'Altostraße', rv_class: 'main', rv_route_link: '<a href="https://example.org/ostring">Ostring</a>' });
  render(<StreetDetailsControl query={query} onHighlight={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Details anzeigen' }));
  expect(await screen.findByRole('link', { name: 'Ostring' })).toBeInTheDocument();
  expect(screen.getByText('Hauptstrecke')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Hauptstrecke' })).not.toBeInTheDocument();
});
test('requires a choice for parallel streets and fetches only the selected candidate', async () => {
  mockSearch.mockResolvedValue({ manifest, candidates: [candidate(), candidate('224', 'Nebenweg')] });
  const highlight = jest.fn();
  render(<StreetDetailsControl query={query} onHighlight={highlight} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Details anzeigen' }));
  expect(mockDetails).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /Nebenweg.*OSM 224/ }));
  await waitFor(() => expect(mockDetails).toHaveBeenCalledWith(manifest, 'osm_224', expect.any(AbortSignal)));
  expect(highlight).toHaveBeenLastCalledWith(candidate('224', 'Nebenweg'));
});
test('stale search and detail replies cannot replace a new point or a closed dialog', async () => {
  let resolveSearch: (v: any) => void = () => {};
  mockSearch.mockReturnValueOnce(new Promise(resolve => { resolveSearch = resolve; }));
  const highlight = jest.fn();
  const view = render(<StreetDetailsControl query={query} onHighlight={highlight} />);
  view.rerender(<StreetDetailsControl query={{ ...query, lng: 11.6 }} onHighlight={highlight} />);
  expect(await screen.findByRole('button', { name: 'Details anzeigen' })).toBeInTheDocument();
  await act(async () => resolveSearch({ manifest, candidates: [] }));
  expect(screen.getByRole('button', { name: 'Details anzeigen' })).toBeInTheDocument();
  let resolveDetails: (v: any) => void = () => {};
  mockDetails.mockReturnValueOnce(new Promise(resolve => { resolveDetails = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: 'Details anzeigen' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Schließen' }));
  await act(async () => resolveDetails({ osm_name: 'Verspätet' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(highlight).toHaveBeenLastCalledWith(null);
  view.unmount();
  expect(mockDispose).toHaveBeenCalledTimes(1);
});
test('distinguishes zoom, no match and loading failures, and retries a failed detail load', async () => {
  const highlight = jest.fn();
  const view = render(<StreetDetailsControl query={{ ...query, zoom: 13 }} onHighlight={highlight} />);
  expect(screen.getByText(/bitte hineinzoomen/)).toBeInTheDocument();
  expect(mockSearch).not.toHaveBeenCalled();
  mockSearch.mockResolvedValueOnce({ manifest, candidates: [] });
  view.rerender(<StreetDetailsControl query={query} onHighlight={highlight} />);
  await waitFor(() => expect(screen.queryByText(/werden gesucht/)).not.toBeInTheDocument());
  expect(screen.queryByText(/keine V20-Streckendetails/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Details anzeigen' })).not.toBeInTheDocument();
  mockSearch.mockRejectedValueOnce(new Error('Netzwerkfehler'));
  view.rerender(<StreetDetailsControl query={{ ...query, lng: 11.6 }} onHighlight={highlight} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Netzwerkfehler');
  fireEvent.click(screen.getByRole('button', { name: 'Streckensuche wiederholen' }));
  mockDetails.mockRejectedValueOnce(new Error('Ladefehler'));
  fireEvent.click(await screen.findByRole('button', { name: 'Details anzeigen' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Ladefehler');
  fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
  expect(await screen.findByText('Altostraße')).toBeInTheDocument();
});

test('floating details stay open when the map menu closes, can minimize and move using the header', async () => {
  const highlight = jest.fn();
  const view = render(<StreetDetailsControl query={query} onHighlight={highlight} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Details anzeigen' }));
  expect(await screen.findByText('Altostraße')).toBeInTheDocument();
  view.rerender(<StreetDetailsControl query={null} onHighlight={highlight} />);
  const dialog = screen.getByRole('dialog');
  expect(dialog).toHaveAttribute('aria-modal', 'false');
  expect(dialog).toHaveTextContent('Altostraße');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Verkleinern' }));
  expect(screen.getByText('Altostraße')).not.toBeVisible();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Öffnen' }));
  expect(screen.getByText('Altostraße')).toBeVisible();
  fireEvent.keyDown(screen.getByLabelText('Streckendetails verschieben, auch mit Pfeiltasten'), { key: 'ArrowRight' });
  expect(dialog).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('shows Mapillary preview first and source metadata last', async () => {
  mockDetails.mockResolvedValue({ osm_id: '123', osm_name: 'Mit Bild',
    munichways_mapillary_link: 'https://www.mapillary.com/app/?pKey=147463230717937' });
  render(<StreetDetailsControl query={query} onHighlight={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Details anzeigen' }));
  const preview = await screen.findByTitle('Mapillary-Straßenansicht');
  expect(preview).toHaveAttribute('src', 'https://www.mapillary.com/embed?image_key=147463230717937&style=photo');
  const content = preview.closest('.street-window-content')!;
  expect(content.firstElementChild).toHaveClass('street-mapillary');
  expect(content.lastElementChild).toHaveClass('street-snapshot');
});

test('switching the network closes old details and forwards the new mode to search', async () => {
  const highlight = jest.fn();
  const { rerender } = render(<StreetDetailsControl query={query} onHighlight={highlight} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Details anzeigen' }));
  await screen.findByRole('dialog');
  mockSearch.mockResolvedValue({ manifest, candidates: [] });
  rerender(<StreetDetailsControl query={query} mode="priority" onHighlight={highlight} />);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(highlight).toHaveBeenLastCalledWith(null);
  expect(mockSearch).toHaveBeenLastCalledWith(query.lat, query.lng, query.zoom, expect.any(AbortSignal), 'priority');
  await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument());
  expect(screen.queryByRole('button', { name: 'Details anzeigen' })).not.toBeInTheDocument();
});
test('HTML in the description is shown as a link, not as code', async () => {
  mockDetails.mockResolvedValueOnce({ osm_name: 'Zwergerstraße',
    munichways_description: 'siehe <a href="https://example.org/konzept" target="_blank"> Konzept: Zwergerstraße</a>' });
  render(<StreetDetailsControl query={query} onHighlight={jest.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Details anzeigen' }));
  const link = await screen.findByRole('link', { name: 'Konzept: Zwergerstraße' });
  expect(link).toHaveAttribute('href', 'https://example.org/konzept');
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  expect(screen.getByRole('dialog')).toHaveTextContent('Beschreibung: siehe Konzept: Zwergerstraße');
  expect(screen.getByRole('dialog')).not.toHaveTextContent('<a');
});
