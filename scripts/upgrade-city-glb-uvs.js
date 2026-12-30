import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import draco3d from 'draco3dgltf';
import { buildGlb, inspectGlb, optimizeCityGlbBuffer, parseGlb } from './optimize-city-glb.js';

const GLB_PATH = fileURLToPath(new URL('../public/assets/ciudad.glb', import.meta.url));
const DRACO_EXT = 'KHR_draco_mesh_compression';
const UV_SCALE_METERS = 2.0;

const MATERIAL_PBR_SET = {
  'Coco | bronze': 'metal',
  'Coco | verdigris': 'metal',
  'Coco | iron': 'metal',
  'Coco | gold': 'metal',
  'Coco | wood-dark': 'wood',
  'Coco | wood-floor': 'wood',
  'Coco | carpet': 'fabric',
  'Coco | VCol_PBR_Front_r36_m0': 'paving',
  'Coco | VCol_PBR_Front_r80_m0': 'masonry',
  'Coco | VCol_PBR_Front_r36_m100': 'paving',
  'Coco | VCol_PBR_Front_r80_m100': 'masonry',
};

// Large architectural surface materials that benefit from split per-face box UVs & hard face normals.
const SPLIT_FACE_UV_SETS = new Set(['masonry', 'paving', 'plaster', 'wood', 'fabric']);

function decodeDraco(decModule, bytes, dracoAttrs) {
  const decoder = new decModule.Decoder();
  const decBuf = new decModule.DecoderBuffer();
  const mesh = new decModule.Mesh();
  try {
    decBuf.Init(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), bytes.byteLength);
    const status = decoder.DecodeBufferToMesh(decBuf, mesh);
    if (!status.ok()) throw new Error(`Draco decode failed: ${status.error_msg()}`);

    const numPoints = mesh.num_points();
    const numFaces = mesh.num_faces();

    const readFloat = (attrId, comps) => {
      if (attrId === undefined) return null;
      const attr = decoder.GetAttributeByUniqueId(mesh, attrId);
      if (!attr) return null;
      const arr = new decModule.DracoFloat32Array();
      try {
        decoder.GetAttributeFloatForAllPoints(mesh, attr, arr);
        const out = new Float32Array(numPoints * comps);
        for (let i = 0; i < out.length; i++) out[i] = arr.GetValue(i);
        return out;
      } finally {
        decModule.destroy(arr);
      }
    };

    const readColor = (attrId) => {
      if (attrId === undefined) return null;
      const attr = decoder.GetAttributeByUniqueId(mesh, attrId);
      if (!attr) return null;
      const comps = attr.num_components();
      const out = new Uint16Array(numPoints * 4);
      if (attr.data_type() === decModule.DT_UINT16) {
        const arr = new decModule.DracoUInt16Array();
        try {
          decoder.GetAttributeUInt16ForAllPoints(mesh, attr, arr);
          for (let i = 0; i < numPoints; i++) {
            out[i * 4] = arr.GetValue(i * comps);
            out[i * 4 + 1] = arr.GetValue(i * comps + 1);
            out[i * 4 + 2] = arr.GetValue(i * comps + 2);
            out[i * 4 + 3] = comps >= 4 ? arr.GetValue(i * comps + 3) : 65535;
          }
          return out;
        } finally {
          decModule.destroy(arr);
        }
      }
      const arr = new decModule.DracoFloat32Array();
      try {
        decoder.GetAttributeFloatForAllPoints(mesh, attr, arr);
        for (let i = 0; i < numPoints; i++) {
          for (let c = 0; c < 4; c++) {
            const v = c < comps ? arr.GetValue(i * comps + c) : 1;
            out[i * 4 + c] = Math.max(0, Math.min(65535, Math.round(v * 65535)));
          }
        }
        return out;
      } finally {
        decModule.destroy(arr);
      }
    };

    const positions = readFloat(dracoAttrs.POSITION, 3);
    const normals = readFloat(dracoAttrs.NORMAL, 3);
    const colors = readColor(dracoAttrs.COLOR_0);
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
    return { positions, normals, colors, indices };
  } finally {
    decModule.destroy(mesh);
    decModule.destroy(decBuf);
    decModule.destroy(decoder);
  }
}

/**
 * Computes welded per-vertex box-projected UVs and averaged vertex normals without
 * duplicating vertices (compact path for emissive lights, trims, and small props).
 */
