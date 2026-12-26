import { z } from 'zod';
// @ts-expect-error TS1479: @stellar/stellar-sdk types are ESM-only but CJS runtime exports are present
import { StrKey } from '@stellar/stellar-sdk';

// Issue #78 — the typed-in address body is GONE. strictObject: a
// client that still sends `stellarPublicKey` (or anything else) is a
// loud 400, never a silently-ignored field, so nobody can believe they
// linked an address the server never saw. The only accepted input is
// the signed SEP-10 challenge; the address comes from verifying it.
export const walletLinkSchema = z.strictObject({
  // base64 TransactionEnvelope XDR of the wallet-signed SEP-10 challenge
  // (issue #77), issued to the authenticated caller for the account
  // being linked.
  transaction: z.string().min(1),
});

// Checksum-accurate StrKey Ed25519 public key validation (issue #26).
export const stellarPublicKeySchema = z
  .string()
  .refine((key) => StrKey.isValidEd25519PublicKey(key), {
    message: 'account must be a valid Stellar public key (starts with G, 56 chars).',
  });

// SEP-10 (issue #77, #26). Validates that the account query parameter is a valid
// Ed25519 public key with a correct checksum.
export const sep10ChallengeQuerySchema = z.object({
  account: stellarPublicKeySchema,
});

export const sep10VerifySchema = z.object({
  // base64 TransactionEnvelope XDR of the wallet-signed challenge.
  transaction: z.string().min(1),
});


export const createPaymentIntentSchema = z.object({
  orderType: z.enum(['prescription', 'lab_order']),
  // Opaque — see schema.prisma comment. Not validated against a real
  // Prescription/LabOrder record yet (Phase 4 doesn't exist).
  orderId: z.string().min(1),
  patientProfileId: z.string().min(1),
  facilityId: z.string().min(1),
  // Stroops (native XLM's smallest unit), matching
  // @docforum/escrow-sdk's bigint amount exactly. Sent as a string over
  // JSON (a raw number can't safely carry bigint precision) and parsed
  // here.
  amountStroops: z
    .string()
    .regex(/^[1-9][0-9]*$/, 'amountStroops must be a positive integer string.')
    .transform((value) => BigInt(value)),
});

const isoDateString = z
  .string()
  .refine((value) => !Number.isNaN(new Date(value).getTime()) && /^\d{4}-\d{2}-\d{2}/.test(value), {
    message: 'must be an ISO-8601 date or date-time',
  });

const isoDate = isoDateString.transform((value) => new Date(value));

const inclusiveEndDate = isoDateString.transform((value) => {
  const date = new Date(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) date.setUTCHours(23, 59, 59, 999);
  return date;
});

export const paymentHistoryQuerySchema = z
  .object({
    status: z.enum(['created', 'funding', 'escrowed', 'released', 'refunded', 'failed']).optional(),
    from: isoDate.optional(),
    to: inclusiveEndDate.optional(),
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict()
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: '`from` must not be after `to`.',
  });

// Issue #325: admin list of all payment intents with extra filters.
export const adminIntentListQuerySchema = z
  .object({
    status: z
      .enum(['created', 'funding', 'awaiting_signature', 'submitting', 'escrowed', 'released', 'refunded', 'failed'])
      .optional(),
    assetCode: z.string().min(1).max(20).optional(),
    facilityId: z.string().min(1).optional(),
    patientProfileId: z.string().min(1).optional(),
    from: isoDate.optional(),
    to: inclusiveEndDate.optional(),
    cursor: z.string().min(1).max(512).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict()
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: '`from` must not be after `to`.',
  });

/** GET /payments/facility/ledger.csv (issue #329): the ledger's filters
 * without pagination — the CSV streams every matching row. */
export const ledgerCsvQuerySchema = z
  .object({
    status: z.enum(['created', 'funding', 'escrowed', 'released', 'refunded', 'failed']).optional(),
    from: isoDate.optional(),
    to: inclusiveEndDate.optional(),
  })
  .strict()
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: '`from` must not be after `to`.',
  });

/** GET /payments/mine.csv (issue #527): the same filters as GET
 * /payments/mine, minus pagination — the CSV streams every matching row. */
export const myPaymentHistoryCsvQuerySchema = z
  .object({
    status: z.enum(['created', 'funding', 'escrowed', 'released', 'refunded', 'failed']).optional(),
    from: isoDate.optional(),
    to: inclusiveEndDate.optional(),
  })
  .strict()
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: '`from` must not be after `to`.',
  });

/** A ledger-summary range may span at most 24 UTC calendar months (issue #528). */
export const MAX_LEDGER_SUMMARY_MONTHS = 24;

const utcMonthIndex = (date: Date) => date.getUTCFullYear() * 12 + date.getUTCMonth();

/** GET /payments/facility/ledger/summary (issue #528). Both bounds are
 * optional: `to` defaults to now, and `from` defaults to the start of the
 * UTC month 11 months before `to` (a rolling 12-month window). */
export const ledgerSummaryQuerySchema = z
  .object({
    from: isoDate.optional(),
    to: inclusiveEndDate.optional(),
  })
  .strict()
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: '`from` must not be after `to`.',
  })
  .transform((query) => {
    const to = query.to ?? new Date();
    const from =
      query.from ?? new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() - 11, 1, 0, 0, 0, 0));
    return { from, to };
  })
  .refine((range) => utcMonthIndex(range.to) - utcMonthIndex(range.from) + 1 <= MAX_LEDGER_SUMMARY_MONTHS, {
    message: `range must not exceed ${MAX_LEDGER_SUMMARY_MONTHS} months.`,
  });
