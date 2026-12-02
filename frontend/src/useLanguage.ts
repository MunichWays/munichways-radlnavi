import { useSyncExternalStore } from 'react';
import { language, Language, subscribeLanguage } from './i18n';

/** Re-renders the component when the language changes (#37). */
export function useLanguage(): Language {
  return useSyncExternalStore(subscribeLanguage, language, language);
}
