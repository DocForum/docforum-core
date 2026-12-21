import { HttpError } from '../../../http-error';
import * as patientsService from '../../patients/services';
import * as auditService from '../../audit/services';
import { paginate, type PatientExportSection } from '../../patients/services';
import * as intakeRepo from '../repositories';
import { decryptField, encryptField } from '../../../utils/field-encryption';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../../db/prisma-client';
import type { z } from 'zod';
import type { createIntakeSchema } from '../validation';

type CreateIntakeInput = z.infer<typeof createIntakeSchema>;

export async function createMyIntake(actor: auditService.AuditActor, input: CreateIntakeInput) {
  if (!actor.userId) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const patient = await patientsService.getMyPatientProfile(actor.userId);
  // Clinical free text is encrypted at rest (ARCHITECTURE.md §2, field-level encryption).
  const record = await intakeRepo.createIntake(patient.id, input.symptoms, encryptField(input.freeTextNotes) ?? undefined);
  return { ...record, freeTextNotes: decryptField(record.freeTextNotes) ?? null };
}

export async function listMyIntakes(userId: string) {
  const patient = await patientsService.getMyPatientProfile(userId);
  const records = await intakeRepo.findIntakesForPatient(patient.id);
  for (const record of records) {
    auditService.recordAccess({
      accessedBy: userId,
      patientProfileId: patient.id,
      entityType: 'IntakeForm',
      entityId: record.id,
      route: 'GET /intake/mine',
    });
  }
  return records.map((record) => ({ ...record, freeTextNotes: decryptField(record.freeTextNotes) ?? null }));
}

/** Latest intake for a patient, decrypted, usable inside a transaction
 * (issue #5: referral creation captures this as an immutable snapshot). */
export async function findLatestIntakeForReferral(
  db: typeof prisma | Prisma.TransactionClient,
  patientProfileId: string,
): Promise<{ symptoms: unknown; freeTextNotes: string | null } | null> {
  const record = await intakeRepo.findLatestIntakeForPatient(db, patientProfileId);
  if (!record) return null;
  return { symptoms: record.symptoms, freeTextNotes: decryptField(record.freeTextNotes) ?? null };
}

/** Retention hold (issue #502, docs/adr/0010): intake forms are clinical
 * records, so a patient who has any is never purged after account deletion. */
export function hasIntakeFormsForPatient(patientProfileId: string): Promise<boolean> {
  return intakeRepo.patientHasIntakeForms(patientProfileId);
}

export const intakeExportSection: PatientExportSection = {
  name: 'intake',
  version: 1,
  pages(subject, pageSize) {
    return paginate(
      pageSize,
      (cursor, take) => intakeRepo.findIntakesPageForPatient(subject.patientProfileId, cursor, take),
      (rows) => rows.map((row) => ({
        id: row.id,
        symptoms: row.symptoms,
        freeTextNotes: decryptField(row.freeTextNotes) ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
    );
  },
};
