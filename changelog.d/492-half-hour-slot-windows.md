---
file: ARCHITECTURE.md
section: 4.2 Availability & Appointments
---
HH:MM slot generation (issue #492): The `generateSlotsSchema` now accepts `startTime`/`endTime` as `HH:MM` strings (minutes a multiple of 5) alongside the existing `startHour`/`endHour` whole-hour fields. Bodies sending both forms are rejected. The slot-generation service works in minutes internally, preserving the DST handling from issue #54. The DB-level overlap exclusion constraint (issue #287) remains the final guard; no app-level replacement. Backward compatible: existing `startHour`/`endHour` requests produce identical slot outputs.