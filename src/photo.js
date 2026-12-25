export {
  clampPhotoFov,
  clampPhotoZoom,
  formatPhotoZoom,
  fovToPhotoZoom,
  PHOTO_FOV_DEFAULT,
  PHOTO_FOV_MAX,
  PHOTO_FOV_MIN,
  PHOTO_ZOOM_DEFAULT,
  PHOTO_ZOOM_MAX,
  PHOTO_ZOOM_MIN,
  PHOTO_ZOOM_STEP,
  photoZoomToFov,
} from './camera-settings.js';

const PHOTO_TIMER_SECONDS = 3;

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatPhotoFilename(date = new Date()) {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const hours = pad2(date.getHours());
  const minutes = pad2(date.getMinutes());
  const seconds = pad2(date.getSeconds());
  return `coco-land-of-the-dead-${year}${month}${day}-${hours}${minutes}${seconds}.png`;
}

export function downloadPhotoBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function createPhotoCountdown({
  seconds = PHOTO_TIMER_SECONDS,
  intervalMs = 1000,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  let timerId = null;
  let remaining = 0;
  let running = false;
  let activeOnCancel = null;

  function clearPendingTimer() {
    if (timerId !== null) {
      clearTimer(timerId);
      timerId = null;
    }
  }

  return {
    isRunning() {
      return running;
    },
    getRemaining() {
      return remaining;
    },
    start({ onTick, onComplete, onCancel } = {}) {
      if (running) {
        this.cancel('restarted');
      }
      const totalSeconds = Math.max(1, Math.round(seconds));
      running = true;
      remaining = totalSeconds;
      activeOnCancel = onCancel ?? null;
      onTick?.(remaining);

      const step = () => {
        if (!running) return;
        remaining -= 1;
        if (remaining <= 0) {
          clearPendingTimer();
          running = false;
          remaining = 0;
          activeOnCancel = null;
          onComplete?.();
          return;
        }
        onTick?.(remaining);
        timerId = setTimer(step, intervalMs);
      };

      timerId = setTimer(step, intervalMs);
    },
    cancel(reason = 'cancelled') {
      if (!running) return false;
      clearPendingTimer();
      running = false;
      remaining = 0;
      const notifyCancel = activeOnCancel;
      activeOnCancel = null;
      notifyCancel?.(reason);
      return true;
    },
  };
}

export async function copyOrDownloadPhotoBlob(
  blob,
  {
    filename = formatPhotoFilename(new Date()),
    clipboard = globalThis.navigator?.clipboard,
    ClipboardItemCtor = globalThis.ClipboardItem,
    downloadBlob = null,
  } = {},
) {
  if (blob && typeof clipboard?.write === 'function' && typeof ClipboardItemCtor === 'function') {
    try {
      const item = new ClipboardItemCtor({ 'image/png': blob });
      await clipboard.write([item]);
      return { method: 'clipboard', filename };
    } catch {
      // Fall through to PNG download fallback.
    }
  }
  downloadBlob?.(blob, filename);
  return { method: 'download-fallback', filename };
}
