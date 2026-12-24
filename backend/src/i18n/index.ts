import { IntlMessageFormat } from 'intl-messageformat';
import en from './messages/en.json';
import fr from './messages/fr.json';

/** The one list of supported languages (Phase 9, issue #468). Validation for
 * `User.locale` reads this list rather than repeating it, so it cannot drift
 * from the catalogues below. Adding a language means adding its catalogue
 * here and a `<locale>.json` next to `en.json`/`fr.json`. */
export const SUPPORTED_LOCALES = ['en', 'fr'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
const catalogs: Record<Locale, Record<string, string>> = { en, fr };

/** True when `value` is one of {@link SUPPORTED_LOCALES} exactly (an API
 * value is a full tag, not an Accept-Language header). */
export function isSupportedLocale(value: string): value is Locale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

function asSupportedLocale(value: string | undefined): Locale | null {
  if (!value) return null;
  const language = value.trim().toLowerCase().split(/[-_]/, 1)[0];
  return isSupportedLocale(language) ? language : null;
}

/** Resolve a stored preference first, then the best supported Accept-Language
 * entry. Unsupported languages fall back to the English source catalogue. */
export function resolveLocale(preferred?: string | null, acceptLanguage?: string | string[]): Locale {
  const saved = asSupportedLocale(preferred ?? undefined);
  if (saved) return saved;
  const header = Array.isArray(acceptLanguage) ? acceptLanguage.join(',') : acceptLanguage;
  const candidates = (header ?? '')
    .split(',')
    .map((part, index) => {
      const [tag, ...params] = part.trim().split(';');
      const quality = params.map((param) => /^q\s*=\s*(\d+(?:\.\d+)?)$/i.exec(param.trim()))
        .find(Boolean)?.[1];
      return { locale: asSupportedLocale(tag), quality: quality === undefined ? 1 : Number(quality), index };
    })
    .filter((item): item is { locale: Locale; quality: number; index: number } => item.locale !== null && item.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);
  return candidates[0]?.locale ?? 'en';
}

export function formatMessage(
  locale: Locale,
  key: string,
  values: Record<string, unknown> = {},
  options: { ignoreTag?: boolean } = {},
): string {
  const message = catalogs[locale][key] ?? catalogs.en[key];
  if (!message) return key;
  return String(new IntlMessageFormat(message, locale, undefined, options).format(values));
}

/** The message for an error response. English is the source language, so an
 * English response keeps the thrower's own message, which can be more
 * specific than the catalogue default (issue #466). Another locale gets the
 * translated catalogue text when one exists, and the thrower's message
 * otherwise. */
export function localizedErrorMessage(locale: Locale, code: string | undefined, fallback: string): string {
  if (!code || locale === 'en') return fallback;
  const key = `errors.${code}`;
  return catalogs[locale][key] ? formatMessage(locale, key) : fallback;
}

/** The language `localizedErrorMessage` actually answers `code` in: a code
 * with no catalogue entry, or none in the requested locale, falls back to
 * English, so a caller can label the response with the truth, not the ask. */
export function errorMessageLocale(locale: Locale, code: string | undefined): Locale {
  const key = code ? `errors.${code}` : undefined;
  return key && catalogs[locale][key] ? locale : 'en';
}
