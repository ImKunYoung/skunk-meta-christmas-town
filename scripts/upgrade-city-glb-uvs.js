import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import draco3d from 'draco3dgltf';
import {
  buildGlb,
  inspectGlb,
  isFlatShadedPrimitive,
  optimizeCityGlbBuffer,
  parseGlb,
} from './optimize-city-glb.js';

const GLB_PATH = fileURLToPath(new URL('../public/assets/ciudad.glb', import.meta.url));
const DRACO_EXT = 'KHR_draco_mesh_compression';

const PBR_ORM_MEANS = {
  plaster: { roughness: 0.9836, metalness: 1.0 },
  masonry: { roughness: 0.9001, metalness: 1.0 },
  paving: { roughness: 0.8779, metalness: 1.0 },
  wood: { roughness: 0.8838, metalness: 1.0 },
  metal: { roughness: 0.9474, metalness: 0.9394 },
  fabric: { roughness: 0.9769, metalness: 1.0 },
};

const MATERIAL_PBR_SET = {
  'Coco | bronze': 'metal',
  'Coco | verdigris': 'metal',
  'Coco | iron': 'metal',
  'Coco | gold': 'metal',
  'Coco | wood-dark': 'wood',
  'Coco | wood-floor': 'wood',
  'Coco | carpet': 'fabric',
  'Coco | VCol_PBR_Front_plaster_r84_m0': 'plaster',
  'Coco | VCol_PBR_Front_paving_r72_m0': 'paving',
  'Coco | VCol_PBR_Front_masonry_r88_m0': 'masonry',
  'Coco | VCol_PBR_Front_plaster_r84_m100': 'plaster',
  'Coco | VCol_PBR_Front_paving_r72_m100': 'paving',
  'Coco | VCol_PBR_Front_masonry_r88_m100': 'masonry',
  'Coco | VCol_PBR_Front_plaster_r80_m0': 'plaster',
  'Coco | VCol_PBR_Front_paving_r80_m0': 'paving',
  'Coco | VCol_PBR_Front_masonry_r80_m0': 'masonry',
  'Coco | VCol_PBR_Front_plaster_r80_m100': 'plaster',
  'Coco | VCol_PBR_Front_paving_r80_m100': 'paving',
  'Coco | VCol_PBR_Front_masonry_r80_m100': 'masonry',
  'Coco | VCol_PBR_Front_r80_m0_plaster': 'plaster',
  'Coco | VCol_PBR_Front_r80_m0_paving': 'paving',
  'Coco | VCol_PBR_Front_r80_m0_masonry': 'masonry',
  'Coco | VCol_PBR_Front_r80_m100_plaster': 'plaster',
  'Coco | VCol_PBR_Front_r80_m100_paving': 'paving',
  'Coco | VCol_PBR_Front_r80_m100_masonry': 'masonry',
};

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

    encoder.SetEncodingMethod(encModule.MESH_EDGEBREAKER_ENCODING);
    encoder.SetSpeedOptions(0, 0);
    encoder.SetAttributeQuantization(encModule.POSITION, 13);
    if (geom.normals) {
      encoder.SetAttributeQuantization(encModule.NORMAL, 7);
    }

    const len = encoder.EncodeMeshToDracoBuffer(mesh, encodedData);
    if (len <= 0) throw new Error('Draco encode failed');
    const bytes = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) bytes[i] = encodedData.GetValue(i) & 0xff;

    const dracoAttrs = { POSITION: posId };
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
    } else if (
      mat.extras?.pbrSet &&
      mat.name?.includes('VCol_') &&
      !['metal', 'wood', 'fabric'].includes(mat.extras.pbrSet)
    ) {
      delete mat.extras.pbrSet;
      if (Object.keys(mat.extras).length === 0) delete mat.extras;
    }
    const hadOrmTex = Boolean(mat.pbrMetallicRoughness?.metallicRoughnessTexture);
    delete mat.normalTexture;
    delete mat.occlusionTexture;
    delete mat.emissiveTexture;
    if (mat.pbrMetallicRoughness) {
      delete mat.pbrMetallicRoughness.baseColorTexture;
      delete mat.pbrMetallicRoughness.metallicRoughnessTexture;
      const pbrSet = mat.extras?.pbrSet;
      const means = hadOrmTex && pbrSet ? PBR_ORM_MEANS[pbrSet] : null;
      if (means) {
        if (typeof mat.pbrMetallicRoughness.roughnessFactor === 'number') {
          mat.pbrMetallicRoughness.roughnessFactor =
            Math.round(mat.pbrMetallicRoughness.roughnessFactor * means.roughness * 100) / 100;
        }
        if (pbrSet === 'metal') {
          const rawMetal =
            typeof mat.pbrMetallicRoughness.metallicFactor === 'number'
              ? mat.pbrMetallicRoughness.metallicFactor
              : 1.0;
          mat.pbrMetallicRoughness.metallicFactor =
            Math.round(rawMetal * means.metalness * 100) / 100;
        }
      }
    }
  }
  delete gltf.images;
  delete gltf.textures;
  delete gltf.samplers;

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
      const stripArchitecturalNormals = Boolean(matDef?.extras?.pbrSet);
      const cacheKey = `${ext.bufferView}|${JSON.stringify(ext.attributes)}|${stripArchitecturalNormals ? 'pbr' : 'raw'}`;
      let encoded = bvCache.get(cacheKey);
      if (!encoded) {
        const bv = gltf.bufferViews[ext.bufferView];
        const dracoBytes = bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
        const decoded = decodeDraco(decModule, dracoBytes, ext.attributes);
        if (
          stripArchitecturalNormals &&
          decoded.normals &&
          isFlatShadedPrimitive(decoded.positions, decoded.normals, decoded.indices)
        ) {
          decoded.normals = null;
        }
        const enc = encodeDraco(encModule, decModule, decoded);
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
  const consolidated = await optimizeCityGlbBuffer(intermediate);
  const { gltf: optGltf, bin: optBin } = parseGlb(consolidated);
  for (const mat of optGltf.materials ?? []) {
    const set = MATERIAL_PBR_SET[mat.name];
    if (set) {
      mat.extras = { ...(mat.extras ?? {}), pbrSet: set };
    }
  }
  const withPbr = buildGlb(optGltf, optBin);
  const optimized = await optimizeCityGlbBuffer(withPbr);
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
