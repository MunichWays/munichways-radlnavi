// The area RadlNavi routes in: /region.json, the routing extract's outline
// (Bayern). The app checks its points against the same file.
type Ring = [number, number][];
type Geometry = { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] };
export type RoutingArea = { contains: (lat: number, lng: number) => boolean };

function inRing(ring: Ring, lng: number, lat: number) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function routingAreaFrom(data: unknown): RoutingArea {
  const geometries: Geometry[] = ((data as any)?.features || [data]).map((f: any) => f?.geometry || f)
    .filter((g: any) => g?.type === 'Polygon' || g?.type === 'MultiPolygon');
  const polygons = geometries.flatMap(g => g.type === 'Polygon' ? [g.coordinates] : g.coordinates)
    .filter(polygon => polygon?.[0]?.length >= 4);
  if (!polygons.length) throw new Error('region.json without polygon');
  return {
    contains: (lat, lng) => polygons.some(([outer, ...holes]) =>
      inRing(outer, lng, lat) && !holes.some(hole => inRing(hole, lng, lat))),
  };
}

let loading: Promise<RoutingArea | null> | null = null;

/** Loads the area once; null if it is unavailable (then nothing is blocked). */
export function loadRoutingArea(): Promise<RoutingArea | null> {
  loading ??= fetch('/region.json')
    .then(response => { if (!response.ok) throw new Error(`region.json ${response.status}`); return response.json(); })
    .then(routingAreaFrom)
    .catch(error => { console.warn('Routing area unavailable', error); loading = null; return null; });
  return loading;
}

export function resetRoutingAreaForTest() { loading = null; }
