import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import draco3d from 'draco3dgltf';
import * as THREE from 'three';
import { getNodeInstanceTransforms, parseGlb } from '../scripts/optimize-city-glb.js';
import district from '../shared/district.json' with { type: 'json' };
import { canStand, floorAt } from '../shared/navigation.js';
import { deriveOverlayColliders } from '../shared/overlay-colliders.js';
import { buildExpansionOverlays } from '../src/expansion-overlays.js';
import { buildGothicCastleModules } from '../src/gothic-castle-modules.js';
import { setLocale } from '../src/i18n-core.js';
import { createNpcSystem } from '../src/npcs.js';
import { buildWizardingVillageModules } from '../src/wizarding-village-modules.js';
import { parseVisualAuditCliArgs } from './browser/visual-audit.js';
import {
  auditTransformDeterminants,
  auditTriangleMeshesCoplanar,
  extractBatchedGroupMeshes,
} from './helpers/geometry-audit.js';
import {
  VISUAL_AUDIT_CATEGORIES,
  VISUAL_AUDIT_EXPANSION_DISTRICTS,
  VISUAL_AUDIT_MANIFEST,
  VISUAL_AUDIT_REQUIRED_CABLE_RAMPS,
  validateVisualAuditManifest,
} from './helpers/visual-audit-manifest.js';

const rootDir = new URL('../', import.meta.url);

// Explicit ratchet ceilings for pre-existing procedural cross-material coplanar pairs
// (dot > 0.99, plane delta <= 4 mm, overlap area >= 0.05 m²); new regressions fail CI immediately.
const GOTHIC_COPLANAR_RATCHET_MAX = 219;
const WIZARDING_COPLANAR_RATCHET_MAX = 0;

// ---------------------------------------------------------------------------
// 1. GLB integrity helpers (transforms, degenerate triangles, coplanar faces)
// ---------------------------------------------------------------------------

function auditGlbNodeTransforms(gltf, { minDeterminant = 1e-9, bin = null } = {}) {
  const issues = [];
  const nodes = gltf.nodes ?? [];

  for (let i = 0; i < nodes.length; i += 1) {
    const def = nodes[i];
    const name = def.name || `node-${i}`;
    for (const prop of ['translation', 'rotation', 'scale', 'matrix']) {
      if (!def[prop]) continue;
      if (!Array.isArray(def[prop]) || def[prop].some((v) => !Number.isFinite(v))) {
        issues.push({ nodeIndex: i, name, reason: `non-finite ${prop}` });
      }
    }
  }

  const visited = new Set();
  function walkNode(nodeIdx, parentMat) {
    if (visited.has(nodeIdx)) return;
    visited.add(nodeIdx);
    const def = nodes[nodeIdx];
    if (!def) return;
    const name = def.name || `node-${nodeIdx}`;
    const local = new THREE.Matrix4();
    if (Array.isArray(def.matrix) && def.matrix.length === 16) {
      local.fromArray(def.matrix);
    } else {
      const t = def.translation
        ? new THREE.Vector3().fromArray(def.translation)
        : new THREE.Vector3();
      const q = def.rotation
        ? new THREE.Quaternion().fromArray(def.rotation)
        : new THREE.Quaternion();
      const s = def.scale ? new THREE.Vector3().fromArray(def.scale) : new THREE.Vector3(1, 1, 1);
      local.compose(t, q, s);
    }
    const world = new THREE.Matrix4().multiplyMatrices(parentMat, local);
    const det = world.determinant();
    if (!Number.isFinite(det) || det <= minDeterminant) {
      const pos = new THREE.Vector3().setFromMatrixPosition(world);
      issues.push({
        nodeIndex: nodeIdx,
        name,
        reason: `invalid determinant (${det})`,
        position: [Number(pos.x.toFixed(3)), Number(pos.y.toFixed(3)), Number(pos.z.toFixed(3))],
      });
    }
    if (bin && def.extensions?.EXT_mesh_gpu_instancing?.attributes) {
      const instTransforms = getNodeInstanceTransforms(gltf, bin, def) ?? [];
      const instLocal = new THREE.Matrix4();
      const instWorld = new THREE.Matrix4();
      const instP = new THREE.Vector3();
      const instQ = new THREE.Quaternion();
      const instS = new THREE.Vector3();
      for (let k = 0; k < instTransforms.length; k += 1) {
        const tr = instTransforms[k];
        for (const prop of ['translation', 'rotation', 'scale']) {
          if (tr[prop]?.some((v) => !Number.isFinite(v))) {
            issues.push({
              nodeIndex: nodeIdx,
              instanceIndex: k,
              name,
              reason: `non-finite ${prop}`,
            });
          }
        }
        instP.fromArray(tr.translation ?? [0, 0, 0]);
        instQ.fromArray(tr.rotation ?? [0, 0, 0, 1]);
        instS.fromArray(tr.scale ?? [1, 1, 1]);
        instLocal.compose(instP, instQ, instS);
        instWorld.multiplyMatrices(world, instLocal);
        const instDet = instWorld.determinant();
        if (!Number.isFinite(instDet) || instDet <= minDeterminant) {
          const pos = new THREE.Vector3().setFromMatrixPosition(instWorld);
          issues.push({
            nodeIndex: nodeIdx,
            instanceIndex: k,
            name,
            reason: `invalid instance determinant (${instDet})`,
            position: [
              Number(pos.x.toFixed(3)),
              Number(pos.y.toFixed(3)),
              Number(pos.z.toFixed(3)),
            ],
          });
        }
      }
    }
    for (const childIdx of def.children ?? []) {
      walkNode(childIdx, world);
    }
  }

  const sceneNodes = gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? [];
  const identity = new THREE.Matrix4();
  for (const rootIdx of sceneNodes) {
    walkNode(rootIdx, identity);
  }

  return { nodeCount: nodes.length, issues };
}

