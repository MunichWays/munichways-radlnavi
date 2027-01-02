import { Language, language, t } from './i18n';

export type StreetProperties = Record<string, string | number | null | undefined>;
export type StreetNetworkMode = 'all' | 'priority' | 'priority-main' | 'priority-district' | 'munichways-only';
export type StreetCoordinate = [number, number];
export type StreetFeature = {
  type: 'Feature'; id: string; properties: StreetProperties;
  geometry: { type: 'LineString'; coordinates: StreetCoordinate[] };
};
export type StreetManifest = {
  schemaVersion: 1; snapshot: string; sourceUrl: string; sourceCreatedAt: string | null; retrievedAt: string;
  bbox: [number, number, number, number]; featureCount: number;
};
export type StreetCandidate = StreetFeature & { distance: number };
export type StreetSearchResult = { manifest: StreetManifest; candidates: StreetCandidate[] };

export function streetText(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const text = String(value).trim();
  return text && text !== '-' ? text : undefined;
}

export function streetName(p: StreetProperties): string {
  return streetText(p.osm_name) || streetText(p.munichways_name) || t('street.section');
}

export const SMOOTHNESS_LABELS: Record<Language, Record<string, string>> = {
  de: { excellent: 'sehr gut', good: 'gut', intermediate: 'mittelmäßig', medium: 'mittelmäßig',
    bad: 'schlecht', very_bad: 'sehr schlecht', horrible: 'sehr holprig', very_horrible: 'extrem holprig', impassable: 'unpassierbar' },
  en: { excellent: 'very good', good: 'good', intermediate: 'intermediate', medium: 'intermediate',
    bad: 'bad', very_bad: 'very bad', horrible: 'very bumpy', very_horrible: 'extremely bumpy', impassable: 'impassable' },
};

export function streetSmoothness(value: unknown): string | undefined {
  const text = streetText(value);
  const labels = SMOOTHNESS_LABELS[language()];
  return text ? labels[text] || text : undefined;
}

const germanOsmLabels: Record<string, Record<string, string>> = {
  osm_highway: {
    residential: 'Wohnstraße', path: 'Weg', footway: 'Fußweg', cycleway: 'Radweg',
    primary: 'Hauptverkehrsstraße', secondary: 'Übergeordnete Straße', tertiary: 'Verbindungsstraße',
    unclassified: 'Nebenstraße', track: 'Wirtschaftsweg', service: 'Zufahrts- oder Erschließungsweg',
    living_street: 'Verkehrsberuhigter Bereich', pedestrian: 'Fußgängerzone', construction: 'Im Bau',
    steps: 'Treppe', bus_stop: 'Bushaltestelle', proposed: 'Geplant', elevator: 'Aufzug',
    road: 'Straße ohne nähere Einordnung', platform: 'Bahnsteig / Haltestellenplattform',
    motorway: 'Autobahn', trunk: 'Schnellstraße', motorway_link: 'Autobahnauffahrt oder -abfahrt',
    trunk_link: 'Schnellstraßenauffahrt oder -abfahrt', primary_link: 'Zubringer zur Hauptverkehrsstraße',
    secondary_link: 'Zubringer zur übergeordneten Straße', tertiary_link: 'Zubringer zur Verbindungsstraße',
  },
  // Meanings follow https://wiki.openstreetmap.org/wiki/DE:Key:surface.
  osm_surface: {
    asphalt: 'Asphalt', paving_stones: 'Pflastersteine', compacted: 'Verdichteter Belag', sett: 'Natursteinpflaster',
    fine_gravel: 'Feiner Schotter', gravel: 'Schotter', pebblestone: 'Kieselsteine', concrete: 'Beton',
    dirt: 'Erde', paved: 'Befestigt', ground: 'Naturboden', wood: 'Holz', grass: 'Gras', unpaved: 'Unbefestigt',
    chipseal: 'Bitumen mit eingestreutem Splitt', grass_paver: 'Rasengittersteine', 'concrete:plates': 'Betonplatten',
    metal: 'Metall', sand: 'Sand', cobblestone: 'Kopfsteinpflaster', unhewn_cobblestone: 'Unbehauenes Kopfsteinpflaster',
    metal_grid: 'Metallgitter', earth: 'Erde', 'concrete:lanes': 'Betonspurbahnen', rock: 'Fels',
    'cobblestone:flattened': 'Abgeflachtes Kopfsteinpflaster', mud: 'Schlamm', woodchips: 'Holzhackschnitzel',
  },
  osm_bicycle: {
    yes: 'Erlaubt', no: 'Nicht erlaubt', designated: 'Für Radverkehr vorgesehen',
    official: 'Offiziell für Radverkehr ausgewiesen', use_sidepath: 'Begleitenden Radweg benutzen',
    permissive: 'Vom Eigentümer geduldet', dismount: 'Absteigen und schieben', destination: 'Nur Anliegerverkehr',
    private: 'Privat', discouraged: 'Nicht empfohlen', unknown: 'Unbekannt',
  },
  osm_access: {
    yes: 'Erlaubt', no: 'Nicht erlaubt', permissive: 'Vom Eigentümer geduldet', private: 'Privat',
    destination: 'Nur Anliegerverkehr', agricultural: 'Landwirtschaftlicher Verkehr', forestry: 'Forstwirtschaftlicher Verkehr',
    designated: 'Für vorgesehenen Verkehr ausgewiesen', restricted: 'Eingeschränkt', unknown: 'Unbekannt',
    residents: 'Nur Anwohner', customers: 'Nur Kunden', delivery: 'Nur Lieferverkehr',
  },
  osm_lit: { yes: 'Ja', no: 'Nein', '24/7': 'Durchgehend', automatic: 'Automatisch', '1': 'Ja',
    limited: 'Zeitweise', sunset_sunrise: 'Von Sonnenuntergang bis Sonnenaufgang' },
};

