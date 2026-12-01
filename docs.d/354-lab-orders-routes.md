---
file: docs/api/README.md
section: Orders (`/orders`) — `backend/src/modules/orders`
---
The legacy `/lab-orders` mount remains separate from the `/orders` module and is retained for compatibility. It is not the preferred consultation-order API.

| Method & path | Auth | Body / query | Notes |
|---|---|---|---|
| `POST /lab-orders` | admin | legacy lab-order payload (`createLabOrderSchema`) | Creates a legacy lab order (`201`). Invalid input is `400`; callers without the admin role are rejected. Prefer `POST /orders/consultations/:consultationId/lab-orders` for new orders. |
| `GET /lab-orders/:id` | authenticated patient, doctor, facility, or admin as authorised by the order | — | Returns the caller-visible legacy order. Unauthorised or unknown orders are intentionally indistinguishable (`404`). |
| `POST /lab-orders/:id/fulfill` | facility | fulfillment payload (`fulfillLabOrderSchema`) | Fulfills the order for the owning facility and records the audit event. Invalid state or ownership returns the module's typed conflict/not-found error. |
