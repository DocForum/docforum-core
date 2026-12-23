Phase 5: admin directory of facilities with search and filters
([issue #524](https://github.com/DocForum/docforum-core/issues/524)).
New admin-only `GET /admin/facilities`, mounted alongside the users and
flags modules' own `/admin` routers. Filters: `type`, `capabilityType`,
`detail`, `q` (case-insensitive name search), `hasLocation`, `active`;
keyset pagination like the other admin lists. Returns id, name, type,
address, `hasLocation`, capability summaries, `createdAt` and `deactivated`.
Deactivation is resolved through a new batch call,
`usersService.getAccountStatusesByIds`, never by reading `User` from the
facilities module's own repository (module-boundary rule).