async function decodeGlbMeshesWithDraco(glbBuffer) {
  const { gltf, bin } = parseGlb(glbBuffer);
  const decModule = await draco3d.createDecoderModule({});
  const decoder = new decModule.Decoder();

  const meshes = (gltf.meshes ?? []).map((meshDef, meshIdx) => ({
    meshIndex: meshIdx,
    name: meshDef.name || `mesh-${meshIdx}`,
    primitives: (meshDef.primitives ?? []).map((prim, primIdx) => {
      const ext = prim.extensions?.KHR_draco_mesh_compression;
      if (!ext) {
        throw new Error(
          `Expected KHR_draco_mesh_compression on mesh[${meshIdx}].primitive[${primIdx}]`,
        );
      }
      const bv = gltf.bufferViews[ext.bufferView];
      const data = new Int8Array(bin.buffer, bin.byteOffset + (bv.byteOffset || 0), bv.byteLength);
      const dbuf = new decModule.DecoderBuffer();
      dbuf.Init(data, data.length);
      const dracoMesh = new decModule.Mesh();
      const status = decoder.DecodeBufferToMesh(dbuf, dracoMesh);
      if (!status.ok()) {
        decModule.destroy(dracoMesh);
        decModule.destroy(dbuf);
        throw new Error(`Draco decode failed on mesh[${meshIdx}]: ${status.error_msg()}`);
      }

      const numPoints = dracoMesh.num_points();
      const numFaces = dracoMesh.num_faces();
      const posAttr = decoder.GetAttributeByUniqueId(dracoMesh, ext.attributes.POSITION);
      const posData = new decModule.DracoFloat32Array();
      decoder.GetAttributeFloatForAllPoints(dracoMesh, posAttr, posData);
      const positions = new Float32Array(numPoints * 3);
      for (let i = 0; i < numPoints * 3; i += 1) {
        positions[i] = posData.GetValue(i);
      }

      const indices = new Uint32Array(numFaces * 3);
      const ia = new decModule.DracoInt32Array();
      for (let i = 0; i < numFaces; i += 1) {
        decoder.GetFaceFromMesh(dracoMesh, i, ia);
        indices[i * 3] = ia.GetValue(0);
        indices[i * 3 + 1] = ia.GetValue(1);
        indices[i * 3 + 2] = ia.GetValue(2);
      }

      decModule.destroy(ia);
      decModule.destroy(posData);
      decModule.destroy(dracoMesh);
      decModule.destroy(dbuf);

      return {
        primitiveIndex: primIdx,
        materialIndex: prim.material ?? -1,
        materialName:
          prim.material !== undefined
            ? (gltf.materials?.[prim.material]?.name ?? `material-${prim.material}`)
            : 'unassigned',
        positions,
        indices,
      };
    }),
  }));

  decModule.destroy(decoder);
  return { gltf, bin, meshes };
}

function auditDecodedMeshTriangles(
  meshes,
  {
    minArea = 1e-10,
    normalDotThreshold = 0.99,
    planeTolerance = 0.004,
    minOverlapArea = 0.05,
    maxSamples = 20,
  } = {},
) {
  return auditTriangleMeshesCoplanar(meshes, {
    minArea,
    normalDotThreshold,
    planeTolerance,
    minOverlapArea,
    maxSamples,
  });
}

// ---------------------------------------------------------------------------
// 2. Overlay grounding, 3D overlap, and visual-vs-collider yaw parity helpers
// ---------------------------------------------------------------------------

function extractOverlayInstances(built) {
  built.group.updateMatrixWorld(true);
  const mat = new THREE.Matrix4();
  const combined = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const tmpBox = new THREE.Box3();
  const instances = [];
  const totalBox = new THREE.Box3();

  built.group.traverse((child) => {
    if (!child.isBatchedMesh || child.name.endsWith('_far')) return;
    const matHex = child.material.color.getHex();
    const isLantern = child.material.emissiveIntensity === 1.25;
    const isTrim = !isLantern && child.material.emissive.getHex() === 0x3a2040;
    const bucketKind = isLantern
      ? 'lantern'
      : isTrim
        ? 'trim'
        : matHex === 0x3b2854
          ? 'stone'
          : 'iron';

    for (let i = 0; i < child.instanceCount; i += 1) {
      child.getMatrixAt(i, mat);
      combined.multiplyMatrices(child.matrixWorld, mat);
      combined.decompose(pos, quat, scale);
      const geoId = child.getGeometryIdAt(i);
      const worldBox = child.getBoundingBoxAt(geoId, tmpBox)?.clone() ?? new THREE.Box3();
      if (!worldBox.isEmpty()) {
        worldBox.applyMatrix4(combined);
        totalBox.union(worldBox);
      }
      instances.push({
        bucketKind,
        pos: pos.clone(),
        quat: quat.clone(),
        scale: scale.clone(),
        box: worldBox,
      });
    }
  });

  return { instances, totalBox };
}

