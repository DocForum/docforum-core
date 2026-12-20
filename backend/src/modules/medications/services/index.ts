// medications services — the only surface other modules may use to read the
// controlled medication vocabulary (AGENTS.md hard rule 4).
import { HttpError } from '../../../http-error';
import * as auditService from '../../audit/services';
import { prisma } from '../../../db/prisma-client';
import * as medicationsRepo from '../repositories';
import type { Prisma } from '@prisma/client';

export interface MedicationSearchResult {
  id: string;
  /** What a prescription item snapshots as its display name. */
  displayName: string;
  genericName: string;
  strength: string;
  form: string;
  route: string;
  externalCode: string | null;
}

/**
 * The display name stored on a `PrescriptionItem` when the item is issued
 * from the catalog: generic name + strength + form, so a pharmacy reads one
 * unambiguous line. It is a snapshot taken at issuance — later catalog edits
 * do not rewrite it (hard rule 1 applies to the whole prescription).
 */
export function displayName(medication: {
  genericName: string;
  strength: string;
  form: string;
}): string {
  return [medication.genericName, medication.strength, medication.form]
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join(' ');
}

function toSearchResult(medication: medicationsRepo.MedicationRow): MedicationSearchResult {
  return {
    id: medication.id,
    displayName: displayName(medication),
    genericName: medication.genericName,
    strength: medication.strength,
    form: medication.form,
    route: medication.route,
    externalCode: medication.externalCode,
  };
}

/** Autocomplete for `GET /medications?q=` (issue #69). */
export async function searchMedications(input: { q: string; limit: number }): Promise<MedicationSearchResult[]> {
  const query = input.q.trim();
  // The trigram index needs at least a couple of characters to be selective;
  // a single-letter query is a full scan dressed up as a feature.
  if (query.length < 2) {
    throw new HttpError('MEDICATION_QUERY_TOO_SHORT', 'q must be at least 2 characters.');
  }
  const rows = await medicationsRepo.searchByGenericName(query, input.limit);
  return rows.map(toSearchResult);
}

/**
 * Resolves the catalog rows referenced by a prescription's items, inside the
 * issuance transaction. Used by the orders module when it writes the
 * append-only `Prescription` row, so validation and snapshotting happen in
 * the same transaction as the write.
 *
 * Throws 400 for an unknown id: a prescription must never reference a
 * medication that doesn't exist, and the FK alone would surface as a 500.
 */
export async function getMedicationsByIds(
  db: Prisma.TransactionClient,
  ids: string[],
): Promise<Map<string, medicationsRepo.MedicationRow>> {
  const uniqueIds = [...new Set(ids)];
  const rows = await medicationsRepo.findByIds(uniqueIds, db);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const missing = uniqueIds.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    throw new HttpError(
      'UNKNOWN_MEDICATION',
      `Unknown medicationId(s): ${missing.join(', ')}. Pick a medication from GET /medications or use the unlisted-medication path.`);
  }
  return byId;
}

// --- Admin catalog management (issue #517) ---------------------------------

export async function createMedication(
  actor: auditService.AuditActor,
  input: { genericName: string; strength: string; form: string; route: string; externalCode?: string | null },
) {
  const data = {
    genericName: input.genericName.trim(),
    strength: input.strength.trim(),
    form: input.form.trim(),
    route: input.route.trim(),
    externalCode: input.externalCode?.trim() || null,
  };

  const existing = await medicationsRepo.findByNaturalKey(data);
  if (existing) {
    throw new HttpError('MEDICATION_DUPLICATE', 'Medication with this generic name, strength, form and route already exists.');
  }

  return prisma.$transaction(async (tx) => {
    try {
      const medication = await medicationsRepo.createMedication(data, tx);
      await auditService.record(tx, actor, {
        entityType: 'Medication',
        entityId: medication.id,
        action: 'medication.created',
        fromState: null,
        toState: 'active',
        metadata: { genericName: medication.genericName },
      });
      return medication;
    } catch (err: any) {
      if (err?.code === 'P2002') {
        throw new HttpError('MEDICATION_DUPLICATE', 'Medication with this generic name, strength, form and route already exists.');
      }
      throw err;
    }
  });
}

export async function updateMedication(
  actor: auditService.AuditActor,
  id: string,
  input: { genericName?: string; strength?: string; form?: string; route?: string; externalCode?: string | null },
) {
  const medication = await medicationsRepo.findById(id);
  if (!medication) {
    throw new HttpError('MEDICATION_NOT_FOUND', 'Medication not found.');
  }

  const data: { genericName?: string; strength?: string; form?: string; route?: string; externalCode?: string | null } = {};
  if (input.genericName !== undefined) data.genericName = input.genericName.trim();
  if (input.strength !== undefined) data.strength = input.strength.trim();
  if (input.form !== undefined) data.form = input.form.trim();
  if (input.route !== undefined) data.route = input.route.trim();
  if (input.externalCode !== undefined) data.externalCode = input.externalCode?.trim() || null;

  if (Object.keys(data).length === 0) {
    return medication;
  }

  const naturalKeyChanged = ['genericName', 'strength', 'form', 'route'].some(
    (key) => key in data && (data as any)[key] !== (medication as any)[key],
  );
  if (naturalKeyChanged) {
    const duplicate = await medicationsRepo.findByNaturalKey(
      {
        genericName: data.genericName ?? medication.genericName,
        strength: data.strength ?? medication.strength,
        form: data.form ?? medication.form,
        route: data.route ?? medication.route,
      },
      id,
    );
    if (duplicate) {
      throw new HttpError('MEDICATION_DUPLICATE', 'Medication with this generic name, strength, form and route already exists.');
    }
  }

  return prisma.$transaction(async (tx) => {
    try {
      const updated = await medicationsRepo.updateMedication(id, data, tx);
      await auditService.record(tx, actor, {
        entityType: 'Medication',
        entityId: medication.id,
        action: 'medication.updated',
        fromState: medication.genericName,
        toState: updated.genericName,
        metadata: {},
      });
      return updated;
    } catch (err: any) {
      if (err?.code === 'P2002') {
        throw new HttpError('MEDICATION_DUPLICATE', 'Medication with this generic name, strength, form and route already exists.');
      }
      throw err;
    }
  });
}

export async function retireMedication(actor: auditService.AuditActor, id: string) {
  const medication = await medicationsRepo.findById(id);
  if (!medication) {
    throw new HttpError('MEDICATION_NOT_FOUND', 'Medication not found.');
  }
  if (medication.retiredAt) {
    return medication;
  }

  return prisma.$transaction(async (tx) => {
    const updated = await medicationsRepo.updateMedication(id, { retiredAt: new Date() }, tx);
    await auditService.record(tx, actor, {
      entityType: 'Medication',
      entityId: medication.id,
      action: 'medication.retired',
      fromState: 'active',
      toState: 'retired',
      metadata: { genericName: medication.genericName },
    });
    return updated;
  });
}
