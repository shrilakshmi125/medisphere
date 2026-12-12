import { z } from 'zod';
import {
  BloodGroup,
  ContactMethod,
  DonationType,
  DonorResponseStatus,
  LocationSource,
  RecordCategory,
  UrgencyLevel,
  UserRole
} from '@prisma/client';

export const locationInputSchema = z
  .object({
    address: z.string().min(2).max(300),
    city: z.string().max(100).optional().nullable(),
    state: z.string().max(100).optional().nullable(),
    country: z.string().max(100).optional().nullable(),
    postalCode: z.string().max(30).optional().nullable(),
    latitude: z.number().min(-90).max(90).optional().nullable(),
    longitude: z.number().min(-180).max(180).optional().nullable(),
    source: z.nativeEnum(LocationSource).optional()
  })
  .optional();

export const updateLocationSchema = z
  .object({
    address: z.string().trim().min(2).max(300),
    city: z.string().max(100).optional().nullable(),
    state: z.string().max(100).optional().nullable(),
    country: z.string().max(100).optional().nullable(),
    postalCode: z.string().max(30).optional().nullable(),
    latitude: z.number().min(-90).max(90).optional().nullable(),
    longitude: z.number().min(-180).max(180).optional().nullable(),
    source: z.nativeEnum(LocationSource).optional()
  })
  .superRefine((location, context) => {
    const hasLatitude = location.latitude != null;
    const hasLongitude = location.longitude != null;
    if (hasLatitude !== hasLongitude) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Latitude and longitude must be supplied together',
        path: ['latitude']
      });
    }
  });

const baseUserFields = {
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  phone: z.string().trim().min(7, 'Valid phone number is required').max(25),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(100)
    .regex(/[A-Za-z]/, 'Password must contain a letter')
    .regex(/[0-9]/, 'Password must contain a number'),
  profileImageUrl: z.string().url().optional().nullable()
};

export const registerPatientSchema = z.object({
  ...baseUserFields,
  role: z.literal(UserRole.PATIENT),
  dateOfBirth: z.string().optional().nullable(),
  age: z.coerce.number().int().min(0).max(130).optional().nullable(),
  bloodGroup: z.nativeEnum(BloodGroup).optional().nullable(),
  gender: z.string().max(40).optional().nullable(),
  allergies: z.string().max(500).optional().nullable(),
  location: locationInputSchema,
  emergencyContact: z
    .object({
      name: z.string().trim().min(2).max(120),
      relationship: z.string().trim().min(2).max(60),
      phone: z.string().trim().min(7).max(25),
      email: z.string().email().optional().nullable(),
      emergencyServiceNumber: z.string().trim().min(2).max(20).optional()
    })
    .optional()
});

export const registerDoctorSchema = z.object({
  ...baseUserFields,
  role: z.literal(UserRole.DOCTOR),
  specialization: z.string().trim().min(2).max(120),
  qualifications: z.string().trim().min(2).max(250),
  experienceYears: z.coerce.number().int().min(0).max(80),
  registrationNumber: z.string().trim().min(3).max(80),
  registrationCouncil: z.string().trim().max(120).optional().nullable(),
  hospitalName: z.string().trim().min(2).max(150),
  clinicAddress: z.string().trim().max(250).optional().nullable(),
  consultationFee: z.coerce.number().min(0).max(100000),
  bio: z.string().max(1000).optional().nullable(),
  location: locationInputSchema
});

export const registerDonorSchema = z.object({
  ...baseUserFields,
  role: z.literal(UserRole.DONOR),
  bloodGroup: z.nativeEnum(BloodGroup),
  donationType: z.nativeEnum(DonationType).default(DonationType.BLOOD),
  isAvailable: z.boolean().default(true),
  preferredContact: z.nativeEnum(ContactMethod).default(ContactMethod.IN_APP),
  allowPhoneSharing: z.boolean().default(false),
  consentBloodDonation: z.boolean().default(true),
  consentOrganInterest: z.boolean().default(false),
  consentOrganVisibility: z.boolean().default(false),
  consentOrganContact: z.boolean().default(false),
  organPreferences: z.array(z.string().max(60)).default([]),
  lastDonationDate: z.string().optional().nullable(),
  medicalEligibilityNote: z.string().max(500).optional().nullable(),
  location: locationInputSchema
});

export const registerCaretakerSchema = z.object({
  ...baseUserFields,
  role: z.literal(UserRole.CARETAKER),
  defaultRelationship: z.string().trim().min(2).max(80),
  bio: z.string().max(500).optional().nullable(),
  patientEmail: z.string().trim().email().toLowerCase().optional().nullable(),
  inviteCode: z.string().trim().optional().nullable(),
  location: locationInputSchema
});

export const registerSchema = z.discriminatedUnion('role', [
  registerPatientSchema,
  registerDoctorSchema,
  registerDonorSchema,
  registerCaretakerSchema
]);

export const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1)
});

export const createSlotsSchema = z.object({
  date: z.string().min(8),
  startTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM format'),
  endTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM format'),
  durationMins: z.coerce.number().int().min(10).max(180).default(30)
});

export const bookAppointmentSchema = z.object({
  slotId: z.string().uuid(),
  patientId: z.string().uuid().optional(),
  reason: z.string().trim().max(500).optional().nullable()
});

