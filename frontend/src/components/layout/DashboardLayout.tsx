import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bell,
  Check,
  Clock,
  LogOut,
  LucideIcon,
  Menu,
  Pill,
  ShieldAlert,
  X
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { useToast } from '../../context/ToastContext';
import { api, getErrorMessage } from '../../api/client';
import { BrandLogo, RoleBadge } from '../ui/Common';

export interface NavTab {
  id: string;
  label: string;
  icon: LucideIcon;
  badge?: number;
}

function formatKolkataTime(value: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(new Date(value));
}

export function DashboardLayout({
  tabs,
  activeTab,
  onTabChange,
  title,
  subtitle,
  heroImage,
  heroImageAlt,
  children
}: {
  tabs: NavTab[];
  activeTab: string;
  onTabChange: (tabId: string) => void;
  title: string;
  subtitle: string;
  heroImage: string;
  heroImageAlt: string;
  children: React.ReactNode;
}) {
  const { user, logout } = useAuth();
  const {
    notifications,
    unreadCount,
    markNotificationRead,
    markAllNotificationsRead,
    dueDose,
    reminderSoundEnabled,
    reminderAudioUnavailable,
    clearDueDose
  } = useSocket();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const handleDosePopupAction = async (
    action: 'TAKEN' | 'MISSED' | 'SKIPPED' | 'SNOOZED'
  ) => {
    if (!dueDose) return;
    try {
      await api.post(`/medications/doses/${dueDose.doseId}/action`, {
        action,
        ...(action === 'SNOOZED' ? { snoozeMinutes: 15 } : {})
      });
      toast(`Dose marked as ${action}`, 'success');
      clearDueDose();
    } catch (err) {
      toast('Could not record dose action', 'error', getErrorMessage(err));
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  if (!user) return null;

  const SidebarContent = (
    <div className="flex flex-col h-full navy-gradient text-white">
      <div className="p-5 border-b border-white/10">
        <Link to="/">
          <BrandLogo dark />
        </Link>
      </div>

      <div className="px-4 py-4 border-b border-white/10">
        <div className="rounded-xl bg-white/10 p-3 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-teal-500/20 border border-teal-400/30 flex items-center justify-center font-bold text-teal-200 shrink-0">
            {user.fullName.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate">{user.fullName}</p>
            <div className="mt-1">
              <RoleBadge role={user.role} />
            </div>
          </div>
        </div>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                onTabChange(tab.id);
                setMobileOpen(false);
              }}
              className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition ${
                active
                  ? 'bg-teal-500 text-white shadow-lg shadow-teal-950/30'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3">
                <Icon className="w-4 h-4 shrink-0" />
                {tab.label}
              </span>
              {tab.badge != null && tab.badge > 0 && (
                <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-rose-500 text-white">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-white/10 space-y-2">
        {user.role === 'PATIENT' && (
          <button
            type="button"
            onClick={() => {
              onTabChange('emergency');
              setMobileOpen(false);
            }}
            className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold transition shadow-md"
          >
            <ShieldAlert className="w-4 h-4" />
            Emergency SOS
          </button>
        )}
        <button
          type="button"
          onClick={handleLogout}
          className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-sm font-medium text-slate-300 hover:bg-white/10 hover:text-white transition"
        >
          <LogOut className="w-4 h-4" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-68 shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 h-full shadow-2xl">{SidebarContent}</div>
          <div
            className="flex-1 bg-slate-950/50 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200 px-4 sm:px-6 lg:px-8 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 truncate">{title}</h1>
              <p className="text-xs text-slate-500 truncate">{subtitle}</p>
            </div>
          </div>

          <div className="relative flex items-center gap-3">
            <button
              type="button"
              onClick={() => setNotifOpen((v) => !v)}
              className="relative p-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition"
              aria-label="Notifications"
            >
              <Bell className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-rose-600 text-white text-[11px] font-bold flex items-center justify-center">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 top-13 w-80 sm:w-96 bg-white rounded-2xl border border-slate-200 shadow-2xl z-40 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                  <span className="text-sm font-bold text-slate-900">Notifications</span>
                  <div className="flex items-center gap-2">
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void markAllNotificationsRead()}
                        className="text-xs font-semibold text-teal-600 hover:text-teal-700"
                      >
                        Mark all read
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-slate-400 hover:text-slate-700"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
                  {notifications.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      No notifications yet. Real-time updates will appear here.
                    </div>
                  ) : (
                    notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => void markNotificationRead(n.id)}
                        className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition ${
                          !n.isRead ? 'bg-teal-50/40' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900">{n.title}</span>
                          {!n.isRead && <span className="w-2 h-2 rounded-full bg-teal-500 shrink-0" />}
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{n.body}</p>
                        <p className="text-[10px] text-slate-400 mt-1">
                          {new Date(n.createdAt).toLocaleString()}
                        </p>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {activeTab === 'overview' && (
            <section className="dashboard-hero mb-6 rounded-3xl border border-teal-100 bg-gradient-to-r from-white via-teal-50 to-indigo-50 p-5 sm:p-7 flex items-center justify-between gap-5 overflow-hidden">
              <div className="max-w-xl">
                <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-teal-700">
                  MediSphere • {user.role.toLowerCase()} care
                </span>
                <h2 className="mt-2 text-xl sm:text-2xl font-extrabold text-slate-900">
                  Your care, clearly connected.
                </h2>
                <p className="mt-2 text-sm text-slate-600">
                  Manage the details that matter with secure, coordinated healthcare tools.
                </p>
              </div>
              <img
                src={heroImage}
                alt={heroImageAlt}
                className="hidden sm:block w-44 md:w-56 shrink-0 drop-shadow-sm"
              />
            </section>
          )}
          <div key={activeTab} className="dashboard-page-enter">
            {children}
          </div>
        </main>
      </div>

      {/* Live Due Medication Reminder Popup */}
      {dueDose && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border-2 border-teal-500">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-teal-100 text-teal-700 flex items-center justify-center">
                <Pill className="w-6 h-6" />
              </div>
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-teal-700">
                  Medication Due Now
                </span>
                <h3 className="text-lg font-bold text-slate-900">{dueDose.medicineName}</h3>
              </div>
            </div>
            <div className="mt-4 rounded-xl bg-slate-50 p-3.5 text-sm space-y-1">
              <p>
                <span className="font-semibold text-slate-700">Dosage:</span> {dueDose.dosage}
              </p>
              <p>
                <span className="font-semibold text-slate-700">Scheduled:</span>{' '}
                {formatKolkataTime(dueDose.scheduledFor)} IST
              </p>
              {dueDose.instructions && (
                <p>
                  <span className="font-semibold text-slate-700">Instructions:</span>{' '}
                  {dueDose.instructions}
                </p>
              )}
            </div>
            {reminderSoundEnabled && reminderAudioUnavailable && (
              <p role="status" className="mt-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">
                Your browser blocked reminder audio. Use the medicine reminder settings to test sound or review browser audio permissions. This visible reminder will continue to work.
              </p>
            )}
            <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => void handleDosePopupAction('TAKEN')}
                className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold transition"
              >
                <Check className="w-4 h-4" /> Taken
              </button>
              <button
                type="button"
                onClick={() => void handleDosePopupAction('SNOOZED')}
                className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition"
              >
                <Clock className="w-4 h-4" /> Snooze 15m
              </button>
              <button
                type="button"
                onClick={() => void handleDosePopupAction('SKIPPED')}
                className="py-2.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold transition"
              >
                Skip
              </button>
              <button
                type="button"
                onClick={() => void handleDosePopupAction('MISSED')}
                className="py-2.5 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-700 text-xs font-bold transition"
              >
                Missed
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
