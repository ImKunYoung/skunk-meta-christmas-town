import { inflateSync } from 'node:zlib';

const PNG_SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export const CRUSHED_BLACK_THRESHOLD = 12;
export const CLIPPED_HIGHLIGHT_THRESHOLD = 253;
export const DARK_SKY_LUMINANCE_THRESHOLD = 64;

export const DEFAULT_PHOTOMETRIC_BUDGETS = Object.freeze({
  maxCrushedBlackRate: 0.01, // < 1%
  maxClippedHighlightRate: 0.015, // < 1.5%
  maxBloomSkyDrift: 0.05, // < 5%
  maxSkyHorizontalRunLength: 14,
  maxSkyVerticalRunLength: 14,
  minDarkSkyPixelRate: 0.05,
});

export const DEFAULT_UI_ROI_COLOR_DRIFT_BUDGET = 0.08; // < 8% mean RGB channel drift

export const DEFAULT_PHOTOMETRIC_DRIFT_BUDGETS = Object.freeze({
  maxMeanLuminanceDelta: 12,
  maxP50LuminanceDelta: 12,
  maxTop20LuminanceDelta: 12,
  maxCrushedBlackRateDelta: 0.005,
  maxClippedHighlightRateDelta: 0.005,
  maxBloomSkyDriftDelta: 0.03,
  maxUiRoiColorDriftDelta: 0.03,
});

export const DEFAULT_FRAME_INTEGRITY_THRESHOLDS = Object.freeze({
  minLuminanceSpread: 4, // p95 - p5 must be >= 4 (0-255 scale) to reject uniform/blank frames
  maxCrushedBlackRate: 0.98, // reject near-total black frames while tolerating dark night scenes
  maxClippedHighlightRate: 0.98, // reject near-total white frames
});

export function rec709Luminance(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export function decodePng(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 33) {
    throw new Error('Invalid PNG: buffer too short');
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      throw new Error('Invalid PNG: bad signature');
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let compression = 0;
  let filterMethod = 0;
  let interlace = 0;
  let hasIhdr = false;
  const idatChunks = [];

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) {
      throw new Error(`Invalid PNG: truncated chunk ${type}`);
    }

    if (type === 'IHDR') {
      if (length !== 13) throw new Error('Invalid PNG: bad IHDR length');
      width = view.getUint32(dataStart, false);
      height = view.getUint32(dataStart + 4, false);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
      compression = bytes[dataStart + 10];
      filterMethod = bytes[dataStart + 11];
      interlace = bytes[dataStart + 12];
      hasIhdr = true;
    } else if (type === 'IDAT') {
      idatChunks.push(bytes.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4;
  }

  if (!hasIhdr || width <= 0 || height <= 0) {
    throw new Error('Invalid PNG: missing or invalid IHDR');
  }
  if (bitDepth !== 8) {
    throw new Error(`Unsupported PNG bit depth: ${bitDepth}`);
  }
  if (compression !== 0 || filterMethod !== 0 || interlace !== 0) {
    throw new Error('Unsupported PNG compression, filter, or interlace method');
  }

  let channels;
  if (colorType === 0) channels = 1;
  else if (colorType === 2) channels = 3;
  else if (colorType === 4) channels = 2;
  else if (colorType === 6) channels = 4;
  else throw new Error(`Unsupported PNG color type: ${colorType}`);

  const totalIdatLength = idatChunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const compressed = new Uint8Array(totalIdatLength);
  let pos = 0;
  for (const chunk of idatChunks) {
    compressed.set(chunk, pos);
    pos += chunk.length;
  }

  const inflated = inflateSync(compressed);
  const stride = width * channels;
  const expectedLength = height * (stride + 1);
  if (inflated.length < expectedLength) {
    throw new Error(
      `Invalid PNG: inflated length ${inflated.length} is shorter than expected ${expectedLength}`,
    );
  }

  const raw = new Uint8Array(height * stride);
  const bpp = channels;

  for (let y = 0; y < height; y += 1) {
    const srcRowStart = y * (stride + 1);
    const filterType = inflated[srcRowStart];
    const dstRowStart = y * stride;
    const prevRowStart = (y - 1) * stride;

    for (let i = 0; i < stride; i += 1) {
      const x = inflated[srcRowStart + 1 + i];
      const a = i >= bpp ? raw[dstRowStart + i - bpp] : 0;
      const b = y > 0 ? raw[prevRowStart + i] : 0;
      const c = i >= bpp && y > 0 ? raw[prevRowStart + i - bpp] : 0;

      let recon;
      if (filterType === 0) {
        recon = x;
      } else if (filterType === 1) {
        recon = (x + a) & 0xff;
      } else if (filterType === 2) {
        recon = (x + b) & 0xff;
      } else if (filterType === 3) {
        recon = (x + ((a + b) >> 1)) & 0xff;
      } else if (filterType === 4) {
        recon = (x + paethPredictor(a, b, c)) & 0xff;
      } else {
        throw new Error(`Unsupported PNG filter type: ${filterType}`);
      }
      raw[dstRowStart + i] = recon;
    }
  }

  if (colorType === 6) {
    return { width, height, data: raw };
  }

  const rgba = new Uint8Array(width * height * 4);
  const pixelCount = width * height;
  for (let p = 0; p < pixelCount; p += 1) {
    const dst = p * 4;
    if (colorType === 2) {
      const src = p * 3;
      rgba[dst] = raw[src];
      rgba[dst + 1] = raw[src + 1];
      rgba[dst + 2] = raw[src + 2];
      rgba[dst + 3] = 255;
    } else if (colorType === 0) {
      const v = raw[p];
      rgba[dst] = v;
      rgba[dst + 1] = v;
      rgba[dst + 2] = v;
      rgba[dst + 3] = 255;
    } else {
      const src = p * 2;
      const v = raw[src];
      rgba[dst] = v;
      rgba[dst + 1] = v;
      rgba[dst + 2] = v;
      rgba[dst + 3] = raw[src + 1];
    }
  }

  return { width, height, data: rgba };
}

function roundTo(value, decimals = 4) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function percentileFromSorted(sorted, fraction) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * fraction)));
  return sorted[idx];
}

