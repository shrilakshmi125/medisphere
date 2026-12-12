import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { api, getAccessToken, SOCKET_BASE_URL } from '../api/client';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';
import { NotificationItem } from '../types';

export interface DueDosePopup {
  doseId: string;
  scheduleId: string;
  medicineName: string;
  dosage: string;
  scheduledFor: string;
  instructions?: string | null;
}

interface SocketContextValue {
  socket: Socket | null;
  notifications: NotificationItem[];
  unreadCount: number;
  dueDose: DueDosePopup | null;
  clearDueDose: () => void;
  refreshNotifications: () => Promise<void>;
  markNotificationRead: (id: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  reminderSoundEnabled: boolean;
  setReminderSoundEnabled: (enabled: boolean) => void;
  requestNotificationPermission: () => Promise<NotificationPermission>;
}

const SocketContext = createContext<SocketContextValue | null>(null);

function playAlertTone() {
  if (localStorage.getItem('medisphere-reminder-sound') === 'off') return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.45);
  } catch {
    // Browser autoplay policy blocked audio until user interaction; ignore cleanly
  }
}

export function SocketProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [socket, setSocket] = useState<Socket | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [dueDose, setDueDose] = useState<DueDosePopup | null>(null);
  const [reminderSoundEnabled, setReminderSoundEnabledState] = useState(
    () => localStorage.getItem('medisphere-reminder-sound') !== 'off'
  );

  const setReminderSoundEnabled = useCallback((enabled: boolean) => {
    localStorage.setItem('medisphere-reminder-sound', enabled ? 'on' : 'off');
    setReminderSoundEnabledState(enabled);
  }, []);

  const requestNotificationPermission =
    useCallback(async (): Promise<NotificationPermission> => {
      if (!('Notification' in window)) return 'denied';
      return Notification.requestPermission();
    }, []);

  const refreshNotifications = useCallback(async () => {
    if (!user) return;
    try {
      const { data } = await api.get<{ notifications: NotificationItem[]; unreadCount: number }>(
        '/notifications'
      );
      setNotifications(data.notifications);
      setUnreadCount(data.unreadCount);
    } catch {
      // ignore transient errors
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setNotifications([]);
      setUnreadCount(0);
      setSocket(null);
      return;
    }

    void refreshNotifications();

    const token = getAccessToken();
    const client = io(SOCKET_BASE_URL, {
      auth: { token },
      transports: ['websocket', 'polling']
    });

    client.on('notification:new', (notif: NotificationItem) => {
      setNotifications((prev) => [notif, ...prev.filter((n) => n.id !== notif.id)].slice(0, 60));
      setUnreadCount((c) => c + 1);
      toast(notif.title, notif.type.includes('EMERGENCY') ? 'error' : 'info', notif.body);
    });

    client.on('medication:due', (payload: DueDosePopup) => {
      setDueDose(payload);
      playAlertTone();
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification(`Medicine Due: ${payload.medicineName}`, {
          body: `${payload.dosage}${payload.instructions ? ` — ${payload.instructions}` : ''}`
        });
      }
    });

    client.on(
      'emergency:sos',
      (payload: { patientName: string; message?: string | null; bloodGroup?: string | null }) => {
        playAlertTone();
        toast(
          `EMERGENCY SOS: ${payload.patientName}`,
          'error',
          payload.message || 'Immediate assistance requested by patient.'
        );
      }
    );

    setSocket(client);
    return () => {
      client.disconnect();
      setSocket(null);
    };
  }, [user, refreshNotifications, toast]);

  const markNotificationRead = useCallback(async (id: string) => {
    await api.patch(`/notifications/${id}/read`);
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    setUnreadCount((c) => Math.max(0, c - 1));
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    await api.patch('/notifications/read-all');
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    setUnreadCount(0);
  }, []);

  return (
    <SocketContext.Provider
      value={{
        socket,
        notifications,
        unreadCount,
        dueDose,
        clearDueDose: () => setDueDose(null),
        refreshNotifications,
        markNotificationRead,
        markAllNotificationsRead,
        reminderSoundEnabled,
        setReminderSoundEnabled,
        requestNotificationPermission
      }}
    >
      {children}
    </SocketContext.Provider>
  );
}

export function useSocket() {
  const ctx = useContext(SocketContext);
  if (!ctx) throw new Error('useSocket must be used inside SocketProvider');
  return ctx;
}
