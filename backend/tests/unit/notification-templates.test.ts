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
  ] as const;

  it('every notification type renders a document with lang', () => {
    for (const type of types) {
      const { html } = templateFor(type);
      expect(html).toMatch(/<html lang="en"/);
    }
  });

  it('every notification type renders a document with title', () => {
    for (const type of types) {
      const { subject } = templateFor(type);
      expect(subject).toBeDefined();
    }
  });

  it('every notification type HTML body contains the sign-in link', () => {
    for (const type of types) {
      const { html } = templateFor(type);
      expect(html).toContain('Sign in to view details');
    }
  });

  it('every notification type text body contains the sign-in link', () => {
    for (const type of types) {
      const { text } = templateFor(type);
      expect(text).toContain('Sign in to view details');
    }
  });

  it('HTML and text bodies say the same thing (contain sign-in link)', () => {
    for (const type of types) {
      const { html, text } = templateFor(type);
      expect(html).toContain('Sign in to view details');
      expect(text).toContain('Sign in to view details');
    }
  });
});