import { useEffect, useRef, useState } from 'react';

type BackgroundMap = { removeLayer: (layer: unknown) => unknown };
type Background = { addTo: (map: BackgroundMap) => unknown; setCoarseRatings: (visible: boolean) => unknown };

// Loads MapLibre only for the Radkarte (own chunk) and adds it as the map
// background; onFailure lets the app fall back to the OSM raster map.
// coarseRatings shows the app's coarse colouring outside Bayern. labelsOnly
// draws only the labels, over the aerial images.
export default function RadkarteBackground({ map, onFailure, coarseRatings = true, labelsOnly = false }: {
  map: BackgroundMap | null; onFailure: () => void; coarseRatings?: boolean; labelsOnly?: boolean;
}) {
  const [layer, setLayer] = useState<Background>();
  const coarse = useRef(coarseRatings);
  coarse.current = coarseRatings;
  useEffect(() => {
    if (!map) return;
    let disposed = false;
    let added: Background | undefined;
    import('./glBackgroundLayer').then(({ createGlBackgroundLayer }) => {
      if (disposed) return;
      const background: Background = createGlBackgroundLayer(undefined, { labelsOnly });
      background.setCoarseRatings(coarse.current);
      background.addTo(map);
      added = background;
      setLayer(background);
    }).catch(error => {
      console.warn('Radkarte not available, OSM map instead', error);
      if (!disposed) onFailure();
    });
    return () => {
      disposed = true;
      if (added) map.removeLayer(added);
      setLayer(undefined);
    };
  }, [map, onFailure, labelsOnly]);
  useEffect(() => { layer?.setCoarseRatings(coarseRatings); }, [layer, coarseRatings]);
  return null;
}