export function analyzeRgba(rgba, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid image dimensions: ${width}x${height}`);
  }
  const pixelCount = width * height;
  if (!rgba || rgba.length < pixelCount * 4) {
    throw new Error(
      `RGBA buffer too short: expected at least ${pixelCount * 4} bytes, got ${rgba?.length ?? 0}`,
    );
  }

  const luminances = new Float32Array(pixelCount);
  let luminanceSum = 0;
  let crushedCount = 0;
  let clippedCount = 0;

  const top20Rows = Math.max(1, Math.floor(height * 0.2));
  const top20Pixels = top20Rows * width;
  let top20Sum = 0;

  const top30Rows = Math.max(1, Math.floor(height * 0.3));
  const top30Pixels = top30Rows * width;
  const darkSkyQuantized = new Int16Array(top30Pixels);
  let darkSkyCount = 0;

  for (let i = 0; i < pixelCount; i += 1) {
    const off = i * 4;
    const y = rec709Luminance(rgba[off], rgba[off + 1], rgba[off + 2]);
    luminances[i] = y;
    luminanceSum += y;
    if (y < CRUSHED_BLACK_THRESHOLD) crushedCount += 1;
    if (y >= CLIPPED_HIGHLIGHT_THRESHOLD) clippedCount += 1;
    if (i < top20Pixels) top20Sum += y;
    if (i < top30Pixels) {
      if (y < DARK_SKY_LUMINANCE_THRESHOLD) {
        darkSkyQuantized[i] = Math.round(y);
        darkSkyCount += 1;
      } else {
        darkSkyQuantized[i] = -1;
      }
    }
  }

  let hRunSum = 0;
  let hRunCount = 0;
  for (let row = 0; row < top30Rows; row += 1) {
    const rowStart = row * width;
    let activeVal = -1;
    let runLen = 0;
    for (let col = 0; col < width; col += 1) {
      const val = darkSkyQuantized[rowStart + col];
      if (val >= 0) {
        if (val === activeVal) {
          runLen += 1;
        } else {
          if (runLen > 0) {
            hRunSum += runLen;
            hRunCount += 1;
          }
          activeVal = val;
          runLen = 1;
        }
      } else if (runLen > 0) {
        hRunSum += runLen;
        hRunCount += 1;
        activeVal = -1;
        runLen = 0;
      }
    }
    if (runLen > 0) {
      hRunSum += runLen;
      hRunCount += 1;
    }
  }

  let vRunSum = 0;
  let vRunCount = 0;
  for (let col = 0; col < width; col += 1) {
    let activeVal = -1;
    let runLen = 0;
    for (let row = 0; row < top30Rows; row += 1) {
      const val = darkSkyQuantized[row * width + col];
      if (val >= 0) {
        if (val === activeVal) {
          runLen += 1;
        } else {
          if (runLen > 0) {
            vRunSum += runLen;
            vRunCount += 1;
          }
          activeVal = val;
          runLen = 1;
        }
      } else if (runLen > 0) {
        vRunSum += runLen;
        vRunCount += 1;
        activeVal = -1;
        runLen = 0;
      }
    }
    if (runLen > 0) {
      vRunSum += runLen;
      vRunCount += 1;
    }
  }

  luminances.sort();

  return {
    width,
    height,
    pixelCount,
    meanLuminance: roundTo(luminanceSum / pixelCount, 3),
    percentiles: {
      p5: roundTo(percentileFromSorted(luminances, 0.05), 3),
      p50: roundTo(percentileFromSorted(luminances, 0.5), 3),
      p95: roundTo(percentileFromSorted(luminances, 0.95), 3),
    },
    crushedBlackRate: roundTo(crushedCount / pixelCount, 6),
    clippedHighlightRate: roundTo(clippedCount / pixelCount, 6),
    top20MeanLuminance: roundTo(top20Sum / top20Pixels, 3),
    darkSky: {
      pixelRate: roundTo(darkSkyCount / top30Pixels, 6),
      avgHorizontalRunLength: roundTo(hRunCount > 0 ? hRunSum / hRunCount : 0, 3),
      avgVerticalRunLength: roundTo(vRunCount > 0 ? vRunSum / vRunCount : 0, 3),
    },
  };
}

export function analyzePng(pngBytes) {
  const { data, width, height } = decodePng(pngBytes);
  return analyzeRgba(data, width, height);
}

export function validateRenderedFrame(pngBytes, thresholds = DEFAULT_FRAME_INTEGRITY_THRESHOLDS) {
  const resolved = { ...DEFAULT_FRAME_INTEGRITY_THRESHOLDS, ...thresholds };
  let metrics;
  try {
    const { data, width, height } = decodePng(pngBytes);
    metrics = analyzeRgba(data, width, height);
  } catch (error) {
    return {
      valid: false,
      reasons: [`Invalid PNG frame: ${error?.message || String(error)}`],
      metrics: null,
    };
  }

  const luminanceSpread = roundTo(metrics.percentiles.p95 - metrics.percentiles.p5, 3);
  const reasons = [];

  if (metrics.crushedBlackRate >= resolved.maxCrushedBlackRate) {
    reasons.push(
      `crushed black rate ${formatPct(metrics.crushedBlackRate)} reached ceiling ${formatPct(resolved.maxCrushedBlackRate)}`,
    );
  }
  if (metrics.clippedHighlightRate >= resolved.maxClippedHighlightRate) {
    reasons.push(
      `clipped highlight rate ${formatPct(metrics.clippedHighlightRate)} reached ceiling ${formatPct(resolved.maxClippedHighlightRate)}`,
    );
  }
  if (luminanceSpread < resolved.minLuminanceSpread) {
    reasons.push(
      `luminance spread (p95 - p5) ${luminanceSpread.toFixed(2)} is below minimum ${resolved.minLuminanceSpread}`,
    );
  }

  return {
    valid: reasons.length === 0,
    reasons,
    metrics: {
      width: metrics.width,
      height: metrics.height,
      meanLuminance: metrics.meanLuminance,
      p5: metrics.percentiles.p5,
      p50: metrics.percentiles.p50,
      p95: metrics.percentiles.p95,
      luminanceSpread,
      crushedBlackRate: metrics.crushedBlackRate,
      clippedHighlightRate: metrics.clippedHighlightRate,
    },
  };
}

export function computeBloomSkyDrift(bloomOnMetrics, bloomOffMetrics) {
  if (!bloomOnMetrics || !bloomOffMetrics) {
    throw new Error('Both bloom ON and bloom OFF metrics are required');
  }
  const onMean = bloomOnMetrics.top20MeanLuminance;
  const offMean = bloomOffMetrics.top20MeanLuminance;
  const denominator = Math.max(Math.abs(offMean), 1e-6);
  const signedRatio = (onMean - offMean) / denominator;
  return {
    bloomOnTop20Mean: roundTo(onMean, 3),
    bloomOffTop20Mean: roundTo(offMean, 3),
    signedRatio: roundTo(signedRatio, 6),
    absRatio: roundTo(Math.abs(signedRatio), 6),
  };
}

export function computeRoiColorDrift(bloomOnRgba, bloomOffRgba, width, height, roi) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid image dimensions: ${width}x${height}`);
  }
  const expectedBytes = width * height * 4;
  if (!bloomOnRgba || bloomOnRgba.length < expectedBytes) {
    throw new Error(
      `Bloom ON RGBA buffer too short: expected at least ${expectedBytes} bytes, got ${bloomOnRgba?.length ?? 0}`,
    );
  }
  if (!bloomOffRgba || bloomOffRgba.length < expectedBytes) {
    throw new Error(
      `Bloom OFF RGBA buffer too short: expected at least ${expectedBytes} bytes, got ${bloomOffRgba?.length ?? 0}`,
    );
  }
  if (
    !roi ||
    !Number.isInteger(roi.x) ||
    !Number.isInteger(roi.y) ||
    !Number.isInteger(roi.width) ||
    !Number.isInteger(roi.height) ||
    roi.x < 0 ||
    roi.y < 0 ||
    roi.width <= 0 ||
    roi.height <= 0 ||
    roi.x + roi.width > width ||
    roi.y + roi.height > height
  ) {
    throw new Error(
      `Invalid ROI bounds for ${width}x${height} image: ${JSON.stringify(roi ?? null)}`,
    );
  }

  let channelDeltaSum = 0;
  let maxChannelDrift = 0;
  let onRSum = 0;
  let onGSum = 0;
  let onBSum = 0;
  let offRSum = 0;
  let offGSum = 0;
  let offBSum = 0;
  let onLumaSum = 0;
  let offLumaSum = 0;

  const xEnd = roi.x + roi.width;
  const yEnd = roi.y + roi.height;
  for (let py = roi.y; py < yEnd; py += 1) {
    for (let px = roi.x; px < xEnd; px += 1) {
      const off = (py * width + px) * 4;
      const onR = bloomOnRgba[off];
      const onG = bloomOnRgba[off + 1];
      const onB = bloomOnRgba[off + 2];
      const offR = bloomOffRgba[off];
      const offG = bloomOffRgba[off + 1];
      const offB = bloomOffRgba[off + 2];

      onRSum += onR;
      onGSum += onG;
      onBSum += onB;
      offRSum += offR;
      offGSum += offG;
      offBSum += offB;
      onLumaSum += rec709Luminance(onR, onG, onB);
      offLumaSum += rec709Luminance(offR, offG, offB);

      const dr = Math.abs(onR - offR) / 255;
      const dg = Math.abs(onG - offG) / 255;
      const db = Math.abs(onB - offB) / 255;
      channelDeltaSum += (dr + dg + db) / 3;
      const pixelMax = Math.max(dr, dg, db);
      if (pixelMax > maxChannelDrift) {
        maxChannelDrift = pixelMax;
      }
    }
  }

  const pixelCount = roi.width * roi.height;
  const meanLuminanceOn = onLumaSum / pixelCount;
  const meanLuminanceOff = offLumaSum / pixelCount;

  return {
    roi: { x: roi.x, y: roi.y, width: roi.width, height: roi.height },
    pixelCount,
    meanChannelDrift: roundTo(channelDeltaSum / pixelCount, 6),
    maxChannelDrift: roundTo(maxChannelDrift, 6),
    meanLuminanceOn: roundTo(meanLuminanceOn, 3),
    meanLuminanceOff: roundTo(meanLuminanceOff, 3),
    meanLuminanceDelta: roundTo(meanLuminanceOn - meanLuminanceOff, 3),
    meanRgbOn: {
      r: roundTo(onRSum / pixelCount, 2),
      g: roundTo(onGSum / pixelCount, 2),
      b: roundTo(onBSum / pixelCount, 2),
    },
    meanRgbOff: {
      r: roundTo(offRSum / pixelCount, 2),
      g: roundTo(offGSum / pixelCount, 2),
      b: roundTo(offBSum / pixelCount, 2),
    },
  };
}

