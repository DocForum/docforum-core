---
file: docs/api/README.md
section: Medications (/medications) — backend/src/modules/medications
---
## Prescriptions (`/prescriptions`) — `backend/src/modules/prescriptions`

| Method & path | Auth | Notes |
|---|---|---|
| `GET /prescriptions/:id` | access token | Detail read, issue #314. RBAC is checked inside the service: the prescribing doctor, the owning patient, the routed facility, and admins may read; everyone else gets the same `404` as an unknown id. Successful reads are recorded in the PHI access log. |