function generateWeldedBoxUvsAndNormals(decoded, uvScale = UV_SCALE_METERS) {
  const { positions, normals: existingNormals, colors, indices } = decoded;
  const numVertices = positions.length / 3;
  const invScale = 1 / uvScale;
  const normals = existingNormals
    ? new Float32Array(existingNormals)
    : new Float32Array(numVertices * 3);

  if (!existingNormals) {
    for (let i = 0; i < indices.length; i += 3) {
      const i0 = indices[i];
      const i1 = indices[i + 1];
      const i2 = indices[i + 2];
      const ax = positions[i1 * 3] - positions[i0 * 3];
      const ay = positions[i1 * 3 + 1] - positions[i0 * 3 + 1];
      const az = positions[i1 * 3 + 2] - positions[i0 * 3 + 2];
      const bx = positions[i2 * 3] - positions[i0 * 3];
      const by = positions[i2 * 3 + 1] - positions[i0 * 3 + 1];
      const bz = positions[i2 * 3 + 2] - positions[i0 * 3 + 2];
      const fx = ay * bz - az * by;
      const fy = az * bx - ax * bz;
      const fz = ax * by - ay * bx;
      for (const vi of [i0, i1, i2]) {
        normals[vi * 3] += fx;
        normals[vi * 3 + 1] += fy;
        normals[vi * 3 + 2] += fz;
      }
    }
    for (let v = 0; v < numVertices; v++) {
      const nx = normals[v * 3];
      const ny = normals[v * 3 + 1];
      const nz = normals[v * 3 + 2];
      const len = Math.hypot(nx, ny, nz);
      if (len > 1e-12) {
        normals[v * 3] = nx / len;
        normals[v * 3 + 1] = ny / len;
        normals[v * 3 + 2] = nz / len;
      } else {
        normals[v * 3] = 0;
        normals[v * 3 + 1] = 1;
        normals[v * 3 + 2] = 0;
      }
    }
  }

  const uvs = new Float32Array(numVertices * 2);
  for (let v = 0; v < numVertices; v++) {
    const vx = positions[v * 3];
    const vy = positions[v * 3 + 1];
    const vz = positions[v * 3 + 2];
    const absX = Math.abs(normals[v * 3]);
    const absY = Math.abs(normals[v * 3 + 1]);
    const absZ = Math.abs(normals[v * 3 + 2]);
    if (absY >= absX && absY >= absZ) {
      uvs[v * 2] = vx * invScale;
      uvs[v * 2 + 1] = -vz * invScale;
    } else if (absX >= absZ) {
      uvs[v * 2] = -vz * invScale;
      uvs[v * 2 + 1] = vy * invScale;
    } else {
      uvs[v * 2] = vx * invScale;
      uvs[v * 2 + 1] = vy * invScale;
    }
  }

  return { positions, normals, colors, uvs, indices };
}

/**
 * Generates crisp per-axis architectural box-projected TEXCOORD_0 UVs (in world-scale meters)
 * and unit normals. Vertices are split ONLY where adjacent faces project onto different box
 * axes (X/Y/Z), keeping 90-degree architectural corners razor-sharp with zero UV shear while
 * keeping coplanar and curved surfaces welded and compact.
 */
