// lab-tests services — controlled lab test catalog (issue #70), now backed
// by a database table (issue #518) instead of a hard-coded array.
import { HttpError } from '../../../http-error';
import * as auditService from '../../audit/services';
import { prisma } from '../../../db/prisma-client';
import * as labTestsRepo from '../repositories';

export interface LabTest {
  code: string;
  name: string;
  specimenType: string | null;
  category: string | null;
}

function toLabTest(row: labTestsRepo.LabTestRow): LabTest {
  return { code: row.code, name: row.name, specimenType: row.specimenType, category: row.category };
}

export async function searchLabTests(input: { q?: string; limit: number }): Promise<LabTest[]> {
  const rows = await labTestsRepo.search(input.q, input.limit);
  return rows.map(toLabTest);
}

/** `getLabTestByCode` is async now that the catalog is a DB table (issue #518). */
export async function getLabTestByCode(code: string): Promise<LabTest | undefined> {
  const row = await labTestsRepo.findByCode(code);
  return row ? toLabTest(row) : undefined;
}

export function listLabTestsForAdmin() {
  return labTestsRepo.listForAdmin();
}

export async function createLabTest(
  actor: auditService.AuditActor,
  input: { code: string; name: string; specimenType?: string | null; category?: string | null },
) {
  const code = input.code.trim();
  const name = input.name.trim();

  const existing = await labTestsRepo.findByCodeOrName(code, name);
  if (existing) {
    throw new HttpError('LAB_TEST_DUPLICATE', 'Lab test with this code or name already exists.');
  }

  return prisma.$transaction(async (tx) => {
    try {
      const labTest = await labTestsRepo.create(
        { code, name, specimenType: input.specimenType ?? null, category: input.category ?? null },
        tx,
      );
      await auditService.record(tx, actor, {
        entityType: 'LabTest',
        entityId: labTest.id,
        action: 'lab_test.created',
        fromState: null,
        toState: 'active',
        metadata: { code: labTest.code },
      });
      return labTest;
    } catch (err: any) {
      if (err?.code === 'P2002') {
        throw new HttpError('LAB_TEST_DUPLICATE', 'Lab test with this code or name already exists.');
      }
      throw err;
    }
  });
}

export async function updateLabTest(
  actor: auditService.AuditActor,
  id: string,
  input: { name?: string; specimenType?: string | null; category?: string | null },
) {
  const labTest = await labTestsRepo.findById(id);
  if (!labTest) {
    throw new HttpError('LAB_TEST_NOT_FOUND', 'Lab test not found.');
  }

  const trimmedName = input.name?.trim();
  const data: { name?: string; specimenType?: string | null; category?: string | null } = {};
  if (trimmedName && trimmedName !== labTest.name) data.name = trimmedName;
  if (input.specimenType !== undefined) data.specimenType = input.specimenType;
  if (input.category !== undefined) data.category = input.category;

  if (Object.keys(data).length === 0) {
    return labTest;
  }

  return prisma.$transaction(async (tx) => {
    const updated = await labTestsRepo.update(id, data, tx);
    await auditService.record(tx, actor, {
      entityType: 'LabTest',
      entityId: labTest.id,
      action: 'lab_test.updated',
      fromState: labTest.name,
      toState: updated.name,
      metadata: { code: labTest.code },
    });
    return updated;
  });
}

export async function retireLabTest(actor: auditService.AuditActor, id: string) {
  const labTest = await labTestsRepo.findById(id);
  if (!labTest) {
    throw new HttpError('LAB_TEST_NOT_FOUND', 'Lab test not found.');
  }
  if (labTest.retiredAt) {
    return labTest;
  }

  return prisma.$transaction(async (tx) => {
    const updated = await labTestsRepo.update(id, { retiredAt: new Date() }, tx);
    await auditService.record(tx, actor, {
      entityType: 'LabTest',
      entityId: labTest.id,
      action: 'lab_test.retired',
      fromState: 'active',
      toState: 'retired',
      metadata: { code: labTest.code },
    });
    return updated;
  });
}
