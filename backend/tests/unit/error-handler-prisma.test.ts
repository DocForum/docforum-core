// Issue #334: Prisma known-request errors that are the client's fault map to
// 4xx with fixed messages; nothing from Prisma's message/meta reaches the
// response.
import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { errorHandler, PRISMA_CLIENT_ERRORS } from '../../src/middleware/error-handler';
import { ERROR_CATALOGUE, type ErrorCode } from '../../src/error-catalogue';
import { HttpError } from '../../src/http-error';
import fr from '../../src/i18n/messages/fr.json';
import { ZodError } from 'zod';

function run(err: unknown, headers: Record<string, string> = {}) {
  const log = { warn: vi.fn(), error: vi.fn() };
  const req = { headers, log, requestId: REQUEST_ID } as unknown as Request;
  const res = { status: vi.fn(), json: vi.fn(), setHeader: vi.fn(), vary: vi.fn() };
  res.status.mockReturnValue(res);
  errorHandler(err, req, res as unknown as Response, vi.fn());
  return {
    status: res.status.mock.calls[0]?.[0],
    body: res.json.mock.calls[0]?.[0],
    log,
    contentLanguage: res.setHeader.mock.calls.find(([name]) => name === 'Content-Language')?.[1],
    varyCalls: res.vary.mock.calls.map(([field]) => field),
  };
}

const REQUEST_ID = 'test-request-id-001';

function prismaError(code: string, meta: Record<string, unknown>) {
  return new Prisma.PrismaClientKnownRequestError(
    `Invalid \`prisma.referral.create()\` invocation: constraint "Referral_targetSpecialtyId_fkey" on table "Referral" (code ${code})`,
    { code, clientVersion: 'test', meta },
  );
}

const LEAKS = /Referral|fkey|targetSpecialtyId|prisma|constraint|table|P20\d\d|23001|RESTRICT|deadlock/i;

describe('errorHandler Prisma mapping', () => {
  it.each([
    ['P2002', 409, { target: ['email'], modelName: 'User' }],
    ['P2003', 422, { field_name: 'Referral_targetSpecialtyId_fkey (index)', modelName: 'Referral' }],
    ['P2025', 404, { cause: 'Record to update not found.', modelName: 'Referral' }],
  ])('maps %s to %i with a generic message', (code, status, meta) => {
    const { status: sent, body, log } = run(prismaError(code, meta));
    expect(sent).toBe(status);
    expect(body).toEqual({ code: PRISMA_CLIENT_ERRORS[code].code, message: PRISMA_CLIENT_ERRORS[code].message, requestId: REQUEST_ID });
    expect(Object.keys(body).sort()).toEqual(['code', 'message', 'requestId']);
    expect(JSON.stringify(body)).not.toMatch(LEAKS);
    // Client errors are warnings server-side, with the full error attached.
    expect(log.warn).toHaveBeenCalledWith({ err: expect.any(Prisma.PrismaClientKnownRequestError) }, expect.any(String));
    expect(log.error).not.toHaveBeenCalled();
  });

  it('keeps every mapped message free of schema detail', () => {
    for (const mapping of Object.values(PRISMA_CLIENT_ERRORS)) {
      const status = ERROR_CATALOGUE[mapping.code].status;
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThan(500);
      expect(mapping.message).not.toMatch(LEAKS);
    }
  });

  it('still answers 500 for an unmapped Prisma code, without leaking it', () => {
    const { status, body, log } = run(prismaError('P2034', {}));
    expect(status).toBe(500);
    expect(body).toEqual({ code: 'INTERNAL', message: 'Internal server error.', requestId: REQUEST_ID });
    expect(log.error).toHaveBeenCalled();
  });

  it.each([
    ['P2002', 409, 'DUPLICATE_RECORD', 'Un enregistrement avec cette valeur existe déjà.'],
    ['P2003', 422, 'INVALID_REFERENCE', "La demande fait référence à un enregistrement qui n'existe pas ou qui est encore utilisé."],
    ['P2025', 404, 'NOT_FOUND', 'Enregistrement introuvable.'],
  ])('localises %s for a French client', (code, status, errorCode, message) => {
    const { status: sent, body } = run(prismaError(code, {}), { 'accept-language': 'fr' });
    expect(sent).toBe(status);
    expect(body).toEqual({ code: errorCode, message, requestId: REQUEST_ID });
    expect(JSON.stringify(body)).not.toMatch(LEAKS);
  });

  it('localises the generic internal error for a French client', () => {
    const { status, body } = run(new Error('secret internal detail'), { 'accept-language': 'fr' });
    expect(status).toBe(500);
    expect(body).toEqual({ code: 'INTERNAL', message: 'Erreur interne du serveur.', requestId: REQUEST_ID });
    expect(JSON.stringify(body)).not.toContain('secret internal detail');
  });

  it.each([
    [
      'SQLSTATE 23001',
      'PostgresError { code: "23001", message: "update or delete on table \\"User\\" violates RESTRICT setting of foreign key constraint \\"PatientProfile_userId_fkey\\"" }',
    ],
    [
      'RESTRICT wording without code',
      'Invalid `prisma.user.delete()` invocation: violates RESTRICT setting of foreign key constraint "PatientProfile_userId_fkey"',
    ],
  ])('maps unknown Prisma request error carrying %s to 422 INVALID_REFERENCE without leaking internals', (_label, message) => {
    const err = new Prisma.PrismaClientUnknownRequestError(message, { clientVersion: 'test' });
    const { status, body, log } = run(err);
    expect(status).toBe(422);
    expect(body).toEqual({
      code: PRISMA_CLIENT_ERRORS.P2003.code,
      message: PRISMA_CLIENT_ERRORS.P2003.message,
      requestId: REQUEST_ID,
    });
    expect(Object.keys(body).sort()).toEqual(['code', 'message', 'requestId']);
    expect(JSON.stringify(body)).not.toMatch(LEAKS);
    expect(log.warn).toHaveBeenCalledWith({ err }, PRISMA_CLIENT_ERRORS.P2003.log);
    expect(log.error).not.toHaveBeenCalled();
  });

  it('still answers 500 for other unknown Prisma request errors', () => {
    const err = new Prisma.PrismaClientUnknownRequestError(
      'PostgresError { code: "40P01", message: "deadlock detected on relation \\"Referral\\"" }',
      { clientVersion: 'test' },
    );
    const { status, body, log } = run(err);
    expect(status).toBe(500);
    expect(body).toEqual({ code: 'INTERNAL', message: 'Internal server error.', requestId: REQUEST_ID });
    expect(JSON.stringify(body)).not.toMatch(LEAKS);
    expect(log.error).toHaveBeenCalledWith({ err }, 'Unhandled error');
    expect(log.warn).not.toHaveBeenCalled();
  });

  // Issue #467: the response names the language it actually answered in, so a
  // client (or a cache) can tell a translation from the English fallback.
  describe('Content-Language and Vary', () => {
    it('names the translated language and varies on Accept-Language', () => {
      const { contentLanguage, varyCalls } = run(prismaError('P2002', {}), { 'accept-language': 'fr' });
      expect(contentLanguage).toBe('fr');
      expect(varyCalls).toContain('Accept-Language');
    });

    it('says en for a code with no translation even when fr was requested', () => {
      const frCatalogue = fr as Record<string, string>;
      const untranslated = (Object.keys(ERROR_CATALOGUE) as ErrorCode[]).find(
        (code) => !(`errors.${code}` in frCatalogue),
      );
      expect(untranslated).toBeDefined();
      const { body, contentLanguage } = run(new HttpError(untranslated!), { 'accept-language': 'fr' });
      expect(body.code).toBe(untranslated);
      expect(contentLanguage).toBe('en');
    });
  });
});

