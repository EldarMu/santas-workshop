/**
 * Synchronous, schema-validated 9-language i18n runtime for Santa's Workshop.
 * All 9 locale JSONs are statically bundled by Vite for zero-latency switching
 * and 100% offline/itch.io/GitHub Pages compatibility.
 */
import en from './locales/en.json';
import zhCN from './locales/zh-CN.json';
import ja from './locales/ja.json';
import ko from './locales/ko.json';
import ru from './locales/ru.json';
import es from './locales/es.json';
import ptBR from './locales/pt-BR.json';
import fr from './locales/fr.json';
import de from './locales/de.json';

export type LocaleCode = 'en' | 'zh-CN' | 'ja' | 'ko' | 'ru' | 'es' | 'pt-BR' | 'fr' | 'de';

export interface LanguageMeta {
  code: LocaleCode;
  nativeName: string;
  short: string;
}

export const LANGUAGES: readonly LanguageMeta[] = [
  { code: 'en', nativeName: 'English', short: 'EN' },
  { code: 'zh-CN', nativeName: '简体中文', short: '中文' },
  { code: 'ja', nativeName: '日本語', short: '日本語' },
  { code: 'ko', nativeName: '한국어', short: '한국어' },
  { code: 'ru', nativeName: 'Русский', short: 'RU' },
  { code: 'es', nativeName: 'Español', short: 'ES' },
  { code: 'pt-BR', nativeName: 'Português', short: 'PT' },
  { code: 'fr', nativeName: 'Français', short: 'FR' },
  { code: 'de', nativeName: 'Deutsch', short: 'DE' },
];

type LocaleDict = Record<string, Record<string, string>>;

const BUNDLES: Record<LocaleCode, LocaleDict> = {
  en: en as LocaleDict,
  'zh-CN': zhCN as LocaleDict,
  ja: ja as LocaleDict,
  ko: ko as LocaleDict,
  ru: ru as LocaleDict,
  es: es as LocaleDict,
  'pt-BR': ptBR as LocaleDict,
  fr: fr as LocaleDict,
  de: de as LocaleDict,
};

const LANG_STORAGE_KEY = 'santas_workshop_lang_v1';

let currentLocale: LocaleCode = 'en';
let initialized = false;
const listeners = new Set<(lang: LocaleCode) => void>();

export function isValidLocale(code: string | null | undefined): code is LocaleCode {
  return Boolean(code && code in BUNDLES);
}

function detectBrowserLocale(): LocaleCode {
  if (typeof navigator === 'undefined') return 'en';
  const prefs = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const raw of prefs) {
    if (!raw) continue;
    const lc = raw.toLowerCase();
    if (lc.startsWith('zh')) return 'zh-CN';
    if (lc.startsWith('ja')) return 'ja';
    if (lc.startsWith('ko')) return 'ko';
    if (lc.startsWith('ru')) return 'ru';
    if (lc.startsWith('es')) return 'es';
    if (lc.startsWith('pt')) return 'pt-BR';
    if (lc.startsWith('fr')) return 'fr';
    if (lc.startsWith('de')) return 'de';
    if (lc.startsWith('en')) return 'en';
  }
  return 'en';
}

function ensureInit(): void {
  if (initialized) return;
  initialized = true;
  if (typeof localStorage !== 'undefined') {
    try {
      const saved = localStorage.getItem(LANG_STORAGE_KEY);
      if (isValidLocale(saved)) {
        currentLocale = saved;
        applyHtmlLang();
        return;
      }
    } catch {
      // ignore storage errors
    }
  }
  currentLocale = detectBrowserLocale();
  applyHtmlLang();
}

function applyHtmlLang(): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = currentLocale;
  }
}

export function getLanguage(): LocaleCode {
  ensureInit();
  return currentLocale;
}

export function getLanguageMeta(code: LocaleCode = getLanguage()): LanguageMeta {
  return LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];
}

export function setLanguage(code: LocaleCode): LocaleCode {
  ensureInit();
  if (!isValidLocale(code)) return currentLocale;
  currentLocale = code;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LANG_STORAGE_KEY, code);
    } catch {
      // ignore storage errors
    }
  }
  applyHtmlLang();
  for (const fn of listeners) fn(currentLocale);
  return currentLocale;
}

export function cycleLanguage(): LocaleCode {
  const cur = getLanguage();
  const idx = LANGUAGES.findIndex((l) => l.code === cur);
  const next = LANGUAGES[(idx + 1) % LANGUAGES.length].code;
  return setLanguage(next);
}

export function onLanguageChange(fn: (lang: LocaleCode) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function lookupRaw(dict: LocaleDict, key: string): string | undefined {
  const dot = key.indexOf('.');
  if (dot <= 0) return undefined;
  const ns = key.slice(0, dot);
  const leaf = key.slice(dot + 1);
  return dict[ns]?.[leaf];
}

export function t(key: string, vars?: Record<string, string | number>): string {
  ensureInit();
  let val = lookupRaw(BUNDLES[currentLocale], key);
  if (val === undefined) val = lookupRaw(BUNDLES.en, key);
  if (val === undefined) {
    if (typeof console !== 'undefined') console.error(`[i18n] Missing key: ${key}`);
    return `[MISSING:${key}]`;
  }
  if (vars) {
    return val.replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : `{${k}}`));
  }
  return val;
}

/**
 * Convenience helper that picks `techKey` when `isTech` is true, else `cozyKey`.
 */
export function tm(
  isTech: boolean,
  cozyKey: string,
  techKey?: string,
  vars?: Record<string, string | number>,
): string {
  if (isTech) {
    const tk = techKey ?? `${cozyKey}Tech`;
    ensureInit();
    if (lookupRaw(BUNDLES[currentLocale], tk) !== undefined || lookupRaw(BUNDLES.en, tk) !== undefined) {
      return t(tk, vars);
    }
  }
  return t(cozyKey, vars);
}

/** Format numbers using the active locale. */
export function fmtNum(n: number): string {
  try {
    return n.toLocaleString(getLanguage());
  } catch {
    return n.toLocaleString();
  }
}
