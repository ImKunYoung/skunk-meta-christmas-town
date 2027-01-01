export const SHARED_WORLD_POS_VARYINGS = Object.freeze(['vCocoWorldPos', 'vTriWorldPos']);

export function detectSharedWorldPosVarying(
  vertexShader,
  fragmentShader,
  candidates = SHARED_WORLD_POS_VARYINGS,
) {
  if (typeof vertexShader !== 'string' || typeof fragmentShader !== 'string' || !candidates) {
    return null;
  }
  for (const name of candidates) {
    const decl = `varying vec3 ${name};`;
    if (vertexShader.includes(decl) && fragmentShader.includes(decl)) {
      return name;
    }
  }
  return null;
}
