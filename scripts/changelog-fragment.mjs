// Shared parsing and validation for changelog.d fragments (issues #363,
// and the entry formatter used by scripts/fold-changelog.mjs). Keeping the
// rules here means the PR check and the fold script can never disagree.

// `<issue-number>-<short-slug>.md`, e.g. 107-backup-restore-drill.md.
// Multiple comma-less issue numbers are accepted (311-312-...-slug.md).
const FILENAME_PATTERN = /^\d+(?:-\d+)*-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;

/**
 * Validate a fragment's filename and content against changelog.d/README.md.
 * Returns a list of human-readable errors (empty when the fragment is valid).
 */
export function validateChangelogFragment(filename, text) {
  const errors = [];
  if (filename === 'README.md' || !filename.endsWith('.md')) return errors;
  if (!FILENAME_PATTERN.test(filename)) {
    errors.push(
      `${filename}: filename must look like <issue-number>-<short-slug>.md (for example 107-backup-restore-drill.md).`,
    );
  }
  const trimmed = text.trim();
  if (!trimmed) {
    errors.push(`${filename}: fragment is empty.`);
    return errors;
  }
  const firstLine = trimmed.split('\n')[0];
  if (/^-\s/.test(firstLine)) {
    errors.push(`${filename}: do not start the entry with "- " (the fold script adds it).`);
  }
  if (/^\d{4}-\d{2}-\d{2}\b/.test(firstLine)) {
    errors.push(`${filename}: do not add a date line (the fold script dates entries from git history).`);
  }
  return errors;
}

/** Strip legacy leading "- " / date prefixes from fragment text before folding. */
export function stripLegacyFormatting(text) {
  return text
    .trim()
    .replace(/^-\s+/, '')
    .replace(/^\d{4}-\d{2}-\d{2}\s*[—-]+\s*/, '');
}
