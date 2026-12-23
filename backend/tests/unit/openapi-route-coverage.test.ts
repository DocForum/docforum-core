// OpenAPI route coverage gate (Phase 9, issue #460).
//
// Walks the live Express 5 router stack built by `createApp()` (without
// starting background jobs or opening database connections) and compares every
// mounted `METHOD /path` against `backend/openapi.json`.
//
// Any newly mounted route missing from `backend/openapi.json` fails CI.
// Pre-existing undocumented routes live in the shrink-only allowlist
// `openapi-route-baseline.json`; once a route is added to `openapi.json` (or
// removed from the app), the test fails until its baseline entry is deleted so
// the gap can only shrink.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import * as moduleMounts from '../../src/mounts.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const OPENAPI_PATH = resolve(THIS_DIR, '..', '..', 'openapi.json');
const BASELINE_PATH = resolve(THIS_DIR, 'openapi-route-baseline.json');

const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']);

type RouterHandler = ((...args: unknown[]) => unknown) & {
  stack?: RouterLayer[];
  name?: string;
};

interface RouterLayer {
  route?: {
    path?: string | string[];
    methods?: Record<string, boolean>;
  };
  handle?: RouterHandler;
}

interface Express5AppInternals {
  router?: {
    stack?: RouterLayer[];
  };
}

interface OpenApiDocument {
  paths?: Record<string, Record<string, unknown>>;
}

interface BaselineFile {
  description?: string;
  routes: string[];
}

export interface RouteCoverageDiff {
  undocumented: string[];
  staleBaseline: Array<{ route: string; reason: 'documented' | 'unmounted' }>;
}

