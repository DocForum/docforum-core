// facilities repositories — data access only. Other modules must not import
// from here directly; go through services/. Reads that the payments module
// needs inside its own transaction take a Prisma client so the price snapshot
// and the intent write commit (or roll back) together.
//
// The distance query (issue #74) lives here: the patient's `near`
// coordinates are used as bind parameters and nothing else — never stored,
// never echoed back.
import { prisma } from '../../../db/prisma-client';
import { Prisma } from '@prisma/client';
import type { OpeningHours } from '../opening-hours';
import type { CapabilityType, FacilityType } from '@prisma/client';

/** Any Prisma client: the shared one, or a transaction's. */
export type Db = Prisma.TransactionClient | typeof prisma;

export function findFacilityProfileByUserId(userId: string) {
  return prisma.facilityProfile.findUnique({ where: { userId } });
}

export function findFacilityProfileById(id: string, db: Db = prisma) {
  return db.facilityProfile.findUnique({
    where: { id },
    include: { user: { select: { deactivatedAt: true } } },
  });
}

/** Every version of the facility's price list, newest first. Optionally
 * narrowed to one catalog item and/or asset. */
export function listPriceHistory(
  facilityId: string,
  filters: { catalogItemCode?: string; asset?: string } = {},
  db: Db = prisma,
) {
  return db.facilityPrice.findMany({
    where: {
      facilityId,
      ...(filters.catalogItemCode ? { catalogItemCode: filters.catalogItemCode } : {}),
      ...(filters.asset ? { asset: filters.asset } : {}),
    },
    orderBy: [{ catalogItemCode: 'asc' }, { asset: 'asc' }, { effectiveFrom: 'desc' }],
  });
}

/** Every version of one catalog item/asset for a facility, newest first —
 * `selectCurrentPrice` narrows it to the version in force at a timestamp. */
export function findPriceVersions(
  facilityId: string,
  catalogItemCode: string,
  asset: string,
  db: Db = prisma,
) {
  return db.facilityPrice.findMany({
    where: { facilityId, catalogItemCode, asset },
    orderBy: { effectiveFrom: 'desc' },
  });
}

/** Current price rows ("effectiveFrom <= at") for many facilities at once,
 * newest first, so the eligible-facility query is one round trip. */
export function findPriceVersionsForFacilities(
  facilityIds: string[],
  catalogItemCode: string,
  asset: string,
  at: Date,
  db: Db = prisma,
) {
  if (facilityIds.length === 0) return Promise.resolve([]);
  return db.facilityPrice.findMany({
    where: {
      facilityId: { in: facilityIds },
      catalogItemCode,
      asset,
      effectiveFrom: { lte: at },
    },
    orderBy: { effectiveFrom: 'desc' },
  });
}

/** Appends a price version. Never updates an existing row — history stays. */
export function createPriceVersion(
  db: Db,
  data: {
    facilityId: string;
    catalogItemCode: string;
    asset: string;
    amount: bigint;
    effectiveFrom: Date;
    retired?: boolean;
  },
) {
  return db.facilityPrice.create({ data });
}

/** Appends many price versions in one statement (issue #372). Callers own the
 * transaction so the whole import is all-or-nothing. */
export function createPriceVersions(
  db: Db,
  facilityId: string,
  rows: Array<{
    catalogItemCode: string;
    asset: string;
    amount: bigint;
    effectiveFrom: Date;
  }>,
) {
  return db.facilityPrice.createManyAndReturn({
    data: rows.map((row) => ({ facilityId, ...row })),
  });
}

/** Conditional update for facility profile fields (issue #319).
 * Returns the updated row or null on a version conflict. */
