/**
 * Studable — VideoCallPage (Phase 11).
 *
 * Full-screen Omegle-inspired WebRTC audio/video conversation interface integrated
 * seamlessly with Studable's real-time matching, PostgreSQL live text chat,
 * connection requests, reporting, and blocking.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Ban,
  Check,
  Flag,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  ShieldCheck,
  SkipForward,
  SwitchCamera,
  UserPlus,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import type { ChatMessage, ConversationMode, UserProfile } from '../types/domain';
import { useWebRTC } from '../hooks/useWebRTC';
import { signalingService } from '../services/signalingService';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';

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
  onSendMessage: (peerId: string, content: string) => void;
  onRetryMessage?: (msg: ChatMessage) => void;
  onTypingChange?: (isTyping: boolean) => void;
  onRequestConnection: (peer: UserProfile) => void;
  onBlockUser: (peer: UserProfile) => void;
  onReportUser: (peer: UserProfile, reason: string, details: string) => void;
  onEndCall: () => void;
  onNextPerson: () => void;
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60).toString().padStart(2, '0');
  const s = (seconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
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
  const remoteMediaRef = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingRef = useRef(false);

  const [chatOpen, setChatOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [unreadWhileClosed, setUnreadWhileClosed] = useState(0);
  const prevMsgCountRef = useRef(messages.length);

  const [durationSec, setDurationSec] = useState(0);
  const [endedReason, setEndedReason] = useState<string | null>(null);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Inappropriate behavior');
  const [reportDetails, setReportDetails] = useState('');
  const [reportSubmitted, setReportSubmitted] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);

  const webrtc = useWebRTC({
    conversationId: callInfo.conversationId,
    mode: callInfo.mode,
    relayOnly: callInfo.relayOnly,
    signalingService,
    onRemoteStream: (stream) => {
      if (remoteMediaRef.current) {
        remoteMediaRef.current.srcObject = stream;
      }
    },
    onCallEnded: (reason) => {
      setEndedReason(reason || 'peer_ended');
    },
  });

  // Ensure remote & local media elements always stay synced with current MediaStreams
  useEffect(() => {
    if (remoteMediaRef.current && webrtc.remoteStream) {
      remoteMediaRef.current.srcObject = webrtc.remoteStream;
    }
  }, [webrtc.remoteStream]);

  useEffect(() => {
    if (localVideoRef.current && webrtc.localStream) {
      localVideoRef.current.srcObject = webrtc.localStream;
    }
  }, [webrtc.localStream]);

  // Initiate WebRTC after mounting consented call screen
  useEffect(() => {
    setDurationSec(0);
    setEndedReason(null);
    setReportSubmitted(false);
    void webrtc.startCall();
    return () => {
      webrtc.hangup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callInfo.conversationId]);

  // Close call media cleanly if backend ends the conversation (e.g. via block or peer exit)
  useEffect(() => {
    if (conversationEnded && !endedReason) {
      setEndedReason('conversation_ended');
      webrtc.hangup();
    }
  }, [conversationEnded, endedReason, webrtc]);

  // Count elapsed call seconds once connected
  useEffect(() => {
    if (webrtc.connectionState !== 'connected') return;
    const id = setInterval(() => setDurationSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [webrtc.connectionState]);

  // Track unread badge while chat panel is collapsed
  useEffect(() => {
    if (messages.length > prevMsgCountRef.current) {
      const incoming = messages.slice(prevMsgCountRef.current).filter((m) => m.senderId !== currentUserId);
      if (!chatOpen && incoming.length > 0) {
        setUnreadWhileClosed((c) => c + incoming.length);
      }
    }
    prevMsgCountRef.current = messages.length;
  }, [messages, chatOpen, currentUserId]);

  useEffect(() => {
    if (chatOpen) {
      setUnreadWhileClosed(0);
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatOpen, messages.length, isTyping]);

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (isTypingRef.current) onTypingChange?.(false);
    };
  }, [onTypingChange]);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!onTypingChange) return;
    if (val.trim().length > 0) {
      if (!isTypingRef.current) {
        isTypingRef.current = true;
        onTypingChange(true);
      }
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => {
        if (isTypingRef.current) {
          isTypingRef.current = false;
          onTypingChange(false);
        }
      }, 1500);
    } else if (isTypingRef.current) {
      isTypingRef.current = false;
      onTypingChange(false);
    }
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    const content = draft.trim();
    if (!content) return;
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    if (isTypingRef.current) {
      isTypingRef.current = false;
      onTypingChange?.(false);
    }
    onSendMessage(callInfo.peer.id, content);
    setDraft('');
  };

  const handleEndCall = useCallback(() => {
    webrtc.hangup();
    onEndCall();
  }, [webrtc, onEndCall]);

  const handleNextPerson = useCallback(() => {
    webrtc.hangup();
    onNextPerson();
  }, [webrtc, onNextPerson]);

  const isVideo = callInfo.mode === 'video_call';
  const showEndedOverlay =
    webrtc.connectionState === 'ended' ||
    webrtc.connectionState === 'failed' ||
    endedReason !== null;

  const statusLabel = (() => {
    switch (webrtc.connectionState) {
      case 'initializing':
        return 'Preparing devices…';
      case 'waiting_for_peer':
        return 'Waiting for peer consent…';
      case 'connecting':
        return 'Establishing encrypted media…';
      case 'reconnecting':
        return 'Reconnecting…';
      case 'connected':
        return formatDuration(durationSec);
      case 'failed':
        return 'Connection failed';
      case 'ended':
        return 'Call ended';
      default:
        return 'Initializing…';
    }
  })();

  return (
    <div className="fixed inset-0 z-50 bg-[#0B0D14] text-[#F5F6FA] flex flex-col">
      {/* Main Media Canvas */}
      <div className="relative flex-1 overflow-hidden bg-[#0D111C]">
        {isVideo ? (
          <video
            ref={remoteMediaRef}
            autoPlay
            playsInline
            className="w-full h-full object-cover bg-[#0B0D14]"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-4 px-6 text-center">
            <div
              className={`rounded-full p-2 transition ${
                webrtc.connectionState === 'connected'
                  ? 'ring-4 ring-[#7667F7]/40 bg-[#7667F7]/15'
                  : 'bg-[#171B29]'
              }`}
            >
              <Avatar
                name={callInfo.peer.displayName}
                src={callInfo.peer.avatarUrl}
                size="lg"
                online={webrtc.connectionState === 'connected'}
              />
            </div>
            <div>
              <h2 className="font-display text-xl sm:text-2xl font-semibold">
                {callInfo.peer.displayName}
              </h2>
              <p className="text-xs text-[#36B9E9] mt-1">
                {callInfo.peer.category} · {callInfo.topic}
              </p>
            </div>
            <p className="text-xs text-[#9299AC]">{statusLabel}</p>
            <audio ref={remoteMediaRef} autoPlay className="hidden" />
          </div>
        )}

        {/* Waiting placeholder in video mode before remote stream arrives */}
        {isVideo && !webrtc.remoteStream && !showEndedOverlay && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0B0D14]/85 pointer-events-none px-4 text-center">
            <Avatar
              name={callInfo.peer.displayName}
              src={callInfo.peer.avatarUrl}
              size="lg"
            />
            <p className="text-sm font-medium text-[#F5F6FA]">{callInfo.peer.displayName}</p>
            <p className="text-xs text-[#9299AC]">{statusLabel}</p>
          </div>
        )}

        {/* Top Bar Overlay */}
        <div className="absolute top-3 left-3 right-3 sm:top-4 sm:left-4 sm:right-4 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#0B0D14]/80 border border-white/10 backdrop-blur-md">
            <Avatar name={callInfo.peer.displayName} src={callInfo.peer.avatarUrl} size="sm" />
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold truncate max-w-[160px] sm:max-w-[260px]">
                {callInfo.peer.displayName}
              </p>
              <p className="text-[11px] text-[#9299AC] truncate max-w-[180px] sm:max-w-[300px]">
                {callInfo.peer.category} · {callInfo.topic}
              </p>
            </div>
          </div>

          <div className="pointer-events-auto flex items-center gap-2">
            <div className="hidden md:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#0B0D14]/80 border border-white/10 backdrop-blur-md text-[11px] text-[#9299AC]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#30C48D]" />
              <span>No Recording</span>
              {!hasTurn && (
                <span className="text-[#F5B4B4] ml-1">· Direct/STUN</span>
              )}
            </div>

            <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#0B0D14]/80 border border-white/10 backdrop-blur-md text-xs font-mono tabular-nums">
              <span
                className={`h-2 w-2 rounded-full ${
                  webrtc.connectionState === 'connected'
                    ? 'bg-[#30C48D]'
                    : webrtc.connectionState === 'failed' || webrtc.connectionState === 'ended'
                    ? 'bg-[#F16C79]'
                    : 'bg-[#F59E0B] animate-pulse'
                }`}
              />
              <span>{statusLabel}</span>
            </div>
          </div>
        </div>

        {/* Permission or Media Error Banner */}
        {webrtc.permissionError && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 max-w-md w-[90%] px-4 py-3 rounded-xl bg-[#7F1D1D]/95 border border-[#F16C79]/50 text-xs text-[#FEE2E2] flex items-start gap-2.5 shadow-xl">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#FCA5A5]" />
            <span>{webrtc.permissionError}</span>
          </div>
        )}

        {/* Report Submitted Toast */}
        {reportSubmitted && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 px-4 py-2 rounded-xl bg-[#30C48D]/20 border border-[#30C48D]/40 text-xs text-[#9FE6C7] backdrop-blur-md">
            Report submitted for safety moderation review.
          </div>
        )}

        {/* Local Camera Picture-in-Picture */}
        {isVideo && (
          <div
            className={`absolute bottom-4 right-4 sm:bottom-6 sm:right-6 w-32 sm:w-44 aspect-video rounded-xl overflow-hidden border-2 border-[#7667F7]/60 bg-[#111522] shadow-2xl ${
              chatOpen ? 'hidden sm:block sm:right-[25rem]' : ''
            }`}
          >
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className={`w-full h-full object-cover scale-x-[-1] ${
                webrtc.isCameraOff ? 'hidden' : 'block'
              }`}
            />
            {webrtc.isCameraOff && (
              <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-[11px] text-[#9299AC]">
                <VideoOff className="h-4 w-4" />
                <span>Camera Off</span>
              </div>
            )}
            {webrtc.isMuted && (
              <span className="absolute bottom-1.5 left-1.5 p-1 rounded-md bg-[#7F1D1D]/90 text-[#FCA5A5]">
                <MicOff className="h-3 w-3" />
              </span>
            )}
          </div>
        )}

        {/* Peer Disconnected / Failed / Ended Overlay */}
        {showEndedOverlay && (
          <div className="absolute inset-0 bg-[#0B0D14]/90 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="max-w-md w-full rounded-2xl bg-[#171B29] border border-white/10 p-6 text-center space-y-4 shadow-2xl">
              <div className="h-12 w-12 rounded-full bg-white/[0.06] border border-white/10 flex items-center justify-center mx-auto">
                <PhoneOff className="h-5 w-5 text-[#F16C79]" />
              </div>
              <div>
                <h3 className="font-display text-lg font-semibold">
                  {webrtc.connectionState === 'failed'
                    ? 'Media Connection Failed'
                    : endedReason === 'peer_disconnected'
                    ? `${callInfo.peer.displayName} Disconnected`
                    : 'Call Ended'}
                </h3>
                <p className="text-xs text-[#9299AC] mt-1.5 leading-relaxed">
                  {webrtc.connectionState === 'failed'
                    ? 'Could not establish a peer-to-peer connection. Strict NAT firewalls may require TURN relay support.'
                    : 'This session has ended and camera/microphone resources have been released.'}
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2.5 pt-1">
                <Button onClick={handleNextPerson}>
                  <SkipForward className="h-4 w-4" />
                  Next Person
                </Button>
                {!isConnected && !isConnectionPending && (
                  <Button variant="outline" onClick={() => onRequestConnection(callInfo.peer)}>
                    <UserPlus className="h-4 w-4" />
                    Request Connection
                  </Button>
                )}
                <Button variant="ghost" onClick={handleEndCall}>
                  Back to Lobby
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Collapsible Live Text Chat Drawer */}
        {chatOpen && (
          <div className="absolute inset-y-0 right-0 w-full sm:w-96 bg-[#111522] border-l border-white/10 flex flex-col z-20 shadow-2xl">
            <div className="px-4 py-3 border-b border-white/[0.08] bg-[#171B29] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold">Live Conversation Chat</h3>
                <p className="text-[11px] text-[#9299AC]">{callInfo.peer.displayName}</p>
              </div>
              <button
                type="button"
                onClick={() => setChatOpen(false)}
                aria-label="Close chat"
                className="p-2 rounded-lg text-[#9299AC] hover:text-[#F5F6FA] hover:bg-white/5 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {messages.length === 0 && (
                <p className="text-xs text-[#9299AC] text-center py-8">
                  Send a message alongside your {isVideo ? 'video' : 'audio'} call.
                </p>
              )}
              {messages.map((msg) => {
                const isSelf = msg.senderId === currentUserId;
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[82%] px-3.5 py-2 rounded-2xl text-xs sm:text-sm leading-relaxed ${
                        isSelf
                          ? 'bg-[#7667F7] text-[#F5F6FA] rounded-br-sm'
                          : 'bg-[#171B29] border border-white/[0.08] text-[#F5F6FA] rounded-bl-sm'
                      }`}
                    >
                      {msg.content}
                    </div>
                    <span className="text-[10px] text-[#9299AC] mt-1 px-1">
                      {msg.createdAt}
                      {isSelf && msg.status === 'failed' && (
                        <button
                          type="button"
                          onClick={() => onRetryMessage?.(msg)}
                          className="ml-1.5 text-[#F16C79] underline cursor-pointer"
                        >
                          Retry
                        </button>
                      )}
                    </span>
                  </div>
                );
              })}
              {isTyping && (
                <p className="text-xs text-[#9299AC] italic">
                  {callInfo.peer.displayName} is typing…
                </p>
              )}
              <div ref={chatEndRef} />
            </div>

            <form
              onSubmit={handleSendChat}
              className="p-3 border-t border-white/[0.08] bg-[#171B29]/70 flex items-center gap-2"
            >
              <input
                value={draft}
                onChange={(e) => handleDraftChange(e.target.value)}
                placeholder="Type a message…"
                className="flex-1 h-10 px-3 rounded-xl bg-[#0B0D14] border border-white/10 text-xs sm:text-sm text-[#F5F6FA] focus:outline-none focus:border-[#7667F7]"
              />
              <Button type="submit" size="sm" disabled={!draft.trim()}>
                <Send className="h-4 w-4" />
              </Button>
            </form>
          </div>
        )}
      </div>

      {/* Bottom Controls Bar */}
      <div className="bg-[#111522]/95 border-t border-white/[0.08] backdrop-blur-md px-3 sm:px-6 py-3 flex flex-wrap items-center justify-center gap-2 sm:gap-3">
        <ControlBtn
          onClick={webrtc.toggleMute}
          active={webrtc.isMuted}
          danger={webrtc.isMuted}
          icon={webrtc.isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          label={webrtc.isMuted ? 'Unmute' : 'Mute'}
        />

        {isVideo && (
          <>
            <ControlBtn
              onClick={webrtc.toggleCamera}
              active={webrtc.isCameraOff}
              danger={webrtc.isCameraOff}
              icon={
                webrtc.isCameraOff ? (
                  <VideoOff className="h-4 w-4" />
                ) : (
                  <Video className="h-4 w-4" />
                )
              }
              label={webrtc.isCameraOff ? 'Cam Off' : 'Camera'}
            />
            <ControlBtn
              onClick={() => void webrtc.switchCamera()}
              icon={<SwitchCamera className="h-4 w-4" />}
              label="Flip Cam"
            />
          </>
        )}

        <ControlBtn
          onClick={() => setChatOpen((o) => !o)}
          active={chatOpen}
          badge={unreadWhileClosed}
          icon={<MessageSquare className="h-4 w-4" />}
          label="Chat"
        />

        {!isConnected && (
          <ControlBtn
            onClick={() => onRequestConnection(callInfo.peer)}
            disabled={isConnectionPending}
            active={isConnectionPending}
            icon={
              isConnectionPending ? (
                <Check className="h-4 w-4" />
              ) : (
                <UserPlus className="h-4 w-4" />
              )
            }
            label={isConnectionPending ? 'Pending' : 'Connect'}
          />
        )}

        <ControlBtn
          onClick={handleNextPerson}
          icon={<SkipForward className="h-4 w-4" />}
          label="Next"
        />

        <ControlBtn
          onClick={() => setReportOpen(true)}
          icon={<Flag className="h-4 w-4 text-[#F16C79]" />}
          label="Report"
        />

        <ControlBtn
          onClick={() => setBlockOpen(true)}
          icon={<Ban className="h-4 w-4 text-[#F16C79]" />}
          label="Block"
        />

        <ControlBtn
          onClick={handleEndCall}
          danger
          icon={<PhoneOff className="h-4 w-4" />}
          label="End Call"
        />
      </div>

      {/* Report Modal */}
      <Modal
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        title={`Report ${callInfo.peer.displayName}`}
        description="Reports are reviewed confidentially by our moderation team."
      >
        <div className="space-y-4">
          <div>
            <label
              htmlFor="video-report-reason"
              className="block text-xs font-medium text-[#9299AC] mb-1.5"
            >
              Reason
            </label>
            <select
              id="video-report-reason"
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              className="w-full h-11 px-3 rounded-xl bg-[#0B0D14] border border-white/10 text-sm text-[#F5F6FA]"
            >
              <option>Inappropriate behavior</option>
              <option>Harassment or disrespectful conduct</option>
              <option>Spam or unsolicited promotion</option>
              <option>Impersonation</option>
            </select>
          </div>
          <div>
            <label
              htmlFor="video-report-details"
              className="block text-xs font-medium text-[#9299AC] mb-1.5"
            >
              Additional Context (Optional)
            </label>
            <textarea
              id="video-report-details"
              rows={3}
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              placeholder="Briefly describe what happened..."
              className="w-full p-3 rounded-xl bg-[#0B0D14] border border-white/10 text-sm text-[#F5F6FA] resize-none"
            />
          </div>
          <div className="flex justify-end gap-2.5">
            <Button variant="ghost" onClick={() => setReportOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                onReportUser(callInfo.peer, reportReason, reportDetails);
                setReportSubmitted(true);
                setReportOpen(false);
                handleEndCall();
              }}
            >
              Submit Report &amp; End
            </Button>
          </div>
        </div>
      </Modal>

      {/* Block Modal */}
      <Modal
        open={blockOpen}
        onClose={() => setBlockOpen(false)}
        title={`Block ${callInfo.peer.displayName}?`}
        description="This immediately disconnects the call and prevents future matching or messages."
      >
        <div className="flex justify-end gap-2.5 pt-2">
          <Button variant="ghost" onClick={() => setBlockOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              setBlockOpen(false);
              webrtc.hangup();
              onBlockUser(callInfo.peer);
            }}
          >
            Confirm Block
          </Button>
        </div>
      </Modal>
    </div>
  );
};

interface ControlBtnProps {
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  badge?: number;
}

const ControlBtn: React.FC<ControlBtnProps> = ({
  onClick,
  icon,
  label,
  active,
  danger,
  disabled,
  badge = 0,
}) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    title={label}
    className={`relative flex flex-col items-center justify-center gap-1 min-w-[54px] sm:min-w-[64px] px-2.5 py-2 rounded-xl border text-[11px] font-medium transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
      danger
        ? 'bg-[#7F1D1D]/90 border-[#F16C79]/50 text-[#FEE2E2] hover:bg-[#991B1B]'
        : active
        ? 'bg-[#7667F7]/25 border-[#7667F7] text-[#F5F6FA]'
        : 'bg-[#171B29] border-white/[0.08] text-[#9299AC] hover:text-[#F5F6FA] hover:border-white/20'
    }`}
  >
    {icon}
    <span>{label}</span>
    {badge > 0 && (
      <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#7667F7] text-[#F5F6FA] text-[10px] font-bold flex items-center justify-center">
        {badge > 9 ? '9+' : badge}
      </span>
    )}
  </button>
);

export default VideoCallPage;
