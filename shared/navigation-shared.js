export const WALK_SPEED = 3.25;
export const RUN_SPEED = 5.1;

export function quantizeMoveCoord(value) {
  const rounded = Math.round(value * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

export const EMPTY_TRANSIT = { trolley: null, cablecars: [] };

export function collectTransitPlatforms(transit) {
  const { trolley, cablecars = [] } = transit ?? EMPTY_TRANSIT;
  const list = [];
  const add = (id, { name, platform: [x, north, floor] }) =>
    list.push({ id, name, x, north, floor });
  for (const st of trolley?.stations ?? []) add(`trolley:${st.id}`, st);
  for (const line of cablecars) {
    add(`${line.id}:start`, line.start);
    add(`${line.id}:end`, line.end);
  }
  return list;
}

export function expandDistrictArrival(arrival) {
  if (!arrival || typeof arrival !== 'object') return arrival;
  const s = arrival.strings;
  const str = (v) => (typeof v === 'number' ? s?.[v] : v);
  const expand = (list, fn) => list?.map((e) => (Array.isArray(e) ? fn(e) : e));

  if (arrival.spots) {
    arrival.spots = expand(arrival.spots, (e) => {
      const o = { id: e[0], x: e[1], north: e[2], floor: e[3], radius: e[4] };
      if (e[5] != null) o.kind = str(e[5]);
      if (e[6] != null) o.event = str(e[6]);
      if (e[7]) o.sit = true;
      return o;
    });
  }

  if (arrival.npcs) {
    arrival.npcs = expand(arrival.npcs, (e) => {
      const o = {
        id: e[0],
        name: e[1],
        color: str(e[2]),
        hat: str(e[3]),
        prop: str(e[4]),
        path: e[5] ?? [],
        floor: e[6],
        speed: e[7],
      };
      if (e[8] != null) o.sound = str(e[8]);
      return o;
    });
  }

  delete arrival.strings;
  return arrival;
}
