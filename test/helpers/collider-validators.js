// Test-only schema and contract validators for Gothic castle modules,
// wizarding village modules, and expansion overlay discovery descriptors.
// Kept under test/helpers/ so shared runtime collider modules ship only
// production collider derivation logic.

import { finiteOr, positiveOr } from '../../shared/district-collider-primitives.js';
import { GOTHIC_CLEARANCE, GOTHIC_MODULE_KINDS } from '../../shared/gothic-colliders.js';
import { OVERLAY_COLLIDER_KINDS } from '../../shared/overlay-colliders.js';
import { WIZARDING_CLEARANCE, WIZARDING_MODULE_KINDS } from '../../shared/wizarding-colliders.js';

const GOTHIC_MODULE_KIND_SET = new Set(GOTHIC_MODULE_KINDS);
const WIZARDING_MODULE_KIND_SET = new Set(WIZARDING_MODULE_KINDS);
const OVERLAY_COLLIDER_KIND_SET = new Set(OVERLAY_COLLIDER_KINDS);

const OVERLAY_DISCOVERY_TYPES = new Set(['spot', 'transit', 'structural']);
const STRUCTURAL_OVERLAY_KINDS = new Set(['station-stair', 'terrace-bridge']);
const BOTTOM_LANDING_RAIL_SIDES = new Set(['left', 'right', 'back']);

export function validateGothicModule(def) {
  const errors = [];
  if (!def || typeof def !== 'object') {
    return ['gothic module must be an object'];
  }
  const id = typeof def.id === 'string' && def.id.trim() ? def.id : '<missing-id>';
  if (typeof def.id !== 'string' || !def.id.trim()) {
    errors.push('gothic module must specify a non-empty string id');
  }
  if (!GOTHIC_MODULE_KIND_SET.has(def.kind)) {
    errors.push(`gothic module "${id}" has unsupported kind "${def.kind}"`);
    return errors;
  }
  for (const coord of ['x', 'north', 'floor']) {
    if (def[coord] !== undefined && !Number.isFinite(def[coord])) {
      errors.push(`gothic module "${id}" has non-finite ${coord}`);
    }
  }
  if (def.yaw !== undefined && !Number.isFinite(def.yaw)) {
    errors.push(`gothic module "${id}" has non-finite yaw`);
  }

  // Enforce player-scale clearances when explicit dimensions are provided.
  if (def.kind === 'pointed-archway') {
    if (def.openingWidth !== undefined && def.openingWidth < GOTHIC_CLEARANCE.MIN_ARCH_WIDTH) {
      errors.push(
        `gothic module "${id}" openingWidth (${def.openingWidth}) must be >= ${GOTHIC_CLEARANCE.MIN_ARCH_WIDTH}m`,
      );
    }
    if (def.height !== undefined && def.height < GOTHIC_CLEARANCE.MIN_ARCH_HEIGHT) {
      errors.push(
        `gothic module "${id}" height (${def.height}) must be >= ${GOTHIC_CLEARANCE.MIN_ARCH_HEIGHT}m`,
      );
    }
  } else if (def.kind === 'ribbed-corridor' || def.kind === 'candlelit-hall') {
    if (def.width !== undefined && def.width < GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH) {
      errors.push(
        `gothic module "${id}" width (${def.width}) must be >= ${GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH}m`,
      );
    }
    if (def.height !== undefined && def.height < GOTHIC_CLEARANCE.MIN_CORRIDOR_HEIGHT) {
      errors.push(
        `gothic module "${id}" height (${def.height}) must be >= ${GOTHIC_CLEARANCE.MIN_CORRIDOR_HEIGHT}m`,
      );
    }
  } else if (def.kind === 'arched-viaduct') {
    if (def.width !== undefined && def.width < GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH) {
      errors.push(
        `gothic module "${id}" width (${def.width}) must be >= ${GOTHIC_CLEARANCE.MIN_CORRIDOR_WIDTH}m`,
      );
    }
  } else if (def.kind === 'conical-turret') {
    if (def.entryWidth !== undefined && (!Number.isFinite(def.entryWidth) || def.entryWidth < 0)) {
      errors.push(`gothic module "${id}" entryWidth must be a non-negative finite number`);
    }
    if (def.entryOffset !== undefined && !Number.isFinite(def.entryOffset)) {
      errors.push(`gothic module "${id}" has non-finite entryOffset`);
    }
  } else if (def.kind === 'gothic-staircase') {
    if (def.width !== undefined && def.width < GOTHIC_CLEARANCE.MIN_STAIR_WIDTH) {
      errors.push(
        `gothic module "${id}" width (${def.width}) must be >= ${GOTHIC_CLEARANCE.MIN_STAIR_WIDTH}m`,
      );
    }
    const run = positiveOr(def.run, 7.2);
    const rise = finiteOr(def.rise, 3.6);
    if (Math.abs(rise) / run > GOTHIC_CLEARANCE.MAX_STAIR_SLOPE) {
      errors.push(
        `gothic module "${id}" stair slope (${(Math.abs(rise) / run).toFixed(2)}) exceeds max ${GOTHIC_CLEARANCE.MAX_STAIR_SLOPE}`,
      );
    }
    if (def.bottomLandingRailSides !== undefined) {
      if (!Array.isArray(def.bottomLandingRailSides)) {
        errors.push(`gothic module "${id}" bottomLandingRailSides must be an array`);
      } else {
        for (const side of def.bottomLandingRailSides) {
          if (!BOTTOM_LANDING_RAIL_SIDES.has(side)) {
            errors.push(`gothic module "${id}" has invalid bottomLandingRailSides entry "${side}"`);
          }
        }
      }
    }
  } else if (def.kind === 'clock-astronomy-tower') {
    if (def.upperDeckHeight !== undefined) {
      if (!Number.isFinite(def.upperDeckHeight) || def.upperDeckHeight <= 0) {
        errors.push(`gothic module "${id}" upperDeckHeight must be a positive finite number`);
      } else {
        const width = Math.max(4.4, positiveOr(def.width, 6.4));
        const wallT = positiveOr(def.wallThickness, 0.52);
        const innerHalf = Math.max(1.4, width * 0.5 - wallT);
        if (innerHalf < GOTHIC_CLEARANCE.MIN_STAIR_WIDTH + 0.5) {
          errors.push(
            `gothic module "${id}" width (${width}) is too narrow for an upper belfry helical stair`,
          );
        }
      }
    }
  } else if (def.kind === 'gothic-balcony') {
    if (def.width !== undefined && def.width < GOTHIC_CLEARANCE.MIN_BALCONY_WIDTH) {
      errors.push(
        `gothic module "${id}" width (${def.width}) must be >= ${GOTHIC_CLEARANCE.MIN_BALCONY_WIDTH}m`,
      );
    }
    if (def.depth !== undefined && def.depth < GOTHIC_CLEARANCE.MIN_BALCONY_DEPTH) {
      errors.push(
        `gothic module "${id}" depth (${def.depth}) must be >= ${GOTHIC_CLEARANCE.MIN_BALCONY_DEPTH}m`,
      );
    }
  }

  return errors;
}

