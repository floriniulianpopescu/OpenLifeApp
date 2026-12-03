/**
 * i18n: English + Romanian (react-i18next). Dictionaries live in ./en and ./ro, one file per area.
 * `t` is the global translator; App subscribes to language changes, so the whole tree re-renders.
 * Romanian plurals use _one / _few / _other (Intl.PluralRules), English _one / _other.
 */
import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { en } from "./en";
import { ro } from "./ro";

export type Lang = "en" | "ro";

const STORAGE_KEY = "lang";
function initialLang(): Lang {
  try {
    return localStorage.getItem(STORAGE_KEY) === "ro" ? "ro" : "en";
  } catch {
    return "en";
  }
}

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ro: { translation: ro } },
  lng: initialLang(),
  fallbackLng: "en",
  interpolation: { escapeValue: false }, // React escapes
  returnNull: false,
});

/** Switches language (also remembered per device so the first paint is already right). */
export function setLang(lang: Lang) {
  if (i18n.language !== lang) void i18n.changeLanguage(lang);
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* convenience only */
  }
}

export const t = i18n.t.bind(i18n);

/** BCP-47 locale for Intl / toLocale* formatting. English uses en-GB (metric, day-first dates). */
export function locale(): string {
  return i18n.language === "ro" ? "ro-RO" : "en-GB";
}

export default i18n;

declare module "i18next" {
  interface CustomTypeOptions {
    resources: { translation: typeof en };
    returnNull: false;
  }
}
