import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Calendar,
  Droplets,
  FileText,
  HeartHandshake,
  LayoutDashboard,
  MessageSquare,
  Pill,
  Settings
} from 'lucide-react';
import { api, getErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { useToast } from '../context/ToastContext';
import { DashboardLayout, NavTab } from '../components/layout/DashboardLayout';
import { ConfirmDialog, EmptyState, FeatureImage, StatusBadge } from '../components/ui/Common';
import { MedicalRecordsPanel } from '../components/shared/MedicalRecordsPanel';
import { MedicationPanel } from '../components/shared/MedicationPanel';
import { MessagingPanel } from '../components/shared/MessagingPanel';
import { ProfileSettingsPanel } from '../components/shared/ProfileSettingsPanel';
import { PrescriptionConsentPanel } from '../components/shared/PrescriptionConsentPanel';
import { AppointmentDetailsDialog } from '../components/shared/AppointmentDetailsDialog';
import { BloodGroup, BLOOD_GROUP_LABELS, CaretakerPermissionSet } from '../types';
import { ASSETS } from '../assets';

interface CaretakerLinkItem {
  id: string;
  patientId: string;
  relationship: string;
  status: string;
  invitedBy: string;
  patient: {
    id: string;
    fullName: string;
    email: string;
    phone: string;
  };
  permissions: CaretakerPermissionSet | null;
}

export function CaretakerDashboard() {
  const { user } = useAuth();
  const { socket } = useSocket();
  const { toast } = useToast();
  const [tab, setTab] = useState('overview');
  const [loadingPatientData, setLoadingPatientData] = useState(false);

  const [links, setLinks] = useState<CaretakerLinkItem[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const [appointments, setAppointments] = useState<Array<{
    id: string;
    status: string;
    slot: { startTime: string; endTime: string };
    doctor: {
      fullName: string;
      email?: string | null;
      phone?: string | null;
      doctorProfile?: {
        specialization?: string | null;
        hospitalName?: string | null;
        clinicAddress?: string | null;
      } | null;
    };
    patient: { id: string; fullName: string; email?: string | null; phone?: string | null };
  }>>([]);
  const [prescriptions, setPrescriptions] = useState<Array<{
    id: string;
    version: number;
    diagnosis?: string | null;
    doctor: { fullName: string };
    items: Array<{ medicineName: string; dosage: string; frequency: string }>;
  }>>([]);
  const [doctors, setDoctors] = useState<Array<{
    doctorId: string;
    fullName: string;
    specialization: string;
    availableSlots: Array<{ id: string; startTime: string }>;
  }>>([]);
  const [donorRequests, setDonorRequests] = useState<Array<{
    id: string;
    requestedBloodGroup: BloodGroup;
    unitsNeeded: number;
    hospitalName: string;
    urgency: string;
    status: string;
    patient: { id: string; fullName: string } | null;
    responses: Array<{
      id: string;
      status: string;
      consentToShareContact: boolean;
      message?: string | null;
      donor: { id: string; fullName: string; phone: string | null; email: string | null };
    }>;
  }>>([]);

  // Caretaker-assisted donor request form
  const [drBg, setDrBg] = useState<BloodGroup>('O_POS');
  const [drHospital, setDrHospital] = useState('');
  const [drUnits, setDrUnits] = useState('1');
  const [selectedAppointment, setSelectedAppointment] = useState<
    (typeof appointments)[number] | null
  >(null);
  const [appointmentToCancel, setAppointmentToCancel] = useState<string | null>(null);
  const [donorRequestToCancel, setDonorRequestToCancel] = useState<string | null>(null);

  const loadLinks = useCallback(async () => {
    try {
      const { data } = await api.get<{ links: CaretakerLinkItem[] }>('/caretakers');
      setLinks(data.links);
      const activeLinks = data.links.filter((l) => l.status === 'ACTIVE');
      if (activeLinks.length > 0 && !selectedPatientId) {
        setSelectedPatientId(activeLinks[0].patientId);
      }
    } catch (err) {
      toast('Could not load linked patients', 'error', getErrorMessage(err));
    }
  }, [selectedPatientId, toast]);

  useEffect(() => {
    void loadLinks();
  }, [loadLinks]);

  const activeLink = links.find((l) => l.patientId === selectedPatientId && l.status === 'ACTIVE');
  const perms = activeLink?.permissions;

  const loadPatientScopedData = useCallback(async () => {
    if (!selectedPatientId || !perms) return;
    setLoadingPatientData(true);
    try {
      if (perms.viewAppointments) {
        const [apptRes, docRes] = await Promise.all([
          api.get('/appointments', { params: { patientId: selectedPatientId } }),
          api.get('/doctors')
        ]);
        setAppointments(apptRes.data.appointments);
        setDoctors(docRes.data.doctors);
      } else {
        setAppointments([]);
      }

      if (perms.viewPrescriptions) {
        const rxRes = await api.get('/prescriptions', {
          params: { patientId: selectedPatientId }
        });
        setPrescriptions(rxRes.data.prescriptions);
      } else {
        setPrescriptions([]);
      }

      if (perms.assistDonorRequests) {
        const drRes = await api.get('/donors/requests');
        setDonorRequests(drRes.data.requests);
      } else {
        setDonorRequests([]);
      }
    } catch (err) {
      toast('Error loading patient care details', 'error', getErrorMessage(err));
    } finally {
      setLoadingPatientData(false);
    }
  }, [perms, selectedPatientId, toast]);

  useEffect(() => {
    void loadPatientScopedData();
  }, [loadPatientScopedData]);

  useEffect(() => {
    if (!socket) return;
    const refreshDonorRequests = (notification: { entityType?: string }) => {
      if (notification.entityType === 'DonorRequest') {
        void loadPatientScopedData();
      }
    };
    socket.on('notification:new', refreshDonorRequests);
    return () => {
      socket.off('notification:new', refreshDonorRequests);
    };
  }, [loadPatientScopedData, socket]);

  const handleLinkResponse = async (id: string, action: 'ACCEPT' | 'REJECT') => {
    try {
      await api.patch(`/caretakers/${id}/respond`, { action });
      toast(`Invitation ${action.toLowerCase()}ed`, 'success');
      await loadLinks();
    } catch (err) {
      toast('Action failed', 'error', getErrorMessage(err));
    }
  };

  const handleBookForPatient = async (slotId: string) => {
    try {
      await api.post('/appointments', {
        slotId,
        patientId: selectedPatientId,
        reason: 'Booked by authorised caretaker'
      });
      toast('Appointment booked for patient', 'success');
      await loadPatientScopedData();
    } catch (err) {
      toast('Booking failed', 'error', getErrorMessage(err));
    }
  };

  const handleCancelAppointment = async (id: string) => {
    try {
      await api.patch(`/appointments/${id}`, {
        action: 'CANCEL',
        reason: 'Cancelled by authorised caretaker'
      });
      setAppointmentToCancel(null);
      toast('Appointment cancelled', 'success');
      await loadPatientScopedData();
    } catch (err) {
      toast('Could not cancel appointment', 'error', getErrorMessage(err));
    }
  };

  const handleCreateDonorRequestForPatient = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const { data } = await api.post('/donors/requests', {
        patientId: selectedPatientId,
        requestedBloodGroup: drBg,
        unitsNeeded: Number(drUnits),
        hospitalName: drHospital,
        urgency: 'URGENT'
      });
      toast(`Notified ${data.matchedDonorsCount} compatible donor(s)`, 'success');
      setDrHospital('');
      await loadPatientScopedData();
    } catch (err) {
      toast('Donor request failed', 'error', getErrorMessage(err));
    }
  };

  const handleCancelDonorRequest = async (requestId: string) => {
    try {
      await api.delete(`/donors/requests/${requestId}`);
      setDonorRequestToCancel(null);
      toast('Donor request cancelled', 'success');
      await loadPatientScopedData();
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

  const activePatients = links.filter((l) => l.status === 'ACTIVE');
  const pendingInvites = links.filter((l) => l.status === 'PENDING' && l.invitedBy === 'PATIENT');

  const tabs: NavTab[] = [
    { id: 'overview', label: 'Overview & Links', icon: LayoutDashboard, badge: pendingInvites.length },
    { id: 'appointments', label: 'Appointments', icon: Calendar },
    { id: 'medications', label: 'Medicines', icon: Pill },
    { id: 'records', label: 'Medical Records', icon: FileText },
    { id: 'prescriptions', label: 'Prescriptions', icon: Activity },
    { id: 'donors', label: 'Donor Assistance', icon: Droplets },
    { id: 'messages', label: 'Messages', icon: MessageSquare },
    { id: 'profile', label: 'Profile & Security', icon: Settings }
  ];

  return (
    <DashboardLayout
      tabs={tabs}
      activeTab={tab}
      onTabChange={setTab}
      title={`Caretaker Portal — ${user?.fullName}`}
      subtitle={`Assisting ${activePatients.length} linked patient(s)`}
      heroImage={ASSETS.dashboardCaretaker}
      heroImageAlt="Caretaker supporting a patient"
    >
      {activePatients.length > 0 && tab !== 'overview' && tab !== 'profile' && tab !== 'messages' && (
        <div className="mb-6 bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
            Active Patient Context:
          </span>
          <select
            value={selectedPatientId}
            onChange={(e) => setSelectedPatientId(e.target.value)}
            className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold bg-white"
          >
            {activePatients.map((l) => (
              <option key={l.id} value={l.patientId}>
                {l.patient.fullName} ({l.relationship})
              </option>
            ))}
          </select>
        </div>
      )}

      {tab === 'overview' && (
        <div className="space-y-6">
          {pendingInvites.length > 0 && (
            <div className="bg-teal-50 border border-teal-200 rounded-2xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-teal-950">Pending Patient Invitations</h2>
              {pendingInvites.map((inv) => (
                <div
                  key={inv.id}
                  className="bg-white rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 border border-teal-100"
                >
                  <div>
                    <p className="font-bold text-slate-900 text-sm">{inv.patient.fullName}</p>
                    <p className="text-xs text-slate-500">
                      Relationship: {inv.relationship} • {inv.patient.email}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleLinkResponse(inv.id, 'ACCEPT')}
                      className="px-3.5 py-1.5 rounded-xl bg-teal-600 text-white text-xs font-semibold"
                    >
                      Accept Link
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLinkResponse(inv.id, 'REJECT')}
                      className="px-3.5 py-1.5 rounded-xl bg-slate-200 text-slate-700 text-xs font-semibold"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {activePatients.length === 0 ? (
            <EmptyState
              icon={HeartHandshake}
              title="No active linked patients"
              description="Accept a patient invitation above or wait for a patient to approve your link request."
            />
          ) : (
            <div className="grid md:grid-cols-2 gap-4">
              {activePatients.map((link) => (
                <div key={link.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="font-bold text-slate-900">{link.patient.fullName}</h3>
                      <p className="text-xs text-slate-500">
                        {link.relationship} • {link.patient.email}
                      </p>
                    </div>
                    <StatusBadge status={link.status} />
                  </div>
                  {link.permissions && (
                    <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
                      {Object.entries(link.permissions)
                        .filter(([k, v]) => typeof v === 'boolean' && v && k !== 'id')
                        .map(([k]) => (
                          <span
                            key={k}
                            className="px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 text-[11px] font-medium border border-purple-200"
                          >
                            {k}
                          </span>
                        ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'appointments' && (
        <div className="space-y-6">
          <FeatureImage
            src={ASSETS.caretakerAppointments}
            alt="Caretaker patient appointment schedule"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          {!perms?.viewAppointments ? (
            <EmptyState
              icon={Calendar}
              title="Permission not granted"
              description="The patient has not enabled appointment access for your account."
            />
          ) : loadingPatientData ? (
            <div role="status" className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
              Loading patient appointments...
            </div>
          ) : (
            <>
              {perms.manageAppointments && doctors.length > 0 && (
                <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">
                    Book Appointment on Behalf of Patient
                  </h3>
                  <div className="grid md:grid-cols-2 gap-3">
                    {doctors.map((d) => (
                      <div key={d.doctorId} className="p-3 rounded-xl border border-slate-200 text-xs">
                        <p className="font-bold text-slate-900">
                          Dr. {d.fullName} ({d.specialization})
                        </p>
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          {d.availableSlots.slice(0, 4).map((slot) => (
                            <button
                              key={slot.id}
                              type="button"
                              onClick={() => void handleBookForPatient(slot.id)}
                              className="px-2.5 py-1 rounded-lg bg-teal-50 border border-teal-200 text-teal-800 font-semibold"
                            >
                              {new Date(slot.startTime).toLocaleString()}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {appointments.length === 0 ? (
                <EmptyState
                  icon={Calendar}
                  title="No appointments yet"
                  description="Appointments for this patient will appear here when available."
                />
              ) : (
                <div className="space-y-3">
                  {appointments.map((a) => (
                    <div
                      key={a.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedAppointment(a)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') setSelectedAppointment(a);
                      }}
                      className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center justify-between"
                    >
                      <div>
                        <p className="font-bold text-slate-900 text-sm">
                          Dr. {a.doctor.fullName} • {a.doctor.doctorProfile?.specialization}
                        </p>
                        <p className="text-xs text-slate-500">
                          {new Date(a.slot.startTime).toLocaleString()}
                        </p>
                      </div>
                      <StatusBadge status={a.status} />
                      {perms.manageAppointments &&
                        !['CANCELLED', 'COMPLETED', 'REJECTED'].includes(a.status) && (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              setAppointmentToCancel(a.id);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 text-xs font-semibold"
                          >
                            Cancel
                          </button>
                        )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {tab === 'medications' &&
        (!perms?.viewMedications ? (
          <EmptyState
            icon={Pill}
            title="Permission not granted"
            description="The patient has not enabled medication schedule viewing for your account."
          />
        ) : (
          <div className="space-y-5">
            <FeatureImage
              src={ASSETS.caretakerMedicines}
              alt="Caretaker medication reminders"
              containerClassName="max-h-52"
              className="max-h-52 object-contain py-3"
            />
            <MedicationPanel
              patientIdForCaretaker={selectedPatientId}
              canRecordDose={Boolean(perms.recordMedicationTaken)}
              canCreateSchedule={Boolean(perms.recordMedicationTaken)}
            />
          </div>
        ))}

      {tab === 'records' &&
        (!perms?.viewMedicalRecords ? (
          <EmptyState
            icon={FileText}
            title="Permission not granted"
            description="The patient has not enabled medical record access for your account."
          />
        ) : (
          <div className="space-y-5">
            <FeatureImage
              src={ASSETS.caretakerRecords}
              alt="Caretaker authorized medical records"
              containerClassName="max-h-52"
              className="max-h-52 object-contain py-3"
            />
            <MedicalRecordsPanel patientIdForStaff={selectedPatientId} canUpload />
          </div>
        ))}

      {tab === 'prescriptions' &&
        (!perms?.viewPrescriptions ? (
          <EmptyState
            icon={Activity}
            title="Permission not granted"
            description="The patient has not enabled prescription viewing for your account."
          />
        ) : (
          <div className="space-y-3">
            <FeatureImage
              src={ASSETS.caretakerPrescriptions}
              alt="Caretaker authorized prescriptions"
              containerClassName="max-h-52"
              className="max-h-52 object-contain py-3"
            />
            <PrescriptionConsentPanel patientId={selectedPatientId} />
            {loadingPatientData ? (
              <div role="status" className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
                Loading prescriptions...
              </div>
            ) : prescriptions.length === 0 ? (
              <EmptyState
                icon={Activity}
                title="No prescriptions available"
                description="Prescriptions issued for this patient will appear here."
              />
            ) : (
              prescriptions.map((rx) => (
                <div key={rx.id} className="bg-white rounded-2xl border border-slate-200 p-4 text-xs">
                  <p className="font-bold text-slate-900">
                    Dr. {rx.doctor.fullName} (v{rx.version})
                  </p>
                  <p className="text-slate-600 mt-1">
                    {rx.items.map((i) => `${i.medicineName} ${i.dosage} (${i.frequency})`).join(', ')}
                  </p>
                </div>
              ))
            )}
          </div>
        ))}

      {tab === 'donors' &&
        (!perms?.assistDonorRequests ? (
          <EmptyState
            icon={Droplets}
            title="Permission not granted"
            description="The patient has not granted donor request assistance permission."
          />
        ) : (
          <div className="space-y-6">
            <FeatureImage
              src={ASSETS.caretakerDonors}
              alt="Caretaker donor assistance"
              containerClassName="max-h-52"
              className="max-h-52 object-contain py-3"
            />
            <form
              onSubmit={handleCreateDonorRequestForPatient}
              className="bg-white rounded-2xl border border-slate-200 p-5 grid sm:grid-cols-4 gap-3"
            >
              <select
                value={drBg}
                onChange={(e) => setDrBg(e.target.value as BloodGroup)}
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
                value={drUnits}
                onChange={(e) => setDrUnits(e.target.value)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <input
                type="text"
                required
                value={drHospital}
                onChange={(e) => setDrHospital(e.target.value)}
                placeholder="Hospital name"
                className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold"
              >
                Submit Donor Request
              </button>
            </form>

            {loadingPatientData ? (
              <div role="status" className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
                Loading donor requests...
              </div>
            ) : donorRequests.length === 0 ? (
              <EmptyState
                icon={Droplets}
                title="No donor requests"
                description="Donor requests for this patient will appear here."
              />
            ) : (
              donorRequests.map((r) => (
                <div key={r.id} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 text-sm">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <span>
                      <strong>{BLOOD_GROUP_LABELS[r.requestedBloodGroup]}</strong> • {r.unitsNeeded}{' '}
                      unit(s) at {r.hospitalName}
                      {r.patient ? ` • For ${r.patient.fullName}` : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={r.status} />
                      {!['CANCELLED', 'FULFILLED', 'EXPIRED'].includes(r.status) && (
                        <button
                          type="button"
                          onClick={() => setDonorRequestToCancel(r.id)}
                          className="text-xs font-semibold text-rose-700"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                  {r.responses.map((response) => (
                    <div key={response.id} className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <strong>{response.donor.fullName}</strong> • {response.status}
                        {response.donor.phone && <span className="ml-2">Tel: {response.donor.phone}</span>}
                        {response.donor.email && <span className="ml-2">Email: {response.donor.email}</span>}
                        {response.message && <p className="text-slate-600 mt-1">{response.message}</p>}
                      </div>
                      {response.consentToShareContact && response.donor.id && (
                        <button
                          type="button"
                          onClick={() => void handleMessageDonor(response.donor.id, r.id)}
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
        ))}

      {tab === 'messages' && (
        <div className="space-y-5">
          <FeatureImage
            src={ASSETS.caretakerMessages}
            alt="Caretaker secure care messages"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <MessagingPanel />
        </div>
      )}
      {tab === 'profile' && (
        <div className="space-y-5">
          <FeatureImage
            src={ASSETS.caretakerProfile}
            alt="Caretaker profile and account security"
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
        open={Boolean(appointmentToCancel)}
        title="Cancel appointment?"
        description="The appointment will be cancelled and the slot released."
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
        description="Pending donor notifications will be closed."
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
