import { regionalCopy } from './regional-copy.js';

export const languages = {
  en: 'English', hi: 'हिन्दी', pa: 'ਪੰਜਾਬੀ', gu: 'ગુજરાતી',
  mr: 'मराठी', te: 'తెలుగు', ta: 'தமிழ்'
};
export const languageCodes = Object.keys(languages);
export const supportedLanguage = value => Object.hasOwn(languages, value) ? value : 'en';

export function localize(group, key, language, fallback) {
  return regionalCopy[language]?.[group]?.[key] ?? fallback;
}

export function bilingual(group, key, language, source) {
  return localize(group, key, language, source?.[key]?.[language === 'hi' ? 1 : 0]);
}

