import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brotliCompressSync, constants as zlibConstants } from 'node:zlib';
import draco3d from 'draco3dgltf';
import * as THREE from 'three';

const GLB_MAGIC = 0x46546c67; // 'glTF'
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // 'JSON'
const CHUNK_BIN = 0x004e4942; // 'BIN\0'
const DRACO_EXT = 'KHR_draco_mesh_compression';
const GPU_INSTANCING_EXT = 'EXT_mesh_gpu_instancing';
const DEFAULT_GLB_PATH = fileURLToPath(new URL('../public/assets/ciudad.glb', import.meta.url));

const DRACO_POSITION_QUANTIZATION = 13;
const DRACO_NORMAL_QUANTIZATION = 7;
const DRACO_TEXCOORD_QUANTIZATION = 9;
const DRACO_ENCODE_SPEED = 0;
const DRACO_DECODE_SPEED = 0;
const FLAT_NORMAL_TOLERANCE = 0.02;

const SPATIAL_GRID_CELL_SIZE = 140;
const OFFLINE_MIN_SPLIT_TRIANGLES = 2_000;
const OFFLINE_MIN_CELL_TRIANGLES = 2_200;
const SPATIAL_GRID_TIER_VERSION = 5;
const DEGENERATE_TRIANGLE_AREA_EPSILON = 1e-8;
const COPLANAR_NORMAL_DOT = 0.99;
const COPLANAR_PLANE_TOLERANCE = 0.005;
const COPLANAR_OVERLAP_AREA_EPSILON = 0.01;
const COPLANAR_MIN_BIAS = 0.006;

const OPEN_SHEET_CITY_MATERIALS = new Set([
  'Coco | petal0',
  'Coco | petal1',
  'Coco | petal2',
  'Coco | petal3',
  'Coco | petal4',
  'Coco | petal5',
  'Coco | al-cyan',
  'Coco | al-lime',
  'Coco | al-pink',
  'Coco | al-gold',
]);

const UNSUPPORTED_MERGE_MATERIAL_EXTENSIONS = [
  'KHR_materials_unlit',
  'KHR_materials_transmission',
  'KHR_materials_clearcoat',
  'KHR_materials_sheen',
  'KHR_materials_ior',
  'KHR_materials_specular',
  'KHR_materials_iridescence',
  'KHR_materials_anisotropy',
  'KHR_materials_dispersion',
  'KHR_materials_volume',
];

const NODE_TRS_PRECISION = 1_000;
const NODE_ROTATION_PRECISION = 10_000;
const QUATERNION_UNIT_TOLERANCE = 1e-4;

const DEFAULT_BAKE_MAX_VERTEX_BUDGET = 495_000;
const DEFAULT_BAKE_BYTES_PER_VERTEX = 2.6;
const DEFAULT_BAKE_MIN_INSTANCES = 4;
const DEFAULT_BAKE_MAX_MESH_VERTICES = 160;
const DEFAULT_MAX_SKYLINE_SPIRE_ARCHETYPES = 6;
const MIN_PRESERVED_RAIL_POST_ARCHETYPES = 2;
const DEFAULT_GPU_INSTANCING_MIN_INSTANCES = 4;

export const PROTECTED_ARCHETYPE_NAMES = Object.freeze([
  'City_Static_Consolidated',
  'Archetype | SkullBaluster',
  'Archetype | CheckeredFloorStrip',
  'Archetype | BridgePetals_0',
  'Archetype | BridgePetals_1',
  'Archetype | Corbel',
  'Archetype | BridgeTruss',
  'Archetype | BridgeBracket',
  'Archetype | ArchCol_iron',
  'Archetype | ArchCol_basalt',
  'Archetype | ArchCol_indigo',
  'Archetype | ArchCol_bronze',
  'Archetype | PierPlinth_wine',
  'Archetype | PierPlinth_basalt',
  'Archetype | SkybridgeHangerPair',
  'Archetype | SkybridgeRailSpan',
]);

export const PROTECTED_ARCHETYPE_PREFIXES = Object.freeze(['Archetype | RailRun']);
const RAIL_POST_ARCHETYPE_PREFIX = 'Archetype | RailPost_';
const SKYLINE_SPIRE_ARCHETYPE_RE = /^Archetype \| CocoSpire_(\d+)$/;

function estimateCompactedNodeJsonBytes(oldNode) {
  const compact = { mesh: 0 };
  if (oldNode.matrix) compact.matrix = oldNode.matrix;
  const translation = compactTranslation(oldNode.translation);
  if (translation) compact.translation = translation;
  const rotation = compactRotation(oldNode.rotation);
  if (rotation) compact.rotation = rotation;
  const scale = compactScale(oldNode.scale);
  if (scale) compact.scale = scale;
  return JSON.stringify(compact).length + 1;
}

function multiplyYawIntoRotation(rotation, yawRadians) {
  const q = new THREE.Quaternion();
  if (Array.isArray(rotation) && rotation.length === 4) {
    q.set(rotation[0], rotation[1], rotation[2], rotation[3]).normalize();
  }
  const yawQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawRadians);
  q.multiply(yawQ).normalize();
  return compactRotation([q.x, q.y, q.z, q.w]);
}

function shouldPreserveMeshName(name, protectedNameSet, protectedPrefixes) {
  if (!name) return false;
  if (!name.startsWith('Archetype | ')) return true;
  if (protectedNameSet.has(name)) return true;
  if (name.startsWith(RAIL_POST_ARCHETYPE_PREFIX)) return true;
  return protectedPrefixes.some((prefix) => name.startsWith(prefix));
}

function quantizePbrScalar(value) {
  return Math.round((Number.isFinite(value) ? value : 0) * 10_000);
}

function roundNodeFloat(value, precision = NODE_TRS_PRECISION) {
  const rounded = Math.round((Number.isFinite(value) ? value : 0) * precision) / precision;
  return rounded === 0 ? 0 : rounded;
}

function compactBoundsMin(values) {
  if (!Array.isArray(values)) return values;
  return values.map((v) => {
    const rounded =
      Math.floor((Number.isFinite(v) ? v : 0) * NODE_TRS_PRECISION + 1e-9) / NODE_TRS_PRECISION;
    return rounded === 0 ? 0 : rounded;
  });
}

function compactBoundsMax(values) {
  if (!Array.isArray(values)) return values;
  return values.map((v) => {
    const rounded =
      Math.ceil((Number.isFinite(v) ? v : 0) * NODE_TRS_PRECISION - 1e-9) / NODE_TRS_PRECISION;
    return rounded === 0 ? 0 : rounded;
  });
}

function floorNodeFloat(value, precision = NODE_TRS_PRECISION) {
  const safe = Number.isFinite(value) ? value : 0;
  if (Math.abs(safe) * precision < 0.5) return 0;
  const floored = Math.floor(safe * precision + 1e-9) / precision;
  return floored === 0 ? 0 : floored;
}

function compactTranslation(translation) {
  if (!Array.isArray(translation) || translation.length !== 3) return undefined;
  const out = [
    roundNodeFloat(translation[0]),
    floorNodeFloat(translation[1]),
    roundNodeFloat(translation[2]),
  ];
  if (out[0] === 0 && out[1] === 0 && out[2] === 0) return undefined;
  return out;
}

function compactScale(scale) {
  if (!Array.isArray(scale) || scale.length !== 3) return undefined;
  const out = [roundNodeFloat(scale[0]), roundNodeFloat(scale[1]), roundNodeFloat(scale[2])];
  if (out[0] === 1 && out[1] === 1 && out[2] === 1) return undefined;
  return out;
}

function compactRotation(rotation) {
  if (!Array.isArray(rotation) || rotation.length !== 4) return undefined;
  let [x, y, z, w] = rotation;
  const len = Math.hypot(x, y, z, w);
  if (!Number.isFinite(len) || len === 0) return undefined;
  if (Math.abs(len - 1) > QUATERNION_UNIT_TOLERANCE) {
    x /= len;
    y /= len;
    z /= len;
    w /= len;
  }
  const out = [
    roundNodeFloat(x, NODE_ROTATION_PRECISION),
    roundNodeFloat(y, NODE_ROTATION_PRECISION),
    roundNodeFloat(z, NODE_ROTATION_PRECISION),
    roundNodeFloat(w, NODE_ROTATION_PRECISION),
  ];
  const roundedLen = Math.hypot(out[0], out[1], out[2], out[3]);
  if (Math.abs(roundedLen - 1) > QUATERNION_UNIT_TOLERANCE) {
    let maxIdx = 0;
    for (let i = 1; i < 4; i++) {
      if (Math.abs(out[i]) > Math.abs(out[maxIdx])) maxIdx = i;
    }
    let sumOtherSq = 0;
    for (let i = 0; i < 4; i++) {
      if (i !== maxIdx) sumOtherSq += out[i] * out[i];
    }
    const sign = out[maxIdx] < 0 ? -1 : 1;
    out[maxIdx] = roundNodeFloat(
      sign * Math.sqrt(Math.max(0, 1 - sumOtherSq)),
      NODE_ROTATION_PRECISION,
    );
  }
  if (out[0] === 0 && out[1] === 0 && out[2] === 0 && (out[3] === 1 || out[3] === -1)) {
    return undefined;
  }
  return out;
}

function clampUnit(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function toUint16Unit(value) {
  return Math.round(clampUnit(value) * 65535);
}

function extractGltfTextureSet(matDef) {
  const pbr = matDef.pbrMetallicRoughness ?? {};
  const baseColorTex = pbr.baseColorTexture ?? null;
  const metallicRoughnessTex = pbr.metallicRoughnessTexture ?? null;
  const normalTex = matDef.normalTexture ?? null;
  const occlusionTex = matDef.occlusionTexture ?? null;
  const pbrSet = typeof matDef.extras?.pbrSet === 'string' ? matDef.extras.pbrSet : null;

  const hasMergeableTextures = Boolean(
    baseColorTex || metallicRoughnessTex || normalTex || occlusionTex || pbrSet,
  );
  if (!hasMergeableTextures) {
    return { key: null, pbrSet: null, textureRefs: null };
  }

  const texSig = (t) => (t ? `${t.index}:${t.texCoord ?? 0}` : '-');
  const key = [
    pbrSet ?? '-',
    texSig(baseColorTex),
    texSig(metallicRoughnessTex),
    texSig(normalTex),
    texSig(occlusionTex),
    normalTex?.scale !== undefined ? quantizePbrScalar(normalTex.scale) : '-',
    occlusionTex?.strength !== undefined ? quantizePbrScalar(occlusionTex.strength) : '-',
  ].join(',');

  return {
    key,
    pbrSet,
    textureRefs:
      baseColorTex || metallicRoughnessTex || normalTex || occlusionTex
        ? {
            baseColorTexture: baseColorTex ? structuredClone(baseColorTex) : undefined,
            metallicRoughnessTexture: metallicRoughnessTex
              ? structuredClone(metallicRoughnessTex)
              : undefined,
            normalTexture: normalTex ? structuredClone(normalTex) : undefined,
            occlusionTexture: occlusionTex ? structuredClone(occlusionTex) : undefined,
          }
        : null,
  };
}

export function classifyGltfMaterial(matDef, matIndex) {
  if (!matDef) {
    return {
      mergeable: false,
      key: `mat:${matIndex ?? -1}`,
      side: 'front',
      emissiveMode: 'none',
      effectiveEmissiveIntensity: 0,
      color: [1, 1, 1],
      roughness: 1,
      metalness: 1,
      isOfflineVertexColor: false,
      pbrSet: null,
      textureRefs: null,
    };
  }

  const pbr = matDef.pbrMetallicRoughness ?? {};
  const alphaMode = matDef.alphaMode ?? 'OPAQUE';
  const baseColor = pbr.baseColorFactor ?? [1, 1, 1, 1];
  const isOpenSheet =
    OPEN_SHEET_CITY_MATERIALS.has(matDef.name) || matDef.extras?.openSheet === true;
  const side =
    alphaMode === 'OPAQUE'
      ? matDef.doubleSided && isOpenSheet
        ? 'double'
        : 'front'
      : matDef.doubleSided
        ? 'double'
        : 'front';

  const roughness = pbr.roughnessFactor ?? 1;
  const metalness = pbr.metallicFactor ?? 1;
  const color = [baseColor[0] ?? 1, baseColor[1] ?? 1, baseColor[2] ?? 1];

  const hasUnsupportedTextures = Boolean(matDef.emissiveTexture);
  const textureSet = extractGltfTextureSet(matDef);
  const hasUnsupportedExt = Boolean(
    matDef.extensions &&
      UNSUPPORTED_MERGE_MATERIAL_EXTENSIONS.some((ext) => ext in matDef.extensions),
  );

  const fallback = {
    mergeable: false,
    key: `mat:${matIndex}`,
    side,
    emissiveMode: 'none',
    effectiveEmissiveIntensity: 0,
    color,
    roughness,
    metalness,
    isOfflineVertexColor: false,
    pbrSet: textureSet.pbrSet,
    textureRefs: textureSet.textureRefs,
  };

  if (
    alphaMode !== 'OPAQUE' ||
    (baseColor[3] ?? 1) !== 1 ||
    hasUnsupportedTextures ||
    hasUnsupportedExt
  ) {
    return fallback;
  }

  const emissive = matDef.emissiveFactor ?? [0, 0, 0];
  const emissiveStrength =
    matDef.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
  const hasEmissive =
    (emissive[0] !== 0 || emissive[1] !== 0 || emissive[2] !== 0) && emissiveStrength > 0;

  let emissiveMode = 'none';
  let effectiveEmissiveIntensity = 0;

  if (hasEmissive) {
    const cc = color[0] * color[0] + color[1] * color[1] + color[2] * color[2];
    if (cc <= 1e-12) return fallback;
    const scale = (emissive[0] * color[0] + emissive[1] * color[1] + emissive[2] * color[2]) / cc;
    if (
      !(scale > 0) ||
      Math.abs(emissive[0] - scale * color[0]) > 1e-3 ||
      Math.abs(emissive[1] - scale * color[1]) > 1e-3 ||
      Math.abs(emissive[2] - scale * color[2]) > 1e-3
    ) {
      return fallback;
    }
    emissiveMode = 'vcolor';
    effectiveEmissiveIntensity = scale * emissiveStrength;
  }

  const keyParts = [
    'pbr',
    `s:${side}`,
    `r:${quantizePbrScalar(roughness)}`,
    `m:${quantizePbrScalar(metalness)}`,
    `e:${emissiveMode}`,
  ];
  if (textureSet.key !== null) {
    keyParts.push(`tex:${textureSet.key}`);
  }
  const key = keyParts.join('|');

  return {
    mergeable: true,
    key,
    side,
    emissiveMode,
    effectiveEmissiveIntensity,
    color,
    roughness,
    metalness,
    hasExplicitMetalness: pbr.metallicFactor !== undefined,
    isOfflineVertexColor: matDef.extras?.offlineVertexColor === true,
    pbrSet: textureSet.pbrSet,
    textureRefs: textureSet.textureRefs,
  };
}

function align4(n) {
  return (n + 3) & ~3;
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function parseGlb(buffer) {
  if (buffer.length < 20) {
    throw new Error('Invalid GLB: file too short');
  }
  const magic = buffer.readUInt32LE(0);
  const version = buffer.readUInt32LE(4);
  if (magic !== GLB_MAGIC || version !== GLB_VERSION) {
    throw new Error(`Unsupported GLB header: magic=0x${magic.toString(16)}, version=${version}`);
  }
  const jsonLen = buffer.readUInt32LE(12);
  const jsonType = buffer.readUInt32LE(16);
  if (jsonType !== CHUNK_JSON) {
    throw new Error(`Expected JSON chunk first, got 0x${jsonType.toString(16)}`);
  }
  const jsonStart = 20;
  const jsonEnd = jsonStart + jsonLen;
  const gltf = JSON.parse(buffer.subarray(jsonStart, jsonEnd).toString('utf8'));

  let bin = Buffer.alloc(0);
  if (jsonEnd + 8 <= buffer.length) {
    const binLen = buffer.readUInt32LE(jsonEnd);
    const binType = buffer.readUInt32LE(jsonEnd + 4);
    if (binType !== CHUNK_BIN) {
      throw new Error(`Expected BIN chunk second, got 0x${binType.toString(16)}`);
    }
    bin = buffer.subarray(jsonEnd + 8, jsonEnd + 8 + binLen);
  }
  return { gltf, bin, jsonLen, binLen: bin.length };
}

export function buildGlb(gltf, binBuffer) {
  const jsonText = JSON.stringify(gltf);
  const jsonRaw = Buffer.from(jsonText, 'utf8');
  const jsonPaddedLen = align4(jsonRaw.length);
  const jsonChunk = Buffer.alloc(jsonPaddedLen, 0x20);
  jsonRaw.copy(jsonChunk);

  const binPaddedLen = align4(binBuffer.length);
  const binChunk = Buffer.alloc(binPaddedLen, 0x00);
  binBuffer.copy(binChunk);

  const totalLength = 12 + 8 + jsonPaddedLen + 8 + binPaddedLen;
  const out = Buffer.alloc(totalLength);
  out.writeUInt32LE(GLB_MAGIC, 0);
  out.writeUInt32LE(GLB_VERSION, 4);
  out.writeUInt32LE(totalLength, 8);

  out.writeUInt32LE(jsonPaddedLen, 12);
  out.writeUInt32LE(CHUNK_JSON, 16);
  jsonChunk.copy(out, 20);

  const binHeaderOffset = 20 + jsonPaddedLen;
  out.writeUInt32LE(binPaddedLen, binHeaderOffset);
  out.writeUInt32LE(CHUNK_BIN, binHeaderOffset + 4);
  binChunk.copy(out, binHeaderOffset + 8);

  return out;
}

export function getNodeInstanceCount(gltf, nodeDef) {
  const attrs = nodeDef?.extensions?.[GPU_INSTANCING_EXT]?.attributes;
  if (!attrs) return 1;
  for (const key of ['TRANSLATION', 'ROTATION', 'SCALE']) {
    const accIdx = attrs[key];
    if (accIdx !== undefined) {
      return gltf.accessors?.[accIdx]?.count ?? 0;
    }
  }
  for (const accIdx of Object.values(attrs)) {
    if (accIdx !== undefined) {
      return gltf.accessors?.[accIdx]?.count ?? 0;
    }
  }
  return 0;
}

const ACCESSOR_TYPE_COMPONENTS = Object.freeze({
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
});

function readAccessorValues(gltf, bin, accessorIndex) {
  const acc = gltf.accessors?.[accessorIndex];
  if (!acc || acc.bufferView === undefined) return null;
  const bv = gltf.bufferViews?.[acc.bufferView];
  if (!bv) return null;
  const components = ACCESSOR_TYPE_COMPONENTS[acc.type] ?? 0;
  if (components === 0) return null;

  const baseOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const componentBytes =
    acc.componentType === 5126
      ? 4
      : acc.componentType === 5122 || acc.componentType === 5123
        ? 2
        : acc.componentType === 5120 || acc.componentType === 5121
          ? 1
          : 0;
  if (componentBytes === 0) return null;

  const stride = bv.byteStride ?? components * componentBytes;
  const out = new Float64Array(acc.count * components);
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);

  for (let i = 0; i < acc.count; i++) {
    const elemOffset = baseOffset + i * stride;
    for (let c = 0; c < components; c++) {
      const off = elemOffset + c * componentBytes;
      let val;
      if (acc.componentType === 5126) {
        val = dv.getFloat32(off, true);
      } else if (acc.componentType === 5122) {
        const raw = dv.getInt16(off, true);
        val = acc.normalized ? Math.max(raw / 32767, -1) : raw;
      } else if (acc.componentType === 5123) {
        const raw = dv.getUint16(off, true);
        val = acc.normalized ? raw / 65535 : raw;
      } else if (acc.componentType === 5120) {
        const raw = dv.getInt8(off);
        val = acc.normalized ? Math.max(raw / 127, -1) : raw;
      } else {
        const raw = dv.getUint8(off);
        val = acc.normalized ? raw / 255 : raw;
      }
      out[i * components + c] = val;
    }
  }
  return { count: acc.count, components, values: out };
}

export function getNodeInstanceTransforms(gltf, bin, nodeDef) {
  const attrs = nodeDef?.extensions?.[GPU_INSTANCING_EXT]?.attributes;
  if (!attrs) return null;
  const count = getNodeInstanceCount(gltf, nodeDef);
  const trans =
    attrs.TRANSLATION !== undefined ? readAccessorValues(gltf, bin, attrs.TRANSLATION) : null;
  const rot = attrs.ROTATION !== undefined ? readAccessorValues(gltf, bin, attrs.ROTATION) : null;
  const scl = attrs.SCALE !== undefined ? readAccessorValues(gltf, bin, attrs.SCALE) : null;

  const transforms = new Array(count);
  for (let i = 0; i < count; i++) {
    const entry = {};
    if (trans) {
      const b = i * 3;
      entry.translation = [trans.values[b], trans.values[b + 1], trans.values[b + 2]];
    }
    if (rot) {
      const b = i * 4;
      entry.rotation = [rot.values[b], rot.values[b + 1], rot.values[b + 2], rot.values[b + 3]];
    }
    if (scl) {
      const b = i * 3;
      entry.scale = [scl.values[b], scl.values[b + 1], scl.values[b + 2]];
    }
    transforms[i] = entry;
  }
  return transforms;
}

export function inspectGlb(buffer) {
  const { gltf, bin, jsonLen, binLen } = parseGlb(buffer);
  const meshUseCount = new Map();
  for (const node of gltf.nodes ?? []) {
    if (node.mesh !== undefined) {
      const count = getNodeInstanceCount(gltf, node);
      meshUseCount.set(node.mesh, (meshUseCount.get(node.mesh) ?? 0) + count);
    }
  }

  let singleUseMeshes = 0;
  let singleUsePrimitives = 0;
  let instancedMeshes = 0;
  let instancedPrimitives = 0;
  let totalPrimitives = 0;
  let totalDracoPrimitives = 0;
  const bufferViewHashes = new Map();
  let duplicateBufferViews = 0;

  for (let i = 0; i < (gltf.bufferViews ?? []).length; i++) {
    const bv = gltf.bufferViews[i];
    const slice = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
    const hash = sha256(slice);
    if (bufferViewHashes.has(hash)) {
      duplicateBufferViews++;
    } else {
      bufferViewHashes.set(hash, i);
    }
  }

  const primDracoHashes = new Map();
  let duplicateDracoPrimitives = 0;
  let uniqueVertices = 0;
  let primitivesWithNormals = 0;
  let uniquePrimitivesWithNormals = 0;

  for (let mi = 0; mi < (gltf.meshes ?? []).length; mi++) {
    const mesh = gltf.meshes[mi];
    const uses = meshUseCount.get(mi) ?? 0;
    const primCount = (mesh.primitives ?? []).length;
    if (uses === 1) {
      singleUseMeshes++;
      singleUsePrimitives += primCount;
    } else if (uses > 1) {
      instancedMeshes++;
      instancedPrimitives += primCount;
    }
    for (const prim of mesh.primitives ?? []) {
      totalPrimitives++;
      const hasNormal = prim.attributes?.NORMAL !== undefined;
      if (hasNormal) primitivesWithNormals++;
      const ext = prim.extensions?.[DRACO_EXT];
      if (!ext) continue;
      totalDracoPrimitives++;
      const bv = gltf.bufferViews[ext.bufferView];
      const slice = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
      const hash = sha256(slice);
      if (primDracoHashes.has(hash)) {
        duplicateDracoPrimitives++;
      } else {
        primDracoHashes.set(hash, true);
        const posAcc = gltf.accessors?.[prim.attributes?.POSITION];
        if (posAcc?.count) uniqueVertices += posAcc.count;
        if (hasNormal) uniquePrimitivesWithNormals++;
      }
    }
  }

  const brotliBytes = brotliCompressSync(buffer, {
    params: {
      [zlibConstants.BROTLI_PARAM_QUALITY]: 9,
      [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_GENERIC,
      [zlibConstants.BROTLI_PARAM_SIZE_HINT]: buffer.length,
    },
  }).length;

  return {
    rawBytes: buffer.length,
    brotliBytes,
    jsonBytes: jsonLen,
    binBytes: binLen,
    nodes: (gltf.nodes ?? []).length,
    meshes: (gltf.meshes ?? []).length,
    materials: (gltf.materials ?? []).length,
    accessors: (gltf.accessors ?? []).length,
    bufferViews: (gltf.bufferViews ?? []).length,
    singleUseMeshes,
    singleUsePrimitives,
    instancedMeshes,
    instancedPrimitives,
    totalPrimitives,
    totalDracoPrimitives,
    uniqueDracoBuffers: bufferViewHashes.size,
    duplicateBufferViews,
    duplicateDracoPrimitives,
    uniqueVertices,
    primitivesWithNormals,
    uniquePrimitivesWithNormals,
  };
}

function getLocalMatrix(nodeDef) {
  const mat = new THREE.Matrix4();
  if (nodeDef.matrix) {
    mat.fromArray(nodeDef.matrix);
    return mat;
  }
  const pos = nodeDef.translation
    ? new THREE.Vector3().fromArray(nodeDef.translation)
    : new THREE.Vector3();
  const quat = nodeDef.rotation
    ? new THREE.Quaternion().fromArray(nodeDef.rotation)
    : new THREE.Quaternion();
  const scale = nodeDef.scale
    ? new THREE.Vector3().fromArray(nodeDef.scale)
    : new THREE.Vector3(1, 1, 1);
  mat.compose(pos, quat, scale);
  return mat;
}

function computeWorldMatrices(gltf) {
  const nodes = gltf.nodes ?? [];
  const worldMatrices = new Array(nodes.length);
  const parentOf = new Array(nodes.length).fill(-1);
  for (let i = 0; i < nodes.length; i++) {
    for (const childIdx of nodes[i].children ?? []) {
      parentOf[childIdx] = i;
    }
  }

  function resolve(idx) {
    if (worldMatrices[idx]) return worldMatrices[idx];
    const local = getLocalMatrix(nodes[idx]);
    const parentIdx = parentOf[idx];
    if (parentIdx === -1) {
      worldMatrices[idx] = local;
    } else {
      worldMatrices[idx] = new THREE.Matrix4().multiplyMatrices(resolve(parentIdx), local);
    }
    return worldMatrices[idx];
  }

  for (let i = 0; i < nodes.length; i++) {
    resolve(i);
  }
  return { worldMatrices, parentOf };
}

function extractDracoFloat3Attribute(decModule, decoder, mesh, attr, numPoints) {
  const dracoArr = new decModule.DracoFloat32Array();
  try {
    decoder.GetAttributeFloatForAllPoints(mesh, attr, dracoArr);
    const out = new Float32Array(numPoints * 3);
    for (let i = 0; i < out.length; i++) {
      out[i] = dracoArr.GetValue(i);
    }
    return out;
  } finally {
    decModule.destroy(dracoArr);
  }
}

function extractDracoFloat2Attribute(decModule, decoder, mesh, attr, numPoints) {
  const dracoArr = new decModule.DracoFloat32Array();
  try {
    decoder.GetAttributeFloatForAllPoints(mesh, attr, dracoArr);
    const out = new Float32Array(numPoints * 2);
    for (let i = 0; i < out.length; i++) {
      out[i] = dracoArr.GetValue(i);
    }
    return out;
  } finally {
    decModule.destroy(dracoArr);
  }
}

function extractDracoColor4UInt16(decModule, decoder, mesh, attr, numPoints) {
  const numComponents = attr.num_components();
  const dataType = attr.data_type();
  const out = new Uint16Array(numPoints * 4);
  if (dataType === decModule.DT_UINT16) {
    const dracoArr = new decModule.DracoUInt16Array();
    try {
      decoder.GetAttributeUInt16ForAllPoints(mesh, attr, dracoArr);
      for (let i = 0; i < numPoints; i++) {
        out[i * 4] = dracoArr.GetValue(i * numComponents);
        out[i * 4 + 1] = dracoArr.GetValue(i * numComponents + 1);
        out[i * 4 + 2] = dracoArr.GetValue(i * numComponents + 2);
        out[i * 4 + 3] = numComponents >= 4 ? dracoArr.GetValue(i * numComponents + 3) : 65535;
      }
      return out;
    } finally {
      decModule.destroy(dracoArr);
    }
  }
  const dracoArr = new decModule.DracoFloat32Array();
  try {
    decoder.GetAttributeFloatForAllPoints(mesh, attr, dracoArr);
    for (let i = 0; i < numPoints; i++) {
      out[i * 4] = toUint16Unit(dracoArr.GetValue(i * numComponents));
      out[i * 4 + 1] = toUint16Unit(dracoArr.GetValue(i * numComponents + 1));
      out[i * 4 + 2] = toUint16Unit(dracoArr.GetValue(i * numComponents + 2));
      out[i * 4 + 3] =
        numComponents >= 4 ? toUint16Unit(dracoArr.GetValue(i * numComponents + 3)) : 65535;
    }
    return out;
  } finally {
    decModule.destroy(dracoArr);
  }
}

function decodeDracoPrimitive(decModule, dracoBytes, dracoExt) {
  const decoder = new decModule.Decoder();
  const decBuf = new decModule.DecoderBuffer();
  const mesh = new decModule.Mesh();
  try {
    decBuf.Init(
      new Int8Array(dracoBytes.buffer, dracoBytes.byteOffset, dracoBytes.byteLength),
      dracoBytes.byteLength,
    );
    const status = decoder.DecodeBufferToMesh(decBuf, mesh);
    if (!status.ok()) {
      throw new Error(`Draco decode failed: ${status.error_msg()}`);
    }

    const numPoints = mesh.num_points();
    const numFaces = mesh.num_faces();

    const posAttr = decoder.GetAttributeByUniqueId(mesh, dracoExt.attributes.POSITION);
    if (!posAttr) {
      throw new Error('Draco primitive missing POSITION attribute');
    }
    const positions = extractDracoFloat3Attribute(decModule, decoder, mesh, posAttr, numPoints);

    let normals = null;
    if (dracoExt.attributes.NORMAL !== undefined) {
      const normAttr = decoder.GetAttributeByUniqueId(mesh, dracoExt.attributes.NORMAL);
      if (normAttr) {
        normals = extractDracoFloat3Attribute(decModule, decoder, mesh, normAttr, numPoints);
      }
    }

    let colors = null;
    if (dracoExt.attributes.COLOR_0 !== undefined) {
      const colorAttr = decoder.GetAttributeByUniqueId(mesh, dracoExt.attributes.COLOR_0);
      if (colorAttr) {
        colors = extractDracoColor4UInt16(decModule, decoder, mesh, colorAttr, numPoints);
      }
    }

    let uvs = null;
    if (dracoExt.attributes.TEXCOORD_0 !== undefined) {
      const uvAttr = decoder.GetAttributeByUniqueId(mesh, dracoExt.attributes.TEXCOORD_0);
      if (uvAttr) {
        uvs = extractDracoFloat2Attribute(decModule, decoder, mesh, uvAttr, numPoints);
      }
    }

    let uv1s = null;
    if (dracoExt.attributes.TEXCOORD_1 !== undefined) {
      const uv1Attr = decoder.GetAttributeByUniqueId(mesh, dracoExt.attributes.TEXCOORD_1);
      if (uv1Attr) {
        uv1s = extractDracoFloat2Attribute(decModule, decoder, mesh, uv1Attr, numPoints);
      }
    }

    const indices = new Uint32Array(numFaces * 3);
    const face = new decModule.DracoInt32Array();
    try {
      for (let f = 0; f < numFaces; f++) {
        decoder.GetFaceFromMesh(mesh, f, face);
        indices[f * 3] = face.GetValue(0);
        indices[f * 3 + 1] = face.GetValue(1);
        indices[f * 3 + 2] = face.GetValue(2);
      }
    } finally {
      decModule.destroy(face);
    }

    return { positions, normals, colors, uvs, uv1s, indices, numPoints, numFaces };
  } finally {
    decModule.destroy(mesh);
    decModule.destroy(decBuf);
    decModule.destroy(decoder);
  }
}

function isFlatFace(positions, normals, i0, i1, i2, tolerance = FLAT_NORMAL_TOLERANCE) {
  const n0x = normals[i0];
  const n0y = normals[i0 + 1];
  const n0z = normals[i0 + 2];
  const n1x = normals[i1];
  const n1y = normals[i1 + 1];
  const n1z = normals[i1 + 2];
  const n2x = normals[i2];
  const n2y = normals[i2 + 1];
  const n2z = normals[i2 + 2];

  const d01 = Math.hypot(n0x - n1x, n0y - n1y, n0z - n1z);
  const d02 = Math.hypot(n0x - n2x, n0y - n2y, n0z - n2z);
  const d12 = Math.hypot(n1x - n2x, n1y - n2y, n1z - n2z);
  if (
    !Number.isFinite(d01) ||
    !Number.isFinite(d02) ||
    !Number.isFinite(d12) ||
    d01 > tolerance ||
    d02 > tolerance ||
    d12 > tolerance
  ) {
    return false;
  }

  const ax = positions[i1] - positions[i0];
  const ay = positions[i1 + 1] - positions[i0 + 1];
  const az = positions[i1 + 2] - positions[i0 + 2];
  const bx = positions[i2] - positions[i0];
  const by = positions[i2 + 1] - positions[i0 + 1];
  const bz = positions[i2 + 2] - positions[i0 + 2];

  const cx = ay * bz - az * by;
  const cy = az * bx - ax * bz;
  const cz = ax * by - ay * bx;
  const clen = Math.hypot(cx, cy, cz);
  if (clen > 1e-12) {
    const dot = (cx * n0x + cy * n0y + cz * n0z) / clen;
    if (!Number.isFinite(dot) || dot < 0) {
      return false;
    }
  }
  return true;
}

export function isFlatShadedPrimitive(
  positions,
  normals,
  indices,
  tolerance = FLAT_NORMAL_TOLERANCE,
) {
  if (!normals || indices.length < 3) return false;

  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i] * 3;
    const i1 = indices[i + 1] * 3;
    const i2 = indices[i + 2] * 3;
    if (!isFlatFace(positions, normals, i0, i1, i2, tolerance)) {
      return false;
    }
  }

  return true;
}

