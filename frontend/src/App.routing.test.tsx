import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { TextEncoder, TextDecoder } from 'util';
import fixture from './fixtures/route-transfer.json';
import parisRoute from './fixtures/brouter-paris.json';
import { trackGpx, transferGpx } from './routeTransfer';
Object.assign(globalThis, { TextEncoder, TextDecoder });

// Full MUI rendering plus debounced lookup/routing can exceed Jest's 5 s
// default on CI or while Android tooling is compiling on the same machine.
jest.setTimeout(15000);

const mockHandlers: Record<string, Function> = {};
const mockRatingsLayer = { addTo: jest.fn(), removeFrom: jest.fn(), setSources: jest.fn() };
const mockRatingsOptions: { zIndex?: number } = {};
const mockMap = {
  on: (event: string, handler: Function) => { mockHandlers[event] = handler; },
  off: jest.fn(), getZoom: () => 16,
  getBounds: () => ({ getWest: () => 11.5, getSouth: () => 48.1, getEast: () => 11.6, getNorth: () => 48.2 }),
  removeLayer: jest.fn(),
  invalidateSize: jest.fn(), setBearing: jest.fn(), fitBounds: jest.fn(),
  getSize: () => ({ x: 800, y: 600 }), getContainer: () => document.body,
  setView: jest.fn(),
};
const mockStreetSearch = jest.fn().mockResolvedValue({ manifest: { retrievedAt: '2026-10-31' }, candidates: [] });
jest.mock('./PriorityNetworkLayer', () => ({ __esModule: true, default: ({ classes }: any) =>
  classes.size ? <div data-testid="v20-ratings" data-classes={[...classes].join(',')} /> : null }));
jest.mock('./RadkarteBackground', () => ({ __esModule: true, default: () => <div data-testid="radkarte" /> }));
jest.mock('./cyclingRatingLayer', () => ({ createCyclingRatingLayer: (_style: any, options: any) => {
  Object.assign(mockRatingsOptions, options);
  return mockRatingsLayer;
} }));
jest.mock('./streetDetailsClient', () => ({ StreetDetailsClient: function () {
  return { search: mockStreetSearch, details: jest.fn(), dispose: jest.fn() };
} }));
beforeEach(() => {
  mockStreetSearch.mockResolvedValue({ manifest: { retrievedAt: '2026-10-31' }, candidates: [] });
  window.localStorage.clear();
});
jest.mock("leaflet.vectorgrid", () => {
  const L = require("leaflet");
  L.control.zoom = () => ({ addTo: jest.fn() });
  (globalThis as any).L = L;
  return {};
});

