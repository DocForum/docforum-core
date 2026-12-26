import { Router } from 'express';
import { authenticate, requireRole } from '../../../middleware/auth';
import { apiRateLimit } from '../../../middleware/rate-limit';
import * as controllers from '../controllers';

export const labTestsRouter = Router();
labTestsRouter.get('/', apiRateLimit, authenticate, controllers.searchLabTests);

export const adminLabTestsRouter = Router();
adminLabTestsRouter.get('/lab-tests', apiRateLimit, authenticate, requireRole('admin'), controllers.listAdminLabTests);
adminLabTestsRouter.post('/lab-tests', apiRateLimit, authenticate, requireRole('admin'), controllers.createLabTest);
adminLabTestsRouter.patch(
  '/lab-tests/:id',
  apiRateLimit,
  authenticate,
  requireRole('admin'),
  controllers.updateLabTest,
);
adminLabTestsRouter.post(
  '/lab-tests/:id/retire',
  apiRateLimit,
  authenticate,
  requireRole('admin'),
  controllers.retireLabTest,
);
