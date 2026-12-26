---
file: docs/api/README.md
after: "| `POST /availability/doctors/:doctorProfileId/slots/generate` | doctor (self only) |"
---
| `POST /availability/doctors/:doctorProfileId/slots/generate-batch` | doctor (self only) | `{ dates: string[], startHour, endHour, slotLengthMinutes }` | Issue #493: the same single-day window applied to up to 31 unique `YYYY-MM-DD` dates. A date in the past or beyond the generation horizon is `400` for the whole request. A date covered by a closure, or overlapping an existing slot, is skipped and reported per date rather than failing the batch. Returns `{ results: [{ date, created, skippedOverlapping, skippedClosed, skipped }] }`. The slots actually created are inserted in one transaction.
