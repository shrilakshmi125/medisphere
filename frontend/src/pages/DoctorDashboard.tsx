import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Calendar,
  Clock,
  Droplets,
  FileText,
  LayoutDashboard,
  MessageSquare,
  Plus,
  Settings,
  ShieldAlert,
  Trash2,
  Users
} from 'lucide-react';
import {
  Bar,
  BarChart,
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
import { MedicalRecordsPanel } from '../components/shared/MedicalRecordsPanel';
import { MessagingPanel } from '../components/shared/MessagingPanel';
import { ProfileSettingsPanel } from '../components/shared/ProfileSettingsPanel';
import { PrescriptionConsentPanel } from '../components/shared/PrescriptionConsentPanel';
import { OrganPledgeDiscoveryPanel } from '../components/shared/OrganPledgeDiscoveryPanel';
import { AppointmentDetailsDialog } from '../components/shared/AppointmentDetailsDialog';
import { BloodGroup, BLOOD_GROUP_LABELS } from '../types';
import { ASSETS } from '../assets';

function getKolkataDate(offsetDays = 0): string {
  const date = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export function DoctorDashboard() {
  const { user } = useAuth();
  const { socket } = useSocket();
  const { toast } = useToast();
  const [tab, setTab] = useState('overview');

  const [analytics, setAnalytics] = useState<{
    totals: {
      totalPatients: number;
      todayAppointments: number;
      pendingRequests: number;
      completedConsultations: number;
      openDonorRequests: number;
    };
    consultationTrend: Array<{ date: string; total: number; completed: number }>;
  } | null>(null);

  const [slots, setSlots] = useState<Array<{
    id: string;
    startTime: string;
    endTime: string;
    status: string;
    activeAppointment?: { patient: { fullName: string } } | null;
  }>>([]);
  const [slotDate, setSlotDate] = useState(() => getKolkataDate(1));
  const [slotStart, setSlotStart] = useState('09:00');
  const [slotEnd, setSlotEnd] = useState('12:00');
  const [slotDuration, setSlotDuration] = useState('30');

  const [appointments, setAppointments] = useState<Array<{
    id: string;
    status: string;
    reason?: string | null;
    slot: { startTime: string; endTime: string };
    patient: {
      id: string;
      fullName: string;
      email: string;
      phone?: string | null;
      patientProfile?: {
        bloodGroup?: string | null;
        age?: number | null;
        gender?: string | null;
        allergies?: string | null;
        medicalNotes?: string | null;
      } | null;
    };
    doctor?: {
      fullName: string;
      email?: string | null;
      phone?: string | null;
      doctorProfile?: {
        specialization?: string | null;
        hospitalName?: string | null;
        clinicAddress?: string | null;
      } | null;
    };
  }>>([]);
  const [consultNoteDraft, setConsultNoteDraft] = useState<Record<string, string>>({});

  const [patients, setPatients] = useState<Array<{
    patientId: string;
    fullName: string;
    email: string;
    phone: string;
  }>>([]);

  // Prescription form
  const [rxPatientId, setRxPatientId] = useState('');
  const [rxDiagnosis, setRxDiagnosis] = useState('');
  const [rxMedicine, setRxMedicine] = useState('');
  const [rxDosage, setRxDosage] = useState('');
  const [rxFrequency, setRxFrequency] = useState('Twice daily');
  const [rxDays, setRxDays] = useState('7');
  const [rxInstructions, setRxInstructions] = useState('');
  const [rxStatus, setRxStatus] = useState<'DRAFT' | 'ISSUED'>('ISSUED');
  const [rxEditingId, setRxEditingId] = useState<string | null>(null);
  const [prescriptions, setPrescriptions] = useState<Array<{
    id: string;
    version: number;
    isLatest: boolean;
    status: 'DRAFT' | 'ISSUED' | 'ARCHIVED';
    diagnosis?: string | null;
    patient: { id: string; fullName: string };
    items: Array<{
      medicineName: string;
      dosage: string;
      frequency: string;
      durationDays: number;
      instructions?: string | null;
    }>;
  }>>([]);

  // Urgent Donor Request state
  const [donorRequests, setDonorRequests] = useState<Array<{
    id: string;
    requestedBloodGroup: BloodGroup;
    unitsNeeded: number;
    hospitalName: string;
    urgency: string;
    status: string;
    responses: Array<{
      id: string;
      status: string;
      consentToShareContact: boolean;
      message?: string | null;
      donor: { id: string; fullName: string; phone: string | null; email: string | null };
    }>;
  }>>([]);
  const [drBloodGroup, setDrBloodGroup] = useState<BloodGroup>('O_NEG');
  const [drUnits, setDrUnits] = useState('2');
  const [drHospital, setDrHospital] = useState(user?.doctorProfile?.hospitalName ?? '');
  const [drCity, setDrCity] = useState('');
  const [drUrgency, setDrUrgency] = useState<'NORMAL' | 'URGENT' | 'CRITICAL'>('CRITICAL');
  const [drPatientId, setDrPatientId] = useState('');
  const [drNotes, setDrNotes] = useState('');
  const [selectedAppointment, setSelectedAppointment] = useState<
    (typeof appointments)[number] | null
  >(null);
  const [prescriptionToDelete, setPrescriptionToDelete] = useState<
    (typeof prescriptions)[number] | null
  >(null);
  const [slotToDelete, setSlotToDelete] = useState<string | null>(null);
  const [donorRequestToCancel, setDonorRequestToCancel] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [anRes, slotRes, apptRes, patRes, rxRes, drRes] = await Promise.all([
        api.get('/analytics/dashboard'),
        api.get('/doctors/me/slots'),
        api.get('/appointments'),
        api.get('/doctors/me/patients'),
        api.get('/prescriptions'),
        api.get('/donors/requests')
      ]);
      setAnalytics(anRes.data);
      setSlots(slotRes.data.slots);
      setAppointments(apptRes.data.appointments);
      setPatients(patRes.data.patients);
      if (patRes.data.patients.length > 0 && !rxPatientId) {
        setRxPatientId(patRes.data.patients[0].patientId);
      }
      setPrescriptions(rxRes.data.prescriptions);
      setDonorRequests(drRes.data.requests);
    } catch (err) {
      toast('Error loading doctor data', 'error', getErrorMessage(err));
    }
  }, [rxPatientId, toast]);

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

  const handlePublishSlots = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { data } = await api.post('/doctors/me/slots', {
        date: slotDate,
        startTime: slotStart,
        endTime: slotEnd,
        durationMins: Number(slotDuration)
      });
      toast(`Published ${data.slots.length} slot(s)`, 'success');
      await loadAll();
    } catch (err) {
      toast('Failed to publish slots', 'error', getErrorMessage(err));
    }
  };

  const handleDeleteSlot = async (slotId: string) => {
    try {
      await api.delete(`/doctors/me/slots/${slotId}`);
      toast('Slot removed', 'success');
      setSlotToDelete(null);
      await loadAll();
    } catch (err) {
      toast('Could not remove slot', 'error', getErrorMessage(err));
    }
  };

  const handleAppointmentAction = async (
    id: string,
    action: 'ACCEPT' | 'REJECT' | 'COMPLETE' | 'CANCEL'
  ) => {
    try {
      await api.patch(`/appointments/${id}`, {
        action,
        ...(action === 'REJECT' ? { reason: 'Slot unavailable / schedule conflict' } : {}),
        ...(action === 'COMPLETE' ? { consultationNotes: consultNoteDraft[id] || '' } : {})
      });
      toast(`Appointment ${action.toLowerCase()}ed`, 'success');
      await loadAll();
    } catch (err) {
      toast('Appointment update failed', 'error', getErrorMessage(err));
    }
  };

  const handleIssuePrescription = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        patientId: rxPatientId,
        status: rxStatus,
        diagnosis: rxDiagnosis || null,
        items: [
          {
            medicineName: rxMedicine,
            dosage: rxDosage,
            frequency: rxFrequency,
            durationDays: Number(rxDays),
            instructions: rxInstructions || null,
            reminderTimes: ['08:00', '20:00']
          }
        ]
      };
      if (rxEditingId) {
        await api.patch(`/prescriptions/${rxEditingId}`, payload);
        toast(
          rxStatus === 'DRAFT' ? 'Prescription draft updated' : 'Prescription issued',
          'success'
        );
      } else {
        await api.post('/prescriptions', payload);
        toast(rxStatus === 'DRAFT' ? 'Prescription draft saved' : 'Prescription issued', 'success');
      }
      setRxMedicine('');
      setRxDosage('');
      setRxInstructions('');
      setRxDiagnosis('');
      setRxEditingId(null);
      setRxStatus('ISSUED');
      await loadAll();
    } catch (err) {
      toast('Failed to issue prescription', 'error', getErrorMessage(err));
    }
  };

  const startEditingPrescription = (prescription: (typeof prescriptions)[number]) => {
    const item = prescription.items[0];
    if (!item) return;
    setRxEditingId(prescription.id);
    setRxPatientId(prescription.patient.id);
    setRxDiagnosis(prescription.diagnosis ?? '');
    setRxMedicine(item.medicineName);
    setRxDosage(item.dosage);
    setRxFrequency(item.frequency);
    setRxDays(String(item.durationDays));
    setRxInstructions(item.instructions ?? '');
    setRxStatus('DRAFT');
    setTab('patients');
  };

  const handleDeletePrescription = async () => {
    if (!prescriptionToDelete) return;
    try {
      await api.delete(`/prescriptions/${prescriptionToDelete.id}`);
      toast(
        prescriptionToDelete.status === 'DRAFT'
          ? 'Draft prescription deleted'
          : 'Prescription archived',
        'success'
      );
      setPrescriptionToDelete(null);
      await loadAll();
    } catch (err) {
      toast('Could not delete prescription', 'error', getErrorMessage(err));
    }
  };

  const handleCreateUrgentDonorRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { data } = await api.post('/donors/requests', {
        patientId: drPatientId || null,
        requestedBloodGroup: drBloodGroup,
        unitsNeeded: Number(drUnits),
        hospitalName: drHospital,
        city: drCity || undefined,
        urgency: drUrgency,
        clinicalNotes: drNotes || undefined
      });
      toast(
        `Urgent request active — notified ${data.matchedDonorsCount} compatible donor(s)`,
        'success'
      );
      setDrNotes('');
      await loadAll();
    } catch (err) {
      toast('Failed to initiate donor request', 'error', getErrorMessage(err));
    }
  };

  const handleDonorRequestStatus = async (
    requestId: string,
    status: 'CONTACTED' | 'FULFILLED' | 'CANCELLED',
    donorId?: string
  ) => {
    try {
      await api.patch(`/donors/requests/${requestId}/status`, { status, donorId });
      toast(`Request updated to ${status}`, 'success');
      setDonorRequestToCancel(null);
      await loadAll();
    } catch (err) {
      toast('Failed to update donor request', 'error', getErrorMessage(err));
    }
  };

  const handleMessageConsentingDonor = async (donorId: string, donorRequestId: string) => {
    try {
      await api.post('/messaging/conversations', {
        participantIds: [donorId],
        donorRequestId,
        title: 'Urgent Donor Coordination'
      });
      setTab('messages');
    } catch (err) {
      toast('Cannot start donor conversation', 'error', getErrorMessage(err));
    }
  };

  const tabs: NavTab[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'slots', label: 'Publish Slots', icon: Clock },
    {
      id: 'appointments',
      label: 'Appointments',
      icon: Calendar,
      badge: analytics?.totals.pendingRequests ?? 0
    },
    { id: 'patients', label: 'Patients & Rx', icon: Users },
    { id: 'records', label: 'Shared Records', icon: FileText },
    {
      id: 'donors',
      label: 'Urgent Donor Requests',
      icon: Droplets,
      badge: analytics?.totals.openDonorRequests ?? 0
    },
    { id: 'messages', label: 'Messages', icon: MessageSquare },
    { id: 'profile', label: 'Profile & Security', icon: Settings }
  ];

  return (
    <DashboardLayout
      tabs={tabs}
      activeTab={tab}
      onTabChange={setTab}
      title={`Dr. ${user?.fullName}`}
      subtitle={`${user?.doctorProfile?.specialization ?? 'Physician'} • ${
        user?.doctorProfile?.isVerified ? 'Verified Clinician' : 'Verification Pending'
      }`}
      heroImage={ASSETS.dashboardDoctor}
      heroImageAlt="Doctor reviewing patient charts and appointments"
    >
      {!user?.doctorProfile?.isVerified && (
        <div className="mb-6 rounded-2xl bg-amber-50 border border-amber-200 p-4 flex items-center gap-3 text-xs text-amber-900">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0" />
          <span>
            Your medical registration ({user?.doctorProfile?.registrationNumber}) is currently{' '}
            <strong>Pending Verification</strong>. Your public profile accurately displays this
            status until verified.
          </span>
        </div>
      )}

      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs font-medium text-slate-500">Linked Patients</p>
              <p className="text-3xl font-extrabold text-slate-900 mt-1">
                {analytics?.totals.totalPatients ?? 0}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs font-medium text-slate-500">Pending Requests</p>
              <p className="text-3xl font-extrabold text-amber-600 mt-1">
                {analytics?.totals.pendingRequests ?? 0}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs font-medium text-slate-500">Completed Consultations</p>
              <p className="text-3xl font-extrabold text-teal-700 mt-1">
                {analytics?.totals.completedConsultations ?? 0}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs font-medium text-slate-500">Open Donor Requests</p>
              <p className="text-3xl font-extrabold text-rose-600 mt-1">
                {analytics?.totals.openDonorRequests ?? 0}
              </p>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5">
            <h2 className="text-sm font-bold text-slate-900 mb-3">Consultation Trends</h2>
            {!analytics || analytics.consultationTrend.length === 0 ? (
              <EmptyState
                icon={Activity}
                title="No consultation data yet"
                description="Publish slots and complete appointments to view clinical analytics."
              />
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.consultationTrend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="total" fill="#0f2744" radius={[6, 6, 0, 0]} name="Total" />
                    <Bar dataKey="completed" fill="#0d9488" radius={[6, 6, 0, 0]} name="Completed" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'slots' && (
        <div className="space-y-6">
          <FeatureImage
            src={ASSETS.doctorSlots}
            alt="Doctor publishing appointment slots"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <form
            onSubmit={handlePublishSlots}
            className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
          >
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Plus className="w-4 h-4 text-teal-600" /> Publish Non-Overlapping Appointment Slots
            </h2>
            <div className="grid sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={slotDate}
                  onChange={(e) => setSlotDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Start Time</label>
                <input
                  type="time"
                  required
                  value={slotStart}
                  onChange={(e) => setSlotStart(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">End Time</label>
                <input
                  type="time"
                  required
                  value={slotEnd}
                  onChange={(e) => setSlotEnd(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Duration (mins)
                </label>
                <select
                  value={slotDuration}
                  onChange={(e) => setSlotDuration(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="15">15 minutes</option>
                  <option value="30">30 minutes</option>
                  <option value="45">45 minutes</option>
                  <option value="60">60 minutes</option>
                </select>
              </div>
            </div>
            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-teal-600 text-white text-sm font-semibold"
            >
              Publish Slots
            </button>
          </form>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {slots.map((s) => (
              <div
                key={s.id}
                className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center justify-between"
              >
                <div>
                  <p className="text-sm font-bold text-slate-900">
                    {new Date(s.startTime).toLocaleDateString()}
                  </p>
                  <p className="text-xs text-slate-600">
                    {new Date(s.startTime).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit'
                    })}{' '}
                    –{' '}
                    {new Date(s.endTime).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                  </p>
                  {s.activeAppointment && (
                    <p className="text-[11px] text-indigo-700 mt-0.5">
                      Booked by {s.activeAppointment.patient.fullName}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={s.status} />
                  {s.status !== 'BOOKED' && (
                    <button
                      type="button"
                      onClick={() => setSlotToDelete(s.id)}
                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'appointments' && (
        <div className="space-y-4">
          <FeatureImage
            src={ASSETS.doctorAppointments}
            alt="Doctor appointment details"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          {appointments.length === 0 ? (
            <EmptyState
              icon={Calendar}
              title="No appointment requests yet"
              description="Published slots booked by patients or authorised caretakers will appear here."
            />
          ) : (
            appointments.map((a) => (
              <div key={a.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedAppointment(a)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') setSelectedAppointment(a);
                    }}
                    className="cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-slate-900">{a.patient.fullName}</h3>
                      <StatusBadge status={a.status} />
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {new Date(a.slot.startTime).toLocaleString()} • {a.patient.email}
                    </p>
                    {a.reason && <p className="text-xs text-slate-600 mt-1">Reason: {a.reason}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {a.status === 'PENDING' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleAppointmentAction(a.id, 'ACCEPT')}
                          className="px-3.5 py-1.5 rounded-xl bg-teal-600 text-white text-xs font-semibold"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAppointmentAction(a.id, 'REJECT')}
                          className="px-3.5 py-1.5 rounded-xl bg-rose-50 text-rose-700 text-xs font-semibold"
                        >
                          Reject
                        </button>
                      </>
                    )}
                    {(a.status === 'CONFIRMED' || a.status === 'RESCHEDULED') && (
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={consultNoteDraft[a.id] ?? ''}
                          onChange={(e) =>
                            setConsultNoteDraft((prev) => ({ ...prev, [a.id]: e.target.value }))
                          }
                          placeholder="Consultation notes..."
                          className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => void handleAppointmentAction(a.id, 'COMPLETE')}
                          className="px-3.5 py-1.5 rounded-xl bg-[#0f2744] text-white text-xs font-semibold"
                        >
                          Complete
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'patients' && (
        <div className="space-y-6">
          <FeatureImage
            src={ASSETS.doctorPatients}
            alt="Doctor patient records and prescriptions"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <FeatureImage
            src={ASSETS.doctorPrescriptions}
            alt="Doctor prescription creation and revision"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          {rxPatientId && <PrescriptionConsentPanel patientId={rxPatientId} />}
          <form
            onSubmit={handleIssuePrescription}
            className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
          >
            <h2 className="text-sm font-bold text-slate-900">Issue Versioned Prescription</h2>
            {patients.length === 0 ? (
              <p className="text-xs text-slate-500">
                No linked patients yet. Once a patient books an appointment, you can issue
                prescriptions here.
              </p>
            ) : (
              <>
                <div className="grid sm:grid-cols-3 gap-3">
                  <select
                    value={rxPatientId}
                    onChange={(e) => setRxPatientId(e.target.value)}
                    className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                  >
                    {patients.map((p) => (
                      <option key={p.patientId} value={p.patientId}>
                        {p.fullName}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={rxDiagnosis}
                    onChange={(e) => setRxDiagnosis(e.target.value)}
                    placeholder="Diagnosis"
                    className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                  <input
                    type="text"
                    required
                    value={rxMedicine}
                    onChange={(e) => setRxMedicine(e.target.value)}
                    placeholder="Medicine name"
                    className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                  <input
                    type="text"
                    required
                    value={rxDosage}
                    onChange={(e) => setRxDosage(e.target.value)}
                    placeholder="Dosage (e.g., 500mg)"
                    className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                  <input
                    type="text"
                    required
                    value={rxFrequency}
                    onChange={(e) => setRxFrequency(e.target.value)}
                    placeholder="Frequency"
                    className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                  <input
                    type="number"
                    min={1}
                    value={rxDays}
                    onChange={(e) => setRxDays(e.target.value)}
                    placeholder="Duration days"
                    className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
                <div className="flex flex-col sm:flex-row gap-3">
                  <input
                    type="text"
                    value={rxInstructions}
                    onChange={(e) => setRxInstructions(e.target.value)}
                    placeholder="Clinical instructions"
                    className="flex-1 px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                  <button
                    type="submit"
                    className="px-5 py-2.5 rounded-xl bg-teal-600 text-white text-sm font-semibold"
                  >
                    {rxEditingId
                      ? 'Update Draft'
                      : rxStatus === 'DRAFT'
                        ? 'Save Draft'
                        : 'Issue Prescription'}
                  </button>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={rxStatus === 'DRAFT'}
                    onChange={(event) => setRxStatus(event.target.checked ? 'DRAFT' : 'ISSUED')}
                  />
                  Save as an editable draft
                </label>
              </>
            )}
          </form>

          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Issued Prescriptions</h3>
            {prescriptions.map((rx) => (
              <div key={rx.id} className="bg-white rounded-2xl border border-slate-200 p-4 text-xs">
                <div className="flex justify-between gap-3 font-bold text-slate-900">
                  <span>
                    {rx.patient.fullName} — Revision v{rx.version}
                  </span>
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      status={rx.status === 'ISSUED' && rx.isLatest ? 'ACTIVE' : rx.status}
                    />
                    {rx.status === 'DRAFT' && (
                      <button
                        type="button"
                        onClick={() => startEditingPrescription(rx)}
                        className="px-2 py-1 rounded-lg bg-teal-50 text-teal-700"
                      >
                        Edit
                      </button>
                    )}
                    {rx.status !== 'ARCHIVED' && (
                      <button
                        type="button"
                        onClick={() => setPrescriptionToDelete(rx)}
                        className="p-1 rounded-lg text-rose-600 hover:bg-rose-50"
                        aria-label={`Delete prescription for ${rx.patient.fullName}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-slate-600 mt-1">
                  {rx.items
                    .map((i) => `${i.medicineName} ${i.dosage} (${i.frequency}, ${i.durationDays}d)`)
                    .join(' • ')}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'records' && (
        <div className="space-y-5">
          <FeatureImage
            src={ASSETS.doctorRecords}
            alt="Doctor shared medical records"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <MedicalRecordsPanel canUpload={false} />
        </div>
      )}

      {tab === 'donors' && (
        <div className="space-y-6">
          <FeatureImage
            src={ASSETS.doctorDonors}
            alt="Doctor urgent donor requests"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <OrganPledgeDiscoveryPanel />
          <form
            onSubmit={handleCreateUrgentDonorRequest}
            className="bg-white rounded-2xl border-2 border-rose-200 p-5 space-y-4"
          >
            <h2 className="text-sm font-bold text-rose-900 flex items-center gap-2">
              <Droplets className="w-4 h-4 text-rose-600" /> Initiate Urgent Blood Donor Request
            </h2>
            <div className="grid sm:grid-cols-3 gap-3">
              <select
                value={drBloodGroup}
                onChange={(e) => setDrBloodGroup(e.target.value as BloodGroup)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white"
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
                value={drUnits}
                onChange={(e) => setDrUnits(e.target.value)}
                placeholder="Units needed"
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <select
                value={drUrgency}
                onChange={(e) => setDrUrgency(e.target.value as 'NORMAL' | 'URGENT' | 'CRITICAL')}
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              >
                <option value="NORMAL">Normal</option>
                <option value="URGENT">Urgent</option>
                <option value="CRITICAL">Critical</option>
              </select>
              <input
                type="text"
                required
                value={drHospital}
                onChange={(e) => setDrHospital(e.target.value)}
                placeholder="Hospital name"
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <input
                type="text"
                value={drCity}
                onChange={(e) => setDrCity(e.target.value)}
                placeholder="City"
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <select
                value={drPatientId}
                onChange={(e) => setDrPatientId(e.target.value)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              >
                <option value="">Optional: Link to patient</option>
                {patients.map((p) => (
                  <option key={p.patientId} value={p.patientId}>
                    {p.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                value={drNotes}
                onChange={(e) => setDrNotes(e.target.value)}
                placeholder="Clinical details / ward / blood bank desk info"
                className="flex-1 px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <button
                type="submit"
                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold"
              >
                Match &amp; Notify Compatible Donors
              </button>
            </div>
          </form>

          {donorRequests.length === 0 ? (
            <EmptyState
              icon={Droplets}
              title="No urgent donor requests yet"
              description="Submit an urgent blood request above to notify compatible registered donors."
            />
          ) : (
            <div className="space-y-4">
              {donorRequests.map((reqItem) => (
                <div key={reqItem.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-slate-900">
                        {BLOOD_GROUP_LABELS[reqItem.requestedBloodGroup]} • {reqItem.unitsNeeded}{' '}
                        unit(s) at {reqItem.hospitalName}
                      </h3>
                    </div>
                    <div className="flex gap-2">
                      <StatusBadge status={reqItem.urgency} />
                      <StatusBadge status={reqItem.status} />
                      {['PENDING', 'NOTIFYING', 'RESPONDED', 'ACCEPTED'].includes(
                        reqItem.status
                      ) && (
                        <button
                          type="button"
                          onClick={() => setDonorRequestToCancel(reqItem.id)}
                          className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 text-xs font-semibold"
                        >
                          Cancel request
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-2">
                    {reqItem.responses.map((resp) => (
                      <div
                        key={resp.id}
                        className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <span className="font-bold text-slate-900">{resp.donor.fullName}</span> •{' '}
                          <StatusBadge status={resp.status} />
                          {resp.donor.phone && (
                            <span className="ml-2 text-teal-700 font-semibold">
                              Tel: {resp.donor.phone}
                            </span>
                          )}
                          {resp.message && <p className="text-slate-600 mt-1">{resp.message}</p>}
                        </div>
                        <div className="flex gap-2">
                          {resp.consentToShareContact && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleMessageConsentingDonor(resp.donor.id, reqItem.id)
                              }
                              className="px-3 py-1 rounded-lg bg-[#0f2744] text-white font-semibold"
                            >
                              Message Donor
                            </button>
                          )}
                          {resp.status === 'ACCEPTED' && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleDonorRequestStatus(reqItem.id, 'FULFILLED', resp.donor.id)
                              }
                              className="px-3 py-1 rounded-lg bg-teal-600 text-white font-semibold"
                            >
                              Mark Fulfilled
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'messages' && (
        <div className="space-y-5">
          <FeatureImage
            src={ASSETS.doctorMessages}
            alt="Doctor secure care messages"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <MessagingPanel />
        </div>
      )}
      {tab === 'profile' && (
        <div className="space-y-5">
          <FeatureImage
            src={ASSETS.doctorProfile}
            alt="Doctor professional profile"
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
        open={Boolean(donorRequestToCancel)}
        title="Cancel donor request?"
        description="Pending donor responses will be withdrawn and the request marked cancelled."
        confirmLabel="Cancel request"
        danger
        onConfirm={() => {
          if (donorRequestToCancel) {
            void handleDonorRequestStatus(donorRequestToCancel, 'CANCELLED');
          }
        }}
        onCancel={() => setDonorRequestToCancel(null)}
      />
      <ConfirmDialog
        open={Boolean(slotToDelete)}
        title="Delete appointment slot?"
        description="This available slot will be permanently removed."
        confirmLabel="Delete slot"
        danger
        onConfirm={() => {
          if (slotToDelete) void handleDeleteSlot(slotToDelete);
        }}
        onCancel={() => setSlotToDelete(null)}
      />
      <ConfirmDialog
        open={Boolean(prescriptionToDelete)}
        title={
          prescriptionToDelete?.status === 'DRAFT'
            ? 'Delete draft prescription?'
            : 'Archive prescription?'
        }
        description={
          prescriptionToDelete?.status === 'DRAFT'
            ? 'This draft will be permanently deleted.'
            : 'The issued prescription will be archived and preserved for clinical history.'
        }
        confirmLabel={
          prescriptionToDelete?.status === 'DRAFT' ? 'Delete draft' : 'Archive prescription'
        }
        danger
        onConfirm={() => void handleDeletePrescription()}
        onCancel={() => setPrescriptionToDelete(null)}
      />
    </DashboardLayout>
  );
}
