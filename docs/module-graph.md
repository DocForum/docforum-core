# Module dependency graph

Generated from `backend/scripts/check-module-boundaries.mjs --graph` — do
not hand-edit. Regenerate with `npm run docs:module-graph` in `backend/`.

Each edge is a module importing another module's `services/` — the only
sanctioned cross-module seam (AGENTS.md hard rule 4). An edge drawn with a
thick arrow is part of a cycle, listed below the diagram; a cycle is
surfaced here for visibility and does not fail this check.

```mermaid
flowchart LR
    appointments["appointments"]
    audit["audit"]
    auth["auth"]
    availability["availability"]
    consultations["consultations"]
    doctors["doctors"]
    facilities["facilities"]
    flags["flags"]
    intake["intake"]
    lab-orders["lab-orders"]
    lab-tests["lab-tests"]
    medications["medications"]
    notifications["notifications"]
    orders["orders"]
    patients["patients"]
    payments["payments"]
    pharmacy-orders["pharmacy-orders"]
    prescriptions["prescriptions"]
    referrals["referrals"]
    users["users"]
    appointments --> audit
    appointments --> availability
    appointments --> doctors
    appointments --> patients
    appointments ==> referrals
    auth --> audit
    availability --> audit
    availability ==> doctors
    availability --> facilities
    consultations --> appointments
    consultations --> audit
    consultations --> doctors
    consultations --> patients
    consultations --> referrals
    doctors --> audit
    doctors ==> availability
    facilities --> audit
    flags --> audit
    intake --> audit
    intake --> patients
    lab-orders --> facilities
    lab-orders --> patients
    lab-orders --> payments
    lab-orders ==> pharmacy-orders
    lab-tests --> audit
    medications --> audit
    orders --> appointments
    orders --> audit
    orders --> consultations
    orders --> doctors
    orders --> facilities
    orders --> medications
    orders --> notifications
    orders --> patients
    orders --> payments
    orders --> pharmacy-orders
    patients --> audit
    patients --> auth
    payments --> audit
    payments --> flags
    payments --> notifications
    pharmacy-orders --> audit
    pharmacy-orders --> doctors
    pharmacy-orders --> facilities
    pharmacy-orders ==> lab-orders
    pharmacy-orders --> patients
    pharmacy-orders ==> prescriptions
    prescriptions --> payments
    prescriptions ==> pharmacy-orders
    referrals ==> appointments
    referrals --> audit
    referrals --> doctors
    referrals --> intake
    referrals --> notifications
    referrals --> patients
    users --> audit
```

## Cycles

- availability -> doctors -> availability
- appointments -> referrals -> appointments
- pharmacy-orders -> prescriptions -> pharmacy-orders
- lab-orders -> pharmacy-orders -> lab-orders