function compactSubmesh(positions, normals, colors, faceIndices, uvs = null, uv1s = null) {
  const numVertices = positions.length / 3;
  const remap = new Int32Array(numVertices).fill(-1);
  const outIndices = new Uint32Array(faceIndices.length);
  const usedOldVertices = [];

  for (let i = 0; i < faceIndices.length; i++) {
    const oldVi = faceIndices[i];
    let newVi = remap[oldVi];
    if (newVi === -1) {
      newVi = usedOldVertices.length;
      remap[oldVi] = newVi;
      usedOldVertices.push(oldVi);
    }
    outIndices[i] = newVi;
  }

  const outPositions = new Float32Array(usedOldVertices.length * 3);
  const outNormals = normals ? new Float32Array(usedOldVertices.length * 3) : null;
  const outColors = colors ? new Uint16Array(usedOldVertices.length * 4) : null;
  const outUvs = uvs ? new Float32Array(usedOldVertices.length * 2) : null;
  const outUv1s = uv1s ? new Float32Array(usedOldVertices.length * 2) : null;

  for (let newVi = 0; newVi < usedOldVertices.length; newVi++) {
    const oldVi = usedOldVertices[newVi];
    outPositions[newVi * 3] = positions[oldVi * 3];
    outPositions[newVi * 3 + 1] = positions[oldVi * 3 + 1];
    outPositions[newVi * 3 + 2] = positions[oldVi * 3 + 2];
    if (outNormals) {
      outNormals[newVi * 3] = normals[oldVi * 3];
      outNormals[newVi * 3 + 1] = normals[oldVi * 3 + 1];
      outNormals[newVi * 3 + 2] = normals[oldVi * 3 + 2];
    }
    if (outColors) {
      outColors[newVi * 4] = colors[oldVi * 4];
      outColors[newVi * 4 + 1] = colors[oldVi * 4 + 1];
      outColors[newVi * 4 + 2] = colors[oldVi * 4 + 2];
      outColors[newVi * 4 + 3] = colors[oldVi * 4 + 3];
    }
    if (outUvs) {
      outUvs[newVi * 2] = uvs[oldVi * 2];
      outUvs[newVi * 2 + 1] = uvs[oldVi * 2 + 1];
    }
    if (outUv1s) {
      outUv1s[newVi * 2] = uv1s[oldVi * 2];
      outUv1s[newVi * 2 + 1] = uv1s[oldVi * 2 + 1];
    }
  }

  return {
    positions: outPositions,
    normals: outNormals,
    colors: outColors,
    uvs: outUvs,
    uv1s: outUv1s,
    indices: outIndices,
  };
}

function splitFlatAndSmoothFaces(
  decoded,
  tolerance = FLAT_NORMAL_TOLERANCE,
  { preserveNormals = false } = {},
) {
  const { positions, normals, colors, uvs = null, uv1s = null, indices } = decoded;
  if (!normals || indices.length < 3) {
    return { flat: decoded, smooth: null };
  }

  const keepFlatNormals = preserveNormals || Boolean(uvs);

  const flatIndices = [];
  const smoothIndices = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    if (isFlatFace(positions, normals, a * 3, b * 3, c * 3, tolerance)) {
      flatIndices.push(a, b, c);
    } else {
      smoothIndices.push(a, b, c);
    }
  }

  if (smoothIndices.length === 0) {
    return {
      flat: { positions, normals: keepFlatNormals ? normals : null, colors, uvs, uv1s, indices },
      smooth: null,
    };
  }
  if (flatIndices.length === 0) {
    return {
      flat: null,
      smooth: decoded,
    };
  }

  return {
    flat: compactSubmesh(
      positions,
      keepFlatNormals ? normals : null,
      colors,
      flatIndices,
      uvs,
      uv1s,
    ),
    smooth: compactSubmesh(positions, normals, colors, smoothIndices, uvs, uv1s),
  };
}

export const DEFAULT_STATIC_WELD_GRID_STEP = 0.065;
export const THIN_TRIM_WELD_GRID_STEP = 0.025;
const THIN_TRIM_MATERIAL_RE =
  /(?:^|\|\s*)(?:(?:gold|iron|bronze|verdigris|neon-gold|fuchsia|marble-[wb]|VCol_PBR_Front_r36_m0)\b|VCol_Emissive_)/i;

export function getStaticWeldGridStep(materialName) {
  if (typeof materialName === 'string' && THIN_TRIM_MATERIAL_RE.test(materialName)) {
    return THIN_TRIM_WELD_GRID_STEP;
  }
  return DEFAULT_STATIC_WELD_GRID_STEP;
}

