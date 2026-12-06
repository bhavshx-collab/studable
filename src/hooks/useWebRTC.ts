/**
 * Studable — useWebRTC hook (Phase 11).
 *
 * Manages the RTCPeerConnection lifecycle for peer-to-peer audio and video calls:
 *   - Acquires local media only after explicit startCall()
 *   - Buffers incoming trickle ICE candidates until remoteDescription is set
 *   - Waits for mutual peer readiness (`waiting_for_peer === false`) before creating offer
 *   - Supports microphone mute, camera toggle, mobile camera flip, and full cleanup
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SignalingService } from '../services/signalingService.ts';
import { getIceServers } from '../services/webrtcApi.ts';
import type { ConversationMode } from '../types/domain';
import {
  classifyMediaError,
  requestUserMediaForMode,
} from '../utils/mediaPermissions';
import {
  EMPTY_MEDIA_DIAGNOSTICS,
  parseWebRTCStats,
  type WebRTCMediaDiagnostics,
} from '../utils/webrtcStats';

export type CallMode = ConversationMode;

export type WebRTCConnectionState =
  | 'idle'
  | 'initializing'
  | 'waiting_for_peer'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'failed'
  | 'ended';

export interface UseWebRTCOptions {
  conversationId: string | null;
  mode: CallMode;
  relayOnly?: boolean;
  signalingService: SignalingService;
  onRemoteStream?: (stream: MediaStream) => void;
  onStateChange?: (state: WebRTCConnectionState) => void;
  onCallEnded?: (reason?: string) => void;
}

export interface UseWebRTCReturn {
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  remoteTrackTick: number;
  connectionState: WebRTCConnectionState;
  mediaStats: WebRTCMediaDiagnostics;
  isMuted: boolean;
  isCameraOff: boolean;
  hasMultipleCameras: boolean;
  toggleMute: () => void;
  toggleCamera: () => void;
  switchCamera: () => Promise<void>;
  hangup: () => void;
  startCall: () => Promise<void>;
  permissionError: string | null;
}

export function useWebRTC({
  conversationId,
  mode,
  relayOnly = false,
  signalingService,
  onRemoteStream,
  onStateChange,
  onCallEnded,
}: UseWebRTCOptions): UseWebRTCReturn {
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [remoteTrackTick, setRemoteTrackTick] = useState(0);
  const [connectionState, setConnectionState] = useState<WebRTCConnectionState>('idle');
  const [mediaStats, setMediaStats] = useState<WebRTCMediaDiagnostics>(EMPTY_MEDIA_DIAGNOSTICS);
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const isOffererRef = useRef(false);
  const facingModeRef = useRef<'user' | 'environment'>('user');
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const disconnectGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statsIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedOfferRef = useRef(false);
  const iceRestartAttemptedRef = useRef(false);

  const onRemoteStreamRef = useRef(onRemoteStream);
  onRemoteStreamRef.current = onRemoteStream;
  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;
  const onCallEndedRef = useRef(onCallEnded);
  onCallEndedRef.current = onCallEnded;

  const setState = useCallback((next: WebRTCConnectionState) => {
    setConnectionState(next);
    onStateChangeRef.current?.(next);
  }, []);

  const releaseAllResources = useCallback(() => {
    if (disconnectGraceTimerRef.current) {
      clearTimeout(disconnectGraceTimerRef.current);
      disconnectGraceTimerRef.current = null;
    }
    if (statsIntervalRef.current) {
      clearInterval(statsIntervalRef.current);
      statsIntervalRef.current = null;
    }
    localStreamRef.current?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        /* ignore */
      }
    });
    localStreamRef.current = null;
    remoteStreamRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
    setRemoteTrackTick(0);
    setMediaStats(EMPTY_MEDIA_DIAGNOSTICS);

    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.oniceconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        /* ignore */
      }
      pcRef.current = null;
    }
    pendingIceRef.current = [];
    startedOfferRef.current = false;
    iceRestartAttemptedRef.current = false;
  }, []);

  const flushPendingIceCandidates = useCallback(async (pc: RTCPeerConnection) => {
    if (!pc.remoteDescription) return;
    const queued = pendingIceRef.current.splice(0);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore stale candidate after state change
      }
    }
  }, []);

  const getLocalMedia = useCallback(async (): Promise<MediaStream | null> => {
    if (mode === 'text_chat') return null;
    try {
      const stream = await requestUserMediaForMode(mode, facingModeRef.current);

      if (mode === 'video_call' && navigator.mediaDevices?.enumerateDevices) {
        navigator.mediaDevices
          .enumerateDevices()
          .then((devices) => {
            const videoInputs = devices.filter((d) => d.kind === 'videoinput');
            setHasMultipleCameras(videoInputs.length > 1);
          })
          .catch(() => {});
      }

      return stream;
    } catch (err) {
      const details = await classifyMediaError(err, mode);
      setPermissionError(`${details.title}: ${details.message}`);
      return null;
    }
  }, [mode]);

  const createPeerConnection = useCallback(
    async (stream: MediaStream | null): Promise<RTCPeerConnection> => {
      let iceConfig: RTCConfiguration;
      try {
        iceConfig = await getIceServers(relayOnly);
      } catch {
        iceConfig = {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
          ],
          iceCandidatePoolSize: 10,
        };
      }

      const pc = new RTCPeerConnection({
        ...iceConfig,
        iceCandidatePoolSize: iceConfig.iceCandidatePoolSize ?? 10,
      });

      if (stream) {
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      }

      // Ensure receive transceivers exist explicitly on iOS Safari / Android Chrome
      const transceivers = typeof pc.getTransceivers === 'function' ? pc.getTransceivers() : [];
      if (mode !== 'text_chat' && !transceivers.some((t) => t.sender?.track?.kind === 'audio' || t.receiver?.track?.kind === 'audio')) {
        pc.addTransceiver('audio', { direction: 'sendrecv' });
      }
      if (mode === 'video_call' && !transceivers.some((t) => t.sender?.track?.kind === 'video' || t.receiver?.track?.kind === 'video')) {
        pc.addTransceiver('video', { direction: 'sendrecv' });
      }

      const remote = new MediaStream();
      remoteStreamRef.current = remote;
      pc.ontrack = (ev) => {
        const stableRemote = remoteStreamRef.current || remote;
        const incomingTracks: MediaStreamTrack[] = [];
        if (ev.streams && ev.streams[0]) {
          incomingTracks.push(...ev.streams[0].getTracks());
        }
        if (ev.track && !incomingTracks.some((t) => t.id === ev.track.id)) {
          incomingTracks.push(ev.track);
        }

        for (const track of incomingTracks) {
          if (!stableRemote.getTracks().some((existing) => existing.id === track.id)) {
            stableRemote.addTrack(track);
          }
          track.onunmute = () => {
            setRemoteTrackTick((n) => n + 1);
          };
          track.onended = () => {
            setRemoteTrackTick((n) => n + 1);
          };
        }

        // Keep ONE stable MediaStream instance so mobile play() isn't aborted when 2nd track arrives
        setRemoteStream(stableRemote);
        setRemoteTrackTick((n) => n + 1);
        onRemoteStreamRef.current?.(stableRemote);
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate && conversationId) {
          signalingService.sendIceCandidate(conversationId, ev.candidate.toJSON());
        }
      };

      const handleTransportState = (st: RTCPeerConnectionState | RTCIceConnectionState) => {
        if (st === 'connected' || st === 'completed') {
          iceRestartAttemptedRef.current = false;
          if (disconnectGraceTimerRef.current) {
            clearTimeout(disconnectGraceTimerRef.current);
            disconnectGraceTimerRef.current = null;
          }
          setState('connected');
        } else if (st === 'connecting' || st === 'checking') {
          setState('connecting');
        } else if (st === 'disconnected') {
          setState('reconnecting');
          if (!disconnectGraceTimerRef.current) {
            disconnectGraceTimerRef.current = setTimeout(() => {
              if (
                pcRef.current &&
                pcRef.current.connectionState !== 'connected' &&
                pcRef.current.iceConnectionState !== 'connected' &&
                pcRef.current.iceConnectionState !== 'completed'
              ) {
                setState('failed');
              }
            }, 8000);
          }
        } else if (st === 'failed') {
          if (
            isOffererRef.current &&
            !iceRestartAttemptedRef.current &&
            conversationId &&
            typeof pc.restartIce === 'function'
          ) {
            iceRestartAttemptedRef.current = true;
            setState('reconnecting');
            try {
              pc.restartIce();
              void pc
                .createOffer({ iceRestart: true })
                .then((offer) => pc.setLocalDescription(offer).then(() => offer))
                .then((offer) => signalingService.sendOffer(conversationId, offer))
                .catch(() => setState('failed'));
              return;
            } catch {
              // Fall through to failed state
            }
          }
          setState('failed');
        } else if (st === 'closed') {
          setState('ended');
        }
      };

      pc.onconnectionstatechange = () => handleTransportState(pc.connectionState);
      pc.oniceconnectionstatechange = () => handleTransportState(pc.iceConnectionState);

      if (statsIntervalRef.current) clearInterval(statsIntervalRef.current);
      statsIntervalRef.current = setInterval(async () => {
        if (!pcRef.current || pcRef.current.connectionState === 'closed') return;
        try {
          const report = await pcRef.current.getStats();
          setMediaStats(parseWebRTCStats(report));
        } catch {
          // Ignore transient stats errors
        }
      }, 1500);

      return pc;
    },
    [conversationId, mode, relayOnly, signalingService, setState]
  );

  const hangup = useCallback(() => {
    if (conversationId) {
      signalingService.sendCallEnded(conversationId);
    }
    releaseAllResources();
    setState('ended');
  }, [conversationId, releaseAllResources, setState, signalingService]);

  const startCall = useCallback(async () => {
    if (!conversationId) return;
    releaseAllResources();
    setState('initializing');
    setPermissionError(null);
    setIsMuted(false);
    setIsCameraOff(false);

    const stream = await getLocalMedia();
    if (mode !== 'text_chat' && !stream) {
      setState('failed');
      return;
    }

    localStreamRef.current = stream;
    setLocalStream(stream);

    const pc = await createPeerConnection(stream);
    pcRef.current = pc;

    // Ensure signaling WebSocket is open before sending mutual-readiness announcement
    if (!signalingService.isConnected) {
      const ok = await signalingService.connect();
      if (!ok) {
        releaseAllResources();
        setPermissionError('Could not connect to real-time call signaling server.');
        setState('failed');
        return;
      }
    }

    setState('waiting_for_peer');
    signalingService.sendReady(conversationId);
  }, [
    conversationId,
    createPeerConnection,
    getLocalMedia,
    mode,
    releaseAllResources,
    setState,
    signalingService,
  ]);

  useEffect(() => {
    if (!conversationId) return;

    const cleanups: Array<() => void> = [];

    const offReady = signalingService.on('signal.ready', async (msg) => {
      const payload = msg as {
        is_offerer?: boolean;
        waiting_for_peer?: boolean;
        conversation_id?: string;
      };
      if (payload.conversation_id !== conversationId) return;
      if (payload.waiting_for_peer) {
        setState('waiting_for_peer');
        return;
      }

      isOffererRef.current = Boolean(payload.is_offerer);
      setState('connecting');

      if (isOffererRef.current && pcRef.current && !startedOfferRef.current) {
        startedOfferRef.current = true;
        try {
          const offer = await pcRef.current.createOffer({
            offerToReceiveAudio: true,
            offerToReceiveVideo: mode === 'video_call',
          });
          await pcRef.current.setLocalDescription(offer);
          signalingService.sendOffer(conversationId, offer);
        } catch {
          startedOfferRef.current = false;
          setState('failed');
        }
      }
    });
    cleanups.push(offReady);

    const offOffer = signalingService.on('signal.offer', async (msg) => {
      const payload = msg as { sdp?: RTCSessionDescriptionInit; conversation_id?: string };
      const pc = pcRef.current;
      if (payload.conversation_id !== conversationId || !payload.sdp || !pc) return;
      try {
        setState('connecting');
        // Polite peer rollback prevents glare failure when both peers reconnect or offer together
        if (pc.signalingState !== 'stable') {
          if (isOffererRef.current) {
            return;
          }
          await Promise.all([
            pc.setLocalDescription({ type: 'rollback' }),
            pc.setRemoteDescription(new RTCSessionDescription(payload.sdp)),
          ]);
        } else {
          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        }
        await flushPendingIceCandidates(pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        signalingService.sendAnswer(conversationId, answer);
      } catch {
        setState('failed');
      }
    });
    cleanups.push(offOffer);

    const offAnswer = signalingService.on('signal.answer', async (msg) => {
      const payload = msg as { sdp?: RTCSessionDescriptionInit; conversation_id?: string };
      if (payload.conversation_id !== conversationId || !payload.sdp || !pcRef.current) return;
      try {
        await pcRef.current.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        await flushPendingIceCandidates(pcRef.current);
      } catch {
        setState('failed');
      }
    });
    cleanups.push(offAnswer);

    const offIce = signalingService.on('signal.ice_candidate', async (msg) => {
      const payload = msg as { candidate?: RTCIceCandidateInit; conversation_id?: string };
      if (payload.conversation_id !== conversationId || !payload.candidate || !pcRef.current) return;
      if (!pcRef.current.remoteDescription) {
        pendingIceRef.current.push(payload.candidate);
        return;
      }
      try {
        await pcRef.current.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch {
        // Ignore transient candidate errors
      }
    });
    cleanups.push(offIce);

    const offEnded = signalingService.on('signal.call_ended', (msg) => {
      const payload = msg as { conversation_id?: string; reason?: string };
      if (payload.conversation_id !== conversationId) return;
      releaseAllResources();
      setState('ended');
      onCallEndedRef.current?.(payload.reason);
    });
    cleanups.push(offEnded);

    const offDeclined = signalingService.on('signal.call_declined', (msg) => {
      const payload = msg as { conversation_id?: string };
      if (payload.conversation_id !== conversationId) return;
      releaseAllResources();
      setState('ended');
      onCallEndedRef.current?.('declined');
    });
    cleanups.push(offDeclined);

    const offReconnect = signalingService.onConnectionChange((connected) => {
      if (
        connected &&
        pcRef.current &&
        pcRef.current.connectionState !== 'connected' &&
        pcRef.current.connectionState !== 'closed'
      ) {
        signalingService.sendReady(conversationId);
      }
    });
    cleanups.push(offReconnect);

    return () => {
      cleanups.forEach((c) => c());
    };
  }, [
    conversationId,
    flushPendingIceCandidates,
    mode,
    releaseAllResources,
    setState,
    signalingService,
  ]);

  useEffect(() => {
    return () => {
      releaseAllResources();
    };
  }, [releaseAllResources]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !isMuted;
    stream.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
  }, [isMuted]);

  const toggleCamera = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextOff = !isCameraOff;
    stream.getVideoTracks().forEach((t) => {
      t.enabled = !nextOff;
    });
    setIsCameraOff(nextOff);
  }, [isCameraOff]);

  const switchCamera = useCallback(async () => {
    if (mode !== 'video_call' || !navigator.mediaDevices?.getUserMedia) return;
    const prevFacing = facingModeRef.current;
    const nextFacing = prevFacing === 'user' ? 'environment' : 'user';

    const stream = localStreamRef.current;
    if (!stream || !pcRef.current) return;

    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { exact: nextFacing } },
        audio: false,
      });
      const newVideoTrack = newStream.getVideoTracks()[0];
      if (!newVideoTrack) return;

      newVideoTrack.enabled = !isCameraOff;
      const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(newVideoTrack);
      }

      const oldTrack = stream.getVideoTracks()[0];
      if (oldTrack) {
        stream.removeTrack(oldTrack);
        oldTrack.stop();
      }
      stream.addTrack(newVideoTrack);
      facingModeRef.current = nextFacing;
      setLocalStream(new MediaStream(stream.getTracks()));
    } catch {
      // Desktops / single-camera devices can reject exact environment facingMode; ignore cleanly
      facingModeRef.current = prevFacing;
    }
  }, [isCameraOff, mode]);

  return {
    localStream,
    remoteStream,
    remoteTrackTick,
    connectionState,
    mediaStats,
    isMuted,
    isCameraOff,
    hasMultipleCameras,
    toggleMute,
    toggleCamera,
    switchCamera,
    hangup,
    startCall,
    permissionError,
  };
}
