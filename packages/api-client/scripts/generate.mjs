#!/usr/bin/env node
// Writes src/types.ts from the committed backend contract (backend/openapi.json)
// with openapi-typescript. Run with `npm run generate` from packages/api-client;
// CI regenerates and fails on any diff, so the output must be deterministic.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import openapiTS, { astToString } from 'openapi-typescript';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const spec = JSON.parse(readFileSync(join(root, 'backend/openapi.json'), 'utf8'));

// The contract is scraped from Express routers, so some paths still use the
// `:param` form. OpenAPI tools read that as literal text, so translate it to
// `{param}` here rather than in the spec (the spec fix is a separate issue).
// A normalized path that already exists keeps its first (hand-authored) entry.
const paths = {};
for (const [path, item] of Object.entries(spec.paths)) {
  const normalized = path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
  paths[normalized] ??= item;
}
spec.paths = paths;

const header = [
  '// AUTO-GENERATED FROM backend/openapi.json — DO NOT EDIT.',
  '// Regenerate with: node packages/api-client/scripts/generate.mjs',
  '',
].join('\n');

const ast = await openapiTS(spec);
writeFileSync(join(root, 'packages/api-client/src/types.ts'), header + astToString(ast));
console.log('Wrote packages/api-client/src/types.ts');
