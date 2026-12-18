import { correctMunichStreet, resetStreetsForTest, STREET_LIST_URL } from './streetCorrector';
import { searchPlaces } from './placeSearch';

const NAMES = ['Rupert-Bodner-Str.', 'Rupertigaustr.', 'Rupert-Mayer-Str.', 'Leopoldstr.', 'Marienpl.'];

afterEach(() => { resetStreetsForTest(); jest.restoreAllMocks(); });

test.each([
  'Ruppert-Meyer-str München',
  'Ruppert-Meyer-str',
  'Ruppert-Mayer-str',
  'Rupert-Meyer-Str',
  'ruppert meyer strasse',
])('%s becomes Rupert-Mayer-Str.', async query => {
  expect(await correctMunichStreet(query, NAMES)).toBe('Rupert-Mayer-Str., München');
});

test('house number is kept, exact and unclear names are not corrected', async () => {
  expect(await correctMunichStreet('Ruppert-Meyer-Str 12a', NAMES)).toBe('Rupert-Mayer-Str., 12a, München');
  expect(await correctMunichStreet('Rupert-Mayer-Str', NAMES)).toBeNull(); // nothing to correct
  expect(await correctMunichStreet('Leop', NAMES)).toBeNull(); // too short
  expect(await correctMunichStreet('Rue Biscornet', NAMES)).toBeNull();
  expect(await correctMunichStreet('Rupert-Bxdner-Str', ['Rupert-Bodner-Str.', 'Rupert-Badner-Str.'])).toBeNull(); // ambiguous
});

test('search retries Nominatim with the corrected street only when nothing was found', async () => {
  const requests: string[] = [];
  const hit = [{ lat: '48.1', lon: '11.5', display_name: 'Rupert-Mayer-Straße, München' }];
  global.fetch = jest.fn(async (url: any) => {
    requests.push(String(url));
    if (url === STREET_LIST_URL) return { ok: true, text: async () => NAMES.join('\r\n') } as Response;
    const found = decodeURIComponent(String(url)).includes('q=Rupert-Mayer-Str., München');
    return { ok: true, json: async () => found ? hit : [] } as Response;
  }) as any;
  expect(await searchPlaces('Ruppert-Meyer-str')).toEqual(hit);
  expect(requests.filter(url => url.includes('nominatim'))).toHaveLength(2);

  requests.length = 0;
  expect(await searchPlaces('Rue Biscornet')).toEqual([]);
  expect(requests.filter(url => url.includes('nominatim'))).toHaveLength(1);
});

test('without the street list the search works as before', async () => {
  global.fetch = jest.fn(async (url: any) => url === STREET_LIST_URL
    ? { ok: false, status: 404 } as Response
    : { ok: true, json: async () => [] } as Response) as any;
  expect(await searchPlaces('Ruppert-Meyer-str')).toEqual([]);
});