const englishOsmLabels: Record<string, Record<string, string>> = {
  osm_highway: {
    residential: 'Residential street', path: 'Path', footway: 'Footpath', cycleway: 'Cycle path',
    primary: 'Main road', secondary: 'Secondary road', tertiary: 'Connecting road',
    unclassified: 'Minor road', track: 'Farm or forest track', service: 'Service road',
    living_street: 'Living street', pedestrian: 'Pedestrian zone', construction: 'Under construction',
    steps: 'Steps', bus_stop: 'Bus stop', proposed: 'Planned', elevator: 'Lift',
    road: 'Road (not classified)', platform: 'Platform',
    motorway: 'Motorway', trunk: 'Expressway', motorway_link: 'Motorway slip road',
    trunk_link: 'Expressway slip road', primary_link: 'Link to a main road',
    secondary_link: 'Link to a secondary road', tertiary_link: 'Link to a connecting road',
  },
  osm_surface: {
    asphalt: 'Asphalt', paving_stones: 'Paving stones', compacted: 'Compacted', sett: 'Sett',
    fine_gravel: 'Fine gravel', gravel: 'Gravel', pebblestone: 'Pebbles', concrete: 'Concrete',
    dirt: 'Dirt', paved: 'Paved', ground: 'Ground', wood: 'Wood', grass: 'Grass', unpaved: 'Unpaved',
    chipseal: 'Chip seal', grass_paver: 'Grass pavers', 'concrete:plates': 'Concrete plates',
    metal: 'Metal', sand: 'Sand', cobblestone: 'Cobblestones', unhewn_cobblestone: 'Unhewn cobblestones',
    metal_grid: 'Metal grid', earth: 'Earth', 'concrete:lanes': 'Concrete lanes', rock: 'Rock',
    'cobblestone:flattened': 'Flattened cobblestones', mud: 'Mud', woodchips: 'Wood chips',
  },
  osm_bicycle: {
    yes: 'Allowed', no: 'Not allowed', designated: 'Designated for cycling',
    official: 'Officially signed for cycling', use_sidepath: 'Use the adjacent cycle path',
    permissive: 'Tolerated by the owner', dismount: 'Dismount and push', destination: 'Access only',
    private: 'Private', discouraged: 'Not recommended', unknown: 'Unknown',
  },
  osm_access: {
    yes: 'Allowed', no: 'Not allowed', permissive: 'Tolerated by the owner', private: 'Private',
    destination: 'Access only', agricultural: 'Agricultural traffic', forestry: 'Forestry traffic',
    designated: 'Designated traffic only', restricted: 'Restricted', unknown: 'Unknown',
    residents: 'Residents only', customers: 'Customers only', delivery: 'Deliveries only',
  },
  osm_lit: { yes: 'Yes', no: 'No', '24/7': 'Always', automatic: 'Automatic', '1': 'Yes',
    limited: 'Part of the time', sunset_sunrise: 'From sunset to sunrise' },
};

