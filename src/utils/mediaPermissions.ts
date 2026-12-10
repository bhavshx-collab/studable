/**
 * Studable — Shared browser media permission & device acquisition helpers.
 *
 * Used by both MediaPreview and useWebRTC so permission checks,
 * OverconstrainedError fallbacks, and user-facing recovery guidance stay consistent.
 */

import type { ConversationMode } from '../types/domain';

export type MediaPermissionErrorKind =
  | 'insecure_context'
  | 'unsupported'
  | 'blocked'
  | 'denied'
  | 'not_found'
  | 'in_use'
  | 'unknown';

export interface MediaErrorDetails {
  kind: MediaPermissionErrorKind;
  title: string;
  message: string;
  guidance: string[];
  hasAudioDevice?: boolean;
  hasVideoDevice?: boolean;
}

export interface BrowserPermissionStates {
  microphone?: PermissionState;
  camera?: PermissionState;
}

/** Query Permissions API safely (some browsers omit camera/microphone names). */
export async function queryMediaPermissionStates(
  mode: ConversationMode
): Promise<BrowserPermissionStates> {
  const result: BrowserPermissionStates = {};
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return result;
  }

  try {
    const mic = await navigator.permissions.query({
      name: 'microphone' as PermissionName,
    });
    result.microphone = mic.state;
  } catch {
    // Safari / older Firefox throw TypeError for 'microphone'
  }

  if (mode === 'video_call') {
    try {
      const cam = await navigator.permissions.query({
        name: 'camera' as PermissionName,
      });
      result.camera = cam.state;
    } catch {
      // Safari / older Firefox throw TypeError for 'camera'
    }
  }

  return result;
}

/** Check whether browser environment can access getUserMedia (requires HTTPS or localhost). */
export function checkMediaSupport(): { ok: true } | { ok: false; details: MediaErrorDetails } {
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return {
      ok: false,
      details: {
        kind: 'insecure_context',
        title: 'HTTPS Required for Camera & Microphone',
        message: 'Browsers block camera and microphone access on non-HTTPS origins.',
        guidance: [
          'Open BeyondPeer over https:// (Vercel production) or http://localhost during local development.',
          'Avoid LAN IP addresses such as http://192.168.x.x or http://0.0.0.0.',
        ],
      },
    };
  }

  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      ok: false,
      details: {
        kind: 'unsupported',
        title: 'Media Devices Unsupported',
        message: 'Your browser does not expose camera or microphone streaming APIs.',
        guidance: [
          'Use a current version of Chrome, Edge, Firefox, or Safari over HTTPS.',
          'Ensure browser privacy extensions are not disabling navigator.mediaDevices.',
        ],
      },
    };
  }

  return { ok: true };
}

/**
 * Request local MediaStream for audio_call or video_call.
 * Automatically falls back from ideal resolution/facing constraints to basic
 * { audio: true, video: true/false } if the hardware driver rejects constraints.
 */
export async function requestUserMediaForMode(
  mode: ConversationMode,
  facingMode: 'user' | 'environment' = 'user'
): Promise<MediaStream> {
  const support = checkMediaSupport();
  if (!support.ok) {
    const err = new Error(support.details.message);
    err.name = support.details.kind === 'insecure_context' ? 'SecurityError' : 'NotSupportedError';
    throw err;
  }

  const preferredConstraints: MediaStreamConstraints = {
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    video:
      mode === 'video_call'
        ? {
            width: { ideal: 1280 },
            height: { ideal: 720 },
            facingMode,
          }
        : false,
  };

  try {
    return await navigator.mediaDevices.getUserMedia(preferredConstraints);
  } catch (err) {
    const name = (err as Error)?.name;
    if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
      return navigator.mediaDevices.getUserMedia({
        audio: true,
        video: mode === 'video_call',
      });
    }
    throw err;
  }
}

/** Inspect connected media devices safely without leaking identifiers. */
async function probeAvailableDevices(): Promise<{
  hasAudioDevice?: boolean;
  hasVideoDevice?: boolean;
}> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return {};
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return {
      hasAudioDevice: devices.some((d) => d.kind === 'audioinput'),
      hasVideoDevice: devices.some((d) => d.kind === 'videoinput'),
    };
  } catch {
    return {};
  }
}

/** Convert a getUserMedia error into actionable UI state and recovery steps. */
export async function classifyMediaError(
  err: unknown,
  mode: ConversationMode
): Promise<MediaErrorDetails> {
  const support = checkMediaSupport();
  if (!support.ok) {
    return support.details;
  }

  const errorObj = err as { name?: string; message?: string } | undefined;
  const errName = errorObj?.name || 'Error';
  const errMsg = errorObj?.message || '';
  const deviceNeed = mode === 'video_call' ? 'camera and microphone' : 'microphone';

  if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError' || errName === 'SecurityError') {
    const permStates = await queryMediaPermissionStates(mode);
    const isBlocked =
      permStates.microphone === 'denied' ||
      (mode === 'video_call' && permStates.camera === 'denied');

    if (isBlocked) {
      return {
        kind: 'blocked',
        title: `${mode === 'video_call' ? 'Camera / Microphone' : 'Microphone'} Permission Blocked`,
        message: `Your browser has blocked ${deviceNeed} access for this site, so it will not re-prompt automatically.`,
        guidance: [
          'Click the lock or site-settings icon to the left of the address bar.',
          `Change ${mode === 'video_call' ? 'Camera and Microphone' : 'Microphone'} permission from "Block" to "Allow".`,
          'If already allowed in the browser, verify Windows/macOS Privacy settings permit browser access, then click Retry Device Access.',
        ],
      };
    }

    return {
      kind: 'denied',
      title: 'Permission Prompt Dismissed or Denied',
      message: `Access to your ${deviceNeed} was denied or closed before confirmation.`,
      guidance: [
        'Click "Retry Device Access" below and choose "Allow" when your browser asks.',
        'Also check OS Camera/Microphone privacy permissions if the prompt does not appear.',
      ],
    };
  }

  if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
    const probe = await probeAvailableDevices();
    const missingDesc =
      mode === 'video_call' && probe.hasAudioDevice && probe.hasVideoDevice === false
        ? 'No camera was detected, though a microphone is available.'
        : `No working ${deviceNeed} was detected on this device.`;

    return {
      kind: 'not_found',
      title: 'Media Device Not Found',
      message: missingDesc,
      guidance:
        mode === 'video_call' && probe.hasAudioDevice && probe.hasVideoDevice === false
          ? [
              'Connect or enable a webcam and click Retry Device Access.',
              'Or switch to Audio Call to use your microphone right away.',
            ]
          : [
              `Plug in or enable your ${deviceNeed} in system settings.`,
              'Click Retry Device Access once the device is connected.',
            ],
      hasAudioDevice: probe.hasAudioDevice,
      hasVideoDevice: probe.hasVideoDevice,
    };
  }

  if (errName === 'NotReadableError' || errName === 'TrackStartError' || errName === 'AbortError') {
    return {
      kind: 'in_use',
      title: 'Device Busy or Unavailable',
      message: `Your ${deviceNeed} could not be started because another app or browser tab may be using it.`,
      guidance: [
        'Close Zoom, Google Meet, OBS, or other tabs holding your camera/microphone.',
        'Click Retry Device Access to re-open the stream.',
      ],
    };
  }

  return {
    kind: 'unknown',
    title: 'Could Not Access Media Devices',
    message: errMsg || `Unable to initialize your ${deviceNeed}.`,
    guidance: [
      `Ensure your ${deviceNeed} is connected and allowed in browser site settings.`,
      'Click Retry Device Access to try again.',
    ],
  };
}
