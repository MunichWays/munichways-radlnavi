import React, { useEffect, useState } from 'react';
import * as L from 'leaflet';
import { Alert, Button, LinearProgress } from '@mui/material';
import { t } from './i18n';
import { useLanguage } from './useLanguage';

// Bayern and its Regierungsbezirke (OSM admin_level=5), drawn like the Munich
// city districts (DistrictLayer): RadlNavi plans routes within Bayern, so the
// outer line is where routing ends. Data: public/data/regierungsbezirke.geojson.
type LayerContainer = { addLayer: (layer: MapLayer) => unknown };
type MapLayer = { addTo: (target: LayerContainer) => unknown };
type RegionMap = LayerContainer & {
  removeLayer: (layer: MapLayer) => unknown; hasLayer: (layer: MapLayer) => boolean;
  getZoom: () => number; on: (event: string, handler: () => void) => unknown;
  off: (event: string, handler: () => void) => unknown;
  getPane: (name: string) => HTMLElement | undefined; createPane: (name: string) => HTMLElement;
};
type Marker = MapLayer & { bindPopup: (content: HTMLElement, options: object) => Marker;
  getElement: () => HTMLElement | undefined; on: (event: string, handler: () => void) => Marker };
type Label = { type: 'Feature'; properties: { kind: 'label'; name: string; wikipedia?: string };
  geometry: { type: 'Point'; coordinates: [number, number] } };
const leaflet = L as unknown as {
  svg: (options: object) => MapLayer;
  geoJSON: (data: unknown, options: object) => MapLayer;
  layerGroup: () => MapLayer & LayerContainer;
  divIcon: (options: object) => unknown;
  marker: (coordinate: [number, number], options: object) => Marker;
};
const LABEL_MIN_ZOOM = 7;

function textElement(tag: string, text: string) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function regionPopup(p: Label['properties']) {
  const content = document.createElement('div');
  content.className = 'district-popup';
  content.append(textElement('h3', p.name), textElement('p', t('regions.kind')));
  const wiki = p.wikipedia?.match(/^(\w+):(.+)$/);
  if (wiki) {
    const anchor = textElement('a', 'Wikipedia') as HTMLAnchorElement;
    anchor.href = `https://${wiki[1]}.wikipedia.org/wiki/${encodeURIComponent(wiki[2].replace(/ /g, '_'))}`;
    anchor.target = '_blank'; anchor.rel = 'noopener noreferrer';
    content.append(anchor);
  }
  return content;
}

export default function RegionLayer({ map, visible }: { map: RegionMap | null; visible: boolean }) {
  useLanguage();
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!map || !visible) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 30000);
    let disposed = false;
    let boundaries: MapLayer | undefined;
    let renderer: MapLayer | undefined;
    const labels = leaflet.layerGroup();
    const fitLabels = () => {
      if (map.getZoom() >= LABEL_MIN_ZOOM) { if (!map.hasLayer(labels)) labels.addTo(map); }
      else if (map.hasLayer(labels)) map.removeLayer(labels);
    };
    setError(false); setLoading(true);
    async function load() {
      const response = await fetch('/data/regierungsbezirke.geojson', { signal: controller.signal });
      if (!response.ok) throw new Error('Regierungsbezirke nicht verfügbar');
      const collection = await response.json();
      const lines = collection?.features?.filter((f: { properties?: { kind?: string } }) => f.properties?.kind === 'boundary');
      const names: Label[] = collection?.features?.filter((f: { properties?: { kind?: string } }) => f.properties?.kind === 'label');
      if (collection?.type !== 'FeatureCollection' || !lines?.length || names?.length !== 7) throw new Error('Ungültige Bezirksdaten');
      if (disposed) return;
      const pane = map!.getPane('district-boundaries') || map!.createPane('district-boundaries');
      pane.style.zIndex = '350'; pane.style.pointerEvents = 'none';
      renderer = leaflet.svg({ pane: 'district-boundaries' });
      boundaries = leaflet.geoJSON({ type: 'FeatureCollection', features: lines }, { renderer, pane: 'district-boundaries',
        interactive: false, style: { color: '#800080', weight: 4, opacity: 0.95, dashArray: '5 5', fill: false } });
      boundaries.addTo(map!);
      for (const feature of names) {
        const [lng, lat] = feature.geometry.coordinates;
        const name = feature.properties.name;
        const label = textElement('span', name);
        label.className = 'district-label region-label';
        const marker = leaflet.marker([lat, lng], { icon: leaflet.divIcon({ className: 'region-label-anchor',
          html: label, iconSize: [0, 0] }),
          title: name, keyboard: true, autoPanOnFocus: false, bubblingMouseEvents: true })
          .bindPopup(regionPopup(feature.properties), { autoPan: false, maxWidth: 280 });
        marker.on('add', () => marker.getElement()?.setAttribute('aria-label', t('regions.marker', { title: name })));
        marker.addTo(labels);
      }
      fitLabels();
      map!.on('zoomend', fitLabels);
    }
    load().catch(() => { if (!disposed) setError(true); }).finally(() => {
      window.clearTimeout(timeout);
      if (!disposed) setLoading(false);
    });
    return () => {
      disposed = true; controller.abort(); window.clearTimeout(timeout);
      map.off('zoomend', fitLabels);
      map.removeLayer(labels);
      if (boundaries) map.removeLayer(boundaries);
      if (renderer) map.removeLayer(renderer);
    };
  }, [map, visible, attempt]);
  if (!visible) return null;
  if (error) return <Alert severity="error" action={<Button color="inherit" onClick={() => setAttempt(v => v + 1)}>{t('common.reload')}</Button>}>{t('regions.failed')}</Alert>;
  return loading ? <LinearProgress aria-label={t('regions.loading')} /> : null;
}
