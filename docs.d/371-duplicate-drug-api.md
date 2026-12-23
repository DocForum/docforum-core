---
file: docs/api/README.md
section: Orders (`/orders`) — `backend/src/modules/orders`
---
Issue #371: `POST /orders/consultations/:consultationId/prescriptions` rejects a
prescription that lists the same drug twice — same `medicationId`, or the same
trimmed, case-insensitive `drugName`, at any dosage — with `400
PRESCRIPTION_DUPLICATE_DRUG` naming the duplicate. Corrections
(`supersedesPrescriptionId`) follow the same rule.