export function weldPositions(
  positions,
  indices,
  {
    quantizationBits = DRACO_POSITION_QUANTIZATION,
    minGridStep = 0,
    colors = null,
    colorComponents = 4,
    uvs = null,
    uv1s = null,
    normals = null,
    uvQuantizationBits = DRACO_TEXCOORD_QUANTIZATION,
  } = {},
) {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const useQuantized = Number.isInteger(quantizationBits) && quantizationBits > 0;
  if (useQuantized) {
    for (let i = 0; i < indices.length; i++) {
      const base = indices[i] * 3;
      const x = positions[base] || 0;
      const y = positions[base + 1] || 0;
      const z = positions[base + 2] || 0;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  }

  const maxRange = useQuantized ? Math.max(maxX - minX, maxY - minY, maxZ - minZ) : 0;
  const maxQuantized = useQuantized ? (1 << quantizationBits) - 1 : 0;
  const quantStep = useQuantized && maxRange > 0 ? maxRange / maxQuantized : 0;
  const gridStep = Math.max(quantStep, minGridStep, 0);
  const invStep = gridStep > 0 ? 1 / gridStep : 0;
  const uvScale =
    Number.isInteger(uvQuantizationBits) && uvQuantizationBits > 0 ? 1 << uvQuantizationBits : 1024;

  const uniqueMap = new Map();
  const uniqueCoords = [];
  const uniqueNormals = normals ? [] : null;
  const uniqueColors = colors ? [] : null;
  const uniqueUvs = uvs ? [] : null;
  const uniqueUv1s = uv1s ? [] : null;
  const preliminaryIndices = new Uint32Array(indices.length);

  for (let i = 0; i < indices.length; i++) {
    const oldIdx = indices[i];
    const x = positions[oldIdx * 3] || 0;
    const y = positions[oldIdx * 3 + 1] || 0;
    const z = positions[oldIdx * 3 + 2] || 0;
    let key;
    if (invStep > 0) {
      const qx = Math.round((x - minX) * invStep);
      const qy = Math.round((y - minY) * invStep);
      const qz = Math.round((z - minZ) * invStep);
      key = `${qx},${qy},${qz}`;
    } else {
      key = `${x},${y},${z}`;
    }
    if (normals) {
      const nScale = 1 << Math.max(1, DRACO_NORMAL_QUANTIZATION - 1);
      const nBase = oldIdx * 3;
      const qnx = Math.round((normals[nBase] || 0) * nScale);
      const qny = Math.round((normals[nBase + 1] || 0) * nScale);
      const qnz = Math.round((normals[nBase + 2] || 0) * nScale);
      key += `|n:${qnx},${qny},${qnz}`;
    }
    if (colors) {
      const cBase = oldIdx * colorComponents;
      let colorSuffix = '';
      for (let c = 0; c < colorComponents; c++) {
        colorSuffix += `,${colors[cBase + c]}`;
      }
      key += `|${colorSuffix}`;
    }
    if (uvs) {
      const uBase = oldIdx * 2;
      const qu = Math.round((uvs[uBase] || 0) * uvScale);
      const qv = Math.round((uvs[uBase + 1] || 0) * uvScale);
      key += `|u:${qu},${qv}`;
    }
    if (uv1s) {
      const u1Base = oldIdx * 2;
      const qu1 = Math.round((uv1s[u1Base] || 0) * uvScale);
      const qv1 = Math.round((uv1s[u1Base + 1] || 0) * uvScale);
      key += `|u1:${qu1},${qv1}`;
    }

    let newIdx = uniqueMap.get(key);
    if (newIdx === undefined) {
      newIdx = uniqueMap.size;
      uniqueMap.set(key, newIdx);
      uniqueCoords.push(x, y, z);
      if (uniqueNormals) {
        const nBase = oldIdx * 3;
        uniqueNormals.push(normals[nBase], normals[nBase + 1], normals[nBase + 2]);
      }
      if (uniqueColors) {
        const cBase = oldIdx * colorComponents;
        for (let c = 0; c < colorComponents; c++) {
          uniqueColors.push(colors[cBase + c]);
        }
      }
      if (uniqueUvs) {
        const uBase = oldIdx * 2;
        uniqueUvs.push(uvs[uBase], uvs[uBase + 1]);
      }
      if (uniqueUv1s) {
        const u1Base = oldIdx * 2;
        uniqueUv1s.push(uv1s[u1Base], uv1s[u1Base + 1]);
      }
    }
    preliminaryIndices[i] = newIdx;
  }

  // Filter out degenerate and collinear triangles collapsed by welding.
  const keptIndices = [];
  let droppedDegenerate = false;
  for (let i = 0; i < preliminaryIndices.length; i += 3) {
    const a = preliminaryIndices[i];
    const b = preliminaryIndices[i + 1];
    const c = preliminaryIndices[i + 2];
    if (a === b || b === c || c === a) {
      droppedDegenerate = true;
      continue;
    }
    const ax = uniqueCoords[a * 3];
    const ay = uniqueCoords[a * 3 + 1];
    const az = uniqueCoords[a * 3 + 2];
    const abx = uniqueCoords[b * 3] - ax;
    const aby = uniqueCoords[b * 3 + 1] - ay;
    const abz = uniqueCoords[b * 3 + 2] - az;
    const acx = uniqueCoords[c * 3] - ax;
    const acy = uniqueCoords[c * 3 + 1] - ay;
    const acz = uniqueCoords[c * 3 + 2] - az;
    const crx = aby * acz - abz * acy;
    const cry = abz * acx - abx * acz;
    const crz = abx * acy - aby * acx;
    if (0.5 * Math.hypot(crx, cry, crz) <= DEGENERATE_TRIANGLE_AREA_EPSILON) {
      droppedDegenerate = true;
      continue;
    }
    keptIndices.push(a, b, c);
  }

  if (!droppedDegenerate) {
    const result = {
      positions: new Float32Array(uniqueCoords),
      indices: preliminaryIndices,
    };
    if (uniqueNormals) result.normals = new Float32Array(uniqueNormals);
    if (uniqueColors) result.colors = new Uint16Array(uniqueColors);
    if (uniqueUvs) result.uvs = new Float32Array(uniqueUvs);
    if (uniqueUv1s) result.uv1s = new Float32Array(uniqueUv1s);
    return result;
  }

  // Compact away any vertices left unreferenced after degenerate triangle removal.
  const remap = new Int32Array(uniqueMap.size).fill(-1);
  const compactIndices = new Uint32Array(keptIndices.length);
  const compactCoords = [];
  const compactNormals = uniqueNormals ? [] : null;
  const compactColors = uniqueColors ? [] : null;
  const compactUvs = uniqueUvs ? [] : null;
  const compactUv1s = uniqueUv1s ? [] : null;
  let nextVert = 0;

  for (let i = 0; i < keptIndices.length; i++) {
    const vi = keptIndices[i];
    let mapped = remap[vi];
    if (mapped === -1) {
      mapped = nextVert++;
      remap[vi] = mapped;
      compactCoords.push(uniqueCoords[vi * 3], uniqueCoords[vi * 3 + 1], uniqueCoords[vi * 3 + 2]);
      if (compactNormals) {
        compactNormals.push(
          uniqueNormals[vi * 3],
          uniqueNormals[vi * 3 + 1],
          uniqueNormals[vi * 3 + 2],
        );
      }
      if (compactColors) {
        const cBase = vi * colorComponents;
        for (let c = 0; c < colorComponents; c++) {
          compactColors.push(uniqueColors[cBase + c]);
        }
      }
      if (compactUvs) {
        compactUvs.push(uniqueUvs[vi * 2], uniqueUvs[vi * 2 + 1]);
      }
      if (compactUv1s) {
        compactUv1s.push(uniqueUv1s[vi * 2], uniqueUv1s[vi * 2 + 1]);
      }
    }
    compactIndices[i] = mapped;
  }

  const result = {
    positions: new Float32Array(compactCoords),
    indices: compactIndices,
  };
  if (compactNormals) result.normals = new Float32Array(compactNormals);
  if (compactColors) result.colors = new Uint16Array(compactColors);
  if (compactUvs) result.uvs = new Float32Array(compactUvs);
  if (compactUv1s) result.uv1s = new Float32Array(compactUv1s);
  return result;
}

function compactIndexedGeometry(
  positions,
  keptIndices,
  { normals = null, colors = null, colorComponents = 4, uvs = null, uv1s = null } = {},
) {
  const numVerts = positions.length / 3;
  const remap = new Int32Array(numVerts).fill(-1);
  const compactIndices = new Uint32Array(keptIndices.length);
  const compactCoords = [];
  const compactNormals = normals ? [] : null;
  const compactColors = colors ? [] : null;
  const compactUvs = uvs ? [] : null;
  const compactUv1s = uv1s ? [] : null;
  let nextVert = 0;

  for (let i = 0; i < keptIndices.length; i++) {
    const vi = keptIndices[i];
    let mapped = remap[vi];
    if (mapped === -1) {
      mapped = nextVert++;
      remap[vi] = mapped;
      compactCoords.push(positions[vi * 3], positions[vi * 3 + 1], positions[vi * 3 + 2]);
      if (compactNormals) {
        compactNormals.push(normals[vi * 3], normals[vi * 3 + 1], normals[vi * 3 + 2]);
      }
      if (compactColors) {
        const cBase = vi * colorComponents;
        for (let c = 0; c < colorComponents; c++) {
          compactColors.push(colors[cBase + c]);
        }
      }
      if (compactUvs) {
        compactUvs.push(uvs[vi * 2], uvs[vi * 2 + 1]);
      }
      if (compactUv1s) {
        compactUv1s.push(uv1s[vi * 2], uv1s[vi * 2 + 1]);
      }
    }
    compactIndices[i] = mapped;
  }

  const result = {
    positions: new Float32Array(compactCoords),
    indices: compactIndices,
  };
  if (compactNormals) result.normals = new Float32Array(compactNormals);
  if (compactColors) result.colors = new Uint16Array(compactColors);
  if (compactUvs) result.uvs = new Float32Array(compactUvs);
  if (compactUv1s) result.uv1s = new Float32Array(compactUv1s);
  return result;
}

function triangleArea(positions, a, b, c) {
  const ax = positions[a * 3];
  const ay = positions[a * 3 + 1];
  const az = positions[a * 3 + 2];
  const abx = positions[b * 3] - ax;
  const aby = positions[b * 3 + 1] - ay;
  const abz = positions[b * 3 + 2] - az;
  const acx = positions[c * 3] - ax;
  const acy = positions[c * 3 + 1] - ay;
  const acz = positions[c * 3 + 2] - az;
  const crx = aby * acz - abz * acy;
  const cry = abz * acx - abx * acz;
  const crz = abx * acy - aby * acx;
  return 0.5 * Math.hypot(crx, cry, crz);
}

export function pruneDegenerateTriangles(
  positions,
  indices,
  {
    normals = null,
    colors = null,
    colorComponents = 4,
    uvs = null,
    uv1s = null,
    quantizationBits = DRACO_POSITION_QUANTIZATION,
    areaEpsilon = DEGENERATE_TRIANGLE_AREA_EPSILON,
  } = {},
) {
  const useQuantized = Number.isInteger(quantizationBits) && quantizationBits > 0;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  if (useQuantized) {
    for (let i = 0; i < indices.length; i++) {
      const base = indices[i] * 3;
      const x = positions[base] || 0;
      const y = positions[base + 1] || 0;
      const z = positions[base + 2] || 0;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  }

  const maxRange = useQuantized ? Math.max(maxX - minX, maxY - minY, maxZ - minZ) : 0;
  const maxQuantized = useQuantized ? (1 << quantizationBits) - 1 : 0;
  const quantStep = useQuantized && maxRange > 0 ? maxRange / maxQuantized : 0;
  const invStep = quantStep > 0 ? 1 / quantStep : 0;

  const keptIndices = [];
  let dropped = 0;

  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    if (a === b || b === c || c === a || triangleArea(positions, a, b, c) <= areaEpsilon) {
      dropped += 1;
      continue;
    }
    if (invStep > 0) {
      const qax = Math.round((positions[a * 3] - minX) * invStep) * quantStep;
      const qay = Math.round((positions[a * 3 + 1] - minY) * invStep) * quantStep;
      const qaz = Math.round((positions[a * 3 + 2] - minZ) * invStep) * quantStep;
      const qbx = Math.round((positions[b * 3] - minX) * invStep) * quantStep;
      const qby = Math.round((positions[b * 3 + 1] - minY) * invStep) * quantStep;
      const qbz = Math.round((positions[b * 3 + 2] - minZ) * invStep) * quantStep;
      const qcx = Math.round((positions[c * 3] - minX) * invStep) * quantStep;
      const qcy = Math.round((positions[c * 3 + 1] - minY) * invStep) * quantStep;
      const qcz = Math.round((positions[c * 3 + 2] - minZ) * invStep) * quantStep;
      const abx = qbx - qax;
      const aby = qby - qay;
      const abz = qbz - qaz;
      const acx = qcx - qax;
      const acy = qcy - qay;
      const acz = qcz - qaz;
      const crx = aby * acz - abz * acy;
      const cry = abz * acx - abx * acz;
      const crz = abx * acy - aby * acx;
      if (0.5 * Math.hypot(crx, cry, crz) <= areaEpsilon) {
        dropped += 1;
        continue;
      }
    }
    keptIndices.push(a, b, c);
  }

  if (dropped === 0) {
    const out = { positions, indices, droppedCount: 0 };
    if (normals) out.normals = normals;
    if (colors) out.colors = colors;
    if (uvs) out.uvs = uvs;
    if (uv1s) out.uv1s = uv1s;
    return out;
  }

  const compacted = compactIndexedGeometry(positions, keptIndices, {
    normals,
    colors,
    colorComponents,
    uvs,
    uv1s,
  });
  return { ...compacted, droppedCount: dropped };
}

export function sanitizeVertexNormals(positions, normals, indices) {
  if (!normals || !indices || indices.length < 3) {
    return { normals, flippedCount: 0 };
  }
  const numVerts = positions.length / 3;
  const faceSum = new Float64Array(numVerts * 3);

  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    const ax = positions[a * 3];
    const ay = positions[a * 3 + 1];
    const az = positions[a * 3 + 2];
    const abx = positions[b * 3] - ax;
    const aby = positions[b * 3 + 1] - ay;
    const abz = positions[b * 3 + 2] - az;
    const acx = positions[c * 3] - ax;
    const acy = positions[c * 3 + 1] - ay;
    const acz = positions[c * 3 + 2] - az;
    const crx = aby * acz - abz * acy;
    const cry = abz * acx - abx * acz;
    const crz = abx * acy - aby * acx;
    if (0.5 * Math.hypot(crx, cry, crz) <= DEGENERATE_TRIANGLE_AREA_EPSILON) continue;
    faceSum[a * 3] += crx;
    faceSum[a * 3 + 1] += cry;
    faceSum[a * 3 + 2] += crz;
    faceSum[b * 3] += crx;
    faceSum[b * 3 + 1] += cry;
    faceSum[b * 3 + 2] += crz;
    faceSum[c * 3] += crx;
    faceSum[c * 3 + 1] += cry;
    faceSum[c * 3 + 2] += crz;
  }

  let outNormals = null;
  let flippedCount = 0;
  for (let vi = 0; vi < numVerts; vi++) {
    const fx = faceSum[vi * 3];
    const fy = faceSum[vi * 3 + 1];
    const fz = faceSum[vi * 3 + 2];
    const fLen = Math.hypot(fx, fy, fz);
    if (fLen <= 1e-12) continue;
    const nx = normals[vi * 3];
    const ny = normals[vi * 3 + 1];
    const nz = normals[vi * 3 + 2];
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen <= 1e-6) {
      if (!outNormals) outNormals = new Float32Array(normals);
      outNormals[vi * 3] = fx / fLen;
      outNormals[vi * 3 + 1] = fy / fLen;
      outNormals[vi * 3 + 2] = fz / fLen;
      flippedCount += 1;
    } else if (nx * fx + ny * fy + nz * fz < 0) {
      if (!outNormals) outNormals = new Float32Array(normals);
      outNormals[vi * 3] = -nx;
      outNormals[vi * 3 + 1] = -ny;
      outNormals[vi * 3 + 2] = -nz;
      flippedCount += 1;
    }
  }

  return { normals: outNormals ?? normals, flippedCount };
}

function clipPoly2D(subject, clip) {
  let out = subject;
  for (let i = 0; i < clip.length; i++) {
    const a = clip[i];
    const b = clip[(i + 1) % clip.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const inp = out;
    out = [];
    if (inp.length === 0) break;
    for (let j = 0; j < inp.length; j++) {
      const curr = inp[j];
      const prev = inp[(j + inp.length - 1) % inp.length];
      const currIn = ex * (curr[1] - a[1]) - ey * (curr[0] - a[0]) >= -1e-9;
      const prevIn = ex * (prev[1] - a[1]) - ey * (prev[0] - a[0]) >= -1e-9;
      if (currIn !== prevIn) {
        const dx = curr[0] - prev[0];
        const dy = curr[1] - prev[1];
        const denom = ex * dy - ey * dx;
        if (Math.abs(denom) > 1e-12) {
          const t = (ex * (a[1] - prev[1]) - ey * (a[0] - prev[0])) / denom;
          out.push([prev[0] + t * dx, prev[1] + t * dy]);
        }
      }
      if (currIn) out.push(curr);
    }
  }
  return out;
}

function polyArea2D(poly) {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    area += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(area) * 0.5;
}

function ensureCCW2D(tri) {
  const cross =
    (tri[1][0] - tri[0][0]) * (tri[2][1] - tri[0][1]) -
    (tri[1][1] - tri[0][1]) * (tri[2][0] - tri[0][0]);
  return cross < 0 ? [tri[0], tri[2], tri[1]] : tri;
}

function materialCoplanarPriority(matDef, matIdx) {
  if (!matDef) return 0;
  const name = (matDef.name ?? '').toLowerCase();
  const ef = matDef.emissiveFactor;
  const hasEmissive =
    (Array.isArray(ef) && (ef[0] > 0 || ef[1] > 0 || ef[2] > 0)) ||
    matDef.extensions?.KHR_materials_emissive_strength !== undefined ||
    name.includes('emissive') ||
    name.includes('glow') ||
    name.includes('lamp');
  if (hasEmissive) return 3;
  const metallic = matDef.pbrMetallicRoughness?.metallicFactor ?? 0;
  if (
    metallic >= 0.4 ||
    name.includes('gold') ||
    name.includes('bronze') ||
    name.includes('iron') ||
    name.includes('verdigris') ||
    name.includes('trim') ||
    name.includes('brass')
  ) {
    return 2;
  }
  if (name.includes('wood') || name.includes('glass') || name.includes('window')) {
    return 1;
  }
  return 0 * (matIdx >= 0 ? 1 : 1);
}

function computeChunkQuantStep(positions, quantizationBits = DRACO_POSITION_QUANTIZATION) {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  const maxRange = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
  return maxRange > 0 ? maxRange / ((1 << quantizationBits) - 1) : 0;
}

function separateCoplanarCrossMaterialFaces(
  chunks,
  materials,
  { maxIterations = 3, clearanceScale = 1 } = {},
) {
  if (chunks.length < 2) return { totalBiased: 0, modifiedChunks: new Set() };
  const distinctMaterials = new Set(chunks.map((c) => c.material ?? -1));
  if (distinctMaterials.size < 2) return { totalBiased: 0, modifiedChunks: new Set() };

  let totalBiased = 0;
  const modifiedChunks = new Set();
  const CELL_SIZE = 16;

  for (let iter = 0; iter < maxIterations; iter++) {
    const qSteps = chunks.map((chunk) => computeChunkQuantStep(chunk.positions));
    const spatialBuckets = new Map();

    for (let ci = 0; ci < chunks.length; ci++) {
      const chunk = chunks[ci];
      const pos = chunk.positions;
      const idx = chunk.indices;
      const matIdx = chunk.material ?? -1;
      const matDef = matIdx >= 0 ? materials[matIdx] : null;
      const matName = matDef?.name ?? '';
      const doubleSided =
        Boolean(matDef?.doubleSided) &&
        (OPEN_SHEET_CITY_MATERIALS.has(matName) || matName.includes('_Double_'));
      const priority = materialCoplanarPriority(matDef, matIdx);

      for (let f = 0; f < idx.length; f += 3) {
        const a = idx[f];
        const b = idx[f + 1];
        const c = idx[f + 2];
        const ax = pos[a * 3];
        const ay = pos[a * 3 + 1];
        const az = pos[a * 3 + 2];
        const bx = pos[b * 3];
        const by = pos[b * 3 + 1];
        const bz = pos[b * 3 + 2];
        const cx = pos[c * 3];
        const cy = pos[c * 3 + 1];
        const cz = pos[c * 3 + 2];
        const abx = bx - ax;
        const aby = by - ay;
        const abz = bz - az;
        const acx = cx - ax;
        const acy = cy - ay;
        const acz = cz - az;
        let nx = aby * acz - abz * acy;
        let ny = abz * acx - abx * acz;
        let nz = abx * acy - aby * acx;
        const len = Math.hypot(nx, ny, nz);
        if (len <= 2 * DEGENERATE_TRIANGLE_AREA_EPSILON) continue;
        nx /= len;
        ny /= len;
        nz /= len;

        const minX = Math.min(ax, bx, cx);
        const maxX = Math.max(ax, bx, cx);
        const minY = Math.min(ay, by, cy);
        const maxY = Math.max(ay, by, cy);
        const minZ = Math.min(az, bz, cz);
        const maxZ = Math.max(az, bz, cz);
        const tri = {
          ci,
          faceOffset: f,
          matIdx,
          doubleSided,
          priority,
          nx,
          ny,
          nz,
          cnx: Math.abs(nx),
          cny: Math.abs(ny),
          cnz: Math.abs(nz),
          cx: (ax + bx + cx) / 3,
          cy: (ay + by + cy) / 3,
          cz: (az + bz + cz) / 3,
          minX,
          maxX,
          minY,
          maxY,
          minZ,
          maxZ,
          v: [
            [ax, ay, az],
            [bx, by, bz],
            [cx, cy, cz],
          ],
        };
        const nKeys = new Set();
        const addNormalKeys = (vx, vy, vz) => {
          const rnx = Math.round(vx * 4);
          const rny = Math.round(vy * 4);
          const rnz = Math.round(vz * 4);
          const altNx = vx * 4 >= rnx ? rnx + 1 : rnx - 1;
          const altNy = vy * 4 >= rny ? rny + 1 : rny - 1;
          const altNz = vz * 4 >= rnz ? rnz + 1 : rnz - 1;
          const nxList = Math.abs(vx * 4 - rnx) > 0.15 ? [rnx, altNx] : [rnx];
          const nyList = Math.abs(vy * 4 - rny) > 0.15 ? [rny, altNy] : [rny];
          const nzList = Math.abs(vz * 4 - rnz) > 0.15 ? [rnz, altNz] : [rnz];
          for (const kx of nxList) {
            for (const ky of nyList) {
              for (const kz of nzList) {
                nKeys.add(`${kx},${ky},${kz}`);
              }
            }
          }
        };
        addNormalKeys(nx, ny, nz);
        if (doubleSided) {
          addNormalKeys(-nx, -ny, -nz);
        }
        const x0 = Math.floor(minX / CELL_SIZE);
        const x1 = Math.floor(maxX / CELL_SIZE);
        const y0 = Math.floor(minY / CELL_SIZE);
        const y1 = Math.floor(maxY / CELL_SIZE);
        const z0 = Math.floor(minZ / CELL_SIZE);
        const z1 = Math.floor(maxZ / CELL_SIZE);
        for (const nKey of nKeys) {
          for (let gx = x0; gx <= x1; gx++) {
            for (let gy = y0; gy <= y1; gy++) {
              for (let gz = z0; gz <= z1; gz++) {
                const key = `${nKey}|${gx},${gy},${gz}`;
                let list = spatialBuckets.get(key);
                if (!list) {
                  list = [];
                  spatialBuckets.set(key, list);
                }
                list.push(tri);
              }
            }
          }
        }
      }
    }

    // chunkIdx -> Map<faceOffset, { nx, ny, nz, bias }>
    const biasesByChunk = new Map();

    for (const list of spatialBuckets.values()) {
      if (list.length < 2) continue;
      const byMat = new Map();
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        let matList = byMat.get(t.matIdx);
        if (!matList) {
          matList = [];
          byMat.set(t.matIdx, matList);
        }
        matList.push(t);
      }
      if (byMat.size < 2) continue;

      const matLists = [...byMat.values()];
      for (let m1 = 0; m1 < matLists.length; m1++) {
        const listA = matLists[m1];
        for (let m2 = m1 + 1; m2 < matLists.length; m2++) {
          const listB = matLists[m2];
          for (let i = 0; i < listA.length; i++) {
            const A = listA[i];
            for (let j = 0; j < listB.length; j++) {
              const B = listB[j];
              const dot = A.nx * B.nx + A.ny * B.ny + A.nz * B.nz;
              const sameFacing = dot >= COPLANAR_NORMAL_DOT;
              const oppositeDoubleSided =
                dot <= -COPLANAR_NORMAL_DOT && (A.doubleSided || B.doubleSided);
              if (!sameFacing && !oppositeDoubleSided) continue;

              if (A.maxX <= B.minX - 0.01 || B.maxX <= A.minX - 0.01) continue;
              if (A.maxY <= B.minY - 0.01 || B.maxY <= A.minY - 0.01) continue;
              if (A.maxZ <= B.minZ - 0.01 || B.maxZ <= A.minZ - 0.01) continue;

              const planeDist = Math.abs(
                A.nx * (B.cx - A.cx) + A.ny * (B.cy - A.cy) + A.nz * (B.cz - A.cz),
              );
              if (planeDist > COPLANAR_PLANE_TOLERANCE) continue;

              const anx = Math.abs(A.cnx);
              const any = Math.abs(A.cny);
              const anz = Math.abs(A.cnz);
              const proj =
                anx >= any && anx >= anz
                  ? (p) => [p[1], p[2]]
                  : any >= anx && any >= anz
                    ? (p) => [p[0], p[2]]
                    : (p) => [p[0], p[1]];
              const inter = clipPoly2D(ensureCCW2D(A.v.map(proj)), ensureCCW2D(B.v.map(proj)));
              if (inter.length < 3) continue;
              const area3d = polyArea2D(inter) / Math.max(anx, any, anz);
              if (area3d <= COPLANAR_OVERLAP_AREA_EPSILON) continue;

              const aIsSecondary =
                A.priority > B.priority || (A.priority === B.priority && A.matIdx > B.matIdx);
              const target = aIsSecondary ? A : B;
              const other = aIsSecondary ? B : A;
              // Bias along target's front normal (or along the single-sided neighbor's normal if opposite-facing).
              const bnx = sameFacing ? target.nx : !other.doubleSided ? other.nx : target.nx;
              const bny = sameFacing ? target.ny : !other.doubleSided ? other.ny : target.ny;
              const bnz = sameFacing ? target.nz : !other.doubleSided ? other.nz : target.nz;
              const signedDist =
                bnx * (other.cx - target.cx) +
                bny * (other.cy - target.cy) +
                bnz * (other.cz - target.cz);
              const qErr =
                (qSteps[target.ci] + qSteps[other.ci]) *
                1.1 *
                (Math.abs(bnx) + Math.abs(bny) + Math.abs(bnz));
              const clearance =
                Math.max(COPLANAR_MIN_BIAS, qErr + COPLANAR_PLANE_TOLERANCE + 0.002) *
                clearanceScale;
              const bias = Math.max(COPLANAR_MIN_BIAS, signedDist + clearance);

              let chunkMap = biasesByChunk.get(target.ci);
              if (!chunkMap) {
                chunkMap = new Map();
                biasesByChunk.set(target.ci, chunkMap);
              }
              const prev = chunkMap.get(target.faceOffset);
              if (!prev || bias > prev.bias) {
                chunkMap.set(target.faceOffset, { nx: bnx, ny: bny, nz: bnz, bias });
              }
            }
          }
        }
      }
    }

    if (biasesByChunk.size === 0) break;

    for (const [ci, faceMap] of biasesByChunk.entries()) {
      modifiedChunks.add(ci);
      const chunk = chunks[ci];
      const extraFaces = faceMap.size;
      totalBiased += extraFaces;
      const oldVertCount = chunk.positions.length / 3;
      const newVertCount = oldVertCount + extraFaces * 3;
      const nextPos = new Float32Array(newVertCount * 3);
      nextPos.set(chunk.positions);
      const nextNorm = chunk.normals ? new Float32Array(newVertCount * 3) : null;
      if (nextNorm) nextNorm.set(chunk.normals);
      const nextCol = chunk.colors ? new Uint16Array(newVertCount * 4) : null;
      if (nextCol) nextCol.set(chunk.colors);
      const nextUv = chunk.uvs ? new Float32Array(newVertCount * 2) : null;
      if (nextUv) nextUv.set(chunk.uvs);
      const nextUv1 = chunk.uv1s ? new Float32Array(newVertCount * 2) : null;
      if (nextUv1) nextUv1.set(chunk.uv1s);
      const nextIdx = new Uint32Array(chunk.indices);

      let cursor = oldVertCount;
      const sortedFaceEntries = [...faceMap.entries()].sort((a, b) => a[0] - b[0]);
      for (const [faceOffset, { nx, ny, nz, bias }] of sortedFaceEntries) {
        for (let k = 0; k < 3; k++) {
          const oldVi = nextIdx[faceOffset + k];
          const newVi = cursor++;
          nextPos[newVi * 3] = chunk.positions[oldVi * 3] + nx * bias;
          nextPos[newVi * 3 + 1] = chunk.positions[oldVi * 3 + 1] + ny * bias;
          nextPos[newVi * 3 + 2] = chunk.positions[oldVi * 3 + 2] + nz * bias;
          if (nextNorm) {
            nextNorm[newVi * 3] = chunk.normals[oldVi * 3];
            nextNorm[newVi * 3 + 1] = chunk.normals[oldVi * 3 + 1];
            nextNorm[newVi * 3 + 2] = chunk.normals[oldVi * 3 + 2];
          }
          if (nextCol) {
            nextCol[newVi * 4] = chunk.colors[oldVi * 4];
            nextCol[newVi * 4 + 1] = chunk.colors[oldVi * 4 + 1];
            nextCol[newVi * 4 + 2] = chunk.colors[oldVi * 4 + 2];
            nextCol[newVi * 4 + 3] = chunk.colors[oldVi * 4 + 3];
          }
          if (nextUv) {
            nextUv[newVi * 2] = chunk.uvs[oldVi * 2];
            nextUv[newVi * 2 + 1] = chunk.uvs[oldVi * 2 + 1];
          }
          if (nextUv1) {
            nextUv1[newVi * 2] = chunk.uv1s[oldVi * 2];
            nextUv1[newVi * 2 + 1] = chunk.uv1s[oldVi * 2 + 1];
          }
          nextIdx[faceOffset + k] = newVi;
        }
      }

      const compacted = compactIndexedGeometry(nextPos, nextIdx, {
        normals: nextNorm,
        colors: nextCol,
        colorComponents: 4,
        uvs: nextUv,
        uv1s: nextUv1,
      });
      chunk.positions = compacted.positions;
      chunk.indices = compacted.indices;
      if (compacted.normals) chunk.normals = compacted.normals;
      if (compacted.colors) chunk.colors = compacted.colors;
      if (compacted.uvs) chunk.uvs = compacted.uvs;
      if (compacted.uv1s) chunk.uv1s = compacted.uv1s;
    }
  }

  return { totalBiased, modifiedChunks };
}

