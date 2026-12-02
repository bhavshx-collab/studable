import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Lock,
  MessageSquare,
  Mic,
  Radio,
  ShieldCheck,
  Shuffle,
  SlidersHorizontal,
  Video,
  X,
} from 'lucide-react';
import { MediaPreview } from '../components/media/MediaPreview';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { StateView } from '../components/ui/StateView';
import { INTEREST_OPTIONS, POPULAR_TOPICS } from '../constants/appContent';
import {
  acceptMatchProposal,
  cancelMatchingQueue,
  getMatchStatus,
  joinMatchingQueue,
  matchingWs,
  rejectMatchProposal,
} from '../services/matchingService';
import type { WebRTCConfig } from '../services/webrtcApi';
import type {
  AudiencePreference,
  ConversationMode,
  InterestTag,
  MatchLifecycleState,
  MatchProposal,
  MatchingMode,
  UserProfile,
} from '../types/domain';

export interface LobbyMatchPrefs {
  matchingMode: MatchingMode;
  conversationMode: ConversationMode;
  audience: AudiencePreference;
  language: string;
  interests: InterestTag[];
  topic: string;
  relayOnly?: boolean;
}

export type AutoSearchRequest = LobbyMatchPrefs & { nonce: number };

interface ConnectLobbyPageProps {
  defaultAudience: AudiencePreference;
  defaultTopic?: string;
  defaultLanguage?: string;
  defaultInterests?: InterestTag[];
  liveOnlineCount: number | null;
  webrtcConfig: WebRTCConfig | null;
  webrtcConfigLoading: boolean;
  isAdultVerified?: boolean;
  isMinor?: boolean;
  autoSearchRequest?: AutoSearchRequest | null;
  onEnterChat: (
    peer: UserProfile,
    topic: string,
    conversationId: string,
    mode?: ConversationMode,
    prefs?: LobbyMatchPrefs
  ) => void;
}

const LANGUAGES = ['English', 'Spanish', 'French', 'German', 'Hindi', 'Japanese', 'Mandarin'];

function mapBackendUser(raw: any): UserProfile {
  return {
    id: raw?.id || '',
    displayName: raw?.display_name || raw?.displayName || 'Studable Peer',
    avatarUrl: raw?.avatar_url || raw?.avatarUrl || undefined,
    category: raw?.category || 'Student',
    headline: raw?.headline || `${raw?.category || 'Member'} on Studable`,
    bio: raw?.bio || '',
    skills: Array.isArray(raw?.skills) ? raw.skills : [],
    interests: Array.isArray(raw?.interests) ? raw.interests : [],
    languages: Array.isArray(raw?.languages) ? raw.languages : ['English'],
    connectionCount: typeof raw?.connection_count === 'number' ? raw.connection_count : 0,
    isVerified: Boolean(raw?.is_verified),
  };
}

