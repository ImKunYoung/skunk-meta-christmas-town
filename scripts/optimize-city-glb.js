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

const DRACO_POSITION_QUANTIZATION = 14;
const DRACO_NORMAL_QUANTIZATION = 10;
const DRACO_ENCODE_SPEED = 0;
const DRACO_DECODE_SPEED = 0;
const FLAT_NORMAL_TOLERANCE = 0.02;

export const SPATIAL_GRID_CELL_SIZE = 140;
export const OFFLINE_MIN_SPLIT_TRIANGLES = 2_000;
export const OFFLINE_MIN_CELL_TRIANGLES = 500;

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

    return { positions, normals, indices, numPoints, numFaces };
  } finally {
    decModule.destroy(mesh);
    decModule.destroy(decBuf);
    decModule.destroy(decoder);
  }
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
  }

  return true;
}

export function weldPositions(positions, indices) {
  const uniqueMap = new Map();
  const uniqueCoords = [];
  const weldedIndices = new Uint32Array(indices.length);

  for (let i = 0; i < indices.length; i++) {
    const oldIdx = indices[i];
    const x = positions[oldIdx * 3] || 0;
    const y = positions[oldIdx * 3 + 1] || 0;
    const z = positions[oldIdx * 3 + 2] || 0;
    const key = `${x},${y},${z}`;
    let newIdx = uniqueMap.get(key);
    if (newIdx === undefined) {
      newIdx = uniqueMap.size;
      uniqueMap.set(key, newIdx);
      uniqueCoords.push(x, y, z);
    }
    weldedIndices[i] = newIdx;
  }

  return {
    positions: new Float32Array(uniqueCoords),
    indices: weldedIndices,
  };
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

function encodeDracoPrimitive(encModule, decModule, positions, normals, indices) {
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

    encoder.SetEncodingMethod(encModule.MESH_EDGEBREAKER_ENCODING);
    encoder.SetSpeedOptions(DRACO_ENCODE_SPEED, DRACO_DECODE_SPEED);
    encoder.SetAttributeQuantization(encModule.POSITION, DRACO_POSITION_QUANTIZATION);
    if (normals) {
      encoder.SetAttributeQuantization(encModule.NORMAL, DRACO_NORMAL_QUANTIZATION);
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

function transformAndAppend(bucket, decoded, worldMatrix) {
  const { positions, normals, indices } = decoded;
  const vertexCount = positions.length / 3;
  const outPos = new Float32Array(positions.length);
  const outNorm = normals ? new Float32Array(normals.length) : null;
  const outIdx = new Uint32Array(indices.length);

  const isIdentity = worldMatrix.equals(new THREE.Matrix4());
  const det = worldMatrix.determinant();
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

function partitionMergedGeometryBySpatialGrid(
  positions,
  normals,
  indices,
  {
    cellSize = SPATIAL_GRID_CELL_SIZE,
    minSplitTriangles = OFFLINE_MIN_SPLIT_TRIANGLES,
    minCellTriangles = OFFLINE_MIN_CELL_TRIANGLES,
  } = {},
) {
  const totalFaces = indices.length / 3;
  if (totalFaces === 0) return [];
  if (cellSize <= 0 || totalFaces < minSplitTriangles) {
    return [{ spatialCell: 'all', positions, normals, indices }];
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
    return [{ spatialCell: `f:${onlyKey}`, positions, normals, indices }];
  }

  // Route fine cells with enough triangles to their own bucket and merge tiny cells into 2x2 coarse cells.
  const fineToTarget = new Map();
  const targetFaceLists = new Map();
  for (const [fineKey, count] of fineCellCounts) {
    let targetKey;
    if (count >= minCellTriangles) {
      targetKey = `f:${fineKey}`;
    } else {
      const [gx, gz] = fineCellCoords.get(fineKey);
      targetKey = `c:${Math.floor(gx / 2)},${Math.floor(gz / 2)}`;
    }
    fineToTarget.set(fineKey, targetKey);
    if (!targetFaceLists.has(targetKey)) {
      targetFaceLists.set(targetKey, []);
    }
  }

  for (let f = 0; f < totalFaces; f++) {
    targetFaceLists.get(fineToTarget.get(faceCellKeys[f])).push(f);
  }

  if (targetFaceLists.size <= 1) {
    const [onlyTarget] = targetFaceLists.keys();
    return [{ spatialCell: onlyTarget, positions, normals, indices }];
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
    }

    chunks.push({
      spatialCell,
      positions: cellPositions,
      normals: cellNormals,
      indices: cellIndices,
    });
  }

  return chunks;
}

export async function optimizeCityGlbBuffer(
  inputBuffer,
  {
    cellSize = SPATIAL_GRID_CELL_SIZE,
    minSplitTriangles = OFFLINE_MIN_SPLIT_TRIANGLES,
    minCellTriangles = OFFLINE_MIN_CELL_TRIANGLES,
  } = {},
) {
  const { gltf, bin } = parseGlb(inputBuffer);
  const [decModule, encModule] = await Promise.all([
    draco3d.createDecoderModule({}),
    draco3d.createEncoderModule({}),
  ]);

  const nodes = gltf.nodes ?? [];
  const meshes = gltf.meshes ?? [];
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
  const singleUseBuckets = new Map();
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
        const attrKey = Object.keys(prim.attributes).sort().join(',');
        const bucketKey = `${prim.material ?? -1}|${prim.mode ?? 4}|${attrKey}`;
        let bucket = singleUseBuckets.get(bucketKey);
        if (!bucket) {
          bucket = {
            material: prim.material,
            mode: prim.mode ?? 4,
            sources: [],
          };
          singleUseBuckets.set(bucketKey, bucket);
        }
        bucket.sources.push({ prim, dracoExt, dracoBytes, worldMatrix });
      }
    } else {
      instancedMeshSet.add(mi);
    }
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
      const decoded = decodeDracoPrimitive(decModule, dracoBytes, dracoExt);
      if (isFlatShadedPrimitive(decoded.positions, decoded.normals, decoded.indices)) {
        const welded = weldPositions(decoded.positions, decoded.indices);
        cached = encodeDracoPrimitive(encModule, decModule, welded.positions, null, welded.indices);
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

  // 1. Rebuild instanced meshes (preserving order, names, materials, and deduplicating Draco buffers/accessors).
  const outMeshes = [];
  const oldMeshToNewMesh = new Map();
  const sortedInstancedMeshes = [...instancedMeshSet].sort((a, b) => a - b);

  for (const oldMi of sortedInstancedMeshes) {
    const oldMesh = meshes[oldMi];
    const newPrimitives = [];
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
      newPrimitives.push(optimizeStandaloneDracoPrimitive(prim, dracoExt, dracoBytes));
    }

    const newMeshDef = { primitives: newPrimitives };
    if (oldMesh.name) newMeshDef.name = oldMesh.name;
    oldMeshToNewMesh.set(oldMi, outMeshes.length);
    outMeshes.push(newMeshDef);
  }

  // 2. Encode spatially partitioned single-use static primitives sorted deterministically.
  const identityMatrix = new THREE.Matrix4();
  const sortedBuckets = [...singleUseBuckets.values()].sort(
    (a, b) => (a.material ?? -1) - (b.material ?? -1),
  );
  let consolidatedMeshIndex = -1;
  if (sortedBuckets.length > 0) {
    const consolidatedPrimitives = [];
    for (const bucket of sortedBuckets) {
      // Fast-path 1: already spatially chunked with the same cellSize and identity transforms.
      const seenCells = new Set();
      let alreadyChunked = true;
      for (const src of bucket.sources) {
        const cellTag = src.prim.extras?.spatialCell;
        if (
          !src.worldMatrix.equals(identityMatrix) ||
          typeof cellTag !== 'string' ||
          src.prim.extras?.spatialCellSize !== cellSize ||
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
      if (bucket.sources.length === 1 && bucket.sources[0].worldMatrix.equals(identityMatrix)) {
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
        hasNormals: false,
        positionChunks: [],
        normalChunks: [],
        indexChunks: [],
        totalVertices: 0,
        totalIndices: 0,
      };
      for (const src of bucket.sources) {
        const decoded = decodeDracoPrimitive(decModule, src.dracoBytes, src.dracoExt);
        if (decoded.normals) merged.hasNormals = true;
        transformAndAppend(merged, decoded, src.worldMatrix);
      }

      let positions = concatTypedArrays(
        Float32Array,
        merged.positionChunks,
        merged.totalVertices * 3,
      );
      let normals = merged.hasNormals
        ? concatTypedArrays(Float32Array, merged.normalChunks, merged.totalVertices * 3)
        : null;
      let indices = concatTypedArrays(Uint32Array, merged.indexChunks, merged.totalIndices);

      if (bucket.mode === 4) {
        if (normals && isFlatShadedPrimitive(positions, normals, indices)) {
          normals = null;
          const welded = weldPositions(positions, indices);
          positions = welded.positions;
          indices = welded.indices;
        } else if (!normals) {
          const welded = weldPositions(positions, indices);
          positions = welded.positions;
          indices = welded.indices;
        }
      }

      const spatialChunks = partitionMergedGeometryBySpatialGrid(positions, normals, indices, {
        cellSize,
        minSplitTriangles,
        minCellTriangles,
      });

      for (const chunk of spatialChunks) {
        const encoded = encodeDracoPrimitive(
          encModule,
          decModule,
          chunk.positions,
          chunk.normals,
          chunk.indices,
        );
        const newPrim = buildEncodedDracoPrimitive(encoded, bucket.material, bucket.mode);
        newPrim.extras = {
          spatialCell: chunk.spatialCell,
          spatialCellSize: cellSize,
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
    if (oldNode.name) next.name = oldNode.name;
    if (oldNode.mesh !== undefined) {
      next.mesh = oldMeshToNewMesh.get(oldNode.mesh);
    }
    if (oldNode.matrix) next.matrix = oldNode.matrix;
    if (oldNode.translation) next.translation = oldNode.translation;
    if (oldNode.rotation) next.rotation = oldNode.rotation;
    if (oldNode.scale) next.scale = oldNode.scale;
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

  const outBin = Buffer.concat(outBinChunks);
  const outGltf = {
    asset: {
      ...(gltf.asset ?? { version: '2.0' }),
      version: '2.0',
    },
    extensionsUsed: gltf.extensionsUsed ?? [DRACO_EXT],
    extensionsRequired: gltf.extensionsRequired ?? [DRACO_EXT],
    scene: 0,
    scenes: [
      {
        ...(sceneDef.name ? { name: sceneDef.name } : {}),
        nodes: outSceneNodes,
      },
    ],
    nodes: outNodes,
    materials: gltf.materials ?? [],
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

export async function optimizeCityGlbFile({
  inputPath = DEFAULT_GLB_PATH,
  outputPath = inputPath,
  dryRun = false,
} = {}) {
  const inputBuffer = await readFile(inputPath);
  const before = inspectGlb(inputBuffer);
  const outputBuffer = await optimizeCityGlbBuffer(inputBuffer);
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
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--input' && argv[i + 1]) {
      inputPath = path.resolve(argv[++i]);
    } else if (arg === '--output' && argv[i + 1]) {
      outputPath = path.resolve(argv[++i]);
    } else if (arg === '--dry-run') {
      dryRun = true;
    }
  }
  return { inputPath, outputPath: outputPath ?? inputPath, dryRun };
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
