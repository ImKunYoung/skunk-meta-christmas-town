function normalizeAngleDelta(delta) {
  let d = delta;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function lerpAngle(current, target, alpha) {
  const factor = Math.max(0, Math.min(1, alpha));
  return current + normalizeAngleDelta(target - current) * factor;
}

export function formatMinimapWaypointLabel(title, distanceMeters) {
  const shortTitle = String(title ?? '').split(' · ')[0];
  if (Number.isFinite(distanceMeters)) {
    return `✦ ${shortTitle} · ${Math.max(0, Math.round(distanceMeters))} m`;
  }
  return `✦ ${shortTitle}`;
}
