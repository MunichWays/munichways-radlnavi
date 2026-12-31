import React, { useEffect, useMemo, useState } from 'react';
import * as L from 'leaflet';
import { Alert, Button, LinearProgress } from '@mui/material';
import { StreetFeature, streetRating } from './streetDetails';
import { groupRvRoutes, LabelBox, placeLabels, RvClass, rvNames, RvRoute } from './rvRoutes';
import { t } from './i18n';
import { useLanguage } from './useLanguage';

// The bundled leaflet-rotate-map declarations re-export themselves instead of
// Leaflet's types. Keep the small runtime contract explicit here.
type MapLayer = { addTo: (target: unknown) => unknown };
type Marker = MapLayer & { on: (event: string, handler: () => void) => Marker };
type Point = { x: number; y: number };
type NetworkMap = {
  removeLayer: (layer: MapLayer) => unknown; getZoom: () => number;
  getBounds: () => { contains: (position: [number, number]) => boolean };
  latLngToContainerPoint: (position: [number, number]) => Point;
  on: (event: string, handler: () => void) => unknown; off: (event: string, handler: () => void) => unknown;
};
const leaflet = L as unknown as {
  canvas: () => MapLayer;
  geoJSON: (data: unknown, options: { renderer: unknown; interactive: boolean;
    style: (feature: StreetFeature) => { color: string; weight: number; opacity: number; dashArray?: string } }) => MapLayer;
  layerGroup: () => MapLayer & { clearLayers: () => unknown };
  divIcon: (options: object) => unknown;
  marker: (position: [number, number], options: object) => Marker;
};

// Names appear once the map is close enough to read them without a crowd.
export const LABEL_ZOOM: Record<RvClass, number> = { main: 11, district: 13 };

