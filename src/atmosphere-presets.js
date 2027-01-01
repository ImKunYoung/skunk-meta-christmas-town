import { isGothicHallRegion, isGothicHallSpotKind } from '../shared/navigation-shared.js';

export const SKY_UNIFORM_KEYS = Object.freeze([
  'zenith',
  'midSky',
  'horizon',
  'horizonGlow',
  'nadir',
  'auroraA',
  'auroraB',
  'lunar',
]);

export const PARTICLE_EMITTER_KEYS = Object.freeze([
  'petals',
  'lanterns',
  'fountainSparkles',
  'fireflies',
  'fireworks',
]);

export const BASELINE_ATMOSPHERE = Object.freeze({
  exposure: 1.05,
  environmentIntensityScale: 1.0,
  keyColor: 0xffdba8,
  keyIntensity: 1.24,
  rimVioletColor: 0x9e5eff,
  rimVioletIntensity: 0.96,
  rimAquaColor: 0x35daf0,
  rimAquaIntensity: 0.44,
  accentColor: 0xff42d0,
  accentIntensity: 2.8,
  hemiSkyColor: 0xc4a0f5,
  hemiGroundColor: 0x7e3b76,
  hemiIntensity: 1.14,
  personalColor: 0xffb652,
  personalIntensity: 2.1,
  personalDistance: 16,
  personalDecay: 1.85,
  bloom: Object.freeze({
    strengthScale: 1.0,
    radiusScale: 1.0,
    thresholdOffset: 0.0,
    minThreshold: 1.2,
  }),
  sky: Object.freeze({
    zenith: 0x06041c,
    midSky: 0x1d1358,
    horizon: 0x5a2d8c,
    horizonGlow: 0xd4378e,
    nadir: 0x110a2e,
    auroraA: 0x4af2f5,
    auroraB: 0xff48d0,
    lunar: 0xffefc2,
  }),
});

function makeParticles(overrides = {}) {
  const out = {};
  for (const key of PARTICLE_EMITTER_KEYS) {
    const o = overrides[key];
    out[key] = Object.freeze({
      density: o?.density ?? 1.0,
      opacity: o?.opacity ?? 1.0,
    });
  }
  return Object.freeze(out);
}

function definePreset(id, cfg) {
  return Object.freeze({
    id,
    enclosed: Boolean(cfg.enclosed),
    fog: Object.freeze({
      heightBase: cfg.fog.heightBase,
      heightFalloff: cfg.fog.heightFalloff,
      density: cfg.fog.density,
      nearColor: cfg.fog.nearColor,
      horizonColor: cfg.fog.horizonColor,
      sceneDensity: cfg.fog.sceneDensity ?? cfg.fog.density,
      altitudeStrength: cfg.fog.altitudeStrength ?? (cfg.enclosed ? 0 : 1),
      vistaDensity: cfg.fog.vistaDensity ?? (cfg.enclosed ? null : 0.0015),
    }),
    lights: Object.freeze({
      keyColor: cfg.lights?.keyColor ?? BASELINE_ATMOSPHERE.keyColor,
      keyIntensity: cfg.lights?.keyIntensity ?? BASELINE_ATMOSPHERE.keyIntensity,
      rimVioletColor: cfg.lights?.rimVioletColor ?? BASELINE_ATMOSPHERE.rimVioletColor,
      rimVioletIntensity: cfg.lights?.rimVioletIntensity ?? BASELINE_ATMOSPHERE.rimVioletIntensity,
      rimAquaColor: cfg.lights?.rimAquaColor ?? BASELINE_ATMOSPHERE.rimAquaColor,
      rimAquaIntensity: cfg.lights?.rimAquaIntensity ?? BASELINE_ATMOSPHERE.rimAquaIntensity,
      accentColor: cfg.lights?.accentColor ?? BASELINE_ATMOSPHERE.accentColor,
      accentIntensity: cfg.lights?.accentIntensity ?? BASELINE_ATMOSPHERE.accentIntensity,
      hemiSkyColor: cfg.lights?.hemiSkyColor ?? BASELINE_ATMOSPHERE.hemiSkyColor,
      hemiGroundColor: cfg.lights?.hemiGroundColor ?? BASELINE_ATMOSPHERE.hemiGroundColor,
      hemiIntensity: cfg.lights?.hemiIntensity ?? BASELINE_ATMOSPHERE.hemiIntensity,
      personalColor: cfg.lights?.personalColor ?? BASELINE_ATMOSPHERE.personalColor,
      personalIntensity: cfg.lights?.personalIntensity ?? BASELINE_ATMOSPHERE.personalIntensity,
      personalDistance: cfg.lights?.personalDistance ?? BASELINE_ATMOSPHERE.personalDistance,
      personalDecay: cfg.lights?.personalDecay ?? BASELINE_ATMOSPHERE.personalDecay,
    }),
    exposure: cfg.exposure ?? BASELINE_ATMOSPHERE.exposure,
    environmentIntensityScale:
      cfg.environmentIntensityScale ?? BASELINE_ATMOSPHERE.environmentIntensityScale,
    bloom: Object.freeze({
      strengthScale: cfg.bloom?.strengthScale ?? BASELINE_ATMOSPHERE.bloom.strengthScale,
      radiusScale: cfg.bloom?.radiusScale ?? BASELINE_ATMOSPHERE.bloom.radiusScale,
      thresholdOffset: cfg.bloom?.thresholdOffset ?? BASELINE_ATMOSPHERE.bloom.thresholdOffset,
      minThreshold: cfg.bloom?.minThreshold ?? BASELINE_ATMOSPHERE.bloom.minThreshold,
    }),
    sky: Object.freeze({
      zenith: cfg.sky?.zenith ?? BASELINE_ATMOSPHERE.sky.zenith,
      midSky: cfg.sky?.midSky ?? BASELINE_ATMOSPHERE.sky.midSky,
      horizon: cfg.sky?.horizon ?? BASELINE_ATMOSPHERE.sky.horizon,
      horizonGlow: cfg.sky?.horizonGlow ?? BASELINE_ATMOSPHERE.sky.horizonGlow,
      nadir: cfg.sky?.nadir ?? BASELINE_ATMOSPHERE.sky.nadir,
      auroraA: cfg.sky?.auroraA ?? BASELINE_ATMOSPHERE.sky.auroraA,
      auroraB: cfg.sky?.auroraB ?? BASELINE_ATMOSPHERE.sky.auroraB,
      lunar: cfg.sky?.lunar ?? BASELINE_ATMOSPHERE.sky.lunar,
    }),
    particles: makeParticles(cfg.particles),
  });
}

