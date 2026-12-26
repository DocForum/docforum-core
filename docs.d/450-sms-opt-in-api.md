---
file: docs/api/README.md
after: "| `POST /notifications/read-all` |"
---
| `POST /notifications/sms/opt-in` | any authenticated user | — | Opts the caller's current phone number in to SMS. `400 SMS_PHONE_REQUIRED` if no number is set. |
| `POST /notifications/sms/opt-out` | any authenticated user | — | Opts the caller's current phone number out of SMS. `400 SMS_PHONE_REQUIRED` if no number is set. |