export const updateAppointmentStatusSchema = z.object({
  action: z.enum(['ACCEPT', 'REJECT', 'CANCEL', 'COMPLETE', 'REQUEST_RESCHEDULE', 'RESCHEDULE']),
  reason: z.string().max(500).optional().nullable(),
  consultationNotes: z.string().max(2000).optional().nullable(),
  followUpDate: z.string().optional().nullable(),
  newSlotId: z.string().uuid().optional()
});

export const createPrescriptionSchema = z.object({
  patientId: z.string().uuid(),
  appointmentId: z.string().uuid().optional().nullable(),
  diagnosis: z.string().max(500).optional().nullable(),
  notes: z.string().max(1500).optional().nullable(),
  validUntil: z.string().optional().nullable(),
  parentPrescriptionId: z.string().uuid().optional().nullable(),
  items: z
    .array(
      z.object({
        medicineName: z.string().trim().min(1).max(150),
        dosage: z.string().trim().min(1).max(100),
        frequency: z.string().trim().min(1).max(100),
        durationDays: z.coerce.number().int().min(1).max(365),
        instructions: z.string().max(500).optional().nullable(),
        reminderTimes: z.array(z.string().regex(/^\d{2}:\d{2}$/)).default([])
      })
    )
    .min(1)
});

export const requestPrescriptionAccessSchema = z.object({
  patientId: z.string().uuid(),
  prescriptionId: z.string().uuid().optional(),
  reason: z.string().trim().min(4).max(500)
});

export const updatePrescriptionAccessSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT', 'REVOKE']),
  expiresInDays: z.coerce.number().int().min(1).max(90).optional()
});

export const createMedicationScheduleSchema = z.object({
  patientId: z.string().uuid().optional(),
  prescriptionItemId: z.string().uuid().optional().nullable(),
  medicineName: z.string().trim().min(1).max(150),
  dosage: z.string().trim().min(1).max(100),
  frequency: z.string().trim().min(1).max(100),
  startDate: z.string().min(8),
  endDate: z.string().optional().nullable(),
  reminderTimes: z.array(z.string().regex(/^\d{2}:\d{2}$/)).min(1),
  instructions: z.string().max(500).optional().nullable(),
  prescribingDoctorName: z.string().max(150).optional().nullable()
});

export const doseActionSchema = z.object({
  action: z.enum(['TAKEN', 'SKIPPED', 'SNOOZED']),
  snoozeMinutes: z.coerce.number().int().min(5).max(120).optional(),
  notes: z.string().max(300).optional().nullable()
});

export const createDonorRequestSchema = z.object({
  patientId: z.string().uuid().optional().nullable(),
  requestedBloodGroup: z.nativeEnum(BloodGroup),
  unitsNeeded: z.coerce.number().int().min(1).max(20).default(1),
  hospitalName: z.string().trim().min(2).max(200),
  hospitalAddress: z.string().max(300).optional().nullable(),
  city: z.string().max(100).optional().nullable(),
  latitude: z.number().min(-90).max(90).optional().nullable(),
  longitude: z.number().min(-180).max(180).optional().nullable(),
  urgency: z.nativeEnum(UrgencyLevel).default(UrgencyLevel.URGENT),
  neededBy: z.string().optional().nullable(),
  clinicalNotes: z.string().max(1000).optional().nullable(),
  isOrganInterestInquiry: z.boolean().default(false),
  requestedDonationCategory: z.string().trim().min(2).max(100).optional().nullable(),
  requestInformation: z.string().trim().min(4).max(1000).optional().nullable(),
  doctorContact: z.string().trim().max(200).optional().nullable(),
  expiresInHours: z.coerce.number().int().min(1).max(336).default(48)
});

export const donorResponseSchema = z.object({
  status: z.nativeEnum(DonorResponseStatus),
  consentToShareContact: z.boolean().default(false),
  message: z.string().max(500).optional().nullable()
});

export const donorContactRequestSchema = z.object({
  donorId: z.string().uuid(),
  reason: z.string().trim().min(4).max(500)
});

export const donorContactDecisionSchema = z.object({
  action: z.enum(['ACCEPT', 'REJECT']),
  message: z.string().max(500).optional().nullable()
});

export const donorContactStatusSchema = z.object({
  action: z.enum(['WITHDRAW', 'COMPLETE'])
});

export const caretakerPermissionsSchema = z.object({
  viewAppointments: z.boolean(),
  manageAppointments: z.boolean(),
  viewMedications: z.boolean(),
  recordMedicationTaken: z.boolean(),
  viewMedicalRecords: z.boolean(),
  viewPrescriptions: z.boolean(),
  assistDonorRequests: z.boolean(),
  viewDoctorCommunication: z.boolean(),
  receiveEmergencyAlerts: z.boolean()
});

export const recordUploadMetaSchema = z.object({
  title: z.string().trim().min(2).max(150),
  category: z.nativeEnum(RecordCategory).default(RecordCategory.OTHER),
  description: z.string().max(500).optional().nullable(),
  recordDate: z.string().optional().nullable(),
  patientId: z.string().uuid().optional()
});

export const recordAccessRequestSchema = z.object({
  reason: z.string().trim().min(4).max(500)
});

export const recordAccessUpdateSchema = z.object({
  targetUserId: z.string().uuid(),
  canView: z.boolean(),
  expiresAt: z.string().datetime().optional()
});