/** Normalise both Express `:param` and OpenAPI `{param}` paths to `{param}` form. */
function normalizeRoutePath(rawPath: string): string {
  let normalized = rawPath.replace(/:([A-Za-z0-9_]+)/gu, '{$1}').replace(/\/+/gu, '/');
  if (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

function joinRoutePath(prefix: string, routePath: string): string {
  const combined =
    !prefix ? routePath : routePath === '/' || routePath === '' ? prefix : `${prefix.replace(/\/$/u, '')}/${routePath.replace(/^\//u, '')}`;
  return normalizeRoutePath(combined);
}

/**
 * Replay `src/mounts.ts` against a lightweight spy app to map each mounted
 * Express router instance to its mount prefix.
 */
function collectMountPrefixes(): Map<RouterHandler, string> {
  const prefixes = new Map<RouterHandler, string>();
  const spy = express() as unknown as { use: (...args: unknown[]) => unknown };
  const originalUse = spy.use.bind(spy);

  spy.use = (...args: unknown[]) => {
    const [first, second] = args;
    const prefix = typeof first === 'string' ? first : undefined;
    const handler = (prefix === undefined ? first : second) as RouterHandler | undefined;
    if (prefix !== undefined && typeof handler === 'function' && Array.isArray(handler.stack)) {
      prefixes.set(handler, prefix);
    }
    return originalUse(...args);
  };

  for (const mount of Object.values(moduleMounts) as Array<(app: unknown) => void>) {
    mount(spy);
  }
  return prefixes;
}

/**
 * Express 5 router stack walker (isolated in one helper because Express 5's
 * router internals differ from Express 4's):
 *
 * - Express 5 exposes the root router at `app.router.stack` (whereas Express 4
 *   used `app._router.stack`).
 * - Mounted sub-router layers keep compiled matchers instead of `layer.regexp`,
 *   and `layer.path` stays `undefined` until a request matches. Because
 *   `src/mounts.ts` is the single place module prefixes are declared, we match
 *   router layers by object identity against `mountPrefixes` and recurse into
 *   each router's `.stack`.
 */
function collectMountedRoutes(
  app: Express,
  mountPrefixes: Map<RouterHandler, string>,
): { routes: string[]; unattributedRouters: string[] } {
  const rootStack = (app as unknown as Express5AppInternals).router?.stack ?? [];
  const routes = new Set<string>();
  const unattributedRouters: string[] = [];

  const walk = (stack: RouterLayer[], currentPrefix: string): void => {
    for (const layer of stack) {
      if (layer.route) {
        const rawPaths = Array.isArray(layer.route.path)
          ? layer.route.path
          : typeof layer.route.path === 'string'
            ? [layer.route.path]
            : [];
        const methods = Object.entries(layer.route.methods ?? {})
          .filter(([, enabled]) => enabled)
          .map(([method]) => method.toUpperCase())
          .filter((method) => HTTP_METHODS.has(method));

        for (const rawPath of rawPaths) {
          const fullPath = joinRoutePath(currentPrefix, rawPath);
          for (const method of methods) {
            routes.add(`${method} ${fullPath}`);
          }
        }
        continue;
      }

      const handle = layer.handle;
      if (typeof handle === 'function' && Array.isArray(handle.stack)) {
        const subPrefix = mountPrefixes.get(handle);
        if (subPrefix === undefined) {
          unattributedRouters.push(handle.name || '(anonymous router)');
          continue;
        }
        const nextPrefix = currentPrefix ? joinRoutePath(currentPrefix, subPrefix) : normalizeRoutePath(subPrefix);
        walk(handle.stack, nextPrefix);
      }
    }
  };

  walk(rootStack, '');
  return { routes: [...routes].sort(), unattributedRouters };
}

function collectSpecRoutes(spec: OpenApiDocument): Set<string> {
  const routes = new Set<string>();
  for (const [rawPath, pathItem] of Object.entries(spec.paths ?? {})) {
    const normalizedPath = normalizeRoutePath(rawPath);
    for (const method of Object.keys(pathItem ?? {})) {
      const upper = method.toUpperCase();
      if (HTTP_METHODS.has(upper)) {
        routes.add(`${upper} ${normalizedPath}`);
      }
    }
  }
  return routes;
}

function compareRoutesAgainstSpec(
  mountedRoutes: readonly string[],
  specRoutes: ReadonlySet<string>,
  baselineRoutes: readonly string[],
): RouteCoverageDiff {
  const mountedSet = new Set(mountedRoutes);
  const baselineSet = new Set(baselineRoutes);

  const undocumented = mountedRoutes
    .filter((route) => !specRoutes.has(route) && !baselineSet.has(route))
    .sort();

  const staleBaseline: RouteCoverageDiff['staleBaseline'] = [];
  for (const route of [...baselineSet].sort()) {
    if (specRoutes.has(route)) {
      staleBaseline.push({ route, reason: 'documented' });
    } else if (!mountedSet.has(route)) {
      staleBaseline.push({ route, reason: 'unmounted' });
    }
  }

  return { undocumented, staleBaseline };
}

describe('OpenAPI route coverage (issue #460)', () => {
  it('documents every newly mounted route in backend/openapi.json and keeps the baseline shrink-only', () => {
    const app = createApp();
    const mountPrefixes = collectMountPrefixes();
    const { routes: mountedRoutes, unattributedRouters } = collectMountedRoutes(app, mountPrefixes);

    expect(
      unattributedRouters,
      `Found mounted router(s) not registered via src/mounts.ts: ${unattributedRouters.join(', ')}`,
    ).toEqual([]);
    expect(mountedRoutes.length).toBeGreaterThan(100);

    const spec = JSON.parse(readFileSync(OPENAPI_PATH, 'utf8')) as OpenApiDocument;
    const specRoutes = collectSpecRoutes(spec);

    const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as BaselineFile;
    const uniqueSortedBaseline = [...new Set(baseline.routes)].sort();
    expect(
      baseline.routes,
      'backend/tests/unit/openapi-route-baseline.json must contain unique, sorted route entries.',
    ).toEqual(uniqueSortedBaseline);

    const { undocumented, staleBaseline } = compareRoutesAgainstSpec(
      mountedRoutes,
      specRoutes,
      baseline.routes,
    );

    if (undocumented.length > 0) {
      throw new Error(
        [
          `${undocumented.length} mounted route(s) are missing from backend/openapi.json:`,
          ...undocumented.map((route) => `  - ${route}`),
          '',
          'Document each route in backend/openapi.json (and run `npm run openapi:generate` if needed).',
          'Do not add new routes to backend/tests/unit/openapi-route-baseline.json.',
        ].join('\n'),
      );
    }

    if (staleBaseline.length > 0) {
      throw new Error(
        [
          `${staleBaseline.length} baseline entry(ies) in backend/tests/unit/openapi-route-baseline.json are stale:`,
          ...staleBaseline.map(({ route, reason }) => `  - ${route} (${reason})`),
          '',
          'Remove these entries from backend/tests/unit/openapi-route-baseline.json so the baseline only shrinks.',
        ].join('\n'),
      );
    }
  });

  it('detects an undocumented dummy route and normalises :param on both sides', () => {
    const dummyApp = express();
    const dummyRouter = express.Router();
    dummyRouter.get('/:itemId/details', (_req, res) => res.sendStatus(200));
    dummyRouter.post('/dummy-action', (_req, res) => res.sendStatus(201));
    dummyApp.use('/dummy', dummyRouter);
    dummyApp.get('/calendar/:token.ics', (_req, res) => res.sendStatus(200));

    const prefixes = new Map<RouterHandler, string>([
      [dummyRouter as unknown as RouterHandler, '/dummy'],
    ]);
    const { routes: mounted } = collectMountedRoutes(dummyApp, prefixes);
    const specRoutes = collectSpecRoutes({
      paths: {
        '/dummy/:itemId/details': { get: {} },
        '/calendar/{token}.ics': { get: {} },
      },
    });

    const diff = compareRoutesAgainstSpec(mounted, specRoutes, []);
    expect(diff.undocumented).toEqual(['POST /dummy/dummy-action']);
    expect(diff.staleBaseline).toEqual([]);
  });

  it('flags baseline entries once documented in the spec or removed from the app', () => {
    const mounted = ['GET /orders/mine', 'POST /orders/{id}/dispute'];
    const specRoutes = collectSpecRoutes({
      paths: {
        '/orders/mine': { get: {} },
      },
    });
    const baseline = ['GET /orders/mine', 'POST /orders/{id}/dispute', 'DELETE /orders/{id}/legacy'];

    const diff = compareRoutesAgainstSpec(mounted, specRoutes, baseline);
    expect(diff.undocumented).toEqual([]);
    expect(diff.staleBaseline).toEqual([
      { route: 'DELETE /orders/{id}/legacy', reason: 'unmounted' },
      { route: 'GET /orders/mine', reason: 'documented' },
    ]);
  });
});
