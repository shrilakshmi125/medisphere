import React, { useCallback, useEffect, useState } from 'react';
import { Check, Clock, Pill, Plus, Trash2, XCircle } from 'lucide-react';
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
import { ConfirmDialog, EmptyState, StatusBadge } from '../ui/Common';

interface Schedule {
  id: string;
  medicineName: string;
  dosage: string;
  numberOfTablets: number;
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

function getKolkataDateKey(value: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function formatKolkataDateTime(value: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(value));
}

function getKolkataToday(): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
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
    testReminderSound,
    requestNotificationPermission
  } = useSocket();
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [doses, setDoses] = useState<Dose[]>([]);
  const [summary, setSummary] = useState<{
    totalScheduledDoses: number;
    takenCount: number;
    skippedCount: number;
    missedCount: number;
    pendingCount: number;
    adherenceRate: number | null;
  }>({
    totalScheduledDoses: 0,
    takenCount: 0,
    skippedCount: 0,
    missedCount: 0,
    pendingCount: 0,
    adherenceRate: null
  });

  const [medicineName, setMedicineName] = useState('');
  const [dosage, setDosage] = useState('');
  const [numberOfTablets, setNumberOfTablets] = useState('1');
  const [frequency, setFrequency] = useState('Once daily');
  const [startDate, setStartDate] = useState(getKolkataToday);
  const [endDate, setEndDate] = useState('');
  const [reminderTimesRaw, setReminderTimesRaw] = useState('08:00, 20:00');
  const [instructions, setInstructions] = useState('');
  const [prescribingDoctorName, setPrescribingDoctorName] = useState('');
  const [scheduleToDelete, setScheduleToDelete] = useState<Schedule | null>(null);
  const [selectedScheduleId, setSelectedScheduleId] = useState<string | null>(null);
  const [selectedHistoryDate, setSelectedHistoryDate] = useState(getKolkataToday);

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
        numberOfTablets: Number(numberOfTablets),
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
      setNumberOfTablets('1');
      setInstructions('');
      await loadData();
    } catch (err) {
      toast('Failed to add medication schedule', 'error', getErrorMessage(err));
    }
  };

  const handleDoseAction = async (
    doseId: string,
    action: 'TAKEN' | 'MISSED' | 'SKIPPED' | 'SNOOZED'
  ) => {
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

  const handleDeleteSchedule = async () => {
    if (!scheduleToDelete) return;
    try {
      await api.delete(`/medications/schedules/${scheduleToDelete.id}`);
      toast('Medicine schedule archived; dose history preserved', 'success');
      setScheduleToDelete(null);
      await loadData();
    } catch (err) {
      toast('Could not delete medicine schedule', 'error', getErrorMessage(err));
    }
  };

  const chartData = [
    { name: 'Taken', count: summary.takenCount },
    { name: 'Skipped', count: summary.skippedCount },
    { name: 'Missed', count: summary.missedCount },
    { name: 'Pending', count: summary.pendingCount }
  ];
  const selectedSchedule = schedules.find((schedule) => schedule.id === selectedScheduleId);
  const selectedDayDoses = selectedSchedule
    ? doses
        .filter(
          (dose) =>
            dose.scheduleId === selectedSchedule.id &&
            getKolkataDateKey(dose.scheduledFor) === selectedHistoryDate
        )
        .sort((left, right) => left.scheduledFor.localeCompare(right.scheduledFor))
    : [];

  const handleNotificationPermission = async () => {
    const permission = await requestNotificationPermission();
    if (permission === 'granted') {
      toast('Browser medicine notifications enabled', 'success');
    } else if (permission === 'denied') {
      toast('Browser notifications blocked', 'warning', 'Enable notifications in browser site settings.');
    } else if (permission === 'unsupported') {
      toast('Browser notifications are unavailable', 'warning', 'In-app reminders remain available while MediSphere is open.');
    } else {
      toast('Notification permission was not granted', 'warning');
    }
  };

  const handleReminderSoundToggle = () => {
    const enabled = !reminderSoundEnabled;
    setReminderSoundEnabled(enabled);
    if (enabled) {
      void testReminderSound().then((played) => {
        if (!played) {
          toast(
            'Reminder sound is enabled, but audio playback was blocked',
            'warning',
            'Use Test Sound after allowing audio in your browser. The visible reminder will still work.'
          );
        }
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-teal-50 border border-teal-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-teal-950">Medicine reminder settings</h3>
          <p className="text-xs text-teal-800 mt-1">
            Keep MediSphere open for live reminders. Enable sound once while the app is open; browser autoplay and notification settings may restrict alerts.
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
            onClick={handleReminderSoundToggle}
            className={`px-3 py-2 rounded-xl border text-xs font-semibold ${
              reminderSoundEnabled
                ? 'bg-teal-600 border-teal-600 text-white'
                : 'bg-white border-slate-300 text-slate-700'
            }`}
          >
            Sound: {reminderSoundEnabled ? 'On' : 'Off'}
          </button>
          <button
            type="button"
            onClick={() => {
              void testReminderSound().then((played) => {
                toast(
                  played ? 'Reminder sound played' : 'Reminder sound unavailable',
                  played ? 'success' : 'warning',
                  played
                    ? undefined
                    : 'Allow audio playback in your browser and make sure reminder sound is enabled. Visible reminders will still work.'
                );
              });
            }}
            disabled={!reminderSoundEnabled}
            className="px-3 py-2 rounded-xl bg-white border border-teal-200 text-teal-800 text-xs font-semibold disabled:opacity-50"
          >
            Test Sound
          </button>
        </div>
      </div>
      {/* Adherence Metrics */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Scheduled Doses</p>
          <p className="text-2xl font-extrabold text-slate-900 mt-1">
            {summary.totalScheduledDoses}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Adherence Rate</p>
          <p className="text-2xl font-extrabold text-teal-700 mt-1">
            {summary.adherenceRate != null ? `${summary.adherenceRate}%` : '—'}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-xs font-medium text-slate-500">Taken Doses</p>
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
              type="number"
              required
              min={1}
              max={20}
              value={numberOfTablets}
              onChange={(e) => setNumberOfTablets(e.target.value)}
              placeholder="Number of tablets"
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
                      {d.schedule.dosage} • {formatKolkataDateTime(d.scheduledFor)} IST
                    </p>
                    {d.respondedAt && (
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Recorded {formatKolkataDateTime(d.respondedAt)} IST
                      </p>
                    )}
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
                      <button
                        type="button"
                        onClick={() => void handleDoseAction(d.id, 'MISSED')}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-100 text-rose-700 text-xs font-semibold"
                      >
                        Missed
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
                <button
                  type="button"
                  aria-expanded={selectedScheduleId === s.id}
                  onClick={() => setSelectedScheduleId(selectedScheduleId === s.id ? null : s.id)}
                  className="w-full text-left"
                >
                  <span className="flex justify-between gap-2 font-semibold text-slate-900">
                    <span>{s.medicineName} ({s.dosage})</span>
                    <span className="text-teal-700">{s.reminderTimes.join(', ')}</span>
                  </span>
                  <span className="block text-slate-500 mt-0.5">
                    {s.frequency} • {s.numberOfTablets} tablet(s)
                  </span>
                  <span className="block text-teal-700 font-semibold mt-1">
                    {selectedScheduleId === s.id ? 'Hide details' : 'View medicine details'}
                  </span>
                </button>
                {canCreateSchedule && (
                  <button
                    type="button"
                    onClick={() => setScheduleToDelete(s)}
                    className="mt-2 inline-flex items-center gap-1 text-rose-600 font-semibold hover:text-rose-700"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete schedule
                  </button>
                )}
              </div>
            ))}
            {selectedSchedule && (
              <section className="rounded-xl border border-teal-200 bg-teal-50 p-4 space-y-3">
                <h4 className="font-bold text-slate-900">{selectedSchedule.medicineName} details</h4>
                <dl className="grid sm:grid-cols-2 gap-2 text-xs text-slate-700">
                  <div><dt className="font-semibold">Dosage</dt><dd>{selectedSchedule.dosage}</dd></div>
                  <div><dt className="font-semibold">Number of tablets</dt><dd>{selectedSchedule.numberOfTablets}</dd></div>
                  <div><dt className="font-semibold">Frequency</dt><dd>{selectedSchedule.frequency}</dd></div>
                  <div><dt className="font-semibold">Scheduled times (IST)</dt><dd>{selectedSchedule.reminderTimes.join(', ')}</dd></div>
                  <div><dt className="font-semibold">Start date</dt><dd>{getKolkataDateKey(selectedSchedule.startDate)}</dd></div>
                  <div><dt className="font-semibold">End date</dt><dd>{selectedSchedule.endDate ? getKolkataDateKey(selectedSchedule.endDate) : 'Ongoing'}</dd></div>
                  <div><dt className="font-semibold">Prescribing doctor</dt><dd>{selectedSchedule.prescribingDoctorName || 'Not specified'}</dd></div>
                  <div><dt className="font-semibold">Instructions</dt><dd>{selectedSchedule.instructions || 'None'}</dd></div>
                </dl>
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                  Dose history date
                  <input
                    type="date"
                    value={selectedHistoryDate}
                    onChange={(event) => setSelectedHistoryDate(event.target.value)}
                    className="rounded-lg border border-slate-300 px-2 py-1"
                  />
                </label>
                {selectedDayDoses.length === 0 ? (
                  <p className="text-xs text-slate-600">No doses recorded for this date.</p>
                ) : (
                  <ul className="space-y-2">
                    {selectedDayDoses.map((dose) => (
                      <li key={dose.id} className="flex items-center justify-between gap-2 rounded-lg bg-white p-2 text-xs">
                        <span>{formatKolkataDateTime(dose.scheduledFor)} IST</span>
                        <StatusBadge status={dose.status} />
                        {dose.respondedAt && <span>Recorded {formatKolkataDateTime(dose.respondedAt)} IST</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
          <ConfirmDialog
            open={Boolean(scheduleToDelete)}
            title="Delete medicine schedule?"
            description={`Future doses for ${scheduleToDelete?.medicineName ?? 'this medicine'} will be removed. Recorded dose history will be preserved.`}
            confirmLabel="Delete schedule"
            danger
            onConfirm={() => void handleDeleteSchedule()}
            onCancel={() => setScheduleToDelete(null)}
          />
        </div>
      </div>
    </div>
  );
}
