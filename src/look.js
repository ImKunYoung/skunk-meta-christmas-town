export function formatAimTransform(x, north, angle) {
  return `translate(${x.toFixed(2)} ${north.toFixed(2)}) rotate(${((-angle * 180) / Math.PI).toFixed(1)})`;
}

export function createLookController({
  getSelf,
  getWorld,
  world,
  hud,
  mapAim,
  onHeadingChanged,
} = {}) {
  const resolveWorld = getWorld ?? (() => world);
  let pendingDx = 0;
  let pendingDy = 0;
  let lastPitchText = '';
  let lastAimTransform = '';

  function syncPitch() {
    const activeWorld = resolveWorld();
    if (!activeWorld) return;
    const nextPitch = activeWorld.pitch.toFixed(3);
    if (nextPitch !== lastPitchText) {
      lastPitchText = nextPitch;
      hud.dataset.pitch = nextPitch;
    }
  }

  function syncAimMarker() {
    const self = getSelf();
    if (!self) return;
    const aimTransform = formatAimTransform(self.x, self.north, self.angle);
    if (aimTransform !== lastAimTransform) {
      lastAimTransform = aimTransform;
      mapAim.setAttribute('transform', aimTransform);
    }
  }

  function syncLook() {
    const self = getSelf();
    const activeWorld = resolveWorld();
    if (!self || !activeWorld) return;
    syncPitch();
    if (activeWorld.selfieOrbit) return;
    if (self.angle !== activeWorld.yaw) {
      self.angle = activeWorld.yaw;
      syncAimMarker();
      onHeadingChanged?.();
    }
  }

  function queuePointerLook(dx, dy) {
    if (!getSelf()) return;
    if (Number.isFinite(dx)) pendingDx += dx;
    if (Number.isFinite(dy)) pendingDy += dy;
  }

  function flushFrame({ yawDelta = 0, pitchDelta = 0 } = {}) {
    const activeWorld = resolveWorld();
    if (!getSelf() || !activeWorld) {
      pendingDx = 0;
      pendingDy = 0;
      return false;
    }
    const hasPointer = pendingDx !== 0 || pendingDy !== 0;
    const hasTurn = yawDelta !== 0 || pitchDelta !== 0;
    if (!hasPointer && !hasTurn) return false;
    if (hasPointer) {
      const dx = pendingDx;
      const dy = pendingDy;
      pendingDx = 0;
      pendingDy = 0;
      activeWorld.look(dx, dy);
    }
    if (hasTurn) {
      activeWorld.turnBy(yawDelta, pitchDelta);
    }
    syncLook();
    return true;
  }

  function applyTurn(dYaw, dPitch = 0) {
    const activeWorld = resolveWorld();
    if (!getSelf() || !activeWorld) return;
    activeWorld.turnBy(dYaw, dPitch);
    syncLook();
  }

  function resetPitch() {
    const activeWorld = resolveWorld();
    if (!getSelf() || !activeWorld) return;
    activeWorld.resetPitch();
    syncPitch();
  }

  function clearPending() {
    pendingDx = 0;
    pendingDy = 0;
  }

  function reset() {
    pendingDx = 0;
    pendingDy = 0;
    lastPitchText = '';
    lastAimTransform = '';
  }

  return {
    queuePointerLook,
    flushFrame,
    applyTurn,
    resetPitch,
    syncPitch,
    syncAimMarker,
    syncLook,
    clearPending,
    reset,
  };
}
