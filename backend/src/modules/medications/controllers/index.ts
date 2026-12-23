import type { Request, Response } from 'express';
import * as medicationsService from '../services';
import { createMedicationSchema, searchMedicationsQuerySchema, updateMedicationSchema } from '../validation';
import { auditActor } from '../../../middleware/request-id';
import { getParam } from '../../../request-params';

/**
 * `GET /medications?q=` — autocomplete for the controlled vocabulary
 * (issue #69). Returns the exact variant fields (strength/form/route) plus
 * the display name an issued prescription item would snapshot.
 */
export async function searchMedications(req: Request, res: Response) {
  const query = searchMedicationsQuerySchema.parse(req.query);
  const medications = await medicationsService.searchMedications(query);
  res.status(200).json({ medications });
}

// --- Admin catalog management (issue #517) ---------------------------------

export async function createMedication(req: Request, res: Response) {
  const input = createMedicationSchema.parse(req.body);
  const result = await medicationsService.createMedication(auditActor(req), input);
  res.status(201).json(result);
}

export async function updateMedication(req: Request, res: Response) {
  const id = getParam(req, 'id');
  const input = updateMedicationSchema.parse(req.body);
  const result = await medicationsService.updateMedication(auditActor(req), id, input);
  res.status(200).json(result);
}

export async function retireMedication(req: Request, res: Response) {
  const id = getParam(req, 'id');
  const result = await medicationsService.retireMedication(auditActor(req), id);
  res.status(200).json(result);
}
