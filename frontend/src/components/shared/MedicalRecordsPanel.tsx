import React, { useCallback, useEffect, useState } from 'react';
import { Download, Eye, FileText, Lock, Shield, Trash2, Upload, X } from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { ConfirmDialog, EmptyState, StatusBadge } from '../ui/Common';

interface MedicalRecordItem {
  id: string;
  title: string;
  category: string;
  description?: string | null;
  fileName: string;
  mimeType: string;
  fileSize: number;
  recordDate: string;
  createdAt: string;
  patient?: { id: string; fullName: string };
  accessList?: Array<{
    userId: string;
    canView: boolean;
    status?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'REVOKED';
    expiresAt?: string | null;
    reason?: string | null;
    revokedAt?: string | null;
    user: { id: string; fullName: string; role: string; email: string };
  }>;
  audits?: Array<{
    id: string;
    action: string;
    createdAt: string;
    accessedBy: { fullName: string; role: string };
  }>;
}

interface RecordAccessRequest {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'REVOKED';
  reason?: string | null;
  requestedAt: string;
  grantedAt?: string | null;
  expiresAt?: string | null;
  record: { id: string; title: string; category: string };
  user: { id: string; fullName: string; role: string };
}

export function MedicalRecordsPanel({
  patientIdForStaff,
  canUpload = true,
  shareableUsers = []
}: {
  patientIdForStaff?: string;
  canUpload?: boolean;
  shareableUsers?: Array<{ id: string; fullName: string; role: string }>;
}) {
  const { user } = useAuth();
  const { toast } = useToast();

  const [records, setRecords] = useState<MedicalRecordItem[]>([]);
  const [accessRequests, setAccessRequests] = useState<RecordAccessRequest[]>([]);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('LAB_REPORT');
  const [description, setDescription] = useState('');
  const [recordDate, setRecordDate] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const [viewer, setViewer] = useState<{
    record: MedicalRecordItem;
    blobUrl: string;
  } | null>(null);
  const [sharingRecord, setSharingRecord] = useState<MedicalRecordItem | null>(null);
  const [permissionDuration, setPermissionDuration] = useState('7');
  const [accessRequestRecord, setAccessRequestRecord] = useState<MedicalRecordItem | null>(null);
  const [accessRequestReason, setAccessRequestReason] = useState('');

  const loadRecords = useCallback(async () => {
    try {
      const { data } = await api.get<{ records: MedicalRecordItem[] }>('/records', {
        params: patientIdForStaff ? { patientId: patientIdForStaff } : undefined
      });
      setRecords(data.records);
      if (user?.role === 'PATIENT' && !patientIdForStaff) {
        const requestResponse = await api.get<{ requests: RecordAccessRequest[] }>(
          '/records/access/requests'
        );
        setAccessRequests(requestResponse.data.requests);
      }
    } catch (err) {
      toast('Could not load medical records', 'error', getErrorMessage(err));
    }
  }, [patientIdForStaff, toast, user?.role]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  useEffect(() => {
    return () => {
      if (viewer?.blobUrl) URL.revokeObjectURL(viewer.blobUrl);
    };
  }, [viewer]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      toast('Please select a PDF, JPG, JPEG, or PNG file', 'warning');
      return;
    }
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('title', title);
      formData.append('category', category);
      if (description) formData.append('description', description);
      if (recordDate) formData.append('recordDate', recordDate);
      if (patientIdForStaff) formData.append('patientId', patientIdForStaff);

      await api.post('/records', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });

      toast('Medical document uploaded securely', 'success');
      setTitle('');
      setDescription('');
      setRecordDate('');
      setFile(null);
      await loadRecords();
    } catch (err) {
      toast('Upload failed', 'error', getErrorMessage(err));
    } finally {
      setUploading(false);
    }
  };

  const handleOpenDocument = async (record: MedicalRecordItem, download = false) => {
    try {
      const response = await api.get(`/records/${record.id}/file`, {
        params: download ? { download: 'true' } : undefined,
        responseType: 'blob'
      });
      const blobUrl = URL.createObjectURL(
        new Blob([response.data], { type: record.mimeType })
      );

      if (download) {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = record.fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
        return;
      }

      if (viewer?.blobUrl) URL.revokeObjectURL(viewer.blobUrl);
      setViewer({ record, blobUrl });
    } catch (err) {
      toast('Unable to open medical document', 'error', getErrorMessage(err));
    }
  };

  const handleToggleShare = async (recordId: string, targetUserId: string, canView: boolean) => {
    try {
      const expiresAt = canView
        ? new Date(Date.now() + Number(permissionDuration) * 24 * 60 * 60 * 1000).toISOString()
        : undefined;
      await api.patch(`/records/${recordId}/access`, { targetUserId, canView, expiresAt });
      toast(canView ? 'Access granted' : 'Access revoked', 'success');
      await loadRecords();
      setSharingRecord(null);
    } catch (err) {
      toast('Permission update failed', 'error', getErrorMessage(err));
    }
  };

  const handleDelete = async (recordId: string) => {
    try {
      await api.delete(`/records/${recordId}`);
      toast('Medical record deleted', 'success');
      await loadRecords();
    } catch (err) {
      toast('Delete failed', 'error', getErrorMessage(err));
    }
  };

  const handleRequestAccess = async () => {
    if (!accessRequestRecord) return;
    if (!accessRequestReason.trim()) {
      toast('Please state a reason for the access request', 'warning');
      return;
    }
    try {
      await api.post(`/records/${accessRequestRecord.id}/access/request`, {
        reason: accessRequestReason.trim()
      });
      toast('Medical record access request sent', 'success');
      setAccessRequestRecord(null);
      setAccessRequestReason('');
      await loadRecords();
    } catch (err) {
      toast('Access request failed', 'error', getErrorMessage(err));
    }
  };

  const handleAccessDecision = async (
    request: RecordAccessRequest,
    action: 'APPROVE' | 'REJECT' | 'REVOKE'
  ) => {
    try {
      const approve = action === 'APPROVE';
      const expiresAt = approve
        ? new Date(Date.now() + Number(permissionDuration) * 24 * 60 * 60 * 1000).toISOString()
        : undefined;
      await api.patch(`/records/${request.record.id}/access`, {
        targetUserId: request.user.id,
        canView: approve,
        expiresAt
      });
      toast(
        action === 'APPROVE'
          ? 'Record access approved'
          : action === 'REJECT'
            ? 'Access request rejected'
            : 'Record access revoked',
        'success'
      );
      await loadRecords();
    } catch (err) {
      toast('Could not update record access', 'error', getErrorMessage(err));
    }
  };

  return (
    <div className="space-y-6">
      {user?.role === 'PATIENT' && !patientIdForStaff && (
        <section className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Medical Record Access &amp; Permissions
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Review requests and manage each person’s time-limited access. Expired and revoked
              permissions remain in this history.
            </p>
          </div>
          {accessRequests.length === 0 ? (
            <EmptyState
              icon={Shield}
              title="No access history yet"
              description="Access requests and permissions for your records will appear here."
            />
          ) : (
            <div className="space-y-3">
              {accessRequests.map((request) => (
                <article
                  key={request.id}
                  className="rounded-xl border border-slate-200 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="text-sm text-slate-900">{request.user.fullName}</strong>
                      <span className="text-xs text-slate-500">{request.user.role}</span>
                      <StatusBadge status={request.status} />
                    </div>
                    <p className="text-xs text-slate-700 mt-1">
                      Scope: {request.record.title} ({request.record.category})
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Requested {new Date(request.requestedAt).toLocaleString()}
                      {request.expiresAt
                        ? ` • ${request.status === 'APPROVED' ? 'Expires' : 'Expired'} ${new Date(request.expiresAt).toLocaleString()}`
                        : ''}
                    </p>
                    {request.reason && (
                      <p className="text-xs text-slate-600 mt-1">Reason: {request.reason}</p>
                    )}
                  </div>
                  {request.status === 'PENDING' && (
                    <div className="flex flex-wrap gap-2 shrink-0">
                      <select
                        aria-label="Permission duration"
                        value={permissionDuration}
                        onChange={(e) => setPermissionDuration(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                      >
                        <option value="1">24 hours</option>
                        <option value="7">7 days</option>
                        <option value="30">30 days</option>
                        <option value="90">90 days</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleAccessDecision(request, 'APPROVE')}
                        className="px-3 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-semibold"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAccessDecision(request, 'REJECT')}
                        className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 text-xs font-semibold"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                  {request.status === 'APPROVED' && (
                    <button
                      type="button"
                      onClick={() => void handleAccessDecision(request, 'REVOKE')}
                      className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 text-xs font-semibold shrink-0"
                    >
                      Revoke Access
                    </button>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}
      {canUpload && (
        <form
          onSubmit={handleUpload}
          className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Upload className="w-4 h-4 text-teal-600" />
            <h2 className="text-sm font-bold text-slate-900">Upload Medical Document</h2>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Document title (e.g., CBC Lab Report)"
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white"
            >
              <option value="LAB_REPORT">Lab Report</option>
              <option value="IMAGING">Imaging / Scan</option>
              <option value="PRESCRIPTION">Prescription</option>
              <option value="DISCHARGE_SUMMARY">Discharge Summary</option>
              <option value="INSURANCE">Insurance</option>
              <option value="OTHER">Other</option>
            </select>
            <input
              type="date"
              value={recordDate}
              onChange={(e) => setRecordDate(e.target.value)}
              className="px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="text-xs file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:bg-teal-50 file:text-teal-700 file:font-semibold"
            />
          </div>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional notes or lab summary"
              className="flex-1 px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <button
              type="submit"
              disabled={uploading}
              className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-60 text-white text-sm font-semibold"
            >
              {uploading ? 'Uploading...' : 'Upload Document'}
            </button>
          </div>
        </form>
      )}

      {records.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No medical records uploaded"
          description="Upload PDFs, lab reports, or medical images to store them securely and manage sharing permissions."
        />
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {records.map((rec) => (
            <div
              key={rec.id}
              className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <StatusBadge status={rec.category} />
                    <h3 className="font-bold text-slate-900 mt-2">{rec.title}</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {rec.fileName} • {(rec.fileSize / 1024).toFixed(1)} KB •{' '}
                      {new Date(rec.recordDate).toLocaleDateString()}
                    </p>
                  </div>
                </div>
                {rec.description && (
                  <p className="text-xs text-slate-600 mt-2 leading-relaxed">{rec.description}</p>
                )}
                {rec.accessList &&
                  rec.accessList.some(
                    (access) =>
                      access.status === 'APPROVED' &&
                      access.canView &&
                      !access.revokedAt &&
                      (!access.expiresAt || new Date(access.expiresAt).getTime() > Date.now())
                  ) && (
                  <p className="text-[11px] text-teal-700 mt-2 flex items-center gap-1">
                    <Shield className="w-3.5 h-3.5" /> Shared with:{' '}
                    {rec.accessList
                      .filter(
                        (access) =>
                          access.status === 'APPROVED' &&
                          access.canView &&
                          !access.revokedAt &&
                          (!access.expiresAt ||
                            new Date(access.expiresAt).getTime() > Date.now())
                      )
                      .map((a) => `${a.user.fullName} (${a.user.role})`)
                      .join(', ')}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => void handleOpenDocument(rec, false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0f2744] text-white text-xs font-semibold hover:bg-[#173a64]"
                >
                  <Eye className="w-3.5 h-3.5" /> Open Viewer
                </button>
                <button
                  type="button"
                  onClick={() => void handleOpenDocument(rec, true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold hover:bg-slate-200"
                >
                  <Download className="w-3.5 h-3.5" /> Download
                </button>
                {user?.role === 'PATIENT' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setSharingRecord(rec)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-50 text-purple-700 text-xs font-semibold hover:bg-purple-100"
                    >
                      <Lock className="w-3.5 h-3.5" /> Permissions
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(rec.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-rose-600 hover:bg-rose-50 text-xs font-semibold ml-auto"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
                {(user?.role === 'DOCTOR' || user?.role === 'CARETAKER') && (
                  <button
                    type="button"
                    onClick={() => setAccessRequestRecord(rec)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-50 text-purple-700 text-xs font-semibold hover:bg-purple-100"
                  >
                    <Shield className="w-3.5 h-3.5" /> Request Access
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* In-App Document Viewer Modal */}
      {viewer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
          <div className="bg-white rounded-2xl max-w-4xl w-full h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-slate-900 text-sm">{viewer.record.title}</h3>
                <p className="text-xs text-slate-500">{viewer.record.fileName}</p>
              </div>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(viewer.blobUrl);
                  setViewer(null);
                }}
                className="p-1.5 rounded-xl hover:bg-slate-100 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 bg-slate-100 overflow-auto flex items-center justify-center p-2">
              {viewer.record.mimeType === 'application/pdf' ? (
                <iframe
                  title={viewer.record.title}
                  src={viewer.blobUrl}
                  className="w-full h-full rounded-xl bg-white"
                />
              ) : (
                <img
                  src={viewer.blobUrl}
                  alt={viewer.record.title}
                  className="max-h-full max-w-full object-contain rounded-xl shadow-md"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Sharing Permission Modal */}
      {sharingRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Manage Record Permissions</h3>
              <button type="button" onClick={() => setSharingRecord(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Control which linked doctors or caretakers can view{' '}
              <strong>{sharingRecord.title}</strong>.
            </p>
            <label className="block text-xs font-semibold text-slate-700">
              Access duration
              <select
                value={permissionDuration}
                onChange={(e) => setPermissionDuration(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
              >
                <option value="1">24 hours</option>
                <option value="7">7 days</option>
                <option value="30">30 days</option>
                <option value="90">90 days</option>
              </select>
            </label>
            <div className="space-y-2 max-h-60 overflow-y-auto">
              {shareableUsers.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No linked doctors or caretakers yet. Book an appointment or link a caretaker
                  first.
                </p>
              ) : (
                shareableUsers.map((su) => {
                  const hasAccess = sharingRecord.accessList?.some(
                    (a) =>
                      a.userId === su.id &&
                      a.canView &&
                      a.status === 'APPROVED' &&
                      !a.revokedAt &&
                      (!a.expiresAt || new Date(a.expiresAt).getTime() > Date.now())
                  );
                  return (
                    <div
                      key={su.id}
                      className="flex items-center justify-between p-3 rounded-xl border border-slate-200"
                    >
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{su.fullName}</p>
                        <p className="text-xs text-slate-500">{su.role}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void handleToggleShare(sharingRecord.id, su.id, !hasAccess)
                        }
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${
                          hasAccess
                            ? 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                            : 'bg-teal-600 text-white hover:bg-teal-700'
                        }`}
                      >
                        {hasAccess ? 'Revoke' : 'Grant Access'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
      {accessRequestRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Request Record Access</h3>
              <button type="button" onClick={() => setAccessRequestRecord(null)}>
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Request access to <strong>{accessRequestRecord.title}</strong>. The patient will
              approve or reject this request.
            </p>
            <textarea
              value={accessRequestReason}
              onChange={(e) => setAccessRequestReason(e.target.value)}
              placeholder="State the clinical reason for requesting access"
              rows={4}
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAccessRequestRecord(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleRequestAccess()}
                className="px-4 py-2 rounded-xl bg-teal-600 text-white text-xs font-semibold"
              >
                Send Request
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