const PLAZA_FIESTA = definePreset('plaza_fiesta', {
  enclosed: false,
  fog: {
    heightBase: -1.5,
    heightFalloff: 0.065,
    density: 0.0024,
    nearColor: 0x251858,
    horizonColor: 0x7e3296,
    sceneDensity: 0.0024,
    altitudeStrength: 1,
    vistaDensity: 0.0015,
  },
});

export const ZONE_ATMOSPHERE_PRESETS = Object.freeze({
  // 10 district themes aligned with src/audio.js
  plaza_fiesta: PLAZA_FIESTA,

  bridge_overture: definePreset('bridge_overture', {
    enclosed: false,
    fog: {
      heightBase: -1.8,
      heightFalloff: 0.062,
      density: 0.0022,
      nearColor: 0x2b1952,
      horizonColor: 0x993e86,
      vistaDensity: 0.00145,
    },
    lights: {
      keyColor: 0xffce8a,
      keyIntensity: 1.3,
      rimVioletColor: 0xa864ff,
      rimVioletIntensity: 0.92,
      rimAquaColor: 0x3adcf2,
      rimAquaIntensity: 0.42,
      accentColor: 0xff8a3d,
      accentIntensity: 2.95,
      hemiSkyColor: 0xd9b3e8,
      hemiGroundColor: 0x995850,
      hemiIntensity: 1.16,
      personalColor: 0xffb85c,
      personalIntensity: 2.15,
      personalDistance: 17,
      personalDecay: 1.8,
    },
    exposure: 1.07,
    environmentIntensityScale: 1.04,
    bloom: { strengthScale: 1.06, radiusScale: 1.04, thresholdOffset: -0.02 },
    sky: {
      zenith: 0x070520,
      midSky: 0x22155d,
      horizon: 0x6a3188,
      horizonGlow: 0xe65382,
      nadir: 0x150c30,
      auroraA: 0x56f0f5,
      auroraB: 0xff62be,
      lunar: 0xfff0c8,
    },
    particles: {
      petals: { density: 1.0, opacity: 1.15 },
      lanterns: { density: 0.95, opacity: 1.0 },
      fountainSparkles: { density: 0.85, opacity: 0.9 },
      fireflies: { density: 0.95, opacity: 1.0 },
      fireworks: { density: 0.9, opacity: 0.95 },
    },
  }),

  sky_carousel: definePreset('sky_carousel', {
    enclosed: false,
    fog: {
      heightBase: -1.0,
      heightFalloff: 0.072,
      density: 0.0021,
      nearColor: 0x21185c,
      horizonColor: 0x7a38a8,
      vistaDensity: 0.0014,
    },
    lights: {
      keyColor: 0xffe0b5,
      keyIntensity: 1.26,
      rimVioletColor: 0x9b68ff,
      rimVioletIntensity: 1.02,
      rimAquaColor: 0x45e6ff,
      rimAquaIntensity: 0.52,
      accentColor: 0xe05cff,
      accentIntensity: 2.85,
      hemiSkyColor: 0xd8c6e8,
      hemiGroundColor: 0x8c6e60,
      hemiIntensity: 1.15,
      personalColor: 0xffc278,
      personalIntensity: 2.15,
      personalDistance: 17,
      personalDecay: 1.82,
    },
    exposure: 1.06,
    environmentIntensityScale: 1.05,
    bloom: { strengthScale: 1.04, radiusScale: 1.03, thresholdOffset: -0.02 },
    sky: {
      zenith: 0x050422,
      midSky: 0x1a1564,
      horizon: 0x58329e,
      horizonGlow: 0xcc46a8,
      nadir: 0x0f0b32,
      auroraA: 0x58f8ff,
      auroraB: 0xf058ff,
      lunar: 0xfff4d4,
    },
    particles: {
      petals: { density: 0.9, opacity: 0.95 },
      lanterns: { density: 1.0, opacity: 1.1 },
      fountainSparkles: { density: 0.9, opacity: 0.9 },
      fireflies: { density: 1.0, opacity: 1.08 },
      fireworks: { density: 1.0, opacity: 1.0 },
    },
  }),

  carnival_mercado: definePreset('carnival_mercado', {
    enclosed: false,
    fog: {
      heightBase: -2.2,
      heightFalloff: 0.058,
      density: 0.0025,
      nearColor: 0x2d1852,
      horizonColor: 0x8f3488,
      vistaDensity: 0.0016,
    },
    lights: {
      keyColor: 0xffd296,
      keyIntensity: 1.28,
      rimVioletColor: 0xb258f0,
      rimVioletIntensity: 0.94,
      rimAquaColor: 0x38d4e8,
      rimAquaIntensity: 0.4,
      accentColor: 0xff52b8,
      accentIntensity: 3.0,
      hemiSkyColor: 0xd0a8eb,
      hemiGroundColor: 0x8f6254,
      hemiIntensity: 1.16,
      personalColor: 0xffb85e,
      personalIntensity: 2.2,
      personalDistance: 18,
      personalDecay: 1.78,
    },
    exposure: 1.06,
    environmentIntensityScale: 1.02,
    bloom: { strengthScale: 1.05, radiusScale: 1.04, thresholdOffset: -0.02 },
    sky: {
      zenith: 0x08041e,
      midSky: 0x241356,
      horizon: 0x6b2c86,
      horizonGlow: 0xe84290,
      nadir: 0x160a2c,
      auroraA: 0x4ee8f0,
      auroraB: 0xff54c4,
      lunar: 0xffe8b8,
    },
    particles: {
      petals: { density: 0.95, opacity: 0.95 },
      lanterns: { density: 1.0, opacity: 1.05 },
      fountainSparkles: { density: 1.0, opacity: 1.0 },
      fireflies: { density: 0.9, opacity: 0.95 },
      fireworks: { density: 1.0, opacity: 1.05 },
    },
  }),

  cafe_bolero: definePreset('cafe_bolero', {
    enclosed: false,
    fog: {
      heightBase: -1.4,
      heightFalloff: 0.064,
      density: 0.0023,
      nearColor: 0x2c1b4c,
      horizonColor: 0x883b7a,
      vistaDensity: 0.00155,
    },
    lights: {
      keyColor: 0xffcf94,
      keyIntensity: 1.22,
      rimVioletColor: 0x9b64d8,
      rimVioletIntensity: 0.84,
      rimAquaColor: 0x42c4d8,
      rimAquaIntensity: 0.36,
      accentColor: 0xff9a52,
      accentIntensity: 2.65,
      hemiSkyColor: 0xe6c29c,
      hemiGroundColor: 0x9c6b48,
      hemiIntensity: 1.16,
      personalColor: 0xffb252,
      personalIntensity: 2.25,
      personalDistance: 18,
      personalDecay: 1.76,
    },
    exposure: 1.04,
    environmentIntensityScale: 0.96,
    bloom: { strengthScale: 1.05, radiusScale: 1.05, thresholdOffset: -0.03 },
    sky: {
      zenith: 0x08051a,
      midSky: 0x23154e,
      horizon: 0x663078,
      horizonGlow: 0xd95680,
      nadir: 0x150c28,
      auroraA: 0x52dce6,
      auroraB: 0xf068b8,
      lunar: 0xffeac0,
    },
    particles: {
      petals: { density: 0.8, opacity: 0.85 },
      lanterns: { density: 0.85, opacity: 0.9 },
      fountainSparkles: { density: 0.8, opacity: 0.85 },
      fireflies: { density: 1.0, opacity: 1.05 },
      fireworks: { density: 0.55, opacity: 0.7 },
    },
  }),

  station_promenade: definePreset('station_promenade', {
    enclosed: false,
    fog: {
      heightBase: -1.2,
      heightFalloff: 0.07,
      density: 0.0021,
      nearColor: 0x1e1c54,
      horizonColor: 0x664096,
      vistaDensity: 0.00145,
    },
    lights: {
      keyColor: 0xffe2ba,
      keyIntensity: 1.25,
      rimVioletColor: 0x8e6eff,
      rimVioletIntensity: 0.94,
      rimAquaColor: 0x46e4f2,
      rimAquaIntensity: 0.52,
      accentColor: 0x5ce0ff,
      accentIntensity: 2.7,
      hemiSkyColor: 0xb8b8f2,
      hemiGroundColor: 0x625a7c,
      hemiIntensity: 1.14,
      personalColor: 0xffcb82,
      personalIntensity: 2.1,
      personalDistance: 17,
      personalDecay: 1.82,
    },
    exposure: 1.05,
    environmentIntensityScale: 1.02,
    bloom: { strengthScale: 0.98, radiusScale: 1.0, thresholdOffset: 0.0 },
    sky: {
      zenith: 0x050620,
      midSky: 0x18195c,
      horizon: 0x4c358e,
      horizonGlow: 0xb8489c,
      nadir: 0x0e0e2e,
      auroraA: 0x58f5ff,
      auroraB: 0xd85cff,
      lunar: 0xfff2d2,
    },
    particles: {
      petals: { density: 0.75, opacity: 0.8 },
      lanterns: { density: 0.85, opacity: 0.9 },
      fountainSparkles: { density: 0.95, opacity: 0.95 },
      fireflies: { density: 0.8, opacity: 0.85 },
      fireworks: { density: 0.75, opacity: 0.85 },
    },
  }),

  cenote_mystic: definePreset('cenote_mystic', {
    enclosed: false,
    fog: {
      heightBase: -2.0,
      heightFalloff: 0.055,
      density: 0.0028,
      nearColor: 0x162b56,
      horizonColor: 0x3b5c8c,
      vistaDensity: 0.0019,
    },
    lights: {
      keyColor: 0xd8f0ff,
      keyIntensity: 1.16,
      rimVioletColor: 0x746eff,
      rimVioletIntensity: 0.86,
      rimAquaColor: 0x42fff4,
      rimAquaIntensity: 0.68,
      accentColor: 0x3ef8f0,
      accentIntensity: 2.95,
      hemiSkyColor: 0x7ad6f2,
      hemiGroundColor: 0x2c6e80,
      hemiIntensity: 1.12,
      personalColor: 0x9ae8f5,
      personalIntensity: 2.15,
      personalDistance: 18,
      personalDecay: 1.75,
    },
    exposure: 1.04,
    environmentIntensityScale: 0.98,
    bloom: { strengthScale: 1.08, radiusScale: 1.06, thresholdOffset: -0.04 },
    sky: {
      zenith: 0x04091e,
      midSky: 0x122254,
      horizon: 0x2e4a82,
      horizonGlow: 0x628ec4,
      nadir: 0x0a162e,
      auroraA: 0x48fff6,
      auroraB: 0x9c78ff,
      lunar: 0xe6f8ff,
    },
    particles: {
      petals: { density: 0.45, opacity: 0.55 },
      lanterns: { density: 0.55, opacity: 0.65 },
      fountainSparkles: { density: 1.0, opacity: 1.1 },
      fireflies: { density: 1.0, opacity: 1.15 },
      fireworks: { density: 0.4, opacity: 0.55 },
    },
  }),

  panteon_serenade: definePreset('panteon_serenade', {
    enclosed: false,
    fog: {
      heightBase: -0.8,
      heightFalloff: 0.074,
      density: 0.0021,
      nearColor: 0x23164d,
      horizonColor: 0x783482,
      vistaDensity: 0.0014,
    },
    lights: {
      keyColor: 0xffd59c,
      keyIntensity: 1.2,
      rimVioletColor: 0x965eff,
      rimVioletIntensity: 0.94,
      rimAquaColor: 0x3ad0e8,
      rimAquaIntensity: 0.42,
      accentColor: 0xffae4a,
      accentIntensity: 2.75,
      hemiSkyColor: 0xc2a4eb,
      hemiGroundColor: 0x7e5468,
      hemiIntensity: 1.14,
      personalColor: 0xffbd66,
      personalIntensity: 2.15,
      personalDistance: 17,
      personalDecay: 1.82,
    },
    exposure: 1.05,
    environmentIntensityScale: 0.98,
    bloom: { strengthScale: 1.06, radiusScale: 1.05, thresholdOffset: -0.03 },
    sky: {
      zenith: 0x050318,
      midSky: 0x19104d,
      horizon: 0x522a7d,
      horizonGlow: 0xcc4682,
      nadir: 0x0e0826,
      auroraA: 0x48e8f0,
      auroraB: 0xf55ac4,
      lunar: 0xfff3cc,
    },
    particles: {
      petals: { density: 0.85, opacity: 0.9 },
      lanterns: { density: 0.95, opacity: 1.0 },
      fountainSparkles: { density: 0.7, opacity: 0.75 },
      fireflies: { density: 0.95, opacity: 1.0 },
      fireworks: { density: 0.65, opacity: 0.75 },
    },
  }),

  gothic_cathedral: definePreset('gothic_cathedral', {
    enclosed: false,
    fog: {
      heightBase: -0.5,
      heightFalloff: 0.068,
      density: 0.0024,
      nearColor: 0x211548,
      horizonColor: 0x6a307a,
      vistaDensity: 0.00155,
    },
    lights: {
      keyColor: 0xffce8c,
      keyIntensity: 1.18,
      rimVioletColor: 0x8a58e6,
      rimVioletIntensity: 0.9,
      rimAquaColor: 0x38b8d8,
      rimAquaIntensity: 0.38,
      accentColor: 0xff9e42,
      accentIntensity: 2.7,
      hemiSkyColor: 0xd8b298,
      hemiGroundColor: 0x8c5e46,
      hemiIntensity: 1.14,
      personalColor: 0xffb04c,
      personalIntensity: 2.2,
      personalDistance: 18,
      personalDecay: 1.78,
    },
    exposure: 1.03,
    environmentIntensityScale: 0.94,
    bloom: { strengthScale: 1.12, radiusScale: 1.08, thresholdOffset: -0.05 },
    sky: {
      zenith: 0x040316,
      midSky: 0x160f44,
      horizon: 0x48246e,
      horizonGlow: 0xb63d78,
      nadir: 0x0d0822,
      auroraA: 0x46d8e8,
      auroraB: 0xd84cb8,
      lunar: 0xfff0c6,
    },
    particles: {
      petals: { density: 0.6, opacity: 0.65 },
      lanterns: { density: 0.65, opacity: 0.75 },
      fountainSparkles: { density: 0.4, opacity: 0.5 },
      fireflies: { density: 0.8, opacity: 0.85 },
      fireworks: { density: 0.45, opacity: 0.6 },
    },
  }),

  wizarding_village: definePreset('wizarding_village', {
    enclosed: false,
    fog: {
      heightBase: -1.2,
      heightFalloff: 0.066,
      density: 0.0023,
      nearColor: 0x22164c,
      horizonColor: 0x6c3582,
      vistaDensity: 0.00148,
    },
    lights: {
      keyColor: 0xffd496,
      keyIntensity: 1.2,
      rimVioletColor: 0x9262f0,
      rimVioletIntensity: 0.94,
      rimAquaColor: 0x42d8e6,
      rimAquaIntensity: 0.46,
      accentColor: 0xffaa44,
      accentIntensity: 2.8,
      hemiSkyColor: 0xcfb4ec,
      hemiGroundColor: 0x845a58,
      hemiIntensity: 1.15,
      personalColor: 0xffbe62,
      personalIntensity: 2.2,
      personalDistance: 18,
      personalDecay: 1.8,
    },
    exposure: 1.04,
    environmentIntensityScale: 0.96,
    bloom: { strengthScale: 1.08, radiusScale: 1.06, thresholdOffset: -0.03 },
    sky: {
      zenith: 0x05041a,
      midSky: 0x18124e,
      horizon: 0x4e2a7c,
      horizonGlow: 0xc4488a,
      nadir: 0x0e0926,
      auroraA: 0x52e8ec,
      auroraB: 0xe658c8,
      lunar: 0xfff2cc,
    },
    particles: {
      petals: { density: 0.55, opacity: 0.65 },
      lanterns: { density: 0.9, opacity: 0.95 },
      fountainSparkles: { density: 0.65, opacity: 0.75 },
      fireflies: { density: 1.0, opacity: 1.05 },
      fireworks: { density: 0.5, opacity: 0.65 },
    },
  }),

  // 3 enclosed presets
  cave: definePreset('cave', {
    enclosed: true,
    fog: {
      heightBase: 0,
      heightFalloff: 0,
      density: 0.011,
      nearColor: 0x123d5c,
      horizonColor: 0x123d5c,
      sceneDensity: 0.011,
      altitudeStrength: 0,
      vistaDensity: null,
    },
    lights: {
      keyColor: 0xaadfff,
      keyIntensity: 0.78,
      rimVioletColor: 0x4b5ec8,
      rimVioletIntensity: 0.48,
      rimAquaColor: 0x3ef8f0,
      rimAquaIntensity: 0.72,
      accentColor: 0x38f2ff,
      accentIntensity: 3.1,
      hemiSkyColor: 0x72d4f0,
      hemiGroundColor: 0x469cb3,
      hemiIntensity: 0.78,
      personalColor: 0x94e8f5,
      personalIntensity: 2.95,
      personalDistance: 30,
      personalDecay: 1.35,
    },
    exposure: 1.02,
    environmentIntensityScale: 0.72,
    bloom: { strengthScale: 1.15, radiusScale: 1.1, thresholdOffset: -0.06 },
    sky: {
      zenith: 0x03111c,
      midSky: 0x082236,
      horizon: 0x123d5c,
      horizonGlow: 0x246b8c,
      nadir: 0x04121e,
      auroraA: 0x38f8f0,
      auroraB: 0x5c7eff,
      lunar: 0xaef4ff,
    },
    particles: {
      petals: { density: 0.15, opacity: 0.2 },
      lanterns: { density: 0.0, opacity: 0.0 },
      fountainSparkles: { density: 0.35, opacity: 0.45 },
      fireflies: { density: 1.0, opacity: 1.15 },
      fireworks: { density: 0.0, opacity: 0.0 },
    },
  }),

  tunnel: definePreset('tunnel', {
    enclosed: true,
    fog: {
      heightBase: 0,
      heightFalloff: 0,
      density: 0.0085,
      nearColor: 0x3b194d,
      horizonColor: 0x3b194d,
      sceneDensity: 0.0085,
      altitudeStrength: 0,
      vistaDensity: null,
    },
    lights: {
      keyColor: 0xffc67d,
      keyIntensity: 0.86,
      rimVioletColor: 0x944ad4,
      rimVioletIntensity: 0.56,
      rimAquaColor: 0x389ec4,
      rimAquaIntensity: 0.28,
      accentColor: 0xff7e3e,
      accentIntensity: 2.9,
      hemiSkyColor: 0xe8b882,
      hemiGroundColor: 0x9e6840,
      hemiIntensity: 0.84,
      personalColor: 0xffb44c,
      personalIntensity: 2.85,
      personalDistance: 28,
      personalDecay: 1.4,
    },
    exposure: 1.03,
    environmentIntensityScale: 0.76,
    bloom: { strengthScale: 1.1, radiusScale: 1.08, thresholdOffset: -0.04 },
    sky: {
      zenith: 0x12071c,
      midSky: 0x260f36,
      horizon: 0x3b194d,
      horizonGlow: 0x8a3268,
      nadir: 0x14081e,
      auroraA: 0x54c6d8,
      auroraB: 0xe64ca8,
      lunar: 0xffd89e,
    },
    particles: {
      petals: { density: 0.75, opacity: 0.85 },
      lanterns: { density: 0.0, opacity: 0.0 },
      fountainSparkles: { density: 0.0, opacity: 0.0 },
      fireflies: { density: 0.65, opacity: 0.75 },
      fireworks: { density: 0.0, opacity: 0.0 },
    },
  }),

  gothic_hall: definePreset('gothic_hall', {
    enclosed: true,
    fog: {
      heightBase: 0,
      heightFalloff: 0,
      density: 0.0068,
      nearColor: 0x3a2114,
      horizonColor: 0x4f2c16,
      sceneDensity: 0.0068,
      altitudeStrength: 0,
      vistaDensity: null,
    },
    lights: {
      keyColor: 0xffc67a,
      keyIntensity: 0.88,
      rimVioletColor: 0x744c94,
      rimVioletIntensity: 0.44,
      rimAquaColor: 0x2e7894,
      rimAquaIntensity: 0.22,
      accentColor: 0xff9438,
      accentIntensity: 2.6,
      hemiSkyColor: 0xf2c28a,
      hemiGroundColor: 0xad7e55,
      hemiIntensity: 1.22,
      personalColor: 0xffa63a,
      personalIntensity: 2.55,
      personalDistance: 24,
      personalDecay: 1.65,
    },
    exposure: 1.02,
    environmentIntensityScale: 0.78,
    bloom: {
      strengthScale: 1.35,
      radiusScale: 1.25,
      thresholdOffset: -0.15,
      minThreshold: 1.2,
    },
    sky: {
      zenith: 0x100908,
      midSky: 0x24140e,
      horizon: 0x3a2114,
      horizonGlow: 0x7a421e,
      nadir: 0x140b08,
      auroraA: 0xc48a54,
      auroraB: 0x9e5234,
      lunar: 0xffe0a8,
    },
    particles: {
      petals: { density: 0.2, opacity: 0.25 },
      lanterns: { density: 0.0, opacity: 0.0 },
      fountainSparkles: { density: 0.0, opacity: 0.0 },
      fireflies: { density: 0.45, opacity: 0.55 },
      fireworks: { density: 0.0, opacity: 0.0 },
    },
  }),
});

