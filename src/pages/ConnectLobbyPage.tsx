import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Globe,
  Lock,
  MessageSquare,
  Mic,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  AudiencePreference,
  ConversationMode,
  InterestTag,
  MatchLifecycleState,
  MatchProposal,
  MatchingMode,
  UserProfile,
} from '../types/domain';
import { INTEREST_OPTIONS } from '../constants/appContent';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Avatar } from '../components/ui/Avatar';
import { StateView } from '../components/ui/StateView';
import { MediaPreview } from '../components/media/MediaPreview';
import type { WebRTCConfig } from '../services/webrtcApi';
import {
  acceptMatchProposal,
  cancelMatchingQueue,
  getMatchStatus,
  joinMatchingQueue,
  matchingWs,
  rejectMatchProposal,
} from '../services/matchingService';

export interface LobbyMatchPrefs {
  matchingMode: MatchingMode;
  conversationMode: ConversationMode;
  audience: AudiencePreference;
  language: string;
  interests: InterestTag[];
  topic: string;
  relayOnly: boolean;
}

export interface AutoSearchRequest extends LobbyMatchPrefs {
  nonce: number;
}

interface ConnectLobbyPageProps {
  defaultAudience?: AudiencePreference;
  defaultLanguage?: string;
  defaultInterests?: InterestTag[];
  defaultTopic?: string;
  liveOnlineCount: number | null;
  webrtcConfig?: WebRTCConfig | null;
  webrtcConfigLoading?: boolean;
  isAdultVerified?: boolean;
  isMinor?: boolean;
  autoSearchRequest?: AutoSearchRequest | null;
  onEnterChat: (
    peer: UserProfile,
    topic: string,
    conversationId: string,
    conversationMode?: ConversationMode,
    prefs?: LobbyMatchPrefs
  ) => void;
}

const MODE_LABELS: Record<ConversationMode, string> = {
  text_chat: 'Text Chat',
  audio_call: 'Audio Call',
  video_call: 'Video Call',
};