export function computePngRoiColorDrift(bloomOnPngBytes, bloomOffPngBytes, roi) {
  const on = decodePng(bloomOnPngBytes);
  const off = decodePng(bloomOffPngBytes);
  if (on.width !== off.width || on.height !== off.height) {
    throw new Error(
      `PNG dimensions mismatch for ROI drift: ${on.width}x${on.height} vs ${off.width}x${off.height}`,
    );
  }
  return computeRoiColorDrift(on.data, off.data, on.width, on.height, roi);
}

function formatPct(rate) {
  return `${(rate * 100).toFixed(2)}%`;
}

export function evaluateViewBudgets(
  viewName,
  metrics,
  budgets = DEFAULT_PHOTOMETRIC_BUDGETS,
  { checkSkyBanding = true } = {},
) {
  const resolved = { ...DEFAULT_PHOTOMETRIC_BUDGETS, ...budgets };
  const violations = [];

  if (metrics.crushedBlackRate >= resolved.maxCrushedBlackRate) {
    violations.push({
      view: viewName,
      metric: 'crushedBlackRate',
      actual: metrics.crushedBlackRate,
      limit: resolved.maxCrushedBlackRate,
      message: `${viewName}: crushed black rate ${formatPct(metrics.crushedBlackRate)} exceeds budget < ${formatPct(resolved.maxCrushedBlackRate)}`,
    });
  }

  if (metrics.clippedHighlightRate >= resolved.maxClippedHighlightRate) {
    violations.push({
      view: viewName,
      metric: 'clippedHighlightRate',
      actual: metrics.clippedHighlightRate,
      limit: resolved.maxClippedHighlightRate,
      message: `${viewName}: clipped highlight rate ${formatPct(metrics.clippedHighlightRate)} exceeds budget < ${formatPct(resolved.maxClippedHighlightRate)}`,
    });
  }

  if (
    checkSkyBanding &&
    metrics.darkSky &&
    metrics.darkSky.pixelRate >= resolved.minDarkSkyPixelRate
  ) {
    if (metrics.darkSky.avgHorizontalRunLength > resolved.maxSkyHorizontalRunLength) {
      violations.push({
        view: viewName,
        metric: 'darkSky.avgHorizontalRunLength',
        actual: metrics.darkSky.avgHorizontalRunLength,
        limit: resolved.maxSkyHorizontalRunLength,
        message: `${viewName}: dark-sky avg horizontal flat-band run ${metrics.darkSky.avgHorizontalRunLength.toFixed(2)}px exceeds budget <= ${resolved.maxSkyHorizontalRunLength}px`,
      });
    }
    if (metrics.darkSky.avgVerticalRunLength > resolved.maxSkyVerticalRunLength) {
      violations.push({
        view: viewName,
        metric: 'darkSky.avgVerticalRunLength',
        actual: metrics.darkSky.avgVerticalRunLength,
        limit: resolved.maxSkyVerticalRunLength,
        message: `${viewName}: dark-sky avg vertical flat-band run ${metrics.darkSky.avgVerticalRunLength.toFixed(2)}px exceeds budget <= ${resolved.maxSkyVerticalRunLength}px`,
      });
    }
  }

  return {
    passed: violations.length === 0,
    violations,
  };
}

