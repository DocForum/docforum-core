import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assertPathTemplates, findExpressStylePaths, toPathTemplate } from '../../scripts/openapi-paths.mjs';

const spec = JSON.parse(readFileSync(new URL('../../openapi.json', import.meta.url), 'utf8'));
const paths = spec.paths;

describe('OpenAPI path templates', () => {
  it('converts Express route params to OpenAPI templates', () => {
    expect(toPathTemplate('/doctors/:doctorProfileId/slots')).toBe('/doctors/{doctorProfileId}/slots');
    expect(toPathTemplate('/calendar/:token.ics')).toBe('/calendar/{token}.ics');
    expect(toPathTemplate('/doctors')).toBe('/doctors');
  });

  it('rejects an Express-style path and names it', () => {
    const invalid = { '/doctors': {}, '/doctors/:doctorProfileId/slots': {} };

    expect(findExpressStylePaths(invalid)).toEqual(['/doctors/:doctorProfileId/slots']);
    expect(() => assertPathTemplates(invalid)).toThrow('/doctors/:doctorProfileId/slots');
    expect(() => assertPathTemplates({ '/doctors/{doctorProfileId}/slots': {} })).not.toThrow();
  });

  it('commits no Express-style path key', () => {
    expect(findExpressStylePaths(paths)).toEqual([]);
  });

  it('documents one entry per templated path', () => {
    const hierarchies = Object.keys(paths).map((path) => path.replace(/\{[^}]+\}/gu, '{}'));
    expect(hierarchies).toHaveLength(new Set(hierarchies).size);
  });

  it('keeps the calendar feed token path as authored', () => {
    expect(paths['/calendar/{token}.ics']).toBeDefined();
    expect(paths['/calendar/{token}.ics'].get.parameters).toEqual([
      { name: 'token', in: 'path', required: true, schema: { type: 'string', pattern: '^[a-f0-9]{64}$' } },
    ]);
  });

  it('documents the admin routers at their mounted paths only', () => {
    const moved = [
      ['/admin/doctors/verification-queue', 'get'],
      ['/admin/specialties', 'get'],
      ['/admin/specialties', 'post'],
      ['/admin/symptoms', 'get'],
      ['/admin/symptoms', 'post'],
      ['/admin/payments/escrow-events', 'get'],
      ['/admin/feature-flags', 'get'],
    ];
    for (const [path, method] of moved) {
      expect(paths[path]?.[method], `${method.toUpperCase()} ${path}`).toBeDefined();
    }

    const wrong = [
      '/doctors/doctors/verification-queue',
      '/doctors/specialties',
      '/doctors/symptoms',
      '/payments/escrow-events',
      '/me/feature-flags',
      '/me/feature-flags/{key}',
    ];
    for (const path of wrong) expect(paths[path], path).toBeUndefined();
  });

  it('gives every operation a unique operationId', () => {
    const operationIds = Object.values(paths).flatMap((item) =>
      Object.values(item).flatMap((operation) => (operation.operationId ? [operation.operationId] : [])),
    );
    expect(operationIds).toHaveLength(new Set(operationIds).size);
  });
});
