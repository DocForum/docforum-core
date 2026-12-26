---
file: docs/api/README.md
after: "| `POST /consultations/:consultationId/messages` |"
---
| `GET /consultations/attachments/quota` | any authenticated caller | — | Issue #497. Returns `{ usedBytes, limitBytes, maxBytesPerFile, maxFilesPerMessage }` for the caller's own consultation attachment uploads (`CONSULTATION_ATTACHMENT_QUOTA_BYTES`, `CONSULTATION_ATTACHMENT_MAX_BYTES`, `CONSULTATION_ATTACHMENT_MAX_PER_MESSAGE`). |