export const ConnectLobbyPage: React.FC<ConnectLobbyPageProps> = ({
  defaultAudience = 'Anyone',
  defaultLanguage = 'English',
  defaultInterests = ['Technology', 'AI and Machine Learning'],
  defaultTopic = 'Building reliable real-world AI products',
  liveOnlineCount,
  webrtcConfig = null,
  webrtcConfigLoading = false,
  isAdultVerified = false,
  isMinor = false,
  autoSearchRequest = null,
  onEnterChat,
}) => {
  const [conversationMode, setConversationMode] = useState<ConversationMode>('text_chat');
  const [mediaReady, setMediaReady] = useState(true);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [adultConsentChecked, setAdultConsentChecked] = useState(Boolean(isAdultVerified));
  const [relayOnly, setRelayOnly] = useState(Boolean(webrtcConfig?.turn_force_relay));

  const [randomAudience, setRandomAudience] =
    useState<AudiencePreference>(defaultAudience);
  const [interestAudience, setInterestAudience] =
    useState<AudiencePreference>(defaultAudience);
  const [selectedInterests, setSelectedInterests] = useState<InterestTag[]>(
    defaultInterests.length > 0
      ? defaultInterests
      : ['Technology', 'AI and Machine Learning']
  );
  const [topic, setTopic] = useState(defaultTopic);
  const [language, setLanguage] = useState(defaultLanguage || 'English');

  const [matchState, setMatchState] = useState<MatchLifecycleState>('idle');
  const [activeTopic, setActiveTopic] = useState('');
  const [activeMatchingMode, setActiveMatchingMode] = useState<MatchingMode>('random');
  const [proposal, setProposal] = useState<MatchProposal | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const videoCallingEnabled = Boolean(webrtcConfig?.video_calling_enabled);
  const hasTurn = Boolean(webrtcConfig?.has_turn);
  const isCallMode = conversationMode === 'audio_call' || conversationMode === 'video_call';

  // Refs to prevent stale closures inside WebSocket, auto-search & polling callbacks
  const activeTopicRef = useRef(activeTopic);
  activeTopicRef.current = activeTopic;
  const activeMatchingModeRef = useRef(activeMatchingMode);
  activeMatchingModeRef.current = activeMatchingMode;
  const conversationModeRef = useRef(conversationMode);
  conversationModeRef.current = conversationMode;
  const proposalRef = useRef(proposal);
  proposalRef.current = proposal;
  const onEnterChatRef = useRef(onEnterChat);
  onEnterChatRef.current = onEnterChat;
  const enteredConversationRef = useRef<string | null>(null);
  const pendingAutoSearchNonceRef = useRef<number | null>(null);

  const prefsSnapshotRef = useRef<LobbyMatchPrefs>({
    matchingMode: 'random',
    conversationMode: 'text_chat',
    audience: defaultAudience,
    language: defaultLanguage || 'English',
    interests: selectedInterests,
    topic: defaultTopic,
    relayOnly: false,
  });

  useEffect(() => {
    setAdultConsentChecked(Boolean(isAdultVerified));
  }, [isAdultVerified]);

  useEffect(() => {
    if (webrtcConfig?.turn_force_relay) {
      setRelayOnly(true);
    }
  }, [webrtcConfig?.turn_force_relay]);

  const completeMatchAndEnter = useCallback(
    (
      peer: UserProfile | undefined,
      chosenTopic: string | undefined,
      conversationId: string | undefined,
      completedConvMode?: ConversationMode
    ) => {
      if (!conversationId || !peer) return;
      if (enteredConversationRef.current === conversationId) return;
      enteredConversationRef.current = conversationId;

      const resolvedMode: ConversationMode =
        completedConvMode ||
        proposalRef.current?.conversationMode ||
        conversationModeRef.current ||
        'text_chat';

      setProposal(null);
      setMatchState('idle');
      onEnterChatRef.current(
        peer,
        chosenTopic || activeTopicRef.current || peer.headline || 'Matched Conversation',
        conversationId,
        resolvedMode,
        {
          ...prefsSnapshotRef.current,
          conversationMode: resolvedMode,
        }
      );
    },
    []
  );

  const syncFromServer = useCallback(async () => {
    const statusData = await getMatchStatus();
    if (!statusData) return;

    if (statusData.status === 'COMPLETED' && statusData.conversation_id) {
      const peer = statusData.peer || proposalRef.current?.peer;
      completeMatchAndEnter(
        peer,
        statusData.topic || proposalRef.current?.topic,
        statusData.conversation_id,
        statusData.conversation_mode
      );
    } else if (statusData.status === 'MATCH_FOUND' && statusData.peer) {
      const convMode = (statusData.conversation_mode || conversationModeRef.current || 'text_chat') as ConversationMode;
      setProposal({
        matchId: statusData.match_id,
        peer: statusData.peer,
        topic:
          statusData.topic ||
          activeTopicRef.current ||
          statusData.peer.headline ||
          'Spontaneous Networking Session',
        mode: statusData.mode || 'random',
        conversationMode: convMode,
        expiresAtIso:
          statusData.expires_at || new Date(Date.now() + 30000).toISOString(),
        selfAccepted: Boolean(statusData.self_accepted),
        peerAccepted: Boolean(statusData.peer_accepted),
        score: statusData.score,
      });
      setMatchState(
        statusData.self_accepted ? 'awaiting_peer_acceptance' : 'match_found'
      );
    } else if (statusData.status === 'QUEUED') {
      if (statusData.conversation_mode) {
        setConversationMode(statusData.conversation_mode as ConversationMode);
      }
      setMatchState('queuing');
    }
  }, [completeMatchAndEnter]);

  // Listen to live WebSocket events from the real-time matching engine
  useEffect(() => {
    enteredConversationRef.current = null;
    syncFromServer();

    const unsubWs = matchingWs.onEvent((event) => {
      if (event.type === 'matching.found') {
        setErrorMessage(null);
        const convMode = (event.conversation_mode || conversationModeRef.current || 'text_chat') as ConversationMode;
        setProposal({
          matchId: event.match_id,
          peer: event.peer,
          topic:
            event.topic ||
            activeTopicRef.current ||
            event.peer?.headline ||
            'Spontaneous Networking Session',
          mode: event.mode || 'random',
          conversationMode: convMode,
          expiresAtIso:
            event.expires_at || new Date(Date.now() + 30000).toISOString(),
          selfAccepted: false,
          peerAccepted: false,
          score: event.score,
        });
        setMatchState('match_found');
      } else if (event.type === 'matching.accepted') {
        setProposal((prev) => (prev ? { ...prev, selfAccepted: true } : prev));
      } else if (event.type === 'matching.peer_accepted') {
        setProposal((prev) => (prev ? { ...prev, peerAccepted: true } : prev));
      } else if (event.type === 'matching.completed') {
        completeMatchAndEnter(
          event.peer || proposalRef.current?.peer,
          event.topic || proposalRef.current?.topic,
          event.conversation_id,
          event.conversation_mode
        );
      } else if (event.type === 'matching.rejected') {
        setProposal(null);
        setMatchState('idle');
      } else if (event.type === 'matching.expired') {
        setProposal(null);
        setMatchState('timeout');
      } else if (event.type === 'matching.cancelled') {
        setProposal(null);
        setMatchState('idle');
      }
    });

    const unsubConn = matchingWs.onConnectionChange((connected) => {
      if (connected) {
        syncFromServer();
      }
    });

    return () => {
      unsubWs();
      unsubConn();
    };
  }, [completeMatchAndEnter, syncFromServer]);

  // Resilient fallback polling while queuing or waiting for mutual acceptance
  useEffect(() => {
    if (
      matchState !== 'queuing' &&
      matchState !== 'match_found' &&
      matchState !== 'awaiting_peer_acceptance'
    ) {
      return;
    }

    const timer = setInterval(() => {
      syncFromServer();
    }, 2500);

    return () => clearInterval(timer);
  }, [matchState, syncFromServer]);

  useEffect(() => {
    setRandomAudience(defaultAudience);
    setInterestAudience(defaultAudience);
  }, [defaultAudience]);

  useEffect(() => {
    if (defaultTopic) setTopic(defaultTopic);
  }, [defaultTopic]);

  const toggleInterest = (tag: InterestTag) => {
    setSelectedInterests((prev) =>
      prev.includes(tag) ? prev.filter((i) => i !== tag) : [...prev, tag]
    );
  };

  const canStartSelectedCall =
    !isCallMode ||
    (videoCallingEnabled &&
      !isMinor &&
      mediaReady &&
      (isAdultVerified || adultConsentChecked));

  const startMatching = useCallback(
    async (
      mode: MatchingMode,
      overridePrefs?: Partial<LobbyMatchPrefs>
    ) => {
      const resolvedConvMode = overridePrefs?.conversationMode ?? conversationMode;
      const resolvedAudience =
        overridePrefs?.audience ?? (mode === 'random' ? randomAudience : interestAudience);
      const resolvedLanguage = overridePrefs?.language ?? language;
      const resolvedInterests = overridePrefs?.interests ?? selectedInterests;
      const resolvedTopic = overridePrefs?.topic ?? topic;
      const resolvedRelayOnly = overridePrefs?.relayOnly ?? relayOnly;

      const chosenTopic =
        mode === 'random'
          ? `Spontaneous ${MODE_LABELS[resolvedConvMode]} · ${resolvedAudience}`
          : resolvedTopic.trim() || resolvedInterests.join(', ') || 'General Discussion';

      prefsSnapshotRef.current = {
        matchingMode: mode,
        conversationMode: resolvedConvMode,
        audience: resolvedAudience,
        language: resolvedLanguage,
        interests: resolvedInterests,
        topic: chosenTopic,
        relayOnly: resolvedRelayOnly,
      };

      enteredConversationRef.current = null;
      setErrorMessage(null);
      setActiveMatchingMode(mode);
      setActiveTopic(chosenTopic);
      setMatchState('queuing');

      try {
        await joinMatchingQueue(mode, {
          topic: chosenTopic,
          audience: resolvedAudience,
          language: resolvedLanguage,
          conversationMode: resolvedConvMode,
          confirmAdult: Boolean(isAdultVerified || adultConsentChecked),
          ...(mode === 'interest' ? { interests: resolvedInterests } : {}),
        });
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to reach matching queue.'
        );
        setMatchState('error');
      }
    },
    [
      adultConsentChecked,
      conversationMode,
      interestAudience,
      isAdultVerified,
      language,
      randomAudience,
      relayOnly,
      selectedInterests,
      topic,
    ]
  );

  // Automatic search triggered by clicking "Next Person" inside a call
  useEffect(() => {
    if (!autoSearchRequest) return;
    if (pendingAutoSearchNonceRef.current === autoSearchRequest.nonce) return;

    const targetMode = autoSearchRequest.conversationMode;
    setConversationMode(targetMode);
    setLanguage(autoSearchRequest.language);
    setSelectedInterests(autoSearchRequest.interests);
    setTopic(autoSearchRequest.topic);
    setRelayOnly(autoSearchRequest.relayOnly);
    if (autoSearchRequest.matchingMode === 'random') {
      setRandomAudience(autoSearchRequest.audience);
    } else {
      setInterestAudience(autoSearchRequest.audience);
    }

    if (
      (targetMode === 'audio_call' || targetMode === 'video_call') &&
      (!videoCallingEnabled || isMinor || !mediaReady)
    ) {
      // Wait for MediaPreview to finish re-acquiring permission
      return;
    }

    pendingAutoSearchNonceRef.current = autoSearchRequest.nonce;
    void startMatching(autoSearchRequest.matchingMode, autoSearchRequest);
  }, [autoSearchRequest, isMinor, mediaReady, startMatching, videoCallingEnabled]);

  const handleSelectConversationMode = (nextMode: ConversationMode) => {
    if ((nextMode === 'audio_call' || nextMode === 'video_call') && (!videoCallingEnabled || isMinor)) {
      return;
    }
    setMediaError(null);
    if (nextMode === 'text_chat') {
      setMediaReady(true);
    } else {
      setMediaReady(false);
    }
    setConversationMode(nextMode);
  };

  const handleAcceptMatch = async () => {
    if (!proposal) return;
    setErrorMessage(null);
    try {
      const res = await acceptMatchProposal(proposal.matchId);
      if (res?.status === 'COMPLETED' && res?.data?.conversation_id) {
        completeMatchAndEnter(
          res.data.peer || proposal.peer,
          res.data.topic || proposal.topic,
          res.data.conversation_id,
          res.data.conversation_mode || proposal.conversationMode
        );
        return;
      }
      setProposal((prev) => (prev ? { ...prev, selfAccepted: true } : prev));
      setMatchState('awaiting_peer_acceptance');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not accept match proposal.'
      );
      setMatchState('error');
    }
  };

  const handleDeclineMatch = async () => {
    setErrorMessage(null);
    if (proposal) {
      await rejectMatchProposal(proposal.matchId).catch(() => {});
    } else if (matchState === 'queuing') {
      await cancelMatchingQueue().catch(() => {});
    }
    setProposal(null);
    setMatchState('idle');
  };

  // Active Matching Experience
  if (matchState !== 'idle') {
    const proposalMode = proposal?.conversationMode || conversationMode;
    const isMediaProposal = proposalMode === 'audio_call' || proposalMode === 'video_call';

    return (
      <div className="max-w-xl mx-auto py-6 space-y-6">
        {matchState === 'queuing' && (
          <Card className="p-8 text-center space-y-6">
            <div className="relative mx-auto h-20 w-20 flex items-center justify-center">
              <span className="absolute inset-0 rounded-full border border-[#7667F7]/40 animate-ping" />
              <div className="relative h-14 w-14 rounded-full bg-[#7667F7]/20 border border-[#7667F7] flex items-center justify-center">
                {conversationMode === 'video_call' ? (
                  <Video className="h-6 w-6 text-[#7667F7]" />
                ) : conversationMode === 'audio_call' ? (
                  <Mic className="h-6 w-6 text-[#36B9E9]" />
                ) : (
                  <Sparkles className="h-6 w-6 text-[#7667F7]" />
                )}
              </div>
            </div>
            <div>
              <span className="inline-block px-3 py-1 rounded-full text-[11px] font-medium bg-[#7667F7]/15 border border-[#7667F7]/30 text-[#C4BFFF] mb-3">
                {MODE_LABELS[conversationMode]} · {activeMatchingMode === 'random' ? 'Random' : 'Interest'}
              </span>
              <h2 className="font-display text-xl font-semibold">
                Finding someone compatible…
              </h2>
              <p className="text-sm text-[#9299AC] mt-2">
                {activeTopic} · {language}
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-3 pt-2">
              <Button variant="outline" onClick={handleDeclineMatch}>
                Cancel Matching
              </Button>
            </div>
          </Card>
        )}

        {(matchState === 'match_found' ||
          matchState === 'awaiting_peer_acceptance') &&
          proposal && (
            <Card className="p-6 sm:p-8 space-y-6 border-[#7667F7]/35">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[#30C48D]">Match Found</span>
                  <span className="px-2.5 py-0.5 rounded-full bg-white/[0.06] text-[#F5F6FA] text-[11px]">
                    {MODE_LABELS[proposalMode]}
                  </span>
                </div>
                <span className="text-[#9299AC] inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-[#30C48D]" />
                  Mutual consent required
                </span>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <Avatar
                  name={proposal.peer.displayName}
                  src={proposal.peer.avatarUrl}
                  size="lg"
                />
                <div>
                  <h2 className="font-display text-xl font-semibold">
                    {proposal.peer.displayName}
                  </h2>
                  <p className="text-xs text-[#36B9E9] font-medium mt-0.5">
                    {proposal.peer.category} · {proposal.peer.headline}
                  </p>
                </div>
              </div>

              <div className="py-3.5 border-y border-white/[0.07]">
                <p className="text-xs text-[#9299AC] mb-1">
                  Selected Conversation Topic
                </p>
                <p className="text-sm font-medium text-[#F5F6FA]">
                  {proposal.topic}
                </p>
              </div>

              {proposal.peer.bio && (
                <p className="text-sm text-[#9299AC] leading-relaxed">
                  {proposal.peer.bio}
                </p>
              )}

              {proposal.peer.interests?.length > 0 && (
                <p className="text-xs text-[#9299AC]">
                  <span className="text-[#F5F6FA] font-medium">Interests: </span>
                  {proposal.peer.interests.join(' · ')}
                </p>
              )}

              {isMediaProposal && (
                <div className="p-3 rounded-xl bg-[#36B9E9]/10 border border-[#36B9E9]/25 text-xs text-[#BAE6FD] flex items-start gap-2">
                  <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-[#36B9E9]" />
                  <span>
                    Camera and microphone media will only start transmitting after both you and{' '}
                    {proposal.peer.displayName} consent by accepting this call.
                  </span>
                </div>
              )}

              {matchState === 'match_found' ? (
                <div className="grid sm:grid-cols-2 gap-3 pt-2">
                  <Button variant="outline" onClick={handleDeclineMatch}>
                    <X className="h-4 w-4" /> Decline Match
                  </Button>
                  <Button onClick={handleAcceptMatch}>
                    <CheckCircle2 className="h-4 w-4" />
                    {proposalMode === 'video_call'
                      ? 'Consent & Start Video Call'
                      : proposalMode === 'audio_call'
                      ? 'Consent & Start Audio Call'
                      : 'Start Conversation'}
                  </Button>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-[#7667F7]/10 border border-[#7667F7]/30 flex flex-col sm:flex-row items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-sm">
                    <Clock className="h-4 w-4 text-[#7667F7] shrink-0" />
                    <span>
                      Waiting for {proposal.peer.displayName} to confirm…
                    </span>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleDeclineMatch}
                  >
                    Cancel
                  </Button>
                </div>
              )}
            </Card>
          )}

        {matchState === 'no_match' && (
          <StateView
            kind="no_users"
            title="No users available for these filters"
            description="Nobody is currently queued with that exact mode and audience. Broaden your filters or try Text Chat."
            actionLabel="Return to Lobby"
            onAction={() => setMatchState('idle')}
          />
        )}

        {matchState === 'timeout' && (
          <StateView
            kind="empty"
            title="Match request timed out"
            description="The proposal window expired before both participants confirmed."
            actionLabel="Back to Lobby"
            onAction={() => setMatchState('idle')}
          />
        )}

        {matchState === 'error' && (
          <StateView
            kind="error"
            title="Unable to start matching"
            description={
              errorMessage ||
              'Connection to the matching service failed. Please retry in a moment.'
            }
            actionLabel="Back to Lobby"
            onAction={() => {
              setErrorMessage(null);
              setProposal(null);
              setMatchState('idle');
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-white/[0.07]">
        <div>
          <p className="text-xs font-medium text-[#7667F7] mb-1">
            Connection Lobby
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
            Who would you like to meet today?
          </h1>
          <p className="text-sm text-[#9299AC] mt-1">
            Choose Text Chat, Audio Call, or Video Call and match randomly or around shared interests.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 min-h-[40px] px-3.5 rounded-xl bg-[#171B29] border border-white/[0.08] text-xs">
            <Globe className="h-3.5 w-3.5 text-[#36B9E9]" />
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              aria-label="Preferred language"
              className="bg-transparent text-[#F5F6FA] focus:outline-none cursor-pointer"
            >
              <option value="English" className="bg-[#111522]">
                English
              </option>
              <option value="Spanish" className="bg-[#111522]">
                Spanish
              </option>
              <option value="Hindi" className="bg-[#111522]">
                Hindi
              </option>
              <option value="Mandarin" className="bg-[#111522]">
                Mandarin
              </option>
            </select>
          </div>

          <div className="flex items-center gap-2 min-h-[40px] px-3.5 rounded-xl bg-[#171B29] border border-white/[0.08] text-xs text-[#9299AC]">
            <Users className="h-3.5 w-3.5 text-[#30C48D]" />
            <span className="tabular-nums">
              {liveOnlineCount !== null
                ? `${liveOnlineCount} available`
                : 'Connecting to lobby…'}
            </span>
          </div>
        </div>
      </div>

      {/* Conversation Mode Selector */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-xs font-semibold text-[#F5F6FA]">
              Conversation Mode
            </span>
            <p className="text-xs text-[#9299AC] mt-0.5">
              You are always paired with someone in the same mode.
            </p>
          </div>
          {webrtcConfigLoading && !videoCallingEnabled && (
            <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full bg-white/[0.05] border border-white/10 text-[#9299AC]">
              Checking audio &amp; video availability…
            </span>
          )}
          {!webrtcConfigLoading && !videoCallingEnabled && (
            <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full bg-white/[0.05] border border-white/10 text-[#9299AC]">
              <Lock className="h-3 w-3" />
              Audio &amp; Video gated by feature flag
            </span>
          )}
          {videoCallingEnabled && isMinor && (
            <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full bg-[#7F1D1D]/40 border border-[#F16C79]/30 text-[#FCA5A5]">
              <ShieldCheck className="h-3 w-3" />
              Audio &amp; Video restricted to verified 18+ accounts
            </span>
          )}
        </div>

        <div className="grid sm:grid-cols-3 gap-3">
          {(
            [
              {
                id: 'text_chat' as ConversationMode,
                label: 'Text Chat',
                desc: 'Real-time encrypted text conversation',
                Icon: MessageSquare,
                disabled: false,
              },
              {
                id: 'audio_call' as ConversationMode,
                label: 'Audio Call',
                desc: 'Live voice P2P + optional side text chat',
                Icon: Mic,
                disabled: !videoCallingEnabled || isMinor,
              },
              {
                id: 'video_call' as ConversationMode,
                label: 'Video Call',
                desc: 'Face-to-face WebRTC video + live text chat',
                Icon: Video,
                disabled: !videoCallingEnabled || isMinor,
              },
            ]
          ).map(({ id, label, desc, Icon, disabled }) => {
            const active = conversationMode === id;
            return (
              <button
                key={id}
                type="button"
                disabled={disabled}
                onClick={() => handleSelectConversationMode(id)}
                className={`p-3.5 rounded-xl border text-left transition flex items-start gap-3 ${
                  disabled
                    ? 'bg-[#0B0D14]/60 border-white/[0.05] text-[#64748B] cursor-not-allowed opacity-70'
                    : active
                    ? 'bg-[#7667F7]/15 border-[#7667F7] text-[#F5F6FA] cursor-pointer'
                    : 'bg-[#111522] border-white/[0.08] text-[#9299AC] hover:text-[#F5F6FA] hover:border-white/20 cursor-pointer'
                }`}
              >
                <div
                  className={`p-2 rounded-lg shrink-0 ${
                    active ? 'bg-[#7667F7] text-white' : 'bg-white/[0.05]'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs sm:text-sm font-semibold">{label}</span>
                    {disabled && !isMinor && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/[0.06] text-[#9299AC]">
                        {webrtcConfigLoading ? 'Loading…' : 'Disabled'}
                      </span>
                    )}
                    {disabled && isMinor && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#7F1D1D]/40 text-[#FCA5A5]">
                        18+ Only
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#9299AC] mt-0.5">{desc}</p>
                </div>
              </button>
            );
          })}
        </div>

        {/* Pre-Call Camera/Mic Preview + Safety Consent */}
        {isCallMode && videoCallingEnabled && !isMinor && (
          <div className="space-y-3 pt-1">
            <MediaPreview
              mode={conversationMode}
              onReady={setMediaReady}
              onError={setMediaError}
              onFallbackMode={handleSelectConversationMode}
            />

            <div className="rounded-xl bg-[#0B0D14] border border-white/[0.08] p-3.5 space-y-2.5 text-xs">
              <div className="flex items-start gap-2 text-[#9299AC]">
                <ShieldCheck className="h-4 w-4 text-[#30C48D] shrink-0 mt-0.5" />
                <span>
                  Community Guidelines: be respectful, no harassment or nudity, no unauthorized recording. Live media starts only after mutual acceptance.
                </span>
              </div>

              {!isAdultVerified && (
                <label className="flex items-start gap-2.5 cursor-pointer text-[#F5F6FA] pt-1">
                  <input
                    type="checkbox"
                    checked={adultConsentChecked}
                    onChange={(e) => setAdultConsentChecked(e.target.checked)}
                    className="mt-0.5 accent-[#7667F7]"
                  />
                  <span>
                    I confirm I am 18+ years old and agree to Studable&apos;s audio/video community safety rules.
                  </span>
                </label>
              )}

              {hasTurn && (
                <label className="flex items-center gap-2.5 cursor-pointer text-[#9299AC] pt-0.5">
                  <input
                    type="checkbox"
                    checked={relayOnly}
                    disabled={Boolean(webrtcConfig?.turn_force_relay)}
                    onChange={(e) => setRelayOnly(e.target.checked)}
                    className="accent-[#7667F7]"
                  />
                  <span>
                    Hide my IP address using TURN relay routing
                    {webrtcConfig?.turn_force_relay ? ' (enforced by server)' : ''}
                  </span>
                </label>
              )}
            </div>

            {mediaError && !isCallMode && (
              <p className="text-xs text-[#F5B4B4]">{mediaError}</p>
            )}
          </div>
        )}
      </Card>

      {/* Two Matching Options */}
      <div className="grid lg:grid-cols-2 gap-6">
        <Card className="p-6 flex flex-col justify-between">
          <div className="space-y-5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#7667F7]">Random Connect</span>
              <span className="text-[#9299AC]">
                Instant 1-on-1 · {MODE_LABELS[conversationMode]}
              </span>
            </div>

            <div>
              <h2 className="font-display text-xl font-semibold">
                Meet someone unexpected
              </h2>
              <p className="text-sm text-[#9299AC] mt-1">
                Fast instant matching based on audience preference and language.
              </p>
            </div>

            <div>
              <span className="block text-xs font-medium text-[#9299AC] mb-2.5">
                Preferred Audience
              </span>
              <div className="grid grid-cols-3 gap-2.5">
                {(
                  ['Students', 'Professionals', 'Anyone'] as AudiencePreference[]
                ).map((aud) => (
                  <button
                    key={aud}
                    type="button"
                    onClick={() => setRandomAudience(aud)}
                    className={`min-h-[42px] px-3 rounded-xl text-xs font-medium border transition cursor-pointer ${
                      randomAudience === aud
                        ? 'bg-[#7667F7]/20 border-[#7667F7] text-[#F5F6FA]'
                        : 'bg-[#111522] border-white/[0.08] text-[#9299AC] hover:text-[#F5F6FA]'
                    }`}
                  >
                    {aud}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <Button
            size="lg"
            className="w-full mt-8"
            disabled={!canStartSelectedCall}
            onClick={() => startMatching('random')}
          >
            Start Matching ({MODE_LABELS[conversationMode]})
          </Button>
        </Card>

        <Card className="p-6 flex flex-col justify-between border-[#36B9E9]/25">
          <div className="space-y-5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-[#36B9E9]">
                Interest Connect
              </span>
              <span className="text-[#9299AC]">
                Topic-aligned · {MODE_LABELS[conversationMode]}
              </span>
            </div>

            <div>
              <h2 className="font-display text-xl font-semibold">
                Match around shared interests
              </h2>
              <p className="text-sm text-[#9299AC] mt-1">
                Pick interests and a conversation topic for focused dialogue.
              </p>
            </div>

            <div>
              <span className="block text-xs font-medium text-[#9299AC] mb-2">
                Select Interests
              </span>
              <div className="flex flex-wrap gap-2">
                {INTEREST_OPTIONS.map((tag) => {
                  const active = selectedInterests.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleInterest(tag)}
                      className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer ${
                        active
                          ? 'bg-[#36B9E9]/15 border-[#36B9E9] text-[#F5F6FA]'
                          : 'bg-[#111522] border-white/[0.07] text-[#9299AC] hover:text-[#F5F6FA]'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="lobby-topic"
                  className="block text-xs font-medium text-[#9299AC] mb-1.5"
                >
                  Conversation Topic
                </label>
                <input
                  id="lobby-topic"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-[#0B0D14] border border-white/10 text-xs text-[#F5F6FA] focus:outline-none focus:border-[#36B9E9]"
                />
              </div>
              <div>
                <label
                  htmlFor="lobby-aud"
                  className="block text-xs font-medium text-[#9299AC] mb-1.5"
                >
                  Preferred Audience
                </label>
                <select
                  id="lobby-aud"
                  value={interestAudience}
                  onChange={(e) =>
                    setInterestAudience(e.target.value as AudiencePreference)
                  }
                  className="w-full h-11 px-3 rounded-xl bg-[#0B0D14] border border-white/10 text-xs text-[#F5F6FA]"
                >
                  <option value="Anyone">Anyone</option>
                  <option value="Students">Students</option>
                  <option value="Professionals">Professionals</option>
                </select>
              </div>
            </div>
          </div>

          <Button
            variant="secondary"
            size="lg"
            className="w-full mt-6"
            disabled={!canStartSelectedCall}
            onClick={() => startMatching('interest')}
          >
            <RefreshCw className="h-4 w-4" /> Start Matching ({MODE_LABELS[conversationMode]})
          </Button>
        </Card>
      </div>
    </div>
  );
};
