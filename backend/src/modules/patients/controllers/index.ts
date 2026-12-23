import type { Request, Response } from 'express';
import { once } from 'node:events';
import * as patientsService from '../services';
import {
  createDependentSchema,
  deleteAccountSchema,
  updateDependentSchema,
  updatePatientProfileSchema,
} from '../validation';
import { HttpError } from '../../../http-error';
import { auditActor } from '../../../middleware/request-id';
import { getParam } from '../../../request-params';
import { LoginThrottledError } from '../../auth/services';
import { expectedVersion, setVersionEtag } from '../../../middleware/optimistic-concurrency';

// Phase 2, issue #272: patient profile read/update with optimistic concurrency.
export async function getMe(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const profile = await patientsService.getMyPatientProfile(req.user.id);
  setVersionEtag(res, profile.version);
  res.status(200).json(profile);
}

export async function updateMe(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const input = updatePatientProfileSchema.parse(req.body);
  const profile = await patientsService.updateMyPatientProfile(req.user.id, expectedVersion(req), input);
  setVersionEtag(res, profile.version);
  res.status(200).json(profile);
}

// Phase 8, issue #40 — right of access. The subject is always `req.user`;
// no route here accepts a patient id.

export async function requestExport(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const { export: view } = await patientsService.requestMyExport(req.user.id);
  res.set('Location', `/patients/me/export/${view.id}`);
  // 202 for a new job and for an already-running one alike: either way the
  // client polls the returned id.
  res.status(202).json(view);
}

export async function getExport(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const view = await patientsService.getMyExport(req.user.id, getParam(req, 'exportId'));
  res.status(200).json(view);
}

/** Streams the stored bundle chunk by chunk, honouring backpressure, so a
 * large export never sits in memory whole. */
export async function downloadExport(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const download = await patientsService.openMyExportDownload(req.user.id, getParam(req, 'exportId'));

  res.status(200);
  res.set({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(download.sizeBytes),
    'Content-Disposition': `attachment; filename="${download.filename}"`,
    'Cache-Control': 'no-store',
    // Issue #370: `Digest` in the RFC 3230 shape `sha-256=<hex>`. Legacy
    // exports without a stored checksum omit the header rather than guess.
    ...(download.sha256 ? { Digest: `sha-256=${download.sha256}` } : {}),
  });

  try {
    for await (const chunk of download.chunks()) {
      if (res.destroyed) return;
      // Wait for the socket to drain, or give up if the client went away.
      if (!res.write(chunk)) await Promise.race([once(res, 'drain'), once(res, 'close')]);
    }
    res.end();
  } catch (err) {
    // Headers are already sent, so there's no error envelope to send: cut
    // the connection rather than end a truncated document cleanly.
    res.destroy(err instanceof Error ? err : new Error('EXPORT_STREAM_FAILED'));
  }
}

/** Phase 8, issue #41 — account deletion (docs/adr/0010). 204 whether this
 * call anonymised the account or it was already deleted (idempotent). */
export async function deleteMe(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const { password } = deleteAccountSchema.parse(req.body ?? {});
  try {
    await patientsService.deleteMyAccount(req.user.id, password, req.ip);
  } catch (err) {
    // Password re-confirmation shares the login throttle (issue #35).
    if (err instanceof LoginThrottledError) res.set('Retry-After', String(err.retryAfterSeconds));
    throw err;
  }
  res.status(204).send();
}

// Phase 8, issue #42 (docs/adr/0011). The guardian is always `req.user`.

export async function createDependent(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const input = createDependentSchema.parse(req.body ?? {});
  const dependent = await patientsService.createMyDependent(req.user.id, input);
  setVersionEtag(res, 1);
  res.status(201).json(dependent);
}

export async function listDependents(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  res.status(200).json(await patientsService.listMyDependents(req.user.id));
}

export async function updateDependent(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const input = updateDependentSchema.parse(req.body ?? {});
  const dependent = await patientsService.updateMyDependent(
    auditActor(req),
    getParam(req, 'patientProfileId'),
    expectedVersion(req),
    input,
  );
  setVersionEtag(res, dependent.version);
  res.status(200).json(dependent);
}

export async function deleteDependent(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  await patientsService.deleteMyDependent(auditActor(req), getParam(req, 'patientProfileId'));
  res.status(204).send();
}
