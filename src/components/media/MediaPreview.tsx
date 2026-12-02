/**
 * Studable — MediaPreview component (Phase 11).
 *
 * Pre-queue camera & microphone check shown before joining Audio Call or
 * Video Call matching queues. Handles permission state diagnostics,
 * insecure-context checks, device-busy/unavailable errors, Retry clicks,
 * and cleans up all hardware tracks & AudioContext resources on unmount.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Mic,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type { ConversationMode } from '../../types/domain';
import {
  classifyMediaError,
  MediaErrorDetails,
  requestUserMediaForMode,
} from '../../utils/mediaPermissions';
import { Button } from '../ui/Button';

interface MediaPreviewProps {
  mode: ConversationMode;
  onReady: (ready: boolean) => void;
  onError: (err: string | null) => void;
  onFallbackMode?: (nextMode: ConversationMode) => void;
}

export const MediaPreview: React.FC<MediaPreviewProps> = ({
  mode,
  onReady,
  onError,
  onFallbackMode,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number>(0);
  const requestIdRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);

  const [micLevel, setMicLevel] = useState(0);
  const [status, setStatus] = useState<'requesting' | 'granted' | 'denied'>('requesting');
  const [errorDetails, setErrorDetails] = useState<MediaErrorDetails | null>(null);

  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const cleanupMedia = useCallback(() => {
    cancelAnimationFrame(animFrameRef.current);
    animFrameRef.current = 0;

    streamRef.current?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        /* ignore */
      }
    });
    streamRef.current = null;

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }

    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      audioCtxRef.current.close().catch(() => {});
    }
    audioCtxRef.current = null;
    setMicLevel(0);
  }, []);

  const acquireMedia = useCallback(async () => {
    const currentReqId = ++requestIdRef.current;
    cleanupMedia();
    setStatus('requesting');
    setErrorDetails(null);
    onReadyRef.current(false);
    onErrorRef.current(null);

    try {
      const stream = await requestUserMediaForMode(mode, 'user');

      // Discard stream immediately if unmounted or superseded by a newer request
      if (!mountedRef.current || requestIdRef.current !== currentReqId) {
        stream.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {
            /* ignore */
          }
        });
        return;
      }

      streamRef.current = stream;

      if (videoRef.current && mode === 'video_call') {
        videoRef.current.srcObject = stream;
        void videoRef.current.play().catch(() => {});
      }

      try {
        const AudioContextCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioContextCtor) {
          const audioCtx = new AudioContextCtor();
          audioCtxRef.current = audioCtx;
          if (audioCtx.state === 'suspended') {
            void audioCtx.resume().catch(() => {});
          }
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);

          const data = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            if (!mountedRef.current || requestIdRef.current !== currentReqId) return;
            analyser.getByteFrequencyData(data);
            const avg = data.reduce((a, b) => a + b, 0) / Math.max(data.length, 1);
            setMicLevel(Math.min(100, Math.round(avg * 2.5)));
            animFrameRef.current = requestAnimationFrame(tick);
          };
          animFrameRef.current = requestAnimationFrame(tick);
        }
      } catch {
        // Level meter optional if WebAudio unavailable
      }

      setStatus('granted');
      onReadyRef.current(true);
    } catch (err) {
      if (!mountedRef.current || requestIdRef.current !== currentReqId) return;
      const details = await classifyMediaError(err, mode);
      if (!mountedRef.current || requestIdRef.current !== currentReqId) return;
      setErrorDetails(details);
      setStatus('denied');
      onErrorRef.current(details.message);
    }
  }, [cleanupMedia, mode]);

  useEffect(() => {
    mountedRef.current = true;
    if (mode === 'text_chat') {
      requestIdRef.current += 1;
      cleanupMedia();
      onReadyRef.current(true);
      onErrorRef.current(null);
      return;
    }
    void acquireMedia();
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      cleanupMedia();
    };
  }, [mode, acquireMedia, cleanupMedia]);

  if (mode === 'text_chat') return null;

  const renderErrorGuidance = () => {
    if (!errorDetails) return null;
    const isBlockedOrInsecure =
      errorDetails.kind === 'blocked' || errorDetails.kind === 'insecure_context';

    return (
      <div className="rounded-xl bg-[#7F1D1D]/25 border border-[#F16C79]/35 p-3.5 text-left space-y-2.5">
        <div className="flex items-start gap-2.5">
          {isBlockedOrInsecure ? (
            <ShieldAlert className="h-4 w-4 text-[#F16C79] shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="h-4 w-4 text-[#F16C79] shrink-0 mt-0.5" />
          )}
          <div className="space-y-1">
            <p className="text-xs font-semibold text-[#FEE2E2]">{errorDetails.title}</p>
            <p className="text-xs text-[#F5B4B4] leading-relaxed">{errorDetails.message}</p>
          </div>
        </div>

        {errorDetails.guidance.length > 0 && (
          <ul className="list-disc pl-5 space-y-1 text-[11px] text-[#E2E8F0]/85 leading-relaxed">
            {errorDetails.guidance.map((step, idx) => (
              <li key={idx}>{step}</li>
            ))}
          </ul>
        )}
      </div>
    );
  };

  return (
    <div className="rounded-2xl bg-[#111522] border border-white/[0.08] p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-[#F5F6FA]">
          {mode === 'video_call' ? (
            <Camera className="h-4 w-4 text-[#7667F7]" />
          ) : (
            <Mic className="h-4 w-4 text-[#36B9E9]" />
          )}
          <span>
            {mode === 'video_call'
              ? 'Camera & Microphone Pre-Call Check'
              : 'Microphone Pre-Call Check'}
          </span>
        </div>
        {status === 'granted' && (
          <span className="inline-flex items-center gap-1.5 text-xs text-[#30C48D] font-medium">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Ready
          </span>
        )}
      </div>

      {mode === 'video_call' && status !== 'denied' && (
        <div className="relative w-full max-w-sm mx-auto rounded-xl overflow-hidden bg-[#0B0D14] border border-white/[0.08] aspect-video flex items-center justify-center">
          {status === 'requesting' && (
            <p className="text-xs text-[#9299AC] px-4 text-center">
              Requesting camera and microphone permission…
            </p>
          )}
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className={`w-full h-full object-cover scale-x-[-1] ${
              status === 'granted' ? 'block' : 'hidden'
            }`}
          />
        </div>
      )}

      {mode === 'audio_call' && status === 'requesting' && (
        <p className="text-xs text-[#9299AC]">Requesting microphone permission…</p>
      )}

      {status === 'denied' && renderErrorGuidance()}

      {status === 'granted' && (
        <div className="flex items-center gap-3">
          <Mic className="h-4 w-4 text-[#9299AC] shrink-0" />
          <div className="flex-1 h-2 rounded-full bg-[#0B0D14] border border-white/[0.06] overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-75"
              style={{
                width: `${micLevel}%`,
                backgroundColor: micLevel > 70 ? '#30C48D' : '#7667F7',
              }}
            />
          </div>
          <span className="text-[11px] text-[#9299AC] tabular-nums w-12 text-right">
            Mic OK
          </span>
        </div>
      )}

      {status === 'denied' && (
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <Button
            type="button"
            size="sm"
            variant="primary"
            onClick={() => void acquireMedia()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry Device Access
          </Button>

          {mode === 'video_call' &&
            errorDetails?.kind === 'not_found' &&
            errorDetails.hasAudioDevice &&
            onFallbackMode && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => onFallbackMode('audio_call')}
              >
                <Mic className="h-3.5 w-3.5" />
                Switch to Audio Call
              </Button>
            )}

          {onFallbackMode && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onFallbackMode('text_chat')}
            >
              Use Text Chat Instead
            </Button>
          )}
        </div>
      )}
    </div>
  );
};

export default MediaPreview;
