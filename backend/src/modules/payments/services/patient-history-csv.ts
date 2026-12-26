// CSV export of a patient's own payment history (issue #527). Same owner
// scope and same filters (`status`, `from`, `to`) as GET /payments/mine, and
// the same streaming/`Content-Disposition` pattern as the facility ledger
// CSV (./ledger-csv.ts) — a page at a time, never buffered.
//
// No clinical detail goes on this row: the order link is a type + id pair
// (`prescription`/`lab_order`), not a drug name or diagnosis.
import type { PaymentIntent, PaymentIntentStatus } from '@prisma/client';
import { config } from '../../../config';
import { csvRow, formatSmallestUnit } from '../../../utils/csv';
import * as paymentsRepo from '../repositories';

export const PATIENT_HISTORY_CSV_PAGE_SIZE = 500;

export const PATIENT_HISTORY_CSV_HEADER = [
  'date',
  'status',
  'amount',
  'asset',
  'order_type',
  'order_id',
  'facility_name',
  'transaction_hash',
] as const;

export interface PatientHistoryCsvFilters {
  status?: PaymentIntentStatus;
  from?: Date;
  to?: Date;
}

function decimalsFor(assetCode: string): number | undefined {
  return config.payments.assets.find((asset) => asset.code === assetCode)?.decimals;
}

type PatientHistoryRow = PaymentIntent & { facility: { name: string } };

function patientHistoryCsvLine(payment: PatientHistoryRow): string {
  const decimals = decimalsFor(payment.assetCode);
  return csvRow([
    payment.createdAt.toISOString(),
    payment.status,
    // An asset no longer in this environment's allowlist has no known
    // scale; leave the decimal column empty rather than guess one.
    decimals === undefined ? null : formatSmallestUnit(payment.amount, decimals),
    payment.assetCode,
    payment.prescriptionId ? 'prescription' : 'lab_order',
    payment.prescriptionId ?? payment.labOrderId,
    payment.facility.name,
    payment.stellarTxHash,
  ]);
}

/** Yields the header, then one CSV chunk per page of the patient's own
 * payment rows. The caller has already resolved (and therefore authorised)
 * `patientProfileId`. */
export async function* patientHistoryCsvChunks(
  patientProfileId: string,
  filters: PatientHistoryCsvFilters,
  pageSize = PATIENT_HISTORY_CSV_PAGE_SIZE,
): AsyncGenerator<string> {
  yield csvRow(PATIENT_HISTORY_CSV_HEADER);
  let before: { createdAt: Date; id: string } | undefined;
  for (;;) {
    const rows = await paymentsRepo.findPatientPaymentHistoryPageWithFacility(patientProfileId, {
      status: filters.status,
      from: filters.from,
      to: filters.to,
      before,
      take: pageSize,
    });
    if (rows.length === 0) return;
    yield rows.map(patientHistoryCsvLine).join('');
    if (rows.length < pageSize) return;
    const last = rows[rows.length - 1]!;
    before = { createdAt: last.createdAt, id: last.id };
  }
}
