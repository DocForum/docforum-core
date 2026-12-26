Docs: show per-locale translation coverage in the generated error catalogue
([issue #549](https://github.com/DocForum/docforum-core/issues/549)).
`backend/scripts/gen-error-catalogue.ts` now discovers non-English message
catalogues from `backend/src/i18n/messages/`, adds a coverage column per
locale and a per-module summary line, and `docs/api/error-catalogue.md` is
regenerated.
