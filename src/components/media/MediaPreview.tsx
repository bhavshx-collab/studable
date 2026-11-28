/**
 * Studable — MediaPreview component (Phase 11).
 *
 * Pre-queue camera & microphone check shown before joining Audio Call or
 * Video Call matching queues. Releases all tracks & AudioContext resources
 * immediately when unmounted or switched back to Text Chat.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Camera, CheckCircle2, Mic, RefreshCw } from 'lucide-react';
import type { ConversationMode } from '../../types/domain';
import { Button } from '../ui/Button';

interface MediaPreviewProps {
  mode: ConversationMode;
  onReady: (ready: boolean) => void;
  onError: (err: string | null) => void;
}

export const MediaPreview: React.FC<MediaPreviewProps> = ({ mode, onReady, onError }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number>(0);

  const [micLevel, setMicLevel] = useState(0);
  const [status, setStatus] = useState<'requesting' | 'granted' | 'denied'>('requesting');
  const [errorMsg, setErrorMsg] = useState('');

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
  }, []);

  const acquireMedia = useCallback(async () => {
    cleanupMedia();
    setStatus('requesting');
    setErrorMsg('');
    onReadyRef.current(false);
    onErrorRef.current(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      const msg = 'Live media preview is unsupported in this browser or non-HTTPS context.';
      setErrorMsg(msg);
      setStatus('denied');
      onErrorRef.current(msg);
      return;
    }

    try {
      const constraints: MediaStreamConstraints = {
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
        },
        video:
          mode === 'video_call'
            ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }
            : false,
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;

      if (videoRef.current && mode === 'video_call') {
        videoRef.current.srcObject = stream;
      }

      try {
        const AudioContextCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioContextCtor) {
          const audioCtx = new AudioContextCtor();
          audioCtxRef.current = audioCtx;
          const source = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);

          const data = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            analyser.getByteFrequencyData(data);
            const avg = data.reduce((a, b) => a + b, 0) / Math.max(data.length, 1);
            setMicLevel(Math.min(100, Math.round(avg * 2.5)));
            animFrameRef.current = requestAnimationFrame(tick);
          };
          animFrameRef.current = requestAnimationFrame(tick);
        }
      } catch {
        // Level meter optional if WebAudio suspended
      }

      setStatus('granted');
      onReadyRef.current(true);
    } catch (err) {
      const e = err as Error;
      let msg = 'Could not access your camera or microphone.';
      if (e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError') {
        msg = 'Permission denied. Allow microphone' + (mode === 'video_call' ? ' and camera' : '') + ' access in your browser address bar, then retry.';
      } else if (e.name === 'NotFoundError' || e.name === 'DevicesNotFoundError') {
        msg = 'No ' + (mode === 'video_call' ? 'camera or microphone' : 'microphone') + ' was found on this device.';
      } else {
        msg = `Device error: ${e.message}`;
      }
      setErrorMsg(msg);
      setStatus('denied');
      onErrorRef.current(msg);
    }
  }, [cleanupMedia, mode]);

  useEffect(() => {
    if (mode === 'text_chat') {
      cleanupMedia();
      onReadyRef.current(true);
      onErrorRef.current(null);
      return;
    }
    void acquireMedia();
    return () => {
      cleanupMedia();
    };
  }, [mode, acquireMedia, cleanupMedia]);

  if (mode === 'text_chat') return null;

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

      {mode === 'video_call' && (
        <div className="relative w-full max-w-sm mx-auto rounded-xl overflow-hidden bg-[#0B0D14] border border-white/[0.08] aspect-video flex items-center justify-center">
          {status === 'requesting' && (
            <p className="text-xs text-[#9299AC]">Requesting camera permission…</p>
          )}
          {status === 'denied' && (
            <div className="p-4 text-center space-y-2">
              <AlertCircle className="h-6 w-6 text-[#F16C79] mx-auto" />
              <p className="text-xs text-[#F5B4B4] leading-relaxed">{errorMsg}</p>
            </div>
          )}
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            className={`w-full h-full object-cover scale-x-[-1] ${status === 'granted' ? 'block' : 'hidden'}`}
          />
        </div>
      )}

      {mode === 'audio_call' && status === 'requesting' && (
        <p className="text-xs text-[#9299AC]">Requesting microphone access…</p>
      )}
      {mode === 'audio_call' && status === 'denied' && (
        <div className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F16C79]/10 border border-[#F16C79]/30">
          <AlertCircle className="h-4 w-4 text-[#F16C79] shrink-0 mt-0.5" />
          <p className="text-xs text-[#F5B4B4] leading-relaxed">{errorMsg}</p>
        </div>
      )}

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
        <div className="flex justify-center">
          <Button size="sm" variant="outline" onClick={() => void acquireMedia()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Retry Device Access
          </Button>
        </div>
      )}
    </div>
  );
};

export default MediaPreview;