export function evaluateSuiteBudgets(report, budgets = DEFAULT_PHOTOMETRIC_BUDGETS) {
  const resolved = { ...DEFAULT_PHOTOMETRIC_BUDGETS, ...budgets };
  const violations = [];
  const views = report?.views ?? {};

  for (const [viewName, entry] of Object.entries(views)) {
    const metrics = entry?.metrics ?? entry;
    const checkSkyBanding = entry?.checkSkyBanding !== false;
    const result = evaluateViewBudgets(viewName, metrics, resolved, { checkSkyBanding });
    violations.push(...result.violations);
  }

  if (report?.bloomPair?.drift) {
    const drift = report.bloomPair.drift;
    if (drift.absRatio >= resolved.maxBloomSkyDrift) {
      violations.push({
        view: `${report.bloomPair.onView ?? 'bloom-on'} vs ${report.bloomPair.offView ?? 'bloom-off'}`,
        metric: 'bloomSkyDrift',
        actual: drift.absRatio,
        limit: resolved.maxBloomSkyDrift,
        message: `bloom sky luminance drift ${drift.signedRatio >= 0 ? '+' : ''}${formatPct(drift.signedRatio)} exceeds budget < ${formatPct(resolved.maxBloomSkyDrift)}`,
      });
    }
  }

  if (report?.uiBloomPair?.drift) {
    const maxUiRoiColorDrift = budgets?.maxUiRoiColorDrift ?? DEFAULT_UI_ROI_COLOR_DRIFT_BUDGET;
    const drift = report.uiBloomPair.drift;
    if (drift.meanChannelDrift >= maxUiRoiColorDrift) {
      violations.push({
        view: `${report.uiBloomPair.onView ?? 'ui-bloom-on'} vs ${report.uiBloomPair.offView ?? 'ui-bloom-off'}`,
        metric: 'uiRoiColorDrift',
        actual: drift.meanChannelDrift,
        limit: maxUiRoiColorDrift,
        message: `3D UI ROI color drift ${formatPct(drift.meanChannelDrift)} exceeds budget < ${formatPct(maxUiRoiColorDrift)}`,
      });
    }
  }

  return {
    passed: violations.length === 0,
    violations,
  };
}

