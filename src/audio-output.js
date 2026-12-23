export function supportsAudioOutputSelection(targetCtx = null) {
  if (targetCtx) return typeof targetCtx.setSinkId === 'function';
  const AudioCtor = typeof window !== 'undefined' ? window.AudioContext : globalThis.AudioContext;
  return typeof AudioCtor === 'function' && typeof AudioCtor.prototype?.setSinkId === 'function';
}

export async function applyAudioOutputDevice(targetCtx, deviceId) {
  if (!targetCtx || typeof targetCtx.setSinkId !== 'function') {
    return { supported: false, deviceId: '', fallback: false };
  }
  const nextDeviceId = typeof deviceId === 'string' ? deviceId : '';
  try {
    await targetCtx.setSinkId(nextDeviceId);
    return { supported: true, deviceId: nextDeviceId, fallback: false };
  } catch (error) {
    if (nextDeviceId) {
      try {
        await targetCtx.setSinkId('');
      } catch {
        // Ignore fallback errors when default sink cannot be set explicitly.
      }
      return {
        supported: true,
        deviceId: '',
        fallback: true,
        errorName: error?.name ?? 'Error',
      };
    }
    return {
      supported: true,
      deviceId: '',
      fallback: false,
      errorName: error?.name ?? 'Error',
    };
  }
}
