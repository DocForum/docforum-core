# Testing guide

How to run and debug the backend test suites. Run every command from
`backend/`.

## Suites and npm scripts

| Suite | Directory | Command | Needs a database? |
|---|---|---|---|
| Unit | `tests/unit/` | `npm test` | No |
| Integration | `tests/integration/` | `npm run test:integration` | No — each file starts its own embedded Postgres |
| Property | `tests/unit/*.property.test.ts` | `npm run test:properties` | No |
| Testnet (payments) | `tests/testnet-integration/` | `npm run test:integration:payments-testnet` | Embedded Postgres **and** live Stellar testnet |
| Coverage (unit + integration) | both | `npm run test:coverage` | Embedded Postgres |
| Everything | all | `npm run test:all` | Embedded Postgres + testnet credentials |

- **Unit** tests are fast and self-contained. They use
  `tests/factories/index.ts` for Prisma input objects, but most never touch
  the database.
- **Integration** tests start a real throwaway PostgreSQL with
  `embedded-postgres` (a prebuilt binary — no Docker, no local Postgres).
  `vitest.config.mts` aliases `embedded-postgres` to
  `tests/helpers/restricted-embedded-postgres.mts` so the test connects as a
  non-superuser owner, like a managed host, and row-level security is not
  skipped (ADR 0014). Each file applies the migrations with
  `prisma migrate deploy` before importing the app.
- **Property** tests use `fast-check` with a fixed seed by default
  (`PROPERTY_TEST_SEED=424242`, `PROPERTY_TEST_RUNS=300`). They live under
  `tests/unit/`, so `npm test` also runs them; `npm run test:properties` runs
  only the three property files. Override the env vars to explore more inputs.