function auditOverlayPierAndPartGrounding(
  overlays,
  { maxGapM = 0.05, buildOverlays = buildExpansionOverlays } = {},
) {
  const failures = [];

  for (const def of overlays) {
    const scene = new THREE.Scene();
    const built = buildOverlays(scene, [def]);
    const { instances, totalBox } = extractOverlayInstances(built);
    built.dispose();

    if (instances.length === 0 || totalBox.isEmpty()) {
      failures.push({ id: def.id, kind: def.kind, reason: 'built zero geometry instances' });
      continue;
    }

    if (def.kind === 'trolley-infill-station') {
      const groundFloor = Number.isFinite(def.groundFloor) ? def.groundFloor : def.floor - 6;
      const deck = def.deck;
      const deckW = Math.max(1, deck.x1 - deck.x0);
      const deckD = Math.max(1, deck.n1 - deck.n0);
      const insetX = Math.min(0.6, deckW * 0.12);
      const insetN = Math.min(0.6, deckD * 0.12);
      const pierCoords = [];
      for (const px of [deck.x0 + insetX, deck.x1 - insetX]) {
        for (const pz of [-(deck.n0 + insetN), -(deck.n1 - insetN)]) {
          pierCoords.push({ label: 'viaduct', x: px, z: pz });
        }
      }
      if (Array.isArray(def.towerBounds) && def.towerBounds.length >= 4) {
        const [tx0, tx1, tn0, tn1] = def.towerBounds;
        for (const tx of [tx0 + 0.16, tx1 - 0.16]) {
          for (const tz of [-(tn0 + 0.16), -(tn1 - 0.16)]) {
            pierCoords.push({ label: 'tower', x: tx, z: tz });
          }
        }
      }

      for (const pier of pierCoords) {
        const matching = instances.filter(
          (it) =>
            it.bucketKind === 'stone' &&
            Math.hypot(it.pos.x - pier.x, it.pos.z - pier.z) < 0.08 &&
            it.box.min.y < def.floor,
        );
        if (matching.length === 0) {
          failures.push({
            id: def.id,
            kind: def.kind,
            reason: `missing ${pier.label} pier at (${pier.x.toFixed(2)}, ${(-pier.z).toFixed(2)})`,
          });
          continue;
        }
        const lowestY = Math.min(...matching.map((it) => it.box.min.y));
        const gap = lowestY - groundFloor;
        if (gap > maxGapM) {
          failures.push({
            id: def.id,
            kind: def.kind,
            reason: `${pier.label} pier floats by ${gap.toFixed(3)}m above groundFloor=${groundFloor} at (${pier.x.toFixed(2)}, ${(-pier.z).toFixed(2)})`,
          });
        }
      }
    } else if (def.kind === 'station-stair') {
      const targetBottom = Math.min(def.z0, def.z1);
      const gap = totalBox.min.y - targetBottom;
      if (gap > maxGapM) {
        failures.push({
          id: def.id,
          kind: def.kind,
          reason: `stair geometry floats by ${gap.toFixed(3)}m above base=${targetBottom}`,
        });
      }
    } else if (Number.isFinite(def.floor)) {
      const gap = totalBox.min.y - def.floor;
      if (gap > maxGapM) {
        failures.push({
          id: def.id,
          kind: def.kind,
          reason: `overlay base floats by ${gap.toFixed(3)}m above floor=${def.floor}`,
        });
      }
    }
  }

  return { checkedCount: overlays.length, failures };
}

function auditOverlay3dOverlaps(
  overlays,
  { overlapEpsilonM = 1e-3, maxBridgeAbutmentOverlapM = 0.25 } = {},
) {
  const boxes = [];
  for (const def of overlays) {
    const scene = new THREE.Scene();
    const built = buildExpansionOverlays(scene, [def]);
    const { totalBox } = extractOverlayInstances(built);
    built.dispose();
    boxes.push({ id: def.id, kind: def.kind, box: totalBox });
  }

  const unexpectedOverlaps = [];
  for (let i = 0; i < boxes.length; i += 1) {
    const a = boxes[i];
    if (a.box.isEmpty()) continue;
    for (let j = i + 1; j < boxes.length; j += 1) {
      const b = boxes[j];
      if (b.box.isEmpty()) continue;
      const ox = Math.min(a.box.max.x, b.box.max.x) - Math.max(a.box.min.x, b.box.min.x);
      const oy = Math.min(a.box.max.y, b.box.max.y) - Math.max(a.box.min.y, b.box.min.y);
      const oz = Math.min(a.box.max.z, b.box.max.z) - Math.max(a.box.min.z, b.box.min.z);
      if (ox <= overlapEpsilonM || oy <= overlapEpsilonM || oz <= overlapEpsilonM) continue;

      // Adjacent terrace-bridge spans intentionally share narrow corner landing abutments.
      const isBridgeAbutment =
        a.kind === 'terrace-bridge' &&
        b.kind === 'terrace-bridge' &&
        Math.min(ox, oz) <= maxBridgeAbutmentOverlapM;
      if (isBridgeAbutment) continue;

      unexpectedOverlaps.push({
        a: a.id,
        b: b.id,
        overlap: [Number(ox.toFixed(3)), Number(oy.toFixed(3)), Number(oz.toFixed(3))],
        center: [
          Number(
            (
              (Math.max(a.box.min.x, b.box.min.x) + Math.min(a.box.max.x, b.box.max.x)) *
              0.5
            ).toFixed(2),
          ),
          Number(
            (
              (Math.max(a.box.min.y, b.box.min.y) + Math.min(a.box.max.y, b.box.max.y)) *
              0.5
            ).toFixed(2),
          ),
          Number(
            (
              -(Math.max(a.box.min.z, b.box.min.z) + Math.min(a.box.max.z, b.box.max.z)) * 0.5
            ).toFixed(2),
          ),
        ],
      });
    }
  }

  return { checkedCount: overlays.length, unexpectedOverlaps };
}

function normalizeAngleModPi(rad) {
  let a = ((rad % Math.PI) + Math.PI) % Math.PI;
  if (a > Math.PI * 0.5) a = Math.PI - a;
  return a;
}

function extractVisualYawFromQuat(quat) {
  const xAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(quat);
  // In world X/North coordinates, north = -z, so local +X maps to (xAxis.x, -xAxis.z).
  return Math.atan2(-xAxis.z, xAxis.x);
}