function canStripFlatNormals(prim, dracoExt) {
  if ((prim.mode ?? 4) !== 4) return false;
  if (prim.attributes?.NORMAL === undefined || dracoExt.attributes?.NORMAL === undefined) {
    return false;
  }
  for (const attrName of Object.keys(prim.attributes)) {
    if (attrName !== 'POSITION' && attrName !== 'NORMAL') {
      return false;
    }
  }
  return true;
}

function encodeDracoPrimitive(
  encModule,
  decModule,
  positions,
  normals,
  indices,
  colors = null,
  uvs = null,
  uv1s = null,
  allowDegenerateRetry = true,
) {
  const numVertices = positions.length / 3;
  const numFaces = indices.length / 3;
  const meshBuilder = new encModule.MeshBuilder();
  const mesh = new encModule.Mesh();
  const encoder = new encModule.Encoder();
  const encodedData = new encModule.DracoInt8Array();

  try {
    meshBuilder.AddFacesToMesh(mesh, numFaces, indices);
    const posAttrId = meshBuilder.AddFloatAttributeToMesh(
      mesh,
      encModule.POSITION,
      numVertices,
      3,
      positions,
    );
    let normAttrId;
    if (normals) {
      normAttrId = meshBuilder.AddFloatAttributeToMesh(
        mesh,
        encModule.NORMAL,
        numVertices,
        3,
        normals,
      );
    }
    let colorAttrId;
    if (colors) {
      colorAttrId = meshBuilder.AddUInt16Attribute(mesh, encModule.COLOR, numVertices, 4, colors);
      meshBuilder.SetNormalizedFlagForAttribute(mesh, colorAttrId, true);
    }
    let uvAttrId;
    if (uvs) {
      uvAttrId = meshBuilder.AddFloatAttributeToMesh(
        mesh,
        encModule.TEX_COORD,
        numVertices,
        2,
        uvs,
      );
    }
    let uv1AttrId;
    if (uv1s) {
      uv1AttrId = meshBuilder.AddFloatAttributeToMesh(
        mesh,
        encModule.TEX_COORD,
        numVertices,
        2,
        uv1s,
      );
    }

    encoder.SetEncodingMethod(encModule.MESH_EDGEBREAKER_ENCODING);
    encoder.SetSpeedOptions(DRACO_ENCODE_SPEED, DRACO_DECODE_SPEED);
    encoder.SetAttributeQuantization(encModule.POSITION, DRACO_POSITION_QUANTIZATION);
    if (normals) {
      encoder.SetAttributeQuantization(encModule.NORMAL, DRACO_NORMAL_QUANTIZATION);
    }
    if (uvs || uv1s) {
      encoder.SetAttributeQuantization(encModule.TEX_COORD, DRACO_TEXCOORD_QUANTIZATION);
    }

    const encodedLen = encoder.EncodeMeshToDracoBuffer(mesh, encodedData);
    if (encodedLen <= 0) {
      throw new Error('Draco encode failed: zero bytes produced');
    }

    const bytes = Buffer.allocUnsafe(encodedLen);
    for (let i = 0; i < encodedLen; i++) {
      bytes[i] = encodedData.GetValue(i) & 0xff;
    }

    const dracoAttrs = { POSITION: posAttrId };
    if (normAttrId !== undefined) dracoAttrs.NORMAL = normAttrId;
    if (colorAttrId !== undefined) dracoAttrs.COLOR_0 = colorAttrId;
    if (uvAttrId !== undefined) dracoAttrs.TEXCOORD_0 = uvAttrId;
    if (uv1AttrId !== undefined) dracoAttrs.TEXCOORD_1 = uv1AttrId;

    // Decode back once to verify integrity and obtain exact post-encoding point/face counts & bounds.
    const verified = decodeDracoPrimitive(decModule, bytes, { attributes: dracoAttrs });
    if (allowDegenerateRetry && verified.indices) {
      const pruned = pruneDegenerateTriangles(verified.positions, verified.indices, {
        normals: verified.normals ?? null,
        colors: verified.colors ?? null,
        uvs: verified.uvs ?? null,
        uv1s: verified.uv1s ?? null,
        quantizationBits: 0,
      });
      if (pruned.droppedCount > 0) {
        if (pruned.indices.length === 0) return null;
        return encodeDracoPrimitive(
          encModule,
          decModule,
          pruned.positions,
          pruned.normals ?? null,
          pruned.indices,
          pruned.colors ?? null,
          pruned.uvs ?? null,
          pruned.uv1s ?? null,
          false,
        );
      }
    }
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < verified.positions.length; i += 3) {
      const x = verified.positions[i];
      const y = verified.positions[i + 1];
      const z = verified.positions[i + 2];
      if (x < min[0]) min[0] = x;
      if (y < min[1]) min[1] = y;
      if (z < min[2]) min[2] = z;
      if (x > max[0]) max[0] = x;
      if (y > max[1]) max[1] = y;
      if (z > max[2]) max[2] = z;
    }

    return {
      bytes,
      dracoAttrs,
      vertexCount: verified.numPoints,
      indexCount: verified.numFaces * 3,
      hasNormals: Boolean(verified.normals),
      hasColors: Boolean(verified.colors),
      hasUvs: Boolean(verified.uvs),
      hasUv1s: Boolean(verified.uv1s),
      min,
      max,
      verified,
    };
  } finally {
    encModule.destroy(encodedData);
    encModule.destroy(encoder);
    encModule.destroy(mesh);
    encModule.destroy(meshBuilder);
  }
}

function fillVertexColor4UInt16(vertexCount, rgba16) {
  const out = new Uint16Array(vertexCount * 4);
  const [r, g, b, a] = rgba16;
  for (let i = 0; i < vertexCount; i++) {
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = a;
  }
  return out;
}

function rescaleVertexColorAlpha(colors, alphaScale) {
  if (Math.abs(alphaScale - 1) <= 1e-6) return colors;
  const out = new Uint16Array(colors.length);
  for (let i = 0; i < colors.length; i += 4) {
    out[i] = colors[i];
    out[i + 1] = colors[i + 1];
    out[i + 2] = colors[i + 2];
    out[i + 3] = Math.min(65535, Math.max(0, Math.round(colors[i + 3] * alphaScale)));
  }
  return out;
}

function transformAndAppend(bucket, decoded, worldMatrix, fillRgba16 = null, alphaScale = 1) {
  const { positions, normals, colors, uvs = null, uv1s = null, indices } = decoded;
  const vertexCount = positions.length / 3;
  const outPos = new Float32Array(positions.length);
  const outNorm = normals && bucket.normalChunks ? new Float32Array(normals.length) : null;
  const outIdx = new Uint32Array(indices.length);

  const isIdentity = worldMatrix === null || worldMatrix.equals(new THREE.Matrix4());
  const det = isIdentity ? 1 : worldMatrix.determinant();
  const flipWinding = det < 0;

  if (isIdentity) {
    outPos.set(positions);
    if (outNorm) outNorm.set(normals);
  } else {
    const v = new THREE.Vector3();
    for (let i = 0; i < vertexCount; i++) {
      v.set(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]).applyMatrix4(worldMatrix);
      outPos[i * 3] = v.x;
      outPos[i * 3 + 1] = v.y;
      outPos[i * 3 + 2] = v.z;
    }
    if (outNorm) {
      const normalMat = new THREE.Matrix3().getNormalMatrix(worldMatrix);
      for (let i = 0; i < vertexCount; i++) {
        v.set(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2])
          .applyMatrix3(normalMat)
          .normalize();
        outNorm[i * 3] = v.x;
        outNorm[i * 3 + 1] = v.y;
        outNorm[i * 3 + 2] = v.z;
      }
    }
  }

  const baseVertex = bucket.totalVertices;
  for (let i = 0; i < indices.length; i += 3) {
    outIdx[i] = indices[i] + baseVertex;
    if (flipWinding) {
      outIdx[i + 1] = indices[i + 2] + baseVertex;
      outIdx[i + 2] = indices[i + 1] + baseVertex;
    } else {
      outIdx[i + 1] = indices[i + 1] + baseVertex;
      outIdx[i + 2] = indices[i + 2] + baseVertex;
    }
  }

  bucket.positionChunks.push(outPos);
  if (outNorm) bucket.normalChunks.push(outNorm);
  if (bucket.colorChunks) {
    if (colors) {
      bucket.colorChunks.push(rescaleVertexColorAlpha(colors, alphaScale));
    } else if (fillRgba16) {
      bucket.colorChunks.push(fillVertexColor4UInt16(vertexCount, fillRgba16));
    }
  }
  if (bucket.uvChunks && uvs) {
    bucket.uvChunks.push(uvs);
  }
  if (bucket.uv1Chunks && uv1s) {
    bucket.uv1Chunks.push(uv1s);
  }
  bucket.indexChunks.push(outIdx);
  bucket.totalVertices += vertexCount;
  bucket.totalIndices += indices.length;
}