function generateSplitBoxUvsAndNormals(decoded, uvScale = UV_SCALE_METERS) {
  const { positions, normals: existingNormals, colors, indices } = decoded;
  const invScale = 1 / uvScale;
  const numFaces = indices.length / 3;

  const keyToOut = new Map();
  const outPos = [];
  const outNormAccum = [];
  const outUvs = [];
  const outCol = colors ? [] : null;
  const outIdx = new Uint32Array(indices.length);

  for (let f = 0; f < numFaces; f++) {
    const i0 = indices[f * 3];
    const i1 = indices[f * 3 + 1];
    const i2 = indices[f * 3 + 2];

    const ax = positions[i1 * 3] - positions[i0 * 3];
    const ay = positions[i1 * 3 + 1] - positions[i0 * 3 + 1];
    const az = positions[i1 * 3 + 2] - positions[i0 * 3 + 2];
    const bx = positions[i2 * 3] - positions[i0 * 3];
    const by = positions[i2 * 3 + 1] - positions[i0 * 3 + 1];
    const bz = positions[i2 * 3 + 2] - positions[i0 * 3 + 2];

    const fx = ay * bz - az * by;
    const fy = az * bx - ax * bz;
    const fz = ax * by - ay * bx;
    const flen = Math.hypot(fx, fy, fz);
    const nfx = flen > 1e-12 ? fx / flen : 0;
    const nfy = flen > 1e-12 ? fy / flen : 1;
    const nfz = flen > 1e-12 ? fz / flen : 0;

    const absX = Math.abs(nfx);
    const absY = Math.abs(nfy);
    const absZ = Math.abs(nfz);
    // 6-sided signed box axis (0..5) keeps opposite-facing planes separate while welding coplanar/curved faces.
    const axis = absY >= absX && absY >= absZ ? 1 : absX >= absZ ? 0 : 2;
    const signedAxis =
      axis === 1 ? (nfy >= 0 ? 0 : 1) : axis === 0 ? (nfx >= 0 ? 2 : 3) : nfz >= 0 ? 4 : 5;

    const verts = [i0, i1, i2];
    for (let k = 0; k < 3; k++) {
      const vi = verts[k];
      const mapKey = vi * 6 + signedAxis;
      let outV = keyToOut.get(mapKey);
      if (outV === undefined) {
        outV = outPos.length / 3;
        keyToOut.set(mapKey, outV);
        const vx = positions[vi * 3];
        const vy = positions[vi * 3 + 1];
        const vz = positions[vi * 3 + 2];
        outPos.push(vx, vy, vz);
        if (existingNormals) {
          outNormAccum.push(
            existingNormals[vi * 3],
            existingNormals[vi * 3 + 1],
            existingNormals[vi * 3 + 2],
          );
        } else {
          outNormAccum.push(0, 0, 0);
        }
        if (axis === 1) {
          outUvs.push(vx * invScale, -vz * invScale);
        } else if (axis === 0) {
          outUvs.push(-vz * invScale, vy * invScale);
        } else {
          outUvs.push(vx * invScale, vy * invScale);
        }
        if (outCol) {
          outCol.push(colors[vi * 4], colors[vi * 4 + 1], colors[vi * 4 + 2], colors[vi * 4 + 3]);
        }
      }
      if (!existingNormals) {
        outNormAccum[outV * 3] += fx;
        outNormAccum[outV * 3 + 1] += fy;
        outNormAccum[outV * 3 + 2] += fz;
      }
      outIdx[f * 3 + k] = outV;
    }
  }

  const numOut = outPos.length / 3;
  const outNorm = new Float32Array(numOut * 3);
  for (let v = 0; v < numOut; v++) {
    const nx = outNormAccum[v * 3];
    const ny = outNormAccum[v * 3 + 1];
    const nz = outNormAccum[v * 3 + 2];
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      outNorm[v * 3] = nx / len;
      outNorm[v * 3 + 1] = ny / len;
      outNorm[v * 3 + 2] = nz / len;
    } else {
      outNorm[v * 3] = 0;
      outNorm[v * 3 + 1] = 1;
      outNorm[v * 3 + 2] = 0;
    }
  }

  return {
    positions: new Float32Array(outPos),
    normals: outNorm,
    colors: outCol ? new Uint16Array(outCol) : null,
    uvs: new Float32Array(outUvs),
    indices: outIdx,
  };
}

