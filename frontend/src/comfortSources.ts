import { t, MessageKey } from './i18n';

// #321: where the ratings behind the comfort index come from (backend
// comfort.sources, percent of the route): class:bicycle, the MunichWays
// formula of the rating map, or no rating. Older APIs send no sources.
export type ComfortSources = { osm: number; formula: number; none: number };

// anchor: section of the formula page (public/formel/) that explains the source.
export type ComfortSourcePart = { key: keyof ComfortSources; text: string; anchor?: string };

const SOURCES: [keyof ComfortSources, MessageKey, string?][] = [
  ['osm', 'comfort.sourceOsm', 'osm-bewertungs-level'],
  ['formula', 'comfort.sourceFormula', 'formel'],
  ['none', 'comfort.sourceNone'],
];

export function comfortSourceParts(sources: ComfortSources | undefined): ComfortSourcePart[] {
  if (sources == null) return [];
  return SOURCES
    .filter(([key]) => sources[key] > 0)
    .map(([key, label, anchor]) => ({ key, text: t(label, { value: sources[key] }), anchor }));
}
