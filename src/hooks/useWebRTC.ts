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
  connectionState: WebRTCConnectionState;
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
  const [connectionState, setConnectionState] = useState<WebRTCConnectionState>('idle');
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false);
  const [permissionError, setPermissionError] = useState<string | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const isOffererRef = useRef(false);
  const facingModeRef = useRef<'user' | 'environment'>('user');
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const disconnectGraceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedOfferRef = useRef(false);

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
    localStreamRef.current?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        /* ignore */
      }
    });
    localStreamRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);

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
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setPermissionError('Your browser does not support live camera/microphone streaming.');
      return null;
    }
    try {
      const constraints: MediaStreamConstraints = {
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video:
          mode === 'video_call'
            ? { facingMode: facingModeRef.current, width: { ideal: 1280 }, height: { ideal: 720 } }
            : false,
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);

      if (mode === 'video_call' && navigator.mediaDevices.enumerateDevices) {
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
      const e = err as Error;
      if (e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError') {
        setPermissionError('Camera/microphone permission was denied. Enable permissions in browser settings to join calls.');
      } else if (e.name === 'NotFoundError' || e.name === 'DevicesNotFoundError') {
        setPermissionError('No camera or microphone was detected on this device.');
      } else {
        setPermissionError(`Could not access media devices: ${e.message}`);
      }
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

      const pc = new RTCPeerConnection(iceConfig);

      if (stream) {
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      }

      const remote = new MediaStream();
      pc.ontrack = (ev) => {
        if (ev.streams[0]) {
          ev.streams[0].getTracks().forEach((t) => {
            if (!remote.getTracks().some((existing) => existing.id === t.id)) {
              remote.addTrack(t);
            }
          });
        } else if (ev.track) {
          if (!remote.getTracks().some((existing) => existing.id === ev.track.id)) {
            remote.addTrack(ev.track);
          }
        }
        setRemoteStream(new MediaStream(remote.getTracks()));
        onRemoteStreamRef.current?.(remote);
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate && conversationId) {
          signalingService.sendIceCandidate(conversationId, ev.candidate.toJSON());
        }
      };

      pc.onconnectionstatechange = () => {
        const st = pc.connectionState;
        if (st === 'connected') {
          if (disconnectGraceTimerRef.current) {
            clearTimeout(disconnectGraceTimerRef.current);
            disconnectGraceTimerRef.current = null;
          }
          setState('connected');
        } else if (st === 'connecting') {
          setState('connecting');
        } else if (st === 'disconnected') {
          setState('reconnecting');
          if (!disconnectGraceTimerRef.current) {
            disconnectGraceTimerRef.current = setTimeout(() => {
              if (pcRef.current && pcRef.current.connectionState !== 'connected') {
                setState('failed');
              }
            }, 6000);
          }
        } else if (st === 'failed') {
          setState('failed');
        } else if (st === 'closed') {
          setState('ended');
        }
      };

      return pc;
    },
    [conversationId, relayOnly, signalingService, setState]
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
      if (payload.conversation_id !== conversationId || !payload.sdp || !pcRef.current) return;
      try {
        setState('connecting');
        await pcRef.current.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        await flushPendingIceCandidates(pcRef.current);
        const answer = await pcRef.current.createAnswer();
        await pcRef.current.setLocalDescription(answer);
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
  };
}