test('two intermediate stops use one ordered routing request and produce an exportable navigation snapshot', async () => {
  const original = global.fetch;
  const requests: string[] = [];
  global.fetch = jest.fn(async (url: any) => {
    requests.push(String(url));
    const body = String(url).includes('/route/v1/bike/') ? fixture.response :
      url === '/region.json' ? { features: [{ geometry: { coordinates: [[]] } }] } : {};
    return { ok: true, status: 200, json: async () => body } as Response;
  });
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const { unmount } = await renderApp();
    await waitFor(() => expect(mockHandlers.contextmenu).toBeDefined());
    const open = (lat: number, lng: number) => act(() => mockHandlers.contextmenu({ originalEvent: { preventDefault() {}, clientX: 100, clientY: 100 }, latlng: { lat, lng } }));
    open(48.15, 11.54); fireEvent.click(screen.getByText('Route von hier'));
    open(48.18, 11.57); fireEvent.click(screen.getByText('Route hierhin'));
    open(48.16, 11.55); fireEvent.click(screen.getByText('Zwischenziel setzen'));
    expect(screen.getByRole('combobox', { name: 'Zwischenziel 1' })).toHaveValue('[48.160000, 11.550000]');
    for (const [i, coords] of ['48.17, 11.56'].entries()) {
      fireEvent.click(screen.getByText('Zwischenziel hinzufügen'));
      fireEvent.change(screen.getByRole('combobox', { name: `Zwischenziel ${i + 2}` }), { target: { value: coords } });
      fireEvent.click(await screen.findByRole('option', { name: coords }));
    }
    await waitFor(() => expect(requests.some(url => url.includes('/route/v1/bike/11.54,48.15;11.55,48.16;11.56,48.17;11.57,48.18'))).toBe(true), { timeout: 5000 });
    await waitFor(() => expect(screen.getByText('GPX herunterladen')).toBeEnabled(), { timeout: 5000 });
    expect(screen.getByText('In App öffnen / teilen')).toBeEnabled();
    // An empty stop field neither blocks nor recalculates the route.
    const routed = () => requests.filter(url => url.includes('/route/v1/bike/'));
    const before = routed().length;
    fireEvent.click(screen.getByText('Zwischenziel hinzufügen'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 700)); });
    expect(routed()).toHaveLength(before);
    expect(screen.getByText('GPX herunterladen')).toBeEnabled();
    fireEvent.change(screen.getByRole('combobox', { name: 'Zwischenziel 1' }), { target: { value: '' } });
    await waitFor(() => expect(routed().pop()).toContain('/route/v1/bike/11.54,48.15;11.56,48.17;11.57,48.18'), { timeout: 5000 });
    unmount();
  } finally { global.fetch = original; log.mockRestore(); warn.mockRestore(); }
});
jest.mock("react-leaflet", () => {
  const React = require("react");
  const Empty = () => null;
  return {
    MapContainer: React.forwardRef(({ children }: any, ref: any) => {
      React.useImperativeHandle(ref, () => mockMap, []);
      return <div data-testid="map">{children}</div>;
    }),
    TileLayer: ({ url, attribution, zIndex }: any) => <div data-testid="base-tiles" data-url={url} data-attribution={attribution} data-z-index={zIndex} />,
    Marker: Empty, Popup: Empty, Polyline: Empty,
    Tooltip: Empty, Polygon: Empty,
  };
});
jest.mock("./RotatedMarker", () => () => null);
jest.mock("@mui/icons-material", () => Object.fromEntries(
  ["CenterFocusWeak", "Directions", "Download", "FitScreen", "GpsFixed",
    "GpsNotFixed", "GpsOff", "LegendToggle", "LocationSearching", "MenuOpen",
    "PlayArrow", "SwapVert"].map(name => [name, () => null])
));

// App reads the variant once per page load, as it does in the real test mode.
window.history.replaceState({}, "", "/?variant=direct");
const App = require("./App").default;

test('GPX import explains original-route behavior only in the preview and keeps the exact route without recalculation', async () => {
  const original = global.fetch;
  const requests: string[] = [];
  global.fetch = jest.fn(async (url: any) => {
    requests.push(String(url));
    return { ok: true, status: 200, json: async () => url === '/region.json'
      ? { features: [{ geometry: { coordinates: [[]] } }] } : {} } as Response;
  });
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const { container, unmount } = await renderApp();
    const file = new File([], 'Tour.gpx');
    Object.assign(file, { text: async () => transferGpx(fixture as any) });
    fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [file] } });
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Importierte Originalstrecke: Änderungen an den Orten berechnen eine neue Route.');
    expect(dialog).toHaveTextContent('GPX herunterladen und in der MunichWays App importieren.');
    expect(dialog).not.toHaveTextContent('Danach diesen Link erneut öffnen');
    expect(dialog).not.toHaveTextContent('Übernehmen ersetzt die aktuelle Route');
    fireEvent.click(screen.getByRole('button', { name: 'Übernehmen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByText(/Importierte Originalstrecke/)).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Zwischenziel 1' })).toHaveValue(fixture.plan[1].name);
    expect(screen.getByRole('combobox', { name: 'Zwischenziel 2' })).toHaveValue(fixture.plan[2].name);
    expect(screen.getByRole('button', { name: 'GPX herunterladen' })).toBeEnabled();
    expect(requests.some(url => url.includes('/route/v1/'))).toBe(false);
    unmount();
  } finally { global.fetch = original; log.mockRestore(); }
});