export const ZONE_ATMOSPHERE_PRESET_KEYS = Object.freeze(Object.keys(ZONE_ATMOSPHERE_PRESETS));

export function isZoneAtmospherePreset(key) {
  return typeof key === 'string' && Object.hasOwn(ZONE_ATMOSPHERE_PRESETS, key);
}

export function getZoneAtmospherePreset(mood = 'outdoor') {
  if (typeof mood === 'string' && Object.hasOwn(ZONE_ATMOSPHERE_PRESETS, mood)) {
    return ZONE_ATMOSPHERE_PRESETS[mood];
  }
  return ZONE_ATMOSPHERE_PRESETS.plaza_fiesta;
}

const GOTHIC_CASTLE_EXTERIOR_RE =
  /(?:viaducto\s+g[oó]tico|(?:portal|patio)\s+del\s+castillo|almena\s+norte|balc[oó]n\s+(?:oeste|este)|galer[ií]a\s+(?:oeste|este)|escalera\s+(?:oeste|este|de\s+la\s+torre)|torre\s+del\s+reloj\s+y\s+astronom[ií]a|torre[oó]n\s+(?:suroeste|sureste|noroeste|noreste))/i;

const WIZARDING_VILLAGE_REGION_RE =
  /(?:portal\s+del\s+callej[oó]n\s+m[aá]gico|callej[oó]n\s+del\s+encanto|plaza\s+del\s+caldero\s+estelar|wizarding[\s_-]+village)/i;

