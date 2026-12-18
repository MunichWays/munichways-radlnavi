import { preferEntrances } from './entrancePreference';
import { language, t } from './i18n';
import { RoutingArea } from './routingArea';
import { searchViewbox } from './searchArea';
import { correctMunichStreet } from './streetCorrector';

// Address search for start, destination and stops (#66): worldwide, the
// visible map area ranked first (searchViewbox). Outside the RadlNavi area
// BRouter calculates the route. If Nominatim finds nothing, a typo in a
// Munich street name is corrected and searched again, as in the app.

type Place = { lat: string; lon: string; display_name: string };

/** Nominatim places for a query, entrances preferred, identical lines once. */
export async function searchPlaces<T extends Place>(query: string, { limit = 10, signal }: { limit?: number; signal?: AbortSignal } = {}): Promise<T[]> {
  if (!query.trim()) return [];
  const places = await searchNominatim<T>(query, limit, signal);
  if (places.length) return places;
  const corrected = await correctMunichStreet(query);
  return corrected && !signal?.aborted ? searchNominatim<T>(corrected, limit, signal) : places;
}

async function searchNominatim<T extends Place>(query: string, limit: number, signal?: AbortSignal): Promise<T[]> {
  const response = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&extratags=1' +
    `&entrances=1&dedupe=0&q=${encodeURIComponent(query)}&limit=${limit}&viewbox=${searchViewbox()}` +
    `&accept-language=${language()}`, { signal });
  if (!response.ok) throw new Error(`Nominatim HTTP ${response.status}`);
  const places = await response.json();
  if (!Array.isArray(places)) return [];
  // dedupe=0 keeps every segment of a long street; one line per text is enough.
  const seen = new Set<string>();
  return preferEntrances(places as T[], query).filter(place => {
    if (seen.has(place.display_name)) return false;
    seen.add(place.display_name);
    return true;
  });
}

/** Whether RadlNavi itself routes at a place; unknown area: assume yes. */
export function insideRoutingArea(area: RoutingArea | null, place: { lat: string | number; lon: string | number } | null): boolean {
  return !area || !place || area.contains(Number(place.lat), Number(place.lon));
}

/** Text of the suggestion list when it is empty. */
export function emptySearchText(input: string, searchedFor: string | null, hint: string): string {
  const query = input.trim();
  if (!query) return hint;
  return searchedFor === query ? t('place.noResults') : t('place.searching');
}
