import { isWebcamBackgroundPreset } from '../shared/webcam-background.js';

export const WEBCAM_BACKGROUND_PRESET_SPECS = Object.freeze([
  Object.freeze({
    id: 'plaza-de-flores',
    labelKey: 'webcam.presetPlazaDeFlores',
  }),
  Object.freeze({
    id: 'candlelit-courtyard',
    labelKey: 'webcam.presetCandlelitCourtyard',
  }),
  Object.freeze({
    id: 'marigold-bridge',
    labelKey: 'webcam.presetMarigoldBridge',
  }),
  Object.freeze({
    id: 'warm-studio',
    labelKey: 'webcam.presetWarmStudio',
  }),
]);

const PRESET_LABEL_KEY_BY_ID = new Map(
  WEBCAM_BACKGROUND_PRESET_SPECS.map((spec) => [spec.id, spec.labelKey]),
);

export function getWebcamBackgroundPresetLabelKey(presetId) {
  if (typeof presetId !== 'string') return null;
  return PRESET_LABEL_KEY_BY_ID.get(presetId.trim().toLowerCase()) ?? null;
}

function drawRadialGlow(ctx, x, y, radius, innerColor, outerColor) {
  if (typeof ctx.createRadialGradient !== 'function' || typeof ctx.fillRect !== 'function') {
    return;
  }
  const grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
  grad.addColorStop(0, innerColor);
  grad.addColorStop(1, outerColor);
  ctx.fillStyle = grad;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function drawCircle(ctx, x, y, radius, fillStyle) {
  if (typeof ctx.beginPath !== 'function' || typeof ctx.arc !== 'function') return;
  ctx.fillStyle = fillStyle;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function drawPlazaDeFlores(ctx, width, height) {
  // Deep twilight plum night sky
  if (typeof ctx.createLinearGradient === 'function') {
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, '#160b24');
    sky.addColorStop(0.55, '#2b163c');
    sky.addColorStop(1, '#1f102c');
    ctx.fillStyle = sky;
  } else {
    ctx.fillStyle = '#241236';
  }
  ctx.fillRect?.(0, 0, width, height);

  // Warm ambient fiesta glow from plaza lanterns
  drawRadialGlow(
    ctx,
    width * 0.5,
    height * 0.52,
    width * 0.52,
    'rgba(245, 158, 11, 0.34)',
    'rgba(245, 158, 11, 0)',
  );
  drawRadialGlow(
    ctx,
    width * 0.2,
    height * 0.44,
    width * 0.32,
    'rgba(255, 185, 81, 0.24)',
    'rgba(255, 185, 81, 0)',
  );
  drawRadialGlow(
    ctx,
    width * 0.82,
    height * 0.42,
    width * 0.34,
    'rgba(255, 140, 66, 0.24)',
    'rgba(255, 140, 66, 0)',
  );

  // Colonial adobe archway silhouettes on left and right
  ctx.fillStyle = '#1b0f29';
  ctx.fillRect?.(0, height * 0.28, width * 0.22, height * 0.72);
  ctx.fillRect?.(width * 0.78, height * 0.24, width * 0.22, height * 0.76);

  if (typeof ctx.beginPath === 'function' && typeof ctx.arc === 'function') {
    ctx.fillStyle = '#331c44';
    ctx.beginPath();
    ctx.arc(width * 0.11, height * 0.58, width * 0.075, Math.PI, 0);
    ctx.lineTo(width * 0.185, height);
    ctx.lineTo(width * 0.035, height);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.arc(width * 0.89, height * 0.56, width * 0.075, Math.PI, 0);
    ctx.lineTo(width * 0.965, height);
    ctx.lineTo(width * 0.815, height);
    ctx.closePath();
    ctx.fill();
  }

  // Cobblestone plaza floor glow
  if (typeof ctx.createLinearGradient === 'function') {
    const floor = ctx.createLinearGradient(0, height * 0.72, 0, height);
    floor.addColorStop(0, 'rgba(65, 36, 68, 0.65)');
    floor.addColorStop(1, 'rgba(20, 10, 28, 0.95)');
    ctx.fillStyle = floor;
    ctx.fillRect?.(0, height * 0.72, width, height * 0.28);
  }

  // Festive papel picado bunting & string lights
  const bannerColors = ['#f5a623', '#ff7f50', '#c084fc', '#ffc880', '#f472b6'];
  for (let i = 0; i < 10; i += 1) {
    const t = (i + 0.5) / 10;
    const x = width * (0.06 + t * 0.88);
    const sag = Math.sin(t * Math.PI) * height * 0.11;
    const y = height * 0.1 + sag;
    ctx.fillStyle = bannerColors[i % bannerColors.length];
    ctx.fillRect?.(x - width * 0.028, y, width * 0.056, height * 0.065);
  }

  // Glowing marigold paper lanterns & bokeh
  const lanterns = [
    [0.14, 0.24, 0.032],
    [0.3, 0.2, 0.026],
    [0.5, 0.17, 0.03],
    [0.7, 0.21, 0.026],
    [0.86, 0.25, 0.032],
    [0.24, 0.42, 0.018],
    [0.76, 0.4, 0.018],
  ];
  for (const [lx, ly, lr] of lanterns) {
    const cx = width * lx;
    const cy = height * ly;
    const r = width * lr;
    drawRadialGlow(ctx, cx, cy, r * 3.1, 'rgba(255, 198, 92, 0.45)', 'rgba(255, 198, 92, 0)');
    drawCircle(ctx, cx, cy, r * 0.65, '#ffddb4');
  }

  // Foreground marigold flower clusters along lower corners
  const flowers = [
    [0.06, 0.86, 0.028],
    [0.13, 0.9, 0.024],
    [0.19, 0.93, 0.02],
    [0.94, 0.85, 0.028],
    [0.87, 0.9, 0.024],
    [0.81, 0.93, 0.02],
  ];
  for (const [fx, fy, fr] of flowers) {
    drawRadialGlow(
      ctx,
      width * fx,
      height * fy,
      width * fr * 2.2,
      'rgba(245, 158, 11, 0.55)',
      'rgba(245, 158, 11, 0)',
    );
    drawCircle(ctx, width * fx, height * fy, width * fr * 0.62, '#f59e0b');
  }
}

function drawCandlelitCourtyard(ctx, width, height) {
  if (typeof ctx.createLinearGradient === 'function') {
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, '#13091d');
    bg.addColorStop(0.5, '#251534');
    bg.addColorStop(1, '#190d24');
    ctx.fillStyle = bg;
  } else {
    ctx.fillStyle = '#1f112d';
  }
  ctx.fillRect?.(0, 0, width, height);

  // Soft warm stone courtyard wall arches
  ctx.fillStyle = '#2d1b3d';
  ctx.fillRect?.(width * 0.06, height * 0.14, width * 0.88, height * 0.72);

  if (typeof ctx.beginPath === 'function' && typeof ctx.arc === 'function') {
    const archCenters = [0.22, 0.5, 0.78];
    for (const cxRatio of archCenters) {
      ctx.fillStyle = '#160b21';
      ctx.beginPath();
      ctx.arc(width * cxRatio, height * 0.42, width * 0.11, Math.PI, 0);
      ctx.lineTo(width * (cxRatio + 0.11), height * 0.82);
      ctx.lineTo(width * (cxRatio - 0.11), height * 0.82);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Stone ledge
  ctx.fillStyle = '#231430';
  ctx.fillRect?.(0, height * 0.76, width, height * 0.24);

  // Pillar candles with warm amber haloes
  const candles = [
    [0.12, 0.66, 0.018, 0.12],
    [0.18, 0.69, 0.016, 0.09],
    [0.34, 0.68, 0.015, 0.1],
    [0.66, 0.68, 0.015, 0.1],
    [0.82, 0.69, 0.016, 0.09],
    [0.88, 0.65, 0.018, 0.13],
    [0.26, 0.48, 0.012, 0.07],
    [0.74, 0.48, 0.012, 0.07],
  ];
  for (const [cxRatio, cyRatio, cwRatio, chRatio] of candles) {
    const x = width * cxRatio;
    const y = height * cyRatio;
    const cw = width * cwRatio;
    const ch = height * chRatio;
    drawRadialGlow(
      ctx,
      x,
      y - ch * 0.15,
      width * 0.12,
      'rgba(255, 185, 81, 0.42)',
      'rgba(255, 185, 81, 0)',
    );
    ctx.fillStyle = '#f3dcc0';
    ctx.fillRect?.(x - cw * 0.5, y, cw, ch);
    drawCircle(ctx, x, y - cw * 0.45, cw * 0.42, '#ffe8b6');
  }
}

function drawMarigoldBridge(ctx, width, height) {
  // Deep indigo-plum night sky
  if (typeof ctx.createLinearGradient === 'function') {
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, '#0f0a20');
    sky.addColorStop(0.56, '#231338');
    sky.addColorStop(1, '#120a22');
    ctx.fillStyle = sky;
  } else {
    ctx.fillStyle = '#1b0f30';
  }
  ctx.fillRect?.(0, 0, width, height);

  // Subtle stars
  const stars = [
    [0.12, 0.14],
    [0.25, 0.1],
    [0.39, 0.18],
    [0.54, 0.12],
    [0.68, 0.16],
    [0.84, 0.11],
    [0.91, 0.22],
  ];
  for (const [sx, sy] of stars) {
    drawCircle(
      ctx,
      width * sx,
      height * sy,
      Math.max(1, width * 0.0025),
      'rgba(255, 221, 180, 0.7)',
    );
  }

  // Radiant marigold glow rising from the bridge
  drawRadialGlow(
    ctx,
    width * 0.5,
    height * 0.62,
    width * 0.56,
    'rgba(245, 158, 11, 0.52)',
    'rgba(245, 158, 11, 0)',
  );

  // Curved stone bridge span
  if (typeof ctx.beginPath === 'function' && typeof ctx.quadraticCurveTo === 'function') {
    ctx.fillStyle = '#2a1638';
    ctx.beginPath();
    ctx.moveTo(0, height * 0.68);
    ctx.quadraticCurveTo(width * 0.5, height * 0.44, width, height * 0.68);
    ctx.lineTo(width, height * 0.82);
    ctx.quadraticCurveTo(width * 0.5, height * 0.6, 0, height * 0.82);
    ctx.closePath();
    ctx.fill();

    // Glowing marigold petal carpet along bridge deck
    ctx.strokeStyle = '#f5a623';
    ctx.lineWidth = Math.max(4, height * 0.045);
    ctx.beginPath();
    ctx.moveTo(0, height * 0.68);
    ctx.quadraticCurveTo(width * 0.5, height * 0.45, width, height * 0.68);
    ctx.stroke();

    ctx.strokeStyle = '#ffddb4';
    ctx.lineWidth = Math.max(2, height * 0.015);
    ctx.beginPath();
    ctx.moveTo(0, height * 0.67);
    ctx.quadraticCurveTo(width * 0.5, height * 0.445, width, height * 0.67);
    ctx.stroke();
  }

  // Reflecting pool water shimmer below bridge
  for (let i = 0; i < 6; i += 1) {
    const y = height * (0.78 + i * 0.035);
    const span = width * (0.52 - i * 0.05);
    ctx.fillStyle = `rgba(255, 185, 81, ${0.26 - i * 0.03})`;
    ctx.fillRect?.((width - span) * 0.5, y, span, Math.max(2, height * 0.012));
  }

  // String lanterns above the bridge
  for (let i = 0; i < 7; i += 1) {
    const t = (i + 0.5) / 7;
    const x = width * (0.08 + t * 0.84);
    const y = height * (0.28 + Math.sin(t * Math.PI) * 0.08);
    drawRadialGlow(ctx, x, y, width * 0.07, 'rgba(255, 200, 128, 0.5)', 'rgba(255, 200, 128, 0)');
    drawCircle(ctx, x, y, Math.max(2, width * 0.011), '#ffddb4');
  }
}

function drawWarmStudio(ctx, width, height) {
  // Minimalist dark twilight plum studio backdrop
  if (typeof ctx.createLinearGradient === 'function') {
    const wall = ctx.createLinearGradient(0, 0, width, height);
    wall.addColorStop(0, '#1c1128');
    wall.addColorStop(0.5, '#2b1c3b');
    wall.addColorStop(1, '#180e22');
    ctx.fillStyle = wall;
  } else {
    ctx.fillStyle = '#251734';
  }
  ctx.fillRect?.(0, 0, width, height);

  // Subtle vertical architectural wood/plaster paneling
  const panelCount = 9;
  const panelWidth = width / panelCount;
  ctx.fillStyle = 'rgba(255, 214, 153, 0.035)';
  for (let i = 0; i < panelCount; i += 2) {
    ctx.fillRect?.(i * panelWidth, 0, panelWidth * 0.82, height);
  }

  // Warm amber architectural accent wall washes
  drawRadialGlow(
    ctx,
    width * 0.16,
    height * 0.42,
    width * 0.36,
    'rgba(245, 166, 35, 0.32)',
    'rgba(245, 166, 35, 0)',
  );
  drawRadialGlow(
    ctx,
    width * 0.84,
    height * 0.36,
    width * 0.34,
    'rgba(255, 185, 81, 0.28)',
    'rgba(255, 185, 81, 0)',
  );
  drawRadialGlow(
    ctx,
    width * 0.5,
    height * 0.86,
    width * 0.44,
    'rgba(194, 132, 26, 0.2)',
    'rgba(194, 132, 26, 0)',
  );

  // Minimalist warm sconce light strips on left and right
  ctx.fillStyle = 'rgba(255, 200, 128, 0.72)';
  ctx.fillRect?.(width * 0.155, height * 0.24, Math.max(2, width * 0.008), height * 0.34);
  ctx.fillRect?.(width * 0.835, height * 0.2, Math.max(2, width * 0.008), height * 0.34);

  // Soft low console shelf silhouette at bottom
  ctx.fillStyle = 'rgba(18, 10, 28, 0.78)';
  ctx.fillRect?.(0, height * 0.82, width, height * 0.18);
  ctx.fillStyle = 'rgba(255, 200, 128, 0.22)';
  ctx.fillRect?.(0, height * 0.82, width, Math.max(1, height * 0.008));
}

export function renderWebcamBackgroundPreset(ctx, presetId, width, height) {
  if (!ctx || !isWebcamBackgroundPreset(presetId)) return false;
  const w = Math.max(1, Math.round(Number(width) || 640));
  const h = Math.max(1, Math.round(Number(height) || 360));
  const normalized = presetId.trim().toLowerCase();

  ctx.save?.();
  ctx.clearRect?.(0, 0, w, h);
  switch (normalized) {
    case 'plaza-de-flores':
      drawPlazaDeFlores(ctx, w, h);
      break;
    case 'candlelit-courtyard':
      drawCandlelitCourtyard(ctx, w, h);
      break;
    case 'marigold-bridge':
      drawMarigoldBridge(ctx, w, h);
      break;
    case 'warm-studio':
      drawWarmStudio(ctx, w, h);
      break;
    default:
      ctx.restore?.();
      return false;
  }
  ctx.restore?.();
  return true;
}
