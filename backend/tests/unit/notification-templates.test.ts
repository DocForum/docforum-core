import { describe, it, expect } from 'vitest';
import type { NotificationType } from '../../src/modules/notifications/services';
import { templateFor } from '../../src/modules/notifications/templates';

describe('notification templates', () => {
  const types: NotificationType[] = [
    'booking_confirmed',
    'new_booking',
    'referral_created',
    'referral_updated',
    'order_ready',
    'results_available',
    'lab_result_abnormal',
    'payment_refunded',
    'consultation_message',
  ];

  it.each(['en', 'fr'] as const)('renders every notification type in %s', (locale) => {
    for (const type of types) {
      const template = templateFor(type, locale);
      expect(template.subject).toBeTruthy();
      expect(template.text).toBeTruthy();
      expect(template.html).toContain(`<html lang="${locale}"`);
      expect(template.html).toContain(locale === 'fr' ? 'Connectez-vous' : 'Sign in');
      expect(template.text).toContain(locale === 'fr' ? 'Connectez-vous' : 'Sign in');
    }
  });

  it('falls back to English for an unsupported locale', () => {
    for (const type of types) {
      expect(templateFor(type, 'es')).toEqual(templateFor(type, 'en'));
    }
  });

  it('normalises regional locale tags', () => {
    expect(templateFor('booking_confirmed', 'fr-CA')).toEqual(templateFor('booking_confirmed', 'fr'));
  });
});
