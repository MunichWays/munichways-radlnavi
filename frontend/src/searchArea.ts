// Address search prefers the visible map area (issue #55). Nominatim's viewbox
// only ranks results inside it first; places elsewhere are still found.

export interface Area { west: number; south: number; east: number; north: number; }

// Munich area until the map is shown; the Bayern build may set its own default.
const DEFAULT_VIEWBOX = process.env.REACT_APP_SEARCH_VIEWBOX || '11.1,48.5,12,47.8';

// A view zoomed into a few streets would not rank the station one kilometre
// away first: widen small views to at least ~20 km around their centre.
const MIN_LON_SPAN = 0.3;
const MIN_LAT_SPAN = 0.2;

let visibleArea: Area | null = null;

export function setVisibleSearchArea(area: Area | null) {
  visibleArea = area;
}

function widen(low: number, high: number, minimum: number): [number, number] {
  if (high - low >= minimum) return [low, high];
  const centre = (low + high) / 2;
  return [centre - minimum / 2, centre + minimum / 2];
}

/** Nominatim viewbox "west,north,east,south" for the current search. */
export function searchViewbox(): string {
  if (!visibleArea) return DEFAULT_VIEWBOX;
  const [west, east] = widen(visibleArea.west, visibleArea.east, MIN_LON_SPAN);
  const [south, north] = widen(visibleArea.south, visibleArea.north, MIN_LAT_SPAN);
  return [west, north, east, south].map(value => value.toFixed(4)).join(',');
}
