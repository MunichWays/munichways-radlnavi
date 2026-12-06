import fs from 'fs';
import path from 'path';

// public/data/regierungsbezirke.geojson (RegionLayer): Bayern's seven
// Regierungsbezirke from OSM, boundary lines plus one label each.
test('the Regierungsbezirke data has the boundary and seven labels inside Bayern', () => {
  const file = path.join(__dirname, '../public/data/regierungsbezirke.geojson');
  const collection = JSON.parse(fs.readFileSync(file, 'utf8'));
  const labels = collection.features.filter((f: any) => f.properties.kind === 'label');
  const lines = collection.features.filter((f: any) => f.properties.kind === 'boundary');
  expect(labels.map((f: any) => f.properties.name).sort()).toEqual(
    ['Mittelfranken', 'Niederbayern', 'Oberbayern', 'Oberfranken', 'Oberpfalz', 'Schwaben', 'Unterfranken']);
  for (const label of labels) {
    const [lng, lat] = label.geometry.coordinates;
    expect(lng > 8.9 && lng < 13.9 && lat > 47.2 && lat < 50.6).toBe(true);
  }
  expect(lines).toHaveLength(1);
  expect(lines[0].geometry.coordinates.length).toBeGreaterThan(100);
});
