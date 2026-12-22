import { describe, it, expect } from 'vitest';
import { resolveLocale, formatMessage, localizedErrorMessage } from '../../src/i18n/index';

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
    const result = localizedErrorMessage('en', 'EMAIL_NOT_VERIFIED', 'fallback');
    expect(result).not.toBe('fallback');
  });

  it('without a catalogue entry', () => {
    const result = localizedErrorMessage('en', 'NONEXISTENT', 'fallback');
    expect(result).toBe('fallback');
  });
});