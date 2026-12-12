import { Router } from 'express';
import * as auth from '../controllers/authController.js';
import * as profile from '../controllers/profileController.js';
import { authenticate } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimit.js';
import { validateBody } from '../middleware/validate.js';
import { loginSchema, registerSchema } from '../validation/schemas.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.post('/register', authLimiter, validateBody(registerSchema), asyncHandler(auth.register));
router.post('/login', authLimiter, validateBody(loginSchema), asyncHandler(auth.login));
router.post('/refresh', asyncHandler(auth.refresh));
router.post('/logout', asyncHandler(auth.logout));
router.post('/forgot-password', authLimiter, asyncHandler(auth.forgotPassword));
router.post('/reset-password', authLimiter, asyncHandler(auth.resetPassword));
router.post('/verify-email', asyncHandler(auth.verifyEmail));
router.get('/verify-email', asyncHandler(auth.verifyEmail));

router.get('/me', authenticate, asyncHandler(auth.getMe));
router.patch('/profile', authenticate, asyncHandler(profile.updateProfile));
router.post('/change-password', authenticate, asyncHandler(profile.changePassword));
router.get('/sessions', authenticate, asyncHandler(profile.getSessions));
router.delete('/sessions/:id', authenticate, asyncHandler(profile.revokeSession));

export default router;