export function diffMetricReports(currentReport, baselineReport) {
  const currentViews = currentReport?.views ?? {};
  const baselineViews = baselineReport?.views ?? {};
  const currentNames = Object.keys(currentViews);
  const baselineNames = Object.keys(baselineViews);
  const baselineSet = new Set(baselineNames);
  const currentSet = new Set(currentNames);

  const missingInBaseline = currentNames.filter((name) => !baselineSet.has(name));
  const missingInCurrent = baselineNames.filter((name) => !currentSet.has(name));

  const views = {};
  for (const name of currentNames) {
    if (!baselineSet.has(name)) continue;
    const cur = currentViews[name]?.metrics ?? currentViews[name];
    const base = baselineViews[name]?.metrics ?? baselineViews[name];
    views[name] = {
      meanLuminance: roundTo(cur.meanLuminance - base.meanLuminance, 3),
      p5: roundTo(cur.percentiles.p5 - base.percentiles.p5, 3),
      p50: roundTo(cur.percentiles.p50 - base.percentiles.p50, 3),
      p95: roundTo(cur.percentiles.p95 - base.percentiles.p95, 3),
      crushedBlackRate: roundTo(cur.crushedBlackRate - base.crushedBlackRate, 6),
      clippedHighlightRate: roundTo(cur.clippedHighlightRate - base.clippedHighlightRate, 6),
      top20MeanLuminance: roundTo(cur.top20MeanLuminance - base.top20MeanLuminance, 3),
      skyHorizontalRunLength: roundTo(
        (cur.darkSky?.avgHorizontalRunLength ?? 0) - (base.darkSky?.avgHorizontalRunLength ?? 0),
        3,
      ),
      skyVerticalRunLength: roundTo(
        (cur.darkSky?.avgVerticalRunLength ?? 0) - (base.darkSky?.avgVerticalRunLength ?? 0),
        3,
      ),
    };
  }

  let bloomSkyDrift = null;
  if (currentReport?.bloomPair?.drift && baselineReport?.bloomPair?.drift) {
    bloomSkyDrift = {
      currentAbsRatio: currentReport.bloomPair.drift.absRatio,
      baselineAbsRatio: baselineReport.bloomPair.drift.absRatio,
      deltaAbsRatio: roundTo(
        currentReport.bloomPair.drift.absRatio - baselineReport.bloomPair.drift.absRatio,
        6,
      ),
      currentSignedRatio: currentReport.bloomPair.drift.signedRatio,
      baselineSignedRatio: baselineReport.bloomPair.drift.signedRatio,
    };
  }

  let uiRoiColorDrift = null;
  if (currentReport?.uiBloomPair?.drift && baselineReport?.uiBloomPair?.drift) {
    uiRoiColorDrift = {
      currentMeanChannelDrift: currentReport.uiBloomPair.drift.meanChannelDrift,
      baselineMeanChannelDrift: baselineReport.uiBloomPair.drift.meanChannelDrift,
      deltaMeanChannelDrift: roundTo(
        currentReport.uiBloomPair.drift.meanChannelDrift -
          baselineReport.uiBloomPair.drift.meanChannelDrift,
        6,
      ),
    };
  }

  return {
    views,
    bloomSkyDrift,
    uiRoiColorDrift,
    missingInBaseline,
    missingInCurrent,
  };
}

