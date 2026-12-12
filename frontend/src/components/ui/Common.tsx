import React from 'react';
import { Activity, AlertTriangle, LucideIcon } from 'lucide-react';
import { UserRole } from '../../types';

export function BrandLogo({ dark = false }: { dark?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="w-9 h-9 rounded-xl brand-gradient flex items-center justify-center shadow-md shadow-teal-900/20">
        <Activity className="w-5 h-5 text-white" />
      </div>
      <div className="leading-tight">
        <span
          className={`font-display font-bold text-lg tracking-tight ${
            dark ? 'text-white' : 'text-slate-900'
          }`}
        >
          Medi<span className="text-teal-500">Sphere</span>
        </span>
        <span
          className={`block text-[10px] uppercase tracking-widest font-medium ${
            dark ? 'text-slate-300' : 'text-slate-500'
          }`}
        >
          Connected Care
        </span>
      </div>
    </div>
  );
}

export function RoleBadge({ role }: { role: UserRole }) {
  const map: Record<UserRole, { label: string; cls: string }> = {
    PATIENT: { label: 'Patient', cls: 'bg-teal-50 text-teal-700 border-teal-200' },
    DOCTOR: { label: 'Doctor', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
    DONOR: { label: 'Donor', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
    CARETAKER: { label: 'Caretaker', cls: 'bg-purple-50 text-purple-700 border-purple-200' }
  };
  const cfg = map[role];
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${cfg.cls}`}>
      {cfg.label}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const normalized = status.toUpperCase();
  let cls = 'bg-slate-100 text-slate-700 border-slate-200';
  if (
    ['CONFIRMED', 'ACTIVE', 'TAKEN', 'VERIFIED', 'ACCEPTED', 'COMPLETED', 'FULFILLED'].includes(
      normalized
    )
  ) {
    cls = 'bg-emerald-50 text-emerald-700 border-emerald-200';
  } else if (['PENDING', 'NOTIFYING', 'SNOOZED', 'RESCHEDULE_REQUESTED', 'LATER'].includes(normalized)) {
    cls = 'bg-amber-50 text-amber-700 border-amber-200';
  } else if (['REJECTED', 'CANCELLED', 'MISSED', 'REVOKED', 'EXPIRED', 'CRITICAL', 'DECLINED'].includes(normalized)) {
    cls = 'bg-rose-50 text-rose-700 border-rose-200';
  } else if (['URGENT', 'RESPONDED', 'CONTACTED', 'RESCHEDULED'].includes(normalized)) {
    cls = 'bg-purple-50 text-purple-700 border-purple-200';
  }
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${cls}`}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 p-8 text-center flex flex-col items-center justify-center">
      <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mb-3">
        <Icon className="w-6 h-6" />
      </div>
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <p className="text-xs text-slate-500 mt-1 max-w-sm leading-relaxed">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function SkeletonCard() {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 animate-pulse space-y-3">
      <div className="h-4 bg-slate-200 rounded w-1/3" />
      <div className="h-3 bg-slate-100 rounded w-2/3" />
      <div className="h-3 bg-slate-100 rounded w-1/2" />
    </div>
  );
}

interface FeatureImageProps {
  src: string;
  alt: string;
  fallbackSrc?: string;
  className?: string;
  width?: number | string;
  height?: number | string;
  containerClassName?: string;
}

export function FeatureImage({
  src,
  alt,
  fallbackSrc,
  className = '',
  containerClassName = ''
}: FeatureImageProps) {
  const [errored, setErrored] = React.useState(false);
  const displaySrc = errored && fallbackSrc ? fallbackSrc : src;

  return (
    <div
      className={`relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 shadow-sm ${containerClassName}`}
      aria-label={alt}
    >
      <img
        src={displaySrc}
        alt={alt}
        loading="lazy"
        decoding="async"
        className={`block w-full h-auto object-cover transition-opacity duration-300 ease-in-out ${className}`}
        onError={() => {
          if (fallbackSrc) setErrored(true);
        }}
      />
      {errored && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-200 text-slate-500 text-xs font-medium">
          Image unavailable
        </div>
      )}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  danger = false,
  onConfirm,
  onCancel
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4">
      <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200">
        <div className="flex items-start gap-3">
          {danger && (
            <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
          )}
          <div>
            <h3 className="text-base font-bold text-slate-900">{title}</h3>
            <p className="text-sm text-slate-600 mt-1 leading-relaxed">{description}</p>
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-xl text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 transition"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`px-4 py-2 rounded-xl text-sm font-semibold text-white transition ${
              danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-[#0f2744] hover:bg-[#163861]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
