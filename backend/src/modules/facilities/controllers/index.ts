import type { Request, Response } from 'express';
import { HttpError } from '../../../http-error';
import { getParam } from '../../../request-params';
import { auditActor } from '../../../middleware/request-id';
import { expectedVersion, setVersionEtag } from '../../../middleware/optimistic-concurrency';
import * as facilitiesService from '../services';
import {
  addCapabilitySchema,
  bulkImportQuerySchema,
  createFacilitySchema,
  createPriceVersionSchema,
  eligibleFacilitiesQuerySchema,
  facilityUpdateSchema,
  listAdminFacilitiesQuerySchema,
  priceFiltersSchema,
  retirePriceItemSchema,
} from '../validation';

/** BigInt does not serialize through JSON.stringify — every price response
 * crosses the boundary as a digit string, matching the payments API. */
function serializePrice(price: {
  id: string;
  facilityId: string;
  catalogItemCode: string;
  asset: string;
  amount: bigint;
  effectiveFrom: Date;
  createdAt: Date;
}) {
  return {
    id: price.id,
    facilityId: price.facilityId,
    catalogItemCode: price.catalogItemCode,
    asset: price.asset,
    amountStroops: price.amount.toString(),
    effectiveFrom: price.effectiveFrom.toISOString(),
    createdAt: price.createdAt.toISOString(),
  };
}

function serializeEligible(facility: facilitiesService.EligibleFacility) {
  return {
    facilityId: facility.facilityId,
    name: facility.name,
    type: facility.type,
    // Issue #74: address + per-facility distance. The patient's query
    // point is never part of this payload.
    address: facility.address,
    distanceKm: facility.distanceKm,
    openingHours: facility.openingHours,
    timeZone: facility.timeZone,
    contactPhone: facility.contactPhone,
    stepFreeAccess: facility.stepFreeAccess,
    accessibleToilet: facility.accessibleToilet,
    accessibleParking: facility.accessibleParking,
    hearingLoop: facility.hearingLoop,
    priceOnRequest: facility.priceOnRequest,
    price: facility.price
      ? {
          amountStroops: facility.price.amount.toString(),
          effectiveFrom: facility.price.effectiveFrom.toISOString(),
        }
      : null,
  };
}

/** GET /facilities/me — the signed-in facility owner's full profile (issue #319). */
export async function getOwnProfile(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const profile = await facilitiesService.getOwnFacilityProfile(req.user.id);
  setVersionEtag(res, profile.version);
  res.status(200).json(profile);
}

/** PATCH /facilities/me — update the facility's own profile (issue #319). */
export async function updateOwnProfile(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const input = facilityUpdateSchema.parse(req.body);
  const profile = await facilitiesService.updateOwnFacilityProfile(
    auditActor(req),
    expectedVersion(req),
    input,
  );
  setVersionEtag(res, profile.version);
  res.status(200).json(profile);
}

/** GET /facilities/me/prices — the signed-in facility owner's price list. */
export async function listOwnPrices(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const filters = priceFiltersSchema.parse(req.query);
  const facilityId = await facilitiesService.getOwnFacilityProfileId(req.user.id);
  const prices = await facilitiesService.listPrices(facilityId, filters);
  res.status(200).json({ prices: prices.map(serializePrice) });
}

/** POST /facilities/me/prices — publish a new version of a price. */
export async function createOwnPrice(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const body = createPriceVersionSchema.parse(req.body);
  const facilityId = await facilitiesService.getOwnFacilityProfileId(req.user.id);
  const price = await facilitiesService.createPriceVersion(auditActor(req), facilityId, body);
  res.status(201).json(serializePrice(price));
}

/**
 * POST /facilities/me/prices/bulk — bulk CSV import (issue #372). Accepts
 * `text/csv` raw bodies or JSON `{ csv }`, with `?dryRun=true` validating
 * without writing. Every row is validated with the single-price rules first;
 * valid rows are inserted all-or-nothing with one audit event.
 */
