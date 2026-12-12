import { Router } from 'express';
import { UserRole } from '@prisma/client';
import * as donors from '../controllers/donorController.js';
import * as caretakers from '../controllers/caretakerController.js';
import * as messaging from '../controllers/messagingController.js';
import * as notifications from '../controllers/notificationController.js';
import * as locations from '../controllers/locationController.js';
import * as emergency from '../controllers/emergencyController.js';
import * as analytics from '../controllers/analyticsController.js';
import { authenticate, authorizeRoles } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  caretakerPermissionsSchema,
  createDonorRequestSchema,
  donorResponseSchema,
  updateDonorRequestStatusSchema,
  donorContactRequestSchema,
  donorContactDecisionSchema,
  donorContactStatusSchema,
  organPledgeSchema,
  updateLocationSchema
} from '../validation/schemas.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { locationProviderLimiter } from '../middleware/rateLimit.js';

export const donorRouter = Router();
donorRouter.use(authenticate);
donorRouter.get('/search', asyncHandler(donors.searchDonors));
donorRouter.get('/organ-pledges', asyncHandler(donors.searchOrganPledges));
donorRouter.get('/organ-requests', asyncHandler(donors.listOrganContactRequests));
donorRouter.post(
  '/organ-requests',
  authorizeRoles(UserRole.DOCTOR),
  validateBody(donorContactRequestSchema),
  asyncHandler(donors.createOrganContactRequest)
);
donorRouter.patch(
  '/organ-requests/:id/respond',
  authorizeRoles(UserRole.DONOR),
  validateBody(donorContactDecisionSchema),
  asyncHandler(donors.respondToOrganContactRequest)
);
donorRouter.patch(
  '/organ-requests/:id/status',
  authorizeRoles(UserRole.DOCTOR),
  validateBody(donorContactStatusSchema),
  asyncHandler(donors.updateOrganContactRequestStatus)
);
donorRouter.get('/requests', asyncHandler(donors.listDonorRequests));
donorRouter.post(
  '/requests',
  authorizeRoles(UserRole.DOCTOR, UserRole.PATIENT, UserRole.CARETAKER),
  validateBody(createDonorRequestSchema),
  asyncHandler(donors.createDonorRequest)
);
donorRouter.post(
  '/requests/:id/respond',
  authorizeRoles(UserRole.DONOR),
  validateBody(donorResponseSchema),
  asyncHandler(donors.respondToDonorRequest)
);
donorRouter.patch(
  '/requests/:id/status',
  authorizeRoles(UserRole.DOCTOR, UserRole.PATIENT, UserRole.CARETAKER),
  validateBody(updateDonorRequestStatusSchema),
  asyncHandler(donors.updateDonorRequestStatus)
);
donorRouter.delete(
  '/requests/:id',
  authorizeRoles(UserRole.DOCTOR, UserRole.PATIENT, UserRole.CARETAKER),
  asyncHandler(donors.cancelDonorRequest)
);
donorRouter.delete(
  '/requests/:id/response',
  authorizeRoles(UserRole.DONOR),
  asyncHandler(donors.withdrawDonorResponse)
);
donorRouter.get('/history', authorizeRoles(UserRole.DONOR), asyncHandler(donors.getDonorHistory));
donorRouter.post(
  '/history',
  authorizeRoles(UserRole.DONOR),
  asyncHandler(donors.addDonationHistoryEntry)
);
donorRouter.delete(
  '/history/:id',
  authorizeRoles(UserRole.DONOR),
  asyncHandler(donors.deleteDonationHistoryEntry)
);
donorRouter.delete(
  '/organ-pledge',
  authorizeRoles(UserRole.DONOR),
  asyncHandler(donors.withdrawOrganPledge)
);
donorRouter.get(
  '/organ-pledge',
  authorizeRoles(UserRole.DONOR),
  asyncHandler(donors.getOrganPledge)
);
donorRouter.put(
  '/organ-pledge',
  authorizeRoles(UserRole.DONOR),
  validateBody(organPledgeSchema),
  asyncHandler(donors.updateOrganPledge)
);

export const caretakerRouter = Router();
caretakerRouter.use(authenticate);
caretakerRouter.get('/', asyncHandler(caretakers.listCaretakerLinks));
caretakerRouter.post(
  '/invite',
  authorizeRoles(UserRole.PATIENT),
  asyncHandler(caretakers.inviteCaretaker)
);
caretakerRouter.patch('/:id/respond', asyncHandler(caretakers.respondToCaretakerLink));
caretakerRouter.put(
  '/:id/permissions',
  authorizeRoles(UserRole.PATIENT),
  validateBody(caretakerPermissionsSchema),
  asyncHandler(caretakers.updateCaretakerPermissions)
);

export const messagingRouter = Router();
messagingRouter.use(authenticate);
messagingRouter.get('/contacts', asyncHandler(messaging.getAvailableContacts));
messagingRouter.get('/conversations', asyncHandler(messaging.listConversations));
messagingRouter.post('/conversations', asyncHandler(messaging.createOrGetConversation));
messagingRouter.get('/conversations/:id/messages', asyncHandler(messaging.getConversationMessages));
messagingRouter.post('/conversations/:id/messages', asyncHandler(messaging.sendMessage));

export const notificationRouter = Router();
notificationRouter.use(authenticate);
notificationRouter.get('/', asyncHandler(notifications.listNotifications));
notificationRouter.patch('/read-all', asyncHandler(notifications.markAllNotificationsRead));
notificationRouter.patch('/:id/read', asyncHandler(notifications.markNotificationRead));

export const locationRouter = Router();
locationRouter.use(authenticate);
locationRouter.get('/geocode', locationProviderLimiter, asyncHandler(locations.geocode));
locationRouter.get('/facilities', locationProviderLimiter, asyncHandler(locations.getNearbyFacilities));
locationRouter.put('/me', validateBody(updateLocationSchema), asyncHandler(locations.updateMyLocation));

export const emergencyRouter = Router();
emergencyRouter.use(authenticate, authorizeRoles(UserRole.PATIENT));
emergencyRouter.get('/contacts', asyncHandler(emergency.listEmergencyContacts));
emergencyRouter.post('/contacts', asyncHandler(emergency.addEmergencyContact));
emergencyRouter.delete('/contacts/:id', asyncHandler(emergency.deleteEmergencyContact));
emergencyRouter.post('/sos', asyncHandler(emergency.triggerSosAlert));

export const analyticsRouter = Router();
analyticsRouter.use(authenticate);
analyticsRouter.get('/dashboard', asyncHandler(analytics.getDashboardAnalytics));
