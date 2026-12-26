---
file: docs/api/README.md
after: "| `GET /facilities/eligible` | none |"
---
| `PATCH /facilities/me` | facility | `{ name?, address?, latitude?, longitude?, openingHours?, timeZone? }` | Issues #319/#520. Requires `If-Match` (ETag from `GET /facilities/me`); each successful update bumps `version`. `openingHours` is a weekly object (`monday`..`sunday` → array of `HH:MM` `{ open, close }` ranges or `"HH:MM-HH:MM"` strings; omitted days normalize to `[]`; equal open/close is rejected; close < open crosses midnight). `timeZone` is an IANA identifier; setting `openingHours` while the resulting zone is null is `400 INVALID_TIME_ZONE`; `null` clears either field. Audited with `facility.profile_updated`. |
