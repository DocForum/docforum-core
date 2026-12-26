import type { Express } from 'express';
import { adminLabTestsRouter, labTestsRouter } from './routes';

export function mount(app: Express): void {
  app.use('/lab-tests', labTestsRouter);
  // Issue #518: admin create/update/retire for the lab test catalog.
  app.use('/admin', adminLabTestsRouter);
}