export function resolveDistrictAmbientTheme(regionName = '', floor = 0) {
  const name = typeof regionName === 'string' ? regionName.trim().toLowerCase() : '';
  if (name) {
    if (isGothicHallRegion(name) || GOTHIC_CASTLE_EXTERIOR_RE.test(name)) {
      return 'gothic_cathedral';
    }
    if (WIZARDING_VILLAGE_REGION_RE.test(name)) {
      return 'wizarding_village';
    }
    if (
      name.includes('café') ||
      name.includes('cafe') ||
      name.includes('chocolatería') ||
      name.includes('chocolateria') ||
      name.includes('panadería') ||
      name.includes('panaderia') ||
      name.includes('abuelita') ||
      name.includes('artista')
    ) {
      return 'cafe_bolero';
    }
    if (
      name.includes('marigold bridge') ||
      name.includes('puente de flores') ||
      name.includes('arrival') ||
      name.includes('gate stair')
    ) {
      return 'bridge_overture';
    }
    if (
      name.includes('cenote') ||
      name.includes('cave') ||
      name.includes('túnel') ||
      name.includes('tunel') ||
      name.includes('tunnel') ||
      name.includes('alebrije') ||
      name.includes('cristal')
    ) {
      return 'cenote_mystic';
    }
    if (
      name.includes('estación') ||
      name.includes('estacion') ||
      name.includes('station') ||
      name.includes('teleférico') ||
      name.includes('teleferico') ||
      name.includes('consejo') ||
      name.includes('sala mirador')
    ) {
      return 'station_promenade';
    }
    if (
      name.includes('panteón') ||
      name.includes('panteon') ||
      name.includes('mausoleo') ||
      name.includes('velas') ||
      name.includes('mirador de las estrellas')
    ) {
      return 'panteon_serenade';
    }
    if (
      name.includes('supermercado') ||
      name.includes('mercado') ||
      name.includes('guitarra') ||
      name.includes('comercio') ||
      name.includes('música') ||
      name.includes('musica') ||
      name.includes('lower city') ||
      name.includes('ciudad baja')
    ) {
      return 'carnival_mercado';
    }
    if (
      name.includes('lantern quarter') ||
      name.includes('lantern balcony') ||
      name.includes('crown') ||
      name.includes('sky stair') ||
      name.includes('terrace') ||
      name.includes('east hills') ||
      name.includes('west hills') ||
      name.includes('reloj') ||
      name.includes('linterna') ||
      name.includes('arco') ||
      name.includes('ocaso') ||
      name.includes('mirador') ||
      name.includes('gallery') ||
      name.includes('rest lounge') ||
      name.includes('sueños') ||
      name.includes('suenos') ||
      name.includes('farol')
    ) {
      return 'sky_carousel';
    }
    if (
      name.includes('plaza') ||
      name.includes('lantern street') ||
      name.includes('belfry') ||
      name.includes('palacio') ||
      name.includes('gimnasio') ||
      name.includes('gym') ||
      name.includes('passage') ||
      name.includes('lookout') ||
      name.includes('east stair') ||
      name.includes('west stair') ||
      name.includes('flores')
    ) {
      return 'plaza_fiesta';
    }
  }

  const z = Number.isFinite(floor) ? floor : 0;
  if (z < 0) return 'carnival_mercado';
  if (z >= 15) return 'panteon_serenade';
  if (z >= 5) return 'sky_carousel';
  return 'plaza_fiesta';
}

