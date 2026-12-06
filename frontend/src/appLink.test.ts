import { APP_STORE, appLink, mobilePlatform, PLAY_STORE } from './appLink';

const nav = (userAgent: string, platform = '', maxTouchPoints = 0) => ({ userAgent, platform, maxTouchPoints });

describe('app link', () => {
  it('detects phones and tablets only', () => {
    expect(mobilePlatform(nav('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131.0 Mobile'))).toBe('android');
    expect(mobilePlatform(nav('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari'))).toBe('ios');
    expect(mobilePlatform(nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', 'MacIntel', 5))).toBe('ios');
    expect(mobilePlatform(nav('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', 'MacIntel', 0))).toBeNull();
    expect(mobilePlatform(nav('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0', 'Win32'))).toBeNull();
  });

  it('opens the app or the store', () => {
    expect(appLink('ios')).toBe(APP_STORE);
    const android = appLink('android');
    expect(android).toMatch(/^intent:#Intent;.*package=com\.munichways\.app;.*;end$/);
    expect(android).toContain(`S.browser_fallback_url=${encodeURIComponent(PLAY_STORE)}`);
  });
});