test('a link with ?strecke shows the route at once, without the start window and without routing', async () => {
  const original = global.fetch;
  const requests: string[] = [];
  mockMap.fitBounds.mockClear();
  let source = transferGpx(fixture as any);
  global.fetch = jest.fn(async (url: any) => {
    requests.push(String(url));
    return { ok: true, status: 200, text: async () => source,
      json: async () => url === '/region.json' ? { features: [{ geometry: { coordinates: [[]] } }] } : {} } as Response;
  });
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  // Someone who allowed the position must still see the route from its own start.
  const getCurrentPosition = jest.fn((done: Function) => done({ coords: { latitude: 48.2, longitude: 11.5 } }));
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } });
  window.history.replaceState({}, '', '/?variant=direct&strecke=isar-teststrecke');
  try {
    const first = render(<App />);
    expect(screen.queryByRole('button', { name: 'Karte entdecken' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'GPX herunterladen' })).toBeEnabled(), { timeout: 5000 });
    expect(requests).toContain('/strecken/isar-teststrecke.gpx');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(screen.getByRole('combobox', { name: 'Startposition' })).toHaveValue(fixture.plan[0].name);
    expect(screen.getByRole('combobox', { name: 'Zwischenziel 1' })).toHaveValue(fixture.plan[1].name);
    expect(requests.some(url => url.includes('/route/v1/'))).toBe(false);
    await waitFor(() => expect(mockMap.fitBounds).toHaveBeenCalled(), { timeout: 5000 });
    first.unmount();
    // With the OSM nodes of the route its comfort is analysed, a plain track has none.
    const withNodes = JSON.parse(JSON.stringify(fixture));
    withNodes.response.routes[0].legs.forEach((leg: any) => { leg.annotation = { nodes: [1, 2], distance: [1] }; });
    for (const [next, analysed] of [[transferGpx(withNodes), true], [trackGpx('Tour', fixture.response.routes[0].geometry.coordinates), false]] as const) {
      source = next; requests.length = 0;
      const { unmount } = render(<App />);
      await waitFor(() => expect(screen.getByRole('button', { name: 'GPX herunterladen' })).toBeEnabled(), { timeout: 5000 });
      expect(requests.some(url => url.includes('/tag_distribution'))).toBe(analysed);
      unmount();
    }
    source = '<!DOCTYPE html><html></html>';
    const second = render(<App />);
    expect(await screen.findByText('Diese Strecke gibt es in RadlNavi nicht.', {}, { timeout: 5000 })).toBeInTheDocument();
    second.unmount();
  } finally {
    delete (navigator as any).geolocation;
    window.history.replaceState({}, '', '/?variant=direct');
    global.fetch = original; log.mockRestore(); warn.mockRestore();
  }
});

test("coordinate selections retain exact start and destination alongside address suggestions", async () => {
  const originalFetch = global.fetch;
  const log = jest.spyOn(console, "log").mockImplementation(() => {});
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  const requests: string[] = [];
  global.fetch = jest.fn(async (url: any) => {
    requests.push(String(url));
    let body: any = {};
    if (url === "/region.json") {
      body = { features: [{ geometry: { coordinates: [[]] } }] };
    } else if (String(url).includes("nominatim")) {
      body = [{ display_name: "Adresse in der Nähe", place_id: 42, lat: "48.14", lon: "11.52" }];
    }
    return { ok: true, status: 200, json: async () => body } as Response;
  });
  try {
    const { unmount } = await renderApp();
    const start = screen.getByRole("combobox", { name: "Startposition" });
    fireEvent.change(start, { target: { value: "48.145548, 11.519868" } });
    expect(await screen.findByRole("option", { name: "48.145548, 11.519868" })).toBeInTheDocument();
    expect(await screen.findByRole("option", { name: "Adresse in der Nähe" }, { timeout: 3000 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "48.145548, 11.519868" }));
    expect(mockMap.setView).toHaveBeenLastCalledWith([48.145548, 11.519868], 16);
    const end = screen.getByRole("combobox", { name: "Ziel" });
    fireEvent.change(end, { target: { value: "[48.145143, 11.526294]" } });
    fireEvent.click(await screen.findByRole("option", { name: "48.145143, 11.526294" }));
    expect(mockMap.setView).toHaveBeenLastCalledWith([48.145143, 11.526294], 16);
    await waitFor(() => expect(requests.some(url => url.includes(
      "/route/v1/bike/11.519868,48.145548;11.526294,48.145143"
    ))).toBe(true), { timeout: 5000 });
    unmount();
  } finally {
    global.fetch = originalFetch;
    log.mockRestore();
    warn.mockRestore();
  }
});

