/**
 * WebRTC media diagnostics & mobile in-call viewport/chat sizing helpers.
 */

export interface WebRTCMediaDiagnostics {
  audioBytesReceived: number;
  videoBytesReceived: number;
  audioPacketsReceived: number;
  videoPacketsReceived: number;
  framesDecoded: number;
  iceCandidatePairState: string | null;
  localCandidateType: string | null;
  remoteCandidateType: string | null;
  hasIncomingAudio: boolean;
  hasIncomingVideo: boolean;
  hasIncomingMedia: boolean;
}

export const EMPTY_MEDIA_DIAGNOSTICS: WebRTCMediaDiagnostics = {
  audioBytesReceived: 0,
  videoBytesReceived: 0,
  audioPacketsReceived: 0,
  videoPacketsReceived: 0,
  framesDecoded: 0,
  iceCandidatePairState: null,
  localCandidateType: null,
  remoteCandidateType: null,
  hasIncomingAudio: false,
  hasIncomingVideo: false,
  hasIncomingMedia: false,
};

export interface StatsEntryLike {
  type?: string;
  id?: string;
  kind?: string;
  mediaType?: string;
  bytesReceived?: number;
  packetsReceived?: number;
  framesDecoded?: number;
  nominated?: boolean;
  state?: string;
  localCandidateId?: string;
  remoteCandidateId?: string;
  candidateType?: string;
}

/**
 * Parse RTCStatsReport (or iterable stats entries) into structured diagnostics
 * distinguishing incoming RTP delivery from local browser playback blocks.
 */
export function parseWebRTCStats(
  statsIterable: Iterable<StatsEntryLike> | { values(): Iterable<StatsEntryLike> }
): WebRTCMediaDiagnostics {
  const entries = Array.isArray(statsIterable)
    ? statsIterable
    : typeof (statsIterable as { values?: () => Iterable<StatsEntryLike> }).values === 'function'
    ? Array.from((statsIterable as { values: () => Iterable<StatsEntryLike> }).values())
    : Array.from(statsIterable as Iterable<StatsEntryLike>);

  const byId = new Map<string, StatsEntryLike>();
  for (const entry of entries) {
    if (entry.id) byId.set(entry.id, entry);
  }

  let audioBytes = 0;
  let videoBytes = 0;
  let audioPackets = 0;
  let videoPackets = 0;
  let framesDecoded = 0;
  let iceCandidatePairState: string | null = null;
  let localCandidateType: string | null = null;
  let remoteCandidateType: string | null = null;

  for (const s of entries) {
    if (s.type === 'inbound-rtp') {
      const kind = s.kind || s.mediaType;
      const bytes = Number(s.bytesReceived || 0);
      const packets = Number(s.packetsReceived || 0);
      if (kind === 'audio') {
        audioBytes += bytes;
        audioPackets += packets;
      } else if (kind === 'video') {
        videoBytes += bytes;
        videoPackets += packets;
        framesDecoded += Number(s.framesDecoded || 0);
      }
    } else if (s.type === 'candidate-pair' && (s.nominated || s.state === 'succeeded')) {
      if (!iceCandidatePairState || s.nominated) {
        iceCandidatePairState = s.state || 'succeeded';
        if (s.localCandidateId) {
          localCandidateType = byId.get(s.localCandidateId)?.candidateType || localCandidateType;
        }
        if (s.remoteCandidateId) {
          remoteCandidateType = byId.get(s.remoteCandidateId)?.candidateType || remoteCandidateType;
        }
      }
    }
  }

  const hasIncomingAudio = audioBytes > 0 || audioPackets > 0;
  const hasIncomingVideo = videoBytes > 0 || videoPackets > 0 || framesDecoded > 0;

  return {
    audioBytesReceived: audioBytes,
    videoBytesReceived: videoBytes,
    audioPacketsReceived: audioPackets,
    videoPacketsReceived: videoPackets,
    framesDecoded,
    iceCandidatePairState,
    localCandidateType,
    remoteCandidateType,
    hasIncomingAudio,
    hasIncomingVideo,
    hasIncomingMedia: hasIncomingAudio || hasIncomingVideo,
  };
}

export type MediaPlaybackDiagnosis =
  | 'playback_blocked'
  | 'no_incoming_media'
  | 'receiving';

export function diagnoseMediaPlayback(
  diag: WebRTCMediaDiagnostics,
  isElementPaused: boolean,
  hasRemoteTracks: boolean
): MediaPlaybackDiagnosis {
  if (isElementPaused && (diag.hasIncomingMedia || hasRemoteTracks)) {
    return 'playback_blocked';
  }
  if (!diag.hasIncomingMedia && !hasRemoteTracks) {
    return 'no_incoming_media';
  }
  return 'receiving';
}

/**
 * Compute bounded mobile in-call chat bottom-sheet height (approx 38–44% of stage)
 * while guaranteeing remote video/audio stage remains visible even with keyboard open.
 */
export function computeMobileChatHeightPx(
  viewportHeight: number,
  chromeHeight = 124,
  minMediaStagePx = 148
): number {
  const available = Math.max(0, viewportHeight - chromeHeight);
  if (available <= minMediaStagePx + 110) {
    return Math.max(110, available - minMediaStagePx);
  }
  const target = Math.round(available * 0.41);
  const maxAllowed = Math.max(120, available - minMediaStagePx);
  return Math.max(140, Math.min(target, maxAllowed));
}
