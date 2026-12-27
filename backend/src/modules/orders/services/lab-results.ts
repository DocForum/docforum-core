// Lab result attachment (Phase 5, issue #16 — docs/adr/0018).
//
// A facility attaches the result file for a lab order assigned to it; the
// file goes to object storage and a `LabResult` row records its opaque key.
// The `LabOrder` itself is never updated (hard rule 1), and neither is its
// status or FulfillmentRecord (hard rule 5 — the `fulfilled` transition is
// issue #15's facility-confirmed path, not this one).
//
// Reading the file back is restricted the way consultation notes are (PRD §7):
// the patient, the ordering doctor, and the fulfilling facility for this
// specific order — plus an active guardian reading a dependent's result via
// `patientProfileId` (issue #305). Anyone else gets the same 404 as a missing
// order, so ids can't be probed.
import { randomUUID } from 'node:crypto';
import type { LabResultAbnormality, Role } from '@prisma/client';
import { config } from '../../../config';
import { prisma } from '../../../db/prisma-client';
import { HttpError } from '../../../http-error';
import { getObjectStorage } from '../../../utils/object-storage';
import { getFileScanner } from '../../../utils/file-scanner';
import { publish } from '../../../events';
import * as auditService from '../../audit/services';
import * as doctorsService from '../../doctors/services';
import * as facilitiesService from '../../facilities/services';
import * as patientsService from '../../patients/services';
import * as ordersRepo from '../repositories';

/** Accepted result formats and the leading bytes each must start with. The
 * declared Content-Type alone is not trusted: the body has to match it. */
const RESULT_FILE_SIGNATURES: Record<string, { extension: string; magic: number[] }> = {
  'application/pdf': { extension: 'pdf', magic: [0x25, 0x50, 0x44, 0x46, 0x2d] }, // %PDF-
  'image/png': { extension: 'png', magic: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  'image/jpeg': { extension: 'jpg', magic: [0xff, 0xd8, 0xff] },
};

export const LAB_RESULT_CONTENT_TYPES = Object.keys(RESULT_FILE_SIGNATURES);

const NOT_FOUND = 'Lab order not found.';

function normaliseContentType(raw: string | undefined): string {
  return (raw ?? '').split(';')[0]!.trim().toLowerCase();
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code: unknown }).code === 'P2002';
}

export interface LabResultView {
  id: string;
  labOrderId: string;
  fulfillingFacilityId: string;
  contentType: string | null;
  byteSize: number | null;
  // Issue #72: the facility's judgement of the result.
  abnormality: LabResultAbnormality;
  // Present only for abnormal/critical results: the doctor's task deadline
  // and whether it has been acknowledged yet.
  acknowledgement: { escalationDueAt: Date; acknowledgedAt: Date | null } | null;
  createdAt: Date;
}

