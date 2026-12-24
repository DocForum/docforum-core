import { once } from 'node:events';
import type { Request, Response } from 'express';
import * as auditService from '../services';
import { getMyPatientProfile } from '../../patients/services';
import { HttpError } from '../../../http-error';
import { logger as rootLogger } from '../../../logger';
import { auditActor } from '../../../middleware/request-id';
import {
  auditEventsCsvQuerySchema,
  listAuditEventsQuerySchema,
  patientAccessLogQuerySchema,
  accessLogByEntityQuerySchema,
  accessLogByUserQuerySchema,
} from '../validation';

export async function listAuditEvents(req: Request, res: Response) {
  const query = listAuditEventsQuerySchema.parse(req.query);
  const page = await auditService.listAuditEvents(query);
  res.status(200).json(page);
}

/** Admin CSV export of the audit trail (issue #512). Streamed in keyset
 * pages with backpressure; headers go out only after the query validates. */
export async function exportAuditEventsCsv(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const filters = auditEventsCsvQuerySchema.parse(req.query);
  const chunks = auditService.auditEventsCsvChunks(filters);
  const dated = new Date().toISOString().slice(0, 10);

  res.status(200);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="audit-events-${dated}.csv"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  try {
    for await (const chunk of chunks) {
      if (res.destroyed) break;
      if (!res.write(chunk)) await once(res, 'drain');
    }
    // Record after streaming so the export's own event is not in its CSV.
    await auditService.recordAuditCsvExport(auditActor(req), filters);
    res.end();
  } catch (err) {
    // Headers are already sent, so the JSON error envelope is impossible.
    // Abort the connection: a truncated export must not look complete.
    (req.log ?? rootLogger).error({ err }, 'Audit events CSV export failed mid-stream');
    res.destroy();
  }
}

// --- PHI read-access logging (Phase 8, issue #45) ---------------------------

/** Admin: who accessed a specific kind of record (optionally a specific
 * one). Viewer ids are kept — admins need attribution for incident
 * response; the patient-facing endpoint is the one that strips PII. */
export async function listAccessLogsByEntity(req: Request, res: Response) {
  const query = accessLogByEntityQuerySchema.parse(req.query);
  const logs = await auditService.listAccessForEntity(query);
  res.status(200).json({ items: logs });
}

/** Admin: what a specific user accessed. */
export async function listAccessLogsByUser(req: Request, res: Response) {
  const query = accessLogByUserQuerySchema.parse(req.query);
  const logs = await auditService.listAccessForUser(query);
  res.status(200).json({ items: logs });
}

/** Admin: cumulative write-failure count + retention config (alerting). */
export async function accessLogStats(_req: Request, res: Response) {
  res.status(200).json(auditService.getAccessLogStats());
}

/** Patient: who viewed MY records. The profile id is resolved server-side
 * from the authenticated user — never read from the request — so a caller
 * can only ever see their own log. */
export async function myAccessLog(req: Request, res: Response) {
  const query = patientAccessLogQuerySchema.parse(req.query);
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const profile = await getMyPatientProfile(req.user.id);
  const logs = await auditService.getAccessForPatient(profile.id, query.limit);
  res.status(200).json({ items: logs });
}
