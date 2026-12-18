// "Nicht mehr anzeigen" in the start window hides it for a while, then it
// greets the visitor again (new features, changed ratings).
export const ABOUT_HIDDEN_UNTIL = 'radlnavi.aboutHiddenUntil';
export const ABOUT_HIDE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export function aboutHidden(now = Date.now()): boolean {
  try {
    const until = Number(window.localStorage.getItem(ABOUT_HIDDEN_UNTIL));
    return Number.isFinite(until) && until > now;
  } catch {
    return false;
  }
}

export function setAboutHidden(hidden: boolean, now = Date.now()) {
  try {
    if (hidden) window.localStorage.setItem(ABOUT_HIDDEN_UNTIL, String(now + ABOUT_HIDE_DAYS * DAY_MS));
    else window.localStorage.removeItem(ABOUT_HIDDEN_UNTIL);
  } catch {
    // Browsers may block storage. The window then simply shows again next visit.
  }
}
