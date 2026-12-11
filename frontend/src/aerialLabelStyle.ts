// Labels over the aerial images, as in the BayernAtlas and the app
// (munich-ways-app lib/ui/map/aerial_map_style.dart): the Radkarte drawn with
// only its labels (street names, house numbers, places), white with a dark
// halo. Everything else of the style stays hidden, so the canvas stays
// transparent over the aerial tiles.

type StyleLayer = { id: string; type: string; layout?: Record<string, unknown> };
type LabelMap = {
  getStyle: () => { layers: StyleLayer[] };
  setLayoutProperty: (id: string, name: string, value: unknown) => void;
  setPaintProperty: (id: string, name: string, value: unknown) => void;
};

export function applyAerialLabels(gl: LabelMap) {
  for (const layer of gl.getStyle().layers) {
    // One-way arrows have no text and only clutter the photo.
    if (layer.type !== 'symbol' || layer.layout?.['text-field'] == null) {
      gl.setLayoutProperty(layer.id, 'visibility', 'none');
      continue;
    }
    gl.setPaintProperty(layer.id, 'text-color', '#ffffff');
    gl.setPaintProperty(layer.id, 'text-halo-color', '#172016');
    gl.setPaintProperty(layer.id, 'text-halo-width', 1.5);
  }
}