test.each(['yes', 'home'])('address routing uses entrance=%s instead of the building centroid', async entranceType => {
  const houseNumber = entranceType === 'home' ? '16' : '19';
  const originalFetch = global.fetch;
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  const requests: string[] = [];
  global.fetch = jest.fn(async (url: any) => {
    requests.push(String(url));
    let body: any = {};
    if (url === '/region.json') body = { features: [{ geometry: { coordinates: [[]] } }] };
    if (String(url).includes('nominatim')) {
      expect(String(url)).toContain('dedupe=0');
      expect(String(url)).toContain('entrances=1');
      const address = { road: 'Schloßschmidstraße', house_number: houseNumber, city: 'München' };
      body = [
        { place_id: 1, category: 'building', type: 'apartments', address: { ...address, house_number: entranceType === 'home' ? '16' : '19,21,23,25' },
          lat: '48.145', lon: '11.52', entrances: [{ type: entranceType, lat: '48.1467013', lon: '11.5169022', extratags: { 'addr:housenumber': houseNumber } }] },
        { place_id: 2, category: 'place', type: 'house', extratags: { entrance: entranceType }, address, lat: '48.1467013', lon: '11.5169022' },
      ];
    }
    return { ok: true, status: 200, json: async () => body } as Response;
  });
  try {
    const { unmount } = await renderApp();
    fireEvent.change(screen.getByRole('combobox', { name: 'Startposition' }), { target: { value: '48.146553, 11.519987' } });
    fireEvent.click(await screen.findByRole('option', { name: '48.146553, 11.519987' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Ziel' }), { target: { value: `Schloßschmidstraße ${houseNumber}` } });
    const options = await screen.findAllByRole('option', { name: `Schloßschmidstraße ${houseNumber}, München` }, { timeout: 3000 });
    fireEvent.click(options[0]);
    await waitFor(() => expect(requests.some(url => url.includes('/route/v1/bike/11.519987,48.146553;11.5169022,48.1467013'))).toBe(true), { timeout: 5000 });
    expect(requests.some(url => url.includes('/route/v1/bike/11.519987,48.146553;11.52,48.145'))).toBe(false);
    unmount();
  } finally {
    global.fetch = originalFetch;
    log.mockRestore();
    warn.mockRestore();
  }
});

test("Route hierhin survives unavailable direct service and retry preserves route on analysis failure", async () => {
  const originalFetch = global.fetch;
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  const log = jest.spyOn(console, "log").mockImplementation(() => {});
  let available = false;
  global.fetch = jest.fn(async (url: any) => {
    let body: any = {};
    let status = 200;
    if (String(url).includes("/route/v1/bike/")) {
      expect(String(url)).toContain("variant=direct");
      if (!available) {
        status = 503;
        body = { detail: "Direct routing is not configured" };
      } else {
        body = { ok: true, route: {
          geometry: { type: "LineString", coordinates: [[11.59, 48.106], [11.593, 48.105]] },
          distance: 120.2, duration: 90, steps: [],
          analysis_legs: [{ nodes: [1, 2], distance: [120.2] }],
        } };
      }
    } else if (String(url).includes("/tag_distribution")) {
      status = 503;
    } else if (url === "/region.json") {
      body = { features: [{ geometry: { coordinates: [[]] } }] };
    } else if (String(url).includes("nominatim")) {
      body = [];
    }
    return { ok: status === 200, status, json: async () => body } as Response;
  });
  try {
    const { unmount } = await renderApp();
    const open = (lat: number, lng: number) => act(() => {
      mockHandlers.contextmenu({
        originalEvent: { preventDefault() {}, clientX: 100, clientY: 100 },
        latlng: { lat, lng },
      });
    });
    await waitFor(() => expect(mockHandlers.contextmenu).toBeDefined());
    open(48.1064, 11.592893);
    fireEvent.click(screen.getByText("Route von hier"));
    open(48.105727, 11.593405);
    fireEvent.click(screen.getByText("Route hierhin"));
    // The boundary layers (shown from the start) report their own load errors here.
    expect(await screen.findByText(/Direkte Route ist derzeit nicht verfügbar/, {}, { timeout: 5000 })).toHaveAttribute("role", "alert");
    expect(screen.getByTestId("map")).toBeInTheDocument();
    expect(screen.queryByText("Navigation starten")).not.toBeInTheDocument();
    available = true;
    fireEvent.click(screen.getByText("Erneut versuchen"));
    expect(await screen.findByText("Navigation starten", {}, { timeout: 5000 })).toBeEnabled();
    expect(await screen.findByText(/Die Route bleibt nutzbar/, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByText(/Direkte Route ist derzeit nicht verfügbar/)).not.toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    unmount();
  } finally {
    global.fetch = originalFetch;
    warn.mockRestore();
    log.mockRestore();
  }
});

async function renderApp() {
  const result = render(<App />);
  fireEvent.click(screen.getByRole('button', { name: 'Karte entdecken' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  return result;
}


test('background choice preserves the map and camera, persists, and restores Standard', async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async (url: any) => ({ ok: true, status: 200,
    json: async () => url === '/region.json' ? { features: [{ geometry: { coordinates: [[]] } }] } : {},
  })) as any;
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const first = await renderApp();
    const mapElement = screen.getByTestId('map');
    const fitCalls = mockMap.fitBounds.mock.calls.length;
    const bearingCalls = mockMap.setBearing.mock.calls.length;
    const ratingsRemovals = mockRatingsLayer.removeFrom.mock.calls.length;
    expect(mockRatingsOptions.zIndex).toBe(2);
    expect(screen.getByTestId('radkarte')).toBeInTheDocument();
    expect(screen.queryByTestId('base-tiles')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Kartenansicht auswählen' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Dezent' }));
    expect(screen.queryByTestId('radkarte')).not.toBeInTheDocument();
    expect(screen.getByTestId('base-tiles')).toHaveAttribute('data-z-index', '1');
    expect(screen.getByTestId('map').closest('.App')).toHaveClass('radlnavi-basemap--reduced');
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Kartenansicht auswählen' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Luftbild Bayern' }));
    expect(screen.getByTestId('base-tiles')).toHaveAttribute('data-url', 'https://wmtsod1.bayernwolke.de/wmts/by_dop/smerc/{z}/{x}/{y}');
    expect(screen.getByTestId('base-tiles').getAttribute('data-attribution')).toContain('Bayerische Vermessungsverwaltung');
    expect(screen.getByTestId('map').closest('.App')).not.toHaveClass('radlnavi-basemap--reduced');
    expect(screen.getByTestId('map')).toBe(mapElement);
    expect(mockMap.fitBounds).toHaveBeenCalledTimes(fitCalls);
    expect(mockMap.setBearing).toHaveBeenCalledTimes(bearingCalls);
    expect(mockRatingsLayer.removeFrom).toHaveBeenCalledTimes(ratingsRemovals);
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    first.unmount();
    const second = await renderApp();
    expect(screen.getByTestId('base-tiles').getAttribute('data-url')).toContain('/by_dop/smerc/');
    fireEvent.click(screen.getByRole('button', { name: 'Kartenansicht auswählen' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'OSM' }));
    expect(screen.getByTestId('map').closest('.App')).not.toHaveClass('radlnavi-basemap--reduced');
    expect(screen.getByTestId('base-tiles').getAttribute('data-url')).toContain('tile.openstreetmap.org');
    // The boundaries moved from "Mehr" to the map view menu.
    expect(screen.queryByRole('checkbox', { name: 'München' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Kartenansicht auswählen' }));
    const districts = () => screen.getByRole('menuitemcheckbox', { name: 'München' });
    // Both boundaries are shown from the start.
    expect(districts()).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menuitemcheckbox', { name: 'Bayern' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('v20-ratings')).toHaveAttribute('data-classes', 'main,district');
    expect(mockRatingsLayer.addTo).toHaveBeenLastCalledWith(mockMap);
    expect([...mockRatingsLayer.setSources.mock.calls.at(-1)[0]].sort()).toEqual(['formel', 'munichways']);
    fireEvent.click(districts());
    expect(districts()).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(districts());
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Keine Bewertungen' }));
    expect(screen.queryByTestId('v20-ratings')).not.toBeInTheDocument();
    expect(mockRatingsLayer.removeFrom).toHaveBeenLastCalledWith(mockMap);
    expect(districts()).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'OSM-Bewertungs-Level' }));
    expect([...mockRatingsLayer.setSources.mock.calls.at(-1)[0]]).toEqual(['munichways']);
    expect(mockRatingsLayer.addTo).toHaveBeenLastCalledWith(mockMap);
    expect(screen.queryByTestId('v20-ratings')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'RadlVorrang: Hauptstrecken' }));
    expect(screen.getByTestId('v20-ratings')).toHaveAttribute('data-classes', 'main');
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Luftbild Bayern' }));
    expect(screen.getByTestId('v20-ratings')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Kartenansicht auswählen' }));
    expect(districts()).toHaveAttribute('aria-checked', 'true');
    second.unmount();
  } finally {
    global.fetch = originalFetch;
    log.mockRestore();
    warn.mockRestore();
  }
});

