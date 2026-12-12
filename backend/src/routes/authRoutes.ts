import { NextFunction, Request, Response, Router } from 'express';
import { AppError } from '../middleware/errorHandler.js';
import * as auth from '../controllers/authController.js';
import * as profile from '../controllers/profileController.js';
import { authenticate } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimit.js';
import { validateBody } from '../middleware/validate.js';
import {
  changePasswordSchema,
  loginSchema,
  registerSchema,
  updateProfileSchema
} from '../validation/schemas.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

function rejectProfilePrivilegeChanges(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const profileData = req.body?.profileData;
  if (
    Object.prototype.hasOwnProperty.call(req.body ?? {}, 'role') ||
    (profileData && Object.prototype.hasOwnProperty.call(profileData, 'isVerified'))
  ) {
    next(new AppError('Role and verification status cannot be modified directly', 403));
    return;
  }
  next();
}

router.post('/register', authLimiter, validateBody(registerSchema), asyncHandler(auth.register));
router.post('/login', authLimiter, validateBody(loginSchema), asyncHandler(auth.login));
router.post('/refresh', asyncHandler(auth.refresh));
router.post('/logout', asyncHandler(auth.logout));
router.post('/forgot-password', authLimiter, asyncHandler(auth.forgotPassword));
router.post('/reset-password', authLimiter, asyncHandler(auth.resetPassword));
router.post('/verify-email', asyncHandler(auth.verifyEmail));
router.get('/verify-email', asyncHandler(auth.verifyEmail));

router.get('/me', authenticate, asyncHandler(auth.getMe));
router.patch(
  '/profile',
  authenticate,
  rejectProfilePrivilegeChanges,
  validateBody(updateProfileSchema),
  asyncHandler(profile.updateProfile)
);
router.post(
  '/change-password',
  authenticate,
  validateBody(changePasswordSchema),
  asyncHandler(profile.changePassword)
);
router.get('/sessions', authenticate, asyncHandler(profile.getSessions));
router.delete('/sessions/:id', authenticate, asyncHandler(profile.revokeSession));

export default router;
