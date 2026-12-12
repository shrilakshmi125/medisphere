import React, { useCallback, useEffect, useState } from 'react';
import { Check, Clock, Pill, Plus, XCircle } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { api, getErrorMessage } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { useSocket } from '../../context/SocketContext';
import { EmptyState, StatusBadge } from '../ui/Common';

interface Schedule {
  id: string;
  medicineName: string;
  dosage: string;
  frequency: string;
  startDate: string;
  endDate?: string | null;
  reminderTimes: string[];
  instructions?: string | null;
  prescribingDoctorName?: string | null;
  isActive: boolean;
}

interface Dose {
  id: string;
  scheduleId: string;
  scheduledFor: string;
  status: string;
  respondedAt?: string | null;
  schedule: {
    medicineName: string;
    dosage: string;
    instructions?: string | null;
  };
}

export function MedicationPanel({
  patientIdForCaretaker,
  canRecordDose = true,
  canCreateSchedule = true
}: {
  patientIdForCaretaker?: string;
  canRecordDose?: boolean;
  canCreateSchedule?: boolean;
}) {
  const { toast } = useToast();
  const {
    reminderSoundEnabled,
    setReminderSoundEnabled,
    requestNotificationPermission
  } = useSocket();
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [doses, setDoses] = useState<Dose[]>([]);
  const [summary, setSummary] = useState<{
    takenCount: number;
    skippedCount: number;
    missedCount: number;
    pendingCount: number;
    adherenceRate: number | null;
  }>({ takenCount: 0, skippedCount: 0, missedCount: 0, pendingCount: 0, adherenceRate: null });

  const [medicineName, setMedicineName] = useState('');
  const [dosage, setDosage] = useState('');
  const [frequency, setFrequency] = useState('Once daily');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState('');
  const [reminderTimesRaw, setReminderTimesRaw] = useState('08:00, 20:00');
  const [instructions, setInstructions] = useState('');
  const [prescribingDoctorName, setPrescribingDoctorName] = useState('');

  const loadData = useCallback(async () => {
    try {
      const { data } = await api.get<{
        schedules: Schedule[];
        doses: Dose[];
        summary: typeof summary;
      }>('/medications', {
        params: patientIdForCaretaker ? { patientId: patientIdForCaretaker } : undefined
      });
      setSchedules(data.schedules);
      setDoses(data.doses);
      setSummary(data.summary);
    } catch (err) {
      toast('Could not load medication schedule', 'error', getErrorMessage(err));
    }
  }, [patientIdForCaretaker, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    const reminderTimes = reminderTimesRaw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^\d{2}:\d{2}$/.test(s));

    if (reminderTimes.length === 0) {
      toast('Enter valid HH:MM reminder times (e.g., 08:00, 20:00)', 'warning');
      return;
    }

    try {
      await api.post('/medications/schedules', {
        ...(patientIdForCaretaker ? { patientId: patientIdForCaretaker } : {}),
        medicineName,
        dosage,
        frequency,
        startDate,
        endDate: endDate || null,
        reminderTimes,
        instructions: instructions || null,
        prescribingDoctorName: prescribingDoctorName || null
      });
      toast('Medication schedule created & doses scheduled', 'success');
      setMedicineName('');
      setDosage('');
      setInstructions('');
      await loadData();
    } catch (err) {
      toast('Failed to add medication schedule', 'error', getErrorMessage(err));
    }
  };

  const handleDoseAction = async (doseId: string, action: 'TAKEN' | 'SKIPPED' | 'SNOOZED') => {
    try {
      await api.post(`/medications/doses/${doseId}/action`, {
        action,
        ...(action === 'SNOOZED' ? { snoozeMinutes: 15 } : {})
      });
      toast(`Dose marked ${action}`, 'success');
      await loadData();
    } catch (err) {
      toast('Could not update dose status', 'error', getErrorMessage(err));
    }
  };

  const chartData = [
    { name: 'Taken', count: summary.takenCount },
    { name: 'Skipped', count: summary.skippedCount },
    { name: 'Missed', count: summary.missedCount },
    { name: 'Pending', count: summary.pendingCount }
  ];

  const handleNotificationPermission = async () => {
    const permission = await requestNotificationPermission();
    if (permission === 'granted') {
      toast('Browser medicine notifications enabled', 'success');
    } else if (permission === 'denied') {
      toast('Browser notifications blocked', 'warning', 'Enable notifications in browser site settings.');
    } else {
      toast('Notification permission was not granted', 'warning');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-teal-50 border border-teal-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-teal-950">Medicine reminder settings</h3>
          <p className="text-xs text-teal-800 mt-1">
            Reminders require the app to be open for live alerts. Browser notifications also require permission.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void handleNotificationPermission()}
            className="px-3 py-2 rounded-xl bg-white border border-teal-200 text-teal-800 text-xs font-semibold"
          >
            Enable Browser Alerts
          </button>
          <button
            type="button"
            onClick={() => setReminderSoundEnabled(!reminderSoundEnabled)}
            className={`px-3 py-2 rounded-xl border text-xs font-semibold ${
              reminderSoundEnabled
                ? 'bg-teal-600 border-teal-600 text-white'
                : 'bg-white border-slate-300 text-slate-700'
            }`}
          >
            Sound: {reminderSoundEnabled ? 'On' : 'Off'}
          </button>
        </div>
      </div>
      {/* Adherence Metrics */}
      <div className="grid sm:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Adherence Rate</p>
          <p className="text-2xl font-extrabold text-teal-700 mt-1">
            {summary.adherenceRate != null ? `${summary.adherenceRate}%` : '—'}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Taken Doses (30d)</p>
          <p className="text-2xl font-extrabold text-emerald-700 mt-1">{summary.takenCount}</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Skipped / Missed</p>
          <p className="text-2xl font-extrabold text-rose-600 mt-1">
            {summary.skippedCount + summary.missedCount}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Scheduled / Pending</p>
          <p className="text-2xl font-extrabold text-amber-600 mt-1">{summary.pendingCount}</p>
        </div>
      </div>

      {canCreateSchedule && (
        <form
          onSubmit={handleCreateSchedule}
          className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Plus className="w-4 h-4 text-teal-600" /> Add Prescribed Medicine Schedule
            </h3>
            <span className="text-[11px] text-slate-500">
              Enter clinician-prescribed dosage only
            </span>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <input
              type="text"
              required
              value={medicineName}
              onChange={(e) => setMedicineName(e.target.value)}
              placeholder="Medicine name"
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="text"
              required
              value={dosage}
              onChange={(e) => setDosage(e.target.value)}
              placeholder="Prescribed dosage (e.g., 500mg)"
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="text"
              required
              value={frequency}
              onChange={(e) => setFrequency(e.target.value)}
              placeholder="Frequency (e.g., Twice daily)"
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="text"
              required
              value={reminderTimesRaw}
              onChange={(e) => setReminderTimesRaw(e.target.value)}
              placeholder="Times HH:MM (08:00, 20:00)"
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="date"
              required
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="text"
              value={prescribingDoctorName}
              onChange={(e) => setPrescribingDoctorName(e.target.value)}
              placeholder="Prescribing doctor (optional)"
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="text"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Instructions (e.g., After meals)"
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
          </div>
          <button
            type="submit"
            className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold"
          >
            Save Schedule &amp; Generate Reminders
          </button>
        </form>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Scheduled Doses */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <h3 className="text-sm font-bold text-slate-900">Scheduled &amp; Recent Doses</h3>
          {doses.length === 0 ? (
            <EmptyState
              icon={Pill}
              title="No medicine schedules created"
              description="Add a prescribed medicine above to generate persistent dose reminders."
            />
          ) : (
            <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
              {doses.map((d) => (
                <div
                  key={d.id}
                  className="rounded-xl border border-slate-200 p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold text-slate-900">{d.schedule.medicineName}</p>
                      <StatusBadge status={d.status} />
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5">
                      {d.schedule.dosage} • {new Date(d.scheduledFor).toLocaleString()}
                    </p>
                  </div>
                  {canRecordDose && (d.status === 'PENDING' || d.status === 'SNOOZED') && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleDoseAction(d.id, 'TAKEN')}
                        className="px-2.5 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-semibold flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" /> Taken
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDoseAction(d.id, 'SNOOZED')}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-500 text-white text-xs font-semibold flex items-center gap-1"
                      >
                        <Clock className="w-3.5 h-3.5" /> Snooze
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDoseAction(d.id, 'SKIPPED')}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Skip
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Adherence Chart & Active Schedules */}
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-5">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Dose Adherence Overview</h3>
            {doses.length === 0 ? (
              <p className="text-xs text-slate-500 py-10 text-center">
                No dose history recorded yet.
              </p>
            ) : (
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#0d9488" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900">Active Schedules ({schedules.length})</h3>
            {schedules.map((s) => (
              <div key={s.id} className="text-xs p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex justify-between font-semibold text-slate-900">
                  <span>
                    {s.medicineName} ({s.dosage})
                  </span>
                  <span className="text-teal-700">{s.reminderTimes.join(', ')}</span>
                </div>
                <p className="text-slate-500 mt-0.5">
                  {s.frequency} {s.instructions ? `• ${s.instructions}` : ''}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