/** RadlVorrang-Netz from V20: main and district routes, route names, one emphasised route. */
export default function PriorityNetworkLayer({ map, classes, selected = null, onSelect, onRoutes, active, names = true }: {
  map: NetworkMap | null; classes: ReadonlySet<RvClass>; selected?: string | null;
  onSelect?: (name: string) => void; onRoutes?: (routes: RvRoute[]) => void;
  // Loads the routes for the selection even while no class is shown.
  active?: boolean;
  // Route names; the start view with all ratings stays free of them.
  names?: boolean;
}) {
  useLanguage();
  const label = t('network.priority');
  const [features, setFeatures] = useState<StreetFeature[] | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const needed = Boolean(map) && (classes.size > 0 || Boolean(active) || selected !== null);
  const missing = needed && !features;

  useEffect(() => {
    if (!missing) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 45000);
    let disposed = false;
    setError(false);
    setLoading(true);
    async function load() {
      const manifestResponse = await fetch('/street-details/manifest.json', { cache: 'no-cache', signal: controller.signal });
      if (!manifestResponse.ok) throw new Error('Manifest nicht verfügbar');
      const manifest = await manifestResponse.json();
      if (!/^[a-f0-9]{64}$/.test(manifest.snapshot)) throw new Error('Ungültiger Datenstand');
      const response = await fetch(`/street-details/${manifest.snapshot}/priority-network-v2.json`, { signal: controller.signal });
      if (!response.ok) throw new Error('RadlVorrang-Netz nicht verfügbar');
      const collection = await response.json();
      if (disposed) return;
      if (collection?.type !== 'FeatureCollection' || !Array.isArray(collection.features)) throw new Error('Ungültige V20-Geometrien');
      setFeatures(collection.features);
    }
    load().catch(() => { if (!disposed) setError(true); }).finally(() => {
      window.clearTimeout(timeout);
      if (!disposed) setLoading(false);
    });
    return () => { disposed = true; controller.abort(); window.clearTimeout(timeout); setLoading(false); };
  }, [missing, attempt]);

  const routes = useMemo(() => features ? groupRvRoutes(features) : [], [features]);
  useEffect(() => { onRoutes?.(routes); }, [routes, onRoutes]);

  const main = classes.has('main'), district = classes.has('district');
  // A selected route is always complete, even if parts belong to a hidden class.
  const shown = useMemo(() => (features || []).filter(({ properties: p }) =>
    (p.rv_class === 'main' ? main : district) || (selected !== null && rvNames(p).includes(selected))), [features, main, district, selected]);

  useEffect(() => {
    if (!map || !shown.length) return;
    const isSelected = (feature: StreetFeature) => selected !== null && rvNames(feature.properties).includes(selected);
    const renderer = leaflet.canvas();
    // The selected route is drawn last, on top of its neighbours.
    const sorted = selected === null ? shown : [...shown].sort((a, b) => Number(isSelected(a)) - Number(isSelected(b)));
    const layer = leaflet.geoJSON({ type: 'FeatureCollection', features: sorted }, { renderer, interactive: false,
      style: feature => {
        const rating = streetRating(feature.properties);
        const emphasised = isSelected(feature);
        return { color: rating.color, weight: emphasised ? 6 : feature.properties.rv_class === 'main' ? 3 : 1.5,
          opacity: selected !== null && !emphasised ? 0.3 : 1,
          dashArray: ['#F44336', '#4D4D4D'].includes(rating.color) ? '6 5' : undefined };
      } });
    layer.addTo(map);
    return () => { map.removeLayer(layer); map.removeLayer(renderer); };
  }, [map, shown, selected]);

  useEffect(() => {
    if (!map || !shown.length || !names) return;
    const group = leaflet.layerGroup();
    group.addTo(map);
    const byName = new Map(routes.map(route => [route.name, route]));
    // One candidate position per way: its middle vertex.
    const ways = shown.map(feature => {
      const [lng, lat] = feature.geometry.coordinates[Math.floor(feature.geometry.coordinates.length / 2)];
      return { position: [lat, lng] as [number, number], names: rvNames(feature.properties) };
    });
    const update = () => {
      group.clearLayers();
      const zoom = map.getZoom(), bounds = map.getBounds();
      const visible = new Map<string, { position: [number, number]; point: Point }[]>();
      for (const way of ways) {
        if (!bounds.contains(way.position)) continue;
        for (const name of way.names) {
          const route = byName.get(name);
          if (!route || (name !== selected && (selected !== null || zoom < LABEL_ZOOM[route.class]))) continue;
          const entry = { position: way.position, point: map.latLngToContainerPoint(way.position) };
          const list = visible.get(name);
          if (list) list.push(entry); else visible.set(name, [entry]);
        }
      }
      const positions = new Map<string, [number, number]>();
      const labels: LabelBox[] = [...visible].map(([name, entries]) => {
        // On the route, close to the middle of its visible part.
        const x = entries.reduce((sum, e) => sum + e.point.x, 0) / entries.length;
        const y = entries.reduce((sum, e) => sum + e.point.y, 0) / entries.length;
        const distance = (e: { point: Point }) => Math.hypot(e.point.x - x, e.point.y - y);
        const best = entries.reduce((a, b) => distance(b) < distance(a) ? b : a);
        positions.set(name, best.position);
        return { name, x: best.point.x, y: best.point.y, count: entries.length };
      }).sort((a, b) => {
        const rank = (name: string) => byName.get(name)!.class === 'main' ? 0 : 1;
        return rank(a.name) - rank(b.name) || b.count - a.count;
      });
      for (const { name } of placeLabels(labels)) {
        const text = document.createElement('span');
        text.className = `district-label rv-label rv-label--${byName.get(name)!.class}`;
        text.textContent = name;
        leaflet.marker(positions.get(name)!, { title: name, bubblingMouseEvents: false,
          icon: leaflet.divIcon({ className: 'rv-label-anchor', html: text, iconSize: [0, 0] }) })
          .on('click', () => onSelect?.(name)).addTo(group);
      }
    };
    update();
    map.on('moveend', update);
    return () => { map.off('moveend', update); map.removeLayer(group); };
  }, [map, shown, routes, selected, onSelect, names]);

  if (!needed) return null;
  if (error) return <Alert severity="error" action={<Button color="inherit" onClick={() => setAttempt(value => value + 1)}>{t('common.reload')}</Button>}>{t('network.failed', { label })}</Alert>;
  return loading ? <LinearProgress aria-label={t('network.loading', { label })} /> : null;
}