export function evaluatePhotometricDrift(diff, budgets = DEFAULT_PHOTOMETRIC_DRIFT_BUDGETS) {
  const resolved = { ...DEFAULT_PHOTOMETRIC_DRIFT_BUDGETS, ...budgets };
  const violations = [];

  for (const [viewName, delta] of Object.entries(diff?.views ?? {})) {
    if (Math.abs(delta.meanLuminance) > resolved.maxMeanLuminanceDelta) {
      violations.push({
        view: viewName,
        metric: 'meanLuminanceDelta',
        actual: delta.meanLuminance,
        limit: resolved.maxMeanLuminanceDelta,
        message: `${viewName}: mean luminance drift ${formatSigned(delta.meanLuminance, 2)} exceeds +/-${resolved.maxMeanLuminanceDelta}`,
      });
    }
    if (Math.abs(delta.p50) > resolved.maxP50LuminanceDelta) {
      violations.push({
        view: viewName,
        metric: 'p50LuminanceDelta',
        actual: delta.p50,
        limit: resolved.maxP50LuminanceDelta,
        message: `${viewName}: median (p50) luminance drift ${formatSigned(delta.p50, 2)} exceeds +/-${resolved.maxP50LuminanceDelta}`,
      });
    }
    if (Math.abs(delta.top20MeanLuminance) > resolved.maxTop20LuminanceDelta) {
      violations.push({
        view: viewName,
        metric: 'top20MeanLuminanceDelta',
        actual: delta.top20MeanLuminance,
        limit: resolved.maxTop20LuminanceDelta,
        message: `${viewName}: top-20% sky luminance drift ${formatSigned(delta.top20MeanLuminance, 2)} exceeds +/-${resolved.maxTop20LuminanceDelta}`,
      });
    }
    if (delta.crushedBlackRate > resolved.maxCrushedBlackRateDelta) {
      violations.push({
        view: viewName,
        metric: 'crushedBlackRateDelta',
        actual: delta.crushedBlackRate,
        limit: resolved.maxCrushedBlackRateDelta,
        message: `${viewName}: crushed black rate regression ${formatSigned(delta.crushedBlackRate * 100, 2, 'pp')} exceeds +${(resolved.maxCrushedBlackRateDelta * 100).toFixed(2)}pp`,
      });
    }
    if (delta.clippedHighlightRate > resolved.maxClippedHighlightRateDelta) {
      violations.push({
        view: viewName,
        metric: 'clippedHighlightRateDelta',
        actual: delta.clippedHighlightRate,
        limit: resolved.maxClippedHighlightRateDelta,
        message: `${viewName}: clipped highlight rate regression ${formatSigned(delta.clippedHighlightRate * 100, 2, 'pp')} exceeds +${(resolved.maxClippedHighlightRateDelta * 100).toFixed(2)}pp`,
      });
    }
  }

  if (diff?.bloomSkyDrift && diff.bloomSkyDrift.deltaAbsRatio > resolved.maxBloomSkyDriftDelta) {
    violations.push({
      view: 'bloom-sky-drift',
      metric: 'bloomSkyDriftDelta',
      actual: diff.bloomSkyDrift.deltaAbsRatio,
      limit: resolved.maxBloomSkyDriftDelta,
      message: `bloom sky drift regression ${formatSigned(diff.bloomSkyDrift.deltaAbsRatio * 100, 2, 'pp')} exceeds +${(resolved.maxBloomSkyDriftDelta * 100).toFixed(2)}pp`,
    });
  }

  if (
    diff?.uiRoiColorDrift &&
    diff.uiRoiColorDrift.deltaMeanChannelDrift > resolved.maxUiRoiColorDriftDelta
  ) {
    violations.push({
      view: 'ui-roi-color-drift',
      metric: 'uiRoiColorDriftDelta',
      actual: diff.uiRoiColorDrift.deltaMeanChannelDrift,
      limit: resolved.maxUiRoiColorDriftDelta,
      message: `3D UI ROI color drift regression ${formatSigned(diff.uiRoiColorDrift.deltaMeanChannelDrift * 100, 2, 'pp')} exceeds +${(resolved.maxUiRoiColorDriftDelta * 100).toFixed(2)}pp`,
    });
  }

  return {
    passed: violations.length === 0,
    violations,
  };
}

