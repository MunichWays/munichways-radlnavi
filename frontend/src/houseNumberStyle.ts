// House numbers on the Radkarte, subtle and only close up: the OpenFreeMap
// Liberty style leaves out the OpenMapTiles housenumber layer. Useful for
// detailed map sections, e.g. screenshots for a request to the district
// committee. The app shows them too (munich-ways-app
// assets/map/osm_openmaptiles_style.json, layer "housenumber").
//
// Zoom levels are MapLibre's (512 px tiles): one less than Leaflet's, so
// MIN_ZOOM 16 is Leaflet zoom 17.

export const HOUSE_NUMBER_LAYER_ID = 'munichways_housenumber';
const MIN_ZOOM = 16;

export function houseNumberLayer() {
  return {
    id: HOUSE_NUMBER_LAYER_ID,
    type: 'symbol',
    source: 'openmaptiles',
    'source-layer': 'housenumber',
    minzoom: MIN_ZOOM,
    layout: {
      'text-field': ['to-string', ['get', 'housenumber']],
      'text-font': ['Noto Sans Regular'],
      'text-size': ['interpolate', ['linear'], ['zoom'], MIN_ZOOM, 10, 19, 13],
      'text-padding': 1,
    },
    paint: {
      // A little darker than street names (#666), but smaller: readable on
      // the grey buildings without standing out.
      'text-color': '#4a4a4a',
      'text-halo-color': 'rgba(255,255,255,0.9)',
      'text-halo-width': 1.5,
      // Fades in over the first half zoom level instead of popping up.
      'text-opacity': ['interpolate', ['linear'], ['zoom'], MIN_ZOOM, 0.4, MIN_ZOOM + 0.5, 1],
    },
  };
}

// Below the first label of the style: house numbers yield to street names and
// places where they collide, as symbol layers lower down are placed last.
export function houseNumberBeforeId(layers: ReadonlyArray<{ id: string; type: string }>) {
  return layers.find(layer => layer.type === 'symbol')?.id;
}
