/**
 * Path-template helpers shared by the OpenAPI generator and its tests.
 *
 * Express route strings use `:param`; OpenAPI path templates use `{param}`.
 * To OpenAPI tooling a `:param` key is a literal path segment, not a template,
 * so the generated contract must never contain one.
 */

/** Turn an Express route string into an OpenAPI path template. */
export function toPathTemplate(route) {
  return route.replace(/:([A-Za-z0-9_]+)/gu, '{$1}');
}

/** Path keys that still use Express-style `:param` segments. */
export function findExpressStylePaths(paths) {
  return Object.keys(paths).filter((path) => path.includes(':'));
}

/**
 * Fail when the contract still has Express-style templates. The offending
 * paths are named so the fix is obvious from the error alone.
 */
export function assertPathTemplates(paths) {
  const offending = findExpressStylePaths(paths);
  if (offending.length === 0) return;
  throw new Error(
    `OpenAPI paths must use {param} templates, not Express :param segments. Offending path(s): ${offending.join(', ')}`,
  );
}