function concatTypedArrays(Ctor, chunks, totalLength) {
  const out = new Ctor(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export function partitionMergedGeometryBySpatialGrid(
  positions,
  normals,
  indices,
  {
    cellSize = SPATIAL_GRID_CELL_SIZE,
    minSplitTriangles = OFFLINE_MIN_SPLIT_TRIANGLES,
    minCellTriangles = OFFLINE_MIN_CELL_TRIANGLES,
    minCoarseTriangles = minCellTriangles,
    minSuperTriangles = minCoarseTriangles,
    colors = null,
    uvs = null,
    uv1s = null,
  } = {},
) {
  const totalFaces = indices.length / 3;
  if (totalFaces === 0) return [];
  if (cellSize <= 0 || totalFaces < minSplitTriangles) {
    return [{ spatialCell: 'all', positions, normals, colors, uvs, uv1s, indices }];
  }

  const faceCellKeys = new Array(totalFaces);
  const fineCellCounts = new Map();
  const fineCellCoords = new Map();

  for (let f = 0; f < totalFaces; f++) {
    const i0 = indices[f * 3] * 3;
    const i1 = indices[f * 3 + 1] * 3;
    const i2 = indices[f * 3 + 2] * 3;
    const cx = (positions[i0] + positions[i1] + positions[i2]) / 3;
    const cz = (positions[i0 + 2] + positions[i1 + 2] + positions[i2 + 2]) / 3;
    const gx = Math.floor(cx / cellSize);
    const gz = Math.floor(cz / cellSize);
    const key = `${gx},${gz}`;
    faceCellKeys[f] = key;
    fineCellCounts.set(key, (fineCellCounts.get(key) ?? 0) + 1);
    if (!fineCellCoords.has(key)) {
      fineCellCoords.set(key, [gx, gz]);
    }
  }

  if (fineCellCounts.size <= 1) {
    const [onlyKey] = fineCellCounts.keys();
    return [{ spatialCell: `f:${onlyKey}`, positions, normals, colors, uvs, uv1s, indices }];
  }

  // Tier 1 -> Tier 2: fine cells meeting minCellTriangles stay fine; smaller cells route to 2x2 coarse cells.
  const fineToCoarse = new Map();
  const coarseCounts = new Map();
  const coarseCoords = new Map();
  const fineToTarget = new Map();

  for (const [fineKey, count] of fineCellCounts) {
    if (count >= minCellTriangles) {
      fineToTarget.set(fineKey, `f:${fineKey}`);
    } else {
      const [gx, gz] = fineCellCoords.get(fineKey);
      const cgx = Math.floor(gx / 2);
      const cgz = Math.floor(gz / 2);
      const coarseKey = `${cgx},${cgz}`;
      fineToCoarse.set(fineKey, coarseKey);
      coarseCounts.set(coarseKey, (coarseCounts.get(coarseKey) ?? 0) + count);
      if (!coarseCoords.has(coarseKey)) {
        coarseCoords.set(coarseKey, [cgx, cgz]);
      }
    }
  }

  // Tier 2 -> Tier 3: coarse cells meeting minCoarseTriangles stay 2x2 coarse; smaller cells route to 4x4 super-cells.
  const coarseToSuper = new Map();
  const superCounts = new Map();
  const coarseToTarget = new Map();

  for (const [coarseKey, count] of coarseCounts) {
    if (count >= minCoarseTriangles) {
      coarseToTarget.set(coarseKey, `c:${coarseKey}`);
    } else {
      const [cgx, cgz] = coarseCoords.get(coarseKey);
      const sgx = Math.floor(cgx / 2);
      const sgz = Math.floor(cgz / 2);
      const superKey = `${sgx},${sgz}`;
      coarseToSuper.set(coarseKey, superKey);
      superCounts.set(superKey, (superCounts.get(superKey) ?? 0) + count);
    }
  }

  // Tier 3 -> Tier 4: super-cells meeting minSuperTriangles stay 4x4 super; remaining tiny cells merge into whole-bucket fallback.
  const superToTarget = new Map();
  for (const [superKey, count] of superCounts) {
    if (count >= minSuperTriangles) {
      superToTarget.set(superKey, `s:${superKey}`);
    } else {
      superToTarget.set(superKey, 'fallback');
    }
  }

  for (const [fineKey, coarseKey] of fineToCoarse) {
    const coarseTarget = coarseToTarget.get(coarseKey);
    if (coarseTarget !== undefined) {
      fineToTarget.set(fineKey, coarseTarget);
    } else {
      fineToTarget.set(fineKey, superToTarget.get(coarseToSuper.get(coarseKey)));
    }
  }

  const targetFaceLists = new Map();
  for (let f = 0; f < totalFaces; f++) {
    const targetKey = fineToTarget.get(faceCellKeys[f]);
    let list = targetFaceLists.get(targetKey);
    if (!list) {
      list = [];
      targetFaceLists.set(targetKey, list);
    }
    list.push(f);
  }

  if (targetFaceLists.size <= 1) {
    const [onlyTarget] = targetFaceLists.keys();
    return [{ spatialCell: onlyTarget, positions, normals, colors, uvs, uv1s, indices }];
  }

  const numVertices = positions.length / 3;
  const remap = new Int32Array(numVertices);
  const sortedTargets = [...targetFaceLists.keys()].sort();
  const chunks = [];

  for (const spatialCell of sortedTargets) {
    const faces = targetFaceLists.get(spatialCell);
    remap.fill(-1);
    const cellIndices = new Uint32Array(faces.length * 3);
    const usedOldVertices = [];

    for (let i = 0; i < faces.length; i++) {
      const f = faces[i];
      for (let corner = 0; corner < 3; corner++) {
        const oldVi = indices[f * 3 + corner];
        let newVi = remap[oldVi];
        if (newVi === -1) {
          newVi = usedOldVertices.length;
          remap[oldVi] = newVi;
          usedOldVertices.push(oldVi);
        }
        cellIndices[i * 3 + corner] = newVi;
      }
    }

    const cellPositions = new Float32Array(usedOldVertices.length * 3);
    const cellNormals = normals ? new Float32Array(usedOldVertices.length * 3) : null;
    const cellColors = colors ? new Uint16Array(usedOldVertices.length * 4) : null;
    const cellUvs = uvs ? new Float32Array(usedOldVertices.length * 2) : null;
    const cellUv1s = uv1s ? new Float32Array(usedOldVertices.length * 2) : null;
    for (let newVi = 0; newVi < usedOldVertices.length; newVi++) {
      const oldVi = usedOldVertices[newVi];
      cellPositions[newVi * 3] = positions[oldVi * 3];
      cellPositions[newVi * 3 + 1] = positions[oldVi * 3 + 1];
      cellPositions[newVi * 3 + 2] = positions[oldVi * 3 + 2];
      if (cellNormals) {
        cellNormals[newVi * 3] = normals[oldVi * 3];
        cellNormals[newVi * 3 + 1] = normals[oldVi * 3 + 1];
        cellNormals[newVi * 3 + 2] = normals[oldVi * 3 + 2];
      }
      if (cellColors) {
        cellColors[newVi * 4] = colors[oldVi * 4];
        cellColors[newVi * 4 + 1] = colors[oldVi * 4 + 1];
        cellColors[newVi * 4 + 2] = colors[oldVi * 4 + 2];
        cellColors[newVi * 4 + 3] = colors[oldVi * 4 + 3];
      }
      if (cellUvs) {
        cellUvs[newVi * 2] = uvs[oldVi * 2];
        cellUvs[newVi * 2 + 1] = uvs[oldVi * 2 + 1];
      }
      if (cellUv1s) {
        cellUv1s[newVi * 2] = uv1s[oldVi * 2];
        cellUv1s[newVi * 2 + 1] = uv1s[oldVi * 2 + 1];
      }
    }

    chunks.push({
      spatialCell,
      positions: cellPositions,
      normals: cellNormals,
      colors: cellColors,
      uvs: cellUvs,
      uv1s: cellUv1s,
      indices: cellIndices,
    });
  }

  return chunks;
}

function canUseOfflineMaterialMerge(prim) {
  if ((prim.mode ?? 4) !== 4) return false;
  if (!prim.extensions?.[DRACO_EXT]) return false;
  for (const attrName of Object.keys(prim.attributes ?? {})) {
    if (
      attrName !== 'POSITION' &&
      attrName !== 'NORMAL' &&
      attrName !== 'COLOR_0' &&
      attrName !== 'TEXCOORD_0' &&
      attrName !== 'TEXCOORD_1'
    ) {
      return false;
    }
  }
  return true;
}

function createOfflineMergedMaterialDef(group) {
  const isEmissive = group.emissiveMode === 'vcolor';
  const sideTag = group.side === 'double' ? 'Double' : 'Front';
  const rTag = Math.round((group.roughness ?? 0) * 100);
  const mTag = Math.round((group.metalness ?? 0) * 100);
  const pbrTag = group.pbrSet ? `_${group.pbrSet}` : '';
  const pbrMetallicRoughness = {
    baseColorFactor: [1, 1, 1, 1],
    roughnessFactor: group.roughness,
  };
  if (group.hasExplicitMetalness || group.metalness !== 1) {
    pbrMetallicRoughness.metallicFactor = group.metalness;
  }
  if (group.textureRefs?.baseColorTexture) {
    pbrMetallicRoughness.baseColorTexture = structuredClone(group.textureRefs.baseColorTexture);
  }
  if (group.textureRefs?.metallicRoughnessTexture) {
    pbrMetallicRoughness.metallicRoughnessTexture = structuredClone(
      group.textureRefs.metallicRoughnessTexture,
    );
  }

  const extras = { offlineVertexColor: true };
  if (isEmissive) extras.emissiveVColor = true;
  if (group.side === 'double') extras.openSheet = true;
  if (group.pbrSet) extras.pbrSet = group.pbrSet;

  const matDef = {
    name: `Coco | VCol_${isEmissive ? 'Emissive' : 'PBR'}_${sideTag}${pbrTag}_r${rTag}_m${mTag}`,
    pbrMetallicRoughness,
    extras,
  };
  if (group.textureRefs?.normalTexture) {
    matDef.normalTexture = structuredClone(group.textureRefs.normalTexture);
  }
  if (group.textureRefs?.occlusionTexture) {
    matDef.occlusionTexture = structuredClone(group.textureRefs.occlusionTexture);
  }
  if (group.side === 'double') {
    matDef.doubleSided = true;
  }
  if (isEmissive) {
    matDef.emissiveFactor = [1, 1, 1];
    matDef.extensions = {
      KHR_materials_emissive_strength: {
        emissiveStrength: group.maxEffectiveEmissive,
      },
    };
  }
  return matDef;
}

export async function optimizeCityGlbBuffer(
  inputBuffer,
  {
    cellSize = SPATIAL_GRID_CELL_SIZE,
    minSplitTriangles = OFFLINE_MIN_SPLIT_TRIANGLES,
    minCellTriangles = OFFLINE_MIN_CELL_TRIANGLES,
    minCoarseTriangles = minCellTriangles,
    minSuperTriangles = minCoarseTriangles,
    bakeSmallArchetypes = true,
    bakeMaxVertexBudget = DEFAULT_BAKE_MAX_VERTEX_BUDGET,
    bakeBytesPerVertexEstimate = DEFAULT_BAKE_BYTES_PER_VERTEX,
    bakeMinInstances = DEFAULT_BAKE_MIN_INSTANCES,
    bakeMaxMeshVertices = DEFAULT_BAKE_MAX_MESH_VERTICES,
    protectedArchetypeNames = PROTECTED_ARCHETYPE_NAMES,
    protectedArchetypePrefixes = PROTECTED_ARCHETYPE_PREFIXES,
    maxSkylineSpireArchetypes = DEFAULT_MAX_SKYLINE_SPIRE_ARCHETYPES,
    stripNonSemanticArchetypeNames = true,
    gpuInstancingMinInstances = DEFAULT_GPU_INSTANCING_MIN_INSTANCES,
  } = {},
) {
  const { gltf: rawGltf, bin } = parseGlb(inputBuffer);
  const [decModule, encModule] = await Promise.all([
    draco3d.createDecoderModule({}),
    draco3d.createEncoderModule({}),
  ]);

  // Unpack any existing EXT_mesh_gpu_instancing nodes into flat leaf nodes so that
  // spire consolidation, static baking, and re-packing are completely idempotent.
  let gltf = rawGltf;
  const hasInputGpuInstancing = (rawGltf.nodes ?? []).some(
    (n) => n.mesh !== undefined && n.extensions?.[GPU_INSTANCING_EXT]?.attributes,
  );
  if (hasInputGpuInstancing) {
    const srcNodes = rawGltf.nodes ?? [];
    const expandedNodes = [];
    const oldToNewIndices = new Map();
    const tmpLocal = new THREE.Matrix4();
    const tmpInst = new THREE.Matrix4();
    const tmpCombined = new THREE.Matrix4();
    const tmpP = new THREE.Vector3();
    const tmpQ = new THREE.Quaternion();
    const tmpS = new THREE.Vector3();

    for (let i = 0; i < srcNodes.length; i++) {
      const node = srcNodes[i];
      const instTransforms =
        node.mesh !== undefined && node.extensions?.[GPU_INSTANCING_EXT]?.attributes
          ? getNodeInstanceTransforms(rawGltf, bin, node)
          : null;
      if (!instTransforms) {
        const newIdx = expandedNodes.length;
        expandedNodes.push({ ...node });
        oldToNewIndices.set(i, [newIdx]);
        continue;
      }

      const hasNodeTransform = Boolean(
        node.matrix || node.translation || node.rotation || node.scale,
      );
      if (hasNodeTransform) {
        tmpLocal.copy(getLocalMatrix(node));
      }
      const mapped = [];
      for (const inst of instTransforms) {
        const expanded = { mesh: node.mesh };
        if (hasNodeTransform) {
          tmpP.fromArray(inst.translation ?? [0, 0, 0]);
          tmpQ.fromArray(inst.rotation ?? [0, 0, 0, 1]);
          tmpS.fromArray(inst.scale ?? [1, 1, 1]);
          tmpInst.compose(tmpP, tmpQ, tmpS);
          tmpCombined.multiplyMatrices(tmpLocal, tmpInst);
          tmpCombined.decompose(tmpP, tmpQ, tmpS);
          expanded.translation = [
            roundNodeFloat(tmpP.x),
            roundNodeFloat(tmpP.y),
            roundNodeFloat(tmpP.z),
          ];
          expanded.rotation = [tmpQ.x, tmpQ.y, tmpQ.z, tmpQ.w];
          expanded.scale = [roundNodeFloat(tmpS.x), roundNodeFloat(tmpS.y), roundNodeFloat(tmpS.z)];
        } else {
          if (inst.translation) {
            expanded.translation = [
              roundNodeFloat(inst.translation[0]),
              roundNodeFloat(inst.translation[1]),
              roundNodeFloat(inst.translation[2]),
            ];
          }
          if (inst.rotation) {
            expanded.rotation = inst.rotation;
          }
          if (inst.scale) {
            expanded.scale = [
              roundNodeFloat(inst.scale[0]),
              roundNodeFloat(inst.scale[1]),
              roundNodeFloat(inst.scale[2]),
            ];
          }
        }
        mapped.push(expandedNodes.length);
        expandedNodes.push(expanded);
      }
      oldToNewIndices.set(i, mapped);
    }

    for (const node of expandedNodes) {
      if (node.children?.length) {
        node.children = node.children.flatMap((c) => oldToNewIndices.get(c) ?? []);
      }
    }
    const expandedScenes = (rawGltf.scenes ?? []).map((sc) => ({
      ...sc,
      nodes: (sc.nodes ?? []).flatMap((n) => oldToNewIndices.get(n) ?? []),
    }));
    gltf = { ...rawGltf, nodes: expandedNodes, scenes: expandedScenes };
  }

  const nodes = gltf.nodes ?? [];
  const meshes = gltf.meshes ?? [];
  const srcMaterials = gltf.materials ?? [];
  const materialInfos = srcMaterials.map((matDef, i) => classifyGltfMaterial(matDef, i));
  const { worldMatrices, parentOf } = computeWorldMatrices(gltf);

  // Count how many scene-reachable nodes reference each mesh.
  const sceneIndex = gltf.scene ?? 0;
  const sceneDef = gltf.scenes[sceneIndex];
  const reachableNodes = new Set();
  const stack = [...(sceneDef.nodes ?? [])];
  while (stack.length > 0) {
    const idx = stack.pop();
    if (reachableNodes.has(idx)) continue;
    reachableNodes.add(idx);
    for (const childIdx of nodes[idx].children ?? []) {
      stack.push(childIdx);
    }
  }

  const meshNodes = new Map();
  for (let i = 0; i < nodes.length; i++) {
    if (!reachableNodes.has(i)) continue;
    const mi = nodes[i].mesh;
    if (mi === undefined) continue;
    let list = meshNodes.get(mi);
    if (!list) {
      list = [];
      meshNodes.set(mi, list);
    }
    list.push(i);
  }

  // Optionally consolidate excess skyline spire archetypes (> maxSkylineSpireArchetypes)
  // onto radius-matched kept spires with deterministic yaw rotation offsets.
  const remappedNodeMesh = new Map();
  const remappedNodeRotation = new Map();
  if (maxSkylineSpireArchetypes > 0) {
    const spireEntries = [];
    for (const mi of meshNodes.keys()) {
      const name = meshes[mi]?.name ?? '';
      const match = SKYLINE_SPIRE_ARCHETYPE_RE.exec(name);
      if (!match) continue;
      let maxRadius = 0;
      let maxHeight = 0;
      for (const prim of meshes[mi].primitives ?? []) {
        const posAcc = gltf.accessors?.[prim.attributes?.POSITION];
        if (posAcc?.min && posAcc?.max) {
          maxRadius = Math.max(
            maxRadius,
            Math.abs(posAcc.min[0]),
            Math.abs(posAcc.max[0]),
            Math.abs(posAcc.min[2]),
            Math.abs(posAcc.max[2]),
          );
          maxHeight = Math.max(maxHeight, posAcc.max[1]);
        }
      }
      spireEntries.push({
        mi,
        spireIdx: Number.parseInt(match[1], 10),
        maxRadius,
        maxHeight,
      });
    }
    spireEntries.sort((a, b) => a.spireIdx - b.spireIdx);
    if (spireEntries.length > maxSkylineSpireArchetypes) {
      const keptSpires = spireEntries.slice(0, maxSkylineSpireArchetypes);
      const excessSpires = spireEntries.slice(maxSkylineSpireArchetypes);
      for (const excess of excessSpires) {
        const sameFamily = keptSpires.filter((k) => k.spireIdx % 3 === excess.spireIdx % 3);
        const pool = sameFamily.length > 0 ? sameFamily : keptSpires;
        const safePool = pool.filter((k) => k.maxRadius <= excess.maxRadius + 0.5);
        const candidates = safePool.length > 0 ? safePool : pool;
        candidates.sort(
          (a, b) =>
            Math.abs(a.maxHeight - excess.maxHeight) - Math.abs(b.maxHeight - excess.maxHeight) ||
            a.spireIdx - b.spireIdx,
        );
        const target = candidates[0];
        const yawOffset = ((excess.spireIdx - maxSkylineSpireArchetypes + 1) * Math.PI) / 2;
        const movingNodes = meshNodes.get(excess.mi) ?? [];
        const targetNodes = meshNodes.get(target.mi) ?? [];
        for (const nodeIdx of movingNodes) {
          remappedNodeMesh.set(nodeIdx, target.mi);
          remappedNodeRotation.set(
            nodeIdx,
            multiplyYawIntoRotation(nodes[nodeIdx].rotation, yawOffset),
          );
          targetNodes.push(nodeIdx);
        }
        meshNodes.set(target.mi, targetNodes);
        meshNodes.delete(excess.mi);
      }
    }
  }

  // Classify single-use meshes (exactly 1 node, no children) vs instanced meshes (>1 node).
  const singleUseNodeSet = new Set();
  const singleUseSources = [];
  const instancedMeshSet = new Set();

  for (const [mi, nodeList] of meshNodes.entries()) {
    const mesh = meshes[mi];
    const isSingleUse =
      nodeList.length === 1 &&
      (nodes[nodeList[0]].children?.length ?? 0) === 0 &&
      (mesh.primitives ?? []).every((p) => p.extensions?.[DRACO_EXT] && (p.mode ?? 4) === 4);

    if (isSingleUse) {
      const nodeIdx = nodeList[0];
      singleUseNodeSet.add(nodeIdx);
      const worldMatrix = worldMatrices[nodeIdx];

      for (const prim of mesh.primitives) {
        const dracoExt = prim.extensions[DRACO_EXT];
        const bv = gltf.bufferViews[dracoExt.bufferView];
        const dracoBytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
        singleUseSources.push({ prim, dracoExt, dracoBytes, worldMatrix });
      }
    } else {
      instancedMeshSet.add(mi);
    }
  }

  // Configurable static-baking pass: fold low-vertex high-count instanced archetypes into
  // City_Static_Consolidated when their JSON node bytes exceed estimated Draco binary cost
  // and total welded vertices stay within budget.
  const protectedNameSet = new Set(protectedArchetypeNames);
  if (bakeSmallArchetypes && instancedMeshSet.size > 0) {
    const seenDracoHashes = new Set();
    let currentUniqueVertices = 0;
    for (const mi of meshNodes.keys()) {
      for (const prim of meshes[mi].primitives ?? []) {
        const dracoExt = prim.extensions?.[DRACO_EXT];
        if (!dracoExt) continue;
        const bv = gltf.bufferViews[dracoExt.bufferView];
        const hash = sha256(bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength));
        if (seenDracoHashes.has(hash)) continue;
        seenDracoHashes.add(hash);
        currentUniqueVertices += gltf.accessors?.[prim.attributes?.POSITION]?.count ?? 0;
      }
    }

    let remainingRailPostCount = 0;
    for (const mi of instancedMeshSet) {
      if ((meshes[mi]?.name ?? '').startsWith(RAIL_POST_ARCHETYPE_PREFIX)) {
        remainingRailPostCount++;
      }
    }

    const bakeCandidates = [];
    for (const mi of instancedMeshSet) {
      const mesh = meshes[mi];
      const name = mesh.name ?? '';
      if (protectedNameSet.has(name)) continue;
      if (protectedArchetypePrefixes.some((prefix) => name.startsWith(prefix))) continue;

      const nodeList = meshNodes.get(mi) ?? [];
      if (nodeList.length < bakeMinInstances) continue;
      if (
        !(mesh.primitives ?? []).every((p) => p.extensions?.[DRACO_EXT] && (p.mode ?? 4) === 4) ||
        nodeList.some(
          (ni) => (nodes[ni].children?.length ?? 0) > 0 || worldMatrices[ni].determinant() <= 0,
        )
      ) {
        continue;
      }

      let meshVerts = 0;
      let meshBinBytes = 0;
      const seenMeshBvs = new Set();
      for (const prim of mesh.primitives) {
        meshVerts += gltf.accessors?.[prim.attributes?.POSITION]?.count ?? 0;
        const bvIdx = prim.extensions[DRACO_EXT].bufferView;
        if (!seenMeshBvs.has(bvIdx)) {
          seenMeshBvs.add(bvIdx);
          meshBinBytes += gltf.bufferViews[bvIdx]?.byteLength ?? 0;
        }
      }
      if (meshVerts <= 0 || meshVerts > bakeMaxMeshVertices) continue;

      let nodeJsonBytes = 0;
      for (const ni of nodeList) {
        nodeJsonBytes += estimateCompactedNodeJsonBytes(nodes[ni]);
      }
      const meshJsonBytes = JSON.stringify(mesh).length + 1;
      const totalBakedVerts = meshVerts * nodeList.length;
      const estimatedDracoCost = totalBakedVerts * bakeBytesPerVertexEstimate;
      const estimatedNetSavings = nodeJsonBytes + meshJsonBytes + meshBinBytes - estimatedDracoCost;
      if (estimatedNetSavings <= 0) continue;

      bakeCandidates.push({
        mi,
        name,
        nodeList,
        meshVerts,
        totalBakedVerts,
        estimatedNetSavings,
        savingsPerVertex: estimatedNetSavings / totalBakedVerts,
        isRailPost: name.startsWith(RAIL_POST_ARCHETYPE_PREFIX),
      });
    }

    bakeCandidates.sort((a, b) => b.savingsPerVertex - a.savingsPerVertex || a.mi - b.mi);

    let projectedUniqueVertices = currentUniqueVertices;
    for (const candidate of bakeCandidates) {
      if (candidate.isRailPost && remainingRailPostCount <= MIN_PRESERVED_RAIL_POST_ARCHETYPES) {
        continue;
      }
      const vertexDelta = candidate.totalBakedVerts - candidate.meshVerts;
      if (projectedUniqueVertices + vertexDelta > bakeMaxVertexBudget) continue;

      instancedMeshSet.delete(candidate.mi);
      if (candidate.isRailPost) remainingRailPostCount--;
      projectedUniqueVertices += vertexDelta;

      const mesh = meshes[candidate.mi];
      for (const nodeIdx of candidate.nodeList) {
        singleUseNodeSet.add(nodeIdx);
        const worldMatrix = worldMatrices[nodeIdx];
        for (const prim of mesh.primitives) {
          const dracoExt = prim.extensions[DRACO_EXT];
          const bv = gltf.bufferViews[dracoExt.bufferView];
          const dracoBytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
          singleUseSources.push({ prim, dracoExt, dracoBytes, worldMatrix });
        }
      }
    }
  }

  // Cache Draco decodes and flat/smooth analysis across repeated bufferViews.
  const decodedCache = new Map();
  function getDecodedPrimitive(dracoExt, dracoBytes) {
    const key = `${dracoExt.bufferView}|${JSON.stringify(dracoExt.attributes)}`;
    let decoded = decodedCache.get(key);
    if (!decoded) {
      decoded = decodeDracoPrimitive(decModule, dracoBytes, dracoExt);
      decodedCache.set(key, decoded);
    }
    return decoded;
  }

  const splitCache = new Map();
  function getSplitPrimitive(dracoExt, dracoBytes) {
    const key = `${dracoExt.bufferView}|${JSON.stringify(dracoExt.attributes)}`;
    let split = splitCache.get(key);
    if (!split) {
      const decoded = getDecodedPrimitive(dracoExt, dracoBytes);
      split = splitFlatAndSmoothFaces(decoded);
      splitCache.set(key, split);
    }
    return split;
  }

  const flatCheckCache = new Map();
  function isStandalonePrimFlat(prim, dracoExt, dracoBytes) {
    if (prim.attributes?.NORMAL === undefined || dracoExt.attributes?.NORMAL === undefined) {
      return true;
    }
    const key = `${dracoExt.bufferView}|${dracoExt.attributes.POSITION}|${dracoExt.attributes.NORMAL}`;
    let res = flatCheckCache.get(key);
    if (res === undefined) {
      const decoded = getDecodedPrimitive(dracoExt, dracoBytes);
      res = isFlatShadedPrimitive(decoded.positions, decoded.normals, decoded.indices);
      flatCheckCache.set(key, res);
    }
    return res;
  }

  // Discover which mergeable flat material groups span >= 2 source materials (or already use offline vertex colors).
  const flatMaterialGroups = new Map();
  function recordFlatMaterialUsage(matIndex) {
    if (matIndex === undefined || matIndex < 0 || matIndex >= materialInfos.length) return;
    const info = materialInfos[matIndex];
    if (!info.mergeable) return;
    let group = flatMaterialGroups.get(info.key);
    if (!group) {
      group = {
        key: info.key,
        side: info.side,
        roughness: info.roughness,
        metalness: info.metalness,
        hasExplicitMetalness: info.hasExplicitMetalness,
        emissiveMode: info.emissiveMode,
        maxEffectiveEmissive: 0,
        sourceMaterials: new Set(),
        hasOfflineVertexColor: false,
        pbrSet: info.pbrSet ?? null,
        textureRefs: info.textureRefs ?? null,
      };
      flatMaterialGroups.set(info.key, group);
    }
    group.sourceMaterials.add(matIndex);
    if (info.isOfflineVertexColor) group.hasOfflineVertexColor = true;
    if (info.effectiveEmissiveIntensity > group.maxEffectiveEmissive) {
      group.maxEffectiveEmissive = info.effectiveEmissiveIntensity;
    }
  }

  const sortedInstancedMeshes = [...instancedMeshSet].sort((a, b) => a - b);
  for (const oldMi of sortedInstancedMeshes) {
    for (const prim of meshes[oldMi].primitives) {
      if (!canUseOfflineMaterialMerge(prim)) continue;
      const dracoExt = prim.extensions[DRACO_EXT];
      const bv = gltf.bufferViews[dracoExt.bufferView];
      const dracoBytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
      if (isStandalonePrimFlat(prim, dracoExt, dracoBytes)) {
        recordFlatMaterialUsage(prim.material);
      }
    }
  }

  for (const src of singleUseSources) {
    if (!canUseOfflineMaterialMerge(src.prim)) continue;
    if (src.prim.attributes?.NORMAL === undefined) {
      recordFlatMaterialUsage(src.prim.material);
    } else if (typeof src.prim.extras?.spatialGridTier === 'number') {
      if (src.prim.attributes?.COLOR_0 !== undefined) {
        recordFlatMaterialUsage(src.prim.material);
      }
    } else {
      const split = getSplitPrimitive(src.dracoExt, src.dracoBytes);
      if (split.flat) {
        recordFlatMaterialUsage(src.prim.material);
      }
    }
  }

  // Material working table: starts with cloned input materials + canonical merged materials for active groups.
  const workingMaterials = srcMaterials.map((m) => structuredClone(m));
  const activeMergedGroups = new Map(); // groupKey -> { ...group, materialIndex }

  for (const groupKey of [...flatMaterialGroups.keys()].sort()) {
    const group = flatMaterialGroups.get(groupKey);
    if (group.sourceMaterials.size < 2 && !group.hasOfflineVertexColor) continue;
    if (group.emissiveMode === 'vcolor' && !(group.maxEffectiveEmissive > 0)) continue;

    // Reuse existing canonical offline vertex-color material if it already matches this group cleanly.
    let materialIndex = -1;
    if (group.hasOfflineVertexColor && group.sourceMaterials.size === 1) {
      const [onlyIdx] = group.sourceMaterials;
      materialIndex = onlyIdx;
    } else {
      materialIndex = workingMaterials.length;
      workingMaterials.push(createOfflineMergedMaterialDef(group));
    }
    activeMergedGroups.set(groupKey, { ...group, materialIndex });
  }

  function getMergedGroupForMaterial(matIndex) {
    if (matIndex === undefined || matIndex < 0 || matIndex >= materialInfos.length) return null;
    const info = materialInfos[matIndex];
    if (!info.mergeable) return null;
    return activeMergedGroups.get(info.key) ?? null;
  }

  function getSourceColorParams(matIndex, mergedGroup) {
    const info = materialInfos[matIndex];
    if (info.isOfflineVertexColor) {
      const alphaScale =
        mergedGroup.emissiveMode === 'vcolor' && mergedGroup.maxEffectiveEmissive > 0
          ? info.effectiveEmissiveIntensity / mergedGroup.maxEffectiveEmissive
          : 1;
      return { fillRgba16: null, alphaScale };
    }
    const r = toUint16Unit(info.color[0]);
    const g = toUint16Unit(info.color[1]);
    const b = toUint16Unit(info.color[2]);
    const a =
      mergedGroup.emissiveMode === 'vcolor' && mergedGroup.maxEffectiveEmissive > 0
        ? toUint16Unit(info.effectiveEmissiveIntensity / mergedGroup.maxEffectiveEmissive)
        : 65535;
    return { fillRgba16: [r, g, b, a], alphaScale: 1 };
  }

  // Global deduplication builders for bufferViews and accessors.
  const outBufferViews = [];
  const outBinChunks = [];
  const bufferViewByHash = new Map();
  let currentBinOffset = 0;

  function internBufferView(bytes) {
    const hash = sha256(bytes);
    const existing = bufferViewByHash.get(hash);
    if (existing !== undefined) return existing;

    const paddedLen = align4(bytes.length);
    const chunk = Buffer.alloc(paddedLen, 0x00);
    bytes.copy(chunk);
    const index = outBufferViews.length;
    outBufferViews.push({
      buffer: 0,
      byteOffset: currentBinOffset,
      byteLength: bytes.length,
    });
    outBinChunks.push(chunk);
    currentBinOffset += paddedLen;
    bufferViewByHash.set(hash, index);
    return index;
  }

  const outAccessors = [];
  const accessorByKey = new Map();

  function internAccessor(accDef) {
    const clean = {};
    for (const key of [
      'bufferView',
      'byteOffset',
      'componentType',
      'normalized',
      'count',
      'type',
      'max',
      'min',
    ]) {
      if (accDef[key] !== undefined) {
        if (key === 'min') clean[key] = compactBoundsMin(accDef[key]);
        else if (key === 'max') clean[key] = compactBoundsMax(accDef[key]);
        else clean[key] = accDef[key];
      }
    }
    const key = JSON.stringify(clean);
    const existing = accessorByKey.get(key);
    if (existing !== undefined) return existing;
    const index = outAccessors.length;
    outAccessors.push(clean);
    accessorByKey.set(key, index);
    return index;
  }

  function buildPassthroughDracoPrimitive(prim, dracoExt, dracoBytes) {
    const newBvIndex = internBufferView(dracoBytes);
    const newAttributes = {};
    for (const attrName of Object.keys(prim.attributes).sort()) {
      newAttributes[attrName] = internAccessor(gltf.accessors[prim.attributes[attrName]]);
    }
    const newPrim = {
      attributes: newAttributes,
    };
    if (prim.indices !== undefined) {
      newPrim.indices = internAccessor(gltf.accessors[prim.indices]);
    }
    newPrim.extensions = {
      [DRACO_EXT]: {
        bufferView: newBvIndex,
        attributes: { ...dracoExt.attributes },
      },
    };
    if (prim.material !== undefined) {
      newPrim.material = prim.material;
    }
    if (prim.mode !== undefined && prim.mode !== 4) {
      newPrim.mode = prim.mode;
    }
    if (prim.extras !== undefined) {
      newPrim.extras = { ...prim.extras };
    }
    return newPrim;
  }

  function buildEncodedDracoPrimitive(encoded, material, mode) {
    const newBvIndex = internBufferView(encoded.bytes);

    const attributeDefs = {
      POSITION: {
        componentType: 5126, // FLOAT
        count: encoded.vertexCount,
        type: 'VEC3',
        min: encoded.min,
        max: encoded.max,
      },
    };
    if (encoded.hasNormals) {
      attributeDefs.NORMAL = {
        componentType: 5126, // FLOAT
        count: encoded.vertexCount,
        type: 'VEC3',
      };
    }
    if (encoded.hasColors) {
      attributeDefs.COLOR_0 = {
        componentType: 5123, // UNSIGNED_SHORT
        normalized: true,
        count: encoded.vertexCount,
        type: 'VEC4',
      };
    }
    if (encoded.hasUvs) {
      attributeDefs.TEXCOORD_0 = {
        componentType: 5126, // FLOAT
        count: encoded.vertexCount,
        type: 'VEC2',
      };
    }
    if (encoded.hasUv1s) {
      attributeDefs.TEXCOORD_1 = {
        componentType: 5126, // FLOAT
        count: encoded.vertexCount,
        type: 'VEC2',
      };
    }
    const attributes = {};
    for (const name of Object.keys(attributeDefs).sort()) {
      attributes[name] = internAccessor(attributeDefs[name]);
    }

    const indicesAccessorIdx = internAccessor({
      componentType: encoded.vertexCount > 65535 ? 5125 : 5123, // UNSIGNED_INT : UNSIGNED_SHORT
      count: encoded.indexCount,
      type: 'SCALAR',
    });

    const newPrim = {
      attributes,
      indices: indicesAccessorIdx,
      extensions: {
        [DRACO_EXT]: {
          bufferView: newBvIndex,
          attributes: encoded.dracoAttrs,
        },
      },
    };
    if (material !== undefined) {
      newPrim.material = material;
    }
    if (mode !== undefined && mode !== 4) {
      newPrim.mode = mode;
    }
    return newPrim;
  }

  const strippedDracoCache = new Map();

  function resolveStandaloneDracoPrimitive(prim, dracoExt, dracoBytes) {
    if (!canStripFlatNormals(prim, dracoExt)) {
      return null;
    }

    const cacheKey = `${sha256(dracoBytes)}|${dracoExt.attributes.POSITION}|${dracoExt.attributes.NORMAL}`;
    let cached = strippedDracoCache.get(cacheKey);
    if (cached === undefined) {
      const decoded = getDecodedPrimitive(dracoExt, dracoBytes);
      if (isFlatShadedPrimitive(decoded.positions, decoded.normals, decoded.indices)) {
        const welded = weldPositions(decoded.positions, decoded.indices);
        cached =
          welded.indices.length > 0
            ? encodeDracoPrimitive(encModule, decModule, welded.positions, null, welded.indices)
            : null;
      } else {
        const weldedSmooth = weldPositions(decoded.positions, decoded.indices, {
          normals: decoded.normals,
          colors: decoded.colors,
          colorComponents: 4,
          uvs: decoded.uvs,
          uv1s: decoded.uv1s,
        });
        const pruned = pruneDegenerateTriangles(weldedSmooth.positions, weldedSmooth.indices, {
          normals: weldedSmooth.normals,
          colors: weldedSmooth.colors,
          uvs: weldedSmooth.uvs,
          uv1s: weldedSmooth.uv1s,
          quantizationBits: 0,
        });
        const normCheck = sanitizeVertexNormals(pruned.positions, pruned.normals, pruned.indices);
        const fixNormals =
          normCheck.flippedCount > 0 &&
          !isFlatShadedPrimitive(pruned.positions, normCheck.normals, pruned.indices);
        const weldedVerts = weldedSmooth.positions.length < decoded.positions.length;
        if ((weldedVerts || pruned.droppedCount > 0 || fixNormals) && pruned.indices.length > 0) {
          cached = encodeDracoPrimitive(
            encModule,
            decModule,
            pruned.positions,
            fixNormals ? normCheck.normals : pruned.normals,
            pruned.indices,
            pruned.colors ?? null,
            pruned.uvs ?? null,
            pruned.uv1s ?? null,
          );
        } else {
          cached = null;
        }
      }
      strippedDracoCache.set(cacheKey, cached);
    }

    return cached;
  }

  function optimizeStandaloneDracoPrimitive(prim, dracoExt, dracoBytes) {
    const cached = resolveStandaloneDracoPrimitive(prim, dracoExt, dracoBytes);
    if (cached === null) {
      return buildPassthroughDracoPrimitive(prim, dracoExt, dracoBytes);
    }

    return buildEncodedDracoPrimitive(cached, prim.material, prim.mode);
  }

  // 1. Rebuild instanced meshes: merge compatible flat-shaded primitives into vertex-colored primitives per group.
  const outMeshes = [];
  const oldMeshToNewMesh = new Map();

  for (const oldMi of sortedInstancedMeshes) {
    const oldMesh = meshes[oldMi];
    const instancedEntries = [];
    const groupedFlatPrims = new Map(); // groupKey -> [{ prim, dracoExt, dracoBytes }]
    const groupedSmoothPrims = new Map(); // groupKey -> [{ prim, dracoExt, dracoBytes }]

    for (const prim of oldMesh.primitives) {
      const dracoExt = prim.extensions?.[DRACO_EXT];
      if (!dracoExt) {
        throw new Error(`Expected KHR_draco_mesh_compression on instanced mesh ${oldMi}`);
      }
      const oldBv = gltf.bufferViews[dracoExt.bufferView];
      const dracoBytes = bin.subarray(
        oldBv.byteOffset ?? 0,
        (oldBv.byteOffset ?? 0) + oldBv.byteLength,
      );

      const mergedGroup = canUseOfflineMaterialMerge(prim)
        ? getMergedGroupForMaterial(prim.material)
        : null;
      if (mergedGroup && isStandalonePrimFlat(prim, dracoExt, dracoBytes)) {
        let list = groupedFlatPrims.get(mergedGroup.key);
        if (!list) {
          list = [];
          groupedFlatPrims.set(mergedGroup.key, list);
        }
        list.push({ prim, dracoExt, dracoBytes });
      } else if (
        mergedGroup &&
        mergedGroup.emissiveMode !== 'vcolor' &&
        prim.attributes.NORMAL !== undefined
      ) {
        let list = groupedSmoothPrims.get(mergedGroup.key);
        if (!list) {
          list = [];
          groupedSmoothPrims.set(mergedGroup.key, list);
        }
        list.push({ prim, dracoExt, dracoBytes });
      } else {
        const cached = resolveStandaloneDracoPrimitive(prim, dracoExt, dracoBytes);
        if (cached) {
          instancedEntries.push({
            kind: 'encoded',
            encoded: cached,
            material: prim.material,
            mode: prim.mode ?? 4,
          });
        } else {
          instancedEntries.push({
            kind: 'passthrough',
            prim,
            dracoExt,
            dracoBytes,
            material: prim.material,
            mode: prim.mode ?? 4,
          });
        }
      }
    }

    for (const [isSmoothGroup, groupedMap] of [
      [false, groupedFlatPrims],
      [true, groupedSmoothPrims],
    ]) {
      for (const groupKey of [...groupedMap.keys()].sort()) {
        const entries = groupedMap.get(groupKey);
        const mergedGroup = activeMergedGroups.get(groupKey);

        // Sub-partition by UV/normal attribute layout so attributes stay uniform per primitive.
        const layoutGroups = new Map();
        for (const entry of entries) {
          const hasUvs = entry.prim.attributes.TEXCOORD_0 !== undefined;
          const hasUv1s = entry.prim.attributes.TEXCOORD_1 !== undefined;
          const keepNormals =
            (isSmoothGroup || hasUvs) && entry.prim.attributes.NORMAL !== undefined;
          const layoutKey = `u:${hasUvs ? 1 : 0}|u1:${hasUv1s ? 1 : 0}|n:${keepNormals ? 1 : 0}`;
          let sub = layoutGroups.get(layoutKey);
          if (!sub) {
            sub = { hasUvs, hasUv1s, keepNormals, entries: [] };
            layoutGroups.set(layoutKey, sub);
          }
          sub.entries.push(entry);
        }

        for (const layoutKey of [...layoutGroups.keys()].sort()) {
          const { hasUvs, hasUv1s, keepNormals, entries: subEntries } = layoutGroups.get(layoutKey);

          // Fast-path: single primitive already using the canonical vertex-color material and matching layout.
          if (
            subEntries.length === 1 &&
            subEntries[0].prim.material === mergedGroup.materialIndex &&
            subEntries[0].prim.attributes.COLOR_0 !== undefined &&
            Boolean(subEntries[0].prim.attributes.NORMAL !== undefined) === keepNormals
          ) {
            instancedEntries.push({
              kind: 'passthrough',
              prim: subEntries[0].prim,
              dracoExt: subEntries[0].dracoExt,
              dracoBytes: subEntries[0].dracoBytes,
              material: subEntries[0].prim.material,
              mode: subEntries[0].prim.mode ?? 4,
            });
            continue;
          }

          const merged = {
            positionChunks: [],
            normalChunks: keepNormals ? [] : null,
            colorChunks: [],
            uvChunks: hasUvs ? [] : null,
            uv1Chunks: hasUv1s ? [] : null,
            indexChunks: [],
            totalVertices: 0,
            totalIndices: 0,
          };
          for (const { prim, dracoExt, dracoBytes } of subEntries) {
            const decoded = getDecodedPrimitive(dracoExt, dracoBytes);
            const flatDecoded =
              !keepNormals && decoded.normals ? { ...decoded, normals: null } : decoded;
            const { fillRgba16, alphaScale } = getSourceColorParams(prim.material, mergedGroup);
            transformAndAppend(merged, flatDecoded, null, fillRgba16, alphaScale);
          }

          const positions = concatTypedArrays(
            Float32Array,
            merged.positionChunks,
            merged.totalVertices * 3,
          );
          const normals = keepNormals
            ? concatTypedArrays(Float32Array, merged.normalChunks, merged.totalVertices * 3)
            : null;
          const colors = concatTypedArrays(
            Uint16Array,
            merged.colorChunks,
            merged.totalVertices * 4,
          );
          const uvs = hasUvs
            ? concatTypedArrays(Float32Array, merged.uvChunks, merged.totalVertices * 2)
            : null;
          const uv1s = hasUv1s
            ? concatTypedArrays(Float32Array, merged.uv1Chunks, merged.totalVertices * 2)
            : null;
          const indices = concatTypedArrays(Uint32Array, merged.indexChunks, merged.totalIndices);

          const welded = weldPositions(positions, indices, {
            normals,
            colors,
            colorComponents: 4,
            uvs,
            uv1s,
          });
          if (welded.indices.length === 0) continue;
          let finalPositions = welded.positions;
          let finalNormals = welded.normals ?? null;
          let finalIndices = welded.indices;
          let finalColors = welded.colors;
          let finalUvs = welded.uvs ?? null;
          let finalUv1s = welded.uv1s ?? null;
          if (isSmoothGroup && finalNormals) {
            const pruned = pruneDegenerateTriangles(finalPositions, finalIndices, {
              normals: finalNormals,
              colors: finalColors,
              colorComponents: 4,
              uvs: finalUvs,
              uv1s: finalUv1s,
              quantizationBits: 0,
            });
            finalPositions = pruned.positions;
            finalIndices = pruned.indices;
            finalColors = pruned.colors ?? finalColors;
            finalUvs = pruned.uvs ?? finalUvs;
            finalUv1s = pruned.uv1s ?? finalUv1s;
            if (finalIndices.length === 0) continue;
            const normCheck = sanitizeVertexNormals(finalPositions, pruned.normals, finalIndices);
            finalNormals =
              normCheck.flippedCount > 0 &&
              !isFlatShadedPrimitive(finalPositions, normCheck.normals, finalIndices)
                ? normCheck.normals
                : pruned.normals;
          }
          instancedEntries.push({
            kind: 'chunk',
            material: mergedGroup.materialIndex,
            mode: 4,
            positions: finalPositions,
            normals: finalNormals,
            indices: finalIndices,
            colors: finalColors,
            uvs: finalUvs,
            uv1s: finalUv1s,
          });
        }
      }
    }

    // Separate coplanar cross-material faces across multi-material primitives of this instanced mesh
    // before Draco encoding, preserving untouched passthrough primitives for byte-for-byte idempotency.
    const instancedDistinctMats = new Set(
      instancedEntries.filter((e) => e.mode === 4).map((e) => e.material ?? -1),
    );
    if (instancedDistinctMats.size >= 2) {
      const preChunks = [];
      for (let ei = 0; ei < instancedEntries.length; ei++) {
        const entry = instancedEntries[ei];
        if (entry.mode !== 4) continue;
        if (entry.kind === 'chunk') {
          preChunks.push({
            entryIdx: ei,
            material: entry.material,
            positions: entry.positions,
            normals: entry.normals ?? null,
            indices: entry.indices,
            colors: entry.colors ?? null,
            uvs: entry.uvs ?? null,
            uv1s: entry.uv1s ?? null,
          });
        } else if (entry.kind === 'encoded' && entry.encoded?.verified) {
          const v = entry.encoded.verified;
          preChunks.push({
            entryIdx: ei,
            material: entry.material,
            positions: v.positions,
            normals: v.normals ?? null,
            indices: v.indices,
            colors: v.colors ?? null,
            uvs: v.uvs ?? null,
            uv1s: v.uv1s ?? null,
          });
        } else if (entry.kind === 'passthrough') {
          const d = getDecodedPrimitive(entry.dracoExt, entry.dracoBytes);
          preChunks.push({
            entryIdx: ei,
            material: entry.material,
            positions: d.positions,
            normals: d.normals ?? null,
            indices: d.indices,
            colors: d.colors ?? null,
            uvs: d.uvs ?? null,
            uv1s: d.uv1s ?? null,
          });
        }
      }
      if (preChunks.length >= 2) {
        const { modifiedChunks } = separateCoplanarCrossMaterialFaces(preChunks, workingMaterials);
        for (const ci of modifiedChunks) {
          const pc = preChunks[ci];
          const entry = instancedEntries[pc.entryIdx];
          entry.kind = 'chunk';
          entry.encoded = null;
          entry.positions = pc.positions;
          entry.normals = pc.normals ?? null;
          entry.indices = pc.indices;
          entry.colors = pc.colors ?? null;
          entry.uvs = pc.uvs ?? null;
          entry.uv1s = pc.uv1s ?? null;
        }
      }
    }

    for (const entry of instancedEntries) {
      if (entry.kind !== 'chunk') continue;
      entry.encoded = encodeDracoPrimitive(
        encModule,
        decModule,
        entry.positions,
        entry.normals,
        entry.indices,
        entry.colors,
        entry.uvs,
        entry.uv1s,
      );
      entry.kind = 'encoded';
    }

    // Post-Draco verification pass for multi-material instanced meshes: catch quantization-induced overlaps
    // and re-encode only modified primitives.
    if (instancedDistinctMats.size >= 2) {
      const postChunks = [];
      for (let ei = 0; ei < instancedEntries.length; ei++) {
        const entry = instancedEntries[ei];
        if (entry.mode !== 4) continue;
        if (entry.kind === 'encoded' && entry.encoded?.verified) {
          const v = entry.encoded.verified;
          postChunks.push({
            entryIdx: ei,
            material: entry.material,
            positions: v.positions,
            normals: v.normals ?? null,
            indices: v.indices,
            colors: v.colors ?? null,
            uvs: v.uvs ?? null,
            uv1s: v.uv1s ?? null,
          });
        } else if (entry.kind === 'passthrough') {
          const d = getDecodedPrimitive(entry.dracoExt, entry.dracoBytes);
          postChunks.push({
            entryIdx: ei,
            material: entry.material,
            positions: d.positions,
            normals: d.normals ?? null,
            indices: d.indices,
            colors: d.colors ?? null,
            uvs: d.uvs ?? null,
            uv1s: d.uv1s ?? null,
          });
        }
      }
      if (postChunks.length >= 2) {
        for (let pass = 0; pass < 8; pass++) {
          const { modifiedChunks } = separateCoplanarCrossMaterialFaces(
            postChunks,
            workingMaterials,
            { maxIterations: 2, clearanceScale: 1 + pass * 0.5 },
          );
          if (modifiedChunks.size === 0) break;
          for (const ci of modifiedChunks) {
            const pc = postChunks[ci];
            const entry = instancedEntries[pc.entryIdx];
            const reEncoded = encodeDracoPrimitive(
              encModule,
              decModule,
              pc.positions,
              pc.normals,
              pc.indices,
              pc.colors,
              pc.uvs,
              pc.uv1s,
            );
            entry.kind = 'encoded';
            if (!reEncoded) {
              entry.encoded = null;
              continue;
            }
            entry.encoded = reEncoded;
            pc.positions = reEncoded.verified.positions;
            pc.normals = reEncoded.verified.normals ?? null;
            pc.indices = reEncoded.verified.indices;
            pc.colors = reEncoded.verified.colors ?? null;
            pc.uvs = reEncoded.verified.uvs ?? null;
            pc.uv1s = reEncoded.verified.uv1s ?? null;
          }
        }
      }
    }

    const newPrimitives = [];
    for (const entry of instancedEntries) {
      if (entry.kind === 'passthrough') {
        newPrimitives.push(
          buildPassthroughDracoPrimitive(entry.prim, entry.dracoExt, entry.dracoBytes),
        );
      } else if (entry.encoded) {
        newPrimitives.push(buildEncodedDracoPrimitive(entry.encoded, entry.material, entry.mode));
      }
    }

    const newMeshDef = { primitives: newPrimitives };
    if (
      oldMesh.name &&
      (!stripNonSemanticArchetypeNames ||
        shouldPreserveMeshName(oldMesh.name, protectedNameSet, protectedArchetypePrefixes))
    ) {
      newMeshDef.name = oldMesh.name;
    }
    oldMeshToNewMesh.set(oldMi, outMeshes.length);
    outMeshes.push(newMeshDef);
  }

  // 2. Group single-use static primitives (separating flat vs smooth faces and merging compatible flat materials).
  const identityMatrix = new THREE.Matrix4();
  const singleUseBuckets = new Map();

  function getOrCreateSingleUseBucket(bucketKey, init) {
    let bucket = singleUseBuckets.get(bucketKey);
    if (!bucket) {
      bucket = {
        material: init.material,
        mode: init.mode ?? 4,
        hasColors: Boolean(init.hasColors),
        hasNormals: Boolean(init.hasNormals),
        hasUvs: Boolean(init.hasUvs),
        hasUv1s: Boolean(init.hasUv1s),
        mergedGroup: init.mergedGroup ?? null,
        sources: [],
      };
      singleUseBuckets.set(bucketKey, bucket);
    }
    return bucket;
  }

  for (const src of singleUseSources) {
    const { prim, dracoExt, dracoBytes } = src;
    const mode = prim.mode ?? 4;
    const hasUvs = prim.attributes.TEXCOORD_0 !== undefined;
    const hasUv1s = prim.attributes.TEXCOORD_1 !== undefined;
    const uvTag = `u:${hasUvs ? 1 : 0}|u1:${hasUv1s ? 1 : 0}`;

    if (!canUseOfflineMaterialMerge(prim)) {
      const attrKey = Object.keys(prim.attributes).sort().join(',');
      const bucket = getOrCreateSingleUseBucket(`raw|${prim.material ?? -1}|${mode}|${attrKey}`, {
        material: prim.material,
        mode,
        hasColors: prim.attributes.COLOR_0 !== undefined,
        hasNormals: prim.attributes.NORMAL !== undefined,
        hasUvs,
        hasUv1s,
      });
      bucket.sources.push({ ...src, decoded: null });
      continue;
    }

    const mergedGroup = getMergedGroupForMaterial(prim.material);

    if (prim.attributes.NORMAL === undefined) {
      if (mergedGroup) {
        const bucket = getOrCreateSingleUseBucket(`flat-merged|${mergedGroup.key}|${uvTag}`, {
          material: mergedGroup.materialIndex,
          mode,
          hasColors: true,
          hasNormals: false,
          hasUvs,
          hasUv1s,
          mergedGroup,
        });
        bucket.sources.push({ ...src, decoded: null });
      } else {
        const bucket = getOrCreateSingleUseBucket(`flat-single|${prim.material ?? -1}|${uvTag}`, {
          material: prim.material,
          mode,
          hasColors: false,
          hasNormals: false,
          hasUvs,
          hasUv1s,
        });
        bucket.sources.push({ ...src, decoded: null });
      }
    } else if (typeof prim.extras?.spatialGridTier === 'number') {
      const isMergedNorm = Boolean(mergedGroup && prim.attributes.COLOR_0 !== undefined);
      const bucket = getOrCreateSingleUseBucket(
        isMergedNorm
          ? `${hasUvs ? 'flat-merged-n' : 'smooth-merged'}|${mergedGroup.key}|${uvTag}`
          : `smooth|${prim.material ?? -1}|${uvTag}`,
        {
          material: isMergedNorm ? mergedGroup.materialIndex : prim.material,
          mode,
          hasColors: isMergedNorm || prim.attributes.COLOR_0 !== undefined,
          hasNormals: true,
          hasUvs,
          hasUv1s,
          mergedGroup: isMergedNorm ? mergedGroup : null,
        },
      );
      bucket.sources.push({
        ...src,
        decoded: null,
        wasSplit: false,
      });
    } else {
      const split = getSplitPrimitive(dracoExt, dracoBytes);
      if (split.flat) {
        const flatHasNormals = Boolean(split.flat.normals);
        if (mergedGroup) {
          const bucket = getOrCreateSingleUseBucket(
            `flat-merged${flatHasNormals ? '-n' : ''}|${mergedGroup.key}|${uvTag}`,
            {
              material: mergedGroup.materialIndex,
              mode,
              hasColors: true,
              hasNormals: flatHasNormals,
              hasUvs,
              hasUv1s,
              mergedGroup,
            },
          );
          bucket.sources.push({
            ...src,
            decoded: split.flat,
            wasSplit: Boolean(split.smooth),
          });
        } else {
          const bucket = getOrCreateSingleUseBucket(
            `flat-single${flatHasNormals ? '-n' : ''}|${prim.material ?? -1}|${uvTag}`,
            {
              material: prim.material,
              mode,
              hasColors: false,
              hasNormals: flatHasNormals,
              hasUvs,
              hasUv1s,
            },
          );
          bucket.sources.push({
            ...src,
            decoded: split.flat,
            wasSplit: Boolean(split.smooth),
          });
        }
      }
      if (split.smooth) {
        const srcMatName = workingMaterials[prim.material]?.name ?? '';
        const keepStandaloneEmissive =
          mergedGroup?.emissiveMode === 'vcolor' &&
          (srcMatName === 'Coco | aqua' ||
            srcMatName === 'Coco | candle' ||
            srcMatName === 'Coco | cream' ||
            srcMatName === 'Coco | fuchsia' ||
            srcMatName === 'Coco | neon-gold');
        if (mergedGroup && !keepStandaloneEmissive) {
          const bucket = getOrCreateSingleUseBucket(`smooth-merged|${mergedGroup.key}|${uvTag}`, {
            material: mergedGroup.materialIndex,
            mode,
            hasColors: true,
            hasNormals: true,
            hasUvs,
            hasUv1s,
            mergedGroup,
          });
          bucket.sources.push({
            ...src,
            decoded: split.smooth,
            wasSplit: Boolean(split.flat),
          });
        } else {
          const bucket = getOrCreateSingleUseBucket(`smooth|${prim.material ?? -1}|${uvTag}`, {
            material: prim.material,
            mode,
            hasColors: false,
            hasNormals: true,
            hasUvs,
            hasUv1s,
          });
          bucket.sources.push({
            ...src,
            decoded: split.smooth,
            wasSplit: Boolean(split.flat),
          });
        }
      }
    }
  }

  const sortedBuckets = [...singleUseBuckets.entries()]
    .sort(([ka, a], [kb, b]) => {
      const matDiff = (a.material ?? -1) - (b.material ?? -1);
      if (matDiff !== 0) return matDiff;
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    })
    .map(([, bucket]) => bucket);

  let consolidatedMeshIndex = -1;
  if (sortedBuckets.length > 0) {
    const consolidatedPrimitives = [];
    const pendingEntries = [];
    for (const bucket of sortedBuckets) {
      // Fast-path 1: already spatially chunked with the current tier version, cellSize, canonical material, and identity transforms.
      const seenCells = new Set();
      let alreadyChunked = true;
      for (const src of bucket.sources) {
        const cellTag = src.prim.extras?.spatialCell;
        if (
          src.wasSplit ||
          !src.worldMatrix.equals(identityMatrix) ||
          src.prim.material !== bucket.material ||
          (bucket.hasColors && src.prim.attributes.COLOR_0 === undefined) ||
          (!bucket.hasNormals && src.prim.attributes.NORMAL !== undefined) ||
          typeof cellTag !== 'string' ||
          src.prim.extras?.spatialCellSize !== cellSize ||
          src.prim.extras?.spatialGridTier !== SPATIAL_GRID_TIER_VERSION ||
          seenCells.has(cellTag)
        ) {
          alreadyChunked = false;
          break;
        }
        seenCells.add(cellTag);
      }
      if (alreadyChunked) {
        const ordered = [...bucket.sources].sort((a, b) => {
          const ka = a.prim.extras.spatialCell;
          const kb = b.prim.extras.spatialCell;
          return ka < kb ? -1 : ka > kb ? 1 : 0;
        });
        for (const { prim, dracoExt, dracoBytes } of ordered) {
          pendingEntries.push({
            kind: 'passthrough',
            prim,
            dracoExt,
            dracoBytes,
            standalone: false,
          });
        }
        continue;
      }

      // Fast-path 2: single identity-matrix primitive that fits inside one XZ cell or is below split threshold.
      if (
        bucket.sources.length === 1 &&
        !bucket.sources[0].wasSplit &&
        !bucket.hasColors &&
        bucket.sources[0].prim.material === bucket.material &&
        bucket.sources[0].worldMatrix.equals(identityMatrix)
      ) {
        const { prim, dracoExt, dracoBytes } = bucket.sources[0];
        const posAcc = gltf.accessors[prim.attributes.POSITION];
        const idxAcc = prim.indices !== undefined ? gltf.accessors[prim.indices] : null;
        const triCount = (idxAcc ? idxAcc.count : (posAcc?.count ?? 0)) / 3;
        const fitsInSingleCell =
          posAcc?.min &&
          posAcc?.max &&
          Math.floor(posAcc.min[0] / cellSize) === Math.floor(posAcc.max[0] / cellSize) &&
          Math.floor(posAcc.min[2] / cellSize) === Math.floor(posAcc.max[2] / cellSize);
        if (cellSize <= 0 || fitsInSingleCell || triCount < minSplitTriangles) {
          const decoded = getDecodedPrimitive(dracoExt, dracoBytes);
          const degenerateCheck =
            (prim.mode ?? 4) === 4 && decoded.indices
              ? pruneDegenerateTriangles(decoded.positions, decoded.indices, {
                  quantizationBits: 0,
                })
              : { droppedCount: 0 };
          if (degenerateCheck.droppedCount === 0 && sortedBuckets.length === 1) {
            pendingEntries.push({
              kind: 'passthrough',
              prim,
              dracoExt,
              dracoBytes,
              standalone: true,
            });
            continue;
          }
        }
      }

      const merged = {
        hasNormals: bucket.hasNormals,
        positionChunks: [],
        normalChunks: bucket.hasNormals ? [] : null,
        colorChunks: bucket.hasColors ? [] : null,
        uvChunks: bucket.hasUvs ? [] : null,
        uv1Chunks: bucket.hasUv1s ? [] : null,
        indexChunks: [],
        totalVertices: 0,
        totalIndices: 0,
      };
      for (const src of bucket.sources) {
        const decoded = src.decoded ?? getDecodedPrimitive(src.dracoExt, src.dracoBytes);
        let fillRgba16 = null;
        let alphaScale = 1;
        if (bucket.mergedGroup) {
          ({ fillRgba16, alphaScale } = getSourceColorParams(
            src.prim.material,
            bucket.mergedGroup,
          ));
        }
        transformAndAppend(merged, decoded, src.worldMatrix, fillRgba16, alphaScale);
      }

      let positions = concatTypedArrays(
        Float32Array,
        merged.positionChunks,
        merged.totalVertices * 3,
      );
      const normals = merged.hasNormals
        ? concatTypedArrays(Float32Array, merged.normalChunks, merged.totalVertices * 3)
        : null;
      let colors = bucket.hasColors
        ? concatTypedArrays(Uint16Array, merged.colorChunks, merged.totalVertices * 4)
        : null;
      let uvs = bucket.hasUvs
        ? concatTypedArrays(Float32Array, merged.uvChunks, merged.totalVertices * 2)
        : null;
      let uv1s = bucket.hasUv1s
        ? concatTypedArrays(Float32Array, merged.uv1Chunks, merged.totalVertices * 2)
        : null;
      let indices = concatTypedArrays(Uint32Array, merged.indexChunks, merged.totalIndices);

      const allSourcesAlreadyConsolidated = bucket.sources.every(
        (src) => typeof src.prim.extras?.spatialGridTier === 'number',
      );
      if (bucket.mode === 4 && !normals && !allSourcesAlreadyConsolidated) {
        const materialName =
          bucket.material !== undefined && bucket.material !== null
            ? gltf.materials?.[bucket.material]?.name
            : undefined;
        const welded = weldPositions(positions, indices, {
          minGridStep: getStaticWeldGridStep(materialName),
          colors,
          colorComponents: 4,
          uvs,
          uv1s,
        });
        positions = welded.positions;
        indices = welded.indices;
        if (colors) colors = welded.colors;
        if (uvs) uvs = welded.uvs;
        if (uv1s) uv1s = welded.uv1s;
      }

      if (indices.length === 0) continue;

      const spatialChunks = partitionMergedGeometryBySpatialGrid(positions, normals, indices, {
        cellSize,
        minSplitTriangles,
        minCellTriangles,
        minCoarseTriangles,
        minSuperTriangles,
        colors,
        uvs,
        uv1s,
      });

      for (const chunk of spatialChunks) {
        let chunkPos = chunk.positions;
        let chunkNorm = chunk.normals;
        let chunkIndices = chunk.indices;
        let chunkColors = chunk.colors;
        let chunkUvs = chunk.uvs;
        let chunkUv1s = chunk.uv1s;
        if (bucket.mode === 4) {
          const chunkWelded = weldPositions(chunkPos, chunkIndices, {
            normals: chunkNorm,
            colors: chunkColors,
            colorComponents: 4,
            uvs: chunkUvs,
            uv1s: chunkUv1s,
          });
          chunkPos = chunkWelded.positions;
          if (chunkNorm) chunkNorm = chunkWelded.normals;
          chunkIndices = chunkWelded.indices;
          if (chunkColors) chunkColors = chunkWelded.colors;
          if (chunkUvs) chunkUvs = chunkWelded.uvs;
          if (chunkUv1s) chunkUv1s = chunkWelded.uv1s;
        }
        if (bucket.mode === 4 && chunkIndices.length > 0) {
          const pruned = pruneDegenerateTriangles(chunkPos, chunkIndices, {
            normals: chunkNorm,
            colors: chunkColors,
            colorComponents: 4,
            uvs: chunkUvs,
            uv1s: chunkUv1s,
            quantizationBits: DRACO_POSITION_QUANTIZATION,
          });
          chunkPos = pruned.positions;
          chunkIndices = pruned.indices;
          if (chunkNorm) {
            const normCheck = sanitizeVertexNormals(chunkPos, pruned.normals, chunkIndices);
            chunkNorm =
              normCheck.flippedCount > 0 &&
              !isFlatShadedPrimitive(chunkPos, normCheck.normals, chunkIndices)
                ? normCheck.normals
                : pruned.normals;
          }
          if (chunkColors) chunkColors = pruned.colors;
          if (chunkUvs) chunkUvs = pruned.uvs;
          if (chunkUv1s) chunkUv1s = pruned.uv1s;
        }
        if (chunkIndices.length === 0) continue;
        pendingEntries.push({
          kind: 'chunk',
          bucket,
          material: bucket.material,
          mode: bucket.mode,
          spatialCell: chunk.spatialCell,
          positions: chunkPos,
          normals: chunkNorm,
          indices: chunkIndices,
          colors: chunkColors,
          uvs: chunkUvs,
          uv1s: chunkUv1s,
        });
      }
    }

    const triChunks = [];
    for (let pi = 0; pi < pendingEntries.length; pi++) {
      const e = pendingEntries[pi];
      if (e.kind === 'chunk' && e.mode === 4) {
        triChunks.push({
          pendingIdx: pi,
          material: e.material,
          positions: e.positions,
          normals: e.normals ?? null,
          indices: e.indices,
          colors: e.colors ?? null,
          uvs: e.uvs ?? null,
          uv1s: e.uv1s ?? null,
        });
      } else if (e.kind === 'passthrough' && (e.prim.mode ?? 4) === 4) {
        const d = getDecodedPrimitive(e.dracoExt, e.dracoBytes);
        triChunks.push({
          pendingIdx: pi,
          material: e.prim.material,
          positions: d.positions,
          normals: d.normals ?? null,
          indices: d.indices,
          colors: d.colors ?? null,
          uvs: d.uvs ?? null,
          uv1s: d.uv1s ?? null,
        });
      }
    }
    if (triChunks.length >= 2) {
      const { modifiedChunks } = separateCoplanarCrossMaterialFaces(triChunks, workingMaterials);
      for (const ci of modifiedChunks) {
        const tc = triChunks[ci];
        const entry = pendingEntries[tc.pendingIdx];
        if (entry.kind === 'passthrough') {
          entry.kind = 'chunk';
          entry.material = entry.prim.material;
          entry.mode = entry.prim.mode ?? 4;
          entry.spatialCell = entry.prim.extras?.spatialCell;
        }
        entry.positions = tc.positions;
        entry.normals = tc.normals ?? null;
        entry.indices = tc.indices;
        entry.colors = tc.colors ?? null;
        entry.uvs = tc.uvs ?? null;
        entry.uv1s = tc.uv1s ?? null;
      }
    }

    const encodedEntries = [];
    for (const entry of pendingEntries) {
      if (entry.kind === 'passthrough') {
        encodedEntries.push({ entry, passthrough: true });
        continue;
      }
      const encoded = encodeDracoPrimitive(
        encModule,
        decModule,
        entry.positions,
        entry.normals,
        entry.indices,
        entry.colors,
        entry.uvs,
        entry.uv1s,
      );
      if (!encoded) continue;
      encodedEntries.push({ entry, encoded });
    }

    // Post-Draco verification pass: catch any coplanar pairs induced by 13-bit quantization
    // (including passthrough chunks) and re-encode only the affected chunks so the final decoded GLB has 0 overlaps.
    const postDracoChunks = [];
    for (let i = 0; i < encodedEntries.length; i++) {
      const item = encodedEntries[i];
      if (item.encoded?.verified && item.entry.mode === 4) {
        const v = item.encoded.verified;
        postDracoChunks.push({
          encodedIdx: i,
          material: item.entry.material,
          positions: v.positions,
          normals: v.normals ?? null,
          indices: v.indices,
          colors: v.colors ?? null,
          uvs: v.uvs ?? null,
          uv1s: v.uv1s ?? null,
        });
      } else if (item.passthrough && (item.entry.prim.mode ?? 4) === 4) {
        const d = getDecodedPrimitive(item.entry.dracoExt, item.entry.dracoBytes);
        postDracoChunks.push({
          encodedIdx: i,
          material: item.entry.prim.material,
          positions: d.positions,
          normals: d.normals ?? null,
          indices: d.indices,
          colors: d.colors ?? null,
          uvs: d.uvs ?? null,
          uv1s: d.uv1s ?? null,
        });
      }
    }
    if (postDracoChunks.length >= 2) {
      for (let pass = 0; pass < 8; pass++) {
        const { modifiedChunks } = separateCoplanarCrossMaterialFaces(
          postDracoChunks,
          workingMaterials,
          { maxIterations: 2, clearanceScale: 1 + pass * 0.5 },
        );
        if (modifiedChunks.size === 0) break;
        for (const ci of modifiedChunks) {
          const pc = postDracoChunks[ci];
          const item = encodedEntries[pc.encodedIdx];
          if (item.passthrough) {
            item.passthrough = false;
            item.entry.material = item.entry.prim.material;
            item.entry.mode = item.entry.prim.mode ?? 4;
            item.entry.spatialCell = item.entry.prim.extras?.spatialCell;
          }
          const reEncoded = encodeDracoPrimitive(
            encModule,
            decModule,
            pc.positions,
            pc.normals,
            pc.indices,
            pc.colors,
            pc.uvs,
            pc.uv1s,
          );
          if (!reEncoded) {
            item.encoded = null;
            continue;
          }
          item.encoded = reEncoded;
          pc.positions = reEncoded.verified.positions;
          pc.normals = reEncoded.verified.normals ?? null;
          pc.indices = reEncoded.verified.indices;
          pc.colors = reEncoded.verified.colors ?? null;
          pc.uvs = reEncoded.verified.uvs ?? null;
          pc.uv1s = reEncoded.verified.uv1s ?? null;
        }
      }
    }

    for (const item of encodedEntries) {
      if (item.passthrough) {
        consolidatedPrimitives.push(
          item.entry.standalone
            ? optimizeStandaloneDracoPrimitive(
                item.entry.prim,
                item.entry.dracoExt,
                item.entry.dracoBytes,
              )
            : buildPassthroughDracoPrimitive(
                item.entry.prim,
                item.entry.dracoExt,
                item.entry.dracoBytes,
              ),
        );
        continue;
      }
      if (!item.encoded) continue;
      const newPrim = buildEncodedDracoPrimitive(
        item.encoded,
        item.entry.material,
        item.entry.mode,
      );
      if (item.entry.spatialCell !== undefined) {
        newPrim.extras = {
          spatialCell: item.entry.spatialCell,
          spatialCellSize: cellSize,
          spatialGridTier: SPATIAL_GRID_TIER_VERSION,
        };
      }
      consolidatedPrimitives.push(newPrim);
    }

    consolidatedMeshIndex = outMeshes.length;
    outMeshes.push({
      name: 'City_Static_Consolidated',
      primitives: consolidatedPrimitives,
    });
  }

  // Prune unreferenced materials and remap primitive material indices deterministically.
  const usedMaterialIndices = new Set();
  for (const mesh of outMeshes) {
    for (const prim of mesh.primitives) {
      if (prim.material !== undefined) {
        usedMaterialIndices.add(prim.material);
      }
    }
  }
  const sortedUsedMaterials = [...usedMaterialIndices].sort((a, b) => a - b);
  const oldMatToNewMat = new Map();
  const outMaterials = sortedUsedMaterials.map((oldIdx, newIdx) => {
    oldMatToNewMat.set(oldIdx, newIdx);
    return workingMaterials[oldIdx];
  });
  for (const mesh of outMeshes) {
    for (const prim of mesh.primitives) {
      if (prim.material !== undefined) {
        prim.material = oldMatToNewMat.get(prim.material);
      }
    }
  }

  // 3. Rebuild scene nodes: pack high-count leaf instanced groups (>= gpuInstancingMinInstances)
  //    into EXT_mesh_gpu_instancing binary buffers, keep low-count / hierarchical nodes as JSON,
  //    and append 1 identity node for the consolidated static mesh.
  const gpuInstancingCandidates = new Map(); // newMeshIdx -> oldNodeIdx[]
  if (gpuInstancingMinInstances > 0) {
    for (let i = 0; i < nodes.length; i++) {
      if (!reachableNodes.has(i) || singleUseNodeSet.has(i)) continue;
      const oldNode = nodes[i];
      if (oldNode.mesh === undefined) continue;
      if (parentOf[i] !== -1) continue;
      if ((oldNode.children?.length ?? 0) > 0) continue;
      if (oldNode.matrix) continue;
      const effectiveOldMesh = remappedNodeMesh.get(i) ?? oldNode.mesh;
      const newMeshIdx = oldMeshToNewMesh.get(effectiveOldMesh);
      if (newMeshIdx === undefined) continue;
      let list = gpuInstancingCandidates.get(newMeshIdx);
      if (!list) {
        list = [];
        gpuInstancingCandidates.set(newMeshIdx, list);
      }
      list.push(i);
    }
  }

  const gpuInstancedOldNodeSet = new Set();
  const gpuInstancedGroups = [];
  for (const [newMeshIdx, oldNodeIndices] of [...gpuInstancingCandidates.entries()].sort(
    (a, b) => a[0] - b[0],
  )) {
    if (oldNodeIndices.length < gpuInstancingMinInstances) continue;
    for (const oldIdx of oldNodeIndices) {
      gpuInstancedOldNodeSet.add(oldIdx);
    }
    gpuInstancedGroups.push({ newMeshIdx, oldNodeIndices });
  }

  const oldNodeToNewNode = new Map();
  const keptOldNodes = [];
  for (let i = 0; i < nodes.length; i++) {
    if (!reachableNodes.has(i)) continue;
    if (singleUseNodeSet.has(i)) continue;
    if (gpuInstancedOldNodeSet.has(i)) continue;
    oldNodeToNewNode.set(i, keptOldNodes.length);
    keptOldNodes.push(i);
  }

  const outNodes = keptOldNodes.map((oldIdx) => {
    const oldNode = nodes[oldIdx];
    const next = {};
    if (oldNode.mesh === undefined && oldNode.name) {
      next.name = oldNode.name;
    }
    if (oldNode.mesh !== undefined) {
      const effectiveOldMesh = remappedNodeMesh.get(oldIdx) ?? oldNode.mesh;
      next.mesh = oldMeshToNewMesh.get(effectiveOldMesh);
    }
    if (oldNode.matrix) next.matrix = oldNode.matrix;
    const translation = compactTranslation(oldNode.translation);
    if (translation) next.translation = translation;
    const rotation = remappedNodeRotation.has(oldIdx)
      ? remappedNodeRotation.get(oldIdx)
      : compactRotation(oldNode.rotation);
    if (rotation) next.rotation = rotation;
    const scale = compactScale(oldNode.scale);
    if (scale) next.scale = scale;
    if (oldNode.children?.length) {
      const remappedChildren = oldNode.children
        .filter((c) => oldNodeToNewNode.has(c))
        .map((c) => oldNodeToNewNode.get(c));
      if (remappedChildren.length > 0) next.children = remappedChildren;
    }
    return next;
  });

  const outSceneNodes = (sceneDef.nodes ?? [])
    .filter((n) => oldNodeToNewNode.has(n))
    .map((n) => oldNodeToNewNode.get(n));

  for (const { newMeshIdx, oldNodeIndices } of gpuInstancedGroups) {
    const count = oldNodeIndices.length;
    const translations = new Array(count);
    const rotations = new Array(count);
    const scales = new Array(count);
    let hasTranslation = false;
    let hasRotation = false;
    let hasScale = false;

    for (let i = 0; i < count; i++) {
      const oldIdx = oldNodeIndices[i];
      const oldNode = nodes[oldIdx];
      const t = compactTranslation(oldNode.translation);
      if (t) hasTranslation = true;
      translations[i] = t;

      const r = remappedNodeRotation.has(oldIdx)
        ? remappedNodeRotation.get(oldIdx)
        : compactRotation(oldNode.rotation);
      if (r) hasRotation = true;
      rotations[i] = r;

      const s = compactScale(oldNode.scale);
      if (s) hasScale = true;
      scales[i] = s;
    }

    const attributes = {};
    if (hasTranslation || (!hasRotation && !hasScale)) {
      const arr = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const t = translations[i];
        if (t) {
          arr[i * 3] = t[0];
          arr[i * 3 + 1] = t[1];
          arr[i * 3 + 2] = t[2];
        }
      }
      const bvIdx = internBufferView(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength));
      attributes.TRANSLATION = internAccessor({
        bufferView: bvIdx,
        componentType: 5126,
        count,
        type: 'VEC3',
      });
    }

    if (hasRotation) {
      const arr = new Int16Array(count * 4);
      for (let i = 0; i < count; i++) {
        const r = rotations[i];
        if (r) {
          arr[i * 4] = Math.round(Math.max(-1, Math.min(1, r[0])) * 32767);
          arr[i * 4 + 1] = Math.round(Math.max(-1, Math.min(1, r[1])) * 32767);
          arr[i * 4 + 2] = Math.round(Math.max(-1, Math.min(1, r[2])) * 32767);
          arr[i * 4 + 3] = Math.round(Math.max(-1, Math.min(1, r[3])) * 32767);
        } else {
          arr[i * 4 + 3] = 32767;
        }
      }
      const bvIdx = internBufferView(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength));
      attributes.ROTATION = internAccessor({
        bufferView: bvIdx,
        componentType: 5122,
        normalized: true,
        count,
        type: 'VEC4',
      });
    }

    if (hasScale) {
      const arr = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const s = scales[i];
        if (s) {
          arr[i * 3] = s[0];
          arr[i * 3 + 1] = s[1];
          arr[i * 3 + 2] = s[2];
        } else {
          arr[i * 3] = 1;
          arr[i * 3 + 1] = 1;
          arr[i * 3 + 2] = 1;
        }
      }
      const bvIdx = internBufferView(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength));
      attributes.SCALE = internAccessor({
        bufferView: bvIdx,
        componentType: 5126,
        count,
        type: 'VEC3',
      });
    }

    const gpuNodeIdx = outNodes.length;
    outNodes.push({
      mesh: newMeshIdx,
      extensions: {
        [GPU_INSTANCING_EXT]: {
          attributes,
        },
      },
    });
    outSceneNodes.push(gpuNodeIdx);
  }

  if (consolidatedMeshIndex !== -1) {
    const consolidatedNodeIdx = outNodes.length;
    outNodes.push({
      name: 'City_Static_Consolidated',
      mesh: consolidatedMeshIndex,
    });
    outSceneNodes.push(consolidatedNodeIdx);
  }

  const emittedGpuInstancing = gpuInstancedGroups.length > 0;
  const extensionsUsed = [...(gltf.extensionsUsed ?? [DRACO_EXT])].filter(
    (ext) => ext !== GPU_INSTANCING_EXT,
  );
  const extensionsRequired = [...(gltf.extensionsRequired ?? [DRACO_EXT])].filter(
    (ext) => ext !== GPU_INSTANCING_EXT,
  );
  if (emittedGpuInstancing) {
    extensionsUsed.push(GPU_INSTANCING_EXT);
    extensionsRequired.push(GPU_INSTANCING_EXT);
  }
  const usesEmissiveStrength = outMaterials.some(
    (m) => m.extensions?.KHR_materials_emissive_strength !== undefined,
  );
  if (usesEmissiveStrength && !extensionsUsed.includes('KHR_materials_emissive_strength')) {
    extensionsUsed.push('KHR_materials_emissive_strength');
  }

  let outImages;
  if (Array.isArray(gltf.images) && gltf.images.length > 0) {
    outImages = gltf.images.map((img) => {
      const next = structuredClone(img);
      if (next.bufferView !== undefined) {
        const bv = gltf.bufferViews[next.bufferView];
        const imgBytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
        next.bufferView = internBufferView(imgBytes);
      }
      return next;
    });
  }

  const outBin = Buffer.concat(outBinChunks);
  const outGltf = {
    asset: {
      ...(gltf.asset ?? { version: '2.0' }),
      version: '2.0',
    },
    extensionsUsed,
    extensionsRequired,
    scene: 0,
    scenes: [
      {
        ...(sceneDef.name ? { name: sceneDef.name } : {}),
        nodes: outSceneNodes,
      },
    ],
    nodes: outNodes,
    materials: outMaterials,
    ...(gltf.textures?.length ? { textures: structuredClone(gltf.textures) } : {}),
    ...(outImages ? { images: outImages } : {}),
    ...(gltf.samplers?.length ? { samplers: structuredClone(gltf.samplers) } : {}),
    meshes: outMeshes,
    accessors: outAccessors,
    bufferViews: outBufferViews,
    buffers: [{ byteLength: outBin.length }],
  };

  return buildGlb(outGltf, outBin);
}

