import type { NotificationType } from './services';
import { config } from '../../config';
import { formatMessage, resolveLocale } from '../../i18n';

/** Notification copy is deliberately identifier-free: clinical context stays
 * behind the authenticated application, never in an inbox or lock screen. */
export interface NotificationTemplate {
  subject: string;
  text: string;
  html: string;
}

export function templateFor(type: NotificationType, preferredLocale?: string | null): NotificationTemplate {
  const locale = resolveLocale(preferredLocale);
  const key = `notifications.${type}`;
  const values = { appBaseUrl: config.appBaseUrl };
  return {
    subject: formatMessage(locale, `${key}.subject`),
    text: formatMessage(locale, `${key}.text`, values),
    html: formatMessage(locale, `${key}.html`, values, { ignoreTag: true }),
  };
}
