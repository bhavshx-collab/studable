import React, { useEffect, useRef, useState } from 'react';
import {
  Ban,
  Camera,
  CameraOff,
  Flag,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  Send,
  Shield,
  SkipForward,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { useWebRTC, WebRTCConnectionState } from '../hooks/useWebRTC';
import { formatMessageTimestamp } from '../services/messagingService';
import { signalingService } from '../services/signalingService';
import type { ChatMessage, ConversationMode, UserProfile } from '../types/domain';

export interface ActiveCallInfo {
  conversationId: string;
  peer: UserProfile;
  topic: string;
  mode: ConversationMode;
  relayOnly?: boolean;
}

interface VideoCallPageProps {
  callInfo: ActiveCallInfo;
  currentUserId: string;
  messages: ChatMessage[];
  isTyping?: boolean;
  isConnected: boolean;
  isConnectionPending: boolean;
  conversationEnded?: boolean;
  hasTurn?: boolean;
  onSendMessage: (peerId: string, content: string, clientMessageId?: string) => void;
  onRetryMessage?: (failedMessage: ChatMessage) => void;
  onTypingChange?: (isTyping: boolean) => void;
  onRequestConnection: (peer: UserProfile) => void;
  onBlockUser: (peer: UserProfile) => void;
  onReportUser: (peer: UserProfile, reason: string, details: string) => void;
  onEndCall: () => void;
  onNextPerson: () => void;
}

const REPORT_REASONS = [
  'Harassment or inappropriate behavior',
  'Nudity or unsafe video/audio conduct',
  'Spam or solicitation',
  'Misleading identity',
];

function stateLabel(state: WebRTCConnectionState): string {
  switch (state) {
    case 'initializing':
      return 'Preparing devices';
    case 'waiting_for_peer':
      return 'Waiting for peer';
    case 'connecting':
      return 'Connecting P2P';
    case 'connected':
      return 'Connected';
    case 'reconnecting':
      return 'Reconnecting';
    case 'failed':
      return 'Connection failed';
    case 'ended':
      return 'Call ended';
    default:
      return 'Ready';
  }
}

export const VideoCallPage: React.FC<VideoCallPageProps> = ({
  callInfo,
  currentUserId,
  messages,
  isTyping = false,
  isConnected,
  isConnectionPending,
  conversationEnded = false,
  hasTurn = false,
  onSendMessage,
  onRetryMessage,
  onTypingChange,
  onRequestConnection,
  onBlockUser,
  onReportUser,
  onEndCall,
  onNextPerson,
}) => {
  const {
    localStream,
    remoteStream,
    connectionState,
    isMuted,
    isCameraOff,
    hasMultipleCameras,
    toggleMute,
    toggleCamera,
    switchCamera,
    hangup,
    startCall,
    permissionError,
  } = useWebRTC({
    conversationId: callInfo.conversationId,
    mode: callInfo.mode,
    relayOnly: callInfo.relayOnly,
    signalingService,
  });

  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  const [chatOpen, setChatOpen] = useState(false);
  const [unreadChat, setUnreadChat] = useState(0);
  const [draft, setDraft] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [reportOpen, setReportOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const [reportReason, setReportReason] = useState(REPORT_REASONS[0]);
  const [reportDetails, setReportDetails] = useState('');
  const seenMsgCountRef = useRef(messages.length);

  // Start call automatically when component mounts / conversationId changes
  useEffect(() => {
    void startCall();
    return () => {
      hangup();
    };
  }, [callInfo.conversationId, startCall, hangup]);

  // Attach media streams cleanly
  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream]);

  useEffect(() => {
    if (callInfo.mode === 'video_call' && remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
    if (callInfo.mode === 'audio_call' && remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = remoteStream;
    }
  }, [callInfo.mode, remoteStream]);

  // Duration counter while connected
  useEffect(() => {
    if (connectionState !== 'connected' || conversationEnded) return;
    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [connectionState, conversationEnded]);

  // Unread counter when drawer closed
  useEffect(() => {
    if (chatOpen) {
      setUnreadChat(0);
      seenMsgCountRef.current = messages.length;
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    } else if (messages.length > seenMsgCountRef.current) {
      setUnreadChat((prev) => prev + (messages.length - seenMsgCountRef.current));
      seenMsgCountRef.current = messages.length;
    }
  }, [chatOpen, messages.length]);

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const content = draft.trim();
    if (!content || conversationEnded) return;
    setDraft('');
    onTypingChange?.(false);
    onSendMessage(callInfo.peer.id, content);
  };

  const handleEnd = () => {
    hangup();
    onEndCall();
  };

  const handleNext = () => {
    hangup();
    onNextPerson();
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0A0C12] text-slate-100 flex flex-col">
      {/* Slim Top Bar */}
      <header className="h-14 px-4 sm:px-6 border-b border-white/10 bg-[#0F121B]/95 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar
            name={callInfo.peer.displayName}
            src={callInfo.peer.avatarUrl}
            size="sm"
            online={connectionState === 'connected'}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-white truncate">
                {callInfo.peer.displayName}
              </h2>
              <span className="hidden sm:inline px-2 py-0.5 rounded bg-white/10 text-[11px] text-slate-300 truncate max-w-[200px]">
                {callInfo.topic}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  connectionState === 'connected'
                    ? 'bg-emerald-400'
                    : connectionState === 'failed' || connectionState === 'ended'
                    ? 'bg-rose-400'
                    : 'bg-amber-400'
                }`}
              />
              <span>{conversationEnded ? 'Session ended' : stateLabel(connectionState)}</span>
              <span>·</span>
              <span className="font-mono tabular-nums">{formatDuration(elapsedSec)}</span>
              {hasTurn && (
                <>
                  <span className="hidden md:inline">·</span>
                  <span className="hidden md:inline-flex items-center gap-1 text-slate-400">
                    <Shield className="w-3 h-3" /> TURN ready
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          {isConnected ? (
            <span className="hidden sm:inline-flex items-center gap-1 px-2.5 h-8 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-xs font-medium">
              <UserCheck className="w-3.5 h-3.5" />
              Connected
            </span>
          ) : isConnectionPending ? (
            <span className="hidden sm:inline-flex items-center px-2.5 h-8 rounded-lg bg-white/5 text-slate-300 text-xs">
              Request sent
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onRequestConnection(callInfo.peer)}
              className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-medium cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Connect</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleNext}
            className="inline-flex items-center gap-1.5 px-3 h-8 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium cursor-pointer"
          >
            <SkipForward className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Next Person</span>
          </button>

          <button
            type="button"
            title="Report peer"
            aria-label="Report peer"
            onClick={() => setReportOpen(true)}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <Flag className="w-4 h-4" />
          </button>

          <button
            type="button"
            title="Block peer"
            aria-label="Block peer"
            onClick={() => setBlockOpen(true)}
            className="p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/15 cursor-pointer"
          >
            <Ban className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Call Stage + Optional Side Chat */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        <div className="flex-1 relative flex items-center justify-center p-4 sm:p-6 min-w-0">
          {permissionError ? (
            <div className="max-w-md rounded-xl border border-white/10 bg-[#141824] p-6 text-center space-y-3">
              <p className="text-sm font-semibold text-white">Media permission error</p>
              <p className="text-xs text-slate-300 leading-relaxed">{permissionError}</p>
              <div className="flex justify-center gap-2 pt-1">
                <Button size="sm" onClick={() => void startCall()}>
                  Retry Device Access
                </Button>
                <Button size="sm" variant="outline" onClick={handleEnd}>
                  Leave Call
                </Button>
              </div>
            </div>
          ) : callInfo.mode === 'video_call' ? (
            <div className="relative w-full h-full max-w-5xl rounded-xl overflow-hidden bg-[#10131C] border border-white/10 flex items-center justify-center">
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                className={`w-full h-full object-cover ${remoteStream ? 'block' : 'hidden'}`}
              />

              {!remoteStream && (
                <div className="text-center space-y-3 px-6">
                  <Avatar name={callInfo.peer.displayName} src={callInfo.peer.avatarUrl} size="xl" />
                  <div>
                    <p className="text-sm font-semibold text-white">
                      {callInfo.peer.displayName}
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {conversationEnded
                        ? 'The call has ended.'
                        : `${stateLabel(connectionState)}...`}
                    </p>
                  </div>
                </div>
              )}

              {/* Local Camera PiP */}
              <div className="absolute bottom-4 right-4 w-32 sm:w-44 aspect-video rounded-lg overflow-hidden border border-white/20 bg-slate-950 shadow-xl">
                <video
                  ref={localVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover -scale-x-100 ${
                    localStream && !isCameraOff ? 'block' : 'hidden'
                  }`}
                />
                {(!localStream || isCameraOff) && (
                  <div className="w-full h-full flex items-center justify-center text-[11px] text-slate-400">
                    Camera off
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Audio Call Stage */
            <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#121622] p-8 text-center space-y-5">
              <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />
              <div className="flex justify-center">
                <div
                  className={`p-1.5 rounded-full border ${
                    connectionState === 'connected'
                      ? 'border-emerald-400/50'
                      : 'border-white/15'
                  }`}
                >
                  <Avatar
                    name={callInfo.peer.displayName}
                    src={callInfo.peer.avatarUrl}
                    size="xl"
                    online={connectionState === 'connected'}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-semibold text-white">
                  {callInfo.peer.displayName}
                </h3>
                <p className="text-xs text-slate-400">
                  {callInfo.peer.headline || callInfo.peer.category}
                </p>
                <p className="text-xs font-mono text-slate-300 pt-2">
                  {conversationEnded
                    ? 'Conversation ended'
                    : `${stateLabel(connectionState)} · ${formatDuration(elapsedSec)}`}
                </p>
              </div>
            </div>
          )}

          {conversationEnded && (
            <div className="absolute inset-0 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
              <div className="max-w-sm w-full rounded-xl border border-white/15 bg-[#141824] p-6 text-center space-y-4">
                <h3 className="text-base font-semibold text-white">Session ended</h3>
                <p className="text-xs text-slate-300">
                  Your call with {callInfo.peer.displayName} has finished.
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {!isConnected && !isConnectionPending && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onRequestConnection(callInfo.peer)}
                    >
                      Connect
                    </Button>
                  )}
                  <Button size="sm" onClick={handleNext}>
                    Next Person
                  </Button>
                  <Button size="sm" variant="ghost" onClick={handleEnd}>
                    Exit to Lobby
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Collapsible Live Text Chat Drawer */}
        {chatOpen && (
          <aside className="w-full sm:w-88 h-full bg-[var(--bg-surface)] text-[var(--text-primary)] border-l border-[var(--border-subtle)] flex flex-col shrink-0 absolute sm:relative inset-0 sm:inset-auto z-20">
            <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                In-call chat
              </span>
              <button
                type="button"
                aria-label="Close chat"
                onClick={() => setChatOpen(false)}
                className="p-1 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[var(--bg-canvas)]/40">
              {messages.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] text-center py-8">
                  Send a note or link while talking.
                </p>
              ) : (
                messages.map((m) => {
                  const self = m.senderId === currentUserId;
                  return (
                    <div key={m.id} className={`flex flex-col ${self ? 'items-end' : 'items-start'}`}>
                      <div
                        className={`max-w-[85%] px-3 py-2 text-xs rounded-xl ${
                          self
                            ? 'bg-[var(--accent)] text-white'
                            : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)]'
                        }`}
                      >
                        {m.content}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                        <span>{formatMessageTimestamp(m.createdAt)}</span>
                        {self && m.status === 'failed' && onRetryMessage && (
                          <button
                            type="button"
                            onClick={() => onRetryMessage(m)}
                            className="text-[var(--danger)] hover:underline cursor-pointer"
                          >
                            Retry
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              {isTyping && (
                <p className="text-[11px] text-[var(--text-muted)] italic">
                  {callInfo.peer.displayName} is typing...
                </p>
              )}
              <div ref={chatBottomRef} />
            </div>

            <form
              onSubmit={handleSendChat}
              className="p-3 border-t border-[var(--border-subtle)] flex items-center gap-2"
            >
              <input
                type="text"
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  onTypingChange?.(e.target.value.trim().length > 0);
                }}
                placeholder="Send message..."
                className="flex-1 h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
              />
              <Button type="submit" size="sm" disabled={!draft.trim()}>
                <Send className="w-3.5 h-3.5" />
              </Button>
            </form>
          </aside>
        )}
      </div>

      {/* Bottom Control Dock */}
      <footer className="h-18 px-4 border-t border-white/10 bg-[#0F121B]/95 flex items-center justify-center gap-2.5 shrink-0">
        <button
          type="button"
          onClick={toggleMute}
          className={`h-10 px-4 rounded-lg text-xs font-medium inline-flex items-center gap-2 cursor-pointer ${
            isMuted
              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/35'
              : 'bg-white/10 hover:bg-white/15 text-white'
          }`}
        >
          {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          <span className="hidden sm:inline">{isMuted ? 'Unmute' : 'Mute'}</span>
        </button>

        {callInfo.mode === 'video_call' && (
          <button
            type="button"
            onClick={toggleCamera}
            className={`h-10 px-4 rounded-lg text-xs font-medium inline-flex items-center gap-2 cursor-pointer ${
              isCameraOff
                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/35'
                : 'bg-white/10 hover:bg-white/15 text-white'
            }`}
          >
            {isCameraOff ? <CameraOff className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
            <span className="hidden sm:inline">{isCameraOff ? 'Camera Off' : 'Camera'}</span>
          </button>
        )}

        {callInfo.mode === 'video_call' && hasMultipleCameras && (
          <button
            type="button"
            onClick={() => void switchCamera()}
            title="Switch camera"
            className="h-10 px-3.5 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/15 text-white inline-flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span className="hidden sm:inline">Flip</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setChatOpen((prev) => !prev)}
          className={`relative h-10 px-4 rounded-lg text-xs font-medium inline-flex items-center gap-2 cursor-pointer ${
            chatOpen
              ? 'bg-blue-600 text-white'
              : 'bg-white/10 hover:bg-white/15 text-white'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          <span className="hidden sm:inline">Chat</span>
          {unreadChat > 0 && !chatOpen && (
            <span className="px-1.5 py-0.5 rounded bg-blue-500 text-white text-[10px] font-bold">
              {unreadChat}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={handleEnd}
          className="h-10 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
        >
          <PhoneOff className="w-4 h-4" />
          <span>End Call</span>
        </button>
      </footer>

      {/* Safety Modals */}
      <Modal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        title={`Report ${callInfo.peer.displayName}`}
        description="Submit a moderation report for unsafe or abusive call conduct."
      >
        <div className="space-y-4">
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
          <textarea
            rows={3}
            value={reportDetails}
            onChange={(e) => setReportDetails(e.target.value)}
            placeholder="Optional context..."
            className="w-full px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setReportOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                onReportUser(callInfo.peer, reportReason, reportDetails);
                setReportDetails('');
                setReportOpen(false);
              }}
            >
              Submit Report
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={blockOpen}
        onClose={() => setBlockOpen(false)}
        title={`Block ${callInfo.peer.displayName}?`}
        description="Blocking ends this call immediately and prevents future matching."
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setBlockOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              setBlockOpen(false);
              hangup();
              onBlockUser(callInfo.peer);
            }}
          >
            Block User
          </Button>
        </div>
      </Modal>
    </div>
  );
};