export function updateFacilityProfile(
  id: string,
  version: number,
  data: {
    name?: string;
    address?: string;
    latitude?: number;
    longitude?: number;
    openingHours?: OpeningHours | null;
    timeZone?: string | null;
    contactPhone?: string | null;
    stepFreeAccess?: boolean | null;
    accessibleToilet?: boolean | null;
    accessibleParking?: boolean | null;
    hearingLoop?: boolean | null;
  },
  db: Db = prisma,
) {
  return db.facilityProfile
    .updateManyAndReturn({
      where: { id, version },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.address !== undefined ? { address: data.address } : {}),
        ...(data.latitude !== undefined ? { latitude: data.latitude } : {}),
        ...(data.longitude !== undefined ? { longitude: data.longitude } : {}),
        ...(data.openingHours !== undefined
          ? {
              openingHours:
                data.openingHours === null
                  ? Prisma.DbNull
                  : (data.openingHours as unknown as Prisma.InputJsonValue),
            }
          : {}),
        ...(data.timeZone !== undefined ? { timeZone: data.timeZone } : {}),
        ...(data.contactPhone !== undefined ? { contactPhone: data.contactPhone } : {}),
        ...(data.stepFreeAccess !== undefined ? { stepFreeAccess: data.stepFreeAccess } : {}),
        ...(data.accessibleToilet !== undefined ? { accessibleToilet: data.accessibleToilet } : {}),
        ...(data.accessibleParking !== undefined ? { accessibleParking: data.accessibleParking } : {}),
        ...(data.hearingLoop !== undefined ? { hearingLoop: data.hearingLoop } : {}),
        version: { increment: 1 },
      },
    })
    .then((rows) => rows[0] ?? null);
}

/** Capability management (issue #320) */

export function findCapabilityById(id: string, db: Db = prisma) {
  return db.facilityCapability.findUnique({ where: { id } });
}

export async function addCapability(
  db: Db,
  facilityProfileId: string,
  capability: { capabilityType: CapabilityType; detail: string | null },
) {
  return db.facilityCapability.create({ data: { facilityProfileId, ...capability } });
}

export async function removeCapability(db: Db, capabilityId: string) {
  return db.facilityCapability.delete({ where: { id: capabilityId } });
}

export function getFacilityNamesByIds(ids: string[], db: Db = prisma) {
  if (ids.length === 0) return Promise.resolve([]);
  return db.facilityProfile.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
}

// --- Eligible-facility query (issues #14 + #74) ---------------------------

export interface EligibleFacilityRow {
  id: string;
  name: string;
  type: FacilityType;
  address: string | null;
  distanceKm: number | null;
  openingHours: unknown;
  timeZone: string | null;
  contactPhone: string | null;
  stepFreeAccess: boolean | null;
  accessibleToilet: boolean | null;
  accessibleParking: boolean | null;
  hearingLoop: boolean | null;
  /** Populated only when `filters.price` is set (sort=price, issue #523) —
   * the price resolved in the same query, used both to order and to avoid a
   * second round trip for the rows this query already priced. */
  priceAmount: bigint | null;
  priceRetired: boolean | null;
  priceEffectiveFrom: Date | null;
}

export interface EligibleFacilityFilters {
  /** Facility kind (issue #14) — omit to search every kind. */
  type?: FacilityType;
  /** Capability the facility must hold (fail closed: no capability row,
   * no result). The service derives it from `type` when only that is given. */
  capabilityType?: CapabilityType;
  detail?: string;
  /** Patient's query point — bind parameters only, never stored (issue #74). */
  near?: { lat: number; lng: number };
  radiusKm?: number;
  /** Omitted only by the service's openNow path, which filters in memory
   * before applying the caller's limit to avoid truncating open facilities. */
  limit?: number;
  /** Issue #526: case-insensitive substring match on `name`, trigram-indexed
   * (`FacilityProfile_name_trgm_idx`). Already trimmed/length-checked by the
   * validation layer; `%`/`_` are escaped here so a literal search string
   * can't be read as an ILIKE wildcard. */
  q?: string;
  /** Issue #523: `price` sorts ascending with price-on-request facilities
   * last, ties broken by distance then id — `distance` (default) is
   * unchanged pre-existing behavior. */
  sort?: 'distance' | 'price';
  /** Required together with `sort: 'price'` — a single catalogItemCode+asset
   * pair (prices in different assets aren't comparable) resolved in the same
   * query so `limit` returns the cheapest N, not the nearest N re-sorted. */
  price?: { catalogItemCode: string; asset: string; at: Date };
  /** Issue #521: require each of these accessibility columns to be exactly
   * `true` — `null` ("unknown") and `false` both fail the filter. */
  accessible?: ('stepFreeAccess' | 'accessibleToilet' | 'accessibleParking' | 'hearingLoop')[];
}

/** Escapes `\`, `%` and `_` so a caller-supplied substring is matched
 * literally under `ILIKE ... ESCAPE '\'` rather than as wildcards. */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Mean km per degree of latitude — slightly less than the equatorial
 * 110.574 so the bounding box is always a superset of the true radius
 * circle. */