function auditOverlayYawParity(
  overlays,
  { deriveColliders = deriveOverlayColliders, maxYawDiffRad = 0.01 } = {},
) {
  const mismatches = [];
  let auditedCount = 0;

  for (const def of overlays) {
    if (def.kind !== 'plaza-kiosk' && def.kind !== 'casa-hearth' && def.kind !== 'cafe-terrace') {
      continue;
    }
    auditedCount += 1;
    const derived = deriveColliders([def]);
    const scene = new THREE.Scene();
    const built = buildExpansionOverlays(scene, [def]);
    const { instances } = extractOverlayInstances(built);
    built.dispose();

    if (def.kind === 'plaza-kiosk') {
      const stoneBase = instances.find((it) => it.bucketKind === 'stone');
      const visualYaw = extractVisualYawFromQuat(stoneBase.quat);
      const colliderYaw =
        derived.obbs.length === 1 ? Math.atan2(derived.obbs[0][5], derived.obbs[0][4]) : 0;
      const diff = normalizeAngleModPi(visualYaw - colliderYaw);
      if (diff > maxYawDiffRad) {
        mismatches.push({
          id: def.id,
          kind: def.kind,
          x: def.x,
          north: def.north,
          visualYawRad: Number(visualYaw.toFixed(4)),
          colliderYawRad: Number(colliderYaw.toFixed(4)),
          diffRad: Number(diff.toFixed(4)),
        });
      }
    } else if (def.kind === 'casa-hearth') {
      const stonePlinth = instances.find((it) => it.bucketKind === 'stone');
      const visualYaw = extractVisualYawFromQuat(stonePlinth.quat);
      let colliderYaw = 0;
      if (derived.obbs.length === 1) {
        colliderYaw = Math.atan2(derived.obbs[0][5], derived.obbs[0][4]);
      } else if (derived.circles.length >= 2) {
        const [x0, n0] = derived.circles[0];
        const [x1, n1] = derived.circles[1];
        colliderYaw = Math.atan2(n1 - n0, x1 - x0);
      }
      const diff = normalizeAngleModPi(visualYaw - colliderYaw);
      if (diff > maxYawDiffRad) {
        mismatches.push({
          id: def.id,
          kind: def.kind,
          x: def.x,
          north: def.north,
          visualYawRad: Number(visualYaw.toFixed(4)),
          colliderYawRad: Number(colliderYaw.toFixed(4)),
          diffRad: Number(diff.toFixed(4)),
        });
      }
    } else if (def.kind === 'cafe-terrace') {
      // Compare angle between the two cafe tables in visual geometry vs collider circles.
      const trimItems = instances.filter((it) => it.bucketKind === 'trim');
      const visualTables = trimItems.slice(4);
      const colliderTables = derived.circles.slice(-2);
      if (visualTables.length === 2 && colliderTables.length === 2) {
        const visualYaw = Math.atan2(
          -visualTables[1].pos.z - -visualTables[0].pos.z,
          visualTables[1].pos.x - visualTables[0].pos.x,
        );
        const colliderYaw = Math.atan2(
          colliderTables[1][1] - colliderTables[0][1],
          colliderTables[1][0] - colliderTables[0][0],
        );
        const diff = normalizeAngleModPi(visualYaw - colliderYaw);
        if (diff > maxYawDiffRad) {
          mismatches.push({
            id: def.id,
            kind: def.kind,
            x: def.x,
            north: def.north,
            visualYawRad: Number(visualYaw.toFixed(4)),
            colliderYawRad: Number(colliderYaw.toFixed(4)),
            diffRad: Number(diff.toFixed(4)),
          });
        }
      }
    }
  }

  return { auditedCount, mismatches };
}

// ---------------------------------------------------------------------------
// 3. .npc-tag CSS & localized NPC label bounds helpers
// ---------------------------------------------------------------------------