function formatDelta(before, after, unit = '') {
  const diff = after - before;
  const pct = before > 0 ? ((diff / before) * 100).toFixed(2) : '0.00';
  const sign = diff > 0 ? '+' : '';
  return `${before.toLocaleString()}${unit} -> ${after.toLocaleString()}${unit} (${sign}${diff.toLocaleString()}${unit}, ${sign}${pct}%)`;
}

const METAL_PALETTE_FACTORS = new Map([
  ['Coco | iron', 0.85],
  ['Coco | verdigris', 0.75],
  ['Coco | gold', 0.95],
  ['Coco | bronze', 0.85],
]);

export function patchCityGlbMetallicFactors(inputBuffer) {
  const { gltf, bin } = parseGlb(inputBuffer);
  for (const matDef of gltf.materials ?? []) {
    if (!matDef.pbrMetallicRoughness) {
      matDef.pbrMetallicRoughness = {};
    }
    const pbr = matDef.pbrMetallicRoughness;
    if ('metalnessFactor' in pbr) {
      delete pbr.metalnessFactor;
    }
    if (METAL_PALETTE_FACTORS.has(matDef.name)) {
      pbr.metallicFactor = METAL_PALETTE_FACTORS.get(matDef.name);
    } else if (
      matDef.extras?.offlineVertexColor === true ||
      matDef.name?.startsWith('Coco | VCol_')
    ) {
      pbr.metallicFactor = 0;
      if (typeof matDef.name === 'string') {
        matDef.name = matDef.name.replace(/_m100$/, '_m0');
      }
    }
  }
  return buildGlb(gltf, bin);
}