function readExplicitPresetMeta(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const candidate = meta.atmospherePreset ?? meta.atmosphere ?? meta.mood ?? null;
  if (typeof candidate !== 'string') return null;
  const normalized = candidate.trim().toLowerCase();
  return isZoneAtmospherePreset(normalized) ? normalized : null;
}

/**
 * Shared district-to-preset resolver covering all 10 district themes plus enclosed presets
 * (`cave`, `tunnel`, `gothic_hall`), honoring optional region metadata from `shared/district.json`.
 */
export function resolveZoneAtmospherePreset({
  regionName = '',
  regionMeta = null,
  spotKind = '',
  floor = 0,
  fallbackPreset = 'plaza_fiesta',
} = {}) {
  const explicit = readExplicitPresetMeta(regionMeta);
  if (explicit) return explicit;

  const normalizedSpotKind = typeof spotKind === 'string' ? spotKind.trim().toLowerCase() : '';
  const name = typeof regionName === 'string' ? regionName.trim() : '';
  const lower = name.toLowerCase();

  if (normalizedSpotKind === 'cave' || lower === 'cenote crystal cave') {
    return 'cave';
  }
  if (normalizedSpotKind === 'tunnel' || lower === 'marigold vault tunnel') {
    return 'tunnel';
  }
  if (
    isGothicHallSpotKind(normalizedSpotKind) ||
    isGothicHallRegion(name) ||
    regionMeta?.kind === 'candlelit-hall'
  ) {
    return 'gothic_hall';
  }

  const theme = resolveDistrictAmbientTheme(name, floor);
  if (isZoneAtmospherePreset(theme)) return theme;
  return isZoneAtmospherePreset(fallbackPreset) ? fallbackPreset : 'plaza_fiesta';
}