function auditNpcTagCss(css, { maxWidthPxCeiling = 260 } = {}) {
  const errors = [];

  const sharedBlockMatch = css.match(/\.avatar-name,\s*\.npc-tag\s*\{([^}]*)\}/s);
  if (!sharedBlockMatch) {
    errors.push('Missing shared .avatar-name, .npc-tag CSS rule');
  } else {
    const body = sharedBlockMatch[1];
    const maxWidthMatch = body.match(/max-width:\s*(\d+)px;/);
    if (!maxWidthMatch) {
      errors.push('.npc-tag shared rule is missing max-width');
    } else if (Number(maxWidthMatch[1]) > maxWidthPxCeiling) {
      errors.push(
        `.npc-tag max-width (${maxWidthMatch[1]}px) exceeds ceiling (${maxWidthPxCeiling}px)`,
      );
    }
    if (!/overflow:\s*hidden;/.test(body)) {
      errors.push('.npc-tag shared rule is missing overflow: hidden');
    }
    if (!/white-space:\s*nowrap;/.test(body)) {
      errors.push('.npc-tag shared rule is missing white-space: nowrap');
    }
  }

  const npcTagRuleMatch = css.match(/(?<!,\s*)\.npc-tag\s*\{([^}]*)\}/s);
  if (!npcTagRuleMatch) {
    errors.push('Missing dedicated .npc-tag CSS rule');
  } else {
    const body = npcTagRuleMatch[1];
    if (!/font-size:\s*\d+px;/.test(body)) {
      errors.push('.npc-tag rule is missing explicit font-size');
    }
    if (!/padding:\s*[^;]+;/.test(body)) {
      errors.push('.npc-tag rule is missing explicit padding');
    }
  }

  const npcTagTextMatch = css.match(/\.npc-tag-text\s*\{([^}]*)\}/s);
  if (!npcTagTextMatch) {
    errors.push('Missing .npc-tag-text CSS rule');
  } else {
    const body = npcTagTextMatch[1];
    for (const required of [
      ['overflow: hidden', /overflow:\s*hidden;/],
      ['text-overflow: ellipsis', /text-overflow:\s*ellipsis;/],
      ['white-space: nowrap', /white-space:\s*nowrap;/],
      ['min-width: 0', /min-width:\s*0;/],
    ]) {
      if (!required[1].test(body)) {
        errors.push(`.npc-tag-text rule is missing ${required[0]}`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

function auditNpcLabelBounds(labels, { maxChars = 64 } = {}) {
  const issues = [];
  for (const item of labels) {
    if (typeof item.text !== 'string' || item.text.trim().length === 0) {
      issues.push({ id: item.id, locale: item.locale, reason: 'empty label text' });
      continue;
    }
    if (item.text.length > maxChars) {
      issues.push({
        id: item.id,
        locale: item.locale,
        length: item.text.length,
        text: item.text,
        reason: `label length ${item.text.length} exceeds bound ${maxChars}`,
      });
    }
    if (!item.wrappedInTextSpan) {
      issues.push({
        id: item.id,
        locale: item.locale,
        reason: 'label missing .npc-tag-text ellipsis wrapper',
      });
    }
  }
  return { checkedCount: labels.length, issues };
}

function collectLocalizedNpcLabels(locales = ['en', 'ko']) {
  const prevDoc = globalThis.document;
  const makeNode = (tag) => {
    const children = [];
    const attrs = new Map();
    return {
      tagName: String(tag).toUpperCase(),
      className: '',
      textContent: '',
      hidden: false,
      children,
      style: {
        setProperty() {},
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      append(...nodes) {
        children.push(...nodes);
      },
      remove() {},
    };
  };
  globalThis.document = { createElement: makeNode };
  const collected = [];
  try {
    for (const locale of locales) {
      setLocale(locale);
      const scene = new THREE.Scene();
      const names = makeNode('div');
      const npcSys = createNpcSystem(scene, names);
      for (const agent of npcSys.getAgents()) {
        const textSpan = agent.label.children.find((c) => c.className === 'npc-tag-text');
        collected.push({
          id: agent.id,
          locale,
          text: textSpan ? textSpan.textContent : agent.label.textContent,
          wrappedInTextSpan: Boolean(textSpan),
        });
      }
      npcSys.dispose();
    }
  } finally {
    setLocale('en');
    globalThis.document = prevDoc;
  }
  return collected;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('ciudad.glb passes finite node transform, zero degenerate triangle, and zero coplanar different-material face audits', async () => {
  const glbBuffer = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const { gltf, bin, meshes } = await decodeGlbMeshesWithDraco(glbBuffer);

  const transformAudit = auditGlbNodeTransforms(gltf, { bin });
  assert.ok(transformAudit.nodeCount > 0, 'expected ciudad.glb to contain scene nodes');
  assert.equal(
    transformAudit.issues.length,
    0,
    `ciudad.glb has invalid node transforms: ${JSON.stringify(transformAudit.issues.slice(0, 5))}`,
  );

  const triAudit = auditDecodedMeshTriangles(meshes);
  assert.ok(
    triAudit.totalTriangles > 100_000,
    `expected >100k decoded triangles in ciudad.glb, got ${triAudit.totalTriangles}`,
  );
  assert.equal(
    triAudit.nonFiniteTriangles.length,
    0,
    `ciudad.glb has non-finite triangles: ${JSON.stringify(triAudit.nonFiniteTriangles)}`,
  );
  assert.equal(
    triAudit.degenerateTriangles.length,
    0,
    `ciudad.glb has degenerate triangles: ${JSON.stringify(triAudit.degenerateTriangles)}`,
  );
  assert.equal(
    triAudit.coplanarDiffMaterialFaces.length,
    0,
    `ciudad.glb has coplanar different-material faces: ${JSON.stringify(triAudit.coplanarDiffMaterialFaces)}`,
  );
});

test('GLB integrity auditors fail on synthetic invalid transforms, degenerate triangles, and coplanar different-material faces', () => {
  // 1. Non-finite transform & negative determinant
  const badGltf = {
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: 'broken-nan-node', translation: [Number.NaN, 0, 0] },
      { name: 'mirrored-node', scale: [-1, 1, 1] },
    ],
  };
  const badTransforms = auditGlbNodeTransforms(badGltf);
  assert.ok(
    badTransforms.issues.some((i) => i.name === 'broken-nan-node'),
    'expected non-finite node transform to fail audit',
  );
  assert.ok(
    badTransforms.issues.some((i) => i.name === 'mirrored-node'),
    'expected negative-determinant node transform to fail audit',
  );

  // 2. Degenerate triangle
  const degenAudit = auditDecodedMeshTriangles([
    {
      meshIndex: 0,
      name: 'synthetic-degen-mesh',
      primitives: [
        {
          primitiveIndex: 0,
          materialIndex: 0,
          materialName: 'mat-a',
          positions: new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]),
          indices: new Uint32Array([0, 1, 2]),
        },
      ],
    },
  ]);
  assert.equal(degenAudit.degenerateTriangles.length, 1);
  assert.equal(degenAudit.degenerateTriangles[0].mesh, 'synthetic-degen-mesh');

  // 3. Coplanar same-facing different-material triangles
  const coplanarAudit = auditDecodedMeshTriangles([
    {
      meshIndex: 0,
      name: 'synthetic-zfight-mesh',
      primitives: [
        {
          primitiveIndex: 0,
          materialIndex: 0,
          materialName: 'stone',
          positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]),
          indices: new Uint32Array([0, 1, 2]),
        },
        {
          primitiveIndex: 1,
          materialIndex: 1,
          materialName: 'trim',
          positions: new Float32Array([0, 0.0005, 0, 1, 0.0005, 0, 0, 0.0005, 1]),
          indices: new Uint32Array([0, 1, 2]),
        },
      ],
    },
  ]);
  assert.equal(coplanarAudit.coplanarDiffMaterialFaces.length, 1);
  assert.equal(coplanarAudit.coplanarDiffMaterialFaces[0].mesh, 'synthetic-zfight-mesh');
  assert.deepEqual(coplanarAudit.coplanarDiffMaterialFaces[0].materials, ['stone', 'trim']);

  // 4. Coplanar overlapping triangles of different sizes with centroids > 1 m apart
  const offsetCentroidAudit = auditDecodedMeshTriangles([
    {
      meshIndex: 0,
      name: 'synthetic-large-vs-small-zfight',
      primitives: [
        {
          primitiveIndex: 0,
          materialIndex: 0,
          materialName: 'paving',
          // Large 10 m x 10 m triangle; centroid at (3.333, 0, 3.333)
          positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 0, 10]),
          indices: new Uint32Array([0, 1, 2]),
        },
        {
          primitiveIndex: 1,
          materialIndex: 1,
          materialName: 'masonry',
          // Smaller 1 m x 1 m triangle inside the large one; centroid at (0.833, 0.001, 0.833) (> 3.5 m away)
          positions: new Float32Array([0.5, 0.001, 0.5, 1.5, 0.001, 0.5, 0.5, 0.001, 1.5]),
          indices: new Uint32Array([0, 1, 2]),
        },
      ],
    },
  ]);
  assert.equal(
    offsetCentroidAudit.coplanarDiffMaterialPairCount,
    1,
    'expected plane-bucket polygon clipping to catch overlapping triangles with centroids > 1 m apart',
  );
  assert.equal(offsetCentroidAudit.coplanarDiffMaterialFaces.length, 1);
  assert.equal(
    offsetCentroidAudit.coplanarDiffMaterialFaces[0].mesh,
    'synthetic-large-vs-small-zfight',
  );
  assert.deepEqual(offsetCentroidAudit.coplanarDiffMaterialFaces[0].materials, [
    'paving',
    'masonry',
  ]);
  assert.ok(
    offsetCentroidAudit.coplanarDiffMaterialFaces[0].overlapArea >= 0.49,
    `expected ~0.5 m² overlap area, got ${offsetCentroidAudit.coplanarDiffMaterialFaces[0].overlapArea}`,
  );

  // 5. Separated coplanar triangles (> 4 mm plane delta) must not trigger false positives
  const separatedAudit = auditDecodedMeshTriangles([
    {
      meshIndex: 0,
      name: 'synthetic-separated-mesh',
      primitives: [
        {
          primitiveIndex: 0,
          materialIndex: 0,
          materialName: 'paving',
          positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 0, 10]),
          indices: new Uint32Array([0, 1, 2]),
        },
        {
          primitiveIndex: 1,
          materialIndex: 1,
          materialName: 'masonry',
          positions: new Float32Array([0.5, 0.006, 0.5, 1.5, 0.006, 0.5, 0.5, 0.006, 1.5]),
          indices: new Uint32Array([0, 1, 2]),
        },
      ],
    },
  ]);
  assert.equal(separatedAudit.coplanarDiffMaterialPairCount, 0);
});

