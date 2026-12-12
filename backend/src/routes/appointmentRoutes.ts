import { Router } from 'express';
import { UserRole } from '@prisma/client';
import * as appointments from '../controllers/appointmentController.js';
import { authenticate, authorizeRoles } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { bookAppointmentSchema, updateAppointmentStatusSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(authenticate);

router.get('/', asyncHandler(appointments.listAppointments));
router.get('/:id', asyncHandler(appointments.getAppointmentDetails));
router.post(
  '/',
  authorizeRoles(UserRole.PATIENT, UserRole.CARETAKER),
  validateBody(bookAppointmentSchema),
  asyncHandler(appointments.bookAppointment)
);
router.patch(
  '/:id',
  authorizeRoles(UserRole.PATIENT, UserRole.DOCTOR, UserRole.CARETAKER),
  validateBody(updateAppointmentStatusSchema),
  asyncHandler(appointments.updateAppointmentStatus)
);

export default router;
