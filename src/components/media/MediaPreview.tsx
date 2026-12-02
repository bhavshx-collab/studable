import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Mic,
  MicOff,
  RefreshCw,
} from 'lucide-react';
import { Button } from '../ui/Button';
import type { ConversationMode } from '../../types/domain';
import {
  classifyMediaError,
  MediaErrorDetails,
  requestUserMediaForMode,
} from '../../utils/mediaPermissions';

interface MediaPreviewProps {
  mode: ConversationMode;
  onReadyChange: (ready: boolean) => void;
  onSwitchToText?: () => void;
  onSwitchToAudio?: () => void;
}

export const MediaPreview: React.FC<MediaPreviewProps> = ({
  mode,
  onReadyChange,
  onSwitchToText,
  onSwitchToAudio,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

  const [checking, setChecking] = useState(false);
  const [ready, setReady] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [previewMuted, setPreviewMuted] = useState(false);
  const [errorDetails, setErrorDetails] = useState<MediaErrorDetails | null>(null);

  const stopPreview = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setReady(false);
    setMicLevel(0);
    onReadyChange(false);
  }, [onReadyChange]);

  const startPreview = useCallback(async () => {
    if (mode === 'text_chat') {
      stopPreview();
      setErrorDetails(null);
      onReadyChange(true);
      return;
    }

    stopPreview();
    setChecking(true);
    setErrorDetails(null);

    try {
      const stream = await requestUserMediaForMode(mode, 'user');
      streamRef.current = stream;

      if (mode === 'video_call' && videoRef.current) {
        videoRef.current.srcObject = stream;
      }

      // Live microphone meter
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx && stream.getAudioTracks().length > 0) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);

          const sample = () => {
            if (!streamRef.current) return;
            analyser.getByteFrequencyData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) sum += data[i];
            const avg = sum / data.length;
            setMicLevel(Math.min(100, Math.round((avg / 64) * 100)));
            rafRef.current = requestAnimationFrame(sample);
          };
          rafRef.current = requestAnimationFrame(sample);
        }
      } catch {
        // Optional mic level indicator; ignore WebAudio errors
      }

      setReady(true);
      setPreviewMuted(false);
      onReadyChange(true);
    } catch (err) {
      const classified = await classifyMediaError(err, mode);
      setErrorDetails(classified);
      setReady(false);
      onReadyChange(false);
    } finally {
      setChecking(false);
    }
  }, [mode, onReadyChange, stopPreview]);

  useEffect(() => {
    void startPreview();
    return () => {
      stopPreview();
    };
  }, [startPreview, stopPreview]);

  const togglePreviewMute = () => {
    if (!streamRef.current) return;
    const nextMuted = !previewMuted;
    streamRef.current.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setPreviewMuted(nextMuted);
  };

  if (mode === 'text_chat') return null;

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] overflow-hidden">
      <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
          {mode === 'video_call' ? (
            <Camera className="w-3.5 h-3.5 text-[var(--accent)]" />
          ) : (
            <Mic className="w-3.5 h-3.5 text-[var(--accent)]" />
          )}
          <span>Device check</span>
        </div>

        <div className="flex items-center gap-2 text-xs">
          {checking && (
            <span className="text-[var(--text-muted)]">Requesting permission...</span>
          )}
          {!checking && ready && (
            <span className="inline-flex items-center gap-1 text-[var(--success)] font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Ready
            </span>
          )}
          {!checking && errorDetails && (
            <span className="inline-flex items-center gap-1 text-[var(--danger)] font-medium">
              <AlertTriangle className="w-3.5 h-3.5" />
              Permission needed
            </span>
          )}
        </div>
      </div>

      {errorDetails ? (
        <div className="p-4 space-y-3">
          <div>
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              {errorDetails.title}
            </p>
            <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
              {errorDetails.message}
            </p>
          </div>

          <ul className="space-y-1 text-xs text-[var(--text-secondary)] bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-3">
            {errorDetails.guidance.map((step, i) => (
              <li key={i} className="leading-relaxed">
                {i + 1}. {step}
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => startPreview()}
            >
              Retry Device Access
            </Button>
            {mode === 'video_call' && onSwitchToAudio && errorDetails.hasAudioDevice && (
              <Button type="button" size="sm" variant="outline" onClick={onSwitchToAudio}>
                Use Audio Only
              </Button>
            )}
            {onSwitchToText && (
              <Button type="button" size="sm" variant="ghost" onClick={onSwitchToText}>
                Switch to Text Chat
              </Button>
            )}
          </div>
        </div>
      ) : mode === 'video_call' ? (
        <div className="p-3 space-y-2.5">
          <div className="relative aspect-video rounded-lg overflow-hidden bg-slate-950 border border-[var(--border-subtle)]">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover -scale-x-100"
            />
            {!ready && (
              <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-300">
                Initializing camera preview...
              </div>
            )}
            <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2">
              <div className="px-2 py-1 rounded-md bg-slate-950/75 text-white text-[11px] flex items-center gap-2">
                {previewMuted ? (
                  <MicOff className="w-3 h-3 text-rose-400" />
                ) : (
                  <Mic className="w-3 h-3 text-emerald-400" />
                )}
                <div className="w-16 h-1.5 rounded-full bg-white/20 overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-75"
                    style={{ width: `${previewMuted ? 0 : micLevel}%` }}
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={togglePreviewMute}
                className="px-2.5 py-1 rounded-md bg-slate-950/75 hover:bg-slate-900 text-white text-[11px] font-medium cursor-pointer"
              >
                {previewMuted ? 'Unmute test' : 'Mute test'}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="p-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={togglePreviewMute}
              aria-label={previewMuted ? 'Unmute mic preview' : 'Mute mic preview'}
              className="w-9 h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-center text-[var(--text-primary)] cursor-pointer shrink-0"
            >
              {previewMuted ? (
                <MicOff className="w-4 h-4 text-[var(--danger)]" />
              ) : (
                <Mic className="w-4 h-4 text-[var(--success)]" />
              )}
            </button>
            <div className="flex-1 min-w-0 space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--text-primary)]">
                  {previewMuted ? 'Microphone muted' : 'Microphone input level'}
                </span>
                <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                  {previewMuted ? '0%' : `${micLevel}%`}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                <div
                  className="h-full bg-[var(--accent)] transition-all duration-75"
                  style={{ width: `${previewMuted ? 0 : micLevel}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