/** Exported for the completeness test. */
export const OSM_LABELS: Record<Language, Record<string, Record<string, string>>> = { de: germanOsmLabels, en: englishOsmLabels };

const sideLabel = (side: string) => t(side === 'links' ? 'street.left' : 'street.right');

/** Translate OSM values, including multi-values, without translating names or losing unknown tags. */
export function streetOsmText(field: string, value: unknown): string | undefined {
  const text = streetText(value);
  if (!text) return undefined;
  if (field === 'osm_smoothness') return streetSmoothness(text);
  const labels = OSM_LABELS[language()][field];
  if (!labels) return text === 'unknown' ? t('common.unknown') : text;
  return text.split(/([;,])/).map(part => {
    if (/^[;,]$/.test(part)) return `${part} `;
    const trimmed = part.trim();
    const side = /^(links|rechts):\s*(.+)$/.exec(trimmed);
    return side ? `${sideLabel(side[1])}: ${labels[side[2]] || side[2]}` : labels[trimmed] || trimmed;
  }).join('');
}

export function streetWidth(value: unknown): string | undefined {
  const text = streetText(value);
  if (!text) return undefined;
  return text.replace(/^(?:(links|rechts):\s*)?(\d+(?:[.,]\d+)?)(?:\s*m)?$/, (_, side, width: string) =>
    `${side ? `${sideLabel(side)}: ` : ''}${t('street.meters', { width: language() === 'en' ? width.replace(',', '.') : width.replace('.', ',') })}`);
}

type Rating = { label: Record<Language, string>; color: string };
const classes: Record<string, Rating> = {
  '3': { label: { de: 'Hervorragend', en: 'Excellent' }, color: '#298A63' },
  '2': { label: { de: 'Gemütlich', en: 'Comfortable' }, color: '#298A63' },
  '1': { label: { de: 'Durchschnittlich', en: 'Average' }, color: '#E6B800' },
  '0': { label: { de: 'Keine Aussage', en: 'No rating' }, color: '#9C9D9F' },
  '-1': { label: { de: 'Stressig', en: 'Stressful' }, color: '#F44336' },
  '-2': { label: { de: 'Sehr stressig', en: 'Very stressful' }, color: '#4D4D4D' },
  '-3': { label: { de: 'Unter allen Umständen vermeiden', en: 'Avoid at all costs' }, color: '#4D4D4D' },
};
const colors: Record<string, Rating> = {
  green: { label: { de: 'Grün', en: 'Green' }, color: '#298A63' }, yellow: { label: { de: 'Gelb', en: 'Yellow' }, color: '#E6B800' },
  red: { label: { de: 'Rot', en: 'Red' }, color: '#F44336' }, black: { label: { de: 'Schwarz', en: 'Black' }, color: '#4D4D4D' },
  blue: { label: { de: 'Blau', en: 'Blue' }, color: '#00BCF2' }, grey: { label: { de: 'Grau', en: 'Grey' }, color: '#9C9D9F' },
};
export function streetRating(p: StreetProperties) {
  const bicycleClass = streetText(p.osm_class_bicycle);
  const known = bicycleClass !== undefined ? classes[bicycleClass] : undefined;
  const mwColor = streetText(p.munichways_color)?.toLowerCase() || '';
  const translated: Record<string, string> = { grün: 'green', gelb: 'yellow', rot: 'red', schwarz: 'black', blau: 'blue', grau: 'grey' };
  const fallback = colors[streetText(p.color)?.toLowerCase() || ''] || colors[translated[mwColor] || mwColor];
  const lang = language();
  return { label: known?.label[lang] || fallback?.label[lang] || t('comfort.unrated'),
    color: known?.color || fallback?.color || '#9C9D9F', bicycleClass };
}

