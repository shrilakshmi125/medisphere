import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Building2,
  Calendar,
  Droplets,
  FileText,
  HeartHandshake,
  LayoutDashboard,
  MessageSquare,
  PhoneCall,
  Pill,
  Search,
  Settings,
  ShieldAlert,
  Stethoscope,
  UserPlus
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { api, getErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { useToast } from '../context/ToastContext';
import { DashboardLayout, NavTab } from '../components/layout/DashboardLayout';
import { ConfirmDialog, EmptyState, FeatureImage, StatusBadge } from '../components/ui/Common';
import { FacilityDiscoveryPanel } from '../components/shared/FacilityDiscoveryPanel';
import { MedicalRecordsPanel } from '../components/shared/MedicalRecordsPanel';
import { MedicationPanel } from '../components/shared/MedicationPanel';
import { PrescriptionConsentPanel } from '../components/shared/PrescriptionConsentPanel';
import { OrganPledgeDiscoveryPanel } from '../components/shared/OrganPledgeDiscoveryPanel';
import { AppointmentDetailsDialog } from '../components/shared/AppointmentDetailsDialog';
import { MessagingPanel } from '../components/shared/MessagingPanel';
import { ProfileSettingsPanel } from '../components/shared/ProfileSettingsPanel';
import { BloodGroup, BLOOD_GROUP_LABELS, CaretakerPermissionSet } from '../types';
import { ASSETS } from '../assets';

const PERMISSION_LABELS: Array<{ key: keyof CaretakerPermissionSet; label: string }> = [
  { key: 'viewAppointments', label: 'View appointments' },
  { key: 'manageAppointments', label: 'Manage appointment requests' },
  { key: 'viewMedications', label: 'View medicine schedules' },
  { key: 'recordMedicationTaken', label: 'Record medicine taken/skipped' },
  { key: 'viewMedicalRecords', label: 'View medical records' },
  { key: 'viewPrescriptions', label: 'View prescriptions' },
  { key: 'assistDonorRequests', label: 'Assist with donor requests' },
  { key: 'viewDoctorCommunication', label: 'Communicate with doctors' },
  { key: 'receiveEmergencyAlerts', label: 'Receive emergency SOS alerts' }
];

export function PatientDashboard() {
  const { user } = useAuth();
  const { socket } = useSocket();
  const { toast } = useToast();
  const [tab, setTab] = useState('overview');

  const [analytics, setAnalytics] = useState<{
    totals: {
      upcomingAppointments: number;
      totalAppointments: number;
      medicalRecords: number;
      activePrescriptions: number;
    };
    adherenceSeries: Array<{ date: string; taken: number; skipped: number; missed: number }>;
  } | null>(null);

  const [doctors, setDoctors] = useState<Array<{
    doctorId: string;
    fullName: string;
    specialization: string;
    qualifications: string;
    experienceYears: number;
    hospitalName: string;
    consultationFee: number;
    isVerified: boolean;
    availableSlots: Array<{ id: string; startTime: string; endTime: string }>;
  }>>([]);
  const [docSearch, setDocSearch] = useState('');
  const [docSpec, setDocSpec] = useState('');
  const [docCity, setDocCity] = useState('');
  const [bookingReason, setBookingReason] = useState('');

  const [appointments, setAppointments] = useState<Array<{
    id: string;
    status: string;
    reason?: string | null;
    consultationNotes?: string | null;
    slot: { startTime: string; endTime: string };
    doctor: {
      id: string;
      fullName: string;
      email?: string | null;
      phone?: string | null;
      doctorProfile?: { specialization: string; hospitalName: string; isVerified: boolean } | null;
    };
  }>>([]);

  const [prescriptions, setPrescriptions] = useState<Array<{
    id: string;
    version: number;
    isLatest: boolean;
    diagnosis?: string | null;
    notes?: string | null;
    createdAt: string;
    doctor: { id: string; fullName: string };
    items: Array<{
      id: string;
      medicineName: string;
      dosage: string;
      frequency: string;
      durationDays: number;
      instructions?: string | null;
    }>;
  }>>([]);

  const [caretakerLinks, setCaretakerLinks] = useState<Array<{
    id: string;
    caretakerId: string;
    relationship: string;
    status: string;
    invitedBy: string;
    caretaker: { id: string; fullName: string; email: string; phone: string };
    permissions: CaretakerPermissionSet | null;
  }>>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRelation, setInviteRelation] = useState('Family Caretaker');

  // Donor state
  const [donorSearchBg, setDonorSearchBg] = useState<BloodGroup>('O_POS');
  const [donorSearchCity, setDonorSearchCity] = useState('');
  const [foundDonors, setFoundDonors] = useState<Array<{
    bloodGroup: BloodGroup;
    city: string | null;
    contactPreview: string;
  }>>([]);
  const [donorRequests, setDonorRequests] = useState<Array<{
    id: string;
    requestedBloodGroup: BloodGroup;
    unitsNeeded: number;
    hospitalName: string;
    urgency: string;
    status: string;
    createdAt: string;
    isOrganInterestInquiry?: boolean;
    requestedDonationCategory?: string | null;
    requestInformation?: string | null;
    doctorContact?: string | null;
    responses: Array<{
      id: string;
      status: string;
      consentToShareContact: boolean;
      message?: string | null;
      donor: { id: string; fullName: string; phone: string | null; email: string | null };
    }>;
  }>>([]);
  const [reqBg, setReqBg] = useState<BloodGroup>('O_POS');
  const [reqUnits, setReqUnits] = useState('1');
  const [reqHospital, setReqHospital] = useState('');
  const [reqCity, setReqCity] = useState('');
  const [reqUrgency, setReqUrgency] = useState<'NORMAL' | 'URGENT' | 'CRITICAL'>('URGENT');
  const [organNeedCategory, setOrganNeedCategory] = useState('Kidney');
  const [organNeedHospital, setOrganNeedHospital] = useState('');
  const [organNeedInfo, setOrganNeedInfo] = useState('');
  const [organNeedDoctor, setOrganNeedDoctor] = useState('');
  const [organNeedUrgency, setOrganNeedUrgency] = useState<'NORMAL' | 'URGENT' | 'CRITICAL'>('URGENT');

  // Emergency state
  const [emergencyContacts, setEmergencyContacts] = useState<Array<{
    id: string;
    name: string;
    relationship: string;
    phone: string;
    emergencyServiceNumber: string;
    isPrimary: boolean;
  }>>([]);
  const [defaultEmergencyNum, setDefaultEmergencyNum] = useState('112');
  const [ecName, setEcName] = useState('');
  const [ecRel, setEcRel] = useState('');
  const [ecPhone, setEcPhone] = useState('');
  const [sosConfirmOpen, setSosConfirmOpen] = useState(false);
  const [sosNote, setSosNote] = useState('');
  const [sosResult, setSosResult] = useState<string | null>(null);
  const [selectedAppointment, setSelectedAppointment] = useState<
    (typeof appointments)[number] | null
  >(null);
  const [appointmentToCancel, setAppointmentToCancel] = useState<string | null>(null);
  const [donorRequestToCancel, setDonorRequestToCancel] = useState<string | null>(null);
  const [caretakerLinkToRevoke, setCaretakerLinkToRevoke] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [anRes, docRes, apptRes, rxRes, ctRes, drRes, ecRes] = await Promise.all([
        api.get('/analytics/dashboard'),
        api.get('/doctors'),
        api.get('/appointments'),
        api.get('/prescriptions'),
        api.get('/caretakers'),
        api.get('/donors/requests'),
        api.get('/emergency/contacts')
      ]);
      setAnalytics(anRes.data);
      setDoctors(docRes.data.doctors);
      setAppointments(apptRes.data.appointments);
      setPrescriptions(rxRes.data.prescriptions);
      setCaretakerLinks(ctRes.data.links);
      setDonorRequests(drRes.data.requests);
      setEmergencyContacts(ecRes.data.contacts);
      setDefaultEmergencyNum(ecRes.data.defaultEmergencyNumber ?? '112');
    } catch (err) {
      toast('Error loading patient data', 'error', getErrorMessage(err));
    }
  }, [toast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!socket) return;
    const refreshDonorRequests = (notification: { entityType?: string }) => {
      if (notification.entityType === 'DonorRequest') {
        void loadAll();
      }
    };
    socket.on('notification:new', refreshDonorRequests);
    return () => {
      socket.off('notification:new', refreshDonorRequests);
    };
  }, [loadAll, socket]);

  const handleFilterDoctors = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { data } = await api.get('/doctors', {
        params: {
          ...(docSearch ? { q: docSearch } : {}),
          ...(docSpec ? { specialization: docSpec } : {}),
          ...(docCity ? { location: docCity } : {})
        }
      });
      setDoctors(data.doctors);
    } catch (err) {
      toast('Doctor search failed', 'error', getErrorMessage(err));
    }
  };

  const handleBookSlot = async (slotId: string) => {
    try {
      await api.post('/appointments', { slotId, reason: bookingReason || undefined });
      toast('Appointment requested', 'success');
      setBookingReason('');
      await loadAll();
    } catch (err) {
      toast('Booking failed', 'error', getErrorMessage(err));
    }
  };

  const handleCancelAppointment = async (id: string) => {
    try {
      await api.patch(`/appointments/${id}`, { action: 'CANCEL', reason: 'Cancelled by patient' });
      toast('Appointment cancelled and slot released', 'success');
      setAppointmentToCancel(null);
      setSelectedAppointment(null);
      await loadAll();
    } catch (err) {
      toast('Cancellation failed', 'error', getErrorMessage(err));
    }
  };

  const handleInviteCaretaker = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/caretakers/invite', {
        caretakerEmail: inviteEmail,
        relationship: inviteRelation
      });
      toast('Caretaker invitation sent', 'success');
      setInviteEmail('');
      await loadAll();
    } catch (err) {
      toast('Invitation failed', 'error', getErrorMessage(err));
    }
  };

  const handleCaretakerAction = async (id: string, action: 'ACCEPT' | 'REJECT' | 'REVOKE') => {
    try {
      await api.patch(`/caretakers/${id}/respond`, { action });
      toast(`Caretaker link ${action.toLowerCase()}ed`, 'success');
      setCaretakerLinkToRevoke(null);
      await loadAll();
    } catch (err) {
      toast('Failed to update caretaker link', 'error', getErrorMessage(err));
    }
  };

  const handleTogglePermission = async (
    relId: string,
    perms: CaretakerPermissionSet,
    key: keyof CaretakerPermissionSet
  ) => {
    const updated = { ...perms, [key]: !perms[key] };
    try {
      await api.put(`/caretakers/${relId}/permissions`, updated);
      toast('Permissions updated', 'success');
      await loadAll();
    } catch (err) {
      toast('Permission update failed', 'error', getErrorMessage(err));
    }
  };

  const handleSearchDonors = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { data } = await api.get('/donors/search', {
        params: { bloodGroup: donorSearchBg, ...(donorSearchCity ? { city: donorSearchCity } : {}) }
      });
      setFoundDonors(data.donors);
    } catch (err) {
      toast('Donor search failed', 'error', getErrorMessage(err));
    }
  };

  const handleCreateDonorRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { data } = await api.post('/donors/requests', {
        requestedBloodGroup: reqBg,
        unitsNeeded: Number(reqUnits),
        hospitalName: reqHospital,
        city: reqCity || undefined,
        urgency: reqUrgency
      });
      toast(`Blood request created — ${data.matchedDonorsCount} compatible donor(s) notified`, 'success');
      setReqHospital('');
      await loadAll();
    } catch (err) {
      toast('Failed to create donor request', 'error', getErrorMessage(err));
    }
  };

  const handleCreateOrganNeed = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { data } = await api.post('/donors/requests', {
        requestedBloodGroup: 'O_POS',
        unitsNeeded: 1,
        hospitalName: organNeedHospital,
        urgency: organNeedUrgency,
        isOrganInterestInquiry: true,
        requestedDonationCategory: organNeedCategory,
        requestInformation: organNeedInfo,
        doctorContact: organNeedDoctor || undefined
      });
      toast(
        `Organ need submitted — ${data.matchedDonorsCount} consent-authorized pledge holder(s) notified`,
        'success'
      );
      setOrganNeedHospital('');
      setOrganNeedInfo('');
      setOrganNeedDoctor('');
      await loadAll();
    } catch (err) {
      toast('Organ need submission failed', 'error', getErrorMessage(err));
    }
  };

  const handleCancelDonorRequest = async (requestId: string) => {
    try {
      await api.delete(`/donors/requests/${requestId}`);
      setDonorRequestToCancel(null);
      toast('Donor request cancelled', 'success');
      await loadAll();
    } catch (err) {
      toast('Could not cancel donor request', 'error', getErrorMessage(err));
    }
  };

  const handleMessageDonor = async (donorId: string, requestId: string) => {
    try {
      await api.post('/messaging/conversations', {
        participantIds: [donorId],
        donorRequestId: requestId,
        title: 'Patient Donor Coordination'
      });
      setTab('messages');
    } catch (err) {
      toast('Cannot start donor conversation', 'error', getErrorMessage(err));
    }
  };

  const handleAddEmergencyContact = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/emergency/contacts', {
        name: ecName,
        relationship: ecRel,
        phone: ecPhone,
        isPrimary: emergencyContacts.length === 0
      });
      toast('Emergency contact saved', 'success');
      setEcName('');
      setEcRel('');
      setEcPhone('');
      await loadAll();
    } catch (err) {
      toast('Failed to add emergency contact', 'error', getErrorMessage(err));
    }
  };

  const handleTriggerSos = async () => {
    setSosConfirmOpen(false);
    try {
      const { data } = await api.post('/emergency/sos', { message: sosNote || undefined });
      setSosResult(data.notice);
      toast('Emergency SOS recorded', 'warning', data.notice);
    } catch (err) {
      toast('SOS trigger failed', 'error', getErrorMessage(err));
    }
  };

  const tabs: NavTab[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'doctors', label: 'Find Doctors', icon: Stethoscope },
    { id: 'appointments', label: 'Appointments', icon: Calendar },
    { id: 'medications', label: 'Medicines', icon: Pill },
    { id: 'records', label: 'Medical Records', icon: FileText },
    { id: 'prescriptions', label: 'Prescriptions', icon: Activity },
    { id: 'caretakers', label: 'Caretakers', icon: HeartHandshake },
    { id: 'donors', label: 'Donor Support', icon: Droplets },
    { id: 'facilities', label: 'Hospitals & Pharmacies', icon: Building2 },
    { id: 'messages', label: 'Messages', icon: MessageSquare },
    { id: 'emergency', label: 'Emergency SOS', icon: ShieldAlert },
    { id: 'profile', label: 'Profile & Security', icon: Settings }
  ];

  // Build unique shareable linked doctors + active caretakers for MedicalRecordsPanel
  const shareableUsers = Array.from(
    new Map(
      [
        ...appointments.map((a) => ({
          id: a.doctor.id,
          fullName: `Dr. ${a.doctor.fullName}`,
          role: 'DOCTOR'
        })),
        ...caretakerLinks
          .filter((l) => l.status === 'ACTIVE')
          .map((l) => ({
            id: l.caretakerId,
            fullName: l.caretaker.fullName,
            role: 'CARETAKER'
          }))
      ].map((u) => [u.id, u])
    ).values()
  );

  return (
    <DashboardLayout
      tabs={tabs}
      activeTab={tab}
      onTabChange={setTab}
      title={`Welcome, ${user?.fullName}`}
      subtitle={`Patient Portal${
        user?.patientProfile?.bloodGroup
          ? ` • Blood Group ${BLOOD_GROUP_LABELS[user.patientProfile.bloodGroup]}`
          : ''
      }`}
      heroImage={ASSETS.dashboardPatient}
      heroImageAlt="Patient reviewing connected healthcare information"
    >
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs font-medium text-slate-500">Upcoming Appointments</p>
              <p className="text-3xl font-extrabold text-slate-900 mt-1">
                {analytics?.totals.upcomingAppointments ?? 0}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs font-medium text-slate-500">Medical Records</p>
              <p className="text-3xl font-extrabold text-teal-700 mt-1">
                {analytics?.totals.medicalRecords ?? 0}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs font-medium text-slate-500">Active Prescriptions</p>
              <p className="text-3xl font-extrabold text-indigo-700 mt-1">
                {analytics?.totals.activePrescriptions ?? 0}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs font-medium text-slate-500">Active Caretakers</p>
              <p className="text-3xl font-extrabold text-purple-700 mt-1">
                {caretakerLinks.filter((c) => c.status === 'ACTIVE').length}
              </p>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <h2 className="text-sm font-bold text-slate-900 mb-3">
                Medicine Adherence History (30 Days)
              </h2>
              {!analytics || analytics.adherenceSeries.length === 0 ? (
                <EmptyState
                  icon={Pill}
                  title="No dose activity yet"
                  description="Create a medicine schedule and record doses to see real adherence trends."
                />
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={analytics.adherenceSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Area type="monotone" dataKey="taken" stroke="#0d9488" fill="#ccfbf1" />
                      <Area type="monotone" dataKey="missed" stroke="#e11d48" fill="#ffe4e6" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">Recent Appointments</h2>
                <button
                  type="button"
                  onClick={() => setTab('doctors')}
                  className="text-xs font-semibold text-teal-600"
                >
                  Book Doctor →
                </button>
              </div>
              {appointments.length === 0 ? (
                <EmptyState
                  icon={Calendar}
                  title="No appointments yet"
                  description="Search doctors and select an available published slot."
                />
              ) : (
                appointments.slice(0, 4).map((a) => (
                  <div
                    key={a.id}
                    className="p-3.5 rounded-xl border border-slate-200 flex items-center justify-between gap-2"
                  >
                    <div>
                      <p className="text-sm font-bold text-slate-900">Dr. {a.doctor.fullName}</p>
                      <p className="text-xs text-slate-500">
                        {a.doctor.doctorProfile?.specialization} •{' '}
                        {new Date(a.slot.startTime).toLocaleString()}
                      </p>
                    </div>
                    <StatusBadge status={a.status} />
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'doctors' && (
        <div className="space-y-6">
          <FeatureImage
            src={ASSETS.patientDoctors}
            alt="Find Professional Doctors & Specialists"
            containerClassName="max-h-56 mb-4"
            className="max-h-56 object-contain py-3"
          />
          <form
            onSubmit={handleFilterDoctors}
            className="bg-white rounded-2xl border border-slate-200 p-5 grid sm:grid-cols-4 gap-3"
          >
            <input
              type="text"
              value={docSearch}
              onChange={(e) => setDocSearch(e.target.value)}
              placeholder="Doctor name or hospital"
              className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="text"
              value={docSpec}
              onChange={(e) => setDocSpec(e.target.value)}
              placeholder="Specialization"
              className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="text"
              value={docCity}
              onChange={(e) => setDocCity(e.target.value)}
              placeholder="City or location"
              className="px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
            />
            <button
              type="submit"
              className="px-4 py-2.5 rounded-xl bg-[#0f2744] text-white text-sm font-semibold flex items-center justify-center gap-2"
            >
              <Search className="w-4 h-4" /> Search Doctors
            </button>
          </form>

          <div className="bg-white rounded-2xl border border-slate-200 p-4">
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Reason for visit (attached when booking a slot)
            </label>
            <input
              type="text"
              value={bookingReason}
              onChange={(e) => setBookingReason(e.target.value)}
              placeholder="e.g., Annual checkup, fever consultation..."
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
          </div>

          {doctors.length === 0 ? (
            <EmptyState
              icon={Stethoscope}
              title="No doctors registered yet"
              description="Once doctors create accounts and publish availability slots, they will appear here."
            />
          ) : (
            <div className="grid md:grid-cols-2 gap-4">
              {doctors.map((d) => (
                <div key={d.doctorId} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-slate-900">Dr. {d.fullName}</h3>
                      <p className="text-xs text-teal-700 font-semibold">
                        {d.specialization} • {d.qualifications}
                      </p>
                      <p className="text-xs text-slate-500 mt-1">
                        {d.hospitalName} • {d.experienceYears} yrs exp • Fee: {d.consultationFee}
                      </p>
                    </div>
                    <StatusBadge status={d.isVerified ? 'VERIFIED' : 'PENDING_VERIFICATION'} />
                  </div>
                  <div className="pt-3 border-t border-slate-100">
                    <p className="text-xs font-semibold text-slate-700 mb-2">
                      Available Published Slots
                    </p>
                    {d.availableSlots.length === 0 ? (
                      <p className="text-xs text-slate-400">No open slots published right now.</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {d.availableSlots.map((slot) => (
                          <button
                            key={slot.id}
                            type="button"
                            onClick={() => void handleBookSlot(slot.id)}
                            className="px-3 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-600 text-teal-800 hover:text-white border border-teal-200 text-xs font-semibold transition"
                          >
                            {new Date(slot.startTime).toLocaleDateString()}{' '}
                            {new Date(slot.startTime).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit'
                            })}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'appointments' && (
        <div className="space-y-4">
          <FeatureImage
            src={ASSETS.patientAppointments}
            alt="Hospital Consultations & Appointments"
            containerClassName="max-h-52 mb-4"
            className="max-h-52 object-contain py-3"
          />
          {appointments.length === 0 ? (
            <EmptyState
              icon={Calendar}
              title="No appointments yet"
              description="Book a published slot from Find Doctors."
            />
          ) : (
            appointments.map((a) => (
              <div
                key={a.id}
                onClick={() => setSelectedAppointment(a)}
                role="button"
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') setSelectedAppointment(a);
                }}
                className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-4"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-slate-900">Dr. {a.doctor.fullName}</h3>
                    <StatusBadge status={a.status} />
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    {a.doctor.doctorProfile?.hospitalName} •{' '}
                    {new Date(a.slot.startTime).toLocaleString()}
                  </p>
                  {a.reason && <p className="text-xs text-slate-500 mt-1">Reason: {a.reason}</p>}
                  {a.consultationNotes && (
                    <p className="text-xs text-teal-800 bg-teal-50 px-3 py-1.5 rounded-lg mt-2">
                      Consultation Notes: {a.consultationNotes}
                    </p>
                  )}
                </div>
                {(a.status === 'PENDING' || a.status === 'CONFIRMED') && (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setAppointmentToCancel(a.id);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100 text-xs font-semibold"
                  >
                    Cancel Appointment
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'medications' && (
        <div className="space-y-5">
          <FeatureImage
            src={ASSETS.patientMedicines}
            alt="Patient medicine schedule and reminders"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <MedicationPanel />
        </div>
      )}
      {tab === 'records' && (
        <div className="space-y-5">
          <FeatureImage
            src={ASSETS.patientRecords}
            alt="Patient medical records and document sharing"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <MedicalRecordsPanel shareableUsers={shareableUsers} />
        </div>
      )}

      {tab === 'prescriptions' && (
        <div className="space-y-4">
          <FeatureImage
            src={ASSETS.patientPrescriptions}
            alt="Patient prescriptions and medication instructions"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <PrescriptionConsentPanel />
          {prescriptions.length === 0 ? (
            <EmptyState
              icon={Activity}
              title="No prescriptions issued yet"
              description="Prescriptions issued by your doctors will appear here with full revision history."
            />
          ) : (
            prescriptions.map((rx) => (
              <div key={rx.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-slate-900">
                      Dr. {rx.doctor.fullName} — Revision v{rx.version}
                    </h3>
                    <p className="text-xs text-slate-500">
                      Issued {new Date(rx.createdAt).toLocaleString()}
                      {rx.diagnosis ? ` • Diagnosis: ${rx.diagnosis}` : ''}
                    </p>
                  </div>
                  <StatusBadge status={rx.isLatest ? 'ACTIVE' : 'HISTORICAL'} />
                </div>
                <div className="grid sm:grid-cols-2 gap-2">
                  {rx.items.map((item) => (
                    <div key={item.id} className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs">
                      <p className="font-bold text-slate-900">
                        {item.medicineName} ({item.dosage})
                      </p>
                      <p className="text-slate-600">
                        {item.frequency} for {item.durationDays} day(s)
                      </p>
                      {item.instructions && (
                        <p className="text-slate-500 mt-0.5">{item.instructions}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'caretakers' && (
        <div className="space-y-6">
          <FeatureImage
            src={ASSETS.patientCaretakers}
            alt="Caregiver & Family Assistance"
            containerClassName="max-h-56 mb-4"
            className="max-h-56 object-contain py-3"
          />
          <form
            onSubmit={handleInviteCaretaker}
            className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col sm:flex-row gap-3"
          >
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="Registered caretaker's email"
              className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="text"
              required
              value={inviteRelation}
              onChange={(e) => setInviteRelation(e.target.value)}
              placeholder="Relationship (e.g., Spouse, Daughter)"
              className="sm:w-56 px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
            />
            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-teal-600 text-white text-sm font-semibold flex items-center gap-2"
            >
              <UserPlus className="w-4 h-4" /> Invite Caretaker
            </button>
          </form>

          {caretakerLinks.length === 0 ? (
            <EmptyState
              icon={HeartHandshake}
              title="No caretakers linked yet"
              description="Invite a registered caretaker and configure granular permissions."
            />
          ) : (
            caretakerLinks.map((link) => (
              <div key={link.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-slate-900">{link.caretaker.fullName}</h3>
                      <StatusBadge status={link.status} />
                    </div>
                    <p className="text-xs text-slate-500">
                      {link.relationship} • {link.caretaker.email}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    {link.status === 'PENDING' && link.invitedBy === 'CARETAKER' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleCaretakerAction(link.id, 'ACCEPT')}
                          className="px-3 py-1.5 rounded-xl bg-teal-600 text-white text-xs font-semibold"
                        >
                          Accept Link
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCaretakerAction(link.id, 'REJECT')}
                          className="px-3 py-1.5 rounded-xl bg-slate-200 text-slate-700 text-xs font-semibold"
                        >
                          Decline
                        </button>
                      </>
                    )}
                    {link.status === 'ACTIVE' && (
                      <button
                        type="button"
                        onClick={() => setCaretakerLinkToRevoke(link.id)}
                        className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-semibold"
                      >
                        Revoke Access Immediately
                      </button>
                    )}
                  </div>
                </div>

                {link.status === 'ACTIVE' && link.permissions && (
                  <div className="grid sm:grid-cols-3 gap-2 pt-3 border-t border-slate-100">
                    {PERMISSION_LABELS.map((p) => (
                      <label
                        key={p.key}
                        className="flex items-center gap-2 text-xs text-slate-700 p-2 rounded-xl bg-slate-50 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={link.permissions![p.key]}
                          onChange={() =>
                            void handleTogglePermission(link.id, link.permissions!, p.key)
                          }
                        />
                        {p.label}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'donors' && (
        <div className="space-y-6">
          <FeatureImage
            src={ASSETS.patientDonors}
            alt="Patient donor support and blood assistance"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <OrganPledgeDiscoveryPanel />
          <div className="grid lg:grid-cols-2 gap-6">
            <form
              onSubmit={handleSearchDonors}
              className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-900">Search Compatible Registered Donors</h3>
              <div className="grid grid-cols-2 gap-3">
                <select
                  value={donorSearchBg}
                  onChange={(e) => setDonorSearchBg(e.target.value as BloodGroup)}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  {Object.entries(BLOOD_GROUP_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={donorSearchCity}
                  onChange={(e) => setDonorSearchCity(e.target.value)}
                  placeholder="City (optional)"
                  className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#0f2744] text-white text-xs font-semibold"
              >
                Search Available Donors
              </button>
              {foundDonors.length > 0 && (
                <div className="space-y-2 pt-2">
                  {foundDonors.map((d, index) => (
                    <div key={`${d.bloodGroup}-${d.city ?? 'location-private'}-${index}`} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                      <p className="font-bold text-slate-900">
                        Donor profile ({BLOOD_GROUP_LABELS[d.bloodGroup]})
                      </p>
                      <p className="text-slate-600">
                        {d.city ?? 'Location undisclosed'} • {d.contactPreview}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </form>

            <form
              onSubmit={handleCreateDonorRequest}
              className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-900">Submit Blood Request</h3>
              <div className="grid grid-cols-3 gap-3">
                <select
                  value={reqBg}
                  onChange={(e) => setReqBg(e.target.value as BloodGroup)}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  {Object.entries(BLOOD_GROUP_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={reqUnits}
                  onChange={(e) => setReqUnits(e.target.value)}
                  placeholder="Units"
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <select
                  value={reqUrgency}
                  onChange={(e) => setReqUrgency(e.target.value as 'NORMAL' | 'URGENT' | 'CRITICAL')}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="NORMAL">Normal</option>
                  <option value="URGENT">Urgent</option>
                  <option value="CRITICAL">Critical</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={reqHospital}
                  onChange={(e) => setReqHospital(e.target.value)}
                  placeholder="Hospital name"
                  className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="text"
                  value={reqCity}
                  onChange={(e) => setReqCity(e.target.value)}
                  placeholder="City"
                  className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold"
              >
                Notify Compatible Donors
              </button>
            </form>

            <form
              onSubmit={handleCreateOrganNeed}
              className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 lg:col-span-2"
            >
              <h3 className="text-sm font-bold text-slate-900">Submit an Organ Donation Need</h3>
              <p className="text-xs text-slate-500">
                This creates an awareness request only. It does not verify eligibility or compatibility.
              </p>
              <div className="grid sm:grid-cols-4 gap-3">
                <select
                  value={organNeedCategory}
                  onChange={(e) => setOrganNeedCategory(e.target.value)}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  {['Kidney', 'Liver', 'Cornea', 'Heart', 'Lung', 'Other'].map((category) => (
                    <option key={category} value={category}>{category}</option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  value={organNeedHospital}
                  onChange={(e) => setOrganNeedHospital(e.target.value)}
                  placeholder="Hospital or treating facility"
                  className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <input
                  type="text"
                  value={organNeedDoctor}
                  onChange={(e) => setOrganNeedDoctor(e.target.value)}
                  placeholder="Doctor/contact (optional)"
                  className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
                <select
                  value={organNeedUrgency}
                  onChange={(e) => setOrganNeedUrgency(e.target.value as 'NORMAL' | 'URGENT' | 'CRITICAL')}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="NORMAL">Normal</option>
                  <option value="URGENT">Urgent</option>
                  <option value="CRITICAL">Critical</option>
                </select>
              </div>
              <textarea
                required
                minLength={4}
                value={organNeedInfo}
                onChange={(e) => setOrganNeedInfo(e.target.value)}
                placeholder="General request information"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                rows={3}
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold"
              >
                Submit Organ Need
              </button>
            </form>
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Your Blood Requests</h3>
            {donorRequests.length === 0 ? (
              <EmptyState
                icon={Droplets}
                title="No donor requests"
                description="Submitted blood requests and donor responses will appear here."
              />
            ) : (
              donorRequests.map((r) => (
                <div key={r.id} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="font-bold text-slate-900 text-sm">
                      {BLOOD_GROUP_LABELS[r.requestedBloodGroup]} • {r.unitsNeeded} unit(s) at{' '}
                      {r.hospitalName}
                    </p>
                    <div className="flex gap-2">
                      <StatusBadge status={r.urgency} />
                      <StatusBadge status={r.status} />
                    </div>
                  </div>
                  {!['CANCELLED', 'FULFILLED', 'EXPIRED'].includes(r.status) && (
                    <button
                      type="button"
                      onClick={() => setDonorRequestToCancel(r.id)}
                      className="text-xs font-semibold text-rose-700 hover:text-rose-800"
                    >
                      Cancel request
                    </button>
                  )}
                  {r.responses.map((resp) => (
                    <div key={resp.id} className="text-xs p-2.5 rounded-xl bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <strong>{resp.donor.fullName}</strong> — {resp.status}
                        {resp.donor.phone ? ` • Tel: ${resp.donor.phone}` : ''}
                        {resp.donor.email ? ` • ${resp.donor.email}` : ''}
                        {resp.message && <span className="block text-slate-600 mt-1">{resp.message}</span>}
                      </span>
                      {resp.consentToShareContact && resp.donor.id && (
                        <button
                          type="button"
                          onClick={() => void handleMessageDonor(resp.donor.id, r.id)}
                          className="px-3 py-1 rounded-lg bg-[#0f2744] text-white font-semibold"
                        >
                          Message Donor
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {tab === 'facilities' && (
        <div className="space-y-5">
          <div className="grid md:grid-cols-2 gap-4">
            <FeatureImage
              src={ASSETS.patientHospitalDiscovery}
              alt="Hospital discovery"
              className="max-h-52 object-contain py-3"
            />
            <FeatureImage
              src={ASSETS.patientPharmacyDiscovery}
              alt="Pharmacy discovery"
              className="max-h-52 object-contain py-3"
            />
          </div>
          <FacilityDiscoveryPanel
            initialLatitude={user?.patientProfile?.location?.latitude}
            initialLongitude={user?.patientProfile?.location?.longitude}
            initialLabel={user?.patientProfile?.location?.address}
          />
        </div>
      )}
      {tab === 'messages' && (
        <div className="space-y-5">
          <FeatureImage
            src={ASSETS.patientMessages}
            alt="Patient secure care messages"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <MessagingPanel />
        </div>
      )}

      {tab === 'emergency' && (
        <div className="space-y-6">
          <FeatureImage
            src={ASSETS.patientEmergency}
            alt="Emergency SOS support"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <div className="rounded-2xl bg-rose-50 border-2 border-rose-300 p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-extrabold text-rose-950 flex items-center gap-2">
                <ShieldAlert className="w-6 h-6 text-rose-600" /> Emergency SOS Support
              </h2>
              <p className="text-xs text-rose-900 mt-1 max-w-xl leading-relaxed">
                Triggering SOS immediately notifies your linked caretakers who have emergency
                alert permission. It does <strong>not</strong> automatically place a telephone call
                to public emergency services—use the direct dial link below if urgent response is
                required.
              </p>
              <input
                type="text"
                value={sosNote}
                onChange={(e) => setSosNote(e.target.value)}
                placeholder="Optional emergency note for your caretakers..."
                className="mt-3 w-full max-w-md px-3.5 py-2 rounded-xl border border-rose-300 bg-white text-sm"
              />
            </div>
            <div className="flex flex-col gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSosConfirmOpen(true)}
                className="px-5 py-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm shadow-lg"
              >
                Send Caretaker SOS Alert
              </button>
              <a
                href={`tel:${emergencyContacts[0]?.emergencyServiceNumber ?? defaultEmergencyNum}`}
                className="px-5 py-2.5 rounded-xl bg-white border border-rose-300 text-rose-800 font-bold text-xs flex items-center justify-center gap-2"
              >
                <PhoneCall className="w-4 h-4" /> Call Emergency (
                {emergencyContacts[0]?.emergencyServiceNumber ?? defaultEmergencyNum})
              </a>
            </div>
          </div>

          {sosResult && (
            <div className="rounded-xl bg-amber-50 border border-amber-300 p-4 text-xs text-amber-950 font-medium">
              {sosResult}
            </div>
          )}

          <div className="grid lg:grid-cols-2 gap-6">
            <form
              onSubmit={handleAddEmergencyContact}
              className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-900">Add Emergency Contact</h3>
              <input
                type="text"
                required
                value={ecName}
                onChange={(e) => setEcName(e.target.value)}
                placeholder="Contact Name"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <input
                type="text"
                required
                value={ecRel}
                onChange={(e) => setEcRel(e.target.value)}
                placeholder="Relationship"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <input
                type="tel"
                required
                value={ecPhone}
                onChange={(e) => setEcPhone(e.target.value)}
                placeholder="Phone Number"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#0f2744] text-white text-xs font-semibold"
              >
                Save Contact
              </button>
            </form>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Saved Emergency Contacts</h3>
              {emergencyContacts.length === 0 ? (
                <p className="text-xs text-slate-500">No emergency contacts configured yet.</p>
              ) : (
                emergencyContacts.map((ec) => (
                  <div
                    key={ec.id}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs"
                  >
                    <div>
                      <p className="font-bold text-slate-900">
                        {ec.name} ({ec.relationship})
                      </p>
                      <p className="text-slate-600">{ec.phone}</p>
                    </div>
                    <a
                      href={`tel:${ec.phone}`}
                      className="px-3 py-1.5 rounded-lg bg-teal-600 text-white font-semibold"
                    >
                      Call
                    </a>
                  </div>
                ))
              )}
            </div>
          </div>

          <ConfirmDialog
            open={sosConfirmOpen}
            danger
            title="Confirm Emergency SOS Alert"
            description="This will immediately dispatch high-priority SOS notifications to your linked caretakers. If this is a life-threatening emergency, dial emergency services directly."
            confirmLabel="Send SOS Alert Now"
            onConfirm={() => void handleTriggerSos()}
            onCancel={() => setSosConfirmOpen(false)}
          />
        </div>
      )}

      {tab === 'profile' && (
        <div className="space-y-5">
          <FeatureImage
            src={ASSETS.patientProfile}
            alt="Patient profile and account security"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <ProfileSettingsPanel />
        </div>
      )}
      <AppointmentDetailsDialog
        appointment={selectedAppointment}
        onClose={() => setSelectedAppointment(null)}
      />
      <ConfirmDialog
        open={Boolean(caretakerLinkToRevoke)}
        title="Revoke caretaker access?"
        description="This immediately removes the caretaker's active access to your patient records and care workflows."
        confirmLabel="Revoke access"
        danger
        onConfirm={() => {
          if (caretakerLinkToRevoke) {
            void handleCaretakerAction(caretakerLinkToRevoke, 'REVOKE');
          }
        }}
        onCancel={() => setCaretakerLinkToRevoke(null)}
      />
      <ConfirmDialog
        open={Boolean(appointmentToCancel)}
        title="Cancel appointment?"
        description="The appointment will be cancelled and its slot will become available again."
        confirmLabel="Cancel appointment"
        danger
        onConfirm={() => {
          if (appointmentToCancel) void handleCancelAppointment(appointmentToCancel);
        }}
        onCancel={() => setAppointmentToCancel(null)}
      />
      <ConfirmDialog
        open={Boolean(donorRequestToCancel)}
        title="Cancel donor request?"
        description="Pending donor notifications will be closed and the request will be marked cancelled."
        confirmLabel="Cancel request"
        danger
        onConfirm={() => {
          if (donorRequestToCancel) void handleCancelDonorRequest(donorRequestToCancel);
        }}
        onCancel={() => setDonorRequestToCancel(null)}
      />
    </DashboardLayout>
  );
}
