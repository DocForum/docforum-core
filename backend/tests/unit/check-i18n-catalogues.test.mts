// The message catalogue check, `npm run i18n:check` (issue #465): key parity,
// ICU syntax, matching placeholders and known `errors.<CODE>` keys, run
// against the small fixture catalogues in tests/fixtures/i18n-catalogues/.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { ERROR_CATALOGUE } from '../../src/error-catalogue.js';
// An ES module script, hence the .mts extension of this test file.
import { checkCatalogues, messageArguments, readErrorCodes } from '../../scripts/check-i18n-catalogues.mjs';

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const script = path.join(backend, 'scripts/check-i18n-catalogues.mjs');
const fixtures = path.join(backend, 'tests/fixtures/i18n-catalogues');
const fixtureCatalogue = path.join(fixtures, 'error-catalogue.ts');
const realMessages = path.join(backend, 'src/i18n/messages');
const realCatalogue = path.join(backend, 'src/error-catalogue.ts');

function run(messagesDir: string, errorCatalogue = fixtureCatalogue): { code: number; output: string } {
  try {
    const out = execFileSync(process.execPath, [script, '--messages-dir', messagesDir, '--error-catalogue', errorCatalogue], {
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return { code: 0, output: out };
  } catch (err) {
    const e = err as { status: number; stdout: string; stderr: string };
    return { code: e.status, output: e.stdout + e.stderr };
  }
}

let tmp: string | undefined;
afterEach(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  tmp = undefined;
});

describe('check-i18n-catalogues (issue #465)', () => {
  it('passes the good fixture, including a plural with different branches per locale', () => {
    expect(checkCatalogues({ messagesDir: path.join(fixtures, 'good'), errorCatalogueFile: fixtureCatalogue })).toEqual([]);
    const result = run(path.join(fixtures, 'good'));
    expect(result.code).toBe(0);
    expect(result.output).toContain('valid ICU syntax, matching placeholders and known error codes');
  });

  it('fails a translation that drops or renames a placeholder, naming the key and the argument', () => {
    const result = run(path.join(fixtures, 'missing-placeholder'));
    expect(result.code).toBe(1);
    expect(result.output).toContain(
      'fr: notifications.passwordReset.body: placeholders differ from en.json (missing {link}; extra {lien})',
    );
  });

  it('fails a message that is not valid ICU syntax', () => {
    const problems = checkCatalogues({ messagesDir: path.join(fixtures, 'bad-syntax'), errorCatalogueFile: fixtureCatalogue });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^fr: notifications\.passwordReset\.body: invalid ICU message syntax \(EXPECT_ARGUMENT_CLOSING_BRACE/);
    expect(run(path.join(fixtures, 'bad-syntax')).code).toBe(1);
  });

  it('fails an errors.<CODE> key whose code is not in the error catalogue, in every locale', () => {
    const result = run(path.join(fixtures, 'unknown-code'));
    expect(result.code).toBe(1);
    expect(result.output).toContain('en: errors.EMAIL_NOT_VERIFED: "EMAIL_NOT_VERIFED" is not an ErrorCode');
    expect(result.output).toContain('fr: errors.EMAIL_NOT_VERIFED: "EMAIL_NOT_VERIFED" is not an ErrorCode');
    expect(result.output).not.toContain('errors.EMAIL_NOT_VERIFIED:');
  });

  it('still reports missing and extra keys', () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-check-'));
    fs.writeFileSync(path.join(tmp, 'en.json'), JSON.stringify({ 'errors.NOT_FOUND': 'Not found.', a: 'A' }));
    fs.writeFileSync(path.join(tmp, 'fr.json'), JSON.stringify({ 'errors.NOT_FOUND': 'Introuvable.', b: 'B' }));
    expect(checkCatalogues({ messagesDir: tmp, errorCatalogueFile: fixtureCatalogue })).toEqual(['fr: missing [a], extra [b]']);
  });

  it('counts a plural or select as its one argument, plus the arguments inside its branches', () => {
    expect(messageArguments('Within {minutes, plural, one {# minute} other {# minutes}}: {link}', 'en')).toEqual(['link', 'minutes']);
    expect(messageArguments('{role, select, doctor {Dr {name}} other {{name}}}', 'en')).toEqual(['name', 'role']);
    expect(messageArguments("Cette langue n'est pas prise en charge.", 'fr')).toEqual([]);
    expect(() => messageArguments('{link', 'en')).toThrow();
  });

  it('refuses to pass when it can read no codes from the error catalogue', () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-check-'));
    const empty = path.join(tmp, 'error-catalogue.ts');
    fs.writeFileSync(empty, 'export const SOMETHING_ELSE = {};\n');
    const result = run(path.join(fixtures, 'good'), empty);
    expect(result.code).toBe(1);
    expect(result.output).toContain('no error codes found');
  });

  it('reads exactly the codes of the real ERROR_CATALOGUE from its source text', () => {
    const parsed = readErrorCodes(fs.readFileSync(realCatalogue, 'utf8'));
    expect(parsed).toEqual(Object.keys(ERROR_CATALOGUE));
  });

  it('passes the real catalogues', () => {
    expect(checkCatalogues({ messagesDir: realMessages, errorCatalogueFile: realCatalogue })).toEqual([]);
  });

  it('fails clearly when a placeholder is broken in the real fr.json (the review scenario)', () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-check-'));
    fs.copyFileSync(path.join(realMessages, 'en.json'), path.join(tmp, 'en.json'));
    const fr = JSON.parse(fs.readFileSync(path.join(realMessages, 'fr.json'), 'utf8')) as Record<string, string>;
    const key = 'notifications.passwordReset.body';
    expect(fr[key]).toContain('{link}');
    fr[key] = fr[key].replace('{link}', '');
    fs.writeFileSync(path.join(tmp, 'fr.json'), JSON.stringify(fr));
    const result = run(tmp, realCatalogue);
    expect(result.code).toBe(1);
    expect(result.output).toContain(`fr: ${key}: placeholders differ from en.json (missing {link})`);
  });
});