export function safeStreetUrl(value: unknown): string | undefined {
  const text = streetText(value);
  if (!text || !/^https?:\/\//i.test(text)) return undefined;
  try {
    const url = new URL(text);
    if (url.username || url.password) return undefined;
    return url.href;
  } catch { return undefined; }
}

export function streetLinks(value: unknown): { title: string; url: string }[] {
  const text = streetText(value);
  if (!text) return [];
  // The detached document is never inserted into the live DOM.
  const doc = new DOMParser().parseFromString(text, 'text/html');
  const anchors = Array.from(doc.querySelectorAll('a'));
  const links = anchors.length ? anchors.map(a => ({ title: streetText(a.textContent), url: a.getAttribute('href') }))
    : text.split(',').map(part => ({ title: undefined, url: part.trim() }));
  const seen = new Set<string>();
  return links.flatMap(link => {
    const url = safeStreetUrl(link.url);
    if (!url || seen.has(url)) return [];
    seen.add(url);
    return [{ title: link.title || url, url }];
  });
}

export type StreetTextPart = { text: string; url?: string };

const HTML_MARKUP = /<\/?[a-z][^>]*>|&(?:amp|lt|gt|quot|nbsp|#\d+);/i;

/**
 * A text field of the Masterliste may contain HTML (uMap shows it). Splits it
 * into plain text and safe links; all other tags are dropped, their text stays.
 * Text without HTML is returned unchanged.
 */
export function streetTextParts(value: unknown): StreetTextPart[] {
  const text = streetText(value);
  if (!text) return [];
  if (!HTML_MARKUP.test(text)) return [{ text }];
  const parts: StreetTextPart[] = [];
  const add = (content: string, url?: string) => {
    const last = parts[parts.length - 1];
    if (last && !url && !last.url) last.text += content;
    else parts.push({ text: content, url });
  };
  const walk = (node: Node) => node.childNodes.forEach(child => {
    if (child.nodeType === Node.TEXT_NODE) { add(child.textContent || ''); return; }
    if (child.nodeType !== Node.ELEMENT_NODE) return;
    const element = child as Element;
    if (/^(script|style|iframe)$/i.test(element.tagName)) return;
    const url = element.tagName === 'A' ? safeStreetUrl(element.getAttribute('href')) : undefined;
    if (url) {
      // Spaces belong around the link, not into it.
      add(' '); add(streetText(element.textContent) || url, url); add(' ');
      return;
    }
    const block = /^(br|p|div|li|ul|ol)$/i.test(element.tagName);
    if (block) add(' ');
    walk(element);
    if (block) add(' ');
  });
  // The detached document is never inserted into the live DOM.
  walk(new DOMParser().parseFromString(text, 'text/html').body);
  const clean = parts.map(part => ({ ...part, text: part.text.replace(/\s+/g, ' ') }));
  if (clean.length) {
    clean[0].text = clean[0].text.trimStart();
    clean[clean.length - 1].text = clean[clean.length - 1].text.trimEnd();
  }
  // No space before punctuation that follows a link.
  return clean.map((part, i) => i && clean[i - 1].url ? { ...part, text: part.text.replace(/^ (?=[.,;:!?)])/, '') } : part)
    .filter(part => part.text);
}

export function streetDetailGroup(id: string): string {
  if (/^mw_[a-f0-9]{64}$/.test(id)) return `mw-${id.slice(-2)}`;
  if (!/^osm_\d+$/.test(id)) throw new Error('Ungültige Strecken-ID.');
  return id.slice(4).slice(-2).padStart(2, '0');
}

export function mapillaryPreview(p: StreetProperties): { id: string; url: string; embedUrl: string } | undefined {
  const links = streetLinks(p.munichways_mapillary_link);
  for (const link of links) {
    const url = new URL(link.url);
    if (!['www.mapillary.com', 'mapillary.com'].includes(url.hostname) || url.protocol !== 'https:') continue;
    const id = url.searchParams.get('pKey') || url.searchParams.get('image_key');
    if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) continue;
    return { id, url: `https://www.mapillary.com/app/?pKey=${encodeURIComponent(id)}`,
      embedUrl: `https://www.mapillary.com/embed?image_key=${encodeURIComponent(id)}&style=photo` };
  }
  return undefined;
}

export function streetSourceLabel(manifest: StreetManifest): string {
  const date = manifest.sourceCreatedAt;
  const dateLabel = date ? date.split('-').reverse().join('.') : t('common.unknownLower');
  const filename = new URL(manifest.sourceUrl).pathname.split('/').pop();
  return t('street.source', { date: dateLabel, file: filename || '' });
}

export function streetSearchRadius(lat: number, zoom: number): number {
  // Web Mercator scale is rotation independent and uses CSS pixels.
  return Math.min(20, 8 * 156543.03392804097 * Math.cos(lat * Math.PI / 180) / 2 ** zoom);
}
