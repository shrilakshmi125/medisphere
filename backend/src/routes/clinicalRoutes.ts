import { Router } from 'express';
import { UserRole } from '@prisma/client';
import * as records from '../controllers/medicalRecordController.js';
import * as prescriptions from '../controllers/prescriptionController.js';
import * as medications from '../controllers/medicationController.js';
import { authenticate, authorizeRoles } from '../middleware/auth.js';
import { medicalUpload } from '../middleware/upload.js';
import { validateBody } from '../middleware/validate.js';
import {
  createMedicationScheduleSchema,
  createPrescriptionSchema,
  doseActionSchema,
  recordAccessRequestSchema,
  recordAccessUpdateSchema,
  requestPrescriptionAccessSchema,
  updatePrescriptionAccessSchema
} from '../validation/schemas.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const medicalRecordRouter = Router();
medicalRecordRouter.use(authenticate);
medicalRecordRouter.get('/access/requests', asyncHandler(records.listRecordAccessRequests));
medicalRecordRouter.get('/', asyncHandler(records.listMedicalRecords));
medicalRecordRouter.post(
  '/',
  authorizeRoles(UserRole.PATIENT, UserRole.DOCTOR, UserRole.CARETAKER),
  medicalUpload.single('file'),
  asyncHandler(records.uploadMedicalRecord)
);
medicalRecordRouter.get('/:id/file', asyncHandler(records.viewMedicalRecordFile));
medicalRecordRouter.post(
  '/:id/access/request',
  authorizeRoles(UserRole.DOCTOR, UserRole.CARETAKER),
  validateBody(recordAccessRequestSchema),
  asyncHandler(records.requestRecordAccess)
);
medicalRecordRouter.patch(
  '/:id/access',
  authorizeRoles(UserRole.PATIENT),
  validateBody(recordAccessUpdateSchema),
  asyncHandler(records.updateRecordAccess)
);
medicalRecordRouter.delete(
  '/:id',
  authorizeRoles(UserRole.PATIENT),
  asyncHandler(records.deleteMedicalRecord)
);

export const prescriptionRouter = Router();
prescriptionRouter.use(authenticate);
prescriptionRouter.get('/access/requests', asyncHandler(prescriptions.listPrescriptionAccessRequests));
prescriptionRouter.post(
  '/access/request',
  authorizeRoles(UserRole.DOCTOR, UserRole.CARETAKER),
  validateBody(requestPrescriptionAccessSchema),
  asyncHandler(prescriptions.requestPrescriptionAccess)
);
prescriptionRouter.patch(
  '/access/:id',
  authorizeRoles(UserRole.PATIENT),
  validateBody(updatePrescriptionAccessSchema),
  asyncHandler(prescriptions.updatePrescriptionAccess)
);
prescriptionRouter.get('/', asyncHandler(prescriptions.listPrescriptions));
prescriptionRouter.post(
  '/',
  authorizeRoles(UserRole.DOCTOR),
  validateBody(createPrescriptionSchema),
  asyncHandler(prescriptions.createPrescription)
);

export const medicationRouter = Router();
medicationRouter.use(authenticate);
medicationRouter.get('/', asyncHandler(medications.listMedicationData));
medicationRouter.post(
  '/schedules',
  authorizeRoles(UserRole.PATIENT, UserRole.CARETAKER),
  validateBody(createMedicationScheduleSchema),
  asyncHandler(medications.createMedicationSchedule)
);
medicationRouter.patch(
  '/schedules/:id/toggle',
  authorizeRoles(UserRole.PATIENT),
  asyncHandler(medications.toggleScheduleStatus)
);
medicationRouter.post(
  '/doses/:doseId/action',
  authorizeRoles(UserRole.PATIENT, UserRole.CARETAKER),
  validateBody(doseActionSchema),
  asyncHandler(medications.recordDoseAction)
);
