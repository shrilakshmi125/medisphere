import React, { useCallback, useEffect, useState } from 'react';
import { MessageSquare, Plus, Send, Users } from 'lucide-react';
import { api, getErrorMessage } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { useToast } from '../../context/ToastContext';
import { EmptyState, RoleBadge } from '../ui/Common';
import { UserRole } from '../../types';

interface ContactOption {
  userId: string;
  fullName: string;
  role: UserRole;
  context: string;
  patientId?: string;
  donorRequestId?: string;
}

interface ConversationItem {
  id: string;
  type: string;
  title?: string | null;
  unreadCount: number;
  participants: Array<{
    userId: string;
    user: { id: string; fullName: string; role: UserRole };
  }>;
  messages: Array<{ id: string; content: string; createdAt: string }>;
}

interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  createdAt: string;
  sender: { id: string; fullName: string; role: UserRole };
}

export function MessagingPanel() {
  const { user } = useAuth();
  const { socket } = useSocket();
  const { toast } = useToast();

  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [showNewModal, setShowNewModal] = useState(false);
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([]);
  const [chatTitle, setChatTitle] = useState('');

  const loadConversationsAndContacts = useCallback(async () => {
    try {
      const [convRes, contactRes] = await Promise.all([
        api.get<{ conversations: ConversationItem[] }>('/messaging/conversations'),
        api.get<{ contacts: ContactOption[] }>('/messaging/contacts')
      ]);
      setConversations(convRes.data.conversations);
      setContacts(contactRes.data.contacts);
      if (!activeId && convRes.data.conversations.length > 0) {
        setActiveId(convRes.data.conversations[0].id);
      }
    } catch (err) {
      toast('Failed to load messaging data', 'error', getErrorMessage(err));
    }
  }, [activeId, toast]);

  useEffect(() => {
    void loadConversationsAndContacts();
  }, [loadConversationsAndContacts]);

  const loadMessages = useCallback(
    async (convId: string) => {
      try {
        const { data } = await api.get<{ messages: ChatMessage[] }>(
          `/messaging/conversations/${convId}/messages`
        );
        setMessages(data.messages);
        setConversations((prev) =>
          prev.map((c) => (c.id === convId ? { ...c, unreadCount: 0 } : c))
        );
      } catch (err) {
        toast('Could not load conversation messages', 'error', getErrorMessage(err));
      }
    },
    [toast]
  );

  useEffect(() => {
    if (!activeId) return;
    void loadMessages(activeId);
    socket?.emit('conversation:join', activeId);
    return () => {
      socket?.emit('conversation:leave', activeId);
    };
  }, [activeId, loadMessages, socket]);

  useEffect(() => {
    if (!socket) return;
    const onNewMessage = (msg: ChatMessage) => {
      if (msg.conversationId === activeId) {
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      }
      void loadConversationsAndContacts();
    };
    socket.on('message:new', onNewMessage);
    return () => {
      socket.off('message:new', onNewMessage);
    };
  }, [socket, activeId, loadConversationsAndContacts]);

  const handleStartConversation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedContactIds.length === 0) return;

    const firstSelected = contacts.find((c) => c.userId === selectedContactIds[0]);
    try {
      const { data } = await api.post<{ conversation: ConversationItem }>(
        '/messaging/conversations',
        {
          participantIds: selectedContactIds,
          title: chatTitle.trim() || undefined,
          patientId: firstSelected?.patientId,
          donorRequestId: firstSelected?.donorRequestId
        }
      );
      setShowNewModal(false);
      setSelectedContactIds([]);
      setChatTitle('');
      await loadConversationsAndContacts();
      setActiveId(data.conversation.id);
    } catch (err) {
      toast('Cannot start conversation', 'error', getErrorMessage(err));
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId || !draft.trim()) return;
    const text = draft.trim();
    setDraft('');
    try {
      const { data } = await api.post<{ message: ChatMessage }>(
        `/messaging/conversations/${activeId}/messages`,
        { content: text }
      );
      setMessages((prev) => (prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]));
      void loadConversationsAndContacts();
    } catch (err) {
      setDraft(text);
      toast('Message failed to send', 'error', getErrorMessage(err));
    }
  };

  const activeConversation = conversations.find((c) => c.id === activeId);

  return (
    <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden grid lg:grid-cols-3 min-h-[540px]">
      {/* Conversation List */}
      <div className="border-r border-slate-200 flex flex-col">
        <div className="p-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-bold text-slate-900 text-sm">Conversations</h2>
          <button
            type="button"
            onClick={() => setShowNewModal(true)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition"
          >
            <Plus className="w-3.5 h-3.5" /> New Chat
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {conversations.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No conversations yet. Start a secure chat with an authorised care member or
              consenting donor.
            </div>
          ) : (
            conversations.map((conv) => {
              const others = conv.participants.filter((p) => p.userId !== user?.id);
              const label =
                conv.title || others.map((o) => o.user.fullName).join(', ') || 'Conversation';
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => setActiveId(conv.id)}
                  className={`w-full text-left p-4 hover:bg-slate-50 transition ${
                    activeId === conv.id ? 'bg-teal-50/60 border-l-4 border-teal-600' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-slate-900 truncate">{label}</p>
                    {conv.unreadCount > 0 && (
                      <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-teal-600 text-white">
                        {conv.unreadCount}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {others.map((o) => (
                      <RoleBadge key={o.userId} role={o.user.role} />
                    ))}
                  </div>
                  {conv.messages[0] && (
                    <p className="text-xs text-slate-500 mt-1.5 truncate">
                      {conv.messages[0].content}
                    </p>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Chat Pane */}
      <div className="lg:col-span-2 flex flex-col bg-slate-50/50">
        {!activeConversation ? (
          <div className="flex-1 flex items-center justify-center p-8">
            <EmptyState
              icon={MessageSquare}
              title="Select or start a conversation"
              description="All messages are stored persistently and protected by relationship and consent checks."
            />
          </div>
        ) : (
          <>
            <div className="p-4 bg-white border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-slate-900 text-sm">
                  {activeConversation.title ||
                    activeConversation.participants
                      .filter((p) => p.userId !== user?.id)
                      .map((p) => p.user.fullName)
                      .join(', ')}
                </h3>
                <p className="text-xs text-slate-500">
                  {activeConversation.type.replace(/_/g, ' ')} •{' '}
                  {activeConversation.participants.length} participant(s)
                </p>
              </div>
              <Users className="w-5 h-5 text-slate-400" />
            </div>

            <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[420px]">
              {messages.length === 0 ? (
                <p className="text-center text-xs text-slate-400 py-10">
                  No messages yet. Say hello below.
                </p>
              ) : (
                messages.map((m) => {
                  const mine = m.senderId === user?.id;
                  return (
                    <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                      <div
                        className={`max-w-[78%] rounded-2xl px-4 py-2.5 text-sm shadow-xs ${
                          mine
                            ? 'bg-[#0f2744] text-white rounded-br-xs'
                            : 'bg-white border border-slate-200 text-slate-900 rounded-bl-xs'
                        }`}
                      >
                        {!mine && (
                          <p className="text-[11px] font-bold text-teal-600 mb-0.5">
                            {m.sender.fullName} ({m.sender.role})
                          </p>
                        )}
                        <p className="leading-relaxed whitespace-pre-wrap">{m.content}</p>
                        <p
                          className={`text-[10px] mt-1 ${
                            mine ? 'text-slate-300' : 'text-slate-400'
                          }`}
                        >
                          {new Date(m.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <form onSubmit={handleSend} className="p-3 bg-white border-t border-slate-200 flex gap-2">
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Write a secure message..."
                className="flex-1 px-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-teal-500 focus:outline-none"
              />
              <button
                type="submit"
                className="px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold flex items-center gap-1.5 transition"
              >
                <Send className="w-4 h-4" /> Send
              </button>
            </form>
          </>
        )}
      </div>

      {/* New Conversation Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <form
            onSubmit={handleStartConversation}
            className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">Start Secure Conversation</h3>
            <p className="text-xs text-slate-500">
              Select one or more authorised care team members or consenting donors.
            </p>
            <input
              type="text"
              value={chatTitle}
              onChange={(e) => setChatTitle(e.target.value)}
              placeholder="Optional group title (e.g., Care Coordination)"
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
            />
            <div className="max-h-56 overflow-y-auto space-y-2 border border-slate-200 rounded-xl p-3">
              {contacts.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-4">
                  No authorised contacts yet. Book an appointment, link a caretaker, or respond to
                  a donor request first.
                </p>
              ) : (
                contacts.map((c) => {
                  const checked = selectedContactIds.includes(c.userId);
                  return (
                    <label
                      key={`${c.userId}-${c.context}`}
                      className="flex items-center justify-between p-2 rounded-xl hover:bg-slate-50 cursor-pointer text-xs"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedContactIds((prev) => [...prev, c.userId]);
                            } else {
                              setSelectedContactIds((prev) => prev.filter((id) => id !== c.userId));
                            }
                          }}
                        />
                        <span>
                          <strong className="text-slate-900 block">{c.fullName}</strong>
                          <span className="text-slate-500">{c.context}</span>
                        </span>
                      </span>
                      <RoleBadge role={c.role} />
                    </label>
                  );
                })
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={selectedContactIds.length === 0}
                className="px-4 py-2 rounded-xl bg-teal-600 disabled:opacity-50 text-white text-xs font-semibold"
              >
                Start Chat
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