- **Testnet** tests call the real `@docforum/escrow-sdk` against Stellar
  testnet. They are kept out of `tests/integration/` on purpose (see the
  file's header) and do not run in CI. They need
  `PLATFORM_PAYER_SECRET`, `PLATFORM_RELEASER_SECRET`, `ESCROW_CONTRACT_ID`
  and `ESCROW_TOKEN_ID` in `.env`, with the payer identity funded on testnet.
  The USDC funding case is opt-in with `PAYMENT_TESTNET_USDC=true`.
- `npm run test:coverage` runs unit and integration in one vitest process so
  the per-module coverage floors in `vitest.config.mts` are measured on the
  merged map. Coverage on `tests/unit` alone will fail those floors by design.

## Ports

Unit and property tests do not open a port.

Each integration file picks its own fixed PostgreSQL port near the top of the
file (`const PORT = 54xx;`). The first suites claimed:

- `booking.test.mts` — **5433** (override with `TEST_POSTGRES_PORT`)
- `testnet-integration/payments.test.mts` — **5435**
- `csrf.test.mts` — **5437**
- most other integration files — **5438–5505**

Several files reuse the same number (`5438` in `access-control` and
`fulfillment`, `5460` in `doctors-discovery` and `facility-queue`, and others).
The port in the file is authoritative. If two files that share a port run at
the same time, one fails to bind — run them one after the other (or give a new
file an unused port).

Two scripts also start embedded Postgres: `scripts/gen-migration.mjs` uses
**5434** and `scripts/check-migration-drift.mjs` uses **5439**.

Vitest's `DATABASE_URL` test env defaults to
`postgresql://docforum:docforum@localhost:5433/docforum_test`; override it with
`DATABASE_URL_TEST` if your local port 5433 is taken.

## Running one file or one test

```bash
# one file
npx vitest run tests/integration/booking.test.mts

# one test in a file (substring match on the test name)
npx vitest run tests/integration/orders-issuance.test.mts -t "duplicate drug"

# one unit test with verbose output
npx vitest run tests/unit/orders.test.ts -t "prescriptionSchema" --reporter=verbose
```

`npm run test:integration -- tests/integration/booking.test.mts` also works,
but the direct `npx vitest run …` form is shorter and avoids re-reading the
npm script.

## Debugging a failing integration test

1. **Read the first error, not the cascade.** Integration `beforeAll` hooks
   start Postgres, run migrations, import the app and seed actors. A failure
   there skips every test in the file with a timeout-looking message. Run
   with `--reporter=verbose` to see where it stopped.
2. **Set env vars before importing the app.** `src/config` and the Prisma
   client read `process.env` at import time, so a test must set
   `DATABASE_URL` and any other env var in `beforeAll` before the dynamic
   `await import('../../src/app.js')`. Static top-level imports of the app
   will read the defaults and connect to the wrong place.
3. **Temporary data directory.** Each file creates its own cluster directory
   under `os.tmpdir()` with a `docforum-*-pg-` prefix. Most files remove it in
   `afterAll` with `fs.rmSync(dataDir, { recursive: true, force: true })`.
   While a test is running you can inspect it: on Linux it is usually under
   `/tmp`, on macOS under `$TMPDIR` (run
   `node -e "console.log(require('os').tmpdir())"` to print the path).
4. **Inspect the database after a failure.** Comment out the `pg.stop()` in
   `afterAll`, or connect to `postgresql://docforum:docforum@localhost:<PORT>/<db>`
   with `psql` while the test is paused. Do not commit the change.
5. **Booking and order tests rely on time.** Helpers such as
   `tests/integration/helpers/fixtures.mjs` move slots into the past so the
   appointment can be completed — do not replace that with sleeps.

## Cleaning up stale embedded clusters

A run killed with Ctrl-C or a crash mid-test can leave a Postgres process
holding its port and its `docforum-*-pg-*` temp directory behind. Symptoms:
`address already in use`, `could not bind`, or a test hanging while starting
Postgres.

```bash
# 1. Find the temp directories (Linux: /tmp, macOS: $TMPDIR)
ls "$(node -e "console.log(require('os').tmpdir())")" | grep docforum

# 2. Find what is listening on the port from the error
lsof -nP -iTCP:5442 -sTCP:LISTEN      # macOS and Linux with lsof
ss -ltnp | grep 5442                  # Linux without lsof

# 3. Find leftover postgres processes started from a docforum temp dir
pgrep -fl docforum

# 4. Stop only those processes, then delete their temp directories
kill <pid>
rm -rf "$(node -e "console.log(require('os').tmpdir())")"/docforum-*-pg-*
```

Check you are killing the postgres whose command line points at a
`docforum-…` directory before you run `kill`; do not kill an unrelated local
Postgres. Restarting the test after cleanup starts a fresh cluster; the
`persistent: false` option has already told `embedded-postgres` to clean up a
normal exit.

## Using the factories

`tests/factories/index.ts` exports functions that return plain Prisma
`*UncheckedCreateInput` objects with sensible defaults and unique emails or
names, so a test only supplies the fields it cares about:

```ts
import { prisma } from '../../src/db/prisma-client';
import {
  userFactory,
  patientProfileFactory,
  doctorProfileFactory,
  facilityProfileFactory,
  availabilitySlotFactory,
} from '../factories';

const user = await prisma.user.create({ data: userFactory({ role: 'patient', emailVerifiedAt: new Date() }) });
const patient = await prisma.patientProfile.create({ data: patientProfileFactory(user.id) });

const doctorUser = await prisma.user.create({ data: userFactory({ role: 'doctor' }) });
const doctor = await prisma.doctorProfile.create({ data: doctorProfileFactory(doctorUser.id, { verificationStatus: 'verified' }) });

const facilityUser = await prisma.user.create({ data: userFactory({ role: 'facility' }) });
const facility = await prisma.facilityProfile.create({ data: facilityProfileFactory(facilityUser.id, { type: 'pharmacy' }) });

const slot = await prisma.availabilitySlot.create({ data: availabilitySlotFactory(doctor.id) });
```

Available factories: `userFactory`, `patientProfileFactory`,
`doctorProfileFactory`, `facilityProfileFactory`, `specialtyFactory`,
`doctorSpecialtyFactory`, `facilityCapabilityFactory`,
`availabilitySlotFactory`, `referralFactory`, `appointmentFactory`,
`paymentIntentFactory`, `walletLinkFactory`. Every factory takes a `Partial<…>`
overrides object as its last argument; the required foreign keys and the fields
with no database default (for example `DoctorProfile.timeZone`) are filled in
for you.

For order/payment tests, `tests/integration/order-fixtures.mts` builds a
consultation, order and payment intent in one call (`createOrderFixture`,
`createPaymentIntentForFixture`), and
`tests/integration/helpers/fixtures.mjs` has helpers for moving slots in time
(`shiftSlotToPast`).

## Adding an integration test

1. Pick an unused port (`const PORT = 55xx;`) and a unique temp prefix
   (`docforum-<name>-pg-`).
2. Copy the `beforeAll` / `afterAll` shape from a nearby file: initialise,
   start, create database, run `prisma migrate deploy`, set env vars, then
   dynamically import the app and the Prisma client.
3. Stop `pg` and remove `dataDir` in `afterAll`.
4. Run `npx vitest run tests/integration/<your-file>.test.mts` before opening
   the PR, then `npm run typecheck && npm run test:all && npm run build` (see
   `CONTRIBUTING.md`).
