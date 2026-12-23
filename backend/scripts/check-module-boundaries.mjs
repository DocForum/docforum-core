// Module boundary check (Phase 9, issue #340)
//
// Fails when a file in modules/A imports modules/B/repositories (or
// controllers/routes) for A != B. Existing violations go on an allowlist
// so the check can be introduced incrementally.

import fs from 'node:fs';
import path from 'node:path';

// The root of the src/modules directory
const MODULES_ROOT = path.resolve('src/modules');

// Protected directories that should never be imported from other modules
const PROTECTED_DIRS = new Set(['repositories', 'controllers', 'routes']);

// Allowlist: module name -> list of file paths that are known violations
const allowlist = new Map();

// Get the module name (e.g., "modules/referrals") from a file path
function getModuleName(filePath) {
  try {
    const rel = path.relative(MODULES_ROOT, filePath);
    const parts = rel.split(path.sep);
    if (parts.length >= 2) {
      return `modules/${parts[0]}/${parts[1]}`;
    }
    if (parts.length >= 1) {
      return `modules/${parts[0]}`;
    }
  } catch {
    // Unresolvable path: treat as outside any module.
  }
  return null;
}

// Resolve a relative import path and determine which module it belongs to
function resolveImportModule(importPath, fileDir) {
  try {
    // Resolve the relative path against the file's directory
    const resolved = path.resolve(fileDir, importPath);
    // Get the relative path from MODULES_ROOT
    const relFromRoot = path.relative(MODULES_ROOT, resolved);
    const parts = relFromRoot.split(path.sep);
    // parts could be: ['doctors', 'repositories', 'some-file.ts']
    // or ['doctors', 'some-file.ts']
    if (parts.length >= 2) {
      return `modules/${parts[0]}/${parts[1]}`;
    }
    if (parts.length >= 1) {
      return `modules/${parts[0]}`;
    }
  } catch {
    // Unresolvable path: treat as outside any module.
  }
  return null;
}

// Check if an import statement targets a protected directory of another module
function checkImportViolation(importPath, filePath) {
  const fileDir = path.dirname(filePath);
  const importingModule = getModuleName(filePath);

  if (importingModule === null) return null;

  // Resolve the import and find its module
  const targetModule = resolveImportModule(importPath, fileDir);

  if (targetModule === null) return null;

  // Check if the target is a protected directory
  for (const protectedDir of PROTECTED_DIRS) {
    // Check if the resolved path ends with /{protectedDir} or contains /{protectedDir}/
    const normalizedImport = importPath.trim();
    // Match patterns like: ../repositories, ../repositories/something,
    // ./repositories, ./repositories/something
    const regex = new RegExp(
      `^\\.\\./?${protectedDir}(/|$)|^\\.\\./?${protectedDir}(/|$)`,
      'i'
    );
    // Also match ./repositories
    const regex2 = new RegExp(
      `^\\./?${protectedDir}(/|$)|^\\./?${protectedDir}(/|$)`,
      'i'
    );

    if (regex.test(normalizedImport) || regex2.test(normalizedImport)) {
      // Make sure the target module is different from the importing module
      if (targetModule && targetModule !== importingModule) {
        return targetModule;
      }
    }
  }
  return null;
}

// Scan all TypeScript files in modules and build the file->module map
function scanModuleFiles() {
  const files = new Map(); // moduleName -> [filePaths]

  function walkDir(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') continue;
        walkDir(fullPath);
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.ts') || entry.name.endsWith('.js')) {
          const moduleName = getModuleName(fullPath);
          if (moduleName !== null) {
            if (!files.has(moduleName)) {
              files.set(moduleName, []);
            }
            files.get(moduleName).push(fullPath);
          }
        }
      }
    }
  }

  // Walk each top-level module directory
  const moduleEntries = fs.readdirSync(MODULES_ROOT, { withFileTypes: true });
  for (const entry of moduleEntries) {
    if (entry.isDirectory() && entry.name !== 'node_modules') {
      walkDir(path.join(MODULES_ROOT, entry.name));
    }
  }

  return files;
}

