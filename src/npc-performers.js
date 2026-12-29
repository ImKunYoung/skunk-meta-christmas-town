export const MUSICAL_SOUNDS = new Set([
  'guitar',
  'violin',
  'trumpet',
  'accordion',
  'maracas',
  'singer',
]);

export const NPC_SOUND_CATEGORIES = new Set([
  'accordion',
  'coach',
  'coffee',
  'conductor',
  'crystal',
  'guitar',
  'lantern',
  'maracas',
  'market',
  'meeting',
  'singer',
  'trumpet',
  'violin',
]);

export function isMusicalPerformer(npc) {
  if (!npc) return false;
  return MUSICAL_SOUNDS.has(npc.sound) || MUSICAL_SOUNDS.has(npc.prop);
}

export function resolveNpcSoundCategory(npc) {
  if (!npc) return null;
  if (NPC_SOUND_CATEGORIES.has(npc.sound)) return npc.sound;
  if (NPC_SOUND_CATEGORIES.has(npc.prop)) return npc.prop;
  return null;
}
