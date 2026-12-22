export const HYSTERESIS_BONUS = 0.14;
export const DISTANCE_SCALE = 0.22;
export const ANGLE_WEIGHT = 2.0;
export const CLOSE_ANGLE_RADIUS = 0.35;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * Computes a lower-is-better score for an interaction candidate based on
 * horizontal distance and angular alignment with camera yaw.
 *
 * In world (x, north) coordinates, forward look direction is (sin(yaw), cos(yaw)).
 */
export function scoreCandidate(candidate, player, yaw, previousActiveId = null) {
  if (candidate.type === 'stand') return -10;

  const dx = (candidate.x ?? player.x) - player.x;
  const dn = (candidate.north ?? player.north) - player.north;
  const dist = Math.hypot(dx, dn);

  let normAngle = 0;
  if (dist > CLOSE_ANGLE_RADIUS) {
    const lookX = Math.sin(yaw);
    const lookN = Math.cos(yaw);
    const cos = clamp((dx * lookX + dn * lookN) / dist, -1, 1);
    normAngle = Math.acos(cos) / Math.PI;
  }

  let score = dist * DISTANCE_SCALE + normAngle * ANGLE_WEIGHT;
  if (previousActiveId && candidate.id === previousActiveId) {
    score -= HYSTERESIS_BONUS;
  }
  return score;
}

/**
 * Scores, deduplicates identical bench groups, and sorts all in-range
 * interaction candidates from best (lowest score) to worst.
 */
export function rankCandidates(candidates, player, yaw, previousActiveId = null) {
  if (!candidates || candidates.length === 0) return [];

  const scored = candidates.map((candidate) => ({
    candidate,
    score: scoreCandidate(candidate, player, yaw, previousActiveId),
  }));

  // Collapse identical bench/chair groups (e.g., 6 chairs around one conference table)
  // down to the single best-scored seat so cycling stays compact.
  const bestBenchByGroup = new Map();
  const kept = [];
  for (const entry of scored) {
    if (entry.candidate.type === 'bench') {
      const groupKey = `${entry.candidate.label}|${entry.candidate.bench?.name ?? ''}`;
      const existing = bestBenchByGroup.get(groupKey);
      if (!existing || entry.score < existing.score) {
        bestBenchByGroup.set(groupKey, entry);
      }
    } else {
      kept.push(entry);
    }
  }
  for (const entry of bestBenchByGroup.values()) {
    kept.push(entry);
  }

  kept.sort((a, b) => {
    if (a.score !== b.score) return a.score - b.score;
    return String(a.candidate.id).localeCompare(String(b.candidate.id));
  });

  return kept.map((entry) => entry.candidate);
}

/**
 * Resolves the active action from ranked candidates, preserving a manually
 * cycled selection while that candidate remains available.
 */
export function resolveSelectedAction(rankedCandidates, manualSelectionId = null) {
  if (!rankedCandidates || rankedCandidates.length === 0) {
    return { active: null, index: -1, candidates: [] };
  }
  if (manualSelectionId) {
    const idx = rankedCandidates.findIndex((c) => c.id === manualSelectionId);
    if (idx !== -1) {
      return { active: rankedCandidates[idx], index: idx, candidates: rankedCandidates };
    }
  }
  return { active: rankedCandidates[0], index: 0, candidates: rankedCandidates };
}
