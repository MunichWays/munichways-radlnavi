import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

// Radkarte background (#57): the app's map style drawn by MapLibre GL inside a
// Leaflet layer. Routes, ratings and rotation stay in Leaflet. The GL map sits
// in the tile pane, centred on the map centre and north up in layer space like
// the tiles, so the rotated pane turns it with them; while the map is rotated
// it covers the screen diagonal, so no corner stays empty.
export const RADKARTE_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const ATTRIBUTION = '<a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> '
  + '© <a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">OpenMapTiles</a> '
  + 'Daten von <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';

export function createGlBackgroundLayer(style: string = RADKARTE_STYLE) {
  const L = (globalThis as any).L;
  const Layer = L.Layer.extend({
    options: { pane: 'tilePane', attribution: ATTRIBUTION },

    onAdd(this: any, map: any) {
      this._container = L.DomUtil.create('div', 'radlnavi-gl-background leaflet-zoom-animated');
      Object.assign(this._container.style, { position: 'absolute', zIndex: '1', pointerEvents: 'none' });
      this.getPane().appendChild(this._container);
      // WebGL missing or blocked: the constructor throws and the caller falls back.
      this._gl = new maplibregl.Map({ container: this._container, style, interactive: false,
        attributionControl: false, center: [0, 0], zoom: 0 });
      this._update();
    },

    onRemove(this: any) {
      this._gl?.remove();
      L.DomUtil.remove(this._container);
    },

    getEvents(this: any) {
      return { move: this._update, zoomend: this._update, resize: this._update,
        rotate: this._update, viewreset: this._update, zoomanim: this._animateZoom };
    },

    _update(this: any) {
      const map = this._map;
      if (!map || !this._gl) return;
      const size = map.getSize();
      const rotated = Boolean(map.getBearing?.());
      const width = rotated ? Math.ceil(Math.hypot(size.x, size.y)) : size.x;
      const height = rotated ? width : size.y;
      if (this._width !== width || this._height !== height) {
        this._width = width;
        this._height = height;
        this._container.style.width = `${width}px`;
        this._container.style.height = `${height}px`;
        this._gl.resize();
      }
      const center = map.getCenter();
      const topLeft = map.latLngToLayerPoint(center).subtract([width / 2, height / 2]).round();
      L.DomUtil.setPosition(this._container, topLeft);
      this._bounds = L.latLngBounds(map.layerPointToLatLng(topLeft),
        map.layerPointToLatLng(topLeft.add([width, height])));
      // MapLibre uses 512 px tiles: one zoom level less than Leaflet.
      this._gl.jumpTo({ center: [center.lng, center.lat], zoom: map.getZoom() - 1 });
    },

    // Scales the current picture during Leaflet's zoom animation, as ImageOverlay does.
    _animateZoom(this: any, e: { zoom: number; center: unknown }) {
      if (!this._bounds) return;
      const map = this._map;
      const offset = map._latLngBoundsToNewLayerBounds(this._bounds, e.zoom, e.center).min;
      L.DomUtil.setTransform(this._container, offset, map.getZoomScale(e.zoom));
    },
  });
  return new Layer();
}
