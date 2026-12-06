import { useEffect } from 'react';

type BackgroundMap = { removeLayer: (layer: unknown) => unknown };

// Loads MapLibre only for the Radkarte (own chunk) and adds it as the map
// background; onFailure lets the app fall back to the OSM raster map.
export default function RadkarteBackground({ map, onFailure }: {
  map: BackgroundMap | null; onFailure: () => void;
}) {
  useEffect(() => {
    if (!map) return;
    let disposed = false;
    let layer: { addTo: (map: BackgroundMap) => unknown } | undefined;
    import('./glBackgroundLayer').then(({ createGlBackgroundLayer }) => {
      if (disposed) return;
      const background = createGlBackgroundLayer();
      layer = background;
      background.addTo(map);
    }).catch(error => {
      console.warn('Radkarte not available, OSM map instead', error);
      if (!disposed) onFailure();
    });
    return () => {
      disposed = true;
      if (layer) map.removeLayer(layer);
    };
  }, [map, onFailure]);
  return null;
}
