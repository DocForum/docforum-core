---
file: ARCHITECTURE.md
after: "time_zone (IANA identifier used when interpreting the doctor's availability)"
---
  languages (text[], default '{}' — issue #496; BCP 47/ISO 639-1 primary
    subtags the doctor consults in, lowercase and deduped on write. An empty
    array means "unknown", not "no languages" — GET /doctors?language= never
    matches it. GIN index DoctorProfile_languages_gin_idx backs the filter.)
