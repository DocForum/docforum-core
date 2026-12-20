import { Router } from 'express';
import { authenticate, requireRole } from '../../../middleware/auth';
import * as controllers from '../controllers';

export const labTestsRouter = Router();
labTestsRouter.get('/', authenticate, controllers.searchLabTests);

export const adminLabTestsRouter = Router();
adminLabTestsRouter.get('/lab-tests', authenticate, requireRole('admin'), controllers.listAdminLabTests);
adminLabTestsRouter.post('/lab-tests', authenticate, requireRole('admin'), controllers.createLabTest);
adminLabTestsRouter.patch('/lab-tests/:id', authenticate, requireRole('admin'), controllers.updateLabTest);
adminLabTestsRouter.post('/lab-tests/:id/retire', authenticate, requireRole('admin'), controllers.retireLabTest);
