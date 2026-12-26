---
file: docs/api/README.md
after: "| `GET /patients/me/dependents` |"
---
| `DELETE /patients/me/dependents/:patientProfileId` | patient (active guardian) | — | Issue #499. Deletes an empty dependent profile and its `Guardianship` in one transaction (`204 No Content`) when no retention hold reports records (`409 DEPENDENT_HAS_RECORDS`). Any `ON DELETE RESTRICT` FK refusal falls back to the same `409`. Refuses ended guardianships (`403 GUARDIANSHIP_INACTIVE`) and unowned profiles (`404`). Records a `dependent.deleted` `AuditEvent` (`PatientProfile`) in the same transaction. |
