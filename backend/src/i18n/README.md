# i18n Contributor Guide

## Where catalogues live

Translatable messages are stored in JSON catalogue files under `src/i18n/messages/`:

- `en.json` — English source catalogue (fallback for all locales)
- `fr.json` — French translations

Each catalogue is a flat `Record<string, string>` mapping message keys to their translated text.

## Key naming rules

### Error codes

Error message keys follow the `errors.<CODE>` pattern, e.g.:

- `errors.EMAIL_NOT_VERIFIED` — English: `"Verify your email address before continuing."`
- `fr.json`: `"errors.EMAIL_NOT_VERIFIED": "Vérifiez votre adresse e-mail avant de continuer."`

### Notification messages

Notification message keys follow the `notifications.<name>.<subject|body>` pattern, e.g.:

- `notifications.emailVerification.subject`
- `notifications.emailVerification.body`

## ICU syntax

Messages may use ICU [pluralization](https://nodejs.org/docs/latest/api/intl_messageformat.html) and [gender formatting](https://nodejs.org/docs/latest/api/intl_messageformat.html). Example with plural:

```json
"notifications.emailVerification.body": "Confirm this email address to book appointments and pay for orders. Open this single-use link within {minutes, plural, one {# minute} other {# minutes}}: {link}"
```

When formatted with `{ count: 5 }`, this produces text including "5 minutes".

## English-fallback rule

If a message key is missing from a locale's catalogue, the English source catalogue (`en.json`) is used as fallback. If the key is missing everywhere, the key itself is returned as the message text.

Error messages (`localizedErrorMessage`) work differently: an English response always keeps the message the error was thrown with, which can be more specific than the `errors.<CODE>` text, so adding an English entry never changes English output. Another locale gets its `errors.<CODE>` translation when one exists, and the thrown message otherwise.

## How locale is chosen

1. **Stored user preference** — checked first via `resolveLocale(preferred, acceptLanguage)`
2. **Accept-Language header** — parsed for quality values (`q=`), region subtags (e.g. `fr-CA` → `fr`), and `q=0` exclusion
3. **English fallback** — if no supported language is found, English is used

The `resolveLocale` function in `src/i18n/index.ts` implements this logic.

## CI checks

The following CI checks run on every PR:

- `npm run i18n:check` — fails when a locale's keys differ from `en.json`, a message is not valid ICU syntax, a translation's placeholders (`{link}`, `{minutes, plural, ...}`) differ from English, or an `errors.<CODE>` key names a code missing from `src/error-catalogue.ts`
- `npm run notifications:check` — validates notification template structure

## Adding a new translated message (worked example)

### Problem: Add a French translation for the `EMAIL_NOT_VERIFIED` error code.

### Step 1: Add the French translation

Edit `src/i18n/messages/fr.json` and add:

```json
"errors.EMAIL_NOT_VERIFIED": "Vérifiez votre adresse e-mail avant de continuer.",
```

### Step 2: Verify the English catalogue has the key

`src/i18n/messages/en.json` should already contain:

```json
"errors.EMAIL_NOT_VERIFIED": "Verify your email address before continuing.",
```

### Step 3: Run the CI check

Run `npm run i18n:check` to validate that the key exists in both catalogues and that the naming convention is correct.

### Step 4: Run the notification check

If this error is used in notifications, run `npm run notifications:check` to validate the template structure.

### Step 5: Test locally

You can test the message formatting:

```typescript
import { localizedErrorMessage, formatMessage } from './src/i18n/index';

// French message
localizedErrorMessage('fr', 'EMAIL_NOT_VERIFIED', 'fallback');
// → 'Vérifiez votre adresse e-mail avant de continuer.'

// English keeps the thrown message
localizedErrorMessage('en', 'EMAIL_NOT_VERIFIED', 'fallback');
// → 'fallback'
```