export async function attachLabResult(
  actor: auditService.AuditActor,
  labOrderId: string,
  file: { body: unknown; contentType: string | undefined },
  abnormality: LabResultAbnormality = 'normal',
): Promise<LabResultView> {
  if (!actor.userId) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const facilityProfileId = await facilitiesService.getOwnFacilityProfileId(actor.userId);

  const order = await ordersRepo.findLabOrderWithResult(labOrderId);
  // Only the facility the order was issued to may attach — any other
  // facility sees the order as nonexistent.
  if (!order || order.facilityProfileId !== facilityProfileId) throw new HttpError('LAB_ORDER_NOT_FOUND', NOT_FOUND);
  if (order.correctedBy) {
    throw new HttpError('LAB_ORDER_SUPERSEDED', 'This lab order was superseded by a correction; attach the result to the correction.');
  }
  if (order.result) {
    throw new HttpError('LAB_RESULT_ALREADY_ATTACHED', 'A result has already been attached to this lab order.');
  }

  const contentType = normaliseContentType(file.contentType);
  const signature = RESULT_FILE_SIGNATURES[contentType];
  if (!signature) {
    throw new HttpError('LAB_RESULT_UNSUPPORTED_TYPE', `Result files must be one of: ${LAB_RESULT_CONTENT_TYPES.join(', ')}.`);
  }
  if (!Buffer.isBuffer(file.body) || file.body.length === 0) {
    throw new HttpError('LAB_RESULT_EMPTY', 'The request body must be the result file.');
  }
  const body = file.body;
  if (!signature.magic.every((byte, index) => body[index] === byte)) {
    throw new HttpError('LAB_RESULT_CONTENT_MISMATCH', `The file content is not a valid ${contentType} file.`);
  }

  // Issue #324: scan before writing to object storage. The scanner result
  // determines whether the upload is allowed (infected = hard refuse) or
  // proceeds despite a scan error (fail-open vs fail-closed per config).
  const scanResult = await getFileScanner().scan(body);
  if (scanResult === 'infected') {
    throw new HttpError('LAB_RESULT_INFECTED', 'The uploaded file was refused by the malware scanner.');
  }
  if (scanResult === 'error') {
    if (!config.fileScanning.failOpen) {
      throw new HttpError('LAB_RESULT_SCAN_UNAVAILABLE', 'File scanning is unavailable and this environment requires it to pass.');
    }
    console.error('[file-scanner] scan error — failing open for lab result upload');
  }

  // Opaque key: nothing about the patient, order or original filename.
  const objectKey = `lab-results/${randomUUID()}`;
  const storage = getObjectStorage();
  await storage.putObject({ key: objectKey, body, contentType });

  // Issue #72: abnormal and critical results open an acknowledgement task for
  // the ordering doctor (the escalation job watches its deadline). The row
  // is created in the SAME transaction as the result, so a result can never
  // exist without the task its severity requires.
  const acknowledgement =
    abnormality === 'normal'
      ? null
      : {
          severity: abnormality,
          escalationDueAt: new Date(
            Date.now() + config.labResults.escalationHours * 60 * 60 * 1000,
          ),
        };

  try {
    const created = await prisma.$transaction(async (tx) => {
      const result = await ordersRepo.createLabResult(tx, {
        labOrderId: order.id, fulfillingFacilityId: facilityProfileId,
        resultObjectKey: objectKey, resultContentType: contentType, resultByteSize: body.length,
        abnormality,
      });
      if (acknowledgement) {
        await ordersRepo.createLabResultAcknowledgement(tx, {
          labResultId: result.id,
          orderingDoctorId: order.orderingDoctorId,
          severity: acknowledgement.severity,
          escalationDueAt: acknowledgement.escalationDueAt,
        });
      }
      await auditService.record(tx, actor, {
        entityType: 'LabResult', entityId: result.id, action: 'lab_result.attached',
        fromState: null, toState: 'attached',
        metadata: {
          labOrderId: order.id, facilityProfileId, contentType, byteSize: body.length, abnormality,
        },
      });
      // Issue #445: notify the patient and the ordering doctor through the
      // outbox so a crash after commit cannot lose the notifications.
      await publish(tx, 'lab.result.attached', { labResultId: result.id, labOrderId: order.id });
      return result;
    });

    return {
      id: created.id, labOrderId: created.labOrderId, fulfillingFacilityId: created.fulfillingFacilityId,
      contentType: created.resultContentType, byteSize: created.resultByteSize,
      abnormality: created.abnormality,
      acknowledgement: acknowledgement
        ? { escalationDueAt: acknowledgement.escalationDueAt, acknowledgedAt: null }
        : null,
      createdAt: created.createdAt,
    };
  } catch (error) {
    // The row didn't commit, so nothing references the object: remove it
    // (best effort — an orphan is unreachable through the API either way).
    await storage.deleteObject(objectKey).catch(() => undefined);
    if (isUniqueViolation(error)) {
      throw new HttpError('LAB_RESULT_ALREADY_ATTACHED', 'A result has already been attached to this lab order.');
    }
    	throw error;
  }
}

