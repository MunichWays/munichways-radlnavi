// The last map view (centre and zoom), kept in the browser, so RadlNavi opens
// where it was left, e.g. after "zurück zu RadlNavi" on the formula page.
export const MAP_VIEW_PREFERENCE = 'radlnavi.mapView';
export const DEFAULT_MAP_VIEW: MapView = { lat: 48.134991, lng: 11.584225, zoom: 14 };

export type MapView = { lat: number; lng: number; zoom: number };

const valid = (v: any): v is MapView => v && Number.isFinite(v.lat) && Number.isFinite(v.lng) && Number.isFinite(v.zoom)
  && Math.abs(v.lat) <= 85 && Math.abs(v.lng) <= 180 && v.zoom >= 3 && v.zoom <= 20;

export function readMapView(): MapView {
  try {
    const stored = JSON.parse(window.localStorage.getItem(MAP_VIEW_PREFERENCE) || 'null');
    return valid(stored) ? { lat: stored.lat, lng: stored.lng, zoom: stored.zoom } : DEFAULT_MAP_VIEW;
  } catch {
    return DEFAULT_MAP_VIEW;
  }
}

type ViewMap = {
  getCenter: () => { lat: number; lng: number }; getZoom: () => number;
  on: (event: string, handler: () => void) => unknown; off: (event: string, handler: () => void) => unknown;
};

// Stores the view after every move; returns the function that stops it.
export function rememberMapView(map: ViewMap): () => void {
  const save = () => {
    const { lat, lng } = map.getCenter();
    const view = { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, zoom: map.getZoom() };
    try {
      if (valid(view)) window.localStorage.setItem(MAP_VIEW_PREFERENCE, JSON.stringify(view));
    } catch {
      // Blocked storage: the map still works, it just starts in Munich next time.
    }
  };
  map.on('moveend', save);
  return () => { map.off('moveend', save); };
}
