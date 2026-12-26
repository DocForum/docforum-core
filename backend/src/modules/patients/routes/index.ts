import { Router } from 'express';
import { authenticate, requireRole, requireVerifiedEmail } from '../../../middleware/auth';
import { requireIfMatch } from '../../../middleware/optimistic-concurrency';
import { apiRateLimit } from '../../../middleware/rate-limit';
import * as patientsController from '../controllers';

export const patientsRouter = Router();

// Patient profile read & update (Phase 2, issue #272)
patientsRouter.get('/me', authenticate, requireRole('patient'), patientsController.getMe);
patientsRouter.patch('/me', authenticate, requireRole('patient'), requireIfMatch, patientsController.updateMe);

// Patient data export (Phase 8, issue #40). Patient-only and self-only:
// doctors and admins get 403 here, and an export id that belongs to another
// patient is a 404. There is no admin-on-behalf-of route.
patientsRouter.post('/me/export', authenticate, requireRole('patient'), patientsController.requestExport);
patientsRouter.get('/me/export/:exportId', authenticate, requireRole('patient'), patientsController.getExport);
patientsRouter.get(
  '/me/export/:exportId/download',
  authenticate,
  requireRole('patient'),
  patientsController.downloadExport,
);
// Account deletion (Phase 8, issue #41, docs/adr/0010). Self-only — the
// account is the authenticated caller, never a path or body parameter.
// Deliberately not behind requireVerifiedEmail: an unverified account must
// still be deletable.
patientsRouter.delete('/me', authenticate, requireRole('patient'), patientsController.deleteMe);

// Guardians and dependents (Phase 8, issue #42, docs/adr/0011). Patients
// only; creating a dependent needs a verified address, the same bar as
// booking for them.
patientsRouter.post(
  '/me/dependents',
  authenticate,
  requireRole('patient'),
  requireVerifiedEmail,
  patientsController.createDependent,
);
patientsRouter.get('/me/dependents', authenticate, requireRole('patient'), patientsController.listDependents);
patientsRouter.patch('/me/dependents/:patientProfileId', apiRateLimit, authenticate, requireRole('patient'), requireIfMatch, patientsController.updateDependent);
patientsRouter.delete('/me/dependents/:patientProfileId', apiRateLimit, authenticate, requireRole('patient'), patientsController.deleteDependent);