// Issue #551: `requestId` is in every error body the handler writes, for
// every branch — not only the Prisma mapping above. Each test here drives a
// different branch of errorHandler with its own `req.requestId` and checks
// the field round-trips unchanged.
describe('errorHandler requestId (issue #551)', () => {
  it('is included for an HttpError without details', () => {
    const { body } = run(new HttpError('NOT_FOUND'));
    expect(body.requestId).toBe(REQUEST_ID);
  });

  it('is included for an HttpError with details', () => {
    const { body } = run(new HttpError('VALIDATION_FAILED', 'bad', { fields: [] }));
    expect(body).toEqual(
      expect.objectContaining({ code: 'VALIDATION_FAILED', details: { fields: [] }, requestId: REQUEST_ID }),
    );
  });

  it('is included for a ZodError', () => {
    const zodErr = new ZodError([
      { code: 'custom', path: ['email'], message: 'Invalid email' } as never,
    ]);
    const { body } = run(zodErr);
    expect(body.requestId).toBe(REQUEST_ID);
    expect(body.code).toBe('VALIDATION_FAILED');
  });

  it('is included for a body-parser-shaped error', () => {
    const err = { type: 'entity.parse.failed' };
    const { body } = run(err);
    expect(body).toEqual({ code: 'INVALID_JSON', message: 'The request body is not valid JSON.', requestId: REQUEST_ID });
  });

  it('is included for an unhandled internal error', () => {
    const { body } = run(new Error('boom'));
    expect(body).toEqual({ code: 'INTERNAL', message: 'Internal server error.', requestId: REQUEST_ID });
  });

  it('is null when the request has no requestId (defensive — request-id middleware always sets one)', () => {
    const log = { warn: vi.fn(), error: vi.fn() };
    const req = { headers: {}, log } as unknown as Request;
    const res = { status: vi.fn(), json: vi.fn(), setHeader: vi.fn(), vary: vi.fn() };
    res.status.mockReturnValue(res);
    errorHandler(new Error('boom'), req, res as unknown as Response, vi.fn());
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ requestId: null }));
  });
});
