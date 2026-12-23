---
file: ARCHITECTURE.md
section: 4.1 User / Role model
---
**Issue #526 — facility name search.** `FacilityProfile.name` gets a trigram
GIN index (`FacilityProfile_name_trgm_idx`, `name gin_trgm_ops`), the same
pattern as `User_email_prefix_idx` above and `DoctorProfile.fullName` /
`Medication.genericName`. It backs `GET /facilities/eligible?q=` (case-
insensitive substring match, 2–100 chars, `%`/`_` escaped under `ILIKE ...
ESCAPE '\'`). No new column — index only; `pg_trgm` is already enabled by the
doctor-discovery migration.