function formatSigned(value, decimals = 2, suffix = '') {
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(decimals)}${suffix}`;
}

export function formatMetricSummary(report, evaluation) {
  const lines = ['Lighting photometric report:'];
  for (const [viewName, entry] of Object.entries(report?.views ?? {})) {
    const m = entry?.metrics ?? entry;
    lines.push(
      `  ${viewName}: mean=${m.meanLuminance.toFixed(1)} p5/p50/p95=${m.percentiles.p5.toFixed(1)}/${m.percentiles.p50.toFixed(1)}/${m.percentiles.p95.toFixed(1)} crushed=${formatPct(m.crushedBlackRate)} clipped=${formatPct(m.clippedHighlightRate)} sky20=${m.top20MeanLuminance.toFixed(1)} bandH/V=${m.darkSky.avgHorizontalRunLength.toFixed(2)}/${m.darkSky.avgVerticalRunLength.toFixed(2)}`,
    );
  }
  if (report?.bloomPair?.drift) {
    const d = report.bloomPair.drift;
    const detail =
      Number.isFinite(d.bloomOnTop20Mean) && Number.isFinite(d.bloomOffTop20Mean)
        ? ` (on=${d.bloomOnTop20Mean.toFixed(1)}, off=${d.bloomOffTop20Mean.toFixed(1)})`
        : '';
    lines.push(
      `  bloom-sky-drift (${report.bloomPair.onView} vs ${report.bloomPair.offView}): ${formatSigned(d.signedRatio * 100, 2, '%')}${detail}`,
    );
  }
  if (report?.uiBloomPair?.drift) {
    const d = report.uiBloomPair.drift;
    const roiDetail = d.roi ? `, roi=${d.roi.x},${d.roi.y} ${d.roi.width}x${d.roi.height}` : '';
    lines.push(
      `  ui-roi-color-drift (${report.uiBloomPair.onView} vs ${report.uiBloomPair.offView}): ${formatPct(d.meanChannelDrift)} (max=${formatPct(d.maxChannelDrift)}${roiDetail})`,
    );
  }
  if (evaluation) {
    if (evaluation.passed) {
      lines.push('Budgets: PASS');
    } else {
      lines.push(`Budgets: FAIL (${evaluation.violations.length} violation(s))`);
      for (const v of evaluation.violations) {
        lines.push(`  - ${v.message}`);
      }
    }
  }
  return lines.join('\n');
}

export function formatMetricDiff(diff) {
  const lines = ['Baseline comparison (current - baseline):'];
  for (const [viewName, delta] of Object.entries(diff?.views ?? {})) {
    lines.push(
      `  ${viewName}: mean=${formatSigned(delta.meanLuminance, 1)} p50=${formatSigned(delta.p50, 1)} crushed=${formatSigned(delta.crushedBlackRate * 100, 2, 'pp')} clipped=${formatSigned(delta.clippedHighlightRate * 100, 2, 'pp')} sky20=${formatSigned(delta.top20MeanLuminance, 1)} bandH/V=${formatSigned(delta.skyHorizontalRunLength, 2)}/${formatSigned(delta.skyVerticalRunLength, 2)}`,
    );
  }
  if (diff?.bloomSkyDrift) {
    const d = diff.bloomSkyDrift;
    lines.push(
      `  bloom-sky-drift: ${formatPct(d.baselineAbsRatio)} -> ${formatPct(d.currentAbsRatio)} (${formatSigned(d.deltaAbsRatio * 100, 2, 'pp')})`,
    );
  }
  if (diff?.uiRoiColorDrift) {
    const d = diff.uiRoiColorDrift;
    lines.push(
      `  ui-roi-color-drift: ${formatPct(d.baselineMeanChannelDrift)} -> ${formatPct(d.currentMeanChannelDrift)} (${formatSigned(d.deltaMeanChannelDrift * 100, 2, 'pp')})`,
    );
  }
  if (diff?.missingInBaseline?.length > 0) {
    lines.push(`  Warning: views missing in baseline: ${diff.missingInBaseline.join(', ')}`);
  }
  if (diff?.missingInCurrent?.length > 0) {
    lines.push(`  Warning: views missing in current run: ${diff.missingInCurrent.join(', ')}`);
  }
  return lines.join('\n');
}
