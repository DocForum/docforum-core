#!/usr/bin/env node
// PR check (issue #363): fail when the PR adds no valid changelog.d fragment,
// unless the PR carries the `no-changelog` label (changelog-fragment.yml skips
// the job for that label). Fork-safe: only needs git and read-only checkout.
//
//   node scripts/check-changelog-fragment.mjs <base-ref>
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { validateChangelogFragment } from './changelog-fragment.mjs';

const baseRef = process.argv[2] ?? 'origin/main';

let added;
try {
  added = execFileSync(
    'git',
    ['diff', '--name-only', '--diff-filter=A', `${baseRef}...HEAD`, '--', 'changelog.d'],
    { encoding: 'utf8' },
  )
    .trim()
    .split('\n')
    .filter(Boolean);
} catch (error) {
  console.error(`::error::Could not diff against ${baseRef}: ${error.message}`);
  process.exit(1);
}

const fragments = added
  .map((rel) => rel.replace(/^changelog\.d\//, ''))
  .filter((name) => name.endsWith('.md') && name !== 'README.md');

if (fragments.length === 0) {
  console.error(
    '::error::No new changelog.d/<issue-number>-<short-slug>.md fragment found. ' +
      'Add one in this PR, or add the `no-changelog` label to opt out.',
  );
  process.exit(1);
}

let failed = false;
for (const name of fragments) {
  const rel = `changelog.d/${name}`;
  const text = fs.readFileSync(rel, 'utf8');
  for (const error of validateChangelogFragment(name, text)) {
    console.error(`::error::${error}`);
    failed = true;
  }
}

if (failed) process.exit(1);
console.log(`Valid changelog fragment(s): ${fragments.map((name) => `changelog.d/${name}`).join(', ')}`);
