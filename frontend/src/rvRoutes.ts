import { StreetFeature, StreetProperties, streetRating, streetText } from './streetDetails';
import { MessageKey } from './i18n';

// RadlVorrang-Netz (munich-ways-app#343), prepared by build_street_details.mjs:
// named Hauptstrecken and the nameless Bezirksnetz.
export type RvClass = 'main' | 'district';
export const RV_CLASS_LABELS: Record<RvClass, MessageKey> = { main: 'rv.main', district: 'rv.district' };

/** All Hauptstrecken of a way, joined with "|". */
export function rvNames(p: StreetProperties): string[] {
  return (streetText(p.rv_names) || '').split('|').filter(Boolean);
}

export type RvRoute = {
  name: string; number: string;
  shares: { color: string; share: number }[];
  // Radl-Komfort 0 to 100, null with too few ratings.
  comfort: number | null;
  bounds: [[number, number], [number, number]]; features: StreetFeature[];
};

function length(coordinates: [number, number][]) {
  let sum = 0;
  for (let i = 1; i < coordinates.length; i++) {
    const [aLng, aLat] = coordinates[i - 1], [bLng, bLat] = coordinates[i];
    sum += Math.hypot((bLng - aLng) * Math.cos(aLat * Math.PI / 180), bLat - aLat);
  }
  return sum;
}

const COLOR_ORDER = ['#298A63', '#E6B800', '#F44336', '#4D4D4D'];
// Same scores and minimum coverage as the comfort index of a route (backend COMFORT_SCORES).
const COMFORT_SCORES: Record<string, number> = { '#298A63': 100, '#E6B800': 70, '#F44336': 35, '#4D4D4D': 0 };
const MIN_COMFORT_COVERAGE = 0.7;

/** Radl-Komfort of a Hauptstrecke from the lengths of its rating colours. */
export function rvComfort(shares: RvRoute['shares']): number | null {
  const rated = shares.filter(({ color }) => color in COMFORT_SCORES);
  const coverage = rated.reduce((sum, { share }) => sum + share, 0);
  if (coverage < MIN_COMFORT_COVERAGE) return null;
  return Math.floor(rated.reduce((sum, { color, share }) => sum + share * COMFORT_SCORES[color], 0) / coverage + 0.5);
}

const order = (color: string) => { const i = COLOR_ORDER.indexOf(color); return i < 0 ? COLOR_ORDER.length : i; };

/** One entry per Hauptstrecke; ways used by several routes count for each of them. */
export function groupRvRoutes(features: StreetFeature[]): RvRoute[] {
  const groups = new Map<string, StreetFeature[]>();
  for (const feature of features) for (const name of rvNames(feature.properties)) {
    const group = groups.get(name);
    if (group) group.push(feature); else groups.set(name, [feature]);
  }
  return [...groups].map(([name, ways]) => {
    let total = 0;
    const colors = new Map<string, number>();
    // Names and numbers of a way stand in the same order.
    const number = (streetText(ways[0].properties.rv_numbers) || '').split('|')[rvNames(ways[0].properties).indexOf(name)] || '';
    const bounds: RvRoute['bounds'] = [[90, 180], [-90, -180]];
    for (const way of ways) {
      const p = way.properties, meters = length(way.geometry.coordinates), color = streetRating(p).color;
      total += meters;
      colors.set(color, (colors.get(color) || 0) + meters);
      for (const [lng, lat] of way.geometry.coordinates) {
        bounds[0] = [Math.min(bounds[0][0], lat), Math.min(bounds[0][1], lng)];
        bounds[1] = [Math.max(bounds[1][0], lat), Math.max(bounds[1][1], lng)];
      }
    }
    const shares = [...colors].map(([color, meters]) => ({ color, share: total ? meters / total : 0 }))
      .sort((a, b) => order(a.color) - order(b.color));
    return { name, number, features: ways, bounds, shares, comfort: rvComfort(shares) };
  }).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

export type LabelBox = { name: string; x: number; y: number };
/** Keeps labels in the given order of importance and drops those covering an earlier one. */
export function placeLabels(labels: LabelBox[]): LabelBox[] {
  const placed: LabelBox[] = [];
  const width = (name: string) => name.length * 6.6 + 18;
  for (const label of labels) {
    if (placed.every(other => Math.abs(other.x - label.x) > (width(other.name) + width(label.name)) / 2 ||
        Math.abs(other.y - label.y) > 26)) placed.push(label);
  }
  return placed;
}
