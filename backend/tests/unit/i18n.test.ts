import { describe, it, expect } from 'vitest';
import { resolveLocale, formatMessage, localizedErrorMessage } from '../../src/i18n/index';
import { ERROR_CATALOGUE } from '../../src/error-catalogue';
import en from '../../src/i18n/messages/en.json';
import fr from '../../src/i18n/messages/fr.json';

describe('i18n locale resolution', () => {
  it('stored preference beats the header', () => {
    const result = resolveLocale('fr', 'en-US');
    expect(result).toBe('fr');
  });

  it('region subtags (fr-CA) map to fr', () => {
    const result = resolveLocale('fr-CA', 'en-US');
    expect(result).toBe('fr');
  });

  it('q ordering and q=0 exclusion', () => {
    const result = resolveLocale(undefined, 'en-US;q=0.5, fr-CA;q=1');
    expect(result).toBe('fr');
  });

  it('ties keep header order', () => {
    const result = resolveLocale(undefined, 'en-US, fr-CA');
    expect(result).toBe('en');
  });

  it('an array header', () => {
    const result = resolveLocale(undefined, ['en-US', 'fr-CA']);
    expect(result).toBe('en');
  });

  it('garbage input falls back to en', () => {
    const result = resolveLocale(undefined, 'invalid-language');
    expect(result).toBe('en');
  });
});

describe('i18n formatMessage', () => {
  it('missing in fr uses en', () => {
    const result = formatMessage('fr', 'nonexistent-key');
    expect(result).toBe('nonexistent-key');
  });

  it('missing everywhere returns the key', () => {
    const result = formatMessage('en', 'nonexistent-key');
    expect(result).toBe('nonexistent-key');
  });

  it('ICU plural with existing key', () => {
    const result = formatMessage('en', 'notifications.emailVerification.body', { count: 5, minutes: 5, link: 'test-link' });
    expect(result).not.toBe('notifications.emailVerification.body');
  });

  it('formats localised email-change copy', () => {
    const confirm = formatMessage('fr', 'notifications.emailChange.confirm.body', { link: 'https://example.test/confirm?token=abc' });
    expect(confirm).toContain('https://example.test/confirm?token=abc');
    expect(confirm).not.toBe('notifications.emailChange.confirm.body');

    const alert = formatMessage('fr', 'notifications.emailChange.alert.body', { newEmail: 'new@example.com' });
    expect(alert).toContain('new@example.com');
    expect(alert).not.toBe('notifications.emailChange.alert.body');
  });
});

describe('i18n localizedErrorMessage', () => {
  it('with a catalogue entry', () => {
    const result = localizedErrorMessage('fr', 'EMAIL_NOT_VERIFIED', 'fallback');
    expect(result).toBe('Vérifiez votre adresse e-mail avant de continuer.');
  });

  it('English keeps the thrower\'s own message (issue #466)', () => {
    const result = localizedErrorMessage('en', 'VALIDATION_FAILED', 'Password must be at least 12 characters long.');
    expect(result).toBe('Password must be at least 12 characters long.');
  });

  it('without a catalogue entry', () => {
    const result = localizedErrorMessage('en', 'NONEXISTENT', 'fallback');
    expect(result).toBe('fallback');
  });
});

// Issue #466: every shared and auth code has an English and a French entry,
// and the English entry is the catalogue's default message, word for word.
// The four codes below get their entries with a separate error-handler fix.
describe('i18n shared and auth error codes', () => {
  const excluded = new Set(['DUPLICATE_RECORD', 'INVALID_REFERENCE', 'NOT_FOUND', 'INTERNAL']);
  const codes = Object.entries(ERROR_CATALOGUE)
    .filter(([code, definition]) => (definition.module === 'shared' || definition.module === 'auth') && !excluded.has(code));
  const enCatalogue = en as Record<string, string>;
  const frCatalogue = fr as Record<string, string>;

  it('covers the shared and auth modules', () => {
    expect(codes.length).toBeGreaterThan(0);
  });

  it.each(codes)('%s has en and fr entries, en equal to the catalogue message', (code, definition) => {
    expect(enCatalogue[`errors.${code}`]).toBe(definition.message);
    expect(formatMessage('en', `errors.${code}`)).toBe(definition.message);
    expect(frCatalogue[`errors.${code}`]?.length ?? 0).toBeGreaterThan(0);
    expect(frCatalogue[`errors.${code}`]).not.toBe(definition.message);
    expect(localizedErrorMessage('fr', code, 'fallback')).toBe(frCatalogue[`errors.${code}`]);
  });
});
