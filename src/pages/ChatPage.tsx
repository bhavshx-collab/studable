import React, { useEffect, useRef, useState } from 'react';
import {
  Ban,
  Check,
  CheckCheck,
  Flag,
  PhoneOff,
  Radio,
  RotateCcw,
  Send,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { formatMessageTimestamp } from '../services/messagingService';
import type { ChatMessage, UserProfile } from '../types/domain';

interface ChatPageProps {
  peer: UserProfile;
  topic: string;
  conversationId: string;
  currentUserId: string;
  initialMessages: ChatMessage[];
  isConnected: boolean;
  isConnectionPending: boolean;
  isTyping?: boolean;
  conversationEnded?: boolean;
  onSendMessage: (peerId: string, content: string, clientMessageId?: string) => void;
  onRetryMessage?: (failedMessage: ChatMessage) => void;
  onTypingChange?: (isTyping: boolean) => void;
  onRequestConnection: () => void;
  onBlockUser: (peer: UserProfile) => void;
  onReportUser: (peer: UserProfile, reason: string, details: string) => void;
  onViewPeerProfile: (peer: UserProfile) => void;
  onSkipToLobby: () => void;
  onEndConversation: () => void;
}

const REPORT_REASONS = [
  'Harassment or disrespectful behavior',
  'Spam or unsolicited promotion',
  'Inappropriate or unsafe content',
  'Impersonation or misleading profile',
];

export const ChatPage: React.FC<ChatPageProps> = ({
  peer,
  topic,
  conversationId,
  currentUserId,
  initialMessages,
  isConnected,
  isConnectionPending,
  isTyping = false,
  conversationEnded = false,
  onSendMessage,
  onRetryMessage,
  onTypingChange,
  onRequestConnection,
  onBlockUser,
  onReportUser,
  onViewPeerProfile,
  onSkipToLobby,
  onEndConversation,
}) => {
  const [draft, setDraft] = useState('');
  const [reportOpen, setReportOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const [reportReason, setReportReason] = useState(REPORT_REASONS[0]);
  const [reportDetails, setReportDetails] = useState('');

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingActiveRef = useRef(false);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [initialMessages.length, isTyping, conversationId]);

  useEffect(() => {
    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      if (typingActiveRef.current) {
        onTypingChange?.(false);
      }
    };
  }, [conversationId, onTypingChange]);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!onTypingChange || conversationEnded) return;

    if (val.trim().length > 0 && !typingActiveRef.current) {
      typingActiveRef.current = true;
      onTypingChange(true);
    }

    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      if (typingActiveRef.current) {
        typingActiveRef.current = false;
        onTypingChange(false);
      }
    }, 1800);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const content = draft.trim();
    if (!content || conversationEnded) return;

    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    if (typingActiveRef.current) {
      typingActiveRef.current = false;
      onTypingChange?.(false);
    }

    setDraft('');
    onSendMessage(peer.id, content);
  };

  return (
    <div className="h-[calc(100vh-7.5rem)] lg:h-[calc(100vh-4rem)] flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-xs)] overflow-hidden">
      {/* Slim Header */}
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-surface)]">
        <button
          type="button"
          onClick={() => onViewPeerProfile(peer)}
          className="flex items-center gap-3 min-w-0 text-left hover:opacity-85 cursor-pointer"
        >
          <Avatar
            name={peer.displayName}
            src={peer.avatarUrl}
            size="md"
            online={!conversationEnded}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[var(--text-primary)] truncate">
                {peer.displayName}
              </h2>
              <span className="hidden sm:inline px-2 py-0.5 rounded text-[11px] font-medium bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                {topic}
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] truncate">
              {peer.headline || peer.category}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-1.5 flex-wrap">
          {isConnected ? (
            <span className="inline-flex items-center gap-1 px-2.5 h-8 rounded-lg text-xs font-medium bg-[var(--success-soft)] text-[var(--success)] border border-[var(--success-border)]">
              <UserCheck className="w-3.5 h-3.5" />
              Connected
            </span>
          ) : isConnectionPending ? (
            <Button size="sm" variant="ghost" disabled>
              Request Pending
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              leftIcon={<UserPlus className="w-3.5 h-3.5" />}
              onClick={onRequestConnection}
            >
              Connect
            </Button>
          )}

          <Button
            size="sm"
            variant="ghost"
            leftIcon={<Radio className="w-3.5 h-3.5" />}
            onClick={onSkipToLobby}
          >
            Next
          </Button>

          <button
            type="button"
            title="Report peer"
            aria-label="Report peer"
            onClick={() => setReportOpen(true)}
            className="p-2 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <Flag className="w-4 h-4" />
          </button>

          <button
            type="button"
            title="Block peer"
            aria-label="Block peer"
            onClick={() => setBlockOpen(true)}
            className="p-2 rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
          >
            <Ban className="w-4 h-4" />
          </button>

          {!conversationEnded && (
            <Button
              size="sm"
              variant="danger"
              leftIcon={<PhoneOff className="w-3.5 h-3.5" />}
              onClick={onEndConversation}
            >
              End
            </Button>
          )}
        </div>
      </div>

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-3 bg-[var(--bg-canvas)]/50">
        <div className="text-center pb-3">
          <span className="inline-block px-3 py-1 rounded-md text-xs bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
            Topic: <strong className="text-[var(--text-primary)]">{topic}</strong>
          </span>
        </div>

        {initialMessages.length === 0 ? (
          <div className="py-12 text-center text-xs text-[var(--text-muted)]">
            Say hello to start your conversation with {peer.displayName}.
          </div>
        ) : (
          initialMessages.map((msg) => {
            const isSelf = msg.senderId === currentUserId;
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[78%] sm:max-w-[68%] px-3.5 py-2.5 text-sm leading-relaxed break-words ${
                    isSelf
                      ? 'bg-[var(--accent)] text-white rounded-2xl rounded-br-sm'
                      : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] rounded-2xl rounded-bl-sm'
                  }`}
                >
                  {msg.content}
                </div>

                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] px-1">
                  <span className="tabular-nums">{formatMessageTimestamp(msg.createdAt)}</span>
                  {isSelf && msg.status === 'read' && (
                    <CheckCheck className="w-3 h-3 text-[var(--accent)]" aria-label="Read" />
                  )}
                  {isSelf && msg.status === 'delivered' && (
                    <CheckCheck className="w-3 h-3" aria-label="Delivered" />
                  )}
                  {isSelf && (msg.status === 'sent' || msg.status === 'sending') && (
                    <Check className="w-3 h-3" aria-label="Sent" />
                  )}
                  {isSelf && msg.status === 'failed' && onRetryMessage && (
                    <button
                      type="button"
                      onClick={() => onRetryMessage(msg)}
                      className="inline-flex items-center gap-1 text-[var(--danger)] hover:underline cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Retry
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}

        {isTyping && !conversationEnded && (
          <div className="text-xs text-[var(--text-muted)] italic px-1">
            {peer.displayName} is typing...
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Footer Composer / Ended Banner */}
      {conversationEnded ? (
        <div className="px-4 py-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-[var(--text-secondary)]">
            This conversation has ended. Connect with {peer.displayName} or return to Connect Live.
          </p>
          <div className="flex items-center gap-2">
            {!isConnected && !isConnectionPending && (
              <Button size="sm" variant="outline" onClick={onRequestConnection}>
                Request Connection
              </Button>
            )}
            <Button size="sm" onClick={onSkipToLobby}>
              Find Someone New
            </Button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={handleSubmit}
          className="px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center gap-2.5"
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => handleDraftChange(e.target.value)}
            placeholder={`Message ${peer.displayName}...`}
            className="flex-1 h-10 px-3.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
          />
          <Button
            type="submit"
            disabled={!draft.trim()}
            leftIcon={<Send className="w-3.5 h-3.5" />}
          >
            Send
          </Button>
        </form>
      )}

      {/* Report Modal */}
      <Modal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        title={`Report ${peer.displayName}`}
        description="Reports go directly to Studable moderation review."
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Reason
            </label>
            <select
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
            >
              {REPORT_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
              Details (optional)
            </label>
            <textarea
              rows={3}
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              placeholder="Share brief context for safety reviewers..."
              className="w-full px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setReportOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                onReportUser(peer, reportReason, reportDetails);
                setReportDetails('');
                setReportOpen(false);
              }}
            >
              Submit Report
            </Button>
          </div>
        </div>
      </Modal>

      {/* Block Modal */}
      <Modal
        open={blockOpen}
        onClose={() => setBlockOpen(false)}
        title={`Block ${peer.displayName}?`}
        description="This immediately ends the chat and prevents future matching or messages."
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setBlockOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              setBlockOpen(false);
              onBlockUser(peer);
            }}
          >
            Block User
          </Button>
        </div>
      </Modal>
    </div>
  );
};
