import { language, t, MessageKey } from './i18n';
import { streetOsmText, streetRating, streetWidth } from './streetDetails';

// Explains the colour of a way on the rating map (#57) from the "reason" the
// tile build stores per way (routing/cycling_rating.lua, rating_report.py):
//   formula:       'path 2 | surface=gravel -1 | width=1.5 -1'
//   class:bicycle: 'class:bicycle=-1'
// The first part is the starting point and its colour, every further part a
// step up or down the scale black, red, yellow, green.

// How RadlNavi rates ways, for everyone: public/formel/index.html, in English
// public/formel/en/index.html. Both pages have the same section ids.
export function formulaPage(anchor?: string): string {
  const page = language() === 'en' ? '/formel/en/' : '/formel/';
  return anchor ? `${page}#${anchor}` : page;
}
// Opens it in a new tab whose back link closes that tab again: RadlNavi keeps
// its route (browsers default to noopener for new tabs).
export const FORMULA_LINK = { target: '_blank', rel: 'opener' } as const;

export type ReasonLine = { text: string; steps?: number };
export type RatingExplanation = { lines: ReasonLine[] };

const COLOR_OF: Record<number, string> = { 2: 'green', 1: 'yellow', [-1]: 'red', [-2]: 'black' };
const BASE = /^(.*) (-?\d+)$/;
const TRACKTYPES: Record<string, MessageKey> = {
  grade1: 'why.grade1', grade2: 'why.grade2', grade3: 'why.grade3', grade4: 'why.grade4', grade5: 'why.grade5',
};
const STEP = /^(.*) ([+-]\d+)$/;

const colourLabel = (rating: number) => streetRating({ color: COLOR_OF[rating] }).label;

function baseText(what: string, rating: number): string {
  switch (what) {
    case 'path': return t('why.path');
    case 'sidepath of main road': return t('why.sidepathMain');
    case 'sidepath of minor street': return t('why.sidepathMinor');
    case 'crossing': return t('why.crossing');
    case 'crossing of main road': return t('why.crossingMain');
    case 'oneway main road':
    case 'main road, worse side': {
      const text = t(rating <= -2 ? 'why.mainNoSpace' : 'why.mainSpace');
      return what === 'main road, worse side' ? `${text}${t('why.worseSide')}` : text;
    }
  }
  const noMotor = what.match(/^(\S+) without motor vehicles$/);
  if (noMotor) return t('why.noMotor', { type: streetOsmText('osm_highway', noMotor[1]) || noMotor[1] });
  return streetOsmText('osm_highway', what) || what;
}

function stepText(label: string): string {
  const [key, value] = label.split('=', 2);
  switch (key) {
    case 'smoothness':
    case 'cycleway:smoothness': return t('why.smoothness', { value: streetOsmText('osm_smoothness', value) || value });
    case 'surface':
    case 'cycleway:surface': return t('why.surface', { value: streetOsmText('osm_surface', value) || value });
    case 'tracktype': {
      const grade = TRACKTYPES[value];
      return grade ? t('why.tracktype', { value, text: t(grade) }) : t('why.tracktype', { value, text: '' }).replace(/,\s*$/, '');
    }
    case 'width': return t('why.width', { value: streetWidth(value) || value });
    case 'cycleway:width': return t('why.cyclewayWidth', { value: streetWidth(value) || value });
  }
  if (label === 'tram rails') return t('why.tram');
  if (label === 'track without surface details') return t('why.trackUnknown');
  const bus = label.match(/^maxspeed (\d+) \+ bus route$/);
  if (bus) return t('why.bus', { speed: bus[1] });
  return label;
}

export function stepLabel(steps: number): string {
  if (steps === 0) return t('why.same');
  const key: MessageKey = steps > 0 ? (steps === 1 ? 'why.betterOne' : 'why.better')
    : (steps === -1 ? 'why.worseOne' : 'why.worse');
  return t(key, { n: Math.abs(steps) });
}

export function explainRating(reason: string | undefined, source: string): RatingExplanation | null {
  if (!reason) return null;
  if (source === 'munichways') {
    const value = reason.match(/^class:bicycle=(.+)$/)?.[1];
    return value ? { lines: [{ text: t('why.classBicycle', { value }) }] } : null;
  }
  const [first, ...rest] = reason.split(' | ');
  const base = first.match(BASE);
  if (!base) return null;
  const rating = Number(base[2]);
  const lines: ReasonLine[] = [{ text: t('why.start', { what: baseText(base[1], rating), colour: colourLabel(rating) }) }];
  for (const part of rest) {
    const step = part.match(STEP);
    if (step) lines.push({ text: stepText(step[1]), steps: Number(step[2]) });
    else if (part === 'sidepath at least red') lines.push({ text: t('why.floor') });
    else lines.push({ text: part });
  }
  return { lines };
}
