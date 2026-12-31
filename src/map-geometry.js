import { deriveGothicColliders } from '../shared/gothic-colliders.js';
import { gothicModules, quads, transit, walks, wizardingModules } from '../shared/navigation.js';
import { deriveWizardingColliders } from '../shared/wizarding-colliders.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

export function resolveMapSurfaces(options = {}) {
  const {
    walks: sourceWalks = walks,
    quads: sourceQuads = quads,
    gothicModules: sourceGothicModules = gothicModules,
    wizardingModules: sourceWizardingModules = wizardingModules,
  } = options && typeof options === 'object' ? options : {};
  const baseWalks = Array.isArray(sourceWalks) ? sourceWalks : [];
  const baseQuads = Array.isArray(sourceQuads) ? sourceQuads : [];
  const gothic = deriveGothicColliders(sourceGothicModules);
  const wizarding = deriveWizardingColliders(sourceWizardingModules);
  return {
    walks:
      gothic.walks.length || wizarding.walks.length
        ? [...baseWalks, ...gothic.walks, ...wizarding.walks]
        : baseWalks,
    quads:
      gothic.quads.length || wizarding.quads.length
        ? [...baseQuads, ...gothic.quads, ...wizarding.quads]
        : baseQuads,
  };
}

export function buildMapGeometry(options = {}) {
  const { walks: mergedWalks, quads: mergedQuads } = resolveMapSurfaces(options);
  const sourceTransit =
    options && typeof options === 'object' && options.transit !== undefined
      ? options.transit
      : transit;
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  const footprints = new Map();
  for (const [, x0, x1, n0, n1, floor, end = floor] of mergedWalks) {
    west = Math.min(west, x0);
    east = Math.max(east, x1);
    south = Math.min(south, n0);
    north = Math.max(north, n1);
    const outline = `M${x0},${n0}H${x1}V${n1}H${x0}Z`;
    const raised = Math.max(floor, end) > 2.7;
    if (raised || !footprints.has(outline)) footprints.set(outline, raised);
  }
  for (const [, ax, ay, bx, by, cx, cy, dx, dy, h0, h1 = h0] of mergedQuads) {
    west = Math.min(west, ax, bx, cx, dx);
    east = Math.max(east, ax, bx, cx, dx);
    south = Math.min(south, ay, by, cy, dy);
    north = Math.max(north, ay, by, cy, dy);
    const outline = `M${ax},${ay}L${bx},${by}L${cx},${cy}L${dx},${dy}Z`;
    const raised = Math.max(h0, h1) > 2.7;
    if (raised || !footprints.has(outline)) footprints.set(outline, raised);
  }
  const street = [];
  const raised = [];
  for (const [outline, high] of footprints) (high ? raised : street).push(outline);

  const trolleyPath = sourceTransit?.trolley?.points?.length
    ? `${sourceTransit.trolley.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0]},${p[1]}`).join('')}Z`
    : '';

  const cablePaths = (sourceTransit?.cablecars ?? [])
    .filter((line) => line.points?.length)
    .map((line) => line.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0]},${p[1]}`).join(''));

  const padX = 36;
  const padTop = 28;
  const padBottom = 20;
  const vbX = west - padX;
  const vbY = -north - padTop;
  const vbW = east - west + padX * 2;
  const vbH = north - south + padTop + padBottom;

  return {
    bounds: { west, east, south, north, vbX, vbY, vbW, vbH },
    streetPath: street.join(''),
    raisedPath: raised.join(''),
    trolleyPath,
    cablePaths,
  };
}

export function getTransitLabelLayout(platform, bounds) {
  const eastEdge = bounds?.east ?? 254.65;
  if (platform.vx > eastEdge - 75) {
    return { x: -9, y: 3.5, anchor: 'end' };
  }
  if ((platform.totalSame ?? 1) > 1) {
    return { x: 19, y: 3.5, anchor: 'start' };
  }
  return { x: 9, y: 3.5, anchor: 'start' };
}

export function renderBaseMapPaths(container, geometry) {
  container.replaceChildren();
  if (geometry.streetPath) {
    container.append(svgEl('path', { d: geometry.streetPath, class: 'walk-route' }));
  }
  if (geometry.raisedPath) {
    container.append(
      svgEl('path', {
        d: geometry.raisedPath,
        class: 'walk-route high-route',
        'data-pattern': 'map-skyway-hatch',
      }),
    );
  }
  if (geometry.trolleyPath) {
    container.append(svgEl('path', { d: geometry.trolleyPath, class: 'transit-route' }));
  }
  for (const d of geometry.cablePaths) {
    container.append(svgEl('path', { d, class: 'cable-route' }));
  }
}