test('opening the app warms up routing for the page variant', async () => {
  const originalFetch = global.fetch;
  const requests: string[] = [];
  global.fetch = jest.fn(async (url: any) => {
    requests.push(String(url));
    return { ok: true, status: 200,
      json: async () => url === '/region.json' ? { features: [{ geometry: { coordinates: [[]] } }] } : {} };
  }) as any;
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await renderApp();
    // The test page URL selects the variant; any variant is warmed the same way.
    await waitFor(() => expect(requests.some(url => /\/warmup\?variant=(standard|direct|discovery)$/.test(url))).toBe(true));
  } finally {
    global.fetch = originalFetch;
    log.mockRestore();
    warn.mockRestore();
  }
});

test('the legend links to the formula page', async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })) as any;
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await renderApp();
    fireEvent.click(screen.getByRole('button', { name: 'Legende öffnen' }));
    const link = await screen.findByRole('link', { name: 'So bewertet RadlNavi die Wege' });
    expect(link).toHaveAttribute('href', '/formel/');
    expect(link).toHaveAttribute('rel', 'opener');
  } finally {
    global.fetch = originalFetch;
    log.mockRestore();
    warn.mockRestore();
  }
});

test('language switch translates the planner, keeps the route plan and is remembered', async () => {
  const originalFetch = global.fetch;
  const requests: string[] = [];
  global.fetch = jest.fn(async (url: any) => {
    requests.push(String(url));
    return { ok: true, status: 200,
      json: async () => url === '/region.json' ? { features: [{ geometry: { coordinates: [[]] } }] } : [] };
  }) as any;
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  const { setLanguageForTest } = require('./i18n');
  try {
    await renderApp();
    await waitFor(() => expect(mockHandlers.contextmenu).toBeDefined());
    act(() => mockHandlers.contextmenu({ originalEvent: { preventDefault() {}, clientX: 100, clientY: 100 }, latlng: { lat: 48.15, lng: 11.54 } }));
    fireEvent.click(screen.getByText('Zwischenziel setzen'));
    fireEvent.click(screen.getByRole('button', { name: 'Englisch' }));
    expect(document.documentElement.lang).toBe('en');
    expect(window.localStorage.getItem('radlnavi.language')).toBe('en');
    expect(screen.getByText('Bike navigation for Munich and the surrounding area')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Stop 1' })).toHaveValue('[48.150000, 11.540000]');
    expect(screen.getByRole('combobox', { name: 'Destination' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Destination' }), { target: { value: 'Marienplatz' } });
    await waitFor(() => expect(requests.some(url => url.includes('nominatim') && url.includes('accept-language=en'))).toBe(true), { timeout: 3000 });
    fireEvent.click(screen.getByRole('button', { name: 'German' }));
    expect(screen.getByText('Fahrradnavigation für München und Umgebung')).toBeInTheDocument();
    expect(window.localStorage.getItem('radlnavi.language')).toBe('de');
  } finally {
    act(() => setLanguageForTest('de'));
    global.fetch = originalFetch; log.mockRestore(); warn.mockRestore();
  }
});

test('outside the routing area: BRouter calculates the whole route, search marks such places', async () => {
  const { resetRoutingAreaForTest } = require('./routingArea');
  resetRoutingAreaForTest();
  const originalFetch = global.fetch;
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  const requests: string[] = [];
  const munich = [[11.4, 48.0], [11.8, 48.0], [11.8, 48.3], [11.4, 48.3], [11.4, 48.0]];
  const places = [
    { place_id: 1, lat: '48.8433715', lon: '2.3744318', display_name: 'Rue de Bercy, Paris', address: { road: 'Rue de Bercy', postcode: '75012', city: 'Paris' } },
    { place_id: 2, lat: '48.137', lon: '11.575', display_name: 'Marienplatz, München', address: { road: 'Marienplatz', city: 'München' } },
  ];
  global.fetch = jest.fn(async (url: any) => {
    requests.push(String(url));
    const body = url === '/region.json'
      ? { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [munich] } }] }
      : String(url).includes('nominatim') ? places
      : String(url).startsWith('https://brouter.de/') ? parisRoute : {};
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) } as Response;
  });
  try {
    const { unmount } = await renderApp();
    const open = (lat: number, lng: number) => act(() => {
      mockHandlers.contextmenu({ originalEvent: { preventDefault() {}, clientX: 100, clientY: 100 }, latlng: { lat, lng } });
    });
    await waitFor(() => expect(requests).toContain('/region.json'));
    open(52.52, 13.405);
    expect(await screen.findByText('Weltweit: Route mit BRouter, Radkarte nach Art des Wegs. Wegdetails gibt es in Bayern.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'So rechnet die MunichWays Formel' })).toHaveAttribute('href', '/formel/#ausserhalb');
    // Same site with opener: the page's back link returns to this tab and its route.
    expect(screen.getByRole('link', { name: 'So rechnet die MunichWays Formel' })).toHaveAttribute('rel', 'opener');
    expect(screen.getByText('Route von hier')).toBeInTheDocument();
    expect(screen.queryByText('Details anzeigen')).not.toBeInTheDocument();
    expect(screen.queryByText('Zur App wechseln')).not.toBeInTheDocument(); // desktop

    // Worldwide search: a place outside Bayern is offered without an extra note.
    const end = screen.getByRole('combobox', { name: 'Ziel' });
    fireEvent.change(end, { target: { value: 'Rue de Bercy' } });
    const paris = await screen.findByRole('option', { name: /Rue de Bercy, 75012 Paris/ }, { timeout: 3000 });
    expect(paris).not.toHaveTextContent(/BRouter|außerhalb Bayerns/);

    open(48.137, 11.575);
    fireEvent.click(screen.getByText('Route von hier'));
    fireEvent.click(screen.getByRole('option', { name: /Rue de Bercy, 75012 Paris/ }));
    expect(await screen.findByText(/Weltweit berechnet mit BRouter/, {}, { timeout: 5000 })).toBeInTheDocument();
    const brouter = decodeURIComponent(requests.find(url => url.startsWith('https://brouter.de/'))!);
    expect(brouter).toContain('lonlats=11.575,48.137|2.3744318,48.8433715');
    // The test page runs the Direkt variant: BRouter's fastbike, as in the app.
    expect(brouter).toContain('profile=fastbike');
    expect(requests.some(url => url.includes('/route/v1/bike/') || url.includes('/tag_distribution'))).toBe(false);
    expect(screen.getByText('nach Art der Wege')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'GPX herunterladen' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'In App öffnen / teilen' })).not.toBeInTheDocument();
    unmount();
  } finally {
    global.fetch = originalFetch; log.mockRestore(); warn.mockRestore(); resetRoutingAreaForTest();
  }
});
