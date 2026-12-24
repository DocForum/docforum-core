#!/usr/bin/env node
// Message catalogue check (`npm run i18n:check`, issue #465).
//
// Fails when, for any locale catalogue in src/i18n/messages/:
//   • its keys differ from en.json (missing or extra keys);
//   • a message does not parse as ICU MessageFormat (intl-messageformat);
//   • a message uses a different set of ICU arguments than its English
//     source — a French reset email that drops `{link}` sends no link. A plural
//     or select (`{minutes, plural, ...}`) counts as its one argument
//     `minutes`; arguments nested inside its branches count too;
//   • an `errors.<CODE>` key names a code that is not in
//     src/error-catalogue.ts — `localizedErrorMessage` looks translations up
//     by code, so a typo there is silently never used.
//
// Where the error codes come from: plain `node` cannot import the TypeScript
// catalogue, and running this script through `tsx` would make every CI run pay
// for loading and transpiling a 2,600-line module. So the script reads the
// top-level keys of `ERROR_CATALOGUE` straight out of the source text (every
// entry is a `  CODE: {` line). It refuses to pass when it finds no codes, so a
// reformat of the catalogue cannot quietly switch the check off, and
// tests/unit/check-i18n-catalogues.test.ts asserts the parsed list equals
// `Object.keys(ERROR_CATALOGUE)` from the real module.
//
// Options (used by tests): --messages-dir <dir> --error-catalogue <file>
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IntlMessageFormat } from 'intl-messageformat';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_LOCALE = 'en';
const ERROR_KEY_PREFIX = 'errors.';

// AST node types from @formatjs/icu-messageformat-parser (TYPE enum).
const ARGUMENT_TYPES = new Set([1, 2, 3, 4]); // argument, number, date, time
const BRANCH_TYPES = new Set([5, 6]); // select, plural
const TAG_TYPE = 8;

/** Top-level keys of `ERROR_CATALOGUE` in the text of src/error-catalogue.ts. */
export function readErrorCodes(source) {
  const start = source.indexOf('export const ERROR_CATALOGUE = {');
  if (start === -1) return [];
  const end = source.indexOf('\n} as const', start);
  const body = source.slice(start, end === -1 ? undefined : end);
  return [...body.matchAll(/^ {2}([A-Z][A-Z0-9_]*)\s*:\s*\{/gm)].map((match) => match[1]);
}

/** ICU argument names a message uses, sorted. Throws on invalid ICU syntax. */
export function messageArguments(message, locale, { ignoreTag = false } = {}) {
  const names = new Set();
  const walk = (nodes) => {
    for (const node of nodes) {
      if (ARGUMENT_TYPES.has(node.type)) names.add(node.value);
      else if (BRANCH_TYPES.has(node.type)) {
        names.add(node.value);
        for (const option of Object.values(node.options)) walk(option.value);
      } else if (node.type === TAG_TYPE) {
        names.add(`<${node.value}>`);
        walk(node.children);
      }
    }
  };
  walk(new IntlMessageFormat(message, locale, undefined, { ignoreTag }).getAst());
  return [...names].sort();
}

function describeSyntaxError(err) {
  const reason = err instanceof Error ? err.message : String(err);
  const column = err?.location?.start?.column;
  return column ? `${reason} at column ${column}` : reason;
}

function readCatalogue(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/**
 * Every problem in the catalogues under `messagesDir`, as human-readable lines.
 * An empty list means the catalogues pass.
 */
export function checkCatalogues({ messagesDir, errorCatalogueFile }) {
  const problems = [];
  const files = readdirSync(messagesDir).filter((name) => name.endsWith('.json')).sort();
  const locales = files.map((name) => name.slice(0, -'.json'.length));
  if (!locales.includes(SOURCE_LOCALE)) {
    return [`${SOURCE_LOCALE}.json (the source catalogue) is missing from ${messagesDir}`];
  }

  const codes = new Set(readErrorCodes(readFileSync(errorCatalogueFile, 'utf8')));
  const catalogueName = path.relative(backendDir, errorCatalogueFile).replace(/\\/g, '/');
  if (codes.size === 0) {
    problems.push(`no error codes found in ${errorCatalogueFile}: expected "export const ERROR_CATALOGUE = {" with one "  CODE: {" line per code`);
  }

  const catalogues = Object.fromEntries(locales.map((locale) => [locale, readCatalogue(path.join(messagesDir, `${locale}.json`))]));
  const source = catalogues[SOURCE_LOCALE];

  // Arguments of each English message; null when it does not parse.
  const sourceArguments = {};
  for (const locale of [SOURCE_LOCALE, ...locales.filter((l) => l !== SOURCE_LOCALE)]) {
    const catalogue = catalogues[locale];

    if (locale !== SOURCE_LOCALE) {
      const missing = Object.keys(source).filter((key) => !(key in catalogue));
      const extra = Object.keys(catalogue).filter((key) => !(key in source));
      if (missing.length || extra.length) {
        problems.push(`${locale}: missing [${missing.join(', ')}], extra [${extra.join(', ')}]`);
      }
    }

    for (const [key, message] of Object.entries(catalogue)) {
      if (key.startsWith(ERROR_KEY_PREFIX) && codes.size > 0) {
        const code = key.slice(ERROR_KEY_PREFIX.length);
        if (!codes.has(code)) {
          problems.push(`${locale}: ${key}: "${code}" is not an ErrorCode in ${catalogueName}, so this translation is never used`);
        }
      }

      if (typeof message !== 'string') {
        problems.push(`${locale}: ${key}: message must be a string`);
        if (locale === SOURCE_LOCALE) sourceArguments[key] = null;
        continue;
      }

      let args;
      try {
        args = messageArguments(message, locale, { ignoreTag: key.endsWith('.html') });
      } catch (err) {
        problems.push(`${locale}: ${key}: invalid ICU message syntax (${describeSyntaxError(err)})`);
        if (locale === SOURCE_LOCALE) sourceArguments[key] = null;
        continue;
      }

      if (locale === SOURCE_LOCALE) {
        sourceArguments[key] = args;
        continue;
      }
      const expected = sourceArguments[key];
      if (!expected) continue; // key missing from en (reported above) or en itself is broken
      const missingArgs = expected.filter((name) => !args.includes(name));
      const extraArgs = args.filter((name) => !expected.includes(name));
      if (missingArgs.length || extraArgs.length) {
        const parts = [];
        if (missingArgs.length) parts.push(`missing ${missingArgs.map((name) => `{${name}}`).join(', ')}`);
        if (extraArgs.length) parts.push(`extra ${extraArgs.map((name) => `{${name}}`).join(', ')}`);
        problems.push(`${locale}: ${key}: placeholders differ from ${SOURCE_LOCALE}.json (${parts.join('; ')})`);
      }
    }
  }

  return problems;
}

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i !== -1 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : fallback;
}

function main() {
  const problems = checkCatalogues({
    messagesDir: arg('--messages-dir', path.join(backendDir, 'src/i18n/messages')),
    errorCatalogueFile: arg('--error-catalogue', path.join(backendDir, 'src/error-catalogue.ts')),
  });
  if (problems.length > 0) {
    console.error(`${problems.length} message catalogue problem(s):`);
    for (const problem of problems) console.error(`  ${problem}`);
    process.exitCode = 1;
    return;
  }
  console.log('Message catalogues have matching keys, valid ICU syntax, matching placeholders and known error codes.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