const KM_PER_DEG_LAT = 110.574;
/** Max km per degree of longitude (at the equator) — using the maximum
 * makes the longitude box a superset at every latitude. */
const KM_PER_DEG_LNG = 111.32;
/** Earth radius, km. Same value the SQL haversine below uses. */
const EARTH_RADIUS_KM = 6371;

/**
 * Qualified facilities, optionally sorted by distance from `near`
 * (PRD FR-13 / issue #74).
 *
 * Why an indexed bounding box + in-SQL haversine and not PostGIS:
 * Postgres without the PostGIS extension (the Render free-tier preview,
 * any bare local DB, `prisma migrate deploy` on CI) can't rely on
 * geometry types, and adding an extension to every deployment for one
 * ORDER BY is exactly the kind of infra ceremony ARCHITECTURE.md §6.3
 * warns against. The composite index on (latitude, longitude) bounds the
 * scan to the ~box rows; haversine over those rows is exact, so the
 * result is identical to a true-radius query — the box only has to be a
 * superset of the circle, which the constants above guarantee.
 *
 * Facilities WITHOUT coordinates are never excluded by the spatial
 * filter — they appear, sorted last (issue #74 edge case). NULL sorts
 * last via `NULLS LAST`.
 */
export function listEligibleFacilityProfiles(
  filters: EligibleFacilityFilters,
): Promise<EligibleFacilityRow[]> {
  const type = filters.type ?? null;
  const capabilityType = filters.capabilityType ?? null;
  const detail = filters.detail ?? null;

  const typeFilter = Prisma.sql`(
    ${type}::text IS NULL
    OR fp."type"::text = ${type}::text
  )`;

  const capabilityFilter = Prisma.sql`(
    ${capabilityType}::text IS NULL
    OR EXISTS (
      SELECT 1 FROM "FacilityCapability" fc
      WHERE fc."facilityProfileId" = fp."id"
        AND fc."capabilityType"::text = ${capabilityType}
        AND (${detail}::text IS NULL OR lower(fc."detail") = lower(${detail}::text))
    )
  )`;

  // Issue #526: an optional case-insensitive substring match on the name,
  // backed by the trigram GIN index. Applied as a plain AND alongside type/
  // capability — it narrows the qualification filter, never widens it, so a
  // name match can never surface a facility that fails closed on capability
  // (issue #14's fail-closed guarantee is unaffected).
  const nameFilter = filters.q === undefined
    ? Prisma.empty
    : Prisma.sql`AND fp."name" ILIKE ${'%' + escapeLikePattern(filters.q) + '%'} ESCAPE '\\'`;

  const limitFilter = filters.limit === undefined ? Prisma.empty : Prisma.sql`LIMIT ${filters.limit}`;

  // Issue #523: when sorting by price, the price in force is resolved in
  // this same query (a LEFT JOIN LATERAL mirroring `selectCurrentPrice`'s
  // "latest effectiveFrom <= at" rule) so the ORDER BY/LIMIT below operate on
  // the true cheapest-first order, not a re-sort of an already distance-
  // limited page.
  const price = filters.sort === 'price' ? filters.price : undefined;
  const priceJoin = price === undefined
    ? Prisma.empty
    : Prisma.sql`LEFT JOIN LATERAL (
        SELECT fpr."amount", fpr."retired", fpr."effectiveFrom"
        FROM "FacilityPrice" fpr
        WHERE fpr."facilityId" = fp."id"
          AND fpr."catalogItemCode" = ${price.catalogItemCode}
          AND fpr."asset" = ${price.asset}
          AND fpr."effectiveFrom" <= ${price.at}::timestamptz
        ORDER BY fpr."effectiveFrom" DESC
        LIMIT 1
      ) price ON true`;
  const priceSelect = price === undefined
    ? Prisma.sql`NULL::bigint AS "priceAmount", NULL::boolean AS "priceRetired", NULL::timestamp AS "priceEffectiveFrom"`
    : Prisma.sql`price."amount" AS "priceAmount", price."retired" AS "priceRetired", price."effectiveFrom" AS "priceEffectiveFrom"`;
  // Price-on-request (no row, or the current row is a retirement) sorts
  // last; among priced facilities, cheapest first; ties broken by distance
  // then id, so the order is fully deterministic for pagination/limit.
  const priceOrderBy = Prisma.sql`("priceAmount" IS NULL OR "priceRetired") ASC, "priceAmount" ASC, "distanceKm" ASC NULLS LAST, "id" ASC`;

  // Issue #521: each requested attribute must be exactly TRUE — a plain
  // column reference, not `IS NOT DISTINCT FROM`, so NULL ("unknown") and
  // FALSE both fail to match, same as the Postgres boolean column semantics
  // already in use elsewhere in this query.
  const accessibleFilter = (filters.accessible ?? []).length === 0
    ? Prisma.empty
    : Prisma.join(
        (filters.accessible ?? []).map((column) => Prisma.sql`AND fp.${Prisma.raw(`"${column}"`)} = TRUE`),
        ' ',
      );

  if (!filters.near) {
    const orderBy = price === undefined ? Prisma.sql`"name" ASC` : priceOrderBy;
    // Wrapped in a CTE (not a plain SELECT ... ORDER BY) on purpose: Postgres
    // only resolves a bare output-column alias in ORDER BY (e.g. a lone
    // `"distanceKm"`), not one used inside a larger expression like
    // `("priceAmount" IS NULL OR "priceRetired")` — there it looks for an
    // *input* column instead and fails with "column does not exist" (42703),
    // since "priceAmount" is just this query's own output alias, not a real
    // column of fp/u/price. Once this is a derived table ("qualified"), its
    // output columns become genuine input columns of the outer SELECT, so
    // the same ORDER BY expression resolves correctly either way.
    return prisma.$queryRaw<EligibleFacilityRow[]>(Prisma.sql`
      WITH qualified AS (
        SELECT
          fp."id", fp."name", fp."type"::text AS "type", fp."address",
          NULL::float8 AS "distanceKm", fp."openingHours", fp."timeZone",
          fp."contactPhone", fp."stepFreeAccess", fp."accessibleToilet",
          fp."accessibleParking", fp."hearingLoop",
          ${priceSelect}
        FROM "FacilityProfile" fp
        JOIN "User" u ON u."id" = fp."userId"
        ${priceJoin}
        WHERE u."deactivatedAt" IS NULL
          AND ${typeFilter} AND ${capabilityFilter} ${nameFilter}
          ${accessibleFilter}
      )
      SELECT * FROM qualified
      ORDER BY ${orderBy}
      ${limitFilter}
    `);
  }

  const { lat, lng } = filters.near;
  const radiusKm = filters.radiusKm ?? null;
  // NOTE (Prisma 7 / driver adapters): bound params travel with an
  // unspecified type OID, so Postgres does the type inference. Expressions
  // like `${lat} - ${boxLat}` are `unknown - unknown` — an operator Postgres
  // refuses as ambiguous (42725). So: the box bounds are arithmetically
  // precomputed here in JS, and every numeric param that reaches the SQL
  // carries an explicit `::float8`.
  // Bounding-box half-extents in degrees. Guarded against division by
  // ~0 near the poles (box just becomes enormous — still a superset).
  const boxLat = (radiusKm ?? 0) / KM_PER_DEG_LAT;
  const boxLng = (radiusKm ?? 0) / Math.max(Math.abs(Math.cos((lat * Math.PI) / 180)), 1e-9) / KM_PER_DEG_LNG;

  // When no radius is given the box can't be prefiltered either — the
  // full scan still computes exact distances and sorts, which is fine at
  // the scale this v1 targets (thousands of facilities, measured in the
  // integration test).
  const boxFilter =
    radiusKm === null
      ? Prisma.empty
      : Prisma.sql`AND (
          fp."latitude" IS NULL OR fp."longitude" IS NULL
          OR (
            fp."latitude" BETWEEN ${lat - boxLat}::float8 AND ${lat + boxLat}::float8
            AND fp."longitude" BETWEEN ${lng - boxLng}::float8 AND ${lng + boxLng}::float8
          )
        )`;

  const radiusFilter =
    radiusKm === null ? Prisma.empty : Prisma.sql`WHERE "distanceKm" IS NULL OR "distanceKm" <= ${radiusKm}::float8`;

  const nearOrderBy = price === undefined ? Prisma.sql`"distanceKm" ASC NULLS LAST, "name" ASC` : priceOrderBy;

  return prisma.$queryRaw<EligibleFacilityRow[]>(Prisma.sql`
    WITH scored AS (
      SELECT
        fp."id", fp."name", fp."type"::text AS "type", fp."address",
        CASE
          WHEN fp."latitude" IS NULL OR fp."longitude" IS NULL THEN NULL
          ELSE 2 * ${EARTH_RADIUS_KM}::float8 * asin(least(1.0, sqrt(
            power(sin(radians(fp."latitude" - ${lat}::float8) / 2), 2)
            + cos(radians(${lat}::float8)) * cos(radians(fp."latitude"))
              * power(sin(radians(fp."longitude" - ${lng}::float8) / 2), 2)
          )))
        END AS "distanceKm",
        fp."openingHours", fp."timeZone", fp."contactPhone", fp."stepFreeAccess",
        fp."accessibleToilet", fp."accessibleParking", fp."hearingLoop",
        ${priceSelect}
      FROM "FacilityProfile" fp
      JOIN "User" u ON u."id" = fp."userId"
      ${priceJoin}
      WHERE u."deactivatedAt" IS NULL
        AND ${typeFilter} AND ${capabilityFilter} ${nameFilter}
        ${accessibleFilter}
      ${boxFilter}
    )
    SELECT * FROM scored
    ${radiusFilter}
    ORDER BY ${nearOrderBy}
    ${limitFilter}
  `);
}

