import { Router } from 'express';
import { authenticate, requireRole } from '../../../middleware/auth';
import { apiRateLimit } from '../../../middleware/rate-limit';
import * as medicationsController from '../controllers';

export const medicationsRouter = Router();

// Authenticated, any role: a doctor picks a drug when prescribing, but a
// patient and a facility also need the same vocabulary when reading an
// order. The catalog is public reference data, not PHI, so there is no
// role restriction — and no unauthenticated listing either.
medicationsRouter.get('/', authenticate, medicationsController.searchMedications);

// Issue #517: admin create/update/retire for the medication catalog.
export const adminMedicationsRouter = Router();
adminMedicationsRouter.post(
  '/medications',
  apiRateLimit,
  authenticate,
  requireRole('admin'),
  medicationsController.createMedication,
);
adminMedicationsRouter.patch(
  '/medications/:id',
  apiRateLimit,
  authenticate,
  requireRole('admin'),
  medicationsController.updateMedication,
);
adminMedicationsRouter.post(
  '/medications/:id/retire',
  apiRateLimit,
  authenticate,
  requireRole('admin'),
  medicationsController.retireMedication,
);
