Phase 9: the message catalogue check now checks ICU syntax, placeholders and
error-code keys ([issue #465](https://github.com/DocForum/docforum-core/issues/465)).
`npm run i18n:check` (`backend/scripts/check-i18n-catalogues.mjs`, CI step
"Check message catalogue keys", name unchanged) still fails on missing or extra
keys, and now also fails when a message does not parse with
`intl-messageformat`, when a translation uses a different set of ICU arguments
than `en.json` (a plural such as `{minutes, plural, ...}` counts as the one
argument `minutes`), and when an `errors.<CODE>` key in any locale names a code
that is not in `backend/src/error-catalogue.ts`. Each failure names the locale,
the key and what differs. The error codes are read from the catalogue's source
text rather than by importing it through `tsx`, so the check stays a plain,
fast `node` script with no new dependencies; it refuses to pass if it reads no
codes, and a unit test asserts the parsed list equals `ERROR_CATALOGUE`'s keys.
Fixture-based tests are in `backend/tests/unit/check-i18n-catalogues.test.mts`.
No schema changes and no new endpoints.
