import React, { useCallback, useEffect, useState } from 'react';
import {
  Droplets,
  Heart,
  History,
  LayoutDashboard,
  MessageSquare,
  Settings,
  ShieldCheck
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
import { MessagingPanel } from '../components/shared/MessagingPanel';
import { ProfileSettingsPanel } from '../components/shared/ProfileSettingsPanel';
import { BloodGroup, BLOOD_GROUP_LABELS } from '../types';
import { ASSETS } from '../assets';

export function DonorDashboard() {
  const { user, refreshUser } = useAuth();
  const { socket } = useSocket();
  const { toast } = useToast();
  const [tab, setTab] = useState('overview');

  const [analytics, setAnalytics] = useState<{
    totals: {
      incomingRequests: number;
      acceptedRequests: number;
      totalDonations: number;
      totalUnitsDonated: number;
    };
    responseBreakdown: Array<{ status: string; count: number }>;
  } | null>(null);

  const [requests, setRequests] = useState<Array<{
    id: string;
    requestedBloodGroup: BloodGroup;
    unitsNeeded: number;
    hospitalName: string;
    hospitalAddress?: string | null;
    city?: string | null;
    urgency: string;
    status: string;
    clinicalNotes?: string | null;
    createdBy: { id: string; fullName: string; role: string };
    responses: Array<{
      id: string;
      status: string;
      consentToShareContact: boolean;
      message?: string | null;
    }>;
  }>>([]);

  const [history, setHistory] = useState<Array<{
    id: string;
    donationType: string;
    bloodGroup: BloodGroup;
    units: number;
    hospitalName: string;
    donatedAt: string;
    notes?: string | null;
  }>>([]);
  const [organContactRequests, setOrganContactRequests] = useState<Array<{
    id: string;
    status: string;
    reason: string;
    createdAt: string;
    requester: { id: string; fullName: string; role: string };
  }>>([]);
  const [organPledge, setOrganPledge] = useState<{
    id: string;
    status: 'ACTIVE' | 'WITHDRAWN';
    categories: string[];
    consentVisibility: boolean;
    consentContact: boolean;
    preferredContact: 'IN_APP' | 'EMAIL' | 'PHONE';
    allowPhoneSharing: boolean;
    events?: Array<{
      id: string;
      action: string;
      createdAt: string;
    }>;
  } | null>(null);
  const [withdrawPledgeConfirmOpen, setWithdrawPledgeConfirmOpen] = useState(false);
  const [responseToWithdraw, setResponseToWithdraw] = useState<string | null>(null);
  const [historyToDelete, setHistoryToDelete] = useState<(typeof history)[number] | null>(null);
  const [historyFilter, setHistoryFilter] = useState<'ALL' | 'BLOOD' | 'ORGAN' | 'BOTH'>('ALL');

  const [responseNotes, setResponseNotes] = useState<Record<string, string>>({});
  const [shareContactChoice, setShareContactChoice] = useState<Record<string, boolean>>({});

  // Manual donation history form
  const [histHospital, setHistHospital] = useState('');
  const [histUnits, setHistUnits] = useState('1');
  const [histDate, setHistDate] = useState(() =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date())
  );

  // Organ interest preferences
  const [organConsent, setOrganConsent] = useState(
    user?.donorProfile?.consentOrganInterest ?? false
  );
  const [organPrefs, setOrganPrefs] = useState<string[]>(
    user?.donorProfile?.organPreferences ?? []
  );
  const [organVisibility, setOrganVisibility] = useState(
    user?.donorProfile?.consentOrganVisibility ?? false
  );
  const [organContactConsent, setOrganContactConsent] = useState(
    user?.donorProfile?.consentOrganContact ?? false
  );
  const [preferredContact, setPreferredContact] = useState(
    user?.donorProfile?.preferredContact ?? 'IN_APP'
  );
  const [allowPhoneSharing, setAllowPhoneSharing] = useState(
    user?.donorProfile?.allowPhoneSharing ?? false
  );

  const loadAll = useCallback(async () => {
    try {
      const [anRes, reqRes, histRes, organReqRes, pledgeRes] = await Promise.all([
        api.get('/analytics/dashboard'),
        api.get('/donors/requests'),
        api.get('/donors/history'),
        api.get('/donors/organ-requests'),
        api.get('/donors/organ-pledge')
      ]);
      setAnalytics(anRes.data);
      setRequests(reqRes.data.requests);
      setHistory(histRes.data.history);
      setOrganContactRequests(organReqRes.data.requests);
      setOrganPledge(pledgeRes.data.pledge);
    } catch (err) {
      toast('Failed to load donor data', 'error', getErrorMessage(err));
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

  const handleToggleAvailability = async () => {
    try {
      await api.patch('/auth/profile', {
        profileData: { isAvailable: !user?.donorProfile?.isAvailable }
      });
      await refreshUser();
      toast('Availability updated', 'success');
    } catch (err) {
      toast('Could not update availability', 'error', getErrorMessage(err));
    }
  };

  const handleRespond = async (
    requestId: string,
    status: 'ACCEPTED' | 'DECLINED' | 'LATER'
  ) => {
    try {
      await api.post(`/donors/requests/${requestId}/respond`, {
        status,
        consentToShareContact: Boolean(shareContactChoice[requestId]),
        message: responseNotes[requestId] || undefined
      });
      toast(`Response "${status}" saved`, 'success');
      await loadAll();
    } catch (err) {
      toast('Could not send response', 'error', getErrorMessage(err));
    }
  };

  const handleStartChatWithRequestor = async (requestorId: string, requestId: string) => {
    try {
      await api.post('/messaging/conversations', {
        participantIds: [requestorId],
        donorRequestId: requestId,
        title: 'Blood Donation Coordination'
      });
      setTab('messages');
    } catch (err) {
      toast('Unable to open chat', 'error', getErrorMessage(err));
    }
  };

  const handleAddHistory = async (e: React.FormEvent) => {
    e.preventDefault();
    const bloodGroup = user?.donorProfile?.bloodGroup;
    if (!bloodGroup) {
      toast('Could not record donation', 'error', 'Your donor blood group is unavailable.');
      return;
    }
    try {
      await api.post('/donors/history', {
        bloodGroup,
        units: Number(histUnits),
        hospitalName: histHospital,
        donatedAt: histDate
      });
      toast('Donation record saved', 'success');
      setHistHospital('');
      await loadAll();
    } catch (err) {
      toast('Could not record donation', 'error', getErrorMessage(err));
    }
  };

  const handleSaveOrganPreferences = async () => {
    if (organConsent && organPrefs.length === 0) {
      toast('Select at least one organ category', 'warning');
      return;
    }
    if (!organConsent) {
      setOrganVisibility(false);
      setOrganContactConsent(false);
    }
    try {
      if (!organConsent) {
        await api.delete('/donors/organ-pledge');
      } else {
        await api.put('/donors/organ-pledge', {
          categories: organPrefs,
          consentVisibility: organVisibility,
          consentContact: organContactConsent,
          preferredContact,
          allowPhoneSharing: preferredContact === 'PHONE' && allowPhoneSharing
        });
      }
      await refreshUser();
      await loadAll();
      toast('Organ donation interest preferences updated', 'success');
    } catch (err) {
      toast('Could not update preferences', 'error', getErrorMessage(err));
    }
  };

  const handleWithdrawOrganPledge = async () => {
    try {
      await api.delete('/donors/organ-pledge');
      setWithdrawPledgeConfirmOpen(false);
      setOrganConsent(false);
      setOrganPrefs([]);
      setOrganVisibility(false);
      setOrganContactConsent(false);
      await refreshUser();
      await loadAll();
      toast('Organ pledge withdrawn', 'success');
    } catch (err) {
      toast('Could not withdraw organ pledge', 'error', getErrorMessage(err));
    }
  };

  const handleWithdrawResponse = async (requestId: string) => {
    try {
      await api.delete(`/donors/requests/${requestId}/response`);
      setResponseToWithdraw(null);
      await loadAll();
      toast('Donor response withdrawn', 'success');
    } catch (err) {
      toast('Could not withdraw response', 'error', getErrorMessage(err));
    }
  };

  const handleDeleteHistory = async () => {
    if (!historyToDelete) return;
    try {
      await api.delete(`/donors/history/${historyToDelete.id}`);
      setHistoryToDelete(null);
      await loadAll();
      toast('Donation history entry deleted', 'success');
    } catch (err) {
      toast('Could not delete history entry', 'error', getErrorMessage(err));
    }
  };

  const respondToOrganRequest = async (id: string, action: 'ACCEPT' | 'REJECT') => {
    try {
      await api.patch(`/donors/organ-requests/${id}/respond`, { action });
      toast(`Contact request ${action.toLowerCase()}ed`, 'success');
      await loadAll();
    } catch (err) {
      toast('Could not update contact request', 'error', getErrorMessage(err));
    }
  };

  const openOrganRequestConversation = async (request: (typeof organContactRequests)[number]) => {
    try {
      await api.post('/messaging/conversations', {
        participantIds: [request.requester.id],
        donorContactRequestId: request.id,
        title: 'Organ Donation Contact'
      });
      toast('Secure conversation is ready in Messages', 'success');
    } catch (err) {
      toast('Could not open secure conversation', 'error', getErrorMessage(err));
    }
  };

  const tabs: NavTab[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    {
      id: 'requests',
      label: 'Blood Requests',
      icon: Droplets,
      badge: analytics?.totals.incomingRequests ?? 0
    },
    { id: 'history', label: 'Donation History', icon: History },
    { id: 'organ', label: 'Organ Pledge Info', icon: Heart },
    { id: 'messages', label: 'Messages', icon: MessageSquare },
    { id: 'profile', label: 'Profile & Privacy', icon: Settings }
  ];

  const donorBg = user?.donorProfile?.bloodGroup
    ? BLOOD_GROUP_LABELS[user.donorProfile.bloodGroup]
    : 'N/A';
  const filteredHistory =
    historyFilter === 'ALL'
      ? history
      : history.filter((entry) => entry.donationType === historyFilter);

  return (
    <DashboardLayout
      tabs={tabs}
      activeTab={tab}
      onTabChange={setTab}
      title={`Donor Portal — ${user?.fullName}`}
      subtitle={`Blood Group ${donorBg} • ${
        user?.donorProfile?.isAvailable ? 'Available for Requests' : 'Currently Unavailable'
      }`}
      heroImage={ASSETS.dashboardDonor}
      heroImageAlt="Donor with blood donation and organ pledge information"
    >
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Availability &amp; Contact Privacy</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Your phone number is never shown publicly. Contact is shared only when you accept
                and explicitly consent.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleToggleAvailability()}
              className={`px-4 py-2 rounded-xl text-xs font-bold text-white transition ${
                user?.donorProfile?.isAvailable
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-slate-600 hover:bg-slate-700'
              }`}
            >
              {user?.donorProfile?.isAvailable ? 'Status: Available (Click to Pause)' : 'Status: Unavailable (Click to Enable)'}
            </button>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs text-slate-500">Pending Requests</p>
              <p className="text-3xl font-extrabold text-rose-600 mt-1">
                {analytics?.totals.incomingRequests ?? 0}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs text-slate-500">Accepted Requests</p>
              <p className="text-3xl font-extrabold text-teal-700 mt-1">
                {analytics?.totals.acceptedRequests ?? 0}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs text-slate-500">Recorded Donations</p>
              <p className="text-3xl font-extrabold text-slate-900 mt-1">
                {analytics?.totals.totalDonations ?? 0}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs text-slate-500">Total Units Donated</p>
              <p className="text-3xl font-extrabold text-indigo-700 mt-1">
                {analytics?.totals.totalUnitsDonated ?? 0}
              </p>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Response Activity</h3>
            {!analytics || analytics.responseBreakdown.length === 0 ? (
              <EmptyState
                icon={Droplets}
                title="No donor requests yet"
                description="When compatible blood requests match your blood group and availability, they will appear here."
              />
            ) : filteredHistory.length === 0 ? (
              <EmptyState
                icon={History}
                title="No matching donation history"
                description="Choose another donation type filter to view recorded entries."
              />
            ) : (
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.responseBreakdown}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="status" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#e11d48" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'requests' && (
        <div className="space-y-4">
          <FeatureImage
            src={ASSETS.donorRequests}
            alt="Donor blood request inbox"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          {requests.length === 0 ? (
            <EmptyState
              icon={Droplets}
              title="No incoming blood requests"
              description="You will be notified immediately when a compatible urgent or normal blood request matches your profile."
            />
          ) : (
            requests.map((r) => {
              const myResp = r.responses[0];
              const requestActive = !['CANCELLED', 'FULFILLED', 'EXPIRED'].includes(r.status);
              return (
                <div key={r.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-bold text-slate-900">
                          {BLOOD_GROUP_LABELS[r.requestedBloodGroup]} • {r.unitsNeeded} unit(s) at{' '}
                          {r.hospitalName}
                        </h3>
                        <StatusBadge status={r.urgency} />
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Requested by {r.createdBy.fullName} ({r.createdBy.role})
                        {r.city ? ` • ${r.city}` : ''}
                      </p>
                      {r.clinicalNotes && (
                        <p className="text-xs text-slate-600 mt-1">{r.clinicalNotes}</p>
                      )}
                    </div>
                    {myResp && <StatusBadge status={myResp.status} />}
                  </div>

                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={
                          shareContactChoice[r.id] ?? myResp?.consentToShareContact ?? false
                        }
                        onChange={(e) =>
                          setShareContactChoice((prev) => ({
                            ...prev,
                            [r.id]: e.target.checked
                          }))
                        }
                      />
                      Consent to share my contact details with this requestor
                    </label>
                    <input
                      type="text"
                      value={responseNotes[r.id] ?? ''}
                      onChange={(e) =>
                        setResponseNotes((prev) => ({ ...prev, [r.id]: e.target.value }))
                      }
                      placeholder="Optional note (e.g., Available after 5 PM)"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={!requestActive}
                        onClick={() => void handleRespond(r.id, 'ACCEPTED')}
                        className="px-3.5 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        Accept Request
                      </button>
                      <button
                        type="button"
                        disabled={!requestActive}
                        onClick={() => void handleRespond(r.id, 'LATER')}
                        className="px-3.5 py-1.5 rounded-lg bg-amber-500 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        Respond Later
                      </button>
                      <button
                        type="button"
                        disabled={!requestActive}
                        onClick={() => void handleRespond(r.id, 'DECLINED')}
                        className="px-3.5 py-1.5 rounded-lg bg-slate-200 text-slate-700 text-xs font-semibold disabled:opacity-50"
                      >
                        Decline
                      </button>
                      <button
                        type="button"
                        disabled={!requestActive}
                        onClick={() => void handleStartChatWithRequestor(r.createdBy.id, r.id)}
                        className="px-3.5 py-1.5 rounded-lg bg-[#0f2744] text-white text-xs font-semibold ml-auto disabled:opacity-50"
                      >
                        Message Requestor
                      </button>
                      {requestActive && myResp &&
                        ['NOTIFIED', 'LATER', 'DECLINED'].includes(myResp.status) && (
                          <button
                            type="button"
                            onClick={() => setResponseToWithdraw(r.id)}
                            className="px-3.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 text-xs font-semibold"
                          >
                            Withdraw Response
                          </button>
                        )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="space-y-6">
          <FeatureImage
            src={ASSETS.donorHistory}
            alt="Donor donation history"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <form
            onSubmit={handleAddHistory}
            className="bg-white rounded-2xl border border-slate-200 p-5 grid sm:grid-cols-4 gap-3"
          >
            <input
              type="text"
              required
              value={histHospital}
              onChange={(e) => setHistHospital(e.target.value)}
              placeholder="Hospital / Blood Bank"
              className="sm:col-span-2 px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="number"
              min={1}
              max={10}
              value={histUnits}
              onChange={(e) => setHistUnits(e.target.value)}
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <div className="flex gap-2">
              <input
                type="date"
                value={histDate}
                onChange={(e) => setHistDate(e.target.value)}
                className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-teal-600 text-white text-xs font-semibold"
              >
                Add
              </button>
            </div>
          </form>

          <div className="flex justify-end">
            <select
              value={historyFilter}
              onChange={(event) =>
                setHistoryFilter(event.target.value as 'ALL' | 'BLOOD' | 'ORGAN' | 'BOTH')
              }
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold"
            >
              <option value="ALL">All donation types</option>
              <option value="BLOOD">Blood</option>
              <option value="ORGAN">Organ</option>
              <option value="BOTH">Blood &amp; organ</option>
            </select>
          </div>

          {history.length === 0 ? (
            <EmptyState
              icon={History}
              title="No donation history recorded"
              description="Completed MediSphere donations or manually logged past donations appear here."
            />
          ) : filteredHistory.length === 0 ? (
            <EmptyState
              icon={History}
              title="No matching donation history"
              description="Choose another donation type filter to view recorded entries."
            />
          ) : (
            <div className="space-y-3">
              {filteredHistory.map((h) => (
                <div
                  key={h.id}
                  className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center justify-between text-sm"
                >
                  <div>
                    <p className="font-bold text-slate-900">
                      {h.hospitalName} ({BLOOD_GROUP_LABELS[h.bloodGroup]})
                    </p>
                    <p className="text-xs text-slate-500">
                      {new Date(h.donatedAt).toLocaleDateString()} • {h.units} unit(s)
                    </p>
                  </div>
                  <StatusBadge status={h.donationType} />
                  <button
                    type="button"
                    onClick={() => setHistoryToDelete(h)}
                    className="text-xs font-semibold text-rose-700"
                  >
                    Delete
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'organ' && (
        <div className="space-y-5">
          <FeatureImage
            src={ASSETS.donorOrganPledge}
            alt="Donor organ pledge information"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
          <div className="rounded-xl bg-indigo-50 border border-indigo-200 p-4 text-xs text-indigo-950 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
            <div>
              <strong>Important Medical &amp; Legal Notice:</strong> MediSphere stores your
              informational organ donation interest and consent preferences only. MediSphere does{' '}
              <strong>not</strong> perform organ matching, allocation, or transplantation
              decisions—all organ procedures are governed strictly by authorised medical authorities
              and applicable law.
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <input
              type="checkbox"
              checked={organConsent}
              onChange={(e) => {
                setOrganConsent(e.target.checked);
                if (!e.target.checked) {
                  setOrganVisibility(false);
                  setOrganContactConsent(false);
                }
              }}
            />
            Record my non-binding organ donation interest preference
          </label>

          <div className="grid sm:grid-cols-3 gap-2">
            {['Kidneys', 'Liver', 'Heart', 'Lungs', 'Corneas', 'Tissue'].map((organ) => (
              <label
                key={organ}
                className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 text-xs font-medium"
              >
                <input
                  type="checkbox"
                  checked={organPrefs.includes(organ)}
                  onChange={(e) =>
                    setOrganPrefs((prev) =>
                      e.target.checked ? [...prev, organ] : prev.filter((o) => o !== organ)
                    )
                  }
                />
                {organ}
              </label>
            ))}
          </div>

          <div className="space-y-3 rounded-xl border border-slate-200 p-4">
            <label className="flex items-start gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={organVisibility}
                disabled={!organConsent}
                onChange={(event) => {
                  setOrganVisibility(event.target.checked);
                  if (!event.target.checked) setOrganContactConsent(false);
                }}
              />
              Make my active pledge categories discoverable to patients and doctors (without my identity).
            </label>
            <label className="flex items-start gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={organContactConsent}
                disabled={!organConsent || !organVisibility}
                onChange={(event) => setOrganContactConsent(event.target.checked)}
              />
              Allow doctors to send me a contact request about these categories.
            </label>
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="text-xs font-semibold text-slate-700">
                Preferred contact channel
                <select
                  value={preferredContact}
                  onChange={(event) => setPreferredContact(event.target.value as typeof preferredContact)}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
                >
                  <option value="IN_APP">In-app messages</option>
                  <option value="EMAIL">Email, after I accept</option>
                  <option value="PHONE">Phone, after I accept</option>
                </select>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700 sm:pt-5">
                <input
                  type="checkbox"
                  checked={allowPhoneSharing}
                  disabled={preferredContact !== 'PHONE'}
                  onChange={(event) => setAllowPhoneSharing(event.target.checked)}
                />
                Explicitly allow phone sharing after acceptance
              </label>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleSaveOrganPreferences()}
            className="px-5 py-2.5 rounded-xl bg-teal-600 text-white text-sm font-semibold"
          >
            Save Preferences
          </button>
          {organPledge?.status === 'ACTIVE' && (
            <button
              type="button"
              onClick={() => setWithdrawPledgeConfirmOpen(true)}
              className="ml-2 px-5 py-2.5 rounded-xl bg-rose-50 text-rose-700 text-sm font-semibold"
            >
              Withdraw Pledge
            </button>
          )}
          {organPledge?.events && organPledge.events.length > 0 && (
            <div className="border-t border-slate-200 pt-4">
              <h3 className="text-sm font-bold text-slate-900">Pledge change history</h3>
              <div className="mt-2 space-y-2">
                {organPledge.events.slice(0, 6).map((event) => (
                  <div
                    key={event.id}
                    className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 p-3 text-xs"
                  >
                    <span className="font-semibold text-slate-700">
                      {event.action.replace(/_/g, ' ')}
                    </span>
                    <span className="text-slate-500">
                      {new Date(event.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="border-t border-slate-200 pt-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Doctor Contact Requests</h3>
            {organContactRequests.length === 0 ? (
              <EmptyState
                icon={Heart}
                title="No organ contact requests"
                description="Requests will appear here only when your pledge is discoverable and contact requests are enabled."
              />
            ) : (
              organContactRequests.map((request) => (
                <article key={request.id} className="rounded-xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      Dr. {request.requester.fullName}
                    </p>
                    <p className="text-xs text-slate-600 mt-1">{request.reason}</p>
                    <p className="text-xs text-slate-500 mt-1">
                      {new Date(request.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge status={request.status} />
                    {request.status === 'PENDING' && (
                      <>
                        <button
                          type="button"
                          onClick={() => void respondToOrganRequest(request.id, 'ACCEPT')}
                          className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold"
                        >
                          Accept
                        </button>
                        <button
                          type="button"
                          onClick={() => void respondToOrganRequest(request.id, 'REJECT')}
                          className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 text-xs font-semibold"
                        >
                          Reject
                        </button>
                      </>
                    )}
                    {request.status === 'ACCEPTED' && (
                      <button
                        type="button"
                        onClick={() => void openOrganRequestConversation(request)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                      >
                        Message Doctor
                      </button>
                    )}
                  </div>
                </article>
              ))
            )}
          </div>
          </div>
        </div>
      )}

      {tab === 'messages' && (
        <div className="space-y-5">
          <FeatureImage
            src={ASSETS.donorMessages}
            alt="Donor secure messages"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <MessagingPanel />
        </div>
      )}
      {tab === 'profile' && (
        <div className="space-y-5">
          <FeatureImage
            src={ASSETS.donorProfile}
            alt="Donor profile and privacy"
            containerClassName="max-h-52"
            className="max-h-52 object-contain py-3"
          />
          <ProfileSettingsPanel />
        </div>
      )}
      <ConfirmDialog
        open={Boolean(historyToDelete)}
        title="Delete donation history?"
        description="This recorded donation entry will be permanently deleted."
        confirmLabel="Delete history"
        danger
        onConfirm={() => void handleDeleteHistory()}
        onCancel={() => setHistoryToDelete(null)}
      />
      <ConfirmDialog
        open={withdrawPledgeConfirmOpen}
        title="Withdraw organ pledge?"
        description="Your pledge will become inactive and pending doctor contact requests will be closed."
        confirmLabel="Withdraw pledge"
        danger
        onConfirm={() => void handleWithdrawOrganPledge()}
        onCancel={() => setWithdrawPledgeConfirmOpen(false)}
      />
      <ConfirmDialog
        open={Boolean(responseToWithdraw)}
        title="Withdraw donor response?"
        description="Your response will be removed from this request and the requester will be notified."
        confirmLabel="Withdraw response"
        danger
        onConfirm={() => {
          if (responseToWithdraw) void handleWithdrawResponse(responseToWithdraw);
        }}
        onCancel={() => setResponseToWithdraw(null)}
      />
    </DashboardLayout>
  );
}