/**
 * Boundary hysteresis controller that prevents rapid atmosphere preset oscillation when
 * walking back and forth across a region edge, while committing immediately on initial
 * spawn or teleports (> teleportDistance).
 */
export function createZonePresetHysteresis({
  dwellMs = 350,
  minDistance = 2.0,
  teleportDistance = 12.0,
} = {}) {
  let activePreset = null;
  let pendingPreset = null;
  let pendingSinceMs = 0;
  let pendingOriginX = 0;
  let pendingOriginNorth = 0;
  let hasLastPos = false;
  let lastX = 0;
  let lastNorth = 0;
  let lastFloor = 0;

  return {
    update({ preset, x = 0, north = 0, floor = 0, nowMs = 0 } = {}) {
      const resolved = isZoneAtmospherePreset(preset) ? preset : 'plaza_fiesta';
      const px = Number.isFinite(x) ? x : 0;
      const pn = Number.isFinite(north) ? north : 0;
      const pf = Number.isFinite(floor) ? floor : 0;
      const t = Number.isFinite(nowMs) ? nowMs : 0;

      if (activePreset === null) {
        activePreset = resolved;
        pendingPreset = null;
        hasLastPos = true;
        lastX = px;
        lastNorth = pn;
        lastFloor = pf;
        return activePreset;
      }

      const stepDist = hasLastPos ? Math.hypot(px - lastX, pn - lastNorth, pf - lastFloor) : 0;
      hasLastPos = true;
      lastX = px;
      lastNorth = pn;
      lastFloor = pf;

      if (stepDist >= teleportDistance) {
        activePreset = resolved;
        pendingPreset = null;
        return activePreset;
      }

      if (resolved === activePreset) {
        pendingPreset = null;
        return activePreset;
      }

      if (resolved !== pendingPreset) {
        pendingPreset = resolved;
        pendingSinceMs = t;
        pendingOriginX = px;
        pendingOriginNorth = pn;
        return activePreset;
      }

      const elapsed = t - pendingSinceMs;
      const edgeDist = Math.hypot(px - pendingOriginX, pn - pendingOriginNorth);
      if (elapsed >= dwellMs || edgeDist >= minDistance) {
        activePreset = resolved;
        pendingPreset = null;
      }
      return activePreset;
    },
    reset() {
      activePreset = null;
      pendingPreset = null;
      pendingSinceMs = 0;
      hasLastPos = false;
    },
    get activePreset() {
      return activePreset;
    },
  };
}
