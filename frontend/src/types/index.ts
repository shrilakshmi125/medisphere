export type UserRole = 'PATIENT' | 'DOCTOR' | 'DONOR' | 'CARETAKER';

export type BloodGroup =
  | 'A_POS'
  | 'A_NEG'
  | 'B_POS'
  | 'B_NEG'
  | 'AB_POS'
  | 'AB_NEG'
  | 'O_POS'
  | 'O_NEG';

export const BLOOD_GROUP_LABELS: Record<BloodGroup, string> = {
  A_POS: 'A+',
  A_NEG: 'A-',
  B_POS: 'B+',
  B_NEG: 'B-',
  AB_POS: 'AB+',
  AB_NEG: 'AB-',
  O_POS: 'O+',
  O_NEG: 'O-'
};

export interface LocationData {
  id?: string;
  address: string;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  postalCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  source?: 'BROWSER' | 'MANUAL' | 'GEOCODED';
}

export interface AuthUser {
  id: string;
  email: string;
  phone: string;
  fullName: string;
  role: UserRole;
  profileImageUrl?: string | null;
  emailVerified: boolean;
  patientProfile?: {
    id: string;
    age?: number | null;
    bloodGroup?: BloodGroup | null;
    gender?: string | null;
    allergies?: string | null;
    medicalNotes?: string | null;
    location?: LocationData | null;
  } | null;
  doctorProfile?: {
    id: string;
    specialization: string;
    qualifications: string;
    experienceYears: number;
    registrationNumber: string;
    registrationCouncil?: string | null;
    hospitalName: string;
    clinicAddress?: string | null;
    consultationFee: number;
    bio?: string | null;
    isVerified: boolean;
    verification?: { status: 'PENDING' | 'VERIFIED' | 'REJECTED' } | null;
    location?: LocationData | null;
  } | null;
  donorProfile?: {
    id: string;
    bloodGroup: BloodGroup;
    donationType: 'BLOOD' | 'ORGAN' | 'BOTH';
    isAvailable: boolean;
    availabilityNote?: string | null;
    preferredContact: 'IN_APP' | 'EMAIL' | 'PHONE';
    allowPhoneSharing: boolean;
    consentBloodDonation: boolean;
    consentOrganInterest: boolean;
    consentOrganVisibility: boolean;
    consentOrganContact: boolean;
    organPreferences: string[];
    lastDonationDate?: string | null;
    medicalEligibilityNote?: string | null;
    location?: LocationData | null;
  } | null;
  caretakerProfile?: {
    id: string;
    defaultRelationship: string;
    bio?: string | null;
    location?: LocationData | null;
  } | null;
}

export interface CaretakerPermissionSet {
  viewAppointments: boolean;
  manageAppointments: boolean;
  viewMedications: boolean;
  recordMedicationTaken: boolean;
  viewMedicalRecords: boolean;
  viewPrescriptions: boolean;
  assistDonorRequests: boolean;
  viewDoctorCommunication: boolean;
  receiveEmergencyAlerts: boolean;
}

export interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  entityType?: string | null;
  entityId?: string | null;
  isRead: boolean;
  createdAt: string;
}