test('all Gothic castle and Wizarding village modules pass finite vertex, degenerate triangle, determinant, and coplanar ratchet audits', () => {
  assert.equal(
    district.gothicModules.length,
    35,
    `expected 35 gothicModules in shared/district.json, got ${district.gothicModules.length}`,
  );
  assert.equal(
    district.wizardingModules.length,
    16,
    `expected 16 wizardingModules in shared/district.json, got ${district.wizardingModules.length}`,
  );

  const gothicScene = new THREE.Scene();
  const gothicBuilt = buildGothicCastleModules(gothicScene, district.gothicModules);
  try {
    const gothicDets = auditTransformDeterminants(gothicBuilt.group, {
      label: 'gothic-castle-modules',
    });
    assert.equal(
      gothicDets.negativeDeterminants.length,
      0,
      `gothicModules contain negative-determinant transforms: ${JSON.stringify(gothicDets.negativeDeterminants.slice(0, 5))}`,
    );

    const gothicMeshes = extractBatchedGroupMeshes(gothicBuilt.group, {
      label: 'gothic-castle-modules',
    });
    const gothicTriAudit = auditDecodedMeshTriangles(gothicMeshes);
    assert.ok(
      gothicTriAudit.totalTriangles > 10_000,
      `expected >10k near-tier triangles in gothicModules, got ${gothicTriAudit.totalTriangles}`,
    );
    assert.equal(
      gothicTriAudit.nonFiniteTriangles.length,
      0,
      `gothicModules have non-finite triangles: ${JSON.stringify(gothicTriAudit.nonFiniteTriangles)}`,
    );
    assert.equal(
      gothicTriAudit.degenerateTriangles.length,
      0,
      `gothicModules have degenerate triangles: ${JSON.stringify(gothicTriAudit.degenerateTriangles)}`,
    );
    assert.ok(
      gothicTriAudit.coplanarDiffMaterialPairCount <= GOTHIC_COPLANAR_RATCHET_MAX,
      `gothicModules coplanar cross-material pairs (${gothicTriAudit.coplanarDiffMaterialPairCount}) exceeded ratchet ceiling (${GOTHIC_COPLANAR_RATCHET_MAX}); sample: ${JSON.stringify(gothicTriAudit.coplanarDiffMaterialFaces.slice(0, 5))}`,
    );
  } finally {
    gothicBuilt.dispose();
  }

  const wizardingScene = new THREE.Scene();
  const wizardingBuilt = buildWizardingVillageModules(wizardingScene, district.wizardingModules);
  try {
    const wizardingDets = auditTransformDeterminants(wizardingBuilt.group, {
      label: 'wizarding-village-modules',
    });
    assert.equal(
      wizardingDets.negativeDeterminants.length,
      0,
      `wizardingModules contain negative-determinant transforms: ${JSON.stringify(wizardingDets.negativeDeterminants.slice(0, 5))}`,
    );

    const wizardingMeshes = extractBatchedGroupMeshes(wizardingBuilt.group, {
      label: 'wizarding-village-modules',
    });
    const wizardingTriAudit = auditDecodedMeshTriangles(wizardingMeshes);
    assert.ok(
      wizardingTriAudit.totalTriangles > 5_000,
      `expected >5k near-tier triangles in wizardingModules, got ${wizardingTriAudit.totalTriangles}`,
    );
    assert.equal(
      wizardingTriAudit.nonFiniteTriangles.length,
      0,
      `wizardingModules have non-finite triangles: ${JSON.stringify(wizardingTriAudit.nonFiniteTriangles)}`,
    );
    assert.equal(
      wizardingTriAudit.degenerateTriangles.length,
      0,
      `wizardingModules have degenerate triangles: ${JSON.stringify(wizardingTriAudit.degenerateTriangles)}`,
    );
    assert.ok(
      wizardingTriAudit.coplanarDiffMaterialPairCount <= WIZARDING_COPLANAR_RATCHET_MAX,
      `wizardingModules coplanar cross-material pairs (${wizardingTriAudit.coplanarDiffMaterialPairCount}) exceeded ratchet ceiling (${WIZARDING_COPLANAR_RATCHET_MAX}); sample: ${JSON.stringify(wizardingTriAudit.coplanarDiffMaterialFaces.slice(0, 5))}`,
    );
  } finally {
    wizardingBuilt.dispose();
  }
});

