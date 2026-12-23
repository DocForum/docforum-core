---
file: docs/api/README.md
after: "| `GET /patients/me/dependents` |"
---
| `PATCH /patients/me/dependents/:patientProfileId` | patient (active guardian) | `{ fullName?, dateOfBirth? }` | Issue #498. Corrects an active dependent's name and/or date of birth under `If-Match` optimistic concurrency (`428`/`400`/`412`). Refuses ended guardianships (`403 GUARDIANSHIP_INACTIVE`), profiles the caller does not guard (`404`), and a `dateOfBirth` that would make the dependent already of age (`400 DEPENDENT_NOT_A_MINOR`). Records a `dependent.updated` `AuditEvent` (`PatientProfile`) in the same transaction without old or new field values in metadata. |
