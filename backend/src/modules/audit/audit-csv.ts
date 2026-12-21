// CSV export of the audit trail (issue #512).
//
// Same filters and ordering as GET /admin/audit-events, but streamed in
// keyset pages through the same repository query, so memory stays flat even
// for a full 92-day range. `metadata` is deliberately omitted from the CSV:
// compliance needs the transition trail, and metadata is best-effort context
// (the JSON endpoint still returns it). Every cell goes through csvRow for
// RFC 4180 quoting and spreadsheet formula-injection protection.
import type { AuditEvent } from '@prisma/client';
import { csvRow } from '../../utils/csv';
import * as auditRepo from './repositories';

export const AUDIT_CSV_PAGE_SIZE = 500;

export const AUDIT_CSV_HEADER = [
  'occurredAt',
  'entityType',
  'entityId',
  'action',
  'fromState',
  'toState',
  'actorUserId',
  'actorRole',
  'requestId',
] as const;

export interface AuditCsvFilters {
  entityType?: string;
  entityId?: string;
  actorUserId?: string;
  from: Date;
  to: Date;
}

function auditCsvLine(event: AuditEvent): string {
  return csvRow([
    event.createdAt.toISOString(),
    event.entityType,
    event.entityId,
    event.action,
    event.fromState,
    event.toState,
    event.actorUserId,
    event.actorRole,
    event.requestId,
  ]);
}

/** Yields the header, then one CSV chunk per keyset page of audit rows. The
 * caller has already parsed/validated the filters and checked admin access. */
export async function* auditEventsCsvChunks(
  filters: AuditCsvFilters,
  pageSize = AUDIT_CSV_PAGE_SIZE,
): AsyncGenerator<string> {
  yield csvRow(AUDIT_CSV_HEADER);
  let before: { createdAt: Date; id: string } | undefined;
  for (;;) {
    const rows = await auditRepo.findAuditEvents({
      entityType: filters.entityType,
      entityId: filters.entityId,
      actorUserId: filters.actorUserId,
      from: filters.from,
      to: filters.to,
      before,
      take: pageSize,
    });
    if (rows.length === 0) return;
    yield rows.map(auditCsvLine).join('');
    if (rows.length < pageSize) return;
    const last = rows[rows.length - 1]!;
    before = { createdAt: last.createdAt, id: last.id };
  }
}