test('all overlays pass pier/sub-part grounding, 3D bounding-box overlap, and visual-vs-collider yaw parity audits', () => {
  const grounding = auditOverlayPierAndPartGrounding(district.overlays);
  assert.equal(grounding.checkedCount, district.overlays.length);
  assert.equal(
    grounding.failures.length,
    0,
    `overlay grounding failures: ${JSON.stringify(grounding.failures.slice(0, 5))}`,
  );

  const overlaps = auditOverlay3dOverlaps(district.overlays);
  assert.equal(overlaps.checkedCount, district.overlays.length);
  assert.equal(
    overlaps.unexpectedOverlaps.length,
    0,
    `unexpected overlay 3D bounding-box overlaps: ${JSON.stringify(overlaps.unexpectedOverlaps.slice(0, 5))}`,
  );

  const yawParity = auditOverlayYawParity(district.overlays);
  assert.ok(
    yawParity.auditedCount >= 16,
    `expected >=16 rotated overlays audited, got ${yawParity.auditedCount}`,
  );
  assert.equal(
    yawParity.mismatches.length,
    0,
    `overlay visual-vs-collider yaw drift: ${JSON.stringify(yawParity.mismatches.slice(0, 5))}`,
  );
});

test('overlay integrity auditors fail on synthetic floating pier, overlapping overlays, and yaw drift', () => {
  // 1. Floating pier (built station piers terminate above expected groundFloor)
  const sampleStation = district.overlays.find((o) => o.kind === 'trolley-infill-station');
  assert.ok(sampleStation, 'expected at least one trolley-infill-station overlay');
  const floatingStation = {
    ...sampleStation,
    id: 'synthetic-floating-station',
    groundFloor: sampleStation.groundFloor,
  };
  const brokenStationAudit = auditOverlayPierAndPartGrounding([floatingStation], {
    buildOverlays: (scene, list) => {
      const built = buildExpansionOverlays(scene, list);
      built.group.matrixAutoUpdate = true;
      built.group.position.y += 35;
      built.group.updateMatrix();
      return built;
    },
  });
  assert.ok(
    brokenStationAudit.failures.some(
      (f) => f.id === 'synthetic-floating-station' && /floats by|missing/.test(f.reason),
    ),
    'expected floating station piers to fail grounding audit',
  );

  // Also verify a floating plaza-kiosk base fails with an explicit "floats by" message
  const sampleKioskForFloat = district.overlays.find((o) => o.kind === 'plaza-kiosk');
  const floatingKioskAudit = auditOverlayPierAndPartGrounding(
    [{ ...sampleKioskForFloat, id: 'synthetic-floating-kiosk' }],
    {
      buildOverlays: (scene, list) => {
        const built = buildExpansionOverlays(scene, list);
        built.group.matrixAutoUpdate = true;
        built.group.position.y += 0.5;
        built.group.updateMatrix();
        return built;
      },
    },
  );
  assert.ok(
    floatingKioskAudit.failures.some(
      (f) => f.id === 'synthetic-floating-kiosk' && f.reason.includes('floats by'),
    ),
    'expected floating kiosk base to fail grounding audit with floats by reason',
  );

  // 2. Overlapping overlays
  const kioskA = {
    id: 'synthetic-kiosk-a',
    kind: 'plaza-kiosk',
    x: 10,
    north: 20,
    floor: 0,
    yaw: 0,
  };
  const kioskB = {
    id: 'synthetic-kiosk-b',
    kind: 'plaza-kiosk',
    x: 10.5,
    north: 20.2,
    floor: 0,
    yaw: 0,
  };
  const overlapAudit = auditOverlay3dOverlaps([kioskA, kioskB]);
  assert.equal(overlapAudit.unexpectedOverlaps.length, 1);
  assert.equal(overlapAudit.unexpectedOverlaps[0].a, 'synthetic-kiosk-a');
  assert.equal(overlapAudit.unexpectedOverlaps[0].b, 'synthetic-kiosk-b');

  // 3. Visual-vs-collider yaw drift
  const sampleKiosk = district.overlays.find((o) => o.kind === 'plaza-kiosk');
  assert.ok(sampleKiosk, 'expected plaza-kiosk overlay');
  const driftedYawAudit = auditOverlayYawParity([sampleKiosk], {
    deriveColliders: (list) =>
      deriveOverlayColliders(list.map((o) => ({ ...o, yaw: (o.yaw ?? 0) + 0.5 }))),
  });
  assert.equal(driftedYawAudit.mismatches.length, 1);
  assert.equal(driftedYawAudit.mismatches[0].id, sampleKiosk.id);
  assert.ok(driftedYawAudit.mismatches[0].diffRad > 0.4);
});

test('.npc-tag CSS rules and localized NPC labels enforce overflow clipping and bounded dimensions', () => {
  const css = readFileSync(new URL('src/style.css', rootDir), 'utf8');
  const cssAudit = auditNpcTagCss(css);
  assert.equal(
    cssAudit.valid,
    true,
    `.npc-tag CSS integrity errors: ${JSON.stringify(cssAudit.errors)}`,
  );

  const labels = collectLocalizedNpcLabels(['en', 'ko']);
  assert.ok(
    labels.length >= district.npcs.length * 2,
    `expected localized labels for all NPCs in en & ko, got ${labels.length}`,
  );
  const labelAudit = auditNpcLabelBounds(labels);
  assert.equal(
    labelAudit.issues.length,
    0,
    `NPC label bound violations: ${JSON.stringify(labelAudit.issues.slice(0, 5))}`,
  );

  // Synthetic regressions: missing overflow clipping & overflowing label text
  const brokenCss = css.replace(/overflow:\s*hidden;/g, '');
  const brokenCssAudit = auditNpcTagCss(brokenCss);
  assert.equal(brokenCssAudit.valid, false);
  assert.ok(
    brokenCssAudit.errors.some((e) => e.includes('overflow: hidden')),
    'expected missing overflow: hidden to fail .npc-tag CSS audit',
  );

  const brokenLabelAudit = auditNpcLabelBounds([
    {
      id: 'synthetic-overflow-npc',
      locale: 'en',
      text: 'A'.repeat(120),
      wrappedInTextSpan: true,
    },
  ]);
  assert.equal(brokenLabelAudit.issues.length, 1);
  assert.equal(brokenLabelAudit.issues[0].id, 'synthetic-overflow-npc');
});

