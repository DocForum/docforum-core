import { readFileSync } from 'node:fs';

const catalogues = ['en', 'fr'].map((locale) => ({
  locale,
  messages: JSON.parse(readFileSync(new URL(`../src/i18n/messages/${locale}.json`, import.meta.url), 'utf8')),
}));
const forbidden = /payload\.|patientName|doctorName|diagnos|symptom|medication|freeText|consultationNotes|appointmentId|orderId/i;
const violations = [];

for (const { locale, messages } of catalogues) {
  for (const [key, value] of Object.entries(messages)) {
    if (key.startsWith('notifications.') && typeof value === 'string' && forbidden.test(value)) {
      violations.push(`${locale} ${key}: ${value}`);
    }
  }
}

if (violations.length) {
  console.error('Notification catalogues contain PHI or clinical terms:', violations.join('\n'));
  process.exit(1);
}
console.log('Notification catalogues are PHI-safe.');
