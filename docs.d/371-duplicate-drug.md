---
file: ARCHITECTURE.md
section: 4.5 Prescriptions (versioned, append-only)
---
Issue #371: a prescription may list each drug only once, whatever its dosage,
frequency or duration. Duplicate detection is on the `medication_id` when the
item is catalog-linked and on the trimmed, case-insensitive `drug_name`
otherwise; a catalog display name that matches an unlisted item is caught in
the issuance service after resolution. Duplicates are rejected with `400
PRESCRIPTION_DUPLICATE_DRUG` naming the drug; corrections follow the same rule.
Different dosages of the same drug are not allowed as separate lines — use a
single line with the regimen text, or issue a correction.
