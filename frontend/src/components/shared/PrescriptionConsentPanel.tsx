import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Shield } from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { EmptyState, StatusBadge } from '../ui/Common';

interface PrescriptionAccessRequest {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'REVOKED';
  reason: string;
  requestedAt: string;
  expiresAt?: string | null;
  requester: { id: string; fullName: string; role: string };
  prescription?: { id: string; diagnosis?: string | null } | null;
}

export function PrescriptionConsentPanel({ patientId }: { patientId?: string }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [requests, setRequests] = useState<PrescriptionAccessRequest[]>([]);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const isPatient = user?.role === 'PATIENT';
  const isDoctor = user?.role === 'DOCTOR';

  const loadRequests = useCallback(async () => {
    try {
      const { data } = await api.get<{ requests: PrescriptionAccessRequest[] }>(
        '/prescriptions/access/requests'
      );
      setRequests(data.requests);
    } catch (err) {
      toast('Could not load prescription access history', 'error', getErrorMessage(err));
    }
  }, [toast]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const submitRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!patientId || reason.trim().length < 4) return;
    setLoading(true);
    try {
      await api.post('/prescriptions/access/request', {
        patientId,
        reason: reason.trim()
      });
      setReason('');
      toast('Prescription access request sent', 'success');
      await loadRequests();
    } catch (err) {
      toast('Could not request prescription access', 'error', getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const decide = async (
    request: PrescriptionAccessRequest,
    action: 'APPROVE' | 'REJECT' | 'REVOKE'
  ) => {
    try {
      await api.patch(`/prescriptions/access/${request.id}`, {
        action,
        expiresInDays: 7
      });
      toast(`Prescription access ${action.toLowerCase()}d`, 'success');
      await loadRequests();
    } catch (err) {
      toast('Could not update prescription access', 'error', getErrorMessage(err));
    }
  };

  return (
    <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
      <div>
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <Shield className="h-4 w-4 text-teal-700" />
          Prescription Access &amp; Consent
        </h2>
        <p className="text-xs text-slate-500 mt-1">
          Prescription permissions are separate from medical-record and caretaker permissions.
          Approved access expires after 7 days.
        </p>
      </div>

      {isDoctor && patientId && (
        <form onSubmit={submitRequest} className="flex flex-col sm:flex-row gap-2">
          <input
            required
            minLength={4}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Reason for requesting access to this patient's prescriptions"
            className="min-w-0 flex-1 px-3 py-2 rounded-xl border border-slate-300 text-sm"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-semibold disabled:opacity-60"
          >
            {loading ? 'Sending…' : 'Request Access'}
          </button>
        </form>
      )}

      {requests.length === 0 ? (
        <EmptyState
          icon={Activity}
          title="No prescription access history"
          description="Requests, approvals, expiries and revocations will be listed here."
        />
      ) : (
        <div className="space-y-2">
          {requests.map((request) => (
            <article
              key={request.id}
              className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-3 rounded-xl border border-slate-200"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm text-slate-900">
                    {isPatient ? request.requester.fullName : 'Your request'}
                  </strong>
                  {isPatient && (
                    <span className="text-xs text-slate-500">{request.requester.role}</span>
                  )}
                  <StatusBadge status={request.status} />
                </div>
                <p className="text-xs text-slate-600 mt-1">
                  Scope: {request.prescription ? `Prescription ${request.prescription.id}` : 'All prescriptions'}
                  {' • '}{request.reason}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Requested {new Date(request.requestedAt).toLocaleString()}
                  {request.expiresAt ? ` • Expires ${new Date(request.expiresAt).toLocaleString()}` : ''}
                </p>
              </div>
              {isPatient && request.status === 'PENDING' && (
                <div className="flex gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void decide(request, 'APPROVE')}
                    className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold"
                  >
                    Approve 7 days
                  </button>
                  <button
                    type="button"
                    onClick={() => void decide(request, 'REJECT')}
                    className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 text-xs font-semibold"
                  >
                    Reject
                  </button>
                </div>
              )}
              {isPatient && request.status === 'APPROVED' && (
                <button
                  type="button"
                  onClick={() => void decide(request, 'REVOKE')}
                  className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 text-xs font-semibold shrink-0"
                >
                  Revoke
                </button>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