/** Recipients and severity for the `lab.result.attached` outbox handler
 * (issue #445). Ids and the abnormality code only, never clinical detail. */
export async function getLabResultNotificationTargets(labResultId: string): Promise<{
  labResultId: string;
  labOrderId: string;
  abnormality: LabResultAbnormality;
  patientUserId: string | null;
  doctorUserId: string | null;
} | null> {
  const result = await ordersRepo.findLabResultNotificationContext(labResultId);
  if (!result) return null;
  const [patientUserId, doctorUserId] = await Promise.all([
    patientsService.getPatientUserIdByProfileId(result.labOrder.patientProfileId),
    ordersRepo.findDoctorUserId(result.labOrder.orderingDoctorId),
  ]);
  return {
    labResultId: result.id,
    labOrderId: result.labOrderId,
    abnormality: result.abnormality,
    patientUserId,
    doctorUserId,
  };
}

/** True when `userId` is one of the parties PRD §7 allows to see this
 * order's result. Each role resolves only its own profile, except that a
 * patient may name an active dependent (issue #305) — through
 * resolveActingProfile, never by trusting the query parameter. */
async function canReadResult(
  user: { id: string; role: Role },
  order: { patientProfileId: string; orderingDoctorId: string; facilityProfileId: string },
  fulfillingFacilityId: string | undefined,
  patientProfileId?: string,
): Promise<{ allowed: boolean; viaGuardian: boolean }> {
  if (user.role === 'patient') {
    const patient = patientProfileId
      ? await patientsService.resolveActingProfile(user.id, patientProfileId)
      : await patientsService.getMyPatientProfile(user.id).catch(() => null);
    return {
      allowed: patient !== null && patient.id === order.patientProfileId,
      viaGuardian: patient !== null && patient.userId === null,
    };
  }
  if (user.role === 'doctor') {
    const doctor = await doctorsService.getMyDoctorProfile(user.id).catch(() => null);
    return { allowed: doctor !== null && doctor.id === order.orderingDoctorId, viaGuardian: false };
  }
  if (user.role === 'facility') {
    const facilityId = await facilitiesService.getOwnFacilityProfileId(user.id).catch(() => null);
    return {
      allowed: facilityId !== null && facilityId === order.facilityProfileId
        && (fulfillingFacilityId === undefined || facilityId === fulfillingFacilityId),
      viaGuardian: false,
    };
  }
  return { allowed: false, viaGuardian: false };
}

export async function openLabResultFile(
  user: { id: string; role: Role },
  labOrderId: string,
  route: string,
  patientProfileId?: string,
): Promise<{ body: Buffer; contentType: string; filename: string }> {
  const order = await ordersRepo.findLabOrderWithResult(labOrderId);
  const access = order
    ? await canReadResult(user, order, order.result?.fulfillingFacilityId, patientProfileId)
    : { allowed: false, viaGuardian: false };
  if (!order || !access.allowed) {
    throw new HttpError('LAB_ORDER_NOT_FOUND', NOT_FOUND);
  }
  const result = order.result;
  if (!result?.resultObjectKey || !result.resultContentType) {
    throw new HttpError('LAB_RESULT_NOT_FOUND', 'No result file has been attached to this lab order.');
  }

  const stored = await getObjectStorage().getObject(result.resultObjectKey);
  // The row exists, so the object must: a miss is an integrity failure, not
  // a client error.
  if (!stored) throw new Error(`Lab result ${result.id} has no object in storage.`);

  auditService.recordAccess({
    accessedBy: user.id,
    patientProfileId: order.patientProfileId,
    entityType: 'LabResult',
    entityId: result.id,
    route,
    detail: access.viaGuardian ? 'lab result file download (guardian)' : 'lab result file download',
  });

  const extension = RESULT_FILE_SIGNATURES[result.resultContentType]?.extension ?? 'bin';
  return { body: stored.body, contentType: result.resultContentType, filename: `lab-result-${order.id}.${extension}` };
}