export async function bulkImportOwnPrices(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const query = bulkImportQuerySchema.parse(req.query);
  const csv = typeof req.body === 'string' ? req.body : (req.body as { csv?: unknown } | undefined)?.csv;
  if (typeof csv !== 'string') {
    throw new HttpError('INVALID_REQUEST', 'csv is required.');
  }
  const facilityId = await facilitiesService.getOwnFacilityProfileId(req.user.id);
  const result = await facilitiesService.bulkImportPriceVersions(auditActor(req), facilityId, {
    csv,
    dryRun: query.dryRun,
  });
  res.status(result.dryRun ? 200 : 201).json({
    dryRun: result.dryRun,
    rowCount: result.rowCount,
    prices: result.prices.map(serializePrice),
  });
}

/** GET /facilities/:facilityId/prices — any facility's price list (public). */
export async function listFacilityPrices(req: Request, res: Response) {
  const facilityId = getParam(req, 'facilityId');
  const filters = priceFiltersSchema.parse(req.query);
  const prices = await facilitiesService.listPrices(facilityId, filters);
  res.status(200).json({ prices: prices.map(serializePrice) });
}

/** GET /facilities/eligible — facilities of a type with their current price. */
export async function eligibleFacilities(req: Request, res: Response) {
  const query = eligibleFacilitiesQuerySchema.parse(req.query);
  const at = query.at === undefined ? undefined : new Date(query.at);
  if (at !== undefined && Number.isNaN(at.getTime())) {
    throw new HttpError('INVALID_TIMESTAMP', 'at must be a valid ISO-8601 timestamp.');
  }
  const facilities = await facilitiesService.listEligibleFacilities({ ...query, at });
  res.status(200).json({ facilities: facilities.map(serializeEligible) });
}

/** GET /admin/facilities — admin-only facility directory (issue #524). */
export async function listAdminFacilities(req: Request, res: Response) {
  const query = listAdminFacilitiesQuerySchema.parse(req.query);
  const { items, nextCursor } = await facilitiesService.listAdminFacilities(query);
  res.status(200).json({
    facilities: items.map((item) => ({
      ...item,
      createdAt: item.createdAt.toISOString(),
    })),
    nextCursor,
  });
}

/**
 * POST /facilities — create a facility account (admin-only; the gate is on
 * the route, mirroring doctor verification). The response echoes the created
 * profile and its capabilities; the password is hashed and never returned.
 */
export async function createFacility(req: Request, res: Response) {
  const body = createFacilitySchema.parse(req.body);
  const facility = await facilitiesService.createFacilityAccount(auditActor(req), body);
  res.status(201).json(facility);
}

/** POST /facilities/:facilityId/capabilities — admin adds a capability. */
export async function addCapability(req: Request, res: Response) {
  const facilityId = getParam(req, 'facilityId');
  const body = addCapabilitySchema.parse(req.body);
  const capability = await facilitiesService.addFacilityCapability(auditActor(req), facilityId, body);
  res.status(201).json(capability);
}

/** DELETE /facilities/:facilityId/capabilities/:capabilityId — admin removes. */
export async function removeCapability(req: Request, res: Response) {
  const facilityId = getParam(req, 'facilityId');
  const capabilityId = getParam(req, 'capabilityId');
  await facilitiesService.removeFacilityCapability(auditActor(req), facilityId, capabilityId);
  res.status(204).send();
}

export async function verifyOrder(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const token = String((req.body as { token?: unknown })?.token ?? '');
  if (!token) throw new HttpError('INVALID_REQUEST', 'token is required.');
  const result = await facilitiesService.verifyOrder(auditActor(req), token);
  res.status(200).json(result);
}

/** POST /facilities/me/prices/retire — facility retires an item. */
export async function retireOwnPriceItem(req: Request, res: Response) {
  if (!req.user) throw new HttpError('AUTHENTICATION_REQUIRED', 'Authentication required.');
  const body = retirePriceItemSchema.parse(req.body);
  const facilityId = await facilitiesService.getOwnFacilityProfileId(req.user.id);
  const price = await facilitiesService.retirePriceItem(auditActor(req), facilityId, body);
  res.status(201).json({
    id: price.id,
    facilityId: price.facilityId,
    catalogItemCode: price.catalogItemCode,
    asset: price.asset,
    retired: price.retired,
    effectiveFrom: price.effectiveFrom.toISOString(),
    createdAt: price.createdAt.toISOString(),
  });
}
