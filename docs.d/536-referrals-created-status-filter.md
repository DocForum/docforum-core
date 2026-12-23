---
file: docs/api/README.md
after: "| `GET /referrals/created` | doctor | — | Referrals the caller created, including ones the cascade expired (see `referringDoctorNotifiedAt`) and ones the loop guard flagged. |"
---
| `GET /referrals/created` | doctor | query: `status` (one `ReferralStatus` or a comma-separated list, optional) | Issue #536: filters to the given status(es), applied DB-side. Omitted = unfiltered (unchanged behaviour, same response shape). An unknown status value is `400`. |
