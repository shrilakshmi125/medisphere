import { Router } from 'express';
import { UserRole } from '@prisma/client';
import * as doctor from '../controllers/doctorController.js';
import { authenticate, authorizeRoles } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { createSlotsSchema, doctorVerificationSubmitSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.use(authenticate);

router.get('/', asyncHandler(doctor.listDoctors));
router.get('/me/verification', authorizeRoles(UserRole.DOCTOR), asyncHandler(doctor.getMyVerification));
router.post(
  '/me/verification',
  authorizeRoles(UserRole.DOCTOR),
  validateBody(doctorVerificationSubmitSchema),
  asyncHandler(doctor.submitVerification)
);
router.get('/me/slots', authorizeRoles(UserRole.DOCTOR), asyncHandler(doctor.getMySlots));
router.post(
  '/me/slots',
  authorizeRoles(UserRole.DOCTOR),
  validateBody(createSlotsSchema),
  asyncHandler(doctor.publishSlots)
);
router.delete('/me/slots/:slotId', authorizeRoles(UserRole.DOCTOR), asyncHandler(doctor.deleteSlot));
router.get('/me/patients', authorizeRoles(UserRole.DOCTOR), asyncHandler(doctor.getMyPatients));
router.get('/:doctorId', asyncHandler(doctor.getDoctorDetails));

export default router;
