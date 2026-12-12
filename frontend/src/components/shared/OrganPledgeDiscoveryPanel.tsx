import React, { useCallback, useEffect, useState } from 'react';
import { HeartHandshake } from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { EmptyState, StatusBadge } from '../ui/Common';

interface Pledge {
  donorRef?: string;
  displayLabel?: string;
  categories?: string[];
  category?: string;
  count?: number;
  city?: string | null;
  contactAllowed?: boolean;
}

interface ContactRequest {
  id: string;
  status: string;
  reason: string;
  createdAt: string;
  donor: { id: string; fullName: string; phone?: string | null; email?: string | null };
}

export function OrganPledgeDiscoveryPanel() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [pledges, setPledges] = useState<Pledge[]>([]);
  const [requests, setRequests] = useState<ContactRequest[]>([]);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const isDoctor = user?.role === 'DOCTOR';

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get<{ pledges: Pledge[]; notice: string }>(
        '/donors/organ-pledges'
      );
      setPledges(data.pledges);
      if (isDoctor) {
        const requestData = await api.get<{ requests: ContactRequest[] }>('/donors/organ-requests');
        setRequests(requestData.data.requests);
      }
    } catch (err) {
      toast('Could not load organ pledge information', 'error', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [isDoctor, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const requestContact = async (pledge: Pledge) => {
    if (!pledge.donorRef || reason.trim().length < 4) return;
    try {
      await api.post('/donors/organ-requests', {
        donorId: pledge.donorRef,
        reason: reason.trim()
      });
      setReason('');
      toast('Secure contact request sent to donor', 'success');
      await loadData();
    } catch (err) {
      toast('Could not request donor contact', 'error', getErrorMessage(err));
    }
  };

  const openAcceptedConversation = async (item: ContactRequest) => {
    if (!item.donor.id) return;
    try {
      await api.post('/messaging/conversations', {
        participantIds: [item.donor.id],
        donorContactRequestId: item.id,
        title: 'Organ Donation Contact'
      });
      toast('Secure donor conversation is ready in Messages', 'success');
    } catch (err) {
      toast('Could not open donor conversation', 'error', getErrorMessage(err));
    }
  };

  const updateRequestStatus = async (item: ContactRequest, action: 'WITHDRAW' | 'COMPLETE') => {
    try {
      await api.patch(`/donors/organ-requests/${item.id}/status`, { action });
      toast(
        action === 'WITHDRAW' ? 'Contact request withdrawn' : 'Contact request completed',
        'success'
      );
      await loadData();
    } catch (err) {
      toast('Could not update contact request', 'error', getErrorMessage(err));
    }
  };

  return (
    <section className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-5">
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <HeartHandshake className="h-5 w-5 text-rose-600" />
          Consent-authorized Organ Donation Interest
        </h2>
        <p className="text-xs text-slate-600 mt-1">
          Registered non-binding pledge categories only. This is not a compatibility or medical
          eligibility assessment; evaluation must be performed by qualified professionals.
        </p>
        {loading ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4 animate-pulse">
            {[1, 2, 3].map((item) => (
              <div key={item} className="h-20 rounded-xl bg-slate-100" />
            ))}
          </div>
        ) : pledges.length === 0 ? (
          <div className="mt-4">
            <EmptyState
              icon={HeartHandshake}
              title="No discoverable pledges"
              description="No donors have enabled pledge discovery for their registered categories."
            />
          </div>
        ) : isDoctor ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">
            {pledges.map((pledge) => (
              <article key={pledge.donorRef} className="rounded-xl border border-slate-200 p-4">
                <strong className="text-sm text-slate-900">{pledge.displayLabel}</strong>
                <p className="text-xs text-slate-600 mt-1">
                  {pledge.categories?.join(', ')}
                  {pledge.city ? ` • ${pledge.city}` : ''}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  {pledge.contactAllowed
                    ? 'Accepting contact requests'
                    : 'Pledge visible; contact not enabled'}
                </p>
                {pledge.contactAllowed && (
                  <div className="mt-3 space-y-2">
                    <input
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      minLength={4}
                      maxLength={500}
                      placeholder="Reason for contact"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                    <button
                      type="button"
                      disabled={reason.trim().length < 4}
                      onClick={() => void requestContact(pledge)}
                      className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      Request Contact
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">
            {pledges.map((pledge) => (
              <div key={pledge.category} className="rounded-xl border border-slate-200 p-4">
                <p className="text-sm font-bold text-slate-900">{pledge.category}</p>
                <p className="text-xs text-slate-600 mt-1">
                  {pledge.count} discoverable registered pledge(s)
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {isDoctor && requests.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">Your donor contact requests</h3>
          {requests.map((item) => (
            <div key={item.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-slate-200 p-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">{item.donor.fullName}</p>
                <p className="text-xs text-slate-600">{item.reason}</p>
                {(item.donor.phone || item.donor.email) && (
                  <p className="text-xs text-teal-700 mt-1">
                    {item.donor.phone ?? item.donor.email}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge status={item.status} />
                {item.status === 'ACCEPTED' && item.donor.id && (
                  <button
                    type="button"
                    onClick={() => void openAcceptedConversation(item)}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                  >
                    Message Donor
                  </button>
                )}
                {item.status === 'ACCEPTED' && (
                  <button
                    type="button"
                    onClick={() => void updateRequestStatus(item, 'COMPLETE')}
                    className="px-3 py-1.5 rounded-lg bg-teal-50 text-teal-800 text-xs font-semibold"
                  >
                    Mark Completed
                  </button>
                )}
                {item.status === 'PENDING' && (
                  <button
                    type="button"
                    onClick={() => void updateRequestStatus(item, 'WITHDRAW')}
                    className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold"
                  >
                    Withdraw
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
