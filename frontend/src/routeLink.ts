import { MAX_TRANSFER_BYTES, readTransferGpx } from './routeTransfer';
import { t } from './i18n';

// ?strecke=isartalbahnweg-sauerlach opens a Hauptstrecke (munich-ways-app#343).
// The name is also the file name, so only lower-case letters, digits and hyphens.
export function linkedRouteName(search = window.location.search): string | null {
  const name = new URLSearchParams(search).get('strecke');
  return name && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) && name.length <= 100 ? name : null;
}

/** The page was opened with a route: a Hauptstrecke or a shared route (/r/<id>). */
export function opensLinkedRoute({ search, pathname }: { search: string; pathname: string } = window.location): boolean {
  return linkedRouteName(search) !== null || /^\/r\//.test(pathname);
}

export async function fetchLinkedRoute(name: string, signal: AbortSignal) {
  const response = await fetch(`/strecken/${name}.gpx`, { signal });
  if (response.status === 404) throw new Error(t('error.routeLinkUnknown'));
  if (!response.ok) throw new Error(t('error.sharedLoad'));
  const source = await response.text();
  // A server without the file may answer with the start page instead of 404.
  if (/^\s*<!doctype html/i.test(source)) throw new Error(t('error.routeLinkUnknown'));
  if (source.length > MAX_TRANSFER_BYTES) throw new Error(t('transfer.fileTooLarge'));
  return readTransferGpx(source);
}
