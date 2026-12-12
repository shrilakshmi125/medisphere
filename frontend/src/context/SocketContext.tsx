import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { api, getAccessToken, SOCKET_BASE_URL } from '../api/client';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';
import { NotificationItem } from '../types';
import { playReminderTone } from '../utils/reminderAudio';

export interface DueDosePopup {
  doseId: string;
  reminderKey?: string;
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
  reminderAudioUnavailable: boolean;
  setReminderSoundEnabled: (enabled: boolean) => void;
  testReminderSound: () => Promise<boolean>;
  requestNotificationPermission: () => Promise<NotificationPermission | 'unsupported'>;
}

const SocketContext = createContext<SocketContextValue | null>(null);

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
  const reminderSoundEnabledRef = useRef(reminderSoundEnabled);
  const [reminderAudioUnavailable, setReminderAudioUnavailable] = useState(false);
  const announcedReminderKeys = useRef(new Set<string>());

  const setReminderSoundEnabled = useCallback((enabled: boolean) => {
    localStorage.setItem('medisphere-reminder-sound', enabled ? 'on' : 'off');
    reminderSoundEnabledRef.current = enabled;
    setReminderSoundEnabledState(enabled);
    if (!enabled) setReminderAudioUnavailable(false);
  }, []);

  const testReminderSound = useCallback(async () => {
    const played = await playReminderTone(reminderSoundEnabledRef.current);
    setReminderAudioUnavailable(reminderSoundEnabledRef.current && !played);
    return played;
  }, []);

  const requestNotificationPermission =
    useCallback(async (): Promise<NotificationPermission | 'unsupported'> => {
      if (!('Notification' in window)) return 'unsupported';
      try {
        return await Notification.requestPermission();
      } catch {
        return 'default';
      }
    }, []);

  const announceDueDose = useCallback((payload: DueDosePopup) => {
    const reminderKey = `${payload.doseId}:${payload.reminderKey ?? payload.scheduledFor}`;
    setDueDose(payload);
    if (announcedReminderKeys.current.has(reminderKey)) return;
    announcedReminderKeys.current.add(reminderKey);
    if (announcedReminderKeys.current.size > 100) {
      const oldest = announcedReminderKeys.current.values().next().value;
      if (oldest) announcedReminderKeys.current.delete(oldest);
    }
    if (reminderSoundEnabledRef.current) {
      void playReminderTone(true).then((played) => setReminderAudioUnavailable(!played));
    }
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(`Medicine Due: ${payload.medicineName}`, {
          body: `${payload.dosage}${payload.instructions ? ` — ${payload.instructions}` : ''}`
        });
      } catch {
        // The in-app reminder remains available when the browser blocks notifications.
      }
    }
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
      announcedReminderKeys.current.clear();
      setReminderAudioUnavailable(false);
      return;
    }

    void refreshNotifications();
    const pollDueDoses = async () => {
      try {
        const { data } = await api.get<{ dueDoses: DueDosePopup[] }>('/medications/due');
        if (data.dueDoses.length > 0) {
          const nextDueDose = data.dueDoses[0];
          announceDueDose(nextDueDose);
        }
      } catch {
        // The persistent notification feed remains available if live polling fails.
      }
    };
    void pollDueDoses();
    const dueDosePoll = window.setInterval(() => void pollDueDoses(), 30_000);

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
      announceDueDose(payload);
    });

    client.on(
      'emergency:sos',
      (payload: { patientName: string; message?: string | null; bloodGroup?: string | null }) => {
        void playReminderTone(reminderSoundEnabledRef.current);
        toast(
          `EMERGENCY SOS: ${payload.patientName}`,
          'error',
          payload.message || 'Immediate assistance requested by patient.'
        );
      }
    );

    setSocket(client);
    return () => {
      window.clearInterval(dueDosePoll);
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
        reminderAudioUnavailable,
        setReminderSoundEnabled,
        testReminderSound,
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
