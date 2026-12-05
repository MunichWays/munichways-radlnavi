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

// `source` of a way: class:bicycle (MunichWays rating) or the Universalformel.
export type RatingSource = 'munichways' | 'formel';
export type RatingProperties = { rating: number; source: RatingSource };
type Point = { x: number; y: number };
type TileFeature = { geometry: Point[][] };
type VectorTile = { layers: Record<string, { extent: number; features: TileFeature[] }> };
type Coords = { x: number; y: number; z: number };
export type CyclingRatingLayer = {
  addTo: (map: unknown) => unknown;
  removeFrom: (map: unknown) => unknown;
  setSources: (sources: ReadonlySet<RatingSource>) => void;
};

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
  let sources: ReadonlySet<RatingSource> = new Set<RatingSource>(['munichways', 'formel']);
  const leaflet = (globalThis as any).L;
  const Protobuf = leaflet.VectorGrid.Protobuf;
  const Layer = Protobuf.extend({
    _getVectorTilePromise(this: any, coords: Coords) {
      if (coords.z < MIN_DATA_ZOOM) return Promise.resolve({ layers: {} });
      const tile = dataTile(coords);
      return archive.getZxy(tile.z, tile.x, tile.y).then(result => {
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
  return layer;
}
