---
file: docs/api/README.md
after: "| `POST /facilities` | admin |"
---
| `GET /facilities/me` | facility | — | The caller's own full `FacilityProfile`, with a `version` `ETag` (issue #319, ARCHITECTURE.md §5.4 optimistic concurrency). |
| `PATCH /facilities/me` | facility | `If-Match` required; body: any of `name`, `address`, `latitude`+`longitude` (together only), `openingHours`, `timeZone`, `contactPhone` (issue #522 — the facility's public business phone, E.164, `null` clears it), `stepFreeAccess`, `accessibleToilet`, `accessibleParking`, `hearingLoop` (issue #521 — each `true`\|`false`\|`null`; `null` is "unknown" and independent of the other three) | Conditional update (issue #319). At least one field required; `type`/`userId` are immutable. `428` missing `If-Match`, `400` malformed, `412` stale. Writes a `facility.profile_updated` `AuditEvent` naming only the changed field keys. |