export const CALIBRATED_EMISSIVE_PALETTE = Object.freeze({
  // Tier 1: focal pinpoints (> 1.6 bloom threshold)
  'Coco | candle': Object.freeze({ hex: 0xffd86b, strength: 2.6, roughness: 0.25 }),
  // Tier 2: architectural trim & lanterns near threshold
  'Coco | neon-gold': Object.freeze({ hex: 0xffba2e, strength: 1.75, roughness: 0.25 }),
  'Coco | amber': Object.freeze({ hex: 0xffc14d, strength: 1.7, roughness: 0.3 }),
  'Coco | fuchsia': Object.freeze({ hex: 0xff2cb8, strength: 1.7, roughness: 0.3 }),
  'Coco | neon-red': Object.freeze({ hex: 0xff3c5f, strength: 1.65, roughness: 0.25 }),
  'Coco | orchid': Object.freeze({ hex: 0xff5ae8, strength: 1.6, roughness: 0.3 }),
  'Coco | aqua': Object.freeze({ hex: 0x45fff4, strength: 1.55, roughness: 0.3 }),
  // Tier 3: broad glowing surfaces (< 1.6 threshold)
  'Coco | cream': Object.freeze({ hex: 0xffe8ad, strength: 1.35, roughness: 0.3 }),
  'Coco | peach': Object.freeze({ hex: 0xff7854, strength: 1.3, roughness: 0.3 }),
  'Coco | violet': Object.freeze({ hex: 0xa082ff, strength: 1.25, roughness: 0.3 }),
  'Coco | screen-glow': Object.freeze({ hex: 0xd2f5ff, strength: 1.2, roughness: 0.2 }),
  // Supporting emissives sharing VCol roughness buckets (kept for exact RGB identification)
  'Coco | stain-1': Object.freeze({ hex: 0xff6ed9, strength: 1.55, roughness: 0.25 }),
  'Coco | stain-2': Object.freeze({ hex: 0x4cf4ff, strength: 1.55, roughness: 0.25 }),
  'Coco | stain-3': Object.freeze({ hex: 0xffcb47, strength: 1.65, roughness: 0.25 }),
  'Coco | whiteboard': Object.freeze({ hex: 0xf5f0ff, strength: 0.35, roughness: 0.3 }),
});

