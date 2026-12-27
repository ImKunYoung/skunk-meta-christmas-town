export const WALK_SPEED = 3.25;
export const RUN_SPEED = 5.1;

export function quantizeMoveCoord(value) {
  const rounded = Math.round(value * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

export const EMPTY_TRANSIT = { trolley: null, cablecars: [] };

export function collectTransitPlatforms(transit) {
  const activeTransit = transit ?? EMPTY_TRANSIT;
  const list = [];
  if (activeTransit.trolley?.stations) {
    for (const st of activeTransit.trolley.stations) {
      list.push({
        id: `trolley:${st.id}`,
        name: st.name,
        x: st.platform[0],
        north: st.platform[1],
        floor: st.platform[2],
      });
    }
  }
  for (const line of activeTransit.cablecars ?? []) {
    list.push({
      id: `${line.id}:start`,
      name: line.start.name,
      x: line.start.platform[0],
      north: line.start.platform[1],
      floor: line.start.platform[2],
    });
    list.push({
      id: `${line.id}:end`,
      name: line.end.name,
      x: line.end.platform[0],
      north: line.end.platform[1],
      floor: line.end.platform[2],
    });
  }
  return list;
}
