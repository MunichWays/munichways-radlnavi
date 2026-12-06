// "Zur App wechseln": only on phones and tablets. Android opens the installed
// MunichWays app, otherwise Chrome follows the fallback to Google Play. A web
// page cannot detect an installed app on iOS: the App Store page shows "Open".
export const PLAY_STORE = 'https://play.google.com/store/apps/details?id=com.munichways.app';
export const APP_STORE = 'https://apps.apple.com/app/id1534934984';

export type MobilePlatform = 'android' | 'ios';

export function mobilePlatform(nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> = navigator): MobilePlatform | null {
  if (/Android/i.test(nav.userAgent)) return 'android';
  if (/iPhone|iPad|iPod/i.test(nav.userAgent)) return 'ios';
  // iPadOS reports itself as a Mac, but has a touch screen.
  if (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1) return 'ios';
  return null;
}

export function appLink(platform: MobilePlatform) {
  return platform === 'ios' ? APP_STORE
    : 'intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;'
      + `package=com.munichways.app;S.browser_fallback_url=${encodeURIComponent(PLAY_STORE)};end`;
}
