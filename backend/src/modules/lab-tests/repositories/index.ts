// lab-tests repositories — LabTest catalog data access (issue #518). The
// catalog moved here from a hard-coded array in services/index.ts; search
// stays case-insensitive over code/name/category.
import { prisma } from '../../../db/prisma-client';
import type { Prisma } from '@prisma/client';

type DbClient = typeof prisma | Prisma.TransactionClient;

export interface LabTestRow {
  id: string;
  code: string;
  name: string;
  specimenType: string | null;
  category: string | null;
  retiredAt: Date | null;
}

const SELECT = { id: true, code: true, name: true, specimenType: true, category: true, retiredAt: true } as const;

export function search(q: string | undefined, limit: number, db: DbClient = prisma): Promise<LabTestRow[]> {
  const trimmed = q?.trim();
  return db.labTest.findMany({
    where: {
      retiredAt: null,
      ...(trimmed
        ? {
            OR: [
              { code: { contains: trimmed, mode: 'insensitive' } },
              { name: { contains: trimmed, mode: 'insensitive' } },
              { category: { contains: trimmed, mode: 'insensitive' } },
            ],
          }
        : {}),
    },
    orderBy: { code: 'asc' },
    take: limit,
    select: SELECT,
  });
}

export function findByCode(code: string, db: DbClient = prisma): Promise<LabTestRow | null> {
  return db.labTest.findUnique({ where: { code }, select: SELECT });
}

export function findById(id: string, db: DbClient = prisma): Promise<LabTestRow | null> {
  return db.labTest.findUnique({ where: { id }, select: SELECT });
}

export function findByCodeOrName(code: string, name: string, db: DbClient = prisma) {
  return db.labTest.findFirst({ where: { OR: [{ code }, { name }] } });
}

export function listForAdmin(db: DbClient = prisma): Promise<LabTestRow[]> {
  return db.labTest.findMany({ orderBy: { code: 'asc' }, select: SELECT });
}

export function create(
  data: { code: string; name: string; specimenType: string | null; category: string | null },
  db: DbClient = prisma,
) {
  return db.labTest.create({ data, select: SELECT });
}

export function update(
  id: string,
  data: { name?: string; specimenType?: string | null; category?: string | null; retiredAt?: Date | null },
  db: DbClient = prisma,
) {
  return db.labTest.update({ where: { id }, data, select: SELECT });
}
