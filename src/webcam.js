import {
  WEBCAM_DEFAULT_FPS,
  WEBCAM_DEFAULT_HEIGHT,
  WEBCAM_DEFAULT_MAX_BITRATE_BPS,
  WEBCAM_DEFAULT_WIDTH,
  WEBCAM_LOW_BW_FPS,
  WEBCAM_LOW_BW_HEIGHT,
  WEBCAM_LOW_BW_MAX_BITRATE_BPS,
  WEBCAM_LOW_BW_WIDTH,
} from '../shared/webcam.js';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function getWebcamVideoProfile({ lowBandwidth = false } = {}) {
  if (lowBandwidth) {
    return {
      width: WEBCAM_LOW_BW_WIDTH,
      height: WEBCAM_LOW_BW_HEIGHT,
      frameRate: WEBCAM_LOW_BW_FPS,
      maxBitrateBps: WEBCAM_LOW_BW_MAX_BITRATE_BPS,
    };
  }
  return {
    width: WEBCAM_DEFAULT_WIDTH,
    height: WEBCAM_DEFAULT_HEIGHT,
    frameRate: WEBCAM_DEFAULT_FPS,
    maxBitrateBps: WEBCAM_DEFAULT_MAX_BITRATE_BPS,
  };
}

export function isWebcamSupported(
  win = typeof window !== 'undefined' ? window : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
) {
  const hostname = win?.location?.hostname ?? '';
  const isLoopback = LOOPBACK_HOSTS.has(hostname);
  const isSecure = Boolean(win?.isSecureContext) || isLoopback;
  if (!isSecure) {
    return { supported: false, reason: 'insecure' };
  }
  if (typeof nav?.mediaDevices?.getUserMedia !== 'function') {
    return { supported: false, reason: 'unsupported' };
  }
  return { supported: true, reason: 'ok' };
}

export function classifyWebcamError(error) {
  const name = error?.name ?? '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return 'denied';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'not_found';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return 'busy';
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return 'overconstrained';
  }
  return 'failed';
}

export async function listWebcamDevices({
  mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : null,
  t = (key) => key,
} = {}) {
  if (!mediaDevices?.enumerateDevices) return [];
  try {
    const devices = await mediaDevices.enumerateDevices();
    return devices
      .filter((device) => device?.kind === 'videoinput')
      .map((device, index) => ({
        deviceId: device.deviceId ?? '',
        label:
          device.label ||
          (device.deviceId === 'default'
            ? t('hud.defaultCamera')
            : t('hud.cameraNumbered', { index: index + 1 })),
      }));
  } catch {
    return [];
  }
}

export function buildWebcamConstraints({ deviceId = '', lowBandwidth = false } = {}) {
  const profile = getWebcamVideoProfile({ lowBandwidth });
  const video = {
    width: { ideal: profile.width, max: profile.width },
    height: { ideal: profile.height, max: profile.height },
    frameRate: { ideal: profile.frameRate, max: profile.frameRate },
    facingMode: 'user',
  };
  if (deviceId && deviceId !== 'default') {
    video.deviceId = { exact: deviceId };
    delete video.facingMode;
  }
  return { audio: false, video };
}

export async function openWebcamStream({
  deviceId = '',
  lowBandwidth = false,
  mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : null,
  win = typeof window !== 'undefined' ? window : null,
  nav = typeof navigator !== 'undefined' ? navigator : null,
} = {}) {
  const support = isWebcamSupported(win, mediaDevices ? { mediaDevices } : nav);
  if (!support.supported) {
    return { ok: false, reason: support.reason, stream: null, fellBack: false };
  }
  const devicesApi = mediaDevices ?? nav?.mediaDevices;
  const primary = buildWebcamConstraints({ deviceId, lowBandwidth });
  try {
    const stream = await devicesApi.getUserMedia(primary);
    return { ok: true, reason: 'ok', stream, fellBack: false };
  } catch (err) {
    const reason = classifyWebcamError(err);
    if (deviceId && (reason === 'overconstrained' || reason === 'not_found')) {
      try {
        const fallback = buildWebcamConstraints({ deviceId: '', lowBandwidth });
        const stream = await devicesApi.getUserMedia(fallback);
        return { ok: true, reason: 'ok', stream, fellBack: true };
      } catch (fallbackErr) {
        return {
          ok: false,
          reason: classifyWebcamError(fallbackErr),
          stream: null,
          fellBack: true,
        };
      }
    }
    return { ok: false, reason, stream: null, fellBack: false };
  }
}

export function stopWebcamStream(stream) {
  if (!stream) return;
  const tracks = typeof stream.getTracks === 'function' ? stream.getTracks() : [];
  for (const track of tracks) {
    try {
      track.onended = null;
      track.stop?.();
    } catch {
      // Ignore track stop errors.
    }
  }
}
