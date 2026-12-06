import { BAVARIA_OUTLINE } from './bavariaOutline';

// Coarse rating outside Bayern (#57, variant A): the rules of the app's
// Radkarte (munich-ways-app lib/ui/map/cycling_rating_map_style.dart, #315
// stage 1) on the OpenMapTiles data of the background map, so the map is
// coloured worldwide. Keep both in step. Inside Bayern the precise rating map
// (cycling-rating.pmtiles) alone carries the colour, without double colours.
//
// - green: cycle paths, paths open to bicycles, tracks
// - yellow: residential, minor and service streets
// - red, dashed: primary, secondary and tertiary roads
// - unpaved one level worse; one-way paths (nearly always sidepaths) stay
//   uncoloured, the street beside them carries the colour
// - zooming out, red disappears first (14), then yellow (13), green stays

export const COARSE_LAYER_IDS = ['munichways_coarse_stress', 'munichways_coarse_acceptable', 'munichways_coarse_comfort'];
const ACCEPTABLE_MIN_ZOOM = 13;
const STRESS_MIN_ZOOM = 14;
const COLORS = { green: '#298a63', yellow: '#e6b800', red: '#f44336', opacity: 0.75 };

const classIn = (...values: string[]) => ['match', ['to-string', ['get', 'class']], values, true, false];
const line = ['match', ['geometry-type'], ['LineString', 'MultiLineString'], true, false];
const bicycleAllowed = ['match', ['to-string', ['get', 'bicycle']], ['yes', 'designated', 'permissive'], true, false];
const paved = ['!=', ['get', 'surface'], 'unpaved'];
const noMotorTraffic = classIn('path', 'track');
const comfortable = ['all', noMotorTraffic, paved];
const quiet = ['any', noMotorTraffic, ['all', classIn('minor', 'service'), paved]];
const mainRoadWithoutBicycles = ['all', classIn('primary', 'secondary', 'tertiary'),
  ['==', ['get', 'bicycle'], 'no'], ['!=', ['get', 'brunnel'], 'tunnel']];
const oneWayPath = ['all', ['==', ['get', 'class'], 'path'],
  ['match', ['to-string', ['get', 'oneway']], ['1', '-1'], true, false]];
const rated = ['all',
  ['!', oneWayPath],
  classIn('path', 'track', 'minor', 'service', 'primary', 'secondary', 'tertiary'),
  ['any', ['!', ['match', ['to-string', ['get', 'bicycle']], ['no', 'dismount'], true, false]], mainRoadWithoutBicycles],
  ['any', ['!=', ['get', 'access'], 'no'], bicycleAllowed],
  ['!', ['all', ['==', ['get', 'class'], 'service'],
    ['match', ['to-string', ['get', 'service']], ['driveway', 'parking_aisle'], true, false]]],
  ['any', ['!=', ['get', 'class'], 'path'], ['==', ['get', 'subclass'], 'cycleway'],
    ['all', bicycleAllowed, ['!=', ['get', 'subclass'], 'steps']]],
];
const outsideBavaria = ['!', ['within', BAVARIA_OUTLINE]];

function ratingLayer(id: string, filter: unknown[], color: string, minzoom?: number, dashed = false) {
  return {
    id, type: 'line', source: 'openmaptiles', 'source-layer': 'transportation',
    ...(minzoom === undefined ? {} : { minzoom }),
    filter: ['all', line, rated, outsideBavaria, ...filter],
    layout: { 'line-cap': dashed ? 'butt' : 'round', 'line-join': 'round' },
    paint: {
      'line-color': color, 'line-opacity': COLORS.opacity,
      'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.2, 14, 2.0, 17, 3.2, 20, 4.5],
      ...(dashed ? { 'line-dasharray': [2, 1.5] } : {}),
    },
  };
}

// Line layers to insert below the buildings, in this order (green last, so a
// cycle path is drawn above a street it crosses).
export function coarseRatingLayers() {
  return [
    ratingLayer(COARSE_LAYER_IDS[0], [['!', quiet]], COLORS.red, STRESS_MIN_ZOOM, true),
    ratingLayer(COARSE_LAYER_IDS[1], [quiet, ['!', comfortable]], COLORS.yellow, ACCEPTABLE_MIN_ZOOM),
    ratingLayer(COARSE_LAYER_IDS[2], [comfortable], COLORS.green),
  ];
}