export function validateGothicModules(modules = []) {
  if (!Array.isArray(modules)) {
    return { valid: false, errors: ['gothicModules must be an array'] };
  }
  const errors = [];
  const seenIds = new Set();
  for (let i = 0; i < modules.length; i++) {
    const def = modules[i];
    const modErrors = validateGothicModule(def);
    for (let j = 0; j < modErrors.length; j++) {
      errors.push(modErrors[j]);
    }
    if (typeof def?.id === 'string' && def.id.trim()) {
      if (seenIds.has(def.id)) {
        errors.push(`duplicate gothic module id "${def.id}"`);
      } else {
        seenIds.add(def.id);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

export function validateWizardingModule(def) {
  const errors = [];
  if (!def || typeof def !== 'object') {
    return ['wizarding module must be an object'];
  }
  const id = typeof def.id === 'string' && def.id.trim() ? def.id : '<missing-id>';
  if (typeof def.id !== 'string' || !def.id.trim()) {
    errors.push('wizarding module must specify a non-empty string id');
  }
  if (!WIZARDING_MODULE_KIND_SET.has(def.kind)) {
    errors.push(`wizarding module "${id}" has unsupported kind "${def.kind}"`);
    return errors;
  }
  for (const coord of ['x', 'north', 'floor', 'yaw']) {
    if (def[coord] !== undefined && !Number.isFinite(def[coord])) {
      errors.push(`wizarding module "${id}" has non-finite ${coord}`);
    }
  }

  if (def.kind === 'village-gateway') {
    if (
      def.openingWidth !== undefined &&
      def.openingWidth < WIZARDING_CLEARANCE.MIN_GATEWAY_WIDTH
    ) {
      errors.push(
        `wizarding module "${id}" openingWidth (${def.openingWidth}) must be >= ${WIZARDING_CLEARANCE.MIN_GATEWAY_WIDTH}m`,
      );
    }
    if (def.height !== undefined && def.height < WIZARDING_CLEARANCE.MIN_GATEWAY_HEIGHT) {
      errors.push(
        `wizarding module "${id}" height (${def.height}) must be >= ${WIZARDING_CLEARANCE.MIN_GATEWAY_HEIGHT}m`,
      );
    }
  } else if (def.kind === 'cobble-street') {
    if (def.width !== undefined && def.width < WIZARDING_CLEARANCE.MIN_STREET_WIDTH) {
      errors.push(
        `wizarding module "${id}" width (${def.width}) must be >= ${WIZARDING_CLEARANCE.MIN_STREET_WIDTH}m`,
      );
    }
    if (def.points !== undefined) {
      if (!Array.isArray(def.points) || def.points.length < 2) {
        errors.push(`wizarding module "${id}" points must be an array of at least 2 waypoints`);
      } else {
        for (let i = 0; i < def.points.length; i++) {
          const pt = def.points[i];
          if (
            !Array.isArray(pt) ||
            pt.length < 2 ||
            !Number.isFinite(pt[0]) ||
            !Number.isFinite(pt[1])
          ) {
            errors.push(`wizarding module "${id}" has invalid waypoint at index ${i}`);
          }
        }
      }
    }
  } else if (def.kind === 'village-square') {
    if (def.width !== undefined && def.width < WIZARDING_CLEARANCE.MIN_SQUARE_WIDTH) {
      errors.push(
        `wizarding module "${id}" width (${def.width}) must be >= ${WIZARDING_CLEARANCE.MIN_SQUARE_WIDTH}m`,
      );
    }
    if (def.depth !== undefined && def.depth < WIZARDING_CLEARANCE.MIN_SQUARE_DEPTH) {
      errors.push(
        `wizarding module "${id}" depth (${def.depth}) must be >= ${WIZARDING_CLEARANCE.MIN_SQUARE_DEPTH}m`,
      );
    }
  }

  return errors;
}

export function validateWizardingModules(modules = []) {
  if (!Array.isArray(modules)) {
    return { valid: false, errors: ['wizardingModules must be an array'] };
  }
  const errors = [];
  const seenIds = new Set();
  for (let i = 0; i < modules.length; i++) {
    const def = modules[i];
    const modErrors = validateWizardingModule(def);
    for (let j = 0; j < modErrors.length; j++) {
      errors.push(modErrors[j]);
    }
    if (typeof def?.id === 'string' && def.id.trim()) {
      if (seenIds.has(def.id)) {
        errors.push(`duplicate wizarding module id "${def.id}"`);
      } else {
        seenIds.add(def.id);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

export function validateOverlayDiscovery(overlay, { spotIds, transitPlatformIds } = {}) {
  const errors = [];
  if (!overlay || typeof overlay !== 'object') {
    return ['overlay must be an object'];
  }
  const id = overlay.id ?? '<missing-id>';
  const kind = overlay.kind;
  if (!OVERLAY_COLLIDER_KIND_SET.has(kind)) {
    errors.push(`overlay "${id}" has unsupported kind "${kind}"`);
  }
  const discovery = overlay.discovery;
  if (!discovery || typeof discovery !== 'object') {
    errors.push(`overlay "${id}" is missing a discovery descriptor`);
    return errors;
  }
  if (!OVERLAY_DISCOVERY_TYPES.has(discovery.type)) {
    errors.push(`overlay "${id}" has invalid discovery.type "${discovery.type}"`);
    return errors;
  }
  if (STRUCTURAL_OVERLAY_KINDS.has(kind)) {
    if (discovery.type !== 'structural') {
      errors.push(`structural overlay "${id}" (${kind}) must have discovery.type === "structural"`);
    }
  } else if (kind === 'trolley-infill-station') {
    if (discovery.type !== 'transit') {
      errors.push(`station overlay "${id}" must have discovery.type === "transit"`);
    } else if (typeof discovery.id !== 'string' || !discovery.id) {
      errors.push(`station overlay "${id}" must specify a non-empty discovery.id`);
    } else if (transitPlatformIds && !transitPlatformIds.has(discovery.id)) {
      errors.push(`station overlay "${id}" references unknown transit platform "${discovery.id}"`);
    }
  } else {
    if (discovery.type !== 'spot') {
      errors.push(`landmark overlay "${id}" (${kind}) must have discovery.type === "spot"`);
    } else if (typeof discovery.id !== 'string' || !discovery.id) {
      errors.push(`landmark overlay "${id}" must specify a non-empty discovery.id`);
    } else if (spotIds && !spotIds.has(discovery.id)) {
      errors.push(`landmark overlay "${id}" references unknown spot "${discovery.id}"`);
    }
  }
  return errors;
}
