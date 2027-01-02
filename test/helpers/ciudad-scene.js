import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { getNodeInstanceTransforms } from '../../scripts/optimize-city-glb.js';

const rootDir = new URL('../../', import.meta.url);

/**
 * Reconstructs the static scene graph of public/assets/ciudad.glb directly from
 * its GLB JSON + BIN chunks (preserving exact node hierarchy, transforms,
 * EXT_mesh_gpu_instancing buffers, unique primitives, vertex/index counts, and unique materials).
 */
export function reconstructCiudadScene() {
  const buf = readFileSync(new URL('public/assets/ciudad.glb', rootDir));
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binChunk = buf.subarray(20 + jsonLen + 8);

  const pbrSetTextures = new Map();
  function getPbrSetTextures(pbrSet) {
    let bundle = pbrSetTextures.get(pbrSet);
    if (!bundle) {
      const map = new THREE.Texture();
      map.name = `CocoPBR_${pbrSet}_albedo`;
      map.colorSpace = THREE.SRGBColorSpace;
      const normalMap = new THREE.Texture();
      normalMap.name = `CocoPBR_${pbrSet}_normal`;
      normalMap.colorSpace = THREE.NoColorSpace;
      const ormMap = new THREE.Texture();
      ormMap.name = `CocoPBR_${pbrSet}_orm`;
      ormMap.colorSpace = THREE.NoColorSpace;
      bundle = { map, normalMap, ormMap };
      pbrSetTextures.set(pbrSet, bundle);
    }
    return bundle;
  }

  const materials = (gltf.materials ?? []).map((matDef, i) => {
    const pbr = matDef.pbrMetallicRoughness ?? {};
    const baseColor = pbr.baseColorFactor ?? [1, 1, 1, 1];
    const emissiveFactor = matDef.emissiveFactor;
    const emissiveStrength = matDef.extensions?.KHR_materials_emissive_strength?.emissiveStrength;
    const pbrSet = matDef.extras?.pbrSet;
    const texBundle = typeof pbrSet === 'string' ? getPbrSetTextures(pbrSet) : null;
    const mat = new THREE.MeshStandardMaterial({
      name: matDef.name || `mat_${i}`,
      color: new THREE.Color().setRGB(baseColor[0], baseColor[1], baseColor[2]),
      roughness: pbr.roughnessFactor ?? 1,
      metalness: pbr.metallicFactor ?? 1,
      side: matDef.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      transparent: matDef.alphaMode === 'BLEND',
      alphaTest: matDef.alphaMode === 'MASK' ? (matDef.alphaCutoff ?? 0.5) : 0,
      ...(texBundle
        ? {
            map: texBundle.map,
            normalMap: texBundle.normalMap,
            roughnessMap: texBundle.ormMap,
            aoMap: texBundle.ormMap,
            ...(pbrSet === 'metal' ? { metalnessMap: texBundle.ormMap } : {}),
          }
        : {}),
    });
    if (emissiveFactor) {
      mat.emissive.setRGB(emissiveFactor[0], emissiveFactor[1], emissiveFactor[2]);
      if (emissiveStrength !== undefined) {
        mat.emissiveIntensity = emissiveStrength;
      }
    }
    if (matDef.extras) {
      mat.userData = { ...matDef.extras };
    }
    return mat;
  });

  const clonedMaterials = new Map();
  function assignFinalMaterial(material, hasColor, hasNormal) {
    if (!hasColor && hasNormal) return material;
    const key = `${material.uuid}|c:${hasColor ? 1 : 0}|f:${hasNormal ? 0 : 1}`;
    let cached = clonedMaterials.get(key);
    if (!cached) {
      cached = material.clone();
      if (hasColor) cached.vertexColors = true;
      if (!hasNormal) cached.flatShading = true;
      clonedMaterials.set(key, cached);
    }
    return cached;
  }

  const meshPrimitives = (gltf.meshes ?? []).map((meshDef) =>
    (meshDef.primitives ?? []).map((prim) => {
      const posAcc = gltf.accessors[prim.attributes.POSITION];
      const normAcc = gltf.accessors[prim.attributes.NORMAL];
      const colorAcc = gltf.accessors[prim.attributes.COLOR_0];
      const uvAcc = gltf.accessors[prim.attributes.TEXCOORD_0];
      const uv1Acc = gltf.accessors[prim.attributes.TEXCOORD_1];
      const idxAcc = gltf.accessors[prim.indices];

      const geo = new THREE.BufferGeometry();
      const posArr = new Float32Array(posAcc.count * 3);
      const min = posAcc.min ?? [0, 0, 0];
      const max = posAcc.max ?? [1, 1, 1];
      for (let i = 0; i < posAcc.count; i++) {
        const src = i === 1 ? max : min;
        posArr[i * 3] = src[0];
        posArr[i * 3 + 1] = src[1];
        posArr[i * 3 + 2] = src[2];
      }
      geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));

      if (normAcc) {
        const normArr = new Float32Array(normAcc.count * 3);
        for (let i = 0; i < normAcc.count; i++) normArr[i * 3 + 1] = 1;
        geo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
      }

      if (colorAcc) {
        const itemSize = colorAcc.type === 'VEC3' ? 3 : 4;
        const isUint16 = colorAcc.componentType === 5123;
        const isUint8 = colorAcc.componentType === 5121;
        const ColorCtor = isUint16 ? Uint16Array : isUint8 ? Uint8Array : Float32Array;
        const fillVal = isUint16 ? 65535 : isUint8 ? 255 : 1;
        const colorArr = new ColorCtor(colorAcc.count * itemSize);
        colorArr.fill(fillVal);
        geo.setAttribute(
          'color',
          new THREE.BufferAttribute(colorArr, itemSize, Boolean(colorAcc.normalized)),
        );
      }

      if (uvAcc) {
        geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvAcc.count * 2), 2));
      }

      if (uv1Acc) {
        geo.setAttribute('uv1', new THREE.BufferAttribute(new Float32Array(uv1Acc.count * 2), 2));
      }

      if (idxAcc) {
        const IndexCtor = posAcc.count > 65535 ? Uint32Array : Uint16Array;
        const idxArr = new IndexCtor(idxAcc.count);
        for (let i = 0; i < idxAcc.count; i++) idxArr[i] = i % Math.max(1, posAcc.count);
        geo.setIndex(new THREE.BufferAttribute(idxArr, 1));
      }

      const baseMaterial = materials[prim.material] ?? materials[0];
      const material = assignFinalMaterial(baseMaterial, Boolean(colorAcc), Boolean(normAcc));
      return { geometry: geo, material };
    }),
  );

  const instMat = new THREE.Matrix4();
  const instPos = new THREE.Vector3();
  const instQuat = new THREE.Quaternion();
  const instScale = new THREE.Vector3();

  function buildInstancedMesh(prim, transforms) {
    const im = new THREE.InstancedMesh(prim.geometry, prim.material, transforms.length);
    for (let i = 0; i < transforms.length; i++) {
      const tr = transforms[i];
      if (tr.translation) instPos.fromArray(tr.translation);
      else instPos.set(0, 0, 0);
      if (tr.rotation) instQuat.fromArray(tr.rotation);
      else instQuat.set(0, 0, 0, 1);
      if (tr.scale) instScale.fromArray(tr.scale);
      else instScale.set(1, 1, 1);
      im.setMatrixAt(i, instMat.compose(instPos, instQuat, instScale));
    }
    im.instanceMatrix.needsUpdate = true;
    return im;
  }

  function buildNode(nodeIndex) {
    const def = gltf.nodes[nodeIndex];
    let obj;
    if (def.mesh !== undefined) {
      const prims = meshPrimitives[def.mesh];
      const instTransforms = getNodeInstanceTransforms(gltf, binChunk, def);
      if (instTransforms) {
        if (prims.length === 1) {
          obj = buildInstancedMesh(prims[0], instTransforms);
        } else {
          obj = new THREE.Group();
          for (const prim of prims) {
            obj.add(buildInstancedMesh(prim, instTransforms));
          }
        }
      } else if (prims.length === 1) {
        obj = new THREE.Mesh(prims[0].geometry, prims[0].material);
      } else {
        obj = new THREE.Group();
        for (const prim of prims) {
          obj.add(new THREE.Mesh(prim.geometry, prim.material));
        }
      }
    } else {
      obj = new THREE.Object3D();
    }
    if (def.name) obj.name = def.name;
    if (def.matrix) {
      obj.applyMatrix4(new THREE.Matrix4().fromArray(def.matrix));
    } else {
      if (def.translation) obj.position.fromArray(def.translation);
      if (def.rotation) obj.quaternion.fromArray(def.rotation);
      if (def.scale) obj.scale.fromArray(def.scale);
    }
    for (const childIdx of def.children ?? []) {
      obj.add(buildNode(childIdx));
    }
    return obj;
  }

  const city = new THREE.Group();
  city.name = 'Scene';
  const sceneDef = gltf.scenes[gltf.scene ?? 0];
  for (const nodeIdx of sceneDef.nodes ?? []) {
    city.add(buildNode(nodeIdx));
  }
  return { city, gltf };
}
