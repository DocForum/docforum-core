// Generates `docs/api/error-catalogue.md` from the error catalogue (issue #115).
//
//   npm run errors:catalogue          rewrite the page
//   npm run errors:check             fail if the page is stale
//
// The page is committed so the docs site and reviewers see it without a build
// step; CI runs the check so it can never drift from the catalogue.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { ERROR_CATALOGUE, ERROR_GROUPS, type ErrorModule } from '../src/error-catalogue';

const OUT = resolve(process.cwd(), '..', 'docs', 'api', 'error-catalogue.md');
const MESSAGES_DIR = resolve(process.cwd(), 'src', 'i18n', 'messages');

interface LocaleCatalogue {
  locale: string;
  messages: Record<string, string>;
}

function loadNonEnglishLocales(): LocaleCatalogue[] {
  return readdirSync(MESSAGES_DIR)
    .filter((file) => file.endsWith('.json') && file !== 'en.json')
    .sort((a, b) => a.localeCompare(b))
    .map((file) => {
      const locale = basename(file, '.json');
      const raw = readFileSync(join(MESSAGES_DIR, file), 'utf8');
      return { locale, messages: JSON.parse(raw) as Record<string, string> };
    });
}

const TITLES: Record<ErrorModule, string> = {
  shared: 'Shared: envelope, auth middleware, request parsing',
  auth: 'Auth',
  users: 'Users and admin invites',
  patients: 'Patients, guardianship and exports',
  doctors: 'Doctors, specialties and symptoms',
  availability: 'Availability',
  appointments: 'Appointments and waitlist',
  intake: 'Intake',
  consultations: 'Consultations, messages, attachments and follow-ups',
  referrals: 'Referrals',
  orders: 'Orders',
  prescriptions: 'Prescriptions',
  'lab-orders': 'Lab orders and results',
  'pharmacy-orders': 'Pharmacy orders and fulfillment',
  facilities: 'Facilities and pricing',
  payments: 'Payments',
  notifications: 'Notifications',
  medications: 'Medications',
  'rate-limit': 'Rate limiting',
  audit: 'Audit',
  flags: 'Feature flags',
  metrics: 'Metrics',
  'lab-tests': 'Lab tests',
  events: 'Events and outbox',
};

// Markdown table cell: escape backslashes first, then the column separator.
// A bare `<` outside inline code would be parsed as an HTML/Vue tag by the
// docs site build, so catalogue text keeps placeholders in backticks.
const cell = (value: string) => value.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');

export function renderErrorCatalogue(): string {
  const lines: string[] = [
    '# Error catalogue',
    '',
    'Every failed request answers with the same envelope:',
    '',
    '```json',
    '{ "code": "SLOT_TAKEN", "message": "This slot is no longer available." }',
    '```',
    '',
    '`code` is stable: branch on it. `message` is human-readable, may be',
    'translated, and may change between releases, so never match on its text.',
    '`details` is present only when the code carries structured, non-sensitive',
    'context — validation failures put one entry per failing field in',
    '`details.fields[]` (`path`, field-level `code`, `message`). A validation',
    'failure is `VALIDATION_FAILED` unless a field rule carries its own',
    'catalogue code (for example `PASSWORD_TOO_SHORT`), which is then the',
    'top-level code.',
    '',
    'HTTP status is fixed by the code: `backend/src/error-catalogue.ts` is the',
    'single source of truth, and `HttpError` derives the status from it.',
    '',
    'This page is generated — edit the catalogue and run',
    '`npm run errors:catalogue` in `backend/` instead of editing this file.',
    '',
  ];

  const locales = loadNonEnglishLocales();

  for (const module of ERROR_GROUPS) {
    const entries = Object.entries(ERROR_CATALOGUE)
      .filter(([, definition]) => definition.module === module)
      .sort(([a], [b]) => a.localeCompare(b));
    if (entries.length === 0) continue;

    const summary =
      locales.length > 0
        ? locales
            .map(({ locale, messages }) => {
              const count = entries.filter(([code]) =>
                Object.prototype.hasOwnProperty.call(messages, `errors.${code}`),
              ).length;
              return `\`${locale}\` ${count}/${entries.length}`;
            })
            .join(', ')
        : '';

    const localeHeaders = locales.map(({ locale }) => ` \`${locale}\` |`).join('');
    const localeSeps = locales.map(() => '---|').join('');

    lines.push(`## ${TITLES[module]}`, '');
    if (summary) {
      lines.push(`Translation coverage: ${summary}`, '');
    }
    lines.push(
      `| Code | HTTP | Meaning | Client guidance |${localeHeaders}`,
      `|---|---|---|---|${localeSeps}`,
    );
    for (const [code, definition] of entries) {
      const localeCells = locales
        .map(({ messages }) =>
          Object.prototype.hasOwnProperty.call(messages, `errors.${code}`) ? ' ✓ |' : ' — |',
        )
        .join('');
      lines.push(
        `| \`${code}\` | ${definition.status} | ${cell(definition.meaning)} | ${cell(definition.guidance)} |${localeCells}`,
      );
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

const rendered = renderErrorCatalogue();

if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(OUT, 'utf8');
  } catch {
    current = '';
  }
  if (current !== rendered) {
    console.error(
      'docs/api/error-catalogue.md is out of date. Run `npm run errors:catalogue` in backend/ and commit the result.',
    );
    process.exit(1);
  }
  console.log('docs/api/error-catalogue.md matches the error catalogue.');
} else {
  writeFileSync(OUT, rendered);
  console.log(`Wrote ${join(OUT)} (${Object.keys(ERROR_CATALOGUE).length} codes).`);
}