test('visual-audit manifest covers all 6 scene categories with >= 2 distinct standable angles per viewpoint and valid CLI parsing', () => {
  const validation = validateVisualAuditManifest(VISUAL_AUDIT_MANIFEST, { floorAt, canStand });
  assert.equal(
    validation.valid,
    true,
    `visual audit manifest validation failed: ${JSON.stringify(validation.errors)}`,
  );
  for (const cat of VISUAL_AUDIT_CATEGORIES) {
    assert.ok(
      validation.categoryCounts[cat] >= 1,
      `expected at least 1 viewpoint in category "${cat}"`,
    );
  }
  for (const expansion of VISUAL_AUDIT_EXPANSION_DISTRICTS) {
    assert.ok(
      validation.expansionDistrictCounts[expansion.id] >= 1,
      `expected at least 1 multi-angle viewpoint in expansion district "${expansion.id}"`,
    );
    assert.ok(
      validation.expansionDistrictNpcCounts[expansion.id] >= 1,
      `expected at least 1 multi-angle NPC viewpoint in expansion district "${expansion.id}"`,
    );
  }
  assert.ok(
    validation.aqueductViewpointCount >= 1,
    `expected at least 1 canyon aqueduct multi-angle viewpoint, got ${validation.aqueductViewpointCount}`,
  );
  assert.equal(
    validation.cableRampCount,
    VISUAL_AUDIT_REQUIRED_CABLE_RAMPS.length,
    `expected all ${VISUAL_AUDIT_REQUIRED_CABLE_RAMPS.length} remote cable-car boarding ramps to be covered`,
  );
  assert.ok(
    validation.upperTierNpcViewpointCount >= 1,
    `expected at least 1 upper-tier NPC viewpoint (floor >= 5), got ${validation.upperTierNpcViewpointCount}`,
  );
  const gothicAngles = VISUAL_AUDIT_MANIFEST.filter(
    (vp) => vp.district === 'gothic-castle',
  ).flatMap((vp) => vp.angles);
  const upperGothicAngles = gothicAngles.filter((angle) => angle.floor > 23.7);
  assert.ok(
    upperGothicAngles.length >= 4,
    `expected at least 4 upper Gothic Castle angles above 23.7 m, got ${upperGothicAngles.length}`,
  );
  assert.ok(
    upperGothicAngles.some((angle) => angle.floor >= 45),
    'expected Gothic Castle visual audit manifest to include the 45.0 m Clock Tower Belfry',
  );
  assert.ok(
    upperGothicAngles.some((angle) => angle.floor >= 32.9 && angle.floor < 45),
    'expected Gothic Castle visual audit manifest to include corner turret decks (32.9 m / 35.4 m)',
  );
  assert.ok(
    validation.angleCount >=
      (VISUAL_AUDIT_CATEGORIES.length + VISUAL_AUDIT_EXPANSION_DISTRICTS.length) * 2,
    `expected at least ${(VISUAL_AUDIT_CATEGORIES.length + VISUAL_AUDIT_EXPANSION_DISTRICTS.length) * 2} multi-angle captures`,
  );

  // Synthetic invalid manifest: missing categories, single angle, duplicate angles, unstandable coords
  const badValidation = validateVisualAuditManifest(
    [
      {
        id: 'bad-single-angle',
        category: 'landmarks',
        label: 'Single angle',
        angles: [{ id: 'only', label: 'only', x: 0, north: 92, floor: 0.9, yaw: 0 }],
      },
      {
        id: 'bad-duplicate-angles',
        category: 'stairs',
        label: 'Duplicate angles',
        angles: [
          { id: 'a', label: 'a', x: 9999, north: 9999, floor: 0, yaw: 0 },
          { id: 'b', label: 'b', x: 9999, north: 9999, floor: 0, yaw: 0.01 },
        ],
      },
    ],
    { floorAt, canStand },
  );
  assert.equal(badValidation.valid, false);
  assert.ok(badValidation.errors.some((e) => e.includes('at least 2 camera angles')));
  assert.ok(badValidation.errors.some((e) => e.includes('not distinct')));
  assert.ok(badValidation.errors.some((e) => e.includes('Missing required visual audit category')));
  assert.ok(
    badValidation.errors.some((e) =>
      e.includes('Missing required expansion district "gothic-castle"'),
    ),
  );
  assert.ok(
    badValidation.errors.some((e) =>
      e.includes('Missing required expansion district "wizarding-village"'),
    ),
  );
  assert.ok(
    badValidation.errors.some((e) =>
      e.includes('Missing required canyon aqueduct viewpoint coverage'),
    ),
  );
  assert.ok(
    badValidation.errors.some((e) =>
      e.includes('Missing required cable-car boarding ramp viewpoint "crown-hub-east-ramp"'),
    ),
  );
  assert.ok(
    badValidation.errors.some((e) =>
      e.includes('Missing required upper-tier NPC viewpoint (floor >= 5)'),
    ),
  );
  assert.ok(
    badValidation.errors.some((e) =>
      e.includes('Missing required expansion district NPC viewpoint "gothic-castle"'),
    ),
  );

  // CLI argument parser checks
  const parsed = parseVisualAuditCliArgs(
    [
      '--out',
      '/tmp/va-out',
      '--baseline',
      '/tmp/va-base',
      '--max-diff-ratio',
      '0.015',
      '--categories',
      'landmarks,npcs',
      '--no-assert',
    ],
    {},
  );
  assert.ok(parsed.outDir.endsWith('/va-out'));
  assert.ok(parsed.baselineDir.endsWith('/va-base'));
  assert.equal(parsed.maxDiffRatio, 0.015);
  assert.deepEqual(parsed.categories, ['landmarks', 'npcs']);
  assert.equal(parsed.assertDiff, false);
  assert.equal(parsed.saveEvidence, false);

  // Default run without --save-evidence or EVIDENCE_DIR leaves outDir null (runner uses temp dir)
  const defaultParsed = parseVisualAuditCliArgs([], {});
  assert.equal(defaultParsed.outDir, null);
  assert.equal(defaultParsed.saveEvidence, false);
});
