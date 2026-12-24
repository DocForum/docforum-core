import { Prisma } from '@prisma/client';

const RESTRICT_FK_PATTERN = /\b23001\b|violates RESTRICT setting of foreign key constraint/;

/**
 * True when Postgres refused an `ON DELETE RESTRICT` (or `ON UPDATE RESTRICT`)
 * operation. Postgres reports SQLSTATE 23001 (`restrict_violation`), which
 * Prisma surfaces as `PrismaClientUnknownRequestError` rather than `P2003`
 * (P2003 is 23503, what `NO ACTION` raises).
 */
export function isRestrictForeignKeyError(err: unknown): err is Prisma.PrismaClientUnknownRequestError {
  return err instanceof Prisma.PrismaClientUnknownRequestError && RESTRICT_FK_PATTERN.test(err.message);
}

/**
 * True when a delete/write was refused by a foreign key constraint that still
 * references the row. Shared by `middleware/error-handler.ts` (issue #503) and
 * `modules/patients/services` (account purge backstop, issue #41) so the two
 * cannot drift.
 */
export function isForeignKeyRefusal(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) return err.code === 'P2003';
  return isRestrictForeignKeyError(err);
}
