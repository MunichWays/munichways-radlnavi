import { PMTiles } from 'pmtiles';

// #57 map layer: every street and path of the region rated green/yellow/red/
// black, from the weekly build (cloudbuild-tiles.yaml) as one PMTiles file.
// Leaflet.VectorGrid draws it like the former class:bicycle overlay: tiles
// come from the archive instead of /layers/munichways/{z}/{x}/{y}.pbf.
export const CYCLING_RATING_URL = process.env.REACT_APP_CYCLING_RATING_URL
  || 'https://storage.googleapis.com/munichways-radlnavi-prod-tiles/cycling-rating.pmtiles';

// Zoom range of the archive; deeper zooms scale the zoom-14 tile.
export const MIN_DATA_ZOOM = 10;
export const MAX_DATA_ZOOM = 14;

// `source` of a way: class:bicycle (OSM rating level, mapped by the OSM community) or the Universalformel.
export type RatingSource = 'munichways' | 'formel';
// reason: base and steps of the rating, see ratingReason.ts (older tiles have none).
export type RatingProperties = { rating: number; source: RatingSource; reason?: string };
// A rated way near a map position, for the details window.
export type RatedWay = RatingProperties & { id: number };
type Point = { x: number; y: number };
type TileFeature = { id?: number; properties?: RatingProperties; geometry: Point[][] };
type TileLayer = { extent: number; features: TileFeature[] };
type VectorTile = { layers: Record<string, TileLayer> };
type Coords = { x: number; y: number; z: number };
export type CyclingRatingLayer = {
  addTo: (map: unknown) => unknown;
  removeFrom: (map: unknown) => unknown;
  setSources: (sources: ReadonlySet<RatingSource>) => void;
  wayAt: (lat: number, lng: number) => Promise<RatedWay | null>;
};

// Archive tiles kept in memory: zooming back and forth and the zooms beyond
// 14 (up to 32 x 32 map tiles share one archive tile) read them only once.
const CACHED_TILES = 96;
// Search radius of wayAt in metres.
const WAY_RADIUS_M = 15;

function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

// The way of a visible source nearest to p (tile extent units) within maxDistance.
export function nearestWay(layer: TileLayer | undefined, p: Point, maxDistance: number,
  sources: ReadonlySet<RatingSource>): RatedWay | null {
  let best: RatedWay | null = null;
  let bestDistance = maxDistance;
  for (const feature of layer?.features || []) {
    const properties = feature.properties;
    if (!properties || feature.id === undefined || !sources.has(properties.source)) continue;
    for (const line of feature.geometry) {
      for (let i = 1; i < line.length; i++) {
        const distance = segmentDistance(p, line[i - 1], line[i]);
        if (distance <= bestDistance) {
          bestDistance = distance;
          best = { id: Number(feature.id), rating: properties.rating, source: properties.source,
            ...(properties.reason ? { reason: properties.reason } : {}) };
        }
      }
    }
  }
  return best;
}

// The archive tile holding the given map tile: itself up to MAX_DATA_ZOOM,
// else its zoom-14 ancestor.
export function dataTile(coords: Coords): Coords & { scale: number } {
  const dz = Math.max(0, coords.z - MAX_DATA_ZOOM);
  return { x: coords.x >> dz, y: coords.y >> dz, z: coords.z - dz, scale: 2 ** dz };
}

// Moves the geometry of an ancestor tile into the map tile's extent units;
// lines outside the map tile are clipped by its canvas.
export function overzoom(tile: VectorTile, coords: Coords): VectorTile {
  const { scale } = dataTile(coords);
  if (scale === 1) return tile;
  const ox = coords.x % scale;
  const oy = coords.y % scale;
  for (const layer of Object.values(tile.layers)) {
    const extent = layer.extent;
    for (const feature of layer.features) {
      feature.geometry = feature.geometry.map(line => line.map(p =>
        ({ x: p.x * scale - ox * extent, y: p.y * scale - oy * extent })));
    }
  }
  return tile;
}

export function createCyclingRatingLayer(
  style: (properties: RatingProperties) => object,
  options: object,
  url: string = CYCLING_RATING_URL,
): CyclingRatingLayer {
  const archive = new PMTiles(url);
  const cache = new Map<string, Promise<{ data: ArrayBuffer } | undefined>>();
  const archiveTile = (z: number, x: number, y: number) => {
    const key = `${z}/${x}/${y}`;
    let tile = cache.get(key);
    if (tile) {
      cache.delete(key);  // most recently used last
    } else {
      tile = archive.getZxy(z, x, y);
      tile.catch(() => cache.delete(key));
    }
    cache.set(key, tile);
    if (cache.size > CACHED_TILES) cache.delete(cache.keys().next().value as string);
    return tile;
  };
  let sources: ReadonlySet<RatingSource> = new Set<RatingSource>(['munichways', 'formel']);
  const leaflet = (globalThis as any).L;
  const Protobuf = leaflet.VectorGrid.Protobuf;
  const Layer = Protobuf.extend({
    _getVectorTilePromise(this: any, coords: Coords) {
      if (coords.z < MIN_DATA_ZOOM) return Promise.resolve({ layers: {} });
      const tile = dataTile(coords);
      return archiveTile(tile.z, tile.x, tile.y).then(result => {
        if (!result) return { layers: {} };
        // VectorGrid parses the tile itself; it only knows URLs.
        const blobUrl = URL.createObjectURL(new Blob([result.data]));
        const view = Object.create(this);
        view._url = blobUrl;
        return Protobuf.prototype._getVectorTilePromise.call(view, tile).then((parsed: VectorTile) => {
          URL.revokeObjectURL(blobUrl);
          return overzoom(parsed, coords);
        }, (error: unknown) => {
          URL.revokeObjectURL(blobUrl);
          throw error;
        });
      });
    },
  });
  const layer = new Layer(url, {
    ...options,
    vectorTileLayerStyles: {
      cycling_rating: (properties: RatingProperties) =>
        sources.has(properties.source) ? style(properties) : [],
    },
  });
  layer.setSources = (next: ReadonlySet<RatingSource>) => {
    sources = new Set(next);
    layer.redraw();
  };
  layer.wayAt = async (lat: number, lng: number): Promise<RatedWay | null> => {
    const n = 2 ** MAX_DATA_ZOOM;
    const fx = (lng + 180) / 360 * n;
    const fy = (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n;
    const coords = { x: Math.floor(fx), y: Math.floor(fy), z: MAX_DATA_ZOOM };
    const tile: VectorTile = await layer._getVectorTilePromise(coords);
    const data = tile.layers.cycling_rating;
    if (!data) return null;
    const unitsPerMetre = data.extent * n / (40075016.686 * Math.cos(lat * Math.PI / 180));
    return nearestWay(data, { x: (fx - coords.x) * data.extent, y: (fy - coords.y) * data.extent },
      WAY_RADIUS_M * unitsPerMetre, sources);
  };
  return layer;
}