// Get all import statements from a file
function getImports(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const imports = new Set();

  // Match import statements: import X from '...' or import { X } from '...'
  // Also match: import * as X from '...'
  const importRegex = /import\s+[^{]*?from\s+['"]([^'"]+)['"]/g;
  let match;
  while ((match = importRegex.exec(content)) !== null) {
    imports.add(match[1]);
  }

  return imports;
}

// Issue #539: the top-level module name only (e.g. "referrals"), one level
// up from the finer `modules/<name>/<subdir>` granularity used elsewhere in
// this file, for the service-dependency graph.
function topLevelModuleName(filePath) {
  const rel = path.relative(MODULES_ROOT, filePath);
  const parts = rel.split(path.sep);
  return parts.length >= 1 ? parts[0] : null;
}

// Issue #539: does this import point at another module's `services`
// directory (the one sanctioned cross-module seam, AGENTS.md hard rule 4)?
// Returns that module's top-level name, or null.
function resolveServiceImportModule(importPath, fileDir) {
  if (!importPath.startsWith('.')) return null;
  const resolved = path.resolve(fileDir, importPath);
  const rel = path.relative(MODULES_ROOT, resolved);
  const parts = rel.split(path.sep);
  if (parts.length < 2 || parts[0].startsWith('..')) return null;
  if (parts[1] !== 'services') return null;
  return parts[0];
}

// Issue #539: build a module -> Set<module> graph of service-level
// dependencies ("A imports B's services"), plus any cycles found in it.
// Self-edges are dropped; the graph is otherwise exactly what the hard-rule-4
// boundary check already treats as the sanctioned cross-module path.
function buildServiceDependencyGraph(moduleFiles) {
  const edges = new Map(); // module -> Set<module>
  for (const [, files] of moduleFiles) {
    for (const filePath of files) {
      const fromModule = topLevelModuleName(filePath);
      if (!fromModule) continue;
      const fileDir = path.dirname(filePath);
      for (const importPath of getImports(filePath)) {
        const toModule = resolveServiceImportModule(importPath, fileDir);
        if (!toModule || toModule === fromModule) continue;
        if (!edges.has(fromModule)) edges.set(fromModule, new Set());
        edges.get(fromModule).add(toModule);
      }
    }
  }
  return edges;
}

// Issue #539: simple DFS cycle detection over the dependency graph. Returns
// each cycle once, as the ordered list of modules in it (first repeated at
// the end), de-duplicated regardless of which node in the cycle was visited
// first.
function findCycles(edges) {
  const cycles = [];
  const seenCycleKeys = new Set();
  const visiting = [];
  const visitingSet = new Set();
  const done = new Set();

  function visit(node) {
    if (done.has(node)) return;
    if (visitingSet.has(node)) {
      const start = visiting.indexOf(node);
      const cycle = [...visiting.slice(start), node];
      const key = [...new Set(cycle.slice(0, -1))].sort().join(',');
      if (!seenCycleKeys.has(key)) {
        seenCycleKeys.add(key);
        cycles.push(cycle);
      }
      return;
    }
    visiting.push(node);
    visitingSet.add(node);
    for (const next of edges.get(node) ?? []) {
      visit(next);
    }
    visiting.pop();
    visitingSet.delete(node);
    done.add(node);
  }

  for (const node of edges.keys()) {
    visit(node);
  }
  return cycles;
}

// Issue #539: render the service-dependency graph as a Mermaid flowchart,
// with any cycle's edges marked and listed below the diagram in text.
function renderModuleGraph(edges, cycles) {
  const modules = [...new Set([...edges.keys(), ...[...edges.values()].flatMap((set) => [...set])])].sort();
  const cycleEdgeKeys = new Set();
  for (const cycle of cycles) {
    for (let i = 0; i < cycle.length - 1; i++) {
      cycleEdgeKeys.add(`${cycle[i]}->${cycle[i + 1]}`);
    }
  }

  const lines = [
    '# Module dependency graph',
    '',
    'Generated from `backend/scripts/check-module-boundaries.mjs --graph` — do',
    'not hand-edit. Regenerate with `npm run docs:module-graph` in `backend/`.',
    '',
    'Each edge is a module importing another module\'s `services/` — the only',
    'sanctioned cross-module seam (AGENTS.md hard rule 4). An edge drawn with a',
    'thick arrow is part of a cycle, listed below the diagram; a cycle is',
    'surfaced here for visibility and does not fail this check.',
    '',
    '```mermaid',
    'flowchart LR',
  ];
  for (const module of modules) {
    lines.push(`    ${module}["${module}"]`);
  }
  for (const [from, tos] of edges) {
    for (const to of [...tos].sort()) {
      const arrow = cycleEdgeKeys.has(`${from}->${to}`) ? '==>' : '-->';
      lines.push(`    ${from} ${arrow} ${to}`);
    }
  }
  lines.push('```', '');

  if (cycles.length > 0) {
    lines.push('## Cycles');
    lines.push('');
    for (const cycle of cycles) {
      lines.push(`- ${cycle.join(' -> ')}`);
    }
  } else {
    lines.push('## Cycles', '', 'None found.');
  }
  lines.push('');

  return lines.join('\n');
}

const args = process.argv.slice(2);
const graphMode = args.includes('--graph');
const checkMode = args.includes('--check');
const GRAPH_OUT = path.resolve('..', 'docs', 'module-graph.md');

if (graphMode) {
  // Additive mode (issue #539): the boundary check below is unchanged and
  // still runs; this only adds the graph write/check on top.
  const moduleFiles = scanModuleFiles();
  const edges = buildServiceDependencyGraph(moduleFiles);
  const cycles = findCycles(edges);
  const rendered = renderModuleGraph(edges, cycles);

  if (checkMode) {
    let current = '';
    try {
      current = fs.readFileSync(GRAPH_OUT, 'utf8');
    } catch {
      current = '';
    }
    if (current !== rendered) {
      console.error(
        'docs/module-graph.md is out of date. Run `npm run docs:module-graph` in backend/ and commit the result.',
      );
      process.exit(1);
    }
    console.log('docs/module-graph.md matches the generated graph.');
    process.exit(0);
  }

  fs.writeFileSync(GRAPH_OUT, rendered);
  console.log(`Wrote ${GRAPH_OUT} (${edges.size} modules with outgoing edges, ${cycles.length} cycle(s)).`);
  process.exit(0);
}

const moduleFiles = scanModuleFiles();

console.log(
  `Scanned ${new Set(Object.values(moduleFiles).flat()).size} files across ${moduleFiles.size} modules`
);

// Check each file for protected imports
let violations = 0;

for (const [moduleName, files] of Object.entries(moduleFiles)) {
  const fileList = Array.isArray(files) ? files : [];
  for (const filePath of fileList) {
    const imports = getImports(filePath);

    for (const importPath of imports) {
      const targetModule = checkImportViolation(importPath, filePath);

      if (targetModule) {
        // Check if it's in the allowlist
        const allowlistedFiles = allowlist.get(targetModule) || [];
        const fileBasename = path.basename(filePath);
        const isAllowlisted = allowlistedFiles.some(
          (allowed) => path.basename(allowed) === fileBasename
        );

        if (!isAllowlisted) {
          console.error(
            `VIOLATION: ${filePath} (module ${moduleName}) imports from ${targetModule} protected directory (import: ${importPath})`
          );
          violations++;
        }
      }
    }
  }
}

// Print the allowlist for review
console.log('\n--- Allowlist ---');
for (const [module, files] of allowlist) {
  console.log(`${module}: ${files.join(', ')}`);
}

console.log(`\nTotal violations: ${violations}`);
process.exit(violations > 0 ? 1 : 0);