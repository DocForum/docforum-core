Prisma-mapped and internal errors are now localised
([issue #464](https://github.com/DocForum/docforum-core/issues/464)).
`errorHandler` resolves the locale once and routes the Prisma and
`INTERNAL` branches through `localizedErrorMessage`, with
`errors.DUPLICATE_RECORD`, `errors.INVALID_REFERENCE`, `errors.NOT_FOUND`
and `errors.INTERNAL` in both catalogues. Codes and statuses are
unchanged, and the internal message stays generic in every language.
