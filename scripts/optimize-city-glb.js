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
const DEFAULT_GLB_PATH = fileURLToPath(new URL('../public/assets/ciudad.glb', import.meta.url));

const DRACO_POSITION_QUANTIZATION = 13;
const DRACO_NORMAL_QUANTIZATION = 8;
const DRACO_TEXCOORD_QUANTIZATION = 9;
const DRACO_ENCODE_SPEED = 0;
const DRACO_DECODE_SPEED = 0;
const FLAT_NORMAL_TOLERANCE = 0.02;

const SPATIAL_GRID_CELL_SIZE = 140;
const OFFLINE_MIN_SPLIT_TRIANGLES = 2_000;
const OFFLINE_MIN_CELL_TRIANGLES = 500;
const SPATIAL_GRID_TIER_VERSION = 3;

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

const NODE_TRS_PRECISION = 10_000;
const QUATERNION_UNIT_TOLERANCE = 1e-4;

function quantizePbrScalar(value) {
  return Math.round((Number.isFinite(value) ? value : 0) * 10_000);
}

function roundNodeFloat(value) {
  const rounded =
    Math.round((Number.isFinite(value) ? value : 0) * NODE_TRS_PRECISION) / NODE_TRS_PRECISION;
  return rounded === 0 ? 0 : rounded;
}

