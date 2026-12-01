---
file: docs/api/README.md
section: Admin account directory (Phase 8, issue #275)
---
| `GET /admin/overview` | admin | — | Returns queue counts and oldest-item ages for operational triage. |
| `PATCH /admin/users/:id/deactivate` | admin | — | Soft-deactivates an account without deleting clinical or payment records. Refuses to deactivate the last active admin (`409 LAST_ACTIVE_ADMIN`). |
| `PATCH /admin/users/:id/reactivate` | admin | — | Re-enables a previously deactivated account. Unknown or already-active accounts return the module's normal not-found/conflict errors. |
