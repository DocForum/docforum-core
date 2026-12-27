---
file: docs/api/README.md
section: Facilities (/facilities) — backend/src/modules/facilities
---
| `GET /admin/facilities` | admin | query: `type?` (`lab`\|`pharmacy`), `capabilityType?` (`lab_test`\|`medication_dispense`), `detail?`, `q?` (name, case-insensitive), `hasLocation?`, `active?`, `limit?` (1–200, default 50), `cursor?` | Admin-only facility directory (issue #524). Keyset-paged on `(createdAt DESC, id DESC)`. Returns `{ facilities: [{ id, name, type, address, hasLocation, capabilities, createdAt, deactivated }], nextCursor }`. Deactivation is resolved through the users module's own batch service call, never by reading `User` from this module directly. |