// --- Admin directory (issue #524) -----------------------------------------

export interface AdminFacilityQuery {
  type?: FacilityType;
  capabilityType?: CapabilityType;
  detail?: string;
  q?: string;
  hasLocation?: boolean;
  /** Keyset position: return facilities strictly older than this one. */
  before?: { createdAt: Date; id: string };
  take: number;
}

/**
 * One keyset page of the facility directory (issue #524). Deactivation is
 * NOT resolved here — this module must not read `User` for that; the
 * service layer calls `usersService.getAccountStatusesByIds` with the ids
 * this returns.
 */
export function findAdminFacilitiesPage(query: AdminFacilityQuery) {
  const where: Prisma.FacilityProfileWhereInput = {};
  if (query.type) where.type = query.type;
  if (query.q) where.name = { contains: query.q, mode: 'insensitive' };
  if (query.hasLocation === true) where.latitude = { not: null };
  if (query.hasLocation === false) where.latitude = null;
  if (query.capabilityType || query.detail) {
    where.capabilities = {
      some: {
        ...(query.capabilityType ? { capabilityType: query.capabilityType } : {}),
        ...(query.detail ? { detail: query.detail } : {}),
      },
    };
  }
  if (query.before) {
    where.OR = [
      { createdAt: { lt: query.before.createdAt } },
      { createdAt: query.before.createdAt, id: { lt: query.before.id } },
    ];
  }
  return prisma.facilityProfile.findMany({
    where,
    select: {
      id: true,
      name: true,
      type: true,
      address: true,
      latitude: true,
      longitude: true,
      createdAt: true,
      userId: true,
      capabilities: { select: { capabilityType: true, detail: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: query.take,
  });
}

// --- Account creation (issue #14, admin-only) -----------------------------
// These run on the caller's transaction client: a facility account is a
// User + FacilityProfile + its capabilities or nothing — a half-created
// account is a login that can never be matched to a profile.

export function createFacilityUser(
  db: Db,
  data: { email: string; passwordHash: string; emailVerifiedAt: Date },
) {
  return db.user.create({
    data: { email: data.email, passwordHash: data.passwordHash, role: 'facility', emailVerifiedAt: data.emailVerifiedAt },
  });
}

export function createFacilityProfile(
  db: Db,
  data: { userId: string; name: string; type: FacilityType; contactPhone?: string },
) {
  return db.facilityProfile.create({ data });
}

/** Caps live here too: the DB unique index treats two NULL details as
 * distinct rows, so de-duplication is this module's job. */
export async function createFacilityCapabilities(
  db: Db,
  facilityProfileId: string,
  capabilities: { capabilityType: CapabilityType; detail: string | null }[],
) {
  const byKey = new Map<string, { capabilityType: CapabilityType; detail: string | null }>();
  for (const capability of capabilities) {
    byKey.set(`${capability.capabilityType}|${capability.detail ?? ''}`, capability);
  }
  if (byKey.size === 0) return [];
  await db.facilityCapability.createMany({
    data: [...byKey.values()].map((capability) => ({ facilityProfileId, ...capability })),
  });
  return db.facilityCapability.findMany({
    where: { facilityProfileId },
    orderBy: [{ capabilityType: 'asc' }, { detail: 'asc' }],
  });
}
