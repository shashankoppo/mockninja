import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import en from './en';

function preferredLanguage() {
  try {
    const stored = localStorage.getItem('mn_lang');
    if (stored?.startsWith('hi')) return 'hi';
  } catch {
    // Private mode can block storage. English is the fallback.
  }
  return navigator.language?.toLowerCase().startsWith('hi') ? 'hi' : 'en';
}

let hindiLoaded = false;

async function loadHindi() {
  if (hindiLoaded) return;
  const hi = await import('./hi');
  i18n.addResourceBundle('hi', 'translation', hi.default, true, true);
  hindiLoaded = true;
}

export async function setAppLanguage(lng: string) {
  const next = lng.startsWith('hi') ? 'hi' : 'en';
  if (next === 'hi') await loadHindi();
  await i18n.changeLanguage(next);
}

export const i18nReady: Promise<void> = (async () => {
  const lng = preferredLanguage();
  const resources: Record<string, { translation: object }> = {
    en: { translation: en },
  };
  if (lng === 'hi') {
    const hi = await import('./hi');
    resources.hi = { translation: hi.default };
    hindiLoaded = true;
  }
  await i18n
    .use(LanguageDetector)
    .use(initReactI18next)
    .init({
      resources,
      lng,
      fallbackLng: 'en',
      supportedLngs: ['en', 'hi'],
      interpolation: { escapeValue: false },
      detection: {
        order: ['localStorage', 'navigator'],
        lookupLocalStorage: 'mn_lang',
        caches: ['localStorage'],
      },
    });
})();
