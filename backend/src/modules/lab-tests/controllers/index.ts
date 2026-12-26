import type { Request, Response } from 'express';
import * as labTestsService from '../services';
import { createLabTestSchema, searchLabTestsQuerySchema, updateLabTestSchema } from '../validation';
import { auditActor } from '../../../middleware/request-id';
import { getParam } from '../../../request-params';

export async function searchLabTests(req: Request, res: Response) {
  const query = searchLabTestsQuerySchema.parse(req.query);
  res.status(200).json({ labTests: await labTestsService.searchLabTests(query) });
}

export async function listAdminLabTests(_req: Request, res: Response) {
  res.status(200).json(await labTestsService.listLabTestsForAdmin());
}

export async function createLabTest(req: Request, res: Response) {
  const input = createLabTestSchema.parse(req.body);
  const result = await labTestsService.createLabTest(auditActor(req), input);
  res.status(201).json(result);
}

export async function updateLabTest(req: Request, res: Response) {
  const id = getParam(req, 'id');
  const input = updateLabTestSchema.parse(req.body);
  const result = await labTestsService.updateLabTest(auditActor(req), id, input);
  res.status(200).json(result);
}

export async function retireLabTest(req: Request, res: Response) {
  const id = getParam(req, 'id');
  const result = await labTestsService.retireLabTest(auditActor(req), id);
  res.status(200).json(result);
}