function encodeDraco(encModule, decModule, geom) {
  const numVertices = geom.positions.length / 3;
  const numFaces = geom.indices.length / 3;
  const meshBuilder = new encModule.MeshBuilder();
  const mesh = new encModule.Mesh();
  const encoder = new encModule.Encoder();
  const encodedData = new encModule.DracoInt8Array();
  try {
    meshBuilder.AddFacesToMesh(mesh, numFaces, geom.indices);
    const posId = meshBuilder.AddFloatAttributeToMesh(
      mesh,
      encModule.POSITION,
      numVertices,
      3,
      geom.positions,
    );
    let normId;
    if (geom.normals) {
      normId = meshBuilder.AddFloatAttributeToMesh(
        mesh,
        encModule.NORMAL,
        numVertices,
        3,
        geom.normals,
      );
    }
    let colId;
    if (geom.colors) {
      colId = meshBuilder.AddUInt16Attribute(mesh, encModule.COLOR, numVertices, 4, geom.colors);
      meshBuilder.SetNormalizedFlagForAttribute(mesh, colId, true);
    }
    const uvId = meshBuilder.AddFloatAttributeToMesh(
      mesh,
      encModule.TEX_COORD,
      numVertices,
      2,
      geom.uvs,
    );

    encoder.SetEncodingMethod(encModule.MESH_EDGEBREAKER_ENCODING);
    encoder.SetSpeedOptions(0, 0);
    encoder.SetAttributeQuantization(encModule.POSITION, 13);
    if (geom.normals) {
      encoder.SetAttributeQuantization(encModule.NORMAL, 8);
    }
    encoder.SetAttributeQuantization(encModule.TEX_COORD, 9);

    const len = encoder.EncodeMeshToDracoBuffer(mesh, encodedData);
    if (len <= 0) throw new Error('Draco encode failed');
    const bytes = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) bytes[i] = encodedData.GetValue(i) & 0xff;

    const dracoAttrs = { POSITION: posId, TEXCOORD_0: uvId };
    if (normId !== undefined) dracoAttrs.NORMAL = normId;
    if (colId !== undefined) dracoAttrs.COLOR_0 = colId;

    const verified = decodeDraco(decModule, bytes, dracoAttrs);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < verified.positions.length; i += 3) {
      for (let c = 0; c < 3; c++) {
        const v = verified.positions[i + c];
        if (v < min[c]) min[c] = v;
        if (v > max[c]) max[c] = v;
      }
    }
    return {
      bytes,
      dracoAttrs,
      vertexCount: verified.positions.length / 3,
      indexCount: verified.indices.length,
      hasNormals: Boolean(geom.normals),
      hasColors: Boolean(geom.colors),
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

async function main() {
  const raw = await readFile(GLB_PATH);
  const beforeStats = inspectGlb(raw);
  const { gltf, bin } = parseGlb(raw);
  const [decModule, encModule] = await Promise.all([
    draco3d.createDecoderModule({}),
    draco3d.createEncoderModule({}),
  ]);

  for (const mat of gltf.materials ?? []) {
    const set = MATERIAL_PBR_SET[mat.name];
    if (set) {
      mat.extras = { ...(mat.extras ?? {}), pbrSet: set };
    }
  }

  const outBinChunks = [];
  const outBufferViews = [];
  const outAccessors = [];
  let offset = 0;
  const bvCache = new Map();

  function addBv(bytes) {
    const padded = (bytes.length + 3) & ~3;
    const chunk = Buffer.alloc(padded);
    bytes.copy(chunk);
    const idx = outBufferViews.length;
    outBufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length });
    outBinChunks.push(chunk);
    offset += padded;
    return idx;
  }

  function addAcc(def) {
    const idx = outAccessors.length;
    outAccessors.push(def);
    return idx;
  }

  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      const ext = prim.extensions?.[DRACO_EXT];
      if (!ext) continue;
      const matDef = gltf.materials[prim.material];
      const pbrSet = matDef?.extras?.pbrSet ?? null;
      const isArchitectural = Boolean(pbrSet);
      const splitFaces = Boolean(pbrSet && SPLIT_FACE_UV_SETS.has(pbrSet));
      const cacheKey = `${ext.bufferView}|${JSON.stringify(ext.attributes)}|${splitFaces ? 's' : isArchitectural ? 'a' : 'e'}`;
      let encoded = bvCache.get(cacheKey);
      if (!encoded) {
        const bv = gltf.bufferViews[ext.bufferView];
        const dracoBytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
        const decoded = decodeDraco(decModule, dracoBytes, ext.attributes);
        const upgraded = splitFaces
          ? generateSplitBoxUvsAndNormals(decoded)
          : generateWeldedBoxUvsAndNormals(decoded);
        if (!isArchitectural && !decoded.normals) {
          upgraded.normals = null;
        }
        const enc = encodeDraco(encModule, decModule, upgraded);
        encoded = { ...enc, bvIndex: addBv(enc.bytes) };
        bvCache.set(cacheKey, encoded);
      }

      const attrs = {
        POSITION: addAcc({
          componentType: 5126,
          count: encoded.vertexCount,
          type: 'VEC3',
          min: encoded.min,
          max: encoded.max,
        }),
        TEXCOORD_0: addAcc({
          componentType: 5126,
          count: encoded.vertexCount,
          type: 'VEC2',
        }),
      };
      if (encoded.hasNormals) {
        attrs.NORMAL = addAcc({
          componentType: 5126,
          count: encoded.vertexCount,
          type: 'VEC3',
        });
      }
      if (encoded.hasColors) {
        attrs.COLOR_0 = addAcc({
          componentType: 5123,
          normalized: true,
          count: encoded.vertexCount,
          type: 'VEC4',
        });
      }
      prim.attributes = attrs;
      prim.indices = addAcc({
        componentType: encoded.vertexCount > 65535 ? 5125 : 5123,
        count: encoded.indexCount,
        type: 'SCALAR',
      });
      prim.extensions[DRACO_EXT] = {
        bufferView: encoded.bvIndex,
        attributes: encoded.dracoAttrs,
      };
    }
  }

  const outBin = Buffer.concat(outBinChunks);
  gltf.bufferViews = outBufferViews;
  gltf.accessors = outAccessors;
  gltf.buffers = [{ byteLength: outBin.length }];

  const intermediate = buildGlb(gltf, outBin);
  const optimized = await optimizeCityGlbBuffer(intermediate);
  const pass2 = await optimizeCityGlbBuffer(optimized);
  if (Buffer.compare(optimized, pass2) !== 0) {
    throw new Error('optimizeCityGlbBuffer was not idempotent on upgraded ciudad.glb!');
  }

  const afterStats = inspectGlb(optimized);
  await writeFile(GLB_PATH, optimized);
  console.log('Before:', JSON.stringify(beforeStats));
  console.log('After :', JSON.stringify(afterStats));
}

await main();
