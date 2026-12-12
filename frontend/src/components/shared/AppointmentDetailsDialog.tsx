import React from 'react';
import { Calendar, Clock, MapPin, Stethoscope, User, X } from 'lucide-react';
import { StatusBadge } from '../ui/Common';

interface AppointmentDetails {
  id: string;
  status: string;
  reason?: string | null;
  rejectionReason?: string | null;
  cancellationReason?: string | null;
  consultationNotes?: string | null;
  followUpDate?: string | null;
  slot: {
    startTime: string;
    endTime: string;
  };
  patient?: {
    fullName: string;
    email?: string | null;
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
      consultationFee?: number | null;
    } | null;
  };
}

export function AppointmentDetailsDialog({
  appointment,
  onClose
}: {
  appointment: AppointmentDetails | null;
  onClose: () => void;
}) {
  if (!appointment) return null;

  const start = new Date(appointment.slot.startTime);
  const end = new Date(appointment.slot.endTime);
  const location =
    appointment.doctor?.doctorProfile?.clinicAddress ??
    appointment.doctor?.doctorProfile?.hospitalName ??
    'Not recorded';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="appointment-details-title"
        className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl border border-slate-200"
      >
        <header className="p-5 sm:p-6 border-b border-slate-200 flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-teal-700">
              Appointment details
            </p>
            <h2 id="appointment-details-title" className="text-xl font-bold text-slate-900 mt-1">
              {appointment.patient
                ? appointment.patient.fullName
                : `Dr. ${appointment.doctor?.fullName ?? 'Unknown'}`}
            </h2>
            <div className="mt-2">
              <StatusBadge status={appointment.status} />
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close appointment details"
            className="p-2 rounded-xl hover:bg-slate-100 text-slate-500"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        <div className="p-5 sm:p-6 grid sm:grid-cols-2 gap-4">
          <Detail icon={Calendar} label="Date" value={start.toLocaleDateString()} />
          <Detail
            icon={Clock}
            label="Time"
            value={`${start.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit'
            })} – ${end.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit'
            })}`}
          />
          {appointment.doctor && (
            <Detail
              icon={Stethoscope}
              label="Doctor"
              value={`Dr. ${appointment.doctor.fullName}${
                appointment.doctor.doctorProfile?.specialization
                  ? ` • ${appointment.doctor.doctorProfile.specialization}`
                  : ''
              }`}
            />
          )}
          {appointment.patient && (
            <Detail icon={User} label="Patient" value={appointment.patient.fullName} />
          )}
          <Detail icon={MapPin} label="Hospital / Clinic" value={location} />
          {appointment.doctor?.email && (
            <Detail icon={User} label="Doctor email" value={appointment.doctor.email} />
          )}
          {appointment.doctor?.phone && (
            <Detail icon={User} label="Doctor phone" value={appointment.doctor.phone} />
          )}
          {appointment.patient?.email && (
            <Detail icon={User} label="Patient email" value={appointment.patient.email} />
          )}
          {appointment.patient?.phone && (
            <Detail icon={User} label="Patient phone" value={appointment.patient.phone} />
          )}
          {appointment.patient?.patientProfile && (
            <Detail
              icon={User}
              label="Relevant medical details"
              value={[
                appointment.patient.patientProfile.bloodGroup
                  ? `Blood group ${appointment.patient.patientProfile.bloodGroup}`
                  : null,
                appointment.patient.patientProfile.age
                  ? `Age ${appointment.patient.patientProfile.age}`
                  : null,
                appointment.patient.patientProfile.gender,
                appointment.patient.patientProfile.allergies
                  ? `Allergies: ${appointment.patient.patientProfile.allergies}`
                  : null,
                appointment.patient.patientProfile.medicalNotes
                  ? `Notes: ${appointment.patient.patientProfile.medicalNotes}`
                  : null
              ]
                .filter(Boolean)
                .join(' • ')}
            />
          )}
        </div>

        {(appointment.reason ||
          appointment.consultationNotes ||
          appointment.rejectionReason ||
          appointment.cancellationReason ||
          appointment.followUpDate) && (
          <div className="px-5 sm:px-6 pb-6 space-y-3">
            {appointment.reason && <Note label="Reason" value={appointment.reason} />}
            {appointment.consultationNotes && (
              <Note label="Consultation notes" value={appointment.consultationNotes} />
            )}
            {appointment.rejectionReason && (
              <Note label="Rejection reason" value={appointment.rejectionReason} />
            )}
            {appointment.cancellationReason && (
              <Note label="Cancellation reason" value={appointment.cancellationReason} />
            )}
            {appointment.followUpDate && (
              <Note
                label="Follow-up"
                value={new Date(appointment.followUpDate).toLocaleDateString()}
              />
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function Detail({
  icon: Icon,
  label,
  value
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex gap-3">
      <Icon className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-wide font-bold text-slate-500">{label}</p>
        <p className="text-sm font-semibold text-slate-900 break-words mt-0.5">{value}</p>
      </div>
    </div>
  );
}

function Note({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-200 p-3">
      <p className="text-[11px] uppercase tracking-wide font-bold text-slate-500">{label}</p>
      <p className="text-sm text-slate-700 mt-1">{value}</p>
    </div>
  );
}
