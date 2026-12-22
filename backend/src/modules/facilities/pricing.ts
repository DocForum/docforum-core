// Pure pricing helpers for the facilities module — no database, no HTTP.
// Everything that decides *which* price applies lives here so it can be
// unit-tested without Postgres and reused by the payments snapshot path.
import { HttpError } from '../../http-error';

/**
 * Asset identifier for native XLM quotes. Stellar's native asset has no
 * issuer; v1 PaymentIntents are native-XLM only (see ARCHITECTURE.md §4), so
 * a facility price without an explicit asset is quoted in native XLM.
 */
export const NATIVE_PRICE_ASSET = 'native';

/** A stored price version, narrowed to what selection needs. */
export interface PriceVersion {
  id?: string;
  effectiveFrom: Date;
  amount: bigint;
  retired?: boolean;
}

/**
 * The version in force at `at`: the latest row whose `effectiveFrom` is not
 * after it. Rows are expected newest-first (as the repositories order them),
 * but this does not depend on that.
 *
 * A price effective exactly at `at` counts — a facility that publishes a new
 * price at 12:00 charges it from 12:00, not from the next instant.
 */
export function selectCurrentPrice<T extends PriceVersion>(versions: readonly T[], at: Date): T | undefined {
  let current: T | undefined;
  for (const version of versions) {
    if (version.effectiveFrom.getTime() > at.getTime()) continue;
    if (!current || version.effectiveFrom.getTime() > current.effectiveFrom.getTime()) {
      current = version;
    }
  }
  return current;
}

/** Parses an `effectiveFrom` body value; defaults to "now". */
export function parseEffectiveFrom(value: string | Date | undefined, now = new Date()): Date {
  if (value === undefined) return now;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new HttpError('INVALID_EFFECTIVE_FROM', 'effectiveFrom must be a valid ISO-8601 timestamp.');
  }
  return date;
}

/**
 * The error for "this facility has not published a price for that item".
 * 422 with a stable `PRICE_ON_REQUEST` code so clients can render the
 * documented "price on request" state instead of treating it as a failure to
 * charge.
 */
export function priceOnRequestError(catalogItemCode: string): HttpError {
  return new HttpError(
    'PRICE_ON_REQUEST',
    `This facility has no price for '${catalogItemCode}' yet — price on request.`);
}

/** Issue #372: bulk CSV import limits. */
export const MAX_BULK_PRICE_ROWS = 500;
export const MAX_BULK_PRICE_CSV_BYTES = 256 * 1024;
export const PRICE_CSV_COLUMNS = ['catalogItemCode', 'asset', 'amount', 'effectiveFrom'] as const;

export interface ParsedPriceCsvRow {
  /** 1-based physical line number in the uploaded CSV, for error reporting. */
  row: number;
  catalogItemCode: string;
  asset: string | undefined;
  amount: string;
  effectiveFrom: string | undefined;
}

export interface PriceCsvRowError {
  row: number;
  message: string;
}

export interface PriceCsvParseResult {
  rows: ParsedPriceCsvRow[];
  errors: PriceCsvRowError[];
}

/**
 * Pure CSV parser for the bulk price import (issue #372). Expects the header
 * `catalogItemCode,asset,amount,effectiveFrom` and does not interpret field
 * values — the service validates every field with the same single-price
 * rules, so bulk and single-price validation cannot drift.
 */
export function parsePriceCsv(csv: string): PriceCsvParseResult {
  const rows: ParsedPriceCsvRow[] = [];
  const errors: PriceCsvRowError[] = [];
  const lines = csv.split(/\r?\n/);
  let headerSeen = false;

  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1;
    const rawLine = lines[index]!.trim();
    if (rawLine === '') continue;

    if (!headerSeen) {
      headerSeen = true;
      const columns = rawLine.split(',').map((column) => column.trim());
      const matches = columns.length === PRICE_CSV_COLUMNS.length && columns.every((column, i) => column === PRICE_CSV_COLUMNS[i]);
      if (!matches) {
        errors.push({ row: lineNumber, message: `Header must be ${PRICE_CSV_COLUMNS.join(',')}.` });
        return { rows, errors };
      }
      continue;
    }

    const columns = rawLine.split(',').map((column) => column.trim());
    if (columns.length !== PRICE_CSV_COLUMNS.length) {
      errors.push({ row: lineNumber, message: `Row must have ${PRICE_CSV_COLUMNS.length} columns (${PRICE_CSV_COLUMNS.join(',')}).` });
      continue;
    }
    rows.push({
      row: lineNumber,
      catalogItemCode: columns[0]!,
      asset: columns[1] ? columns[1] : undefined,
      amount: columns[2]!,
      effectiveFrom: columns[3] ? columns[3] : undefined,
    });
  }

  if (!headerSeen) {
    errors.push({ row: 1, message: `Header must be ${PRICE_CSV_COLUMNS.join(',')}.` });
  }
  return { rows, errors };
}

/** 422 for a retired item — a stable `ITEM_RETIRED` code so callers
 * distinguish "never had a price" from "stopped offering this item". */
export function itemRetiredError(catalogItemCode: string): HttpError {
  return new HttpError(
    'ITEM_RETIRED',
    `This facility no longer offers '${catalogItemCode}'.`);
}
