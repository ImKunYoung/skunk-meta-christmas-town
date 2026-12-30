export function expSmoothingFactor(dt, rate) {
  if (!Number.isFinite(dt) || !Number.isFinite(rate) || dt <= 0 || rate <= 0) {
    return 0;
  }
  return 1 - Math.exp(-dt * rate);
}
