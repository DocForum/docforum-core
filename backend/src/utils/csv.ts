// CSV encoding for downloads (issue #329). RFC 4180 quoting plus
// spreadsheet formula-injection protection (OWASP "CSV Injection"): a cell
// that starts with =, +, -, @, tab or carriage return is prefixed with a
// single quote so Excel/Sheets/LibreOffice treat it as text, never as a
// formula. Every cell goes through this — including ones we believe are
// safe today — so a future column can't reintroduce the hole.

const FORMULA_TRIGGER = /^[=+\-@\t\r]/;
const NEEDS_QUOTING = /[",\r\n]|^\s|\s$/;

/** Encodes one cell. `null`/`undefined` become an empty cell. */
export function csvCell(value: string | number | bigint | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (FORMULA_TRIGGER.test(text)) text = `'${text}`;
  return NEEDS_QUOTING.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Encodes one row, CRLF-terminated (RFC 4180). */
export function csvRow(values: ReadonlyArray<string | number | bigint | null | undefined>): string {
  return `${values.map(csvCell).join(',')}\r\n`;
}

// Issue #368: the single exact smallest-unit → decimal conversion lives in
// utils/stroops.ts; re-exported here so CSV callers keep their import.
export { formatSmallestUnit } from './stroops';