export const ConnectLobbyPage: React.FC<ConnectLobbyPageProps> = ({
  defaultAudience,
  defaultTopic = '',
  defaultLanguage = 'English',
  defaultInterests = [],
  liveOnlineCount,
  webrtcConfig,
  webrtcConfigLoading,
  isMinor = false,
  autoSearchRequest,
  onEnterChat,
}) => {
  const [conversationMode, setConversationMode] = useState<ConversationMode>('text_chat');
  const [matchingMode, setMatchingMode] = useState<MatchingMode>(
    defaultTopic ? 'interest' : 'random'
  );
  const [audience, setAudience] = useState<AudiencePreference>(defaultAudience);
  const [language, setLanguage] = useState(defaultLanguage || 'English');
  const [topic, setTopic] = useState(defaultTopic);
  const [selectedInterests, setSelectedInterests] = useState<InterestTag[]>(defaultInterests);
  const [relayOnly, setRelayOnly] = useState(Boolean(webrtcConfig?.turn_force_relay));

  const [mediaReady, setMediaReady] = useState(true);
  const [lifecycle, setLifecycle] = useState<MatchLifecycleState>('idle');
  const [proposal, setProposal] = useState<MatchProposal | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [queueSeconds, setQueueSeconds] = useState(0);
  const [proposalRemainingSec, setProposalRemainingSec] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const prefsRef = useRef<LobbyMatchPrefs>({
    matchingMode,
    conversationMode,
    audience,
    language,
    interests: selectedInterests,
    topic,
    relayOnly,
  });
  prefsRef.current = {
    matchingMode,
    conversationMode,
    audience,
    language,
    interests: selectedInterests,
    topic,
    relayOnly,
  };

  const enteredConvRef = useRef<string | null>(null);
  const handledAutoSearchNonceRef = useRef<number | null>(null);

  const avEnabled = Boolean(webrtcConfig?.video_calling_enabled);

  useEffect(() => {
    if (defaultTopic) {
      setTopic(defaultTopic);
      setMatchingMode('interest');
    }
  }, [defaultTopic]);

  useEffect(() => {
    if (conversationMode === 'text_chat') {
      setMediaReady(true);
    }
  }, [conversationMode]);

  const handleSessionEntered = useCallback(
    (rawEvent: any) => {
      const convId = rawEvent.conversation_id || rawEvent.conversationId;
      if (!convId || enteredConvRef.current === convId) return;
      enteredConvRef.current = convId;

      const peerRaw = rawEvent.peer || proposal?.peer;
      const peer = mapBackendUser(peerRaw);
      const activeMode = (rawEvent.conversation_mode ||
        proposal?.conversationMode ||
        prefsRef.current.conversationMode) as ConversationMode;
      const resolvedTopic =
        rawEvent.topic || proposal?.topic || prefsRef.current.topic || 'Open Conversation';

      setLifecycle('idle');
      setProposal(null);
      onEnterChat(peer, resolvedTopic, convId, activeMode, prefsRef.current);
    },
    [onEnterChat, proposal]
  );

  const syncFromServer = useCallback(async () => {
    const status = await getMatchStatus();
    if (!status || !status.status) return;

    if (status.status === 'IDLE' || status.status === 'CANCELLED' || status.status === 'REJECTED') {
      setLifecycle((prev) => (prev === 'queuing' || prev === 'match_found' || prev === 'awaiting_peer_acceptance' ? 'idle' : prev));
      setProposal(null);
      return;
    }

    if (status.status === 'EXPIRED') {
      setProposal(null);
      setLifecycle('timeout');
      return;
    }

    if (status.status === 'QUEUED') {
      setLifecycle('queuing');
      return;
    }

    if (status.status === 'MATCH_FOUND') {
      const mapped: MatchProposal = {
        matchId: status.match_id,
        peer: mapBackendUser(status.peer),
        topic: status.topic || 'Open Conversation',
        mode: (status.mode || 'random') as MatchingMode,
        conversationMode: (status.conversation_mode || conversationMode) as ConversationMode,
        expiresAtIso: status.expires_at || new Date(Date.now() + 25000).toISOString(),
        selfAccepted: Boolean(status.self_accepted),
        peerAccepted: Boolean(status.peer_accepted),
        score: status.score,
        conversationId: status.conversation_id,
      };
      setProposal(mapped);
      setLifecycle(mapped.selfAccepted ? 'awaiting_peer_acceptance' : 'match_found');
      return;
    }

    if (status.status === 'ACCEPTED' && status.conversation_id) {
      handleSessionEntered(status);
    }
  }, [conversationMode, handleSessionEntered]);

  // WebSocket lifecycle + initial sync
  useEffect(() => {
    matchingWs.connect();
    void syncFromServer();

    const unsubConn = matchingWs.onConnectionChange(setWsConnected);
    const unsubEvt = matchingWs.onEvent((event: any) => {
      if (!event?.type) return;

      if (event.type === 'match_found') {
        const mapped: MatchProposal = {
          matchId: event.match_id,
          peer: mapBackendUser(event.peer),
          topic: event.topic || 'Open Conversation',
          mode: (event.mode || 'random') as MatchingMode,
          conversationMode: (event.conversation_mode || prefsRef.current.conversationMode) as ConversationMode,
          expiresAtIso: event.expires_at || new Date(Date.now() + 25000).toISOString(),
          selfAccepted: false,
          peerAccepted: false,
          score: event.score,
        };
        setProposal(mapped);
        setLifecycle('match_found');
      } else if (event.type === 'peer_accepted') {
        setProposal((prev) => (prev ? { ...prev, peerAccepted: true } : prev));
      } else if (event.type === 'match_confirmed') {
        handleSessionEntered(event);
      } else if (event.type === 'match_rejected' || event.type === 'match_cancelled') {
        setProposal(null);
        setLifecycle('no_match');
      } else if (event.type === 'match_expired') {
        setProposal(null);
        setLifecycle('timeout');
      }
    });

    return () => {
      unsubConn();
      unsubEvt();
    };
  }, [handleSessionEntered, syncFromServer]);

  // Queue fallback polling while active
  useEffect(() => {
    if (lifecycle !== 'queuing' && lifecycle !== 'match_found' && lifecycle !== 'awaiting_peer_acceptance') {
      return;
    }
    const interval = setInterval(() => {
      void syncFromServer();
    }, 3000);
    return () => clearInterval(interval);
  }, [lifecycle, syncFromServer]);

  // Queue timer
  useEffect(() => {
    if (lifecycle !== 'queuing') {
      setQueueSeconds(0);
      return;
    }
    const timer = setInterval(() => setQueueSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [lifecycle]);

  // Proposal countdown
  useEffect(() => {
    if (!proposal) {
      setProposalRemainingSec(0);
      return;
    }
    const tick = () => {
      const diff = Math.max(0, Math.ceil((new Date(proposal.expiresAtIso).getTime() - Date.now()) / 1000));
      setProposalRemainingSec(diff);
    };
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [proposal]);

  const startSearchWithPrefs = useCallback(
    async (prefs: LobbyMatchPrefs) => {
      if (isMinor) {
        setErrorMsg('Adults 18+ only may join live matching.');
        setLifecycle('error');
        return;
      }
      if (prefs.conversationMode !== 'text_chat' && !avEnabled) {
        setErrorMsg('Audio and video calling are not enabled on this deployment.');
        setLifecycle('error');
        return;
      }

      setSubmitting(true);
      setErrorMsg(null);
      enteredConvRef.current = null;
      try {
        await joinMatchingQueue(prefs.matchingMode, {
          topic: prefs.matchingMode === 'interest' ? prefs.topic.trim() || undefined : undefined,
          audience: prefs.audience,
          language: prefs.language,
          interests: prefs.matchingMode === 'interest' ? prefs.interests : undefined,
          conversationMode: prefs.conversationMode,
          confirmAdult: true,
        });
        setLifecycle('queuing');
        void syncFromServer();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to join matching queue.');
        setLifecycle('error');
      } finally {
        setSubmitting(false);
      }
    },
    [avEnabled, isMinor, syncFromServer]
  );

  // Trigger autoSearchRequest (from Next Person)
  useEffect(() => {
    if (!autoSearchRequest) return;
    if (handledAutoSearchNonceRef.current === autoSearchRequest.nonce) return;
    handledAutoSearchNonceRef.current = autoSearchRequest.nonce;

    setMatchingMode(autoSearchRequest.matchingMode);
    setConversationMode(autoSearchRequest.conversationMode);
    setAudience(autoSearchRequest.audience);
    setLanguage(autoSearchRequest.language);
    setSelectedInterests(autoSearchRequest.interests);
    setTopic(autoSearchRequest.topic);
    if (autoSearchRequest.relayOnly !== undefined) {
      setRelayOnly(autoSearchRequest.relayOnly);
    }

    if (autoSearchRequest.conversationMode === 'text_chat' || mediaReady) {
      void startSearchWithPrefs(autoSearchRequest);
    }
  }, [autoSearchRequest, mediaReady, startSearchWithPrefs]);

  const handleCancelQueue = async () => {
    await cancelMatchingQueue();
    setProposal(null);
    setLifecycle('idle');
  };

  const handleAcceptProposal = async () => {
    if (!proposal) return;
    setSubmitting(true);
    try {
      const res = await acceptMatchProposal(proposal.matchId);
      if (res?.conversation_id) {
        handleSessionEntered(res);
      } else {
        setProposal((prev) => (prev ? { ...prev, selfAccepted: true } : prev));
        setLifecycle('awaiting_peer_acceptance');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to accept match.');
      setLifecycle('error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRejectProposal = async () => {
    if (!proposal) return;
    await rejectMatchProposal(proposal.matchId);
    setProposal(null);
    setLifecycle('idle');
  };

  const toggleInterest = (tag: InterestTag) => {
    setSelectedInterests((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const formatTimer = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const canStartMatching =
    !submitting &&
    !isMinor &&
    (conversationMode === 'text_chat' || (avEnabled && mediaReady));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
        <div>
          <p className="text-xs font-medium text-[var(--text-muted)]">Real-Time Studio</p>
          <h1 className="text-2xl font-bold text-[var(--text-primary)] mt-1">
            Connect Live
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Choose text, voice, or video and get paired 1-on-1 with someone online right now.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto text-xs">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            <strong className="text-[var(--text-primary)] tabular-nums">{liveOnlineCount ?? '—'}</strong> online
          </span>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                wsConnected ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
            {wsConnected ? 'Queue ready' : 'Syncing'}
          </span>
        </div>
      </div>

      {/* Proposal Screen */}
      {(lifecycle === 'match_found' || lifecycle === 'awaiting_peer_acceptance') && proposal ? (
        <div className="max-w-lg mx-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)] p-6 space-y-5">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--accent)]">
              <Radio className="w-4 h-4" />
              {lifecycle === 'awaiting_peer_acceptance'
                ? 'Waiting for peer confirmation'
                : 'Match proposal ready'}
            </div>
            <span className="inline-flex items-center gap-1 font-mono text-xs text-[var(--text-muted)] tabular-nums">
              <Clock className="w-3.5 h-3.5" />
              {proposalRemainingSec}s
            </span>
          </div>

          <div className="flex items-start gap-3.5">
            <Avatar name={proposal.peer.displayName} src={proposal.peer.avatarUrl} size="lg" online />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  {proposal.peer.displayName}
                </h2>
                <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                  {proposal.peer.category}
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                {proposal.peer.headline || proposal.peer.category}
              </p>
              {proposal.peer.bio && (
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed pt-1">
                  {proposal.peer.bio}
                </p>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-[var(--text-secondary)]">
              Topic:{' '}
              <strong className="text-[var(--text-primary)]">{proposal.topic}</strong>
            </span>
            <span className="font-medium text-[var(--accent)] uppercase tracking-wide text-[11px]">
              {proposal.conversationMode === 'video_call'
                ? 'Video Call'
                : proposal.conversationMode === 'audio_call'
                ? 'Audio Call'
                : 'Text Chat'}
            </span>
          </div>

          <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--success)] shrink-0" />
            Both participants must confirm before text or media channels open.
          </p>

          <div className="flex items-center gap-2.5 pt-1">
            {lifecycle === 'awaiting_peer_acceptance' ? (
              <Button className="flex-1" disabled loading>
                Waiting for {proposal.peer.displayName}...
              </Button>
            ) : (
              <Button
                className="flex-1"
                loading={submitting}
                leftIcon={<Check className="w-4 h-4" />}
                onClick={handleAcceptProposal}
              >
                Accept Match
              </Button>
            )}
            <Button
              variant="outline"
              onClick={handleRejectProposal}
              leftIcon={<X className="w-4 h-4" />}
            >
              Pass
            </Button>
          </div>
        </div>
      ) : lifecycle === 'queuing' ? (
        <div className="max-w-lg mx-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 text-center space-y-5">
          <div className="w-11 h-11 rounded-full bg-[var(--accent-soft)] border border-[var(--accent-border)] flex items-center justify-center mx-auto">
            <span className="w-3 h-3 rounded-full bg-[var(--accent)] animate-ping" />
          </div>

          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
              Finding a {matchingMode === 'random' ? 'live peer' : 'topic match'}...
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Mode:{' '}
              <strong className="text-[var(--text-primary)]">
                {conversationMode === 'video_call'
                  ? 'Video Call'
                  : conversationMode === 'audio_call'
                  ? 'Audio Call'
                  : 'Text Chat'}
              </strong>{' '}
              · Audience: <strong className="text-[var(--text-primary)]">{audience}</strong> ·{' '}
              <span className="font-mono tabular-nums">{formatTimer(queueSeconds)}</span>
            </p>
            {matchingMode === 'interest' && topic.trim() && (
              <p className="text-xs text-[var(--text-muted)] pt-1">
                Topic: &ldquo;{topic.trim()}&rdquo;
              </p>
            )}
          </div>

          <div className="pt-2">
            <Button variant="outline" onClick={handleCancelQueue}>
              Cancel Search
            </Button>
          </div>
        </div>
      ) : lifecycle === 'no_match' || lifecycle === 'timeout' || lifecycle === 'error' ? (
        <StateView
          kind={lifecycle === 'error' ? 'error' : 'empty'}
          title={
            lifecycle === 'timeout'
              ? 'Match proposal timed out'
              : lifecycle === 'no_match'
              ? 'Match ended before starting'
              : 'Could not start matching'
          }
          description={
            errorMsg ||
            'The other participant either passed or timed out. Return to the studio to match with someone else.'
          }
          actionLabel="Back to Studio"
          onAction={() => {
            setErrorMsg(null);
            setLifecycle('idle');
          }}
        />
      ) : (
        /* Studio Idle Configuration */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Mode & Preferences */}
          <div className="lg:col-span-7 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-6 space-y-6">
            {/* Step 1: Conversation Medium */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Conversation Format
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'text_chat', label: 'Text Chat', icon: MessageSquare, requiresFlag: false },
                    { id: 'audio_call', label: 'Audio Call', icon: Mic, requiresFlag: true },
                    { id: 'video_call', label: 'Video Call', icon: Video, requiresFlag: true },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const disabled = item.requiresFlag && !webrtcConfigLoading && !avEnabled;
                  const active = conversationMode === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => setConversationMode(item.id)}
                      className={`h-11 px-3 rounded-lg border text-xs sm:text-sm font-medium flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        active
                          ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                          : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {!webrtcConfigLoading && !avEnabled && (
                <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5 pt-1">
                  <Lock className="w-3.5 h-3.5" />
                  Audio and video calling are gated by server feature configuration. Text Chat is active.
                </p>
              )}
            </div>

            {/* Step 2: Matching Approach */}
            <div className="space-y-2.5">
              <label className="block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Matching Style
              </label>
              <div className="grid grid-cols-2 p-1 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">
                <button
                  type="button"
                  onClick={() => setMatchingMode('random')}
                  className={`h-9 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                    matchingMode === 'random'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Shuffle className="w-3.5 h-3.5" />
                  Random Peer
                </button>
                <button
                  type="button"
                  onClick={() => setMatchingMode('interest')}
                  className={`h-9 rounded-md text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                    matchingMode === 'interest'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Topic &amp; Interests
                </button>
              </div>
            </div>

            {/* Audience & Language */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                  Who to match with
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['Anyone', 'Students', 'Professionals'] as AudiencePreference[]).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setAudience(opt)}
                      className={`h-9 rounded-lg border text-xs font-medium cursor-pointer ${
                        audience === opt
                          ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                          : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="connect-language"
                  className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                >
                  Language
                </label>
                <select
                  id="connect-language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
                >
                  {LANGUAGES.map((lang) => (
                    <option key={lang} value={lang}>
                      {lang}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Interest & Topic Controls */}
            {matchingMode === 'interest' && (
              <div className="space-y-4 pt-2 border-t border-[var(--border-subtle)]">
                <div>
                  <label
                    htmlFor="connect-topic"
                    className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5"
                  >
                    Conversation topic (optional)
                  </label>
                  <input
                    id="connect-topic"
                    type="text"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder="e.g. Portfolio critique, Distributed systems, Startup ideas..."
                    className="w-full h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {POPULAR_TOPICS.slice(0, 3).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setTopic(preset)}
                        className="px-2 py-0.5 rounded text-[11px] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1.5">
                    Shared interests ({selectedInterests.length} selected)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {INTEREST_OPTIONS.map((tag) => {
                      const active = selectedInterests.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => toggleInterest(tag)}
                          className={`px-2.5 py-1 rounded-md text-xs font-medium border cursor-pointer ${
                            active
                              ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                              : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {conversationMode !== 'text_chat' && webrtcConfig?.has_turn && (
              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={relayOnly}
                  onChange={(e) => setRelayOnly(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Relay-only TURN transport (masks direct IP address during call)
              </label>
            )}

            <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-[var(--text-muted)]">
                {conversationMode !== 'text_chat' && !mediaReady
                  ? 'Grant mic/camera access in the preview to enable Start Matching.'
                  : '18+ community · Skip or end anytime.'}
              </p>
              <Button
                size="lg"
                disabled={!canStartMatching}
                loading={submitting}
                leftIcon={<Radio className="w-4 h-4" />}
                onClick={() =>
                  startSearchWithPrefs({
                    matchingMode,
                    conversationMode,
                    audience,
                    language,
                    interests: selectedInterests,
                    topic,
                    relayOnly,
                  })
                }
              >
                Start Matching
              </Button>
            </div>
          </div>

          {/* Right: Pre-call Preview or Studio Summary */}
          <div className="lg:col-span-5 space-y-4">
            {conversationMode !== 'text_chat' ? (
              <MediaPreview
                mode={conversationMode}
                onReadyChange={setMediaReady}
                onSwitchToAudio={() => setConversationMode('audio_call')}
                onSwitchToText={() => setConversationMode('text_chat')}
              />
            ) : (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                  <MessageSquare className="w-4 h-4 text-[var(--accent)]" />
                  How Connect Live works
                </div>
                <ol className="space-y-3 text-xs text-[var(--text-secondary)] leading-relaxed">
                  <li>
                    <strong className="text-[var(--text-primary)]">1. Instant queue:</strong> Pick{' '}
                    <span className="font-medium">Random Peer</span> for spontaneous conversation or{' '}
                    <span className="font-medium">Topic &amp; Interests</span> to match around shared themes.
                  </li>
                  <li>
                    <strong className="text-[var(--text-primary)]">2. Mutual proposal:</strong> You
                    both see each other&apos;s headline and topic first before confirming.
                  </li>
                  <li>
                    <strong className="text-[var(--text-primary)]">3. Optional connection:</strong> If
                    the conversation goes well, send a Connection Request to keep chatting later.
                  </li>
                </ol>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
