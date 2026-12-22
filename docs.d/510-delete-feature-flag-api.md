---
file: docs/api/README.md
after: "| `PATCH /admin/feature-flags/:key` | admin |"
---
| `DELETE /admin/feature-flags/:key` | admin | — | Deletes a retired flag row. `404 FLAG_NOT_FOUND` for an unknown key; `409 FLAG_IN_USE` for a key still referenced in code (the exported known-key list, starting with `payments.wallet_funding`). Writes `feature_flag.deleted` (`entityType: 'FeatureFlag'`) in the same transaction, invalidates the local cache, and publishes a cache-invalidation NOTIFY. |
