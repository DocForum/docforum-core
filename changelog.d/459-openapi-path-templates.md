Phase 9: the committed OpenAPI contract uses `{param}` path templates and
documents every route at its real mount ([issue #459](https://github.com/DocForum/docforum-core/issues/459)).
`backend/scripts/gen-openapi.mjs` now reads each router's prefix from its own
`app.use` in the module's `mount.ts` instead of reusing the module's first
mount, so the admin doctors, payments, feature-flag, auth and patient-audit
routers no longer publish their routes under a public prefix
(`/doctors/specialties` → `/admin/specialties`, `/me/feature-flags` →
`/admin/feature-flags`, `/payments/escrow-events` →
`/admin/payments/escrow-events`, and the same class of fix elsewhere). Every
route string is converted with `toPathTemplate` before it becomes a path key,
and the duplicate `/availability/doctors/{doctorProfileId}/slots` and
`/notifications/{id}/read` entries were merged into their richer hand-authored
forms. `backend/scripts/openapi-paths.mjs` (`assertPathTemplates`) fails
generation, naming the offending path, if a `paths` key still contains `:`; it
runs inside `npm run openapi:generate`, so the CI drift check enforces it.
Regeneration also surfaced four route stubs the old prefix rule had collapsed
onto a wrong path (`PATCH /specialties/{id}`, `POST /specialties/{id}/retire`,
`GET /symptoms`, `GET /follow-ups/mine`), and `POST /doctors` — which was
really `POST /specialties` — moved with them. Those new entries are generator
stubs, not hand-written docs. Express keys whose router is mounted elsewhere
were reconciled with the mount, not just re-spelled: `/me/feature-flags/{key}`
became `/admin/feature-flags/{key}` (the `me` router only serves `/me/flags`),
while `/patients/me/dependents/{patientProfileId}` keeps its path with a proper
template. `packages/api-client/src/types.ts` is regenerated from the contract
(#595), and the 25 routes this now documents are removed from the shrink-only
`backend/tests/unit/openapi-route-baseline.json` (#460) so the gap cannot
reopen. No schema, module or endpoint behaviour changed.
