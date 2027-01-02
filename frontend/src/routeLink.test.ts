import { linkedRouteName, opensLinkedRoute } from './routeLink';

test('accepts only plain route names', () => {
  expect(linkedRouteName('?strecke=isartalbahnweg-sauerlach')).toBe('isartalbahnweg-sauerlach');
  for (const search of ['', '?strecke=', '?strecke=../manifest', '?strecke=a/b', '?strecke=A', '?strecke=https://example.org/x', `?strecke=${'a'.repeat(101)}`])
    expect(linkedRouteName(search)).toBeNull();
});

test('recognises pages that open with a route', () => {
  expect(opensLinkedRoute({ search: '?strecke=ostring', pathname: '/' })).toBe(true);
  expect(opensLinkedRoute({ search: '', pathname: '/r/abcdefghijklmnopqrstuv' })).toBe(true);
  expect(opensLinkedRoute({ search: '?variant=direct', pathname: '/' })).toBe(false);
});