function buildCalibratedPaletteLookup() {
  const byRoughness = new Map();
  const color = new THREE.Color();
  for (const [name, spec] of Object.entries(CALIBRATED_EMISSIVE_PALETTE)) {
    const rKey = Math.round(spec.roughness * 100);
    let list = byRoughness.get(rKey);
    if (!list) {
      list = [];
      byRoughness.set(rKey, list);
    }
    color.setHex(spec.hex);
    list.push({ name, r: color.r, g: color.g, b: color.b, strength: spec.strength });
  }
  return byRoughness;
}

export async function calibrateCityGlbEmissives(inputBuffer) {
  const { gltf, bin } = parseGlb(inputBuffer);
  const materials = gltf.materials ?? [];
  const paletteByRoughness = buildCalibratedPaletteLookup();

  // 1. Update standalone named emissive materials.
  for (const matDef of materials) {
    const spec = CALIBRATED_EMISSIVE_PALETTE[matDef.name];
    if (!spec) continue;
    if (!matDef.extensions) matDef.extensions = {};
    matDef.extensions.KHR_materials_emissive_strength = {
      ...(matDef.extensions.KHR_materials_emissive_strength ?? {}),
      emissiveStrength: spec.strength,
    };
  }

  // 2. Identify VCol_Emissive_* buckets whose roughness matches calibrated palette entries.
  const bucketMatIndices = new Map(); // matIdx -> { entries, oldStrength }
  for (let i = 0; i < materials.length; i++) {
    const matDef = materials[i];
    if (matDef.extras?.emissiveVColor !== true) continue;
    const roughness = matDef.pbrMetallicRoughness?.roughnessFactor ?? 1;
    const rKey = Math.round(roughness * 100);
    const entries = paletteByRoughness.get(rKey);
    if (!entries?.length) continue;
    const oldStrength = matDef.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
    bucketMatIndices.set(i, { entries, oldStrength });
  }

  if (bucketMatIndices.size === 0) {
    return buildGlb(gltf, bin);
  }

  const [decModule, encModule] = await Promise.all([
    draco3d.createDecoderModule({}),
    draco3d.createEncoderModule({}),
  ]);

  const outBinChunks = [bin];
  let binCursor = align4(bin.length);
  if (binCursor > bin.length) {
    outBinChunks.push(Buffer.alloc(binCursor - bin.length, 0x00));
  }

  // Decode all primitives per bucket, match each vertex RGB to its palette tier, and compute new bucket max.
  const bucketPrims = new Map(); // matIdx -> [{ prim, decoded, strengths }]
  const bucketMaxStrength = new Map(); // matIdx -> number

  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const bucket = bucketMatIndices.get(prim.material);
      if (!bucket) continue;
      const dracoExt = prim.extensions?.[DRACO_EXT];
      if (!dracoExt || dracoExt.attributes?.COLOR_0 === undefined) continue;
      const bv = gltf.bufferViews[dracoExt.bufferView];
      const dracoBytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
      const decoded = decodeDracoPrimitive(decModule, dracoBytes, dracoExt);
      if (!decoded.colors) continue;

      const vertexCount = decoded.numPoints;
      const strengths = new Float32Array(vertexCount);
      let maxStrength = bucketMaxStrength.get(prim.material) ?? 0;

      for (let v = 0; v < vertexCount; v++) {
        const r = decoded.colors[v * 4] / 65535;
        const g = decoded.colors[v * 4 + 1] / 65535;
        const b = decoded.colors[v * 4 + 2] / 65535;
        const oldAlpha = decoded.colors[v * 4 + 3] / 65535;

        let bestEntry = null;
        let bestDistSq = 0.05 * 0.05;
        for (const entry of bucket.entries) {
          const dr = r - entry.r;
          const dg = g - entry.g;
          const db = b - entry.b;
          const distSq = dr * dr + dg * dg + db * db;
          if (distSq < bestDistSq) {
            bestDistSq = distSq;
            bestEntry = entry;
          }
        }
        const s = bestEntry ? bestEntry.strength : oldAlpha * bucket.oldStrength;
        strengths[v] = s;
        if (s > maxStrength) maxStrength = s;
      }

      bucketMaxStrength.set(prim.material, maxStrength);
      let list = bucketPrims.get(prim.material);
      if (!list) {
        list = [];
        bucketPrims.set(prim.material, list);
      }
      list.push({ prim, decoded, strengths });
    }
  }

  // Rewrite vertex alpha ratios and re-encode updated Draco primitives.
  for (const [matIdx, items] of bucketPrims) {
    const maxStrength = bucketMaxStrength.get(matIdx) ?? 0;
    if (!(maxStrength > 0)) continue;
    const matDef = materials[matIdx];
    if (!matDef.extensions) matDef.extensions = {};
    matDef.extensions.KHR_materials_emissive_strength = {
      ...(matDef.extensions.KHR_materials_emissive_strength ?? {}),
      emissiveStrength: maxStrength,
    };

    for (const { prim, decoded, strengths } of items) {
      const nextColors = new Uint16Array(decoded.colors);
      let alphaChanged = false;
      for (let v = 0; v < decoded.numPoints; v++) {
        const nextAlpha = toUint16Unit(strengths[v] / maxStrength);
        if (nextAlpha !== nextColors[v * 4 + 3]) {
          nextColors[v * 4 + 3] = nextAlpha;
          alphaChanged = true;
        }
      }
      if (!alphaChanged) continue;
      const encoded = encodeDracoPrimitive(
        encModule,
        decModule,
        decoded.positions,
        decoded.normals ?? null,
        decoded.indices,
        nextColors,
        decoded.uvs ?? null,
        decoded.uv1s ?? null,
      );
      if (!encoded) continue;

      const paddedLen = align4(encoded.bytes.length);
      const chunk = Buffer.alloc(paddedLen, 0x00);
      encoded.bytes.copy(chunk);
      const bvIndex = gltf.bufferViews.length;
      gltf.bufferViews.push({
        buffer: 0,
        byteOffset: binCursor,
        byteLength: encoded.bytes.length,
      });
      outBinChunks.push(chunk);
      binCursor += paddedLen;

      prim.extensions[DRACO_EXT] = {
        bufferView: bvIndex,
        attributes: encoded.dracoAttrs,
      };
      if (prim.attributes?.POSITION !== undefined && gltf.accessors?.[prim.attributes.POSITION]) {
        gltf.accessors[prim.attributes.POSITION].count = encoded.vertexCount;
        gltf.accessors[prim.attributes.POSITION].min = encoded.min;
        gltf.accessors[prim.attributes.POSITION].max = encoded.max;
      }
      for (const attrName of ['NORMAL', 'COLOR_0', 'TEXCOORD_0', 'TEXCOORD_1']) {
        const accIdx = prim.attributes?.[attrName];
        if (accIdx !== undefined && gltf.accessors?.[accIdx]) {
          gltf.accessors[accIdx].count = encoded.vertexCount;
        }
      }
      if (prim.indices !== undefined && gltf.accessors?.[prim.indices]) {
        gltf.accessors[prim.indices].count = encoded.indexCount;
      }
    }
  }

  const nextBin = Buffer.concat(outBinChunks);
  gltf.buffers = [{ byteLength: nextBin.length }];
  return buildGlb(gltf, nextBin);
}

async function optimizeCityGlbFile({
  inputPath = DEFAULT_GLB_PATH,
  outputPath = inputPath,
  dryRun = false,
  patchMetallic = false,
  calibrateEmissives = false,
} = {}) {
  const inputBuffer = await readFile(inputPath);
  const before = inspectGlb(inputBuffer);
  let preparedBuffer = patchMetallic ? patchCityGlbMetallicFactors(inputBuffer) : inputBuffer;
  if (calibrateEmissives) {
    preparedBuffer = await calibrateCityGlbEmissives(preparedBuffer);
  }
  const outputBuffer = await optimizeCityGlbBuffer(preparedBuffer);
  const after = inspectGlb(outputBuffer);

  if (!dryRun) {
    await writeFile(outputPath, outputBuffer);
  }

  return { before, after, outputBuffer };
}

function parseCliArgs(argv) {
  let inputPath = DEFAULT_GLB_PATH;
  let outputPath = null;
  let dryRun = false;
  let patchMetallic = false;
  let calibrateEmissives = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--input' && argv[i + 1]) {
      inputPath = path.resolve(argv[++i]);
    } else if (arg === '--output' && argv[i + 1]) {
      outputPath = path.resolve(argv[++i]);
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--patch-metallic') {
      patchMetallic = true;
    } else if (arg === '--calibrate-emissives') {
      calibrateEmissives = true;
    }
  }
  return {
    inputPath,
    outputPath: outputPath ?? inputPath,
    dryRun,
    patchMetallic,
    calibrateEmissives,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const options = parseCliArgs(process.argv.slice(2));
  const { before, after } = await optimizeCityGlbFile(options);
  console.log('City GLB Optimization Report');
  console.log('----------------------------');
  console.log(`Raw GLB size:          ${formatDelta(before.rawBytes, after.rawBytes, ' B')}`);
  console.log(`Brotli (.br q9) size:  ${formatDelta(before.brotliBytes, after.brotliBytes, ' B')}`);
  console.log(`JSON chunk size:       ${formatDelta(before.jsonBytes, after.jsonBytes, ' B')}`);
  console.log(`BIN chunk size:        ${formatDelta(before.binBytes, after.binBytes, ' B')}`);
  console.log(`Nodes:                 ${formatDelta(before.nodes, after.nodes)}`);
  console.log(`Meshes:                ${formatDelta(before.meshes, after.meshes)}`);
  console.log(
    `Primitives:            ${formatDelta(before.totalPrimitives, after.totalPrimitives)}`,
  );
  console.log(
    `Unique Draco buffers:  ${formatDelta(before.uniqueDracoBuffers, after.uniqueDracoBuffers)}`,
  );
  console.log(
    `Duplicate Draco bufs:  ${formatDelta(before.duplicateBufferViews, after.duplicateBufferViews)}`,
  );
  console.log(`Unique vertices:       ${formatDelta(before.uniqueVertices, after.uniqueVertices)}`);
  console.log(
    `Unique prims w/ NORM:  ${formatDelta(before.uniquePrimitivesWithNormals, after.uniquePrimitivesWithNormals)}`,
  );
  console.log(`Accessors:             ${formatDelta(before.accessors, after.accessors)}`);
  console.log(`Materials preserved:   ${after.materials}`);
  if (options.dryRun) {
    console.log('(dry-run: no file written)');
  }
}