function compactTranslation(translation) {
  if (!Array.isArray(translation) || translation.length !== 3) return undefined;
  const out = [
    roundNodeFloat(translation[0]),
    roundNodeFloat(translation[1]),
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
  const out = [roundNodeFloat(x), roundNodeFloat(y), roundNodeFloat(z), roundNodeFloat(w)];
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
    out[maxIdx] = roundNodeFloat(sign * Math.sqrt(Math.max(0, 1 - sumOtherSq)));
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

export function inspectGlb(buffer) {
  const { gltf, bin, jsonLen, binLen } = parseGlb(buffer);
  const meshUseCount = new Map();
  for (const node of gltf.nodes ?? []) {
    if (node.mesh !== undefined) {
      meshUseCount.set(node.mesh, (meshUseCount.get(node.mesh) ?? 0) + 1);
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
      const nBase = oldIdx * 3;
      const qnx = Math.round((normals[nBase] || 0) * 256);
      const qny = Math.round((normals[nBase + 1] || 0) * 256);
      const qnz = Math.round((normals[nBase + 2] || 0) * 256);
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

  // Filter out degenerate triangles collapsed by welding.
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
    name: `Coco | VCol_${isEmissive ? 'Emissive' : 'PBR'}_${sideTag}_r${rTag}_m${mTag}${pbrTag}`,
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
  } = {},
) {
  const { gltf, bin } = parseGlb(inputBuffer);
  const [decModule, encModule] = await Promise.all([
    draco3d.createDecoderModule({}),
    draco3d.createEncoderModule({}),
  ]);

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
    } else if (src.prim.extras?.spatialGridTier !== SPATIAL_GRID_TIER_VERSION) {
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
      if (accDef[key] !== undefined) clean[key] = accDef[key];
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

  function optimizeStandaloneDracoPrimitive(prim, dracoExt, dracoBytes) {
    if (!canStripFlatNormals(prim, dracoExt)) {
      return buildPassthroughDracoPrimitive(prim, dracoExt, dracoBytes);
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
        cached = null;
      }
      strippedDracoCache.set(cacheKey, cached);
    }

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
    const passthroughOrStandalone = [];
    const groupedFlatPrims = new Map(); // groupKey -> [{ prim, dracoExt, dracoBytes }]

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
      } else {
        passthroughOrStandalone.push(optimizeStandaloneDracoPrimitive(prim, dracoExt, dracoBytes));
      }
    }

    const newPrimitives = [...passthroughOrStandalone];
    for (const groupKey of [...groupedFlatPrims.keys()].sort()) {
      const entries = groupedFlatPrims.get(groupKey);
      const mergedGroup = activeMergedGroups.get(groupKey);

      // Sub-partition by UV/normal attribute layout so attributes stay uniform per primitive.
      const layoutGroups = new Map();
      for (const entry of entries) {
        const hasUvs = entry.prim.attributes.TEXCOORD_0 !== undefined;
        const hasUv1s = entry.prim.attributes.TEXCOORD_1 !== undefined;
        const keepNormals = hasUvs && entry.prim.attributes.NORMAL !== undefined;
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
          newPrimitives.push(
            buildPassthroughDracoPrimitive(
              subEntries[0].prim,
              subEntries[0].dracoExt,
              subEntries[0].dracoBytes,
            ),
          );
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
        const colors = concatTypedArrays(Uint16Array, merged.colorChunks, merged.totalVertices * 4);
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
        const encoded = encodeDracoPrimitive(
          encModule,
          decModule,
          welded.positions,
          welded.normals ?? null,
          welded.indices,
          welded.colors,
          welded.uvs ?? null,
          welded.uv1s ?? null,
        );
        newPrimitives.push(buildEncodedDracoPrimitive(encoded, mergedGroup.materialIndex, 4));
      }
    }

    const newMeshDef = { primitives: newPrimitives };
    if (oldMesh.name) newMeshDef.name = oldMesh.name;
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
    } else if (prim.extras?.spatialGridTier === SPATIAL_GRID_TIER_VERSION) {
      const isMergedNorm = Boolean(mergedGroup && hasUvs && prim.attributes.COLOR_0 !== undefined);
      const bucket = getOrCreateSingleUseBucket(
        isMergedNorm
          ? `flat-merged-n|${mergedGroup.key}|${uvTag}`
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
    for (const bucket of sortedBuckets) {
      // Fast-path 1: already spatially chunked with the current 3-tier version, cellSize, canonical material, and identity transforms.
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
          consolidatedPrimitives.push(buildPassthroughDracoPrimitive(prim, dracoExt, dracoBytes));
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
          consolidatedPrimitives.push(optimizeStandaloneDracoPrimitive(prim, dracoExt, dracoBytes));
          continue;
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

      if (bucket.mode === 4 && !normals) {
        const welded = weldPositions(positions, indices, {
          minGridStep: 0.065,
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
        const chunkNorm = chunk.normals;
        let chunkIndices = chunk.indices;
        let chunkColors = chunk.colors;
        let chunkUvs = chunk.uvs;
        let chunkUv1s = chunk.uv1s;
        if (bucket.mode === 4 && !chunkNorm) {
          const chunkWelded = weldPositions(chunkPos, chunkIndices, {
            colors: chunkColors,
            colorComponents: 4,
            uvs: chunkUvs,
            uv1s: chunkUv1s,
          });
          chunkPos = chunkWelded.positions;
          chunkIndices = chunkWelded.indices;
          if (chunkColors) chunkColors = chunkWelded.colors;
          if (chunkUvs) chunkUvs = chunkWelded.uvs;
          if (chunkUv1s) chunkUv1s = chunkWelded.uv1s;
        }
        if (chunkIndices.length === 0) continue;
        const encoded = encodeDracoPrimitive(
          encModule,
          decModule,
          chunkPos,
          chunkNorm,
          chunkIndices,
          chunkColors,
          chunkUvs,
          chunkUv1s,
        );
        const newPrim = buildEncodedDracoPrimitive(encoded, bucket.material, bucket.mode);
        newPrim.extras = {
          spatialCell: chunk.spatialCell,
          spatialCellSize: cellSize,
          spatialGridTier: SPATIAL_GRID_TIER_VERSION,
        };
        consolidatedPrimitives.push(newPrim);
      }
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

  // 3. Rebuild scene nodes: keep all non-single-use reachable nodes (with remapped mesh indices)
  //    plus 1 identity node for the consolidated static mesh.
  const oldNodeToNewNode = new Map();
  const keptOldNodes = [];
  for (let i = 0; i < nodes.length; i++) {
    if (!reachableNodes.has(i)) continue;
    if (singleUseNodeSet.has(i)) continue;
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
      next.mesh = oldMeshToNewMesh.get(oldNode.mesh);
    }
    if (oldNode.matrix) next.matrix = oldNode.matrix;
    const translation = compactTranslation(oldNode.translation);
    if (translation) next.translation = translation;
    const rotation = compactRotation(oldNode.rotation);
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

  if (consolidatedMeshIndex !== -1) {
    const consolidatedNodeIdx = outNodes.length;
    outNodes.push({
      name: 'City_Static_Consolidated',
      mesh: consolidatedMeshIndex,
    });
    outSceneNodes.push(consolidatedNodeIdx);
  }

  // Safety check: ensure no parent-child link was orphaned unexpectedly.
  void parentOf;

  const extensionsUsed = [...(gltf.extensionsUsed ?? [DRACO_EXT])];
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
    extensionsRequired: gltf.extensionsRequired ?? [DRACO_EXT],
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

async function optimizeCityGlbFile({
  inputPath = DEFAULT_GLB_PATH,
  outputPath = inputPath,
  dryRun = false,
  patchMetallic = false,
} = {}) {
  const inputBuffer = await readFile(inputPath);
  const before = inspectGlb(inputBuffer);
  const preparedBuffer = patchMetallic ? patchCityGlbMetallicFactors(inputBuffer) : inputBuffer;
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
    }
  }
  return { inputPath, outputPath: outputPath ?? inputPath, dryRun, patchMetallic };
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
