import { StreetFeature, StreetProperties, streetRating, streetText } from './streetDetails';
import { MessageKey } from './i18n';

// RadlVorrang-Netz (munich-ways-app#343). The Masterliste still says Premium and
// Standard; users read Hauptstrecke and Bezirksstrecke. Only this file knows both.
export type RvClass = 'main' | 'district';
export const RV_CLASS_LABELS: Record<RvClass, MessageKey> = { main: 'rv.main', district: 'rv.district' };

export function rvClass(value: unknown): RvClass | undefined {
  const parts = (streetText(value) || '').split(',').map(part => part.trim()).filter(part => part && part !== '-');
  if (!parts.length) return undefined;
  return parts.includes('Premium') ? 'main' : 'district';
}

/** Prepared by build_street_details.mjs: all routes of a way, joined with "|". */
export function rvNames(p: StreetProperties): string[] {
  return (streetText(p.rv_names) || '').split('|').filter(Boolean);
}

export type RvRoute = {
  name: string; numbers: string[]; class: RvClass; mainShare: number;
  shares: { color: string; share: number }[];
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
const order = (color: string) => { const i = COLOR_ORDER.indexOf(color); return i < 0 ? COLOR_ORDER.length : i; };

/**
 * One entry per route name; ways used by several routes count for each of them.
 * A district route may share sections with a main route and stays a district
 * route: only the sections a route has for itself decide its class.
 */
export function groupRvRoutes(features: StreetFeature[]): RvRoute[] {
  const groups = new Map<string, StreetFeature[]>();
  for (const feature of features) for (const name of rvNames(feature.properties)) {
    const group = groups.get(name);
    if (group) group.push(feature); else groups.set(name, [feature]);
  }
  return [...groups].map(([name, ways]) => {
    let total = 0, main = 0, own = 0, ownMain = 0;
    const colors = new Map<string, number>(), numbers = new Map<string, number>();
    const bounds: RvRoute['bounds'] = [[90, 180], [-90, -180]];
    for (const way of ways) {
      const p = way.properties, meters = length(way.geometry.coordinates), color = streetRating(p).color;
      total += meters;
      if (p.rv_class === 'main') main += meters;
      if (rvNames(p).length === 1) {
        own += meters;
        if (p.rv_class === 'main') ownMain += meters;
      }
      colors.set(color, (colors.get(color) || 0) + meters);
      for (const number of (streetText(p.rv_numbers) || '').split('|').filter(Boolean)) numbers.set(number, (numbers.get(number) || 0) + 1);
      for (const [lng, lat] of way.geometry.coordinates) {
        bounds[0] = [Math.min(bounds[0][0], lat), Math.min(bounds[0][1], lng)];
        bounds[1] = [Math.max(bounds[1][0], lat), Math.max(bounds[1][1], lng)];
      }
    }
    const mainShare = total ? main / total : 0;
    return { name, features: ways, bounds, mainShare, class: ((own ? ownMain / own : mainShare) >= 0.5 ? 'main' : 'district') as RvClass,
      numbers: [...numbers].sort((a, b) => b[1] - a[1]).map(([number]) => number),
      shares: [...colors].map(([color, meters]) => ({ color, share: total ? meters / total : 0 }))
        .sort((a, b) => order(a.color) - order(b.color)) };
  }).sort((a, b) => (a.class === b.class ? a.name.localeCompare(b.name, 'de') : a.class === 'main' ? -1 : 1));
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
