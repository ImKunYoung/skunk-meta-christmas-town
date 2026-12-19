"""4x Expanded Coco City World: irregular bumpy alleys, enterable hills, transit viaducts,
dense vertical skyline amphitheater, 55+ benches, 70+ NPCs, and path events everywhere."""
from collections import defaultdict
from math import atan2, cos, pi, sin, sqrt

from coco_geom import (
    CROWN_BRANCH,
    FAIRY_LIGHTS,
    FLIGHT_WIDTH,
    GATE_BRANCH,
    HILL_RISE,
    HILL_RUN,
    HILL_STAIR,
    LOWER_CITY,
    PETALS,
    RNG,
    SWITCH_WIDTH,
    aqueduct,
    arch,
    bunting,
    candle,
    cypress,
    deck,
    fairy_strip,
    flowers,
    frame,
    lamp,
    lantern,
    mirrored,
    paving,
    place_bench,
    place_enterable_house,
    rail,
    sign,
    slab,
    spawn_instance,
    stairway,
    switchbacks,
)
from coco_landmarks import (
    bespoke_cafe,
    candlelit_panteon,
    cenote_cave,
    fiesta_concert_stage,
    grand_central_station,
    marigold_tunnel,
    meeting_center,
    supermarket,
)


# ==============================================================================
# ORGANIC BUMPY IRREGULAR WINDING ALLEY GENERATOR
# ==============================================================================

def catmull_rom(pts, samples_per_seg=8, closed=False):
    """Smooth C1 Catmull-Rom 3D spline interpolation."""
    n = len(pts)
    if n < 2:
        return list(pts)
    out = []
    segs = n if closed else n - 1
    for i in range(segs):
        p0 = pts[(i - 1) % n] if closed else pts[max(0, i - 1)]
        p1 = pts[i % n]
        p2 = pts[(i + 1) % n]
        p3 = pts[(i + 2) % n] if closed else pts[min(n - 1, i + 2)]
        steps = samples_per_seg
        for s in range(steps):
            t = s / steps
            t2, t3 = t * t, t * t * t
            pt = []
            for k in range(3):
                v = 0.5 * (
                    (2 * p1[k])
                    + (-p0[k] + p2[k]) * t
                    + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2
                    + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3
                )
                pt.append(v)
            out.append(tuple(pt))
    if not closed:
        out.append(tuple(pts[-1]))
    return out


def resample_polyline(pts, spacing=2.6, closed=False):
    """Uniform arc-length resampling along a 3D polyline."""
    seq = list(pts) + ([pts[0]] if closed else [])
    dists = [0.0]
    for a, b in zip(seq, seq[1:]):
        dists.append(dists[-1] + sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 + (b[2] - a[2]) ** 2))
    total = dists[-1]
    if total < 1e-3:
        return list(pts)
    count = max(2, round(total / spacing))
    res = []
    j = 0
    for i in range(count + (0 if closed else 1)):
        target = (i / count) * total
        while j < len(dists) - 2 and dists[j + 1] < target:
            j += 1
        span = max(1e-6, dists[j + 1] - dists[j])
        t = (target - dists[j]) / span
        a, b = seq[j], seq[j + 1]
        res.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t))
    return res


def winding_alley(
    mesh,
    inst_col,
    archetypes,
    name,
    ctrl_pts,
    base_width=4.4,
    bump_amp=0.26,
    bump_cycles=3.5,
    wobble_amp=1.35,
    houses=True,
    house_every=4,
    benches=True,
    rails=True,
    arches=True,
    lantern_color='amber',
    event_spec=None,
    seed_offset=0,
):
    """
    Generates an irregular, organically curving, gently bumpy (울퉁불퉁) Coco cobblestone street!
    - Endpoints stay locked at exact control coordinates so joints never tear.
    - Mid-section adds irregular horizontal meander + variable alley width + rolling stone bumps.
    - Every segment creates a convex quad in Layout + bumpy cobblestone 3D mesh + crooked enterable
      houses along the edges + hanging papel picado / fairy lights + scenic pocket benches!
    """
    smooth = catmull_rom(ctrl_pts, samples_per_seg=10, closed=False)
    pts = resample_polyline(smooth, spacing=2.7, closed=False)
    n = len(pts)
    if n < 3:
        return []

    # Compute irregular organic meander + bumpy elevation modulation (tapered cleanly to 0 at ends!)
    mod_pts = []
    widths = []
    for i, (x, y, z) in enumerate(pts):
        t = i / (n - 1)
        env = sin(pi * t) ** 1.35  # 0 at endpoints, 1 in middle
        # Local tangent
        p_prev = pts[max(0, i - 1)]
        p_next = pts[min(n - 1, i + 1)]
        tx, ty = p_next[0] - p_prev[0], p_next[1] - p_prev[1]
        tl = max(1e-5, sqrt(tx * tx + ty * ty))
        nx, ny = -ty / tl, tx / tl

        # Irregular organic lateral meander
        lat = env * wobble_amp * (
            0.65 * sin(t * pi * (2.6 + (seed_offset % 3)) + seed_offset * 1.1)
            + 0.35 * cos(t * pi * 5.3 + seed_offset * 2.3)
        )
        # Bumpy rolling vertical undulation (stays smooth enough for SWEEP_RISE!)
        dz = env * bump_amp * (
            0.70 * sin(t * pi * 2.0 * bump_cycles + seed_offset * 0.7)
            + 0.30 * cos(t * pi * 3.7 * bump_cycles + seed_offset * 1.7)
        )
        # Organic width variation (squeezes cozy in alleys, flares out at pocket plazas!)
        w = base_width + env * 1.25 * (0.5 + 0.5 * sin(t * pi * 4.0 + seed_offset))
        mod_pts.append((x + nx * lat, y + ny * lat, z + dz))
        widths.append(w)

    # Precompute left/right edges at each vertex so adjacent quads share EXACT boundary vertices!
    lefts, rights, tangents = [], [], []
    for i, (x, y, z) in enumerate(mod_pts):
        p_prev = mod_pts[max(0, i - 1)]
        p_next = mod_pts[min(n - 1, i + 1)]
        tx, ty = p_next[0] - p_prev[0], p_next[1] - p_prev[1]
        tl = max(1e-5, sqrt(tx * tx + ty * ty))
        tx, ty = tx / tl, ty / tl
        nx, ny = -ty, tx
        hw = widths[i] * 0.5
        lefts.append((x + nx * hw, y + ny * hw, z))
        rights.append((x - nx * hw, y - ny * hw, z))
        tangents.append((tx, ty))

    # Add generous flared connection aprons at start and end so player transitions effortlessly onto decks
    for end_idx, sign_dir in ((0, -1.0), (n - 1, 1.0)):
        x, y, z = mod_pts[end_idx]
        tx, ty = tangents[end_idx]
        nx, ny = -ty, tx
        hw = widths[end_idx] * 0.5 + 0.45
        p0 = (x + nx * hw, y + ny * hw)
        p1 = (x - nx * hw, y - ny * hw)
        p2 = (x + tx * sign_dir * 1.6 - nx * hw, y + ty * sign_dir * 1.6 - ny * hw)
        p3 = (x + tx * sign_dir * 1.6 + nx * hw, y + ty * sign_dir * 1.6 + ny * hw)
        mesh.layout.add_quad(name, p0, p1, p2, p3, z, z)

    # Build continuous walkable quads + bumpy 3D cobblestone road deck + rails + festoons + houses!
    house_slots = set()
    bench_placed = 0
    for i in range(n - 1):
        l0, r0 = lefts[i], rights[i]
        l1, r1 = lefts[i + 1], rights[i + 1]
        z0, z1 = mod_pts[i][2], mod_pts[i + 1][2]
        # Register walkable quad (a=l0, b=r0 at z0; c=r1, d=l1 at z1)
        mesh.layout.add_quad(name, l0[:2], r0[:2], r1[:2], l1[:2], z0, z1)

        # 3D Sloped Basalt Road Deck Prism
        thick = 0.58
        bottom = [(l0[0], l0[1], z0 - thick), (r0[0], r0[1], z0 - thick),
                  (r1[0], r1[1], z1 - thick), (l1[0], l1[1], z1 - thick)]
        top = [(l0[0], l0[1], z0), (r0[0], r0[1], z0),
               (r1[0], r1[1], z1), (l1[0], l1[1], z1)]
        mesh.prism(bottom, top, 'basalt')

        # Irregular bumpy stone cobble relief tiles along the top surface!
        mx = 0.25 * (l0[0] + r0[0] + l1[0] + r1[0])
        my = 0.25 * (l0[1] + r0[1] + l1[1] + r1[1])
        mz = 0.5 * (z0 + z1)
        tx, ty = tangents[i]
        ang = atan2(ty, tx)
        nx, ny = -ty, tx
        seg_len = sqrt((mod_pts[i + 1][0] - mod_pts[i][0]) ** 2 + (mod_pts[i + 1][1] - mod_pts[i][1]) ** 2)
        for ci in (-1, 0, 1):
            off = ci * (widths[i] * 0.28) + RNG.uniform(-0.14, 0.14)
            cx2 = mx + nx * off
            cy2 = my + ny * off
            ch = RNG.uniform(0.025, 0.065)
            mesh.box(cx2, cy2, mz + ch * 0.35, max(0.6, seg_len * 0.82), widths[i] * 0.27, ch,
                     RNG.choice(('pave1', 'pave3', 'cobble-warm', 'cobble-gold')), ang + RNG.uniform(-0.08, 0.08))

        # Support arches underneath tall elevated alley spans every 4 segments
        if i % 4 == 2:
            mesh.box(mx, my, (mz - 0.58 - 20.0) * 0.5, 1.4, max(1.8, widths[i] * 0.55), mz + 19.5, 'basalt', ang)
            mesh.box(mx, my, mz - 0.62, 1.8, max(2.2, widths[i] * 0.72), 0.32, 'bronze', ang)

        # Occasional glowing floor candles & marigold petal clusters along edges
        if i % 3 == 1:
            for side_pt in (l0, r0):
                px = side_pt[0] + (mx - side_pt[0]) * 0.12
                py = side_pt[1] + (my - side_pt[1]) * 0.12
                candle(mesh, px, py, z0, RNG.uniform(0.20, 0.40), 0.06)
                flowers(mesh, px, py, z0 + 0.02, 0.26, 7)

        # Overhead festive Papel Picado banners & glowing fairy-light arches crisscrossing the alley!
        if arches and i % 5 == 2:
            bunting(mesh, l0[0], l0[1], r0[0], r0[1], z0 + 4.9, 0.68)
        if i % 6 == 3:
            # Glowing alley streetlamp on left or right curb
            side_pt = l0 if (i // 6) % 2 == 0 else r0
            spawn_instance(inst_col, archetypes.lamps[lantern_color],
                           f'AlleyLamp_{name[:8]}_{i}', (side_pt[0], side_pt[1], z0))

        # Place crooked ENTERABLE houses densely nestled along the organic curve!
        placed_left = False
        placed_right = False
        if houses and 2 <= i <= n - 4 and i % house_every == 0:
            side = 1 if ((i // house_every + seed_offset) % 2 == 0) else -1
            if abs(z1 - z0) < 0.22:
                # Place house centered on the straight edge midpoint of segment i so doorway is flush!
                e0 = l0 if side > 0 else r0
                e1 = l1 if side > 0 else r1
                emx, emy, emz = 0.5 * (e0[0] + e1[0]), 0.5 * (e0[1] + e1[1]), 0.5 * (z0 + z1)
                edx, edy = e1[0] - e0[0], e1[1] - e0[1]
                el = max(1e-5, sqrt(edx * edx + edy * edy))
                ox, oy = (-edy / el, edx / el) if side > 0 else (edy / el, -edx / el)
                hx = emx + ox * 2.12
                hy = emy + oy * 2.12
                # Make sure this crooked house doesn't clip an existing nearby building OR another segment of this alley!
                clear = True
                for px, py, pz in mesh.layout.interiors:
                    if abs(pz - emz) < 5.0 and (px - hx) ** 2 + (py - hy) ** 2 < 26.0:
                        clear = False
                        break
                if clear:
                    for j_idx, (mx2, my2, _) in enumerate(mod_pts):
                        if abs(j_idx - i) >= 2 and (mx2 - hx) ** 2 + (my2 - hy) ** 2 < (base_width * 0.5 + 2.4) ** 2:
                            clear = False
                            break
                if clear:
                    h_angle = atan2(-ox, oy)
                    mesh.box(hx, hy, emz - 0.35, 5.4, 5.0, 0.70, 'basalt', h_angle)
                    mesh.box(hx, hy, (emz - 0.70 - 20.0) * 0.5, 2.2, 2.2, emz + 19.3, 'slate', h_angle)
                    place_enterable_house(
                        inst_col, mesh.layout, archetypes, hx, hy, emz,
                        angle=h_angle, variant=(i + seed_offset),
                        name_prefix=f'Alley_{name[:6]}', room_label=f'{name} Casa',
                    )
                    if side > 0:
                        placed_left = True
                    else:
                        placed_right = True
                    house_slots.add((i, side))

        # Place scenic sit-able benches tucked into widened alley curves (opposite houses!)
        if benches and bench_placed < 3 and i in (n // 3, (2 * n) // 3) and abs(z1 - z0) < 0.25:
            side = -1 if placed_left else 1
            if (side > 0 and not placed_left) or (side < 0 and not placed_right):
                edge_pt = l0 if side > 0 else r0
                ox, oy = (nx, ny) if side > 0 else (-nx, -ny)
                # Pocket bench alcove slightly recessed to edge
                bx = edge_pt[0] - ox * 0.55
                by = edge_pt[1] - oy * 0.55
                b_ang = atan2(-ox, oy)
                place_bench(
                    inst_col, mesh.layout, archetypes,
                    f'alley-{seed_offset}-{bench_placed}', f'{name} Bench',
                    bx, by, z0, b_ang, 'Sit & Enjoy Alley View',
                )
                bench_placed += 1

        # Guard rails on sides that don't have a house doorway right there
        if rails:
            if not placed_left and (i - 1, 1) not in house_slots:
                rail(mesh, l0[0], l0[1], l1[0], l1[1], z0, z1, lamp_color='peach', sparse=True)
            if not placed_right and (i - 1, -1) not in house_slots:
                rail(mesh, r0[0], r0[1], r1[0], r1[1], z0, z1, lamp_color='aqua', sparse=True)

    # Register guaranteed fun path event midway along this alley!
    if event_spec:
        mid = mod_pts[n // 2]
        mesh.layout.add_event(
            event_spec['id'], event_spec['title'], event_spec['detail'],
            mid[0], mid[1], mid[2], event_spec.get('radius', 7.5),
            event_spec['effect'], event_spec.get('notes'),
        )
    return mod_pts


# ==============================================================================
# ENTERABLE HILLSIDE TERRACES & LOWER CITY CAUSEWAYS
# ==============================================================================

def hillside(mesh, inst_col, archetypes, x, y, span, tiers):
    """Hillside switchback terraces where EVERY SINGLE house on EVERY tier is 100% ENTERABLE!"""
    x1, ys = x + HILL_STAIR, y - 1.9
    switchbacks(mesh, 'Hillside Stair', 1, x1, ys, HILL_RUN, LOWER_CITY, HILL_RISE, tiers)
    side = 'West' if x < 0 else 'East' if x > 0 else 'North'
    for level in range(tiers + 1):
        z = LOWER_CITY + level * HILL_RISE
        top = level == tiers
        count = 1 if top else max(3, round(span * (1 - 0.62 * level / tiers) / 10))
        plots = (count + 1) // 2
        pitch = 5.15
        x0 = x1 - plots * pitch - 0.8
        deck(mesh, f'{side} Hills · Terrace {level + 1}', x0, x1, y - 4, y + 0.15, z, pave=False)
        rail(mesh, x0, y - 4, x0, y + 0.15, z, sparse=True)
        if not level:
            aqueduct(mesh, x0, y - 1.9, x1, y - 1.9, z - 0.52, -20, 3.65, max(2, plots),
                     ('basalt', 'indigo', 'slate'), glow_trim='violet')
        for j, n_houses in ((1, plots), (-1, count - plots)):
            v0, v1 = (y + 0.15, y + 4.75) if j > 0 else (y - 8.6, y - 4)
            end = x1 - n_houses * pitch - 0.32 if n_houses else x1
            if n_houses:
                slab(mesh, end, x1, v0, v1, z, pave=False)
                if not top:
                    mesh.box(x1 - 0.30, v1 - 0.24 if j > 0 else v0 + 0.24, z + (HILL_RISE - 0.52) / 2,
                             0.48, 0.48, HILL_RISE - 0.52, 'stone')
            front = v0 if j > 0 else v1
            rail(mesh, x0, front, end, front, z, sparse=True)
            for i in range(n_houses):
                u = x1 - 0.32 - (i + 0.5) * pitch
                v = front + j * 2.15
                h_ang = 0.0 if j > 0 else pi
                # EVERY hillside house is now an ENTERABLE instanced Coco archetype!
                place_enterable_house(
                    inst_col, mesh.layout, archetypes, u, v, z,
                    angle=h_ang, variant=(level * 3 + i + (0 if j > 0 else 5)),
                    name_prefix=f'Hill_{side[0]}{int(y)}L{level}',
                    room_label=f'{side} Terrace {level + 1} Casa',
                )
        lantern(mesh, x0 + 0.12, y - 1.9, z + 1.16, 'aqua' if level % 2 else 'amber', 0.62)


def street_decks(mesh, rectangles, openings):
    xs = sorted({x for a, b, _, _ in rectangles for x in (a, b)})
    ys = sorted({y for _, _, a, b in rectangles for y in (a, b)})
    xi, yi = ({v: i for i, v in enumerate(axis)} for axis in (xs, ys))
    rows = [set() for _ in ys[:-1]]
    for x0, x1, y0, y1 in rectangles:
        mesh.layout.walks.append(('Lower City', x0, x1, y0, y1, LOWER_CITY))
        for j in range(yi[y0], yi[y1]):
            rows[j].update(range(xi[x0], xi[x1]))

    def merged(spans):
        start, end = None, None
        for a, b in sorted(spans):
            if end is not None and a <= end:
                end = max(end, b)
            else:
                if end is not None:
                    yield start, end
                start, end = a, b
        if end is not None:
            yield start, end

    edges = defaultdict(list)
    for j, cells in enumerate(rows):
        y0, y1 = ys[j:j + 2]
        for i0, i1 in merged((i, i + 1) for i in cells):
            slab(mesh, xs[i0], xs[i1], y0, y1, LOWER_CITY, pave=False)
            edges['x', xs[i0]].append((y0, y1))
            edges['x', xs[i1]].append((y0, y1))
        for i in cells:
            if not j or i not in rows[j - 1]:
                edges['y', y0].append((xs[i], xs[i + 1]))
            if j + 1 == len(rows) or i not in rows[j + 1]:
                edges['y', y1].append((xs[i], xs[i + 1]))

    def guard(axis, at, a, b):
        if b - a > 0.08:
            coords = (at, a, at, b) if axis == 'x' else (a, at, b, at)
            rail(mesh, *coords, LOWER_CITY, lamp_color='amber', sparse=True)

    for (axis, at), spans in edges.items():
        gaps = sorted(openings.get((axis, at), ()))
        for a, b in merged(spans):
            for g0, g1 in gaps:
                if g1 <= a:
                    continue
                if g0 >= b:
                    break
                guard(axis, at, a, g0)
                a = g1
            guard(axis, at, a, b)


def lower_city_and_hills(mesh, collection, inst_col, materials, archetypes):
    """04 & 06 | Core Lower City causeways + Enterable Hillside Terraces (preserving all test invariants!)."""
    # Keep core switchback blocks (trimmed outer heights modestly to keep navigation snappy & super dense)
    blocks = {
        45: [(-77, 42, 4), (-39, 36, 4), (39, 41, 5)],
        84: [(-115, 42, 4)],
        123: [(-115, 38, 4), (-77, 40, 4)],
        162: [(-39, 42, 5), (39, 42, 5)],
        201: [(-77, 44, 4), (-39, 44, 5), (39, 44, 5), (77, 44, 4)],
        240: [(-77, 44, 4), (-39, 44, 5), (39, 44, 5), (77, 44, 4)],
    }
    half_width, spine = 1.6, 59
    _, gx1, gy0, gy1 = GATE_BRANCH
    cx0, cx1, _, cy1 = CROWN_BRANCH
    roads, rectangles = [], []
    gaps = defaultdict(list, {
        ('y', cy1): [(cx0, cx1)],
        # Openings from Lower City Spines into the 4x East & West Expansions!
        ('x', -spine - half_width): [(69.0, 77.0), (147.0, 156.0)],
        ('x', spine + half_width): [(52.0, 64.0), (147.0, 156.0)],
    })
    for s in (-1, 1):
        gaps['x', s * gx1].append((gy0, gy1))
        rectangles.append((*mirrored(s, gx1, gx1 + 3.5), 34 - half_width, gy1))
        rectangles.append((*mirrored(s, spine - half_width, spine + half_width),
                           34 - half_width, 229 + half_width))
        aqueduct(mesh, s * spine, 34, s * spine, 229, LOWER_CITY - 0.22, -20, 3.0, 26,
                 ('basalt', 'indigo', 'bronze'), glow_trim='violet')
    for y, plots in blocks.items():
        n = y - 11
        wings = (plots,) if n >= 190 else tuple([p for p in plots if s * p[0] > 0] for s in (-1, 1))
        for wing in wings:
            if not wing:
                continue
            lanes = [x + HILL_STAIR for x, _, _ in wing]
            seams = [-spine, spine] if n >= 190 else [spine if wing[0][0] > 0 else -spine]
            if y == 45:
                seams.append(gx1 if wing[0][0] > 0 else -gx1)
            a = min(lanes[0] - 0.8, *seams)
            b = max(lanes[-1] + SWITCH_WIDTH + 0.8, *seams)
            roads.append((a, b, n))
            rectangles.append((a, b, n - half_width, n + half_width))
        for x, _, _ in plots:
            a, b = x + HILL_STAIR, x + HILL_STAIR + SWITCH_WIDTH
            rectangles.append((a, b, n, y - 1.9))
            gaps['y', y - 1.9].append((a, a + FLIGHT_WIDTH))
    street_decks(mesh, rectangles, gaps)
    for a, b, n in roads:
        aqueduct(mesh, a, n, b, n, LOWER_CITY - 0.20, -20, 2.97, max(2, round((b - a) / 7.5)),
                 ('basalt', 'wine', 'bronze'))

    # Build enterable hillside terraces into one clean mesh per row
    from coco_geom import Mesh
    for y, plots in blocks.items():
        terraces = Mesh(f'06 | Hillside terraces · {y} m north', mesh.layout)
        for x, span, tiers in plots:
            hillside(terraces, inst_col, archetypes, x, y, span, tiers)
        terraces.finish(collection, materials)

    # Massive luminous deep-violet abyss plane spanning the entire 4x wonderland!
    mesh.box(0, 220, -20.25, 1100, 1050, 0.5, 'abyss')


# ==============================================================================
# 4x EXPANDED DISTRICTS (WEST, EAST, NORTH, CAFÉS, SUPERMARKETS, MEETING HALLS)
# ==============================================================================

def build_4x_expanded_districts(mesh, collection, inst_col, materials, archetypes):
    """
    Expands playable world to 4x area: X ∈ [-246, +246], Y ∈ [-8, +492]!
    Connects every single district with irregular bumpy winding cobblestone alleys,
    all 5 enterable Cafés, 2 enterable Supermarkets, 2 enterable Meeting Centers,
    Grand Central Trolley Station, Candlelit Panteón, Cenote Cave, Marigold Tunnel,
    Fiesta Concert Plaza, and Starlight Summit Overlook!
    """

    # ------------------------------------------------------------------
    # 1. WEST INNER PROMENADE: West Lookout (-36, 80, 2.7) -> Café Marigold
    #    -> Candlelit Rest Garden -> Guitar Bazaar -> West Gallery (-41, 131, 5.4)
    # ------------------------------------------------------------------
    # Plaza deck for Café Marigold
    deck(mesh, 'Café Marigold', -56.0, -39.0, 56.0, 72.0, 2.7, pave=True)
    rail(mesh, -56.0, 56.0, -39.0, 56.0, 2.7, lamp_color='amber')
    rail(mesh, -39.0, 56.0, -39.0, 72.0, 2.7, lamp_color='amber')
    bespoke_cafe(mesh, collection, inst_col, materials, archetypes,
                 'cafe-marigold', 'Café Marigold', -48.5, 62.5, 2.7, angle=pi, accent='coral')
    # Connect West Lookout (-36, 80, 2.7) -> Café Marigold (-46, 71, 2.7) -> Rest Garden (-56, 88, 3.4) -> West Gallery (-41, 131, 5.4)
    winding_alley(
        mesh, inst_col, archetypes, 'Paseo de las Velas',
        [(-36.0, 80.0, 2.7), (-44.0, 76.0, 2.7), (-46.0, 70.5, 2.7)],
        base_width=4.2, bump_amp=0.16, bump_cycles=1.5, wobble_amp=0.8, houses=False,
        lantern_color='amber', seed_offset=1,
    )
    winding_alley(
        mesh, inst_col, archetypes, 'Mercado de Guitarras',
        [(-48.0, 71.0, 2.7), (-57.0, 84.0, 3.3), (-55.0, 102.0, 4.1), (-50.0, 118.0, 4.8), (-41.0, 131.0, 5.4)],
        base_width=4.6, bump_amp=0.28, bump_cycles=3.5, wobble_amp=1.5, houses=True, house_every=3,
        lantern_color='peach', seed_offset=2,
        event_spec={
            'id': 'evt-guitar-row', 'title': 'Mercado de Guitarras Serenade',
            'detail': '울퉁불퉁한 기타 골목에서 황금 기타 선율과 마리골드 꽃잎이 흩날립니다!',
            'effect': 'guitar_serenade', 'notes': [293.66, 369.99, 440.0, 587.33],
        },
    )
    mesh.layout.add_spot(
        'rest-garden-west', 'Candlelit Rest Garden', '촛불 휴식 정원 · Jardín del Descanso',
        -57.0, 84.0, 3.3, 5.8, 'rest', 'Sit & Rest by the Candle Brazier', True, 'lanterns',
    )
    mesh.layout.add_spot(
        'guitar-bazaar', 'Mercado de Guitarras', '기타 공방 & 빵집 상업 거리 · Commercial Row',
        -55.0, 102.0, 4.1, 6.8, 'shop', 'Strum Golden Guitar & Browse Artisan Row', False, 'guitar_serenade',
    )

    # ------------------------------------------------------------------
    # 2. WEST OUTER 4x EXPANSION (X: -60 -> -244):
    #    Panadería & Café Abuelita (-150, 95, -3.6) + West Trolley Station (-150, 122, 2.7)
    #    + Mercado Express Supermarket (-152, 158, -3.6) + Far-West Café del Mirador (-198, 215, 8.1)
    # ------------------------------------------------------------------
    deck(mesh, 'Plaza Abuelita', -164.0, -134.0, 80.0, 108.0, LOWER_CITY, pave=True)
    rail(mesh, -164.0, 80.0, -134.0, 80.0, LOWER_CITY, lamp_color='peach', sparse=True)
    bespoke_cafe(mesh, collection, inst_col, materials, archetypes,
                 'cafe-abuelita', 'Panadería & Café Abuelita', -149.0, 90.0, LOWER_CITY, angle=pi, accent='ochre')
    place_bench(inst_col, mesh.layout, archetypes, 'abuelita-b1', 'Plaza Abuelita Bench', -140.0, 98.0, LOWER_CITY, 0.0)
    place_bench(inst_col, mesh.layout, archetypes, 'abuelita-b2', 'Plaza Abuelita Fountain Bench', -158.0, 98.0, LOWER_CITY, 0.0)

    # Irregular bumpy alley from West Lower Spine (-60.6, 73, -3.6) -> Plaza Abuelita (-135, 94, -3.6)
    winding_alley(
        mesh, inst_col, archetypes, 'Callejón de los Sueños',
        [(-60.2, 73.0, LOWER_CITY), (-88.0, 61.0, LOWER_CITY + 0.6), (-118.0, 66.0, LOWER_CITY - 0.2), (-135.0, 92.0, LOWER_CITY)],
        base_width=4.8, bump_amp=0.34, bump_cycles=4.0, wobble_amp=2.4, houses=True, house_every=3,
        lantern_color='fuchsia', seed_offset=3,
        event_spec={
            'id': 'evt-suenos-alley', 'title': 'Callejón de los Sueños · 꿈의 골목',
            'detail': '형형색색의 파펠 피카도와 보랏빛 반딧불이가 울퉁불퉁한 골목길을 수놓습니다!',
            'effect': 'confetti_swirl', 'notes': [329.63, 415.30, 493.88, 659.25],
        },
    )

    # West Supermarket Plaza (Mercado Express) at (-152, 158, -3.6)
    deck(mesh, 'Plaza Mercado Oeste', -168.0, -136.0, 144.0, 174.0, LOWER_CITY, pave=True)
    supermarket(mesh, collection, inst_col, materials, archetypes,
                'supermarket-west', 'Mercado Express · 서쪽 슈퍼마켓', -152.0, 162.0, LOWER_CITY, angle=0.0)
    # Connect West Lower Spine (-60.2, 151, -3.6) -> West Supermarket (-136, 154, -3.6)
    winding_alley(
        mesh, inst_col, archetypes, 'Avenida del Mercado',
        [(-60.2, 151.0, LOWER_CITY), (-94.0, 142.0, LOWER_CITY + 0.7), (-118.0, 156.0, LOWER_CITY + 0.2), (-136.5, 154.0, LOWER_CITY)],
        base_width=4.8, bump_amp=0.30, bump_cycles=3.5, wobble_amp=2.2, houses=True, house_every=3,
        lantern_color='amber', seed_offset=4,
        event_spec={
            'id': 'evt-west-market', 'title': 'Avenida del Mercado · 야시장 행렬',
            'detail': '향긋한 판 데 무에르토 향기와 함께 공중에 황금 풍등이 떠오릅니다!',
            'effect': 'lanterns', 'notes': [261.63, 329.63, 392.0, 523.25],
        },
    )
    # Connect Plaza Abuelita (-150, 108, -3.6) -> West Supermarket (-150, 144, -3.6) via bumpy curve around West Trolley Station!
    winding_alley(
        mesh, inst_col, archetypes, 'Callejón de la Panadería',
        [(-160.0, 107.0, LOWER_CITY), (-174.0, 125.0, LOWER_CITY + 0.5), (-166.0, 145.0, LOWER_CITY)],
        base_width=4.4, bump_amp=0.26, bump_cycles=2.5, wobble_amp=1.6, houses=True, house_every=4,
        lantern_color='peach', seed_offset=5,
        event_spec={
            'id': 'evt-bakery-lane', 'title': 'Panadería Aroma Burst',
            'detail': '따뜻한 시나몬과 꽃잎 바람이 골목을 감쌉니다!',
            'effect': 'firework_warm',
        },
    )

    # West Trolley Station (Estación Mercado Oeste) elevated at (-150, 122, 2.7), with gentle ramp from Plaza Abuelita!
    deck(mesh, 'Estación Mercado Oeste', -158.0, -142.0, 112.0, 134.0, 2.7, pave=True)
    # Station canopy arches & benches
    for ry in (115.0, 122.0, 129.0):
        arch(mesh, frame(-150.0, ry, 0), 0, 2.7 + 4.4, 7.6, 4.2, 0.36, 0.44, 'iron', segs=12)
        arch(mesh, frame(-150.0, ry, 0), 0, 2.7 + 4.4, 7.3, 3.9, 0.10, 0.14, 'aqua', segs=12)
    sign(collection, materials, 'ESTACION OESTE', -142.2, 122.0, 2.7 + 5.2, 0.62, 'aqua', rot_z=pi / 2)
    place_bench(inst_col, mesh.layout, archetypes, 'west-st-b1', 'West Station Bench', -145.0, 118.0, 2.7, pi / 2, 'Sit & Wait for Trolley')
    # Curved ramp starting right AT the outer east edge of Plaza Abuelita (-134, 102, -3.6) up to West Station (-142, 122, 2.7)!
    winding_alley(
        mesh, inst_col, archetypes, 'Rampa Estación Oeste',
        [(-134.0, 102.0, LOWER_CITY), (-124.0, 113.0, -0.5), (-132.0, 122.0, 1.5), (-142.0, 122.0, 2.7)],
        base_width=4.2, bump_amp=0.10, bump_cycles=1.5, wobble_amp=0.6, houses=False,
        lantern_color='aqua', seed_offset=6,
    )

    # Far-West Cliffside Expansion (out to X = -244!) & Mirador Sunset Café (-198, 222, 8.1)
    deck(mesh, 'Mirador del Café Oeste', -216.0, -182.0, 200.0, 232.0, 8.1, pave=True)
    rail(mesh, -216.0, 200.0, -216.0, 211.0, 8.1, lamp_color='fuchsia')
    rail(mesh, -216.0, 219.0, -216.0, 232.0, 8.1, lamp_color='fuchsia')
    rail(mesh, -216.0, 232.0, -182.0, 232.0, 8.1, lamp_color='fuchsia')
    bespoke_cafe(mesh, collection, inst_col, materials, archetypes,
                 'cafe-mirador-west', 'Café del Mirador · 서쪽 전망 카페', -198.0, 222.0, 8.1, angle=0.0, accent='magenta')
    place_bench(inst_col, mesh.layout, archetypes, 'west-cliff-b1', 'Sunset Cliff Bench 1', -213.0, 210.0, 8.1, pi / 2)
    place_bench(inst_col, mesh.layout, archetypes, 'west-cliff-b2', 'Sunset Cliff Bench 2', -213.0, 224.0, 8.1, pi / 2)

    # Grand bumpy western cliffside climb reaching X = -242!
    winding_alley(
        mesh, inst_col, archetypes, 'Cuesta de las Flores',
        [(-167.0, 158.0, LOWER_CITY), (-198.0, 166.0, -0.2), (-238.0, 184.0, 3.8), (-232.0, 212.0, 6.5), (-215.0, 215.0, 8.1)],
        base_width=4.6, bump_amp=0.35, bump_cycles=5.0, wobble_amp=2.6, houses=True, house_every=3,
        lantern_color='fuchsia', seed_offset=7,
        event_spec={
            'id': 'evt-cuesta-flores', 'title': 'Cuesta de las Flores · 꽃언덕 바람',
            'detail': '서쪽 절벽의 불규칙한 꽃길 위로 알레브리헤의 날갯짓과 불꽃이 퍼집니다!',
            'effect': 'alebrije_swoop', 'notes': [349.23, 440.0, 523.25, 698.46],
        },
    )

    # Cenote Crystal Cave (-82, 165, 5.4) connecting West Gallery (-41, 131, 5.4) -> NW Artist Barrio (-108, 280, 11.7)
    cenote_cave(mesh, cx=-82.0, cy=165.0, z=5.4)
    winding_alley(
        mesh, inst_col, archetypes, 'Sendero del Cenote',
        [(-41.0, 131.0, 5.4), (-62.0, 144.0, 5.6), (-82.0, 154.5, 5.4)],
        base_width=4.4, bump_amp=0.24, bump_cycles=2.5, wobble_amp=1.4, houses=True, house_every=5,
        lantern_color='aqua', seed_offset=8,
        event_spec={
            'id': 'evt-cenote-approach', 'title': 'Cenote Crystal Mist',
            'detail': '청록빛 수정 동굴에서 신비로운 공명음이 울려 퍼집니다!',
            'effect': 'crystal_shimmer', 'notes': [392.0, 493.88, 587.33, 783.99],
        },
    )
    # Link Cenote Cave (-92, 165, 5.4) -> West Sunset Café (-182, 212, 8.1)
    winding_alley(
        mesh, inst_col, archetypes, 'Puente del Ocaso',
        [(-91.5, 165.0, 5.4), (-125.0, 184.0, 6.4), (-155.0, 202.0, 7.5), (-182.5, 212.0, 8.1)],
        base_width=4.4, bump_amp=0.28, bump_cycles=3.5, wobble_amp=2.0, houses=True, house_every=5,
        lantern_color='peach', seed_offset=9,
        event_spec={
            'id': 'evt-sunset-bridge', 'title': 'Puente del Ocaso · 노을빛 다리',
            'detail': '서쪽 협곡 위로 황금빛과 분홍빛 불꽃놀이가 터져 오릅니다!',
            'effect': 'firework_festive',
        },
    )

    # ------------------------------------------------------------------
    # 3. EAST 4x EXPANSION (X: +40 -> +246):
    #    Grand Supermarket Cempasúchil (84, 58, -3.6)
    #    + Grand Meeting Center Casa del Consejo (154, 62, -3.6)
    #    + GRAND CENTRAL TROLLEY STATION (122, 122, 2.7) + Café de la Estación (162, 122, 2.7)
    #    + Plaza Fit Gym (56, 84, 2.7) + Marigold Tunnel (56, 120, 5.4)
    #    + Sky Meeting Room Sala Mirador (182, 182, 8.1) + Far-East Cliffs (X=+244)!
    # ------------------------------------------------------------------
    # Grand Supermarket Plaza (connected straight off East Lower Spine at x=60.6, y=58, z=-3.6!)
    deck(mesh, 'Plaza Supermercado', 60.0, 102.0, 42.0, 74.0, LOWER_CITY, pave=True)
    rail(mesh, 60.0, 42.0, 102.0, 42.0, LOWER_CITY, lamp_color='amber', sparse=True)
    supermarket(mesh, collection, inst_col, materials, archetypes,
                'supermarket-grand', 'Supermercado Cempasúchil · 코코 슈퍼마켓', 84.0, 62.0, LOWER_CITY, angle=0.0)

    # Grand Meeting & Conference Center Plaza (Casa del Consejo) at (154, 62, -3.6)
    deck(mesh, 'Plaza del Consejo', 136.0, 174.0, 44.0, 82.0, LOWER_CITY, pave=True)
    rail(mesh, 136.0, 44.0, 174.0, 44.0, LOWER_CITY, lamp_color='aqua', sparse=True)
    rail(mesh, 174.0, 44.0, 174.0, 82.0, LOWER_CITY, lamp_color='aqua', sparse=True)
    meeting_center(mesh, collection, inst_col, materials, archetypes,
                   'meeting-consejo', 'Casa del Consejo · 대회의실 센터', 154.0, 64.0, LOWER_CITY, angle=0.0, big=True)
    place_bench(inst_col, mesh.layout, archetypes, 'consejo-b1', 'Conference Garden Bench', 142.0, 52.0, LOWER_CITY, 0.0)

    # Bumpy festive alley linking Grand Supermarket (101, 58, -3.6) -> Casa del Consejo (137, 58, -3.6)
    winding_alley(
        mesh, inst_col, archetypes, 'Paseo del Comercio',
        [(101.0, 58.0, LOWER_CITY), (118.0, 52.0, LOWER_CITY + 0.5), (137.0, 58.0, LOWER_CITY)],
        base_width=4.8, bump_amp=0.24, bump_cycles=2.5, wobble_amp=1.6, houses=True, house_every=4,
        lantern_color='amber', seed_offset=10,
        event_spec={
            'id': 'evt-comercio', 'title': 'Paseo del Comercio · 상업 거리 축제',
            'detail': '상점가 골목에 경쾌한 기타 리듬과 황금 불빛이 춤을 춥니다!',
            'effect': 'guitar_serenade',
        },
    )

    # GRAND CENTRAL TROLLEY STATION (Estación Central de los Muertos, 122, 122, 2.7 — Images 5, 6, 7!)
    grand_central_station(mesh, collection, inst_col, materials, archetypes, cx=122.0, cy=122.0, z=2.7)

    # Plaza Fit Gym Deck (56, 84, 2.7) connecting East Lookout (36, 80, 2.7) -> Grand Central Station West Door (102, 122, 2.7)!
    deck(mesh, 'Plaza Fit Gym', 48.0, 66.0, 76.0, 94.0, 2.7, pave=True)
    rail(mesh, 48.0, 76.0, 66.0, 76.0, 2.7, lamp_color='aqua')
    # Calisthenics pull-up bars & glowing fitness pads
    for px in (53.0, 59.0):
        mesh.box(px, 85.0, 2.7 + 1.3, 0.14, 0.14, 2.6, 'iron')
    mesh.box(56.0, 85.0, 2.7 + 2.55, 6.2, 0.12, 0.12, 'neon-gold')
    mesh.box(56.0, 85.0, 2.7 + 0.04, 8.0, 4.5, 0.08, 'teal')
    place_bench(inst_col, mesh.layout, archetypes, 'gym-bench', 'Plaza Fit Rest Bench', 51.0, 80.0, 2.7, pi)
    mesh.layout.add_spot(
        'plaza-fit-gym', 'Plaza Fit Gym', '야외 피트니스 & 칼리스데닉스 파크',
        56.0, 85.0, 2.7, 6.5, 'fitness', 'Do a Workout Set (+1 Rep)', False, 'workout',
    )

    winding_alley(
        mesh, inst_col, archetypes, 'Paseo del Gimnasio',
        [(36.0, 80.0, 2.7), (42.5, 81.5, 2.7), (48.5, 84.0, 2.7)],
        base_width=4.4, bump_amp=0.14, bump_cycles=1.5, wobble_amp=0.7, houses=False,
        lantern_color='aqua', seed_offset=11,
    )
    winding_alley(
        mesh, inst_col, archetypes, 'Avenida de la Estación',
        [(65.5, 86.0, 2.7), (80.0, 98.0, 2.9), (90.0, 114.0, 2.8), (102.5, 122.0, 2.7)],
        base_width=5.0, bump_amp=0.22, bump_cycles=3.0, wobble_amp=1.5, houses=True, house_every=4,
        lantern_color='amber', seed_offset=12,
        event_spec={
            'id': 'evt-station-ave', 'title': 'Estación Central Approach',
            'detail': '중앙역의 거대한 시계 종소리와 함께 트램 출발 안내가 울려 퍼집니다!',
            'effect': 'station_bell', 'notes': [392.0, 523.25, 659.25],
        },
    )

    # Café de la Estación right outside the East entrance of Grand Central Station (162, 122, 2.7)!
    deck(mesh, 'Café de la Estación', 142.0, 174.0, 108.0, 136.0, 2.7, pave=True)
    bespoke_cafe(mesh, collection, inst_col, materials, archetypes,
                 'cafe-estacion', 'Café de la Estación · 중앙역 카페', 162.0, 124.0, 2.7, angle=0.0, accent='teal')
    # Ramp connecting Casa del Consejo (154, 81, -3.6) up to Café de la Estación & Grand Central Station (154, 109, 2.7)!
    winding_alley(
        mesh, inst_col, archetypes, 'Cuesta del Consejo',
        [(154.0, 81.5, LOWER_CITY), (168.0, 92.0, -0.5), (162.0, 103.0, 1.4), (154.0, 109.0, 2.7)],
        base_width=4.4, bump_amp=0.16, bump_cycles=2.0, wobble_amp=1.1, houses=False,
        lantern_color='aqua', seed_offset=13,
    )

    # Marigold Vault Tunnel (56, 120, 5.4) & East Rest Lounge & Sky Conference Center (182, 182, 8.1)!
    marigold_tunnel(mesh, cx=56.0, cy=120.0, z=5.4)
    winding_alley(
        mesh, inst_col, archetypes, 'Acceso Túnel',
        [(41.0, 131.0, 5.4), (49.0, 132.0, 5.5), (56.0, 131.5, 5.4)],
        base_width=4.2, bump_amp=0.14, bump_cycles=1.5, wobble_amp=0.6, houses=False,
        lantern_color='peach', seed_offset=14,
    )
    # East Rest Lounge overlooking Grand Central Station's vaulted glass roof!
    deck(mesh, 'East Rest Lounge', 74.0, 92.0, 148.0, 166.0, 5.4, pave=True)
    rail(mesh, 74.0, 148.0, 92.0, 148.0, 5.4, lamp_color='amber')
    place_bench(inst_col, mesh.layout, archetypes, 'east-lounge-b1', 'East Skyline Lounge Bench 1', 80.0, 152.0, 5.4, 0.0)
    place_bench(inst_col, mesh.layout, archetypes, 'east-lounge-b2', 'East Skyline Lounge Bench 2', 86.0, 152.0, 5.4, 0.0)
    mesh.layout.add_spot(
        'rest-lounge-east', 'East Rest Lounge', '동쪽 전망 휴식 라운지 · Mirador del Descanso',
        83.0, 156.0, 5.4, 5.5, 'rest', 'Sit & Enjoy Grand Station Vista', True, 'lanterns',
    )
    winding_alley(
        mesh, inst_col, archetypes, 'Sendero de los Arcos',
        [(56.0, 131.5, 5.4), (66.0, 142.0, 5.6), (75.0, 156.0, 5.4)],
        base_width=4.4, bump_amp=0.22, bump_cycles=2.5, wobble_amp=1.2, houses=True, house_every=4,
        lantern_color='peach', seed_offset=15,
        event_spec={
            'id': 'evt-arcos-east', 'title': 'Sendero de los Arcos · 아치 산책로',
            'detail': '화려한 불빛 아치 아래에서 소원을 담은 풍등이 밤하늘로 오릅니다!',
            'effect': 'lanterns',
        },
    )

    # Sky Conference Center (Sala Mirador, 182, 182, 8.1) + East Cable Car Terminal (166, 182, 8.1) + East Trolley Station (202, 218, 8.1)!
    deck(mesh, 'Mirador del Consejo', 160.0, 214.0, 168.0, 232.0, 8.1, pave=True)
    rail(mesh, 160.0, 168.0, 214.0, 168.0, 8.1, lamp_color='aqua', sparse=True)
    rail(mesh, 214.0, 168.0, 214.0, 189.0, 8.1, lamp_color='fuchsia', sparse=True)
    rail(mesh, 214.0, 199.0, 214.0, 232.0, 8.1, lamp_color='fuchsia', sparse=True)
    meeting_center(mesh, collection, inst_col, materials, archetypes,
                   'meeting-mirador', 'Sala Mirador · 스카이 전망 회의실', 186.0, 182.0, 8.1, angle=0.0, big=False)
    sign(collection, materials, 'ESTACION ESTE', 202.0, 224.0, 8.1 + 5.2, 0.58, 'fuchsia')
    place_bench(inst_col, mesh.layout, archetypes, 'east-sky-b1', 'East Sky Terminal Bench', 196.0, 212.0, 8.1, pi / 2, 'Sit & Wait for Trolley')
    place_bench(inst_col, mesh.layout, archetypes, 'east-sky-b2', 'Sky Meeting Patio Bench', 172.0, 174.0, 8.1, 0.0)
    mesh.layout.add_spot(
        'sky-rest-east', 'Sendero de los Arcos · Sky Terrace', '동쪽 스카이 전망대 & 케이블카 승강장',
        168.0, 182.0, 8.1, 6.2, 'rest', 'Enjoy Sky Panorama & Cable Car', True, 'firework_festive',
    )

    # Far-East Bumpy Cliffside Alley reaching X = +244! (Café de la Estación -> Far East -> Sala Mirador)
    winding_alley(
        mesh, inst_col, archetypes, 'Callejón del Reloj',
        [(173.5, 122.0, 2.7), (208.0, 134.0, 4.4), (242.0, 158.0, 6.2), (236.0, 188.0, 7.6), (213.0, 194.0, 8.1)],
        base_width=4.6, bump_amp=0.36, bump_cycles=4.5, wobble_amp=2.6, houses=True, house_every=3,
        lantern_color='fuchsia', seed_offset=16,
        event_spec={
            'id': 'evt-reloj-cliff', 'title': 'Callejón del Reloj · 시계탑 절벽 골목',
            'detail': '동쪽 절벽 끝 구불구불한 골목에서 화려한 코코 불꽃놀이가 펼쳐집니다!',
            'effect': 'firework_festive', 'notes': [293.66, 369.99, 440.0, 587.33],
        },
    )
    # Also direct elevated sky-walk from East Rest Lounge (91, 158, 5.4) -> Mirador del Consejo (161, 178, 8.1)
    winding_alley(
        mesh, inst_col, archetypes, 'Puente de Cristal',
        [(91.5, 158.0, 5.4), (124.0, 168.0, 7.2), (161.0, 178.0, 8.1)],
        base_width=4.2, bump_amp=0.22, bump_cycles=2.5, wobble_amp=1.5, houses=False,
        lantern_color='aqua', seed_offset=17,
        event_spec={
            'id': 'evt-crystal-bridge', 'title': 'Puente de Cristal · 유리역 전망교',
            'detail': '중앙역의 보랏빛 유리 지붕 위로 환상적인 빛의 파도가 일렁입니다!',
            'effect': 'crystal_shimmer',
        },
    )

    # ------------------------------------------------------------------
    # 4. NORTH GRAND 4x EXPANSION (Y: 245 -> 492, X: -230 -> +230):
    #    Gran Panteón de las Velas & Enterable Baroque Mausoleum (0, 326, 11.7 — Image 0!)
    #    NW Artist Barrio & Café Estrella Norte (-92, 342, 11.7) reaching X=-228, Y=435
    #    NE Fiesta Concert Plaza (118, 388, 11.7) & North Trolley Station (92, 345, 11.7) reaching X=+228, Y=435
    #    Far-North Mirador de las Estrellas Summit & North Cable Car Terminal (0, 468, 18.9)!
    # ------------------------------------------------------------------
    candlelit_panteon(mesh, collection, inst_col, materials, archetypes, cx=0.0, cy=326.0, z=11.7)

    # Grand Bumpy Candlelit Bridge & Hill Trail from Crown Overlook (0, 162.5, 8.1) -> Gran Panteón (0, 297, 11.7)
    winding_alley(
        mesh, inst_col, archetypes, 'Camino del Panteón',
        [(0.0, 162.5, 8.1), (-5.5, 205.0, 9.6), (4.5, 252.0, 10.6), (0.0, 297.0, 11.7)],
        base_width=5.2, bump_amp=0.34, bump_cycles=4.5, wobble_amp=1.8, houses=True, house_every=3,
        lantern_color='amber', seed_offset=18,
        event_spec={
            'id': 'evt-panteon-walk', 'title': 'Camino del Panteón · 촛불의 언덕길',
            'detail': '수백 개의 황금 촛불이 차례로 빛나며 기억의 멜로디가 울려 퍼집니다!',
            'effect': 'shrine_lanterns', 'notes': [261.63, 329.63, 392.0, 523.25],
        },
    )

    # NW Artist Barrio Plaza & Café Estrella Norte (-92, 342, 11.7)
    deck(mesh, 'Barrio de los Artistas', -112.0, -72.0, 322.0, 362.0, 11.7, pave=True)
    rail(mesh, -112.0, 322.0, -112.0, 349.0, 11.7, lamp_color='fuchsia', sparse=True)
    rail(mesh, -112.0, 359.0, -112.0, 362.0, 11.7, lamp_color='fuchsia', sparse=True)
    bespoke_cafe(mesh, collection, inst_col, materials, archetypes,
                 'cafe-estrella', 'Café Estrella Norte · 별빛 카페', -92.0, 348.0, 11.7, angle=0.0, accent='indigo')
    place_bench(inst_col, mesh.layout, archetypes, 'artist-b1', 'Artist Square Bench 1', -104.0, 336.0, 11.7, -pi / 2)
    place_bench(inst_col, mesh.layout, archetypes, 'artist-b2', 'Artist Square Bench 2', -80.0, 336.0, 11.7, pi / 2)
    # Connect Gran Panteón West (-25.5, 324, 11.7) -> Artist Barrio (-72.5, 340, 11.7)
    winding_alley(
        mesh, inst_col, archetypes, 'Callejón de los Artistas',
        [(-25.5, 324.0, 11.7), (-48.0, 314.0, 12.1), (-72.5, 340.0, 11.7)],
        base_width=4.6, bump_amp=0.30, bump_cycles=3.0, wobble_amp=2.0, houses=True, house_every=4,
        lantern_color='fuchsia', seed_offset=19,
        event_spec={
            'id': 'evt-artists-alley', 'title': 'Callejón de los Artistas · 예술가 골목',
            'detail': '형광빛 알레브리헤 조각과 오색 꽃가루가 골목에 쏟아집니다!',
            'effect': 'confetti_swirl',
        },
    )
    # Connect Cenote Cave (-82, 175.5, 5.4) -> NW Artist Barrio (-92, 322.5, 11.7) via sweeping bumpy canyon alley!
    winding_alley(
        mesh, inst_col, archetypes, 'Sendero de los Alebrijes',
        [(-82.0, 175.5, 5.4), (-118.0, 228.0, 8.2), (-142.0, 278.0, 10.2), (-96.0, 322.5, 11.7)],
        base_width=4.8, bump_amp=0.36, bump_cycles=5.0, wobble_amp=2.8, houses=True, house_every=3,
        lantern_color='aqua', seed_offset=20,
        event_spec={
            'id': 'evt-alebrije-trail', 'title': 'Sendero de los Alebrijes · 정령의 길',
            'detail': '거대한 네온 날개 알레브리헤가 머리 위를 선회하며 빛의 가루를 뿌립니다!',
            'effect': 'alebrije_swoop',
        },
    )

    # NE Fiesta Concert Plaza (118, 388, 11.7) + North Trolley Station (92, 345, 11.7)
    deck(mesh, 'Estación Panteón Norte', 76.0, 108.0, 330.0, 368.0, 11.7, pave=True)
    for ry in (336.0, 345.0, 354.0):
        arch(mesh, frame(92.0, ry, 0), 0, 11.7 + 4.4, 8.0, 4.4, 0.36, 0.44, 'iron', segs=12)
        arch(mesh, frame(92.0, ry, 0), 0, 11.7 + 4.4, 7.7, 4.1, 0.10, 0.14, 'neon-gold', segs=12)
    sign(collection, materials, 'ESTACION NORTE', 76.2, 345.0, 11.7 + 5.2, 0.62, 'neon-gold', rot_z=-pi / 2)
    place_bench(inst_col, mesh.layout, archetypes, 'north-st-b1', 'North Station Bench', 82.0, 342.0, 11.7, -pi / 2, 'Sit & Wait for Trolley')
    fiesta_concert_stage(mesh, collection, inst_col, materials, archetypes, cx=118.0, cy=388.0, z=11.7)
    # Connect North Station (98, 367.5, 11.7) -> Fiesta Concert Plaza (106, 368.5, 11.7)
    deck(mesh, 'Plaza de la Música', 92.0, 112.0, 364.0, 374.0, 11.7, pave=True)
    # Connect Gran Panteón East (25.5, 324, 11.7) -> North Station (76.5, 345, 11.7)
    winding_alley(
        mesh, inst_col, archetypes, 'Paseo de la Música',
        [(25.5, 324.0, 11.7), (50.0, 316.0, 12.0), (76.5, 345.0, 11.7)],
        base_width=4.8, bump_amp=0.28, bump_cycles=3.0, wobble_amp=2.0, houses=True, house_every=4,
        lantern_color='amber', seed_offset=21,
        event_spec={
            'id': 'evt-musica-lane', 'title': 'Paseo de la Música · 마리아치 행진',
            'detail': '트럼펫과 기타의 화음이 울리며 밤하늘에 불꽃이 피어납니다!',
            'effect': 'concert_finale', 'notes': [293.66, 369.99, 440.0, 587.33, 739.99],
        },
    )
    # Connect East Sky Meeting Terrace (188, 231.5, 8.1) -> North-East Barrio (138, 372, 11.7) sweeping out to X=+228!
    winding_alley(
        mesh, inst_col, archetypes, 'Camino de las Linternas',
        [(188.0, 231.5, 8.1), (224.0, 278.0, 9.6), (218.0, 336.0, 11.0), (140.0, 376.0, 11.7)],
        base_width=4.8, bump_amp=0.36, bump_cycles=5.0, wobble_amp=2.8, houses=True, house_every=3,
        lantern_color='peach', seed_offset=22,
        event_spec={
            'id': 'evt-linternas-ne', 'title': 'Camino de las Linternas · 동북부 등불 절벽길',
            'detail': '수십 개의 주황빛 풍등이 절벽 너머로 환상적인 물결을 이룹니다!',
            'effect': 'lanterns',
        },
    )

    # FAR-NORTH SUMMIT: Mirador de las Estrellas (X: -36..+36, Y: 454..490, Z: 18.9) — True 500m North!
    deck(mesh, 'Mirador de las Estrellas', -36.0, 36.0, 454.0, 490.0, 18.9, pave=True)
    rail(mesh, -36.0, 490.0, 36.0, 490.0, 18.9, lamp_color='fuchsia')
    for side in (-1, 1):
        rail(mesh, side * 36.0, 454.0, side * 36.0, 465.0, 18.9, lamp_color='aqua')
        rail(mesh, side * 36.0, 475.0, side * 36.0, 490.0, 18.9, lamp_color='aqua')
    aqueduct(mesh, -34, 472, 34, 472, 18.4, -20, 8.0, 6, ('basalt', 'indigo', 'gold'), glow_trim='fuchsia')
    # Grand Starlight Wishing Archway & Panoramic Benches!
    arch(mesh, frame(0, 482, 0), 0, 18.9 + 1.2, 8.5, 7.2, 0.75, 1.5, 'indigo', segs=16)
    arch(mesh, frame(0, 481.2, 0), 0, 18.9 + 1.2, 8.5, 7.2, 0.18, 0.22, 'neon-gold', segs=16)
    arch(mesh, frame(0, 481.2, 0), 0, 18.9 + 1.2, 7.8, 6.5, 0.16, 0.20, 'fuchsia', segs=16)
    sign(collection, materials, 'MIRADOR DE LAS ESTRELLAS', 0, 481.0, 18.9 + 9.3, 0.72, 'cream')
    for bx in (-22.0, -10.0, 10.0, 22.0):
        place_bench(inst_col, mesh.layout, archetypes, f'summit-b-{int(bx+30)}', 'Starlight Summit Bench',
                    bx, 485.0, 18.9, 0.0, 'Sit & Gaze Over the 4x City')
    mesh.layout.add_spot(
        'starlight-summit', 'Mirador de las Estrellas',
        '별빛 정상 전망대 · 4배 확장 도시 파노라마 & 케이블카 종점',
        0.0, 474.0, 18.9, 9.0, 'shrine', 'Launch Grand Starlight Fireworks Finale', False, 'concert_finale',
    )

    # Twin Far-North Bumpy Panoramic Climbing Loops connecting NW & NE Barrios up to Mirador de las Estrellas!
    # West climb reaches X = -224, Y = 435!
    winding_alley(
        mesh, inst_col, archetypes, 'Arco de las Estrellas Oeste',
        [(-111.5, 354.0, 11.7), (-186.0, 386.0, 13.8), (-216.0, 434.0, 15.8), (-125.0, 466.0, 17.6), (-35.5, 470.0, 18.9)],
        base_width=4.8, bump_amp=0.38, bump_cycles=5.5, wobble_amp=2.8, houses=True, house_every=3,
        lantern_color='fuchsia', seed_offset=23,
        event_spec={
            'id': 'evt-north-west-ridge', 'title': 'Arco de las Estrellas · 서북부 별빛 능선',
            'detail': '밤하늘의 오로라와 꽃잎 폭포가 정상으로 향하는 길을 비춥니다!',
            'effect': 'alebrije_swoop',
        },
    )
    # East climb reaches X = +216, Y = 442!
    winding_alley(
        mesh, inst_col, archetypes, 'Arco de las Estrellas Este',
        [(139.5, 396.0, 11.7), (206.0, 424.0, 14.2), (168.0, 464.0, 16.8), (96.0, 474.0, 18.0), (35.5, 470.0, 18.9)],
        base_width=4.8, bump_amp=0.38, bump_cycles=5.5, wobble_amp=2.8, houses=True, house_every=3,
        lantern_color='aqua', seed_offset=24,
        event_spec={
            'id': 'evt-north-east-ridge', 'title': 'Arco de las Estrellas · 동북부 별빛 능선',
            'detail': '환상의 나라 파노라마 위로 축제의 대불꽃이 터져 오릅니다!',
            'effect': 'firework_festive',
        },
    )

    # Crown Overlook West Cable Car Hub Platform (x: -30..-19, y: 154..162, z: 8.1)
    deck(mesh, 'Teleférico Corona', -30.0, -18.8, 154.0, 162.0, 8.1, pave=True)
    rail(mesh, -30.0, 154.0, -19.0, 154.0, 8.1, lamp_color='aqua')
    rail(mesh, -30.0, 162.0, -19.0, 162.0, 8.1, lamp_color='aqua')
    rail(mesh, -30.0, 154.0, -30.0, 162.0, 8.1, lamp_color='fuchsia')
    sign(collection, materials, 'TELEFERICO', -24.5, 161.6, 8.1 + 4.4, 0.45, 'aqua')
    place_bench(inst_col, mesh.layout, archetypes, 'cable-hub-b', 'Teleférico Waiting Bench', -26.5, 155.5, 8.1, pi, 'Sit & Watch Cable Cars')


# ==============================================================================
# ELEVATED COCO SKY-TROLLEY VIADUCT LOOP & SKY CABLE CAR (TELEFÉRICO) NETWORK
# ==============================================================================

def build_transit_network(mesh, collection, materials):
    """
    Builds the monumental Elevated Coco Trolley Viaduct Loop (with giant multi-tier iron arch
    bridges inspired by Image 4!) AND Twin Suspended Sky Cable Car (Teleférico) lines!
    Exports exact sampled 3D spline paths & boarding stations into layout.transit for Three.js!
    """
    # 1. CLOSED ELEVATED TROLLEY LOOP (~1,180m soaring around ALL 4 quadrants!)
    # Passes straight N-S through Estación Central (122, 122, 2.7), sweeps across a soaring
    # multi-tier iron arch bridge RIGHT OVER the Marigold Bridge vista at (0, 14, 18.5)!!
    trolley_ctrl = [
        (122.0, 96.0, 2.7),     # Entering south end of Estación Central
        (122.0, 122.0, 2.7),    # Station 1: Estación Central (Grand Central Station!)
        (122.0, 152.0, 2.7),    # Exiting north end of Estación Central
        (168.0, 178.0, 6.2),    # Sweeping east over lower roofs
        (202.0, 218.0, 8.1),    # Station 4: Estación Mirador Este
        (195.0, 295.0, 15.8),   # Climbing eastern canyon viaduct
        (135.0, 345.0, 12.6),
        (92.0, 345.0, 11.7),    # Station 3: Estación Panteón Norte
        (36.0, 385.0, 19.5),    # Soaring above Gran Panteón & Mausoleum!
        (-65.0, 398.0, 22.0),   # High NW vista over Artist Barrio
        (-155.0, 310.0, 19.5),
        (-168.0, 200.0, 11.5),
        (-150.0, 122.0, 2.7),   # Station 2: Estación Mercado Oeste
        (-138.0, 58.0, 10.5),   # Rising toward the iconic South Iron Arch Sky-Bridge!
        (-68.0, 16.0, 17.2),
        (0.0, 12.0, 19.2),      # ICONIC GIANT ARCH BRIDGE RIGHT OVER MARIGOLD BRIDGE (Image 4!)
        (68.0, 20.0, 16.0),
        (116.0, 54.0, 7.2),
    ]
    smooth = catmull_rom(trolley_ctrl, samples_per_seg=12, closed=True)
    pts = resample_polyline(smooth, spacing=6.5, closed=True)
    n = len(pts)

    # Build continuous 3D elevated viaduct girder, twin glowing rails, giant arch spans & fairy lights!
    for i in range(n):
        a = pts[i]
        b = pts[(i + 1) % n]
        dx, dy, dz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
        seg_len = sqrt(dx * dx + dy * dy)
        if seg_len < 0.1:
            continue
        ang = atan2(dy, dx)
        nx, ny = -dy / seg_len, dx / seg_len
        mx, my, mz = (a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5

        # Skip building heavy viaduct girder inside Grand Central Station track bed (already has rails!)
        in_central = (116 < mx < 128 and 96 < my < 148)
        if not in_central:
            # Viaduct deck girder prism
            hw = 2.15
            mesh.box(mx, my, mz - 0.34, seg_len + 0.35, hw * 2, 0.52, 'iron', ang)
            # Twin steel/gold tram rails
            for side in (-1, 1):
                mesh.box(mx + nx * side * 0.85, my + ny * side * 0.85, mz - 0.04, seg_len + 0.2, 0.12, 0.12, 'gold', ang)
                # Glowing trackside fairy-light ribbon!
                mesh.box(mx + nx * side * hw, my + ny * side * hw, mz - 0.12, seg_len + 0.2, 0.10, 0.14,
                         'neon-gold' if i % 2 == 0 else 'fuchsia', ang)
            # Dramatic soaring iron arch piers every 5 segments — NEVER drop a pier on the Marigold Bridge or Plaza!
            over_marigold = (abs(mx) < 15.0 and -15.0 < my < 55.0)
            over_plaza = (abs(mx) < 42.0 and 55.0 <= my < 170.0)
            over_panteon = (abs(mx) < 30.0 and 290.0 < my < 355.0)
            if i % 5 == 0 and mz > 3.5 and not (over_marigold or over_plaza or over_panteon):
                pier_h = mz + 20.0
                mesh.box(mx, my, (mz - 0.6 - 20.0) * 0.5, 1.35, 3.2, pier_h, 'iron', ang)
                mesh.box(mx, my, mz - 1.2, 1.85, 3.8, 0.45, 'bronze', ang)
                # Decorative double iron arch bracing underneath high bridge spans!
                if mz > 12.0:
                    arch(mesh, frame(mx, my, ang), 0, mz - 9.5, 13.5, 8.4, 0.72, 2.2, 'iron', segs=10)
                    arch(mesh, frame(mx, my, ang), 0, mz - 9.5, 13.0, 7.9, 0.14, 0.22, 'amber', segs=10)

    # Iconic Wide-Span Double-Tier Iron Arch Bridge soaring cleanly OVER the Marigold Bridge (Image 4!)
    for side in (-1, 1):
        mesh.box(side * 16.5, 12.0, -0.5, 2.2, 4.2, 39.0, 'iron')
        mesh.box(side * 16.5, 12.0, 18.8, 2.8, 4.8, 0.8, 'gold')
    arch(mesh, frame(0.0, 12.0, 0.0), 0, 5.2, 15.6, 13.5, 0.95, 3.8, 'iron', segs=18)
    arch(mesh, frame(0.0, 12.0, 0.0), 0, 5.2, 14.7, 12.6, 0.20, 4.0, 'neon-gold', segs=18)
    arch(mesh, frame(0.0, 12.0, 0.0), 0, 1.2, 16.0, 11.2, 0.55, 3.4, 'bronze', segs=16)

    # Find exact spline index for each of the 4 Trolley Stations
    station_defs = [
        ('central', 'Estación Central (중앙역)', 122.0, 122.0, 2.7, 114.5, 122.0, 2.7),
        ('east', 'Estación Mirador Este (동쪽 전망역)', 202.0, 218.0, 8.1, 196.0, 214.0, 8.1),
        ('north', 'Estación Panteón Norte (북쪽 성소역)', 92.0, 345.0, 11.7, 84.0, 345.0, 11.7),
        ('west', 'Estación Mercado Oeste (서쪽 시장역)', -150.0, 122.0, 2.7, -144.5, 122.0, 2.7),
    ]
    stations_out = []
    for sid, sname, tx, ty, tz, px, py, pz in station_defs:
        best_i = min(range(n), key=lambda k: (pts[k][0] - tx) ** 2 + (pts[k][1] - ty) ** 2)
        stations_out.append({
            'id': sid,
            'name': sname,
            't': round(best_i / n, 5),
            'track': [round(tx, 2), round(ty, 2), round(tz, 2)],
            'platform': [round(px, 2), round(py, 2), round(pz, 2)],
        })

    mesh.layout.transit['trolley'] = {
        'points': [[round(p[0], 2), round(p[1], 2), round(p[2], 2)] for p in pts],
        'stations': stations_out,
    }

    # 2. TWIN RIDEABLE SKY CABLE CAR (TELEFÉRICO) LINES!
    cable_lines = [
        {
            'id': 'teleferico-norte',
            'name': 'Teleférico de las Estrellas (정상 케이블카)',
            'start': {'name': 'Crown Hub (크라운 승강장)', 'pos': [-24.0, 158.0, 8.1], 'platform': [-24.0, 158.0, 8.1]},
            'end': {'name': 'Mirador de las Estrellas (별빛 정상)', 'pos': [0.0, 464.0, 18.9], 'platform': [0.0, 464.0, 18.9]},
            'cable_pts': [
                (-24.0, 158.0, 14.5), (-18.0, 235.0, 26.5), (-12.0, 310.0, 36.0),
                (-6.0, 388.0, 32.0), (0.0, 464.0, 25.0),
            ],
            'pylons': [(-24.0, 158.0, 8.1, 15.2), (-12.0, 310.0, -20.0, 36.8), (0.0, 464.0, 18.9, 25.8)],
            'color': 'fuchsia',
        },
        {
            'id': 'teleferico-este',
            'name': 'Teleférico de la Estación (중앙역 횡단 케이블카)',
            'start': {'name': 'Crown Hub (크라운 승강장)', 'pos': [-24.0, 158.0, 8.1], 'platform': [-24.0, 158.0, 8.1]},
            'end': {'name': 'Sala Mirador (스카이 회의실 승강장)', 'pos': [166.0, 182.0, 8.1], 'platform': [166.0, 182.0, 8.1]},
            'cable_pts': [
                (-24.0, 158.0, 14.5), (36.0, 166.0, 28.0), (98.0, 174.0, 34.0), (166.0, 182.0, 14.5),
            ],
            'pylons': [(98.0, 174.0, -20.0, 34.8), (166.0, 182.0, 8.1, 15.2)],
            'color': 'aqua',
        },
    ]

    for line in cable_lines:
        # Build soaring iron pylons with glowing beacons
        for px, py, z_base, z_top in line['pylons']:
            h = z_top - z_base
            mesh.box(px, py, z_base + h * 0.5, 1.1, 1.1, h, 'iron')
            mesh.box(px, py, z_top, 4.4, 0.75, 0.55, 'bronze')
            for side in (-1.9, 1.9):
                mesh.gem(px + side, py, z_top + 0.5, 0.25, 0.25, 0.25, line['color'], 6, 3)
        # Build glowing suspended twin overhead cables
        c_smooth = resample_polyline(catmull_rom(line['cable_pts'], samples_per_seg=8, closed=False), spacing=12.0)
        for a, b in zip(c_smooth, c_smooth[1:]):
            dx, dy, dz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
            seg_len = sqrt(dx * dx + dy * dy + dz * dz)
            ang = atan2(dy, dx)
            mx, my, mz = (a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5
            mesh.box(mx, my, mz, seg_len + 0.2, 0.14, 0.14, 'gold', ang)
            mesh.box(mx, my, mz + 0.25, 0.22, 0.22, 0.22, line['color'], ang)
        mesh.layout.transit['cablecars'].append({
            'id': line['id'],
            'name': line['name'],
            'start': line['start'],
            'end': line['end'],
            'points': [[round(p[0], 2), round(p[1], 2), round(p[2], 2)] for p in c_smooth],
            'color': line['color'],
        })


# ==============================================================================
# ULTRA-DENSE COCO VERTICAL SKYLINE AMPHITHEATER (Images 1, 2, 3, 9, 10!)
# ==============================================================================

def _build_clearance_footprints(layout):
    """Collects 2D bounding boxes of every walkable surface & transit path so dense towers never clip walkways."""
    rects = []
    for w in layout.walks:
        rects.append((w[1], w[2], w[3], w[4]))
    for q in layout.quads:
        xs = (q[1], q[3], q[5], q[7])
        ys = (q[2], q[4], q[6], q[8])
        rects.append((min(xs), max(xs), min(ys), max(ys)))
    if layout.transit.get('trolley'):
        for px, py, _ in layout.transit['trolley']['points']:
            rects.append((px - 3.5, px + 3.5, py - 3.5, py + 3.5))
    return rects


def _is_clear(rects, x, y, pad):
    for x0, x1, y0, y1 in rects:
        if x0 - pad <= x <= x1 + pad and y0 - pad <= y <= y1 + pad:
            return False
    return True


def build_dense_coco_skyline(mesh, inst_col, archetypes):
    """
    Surrounds AND densely packs the ENTIRE 4x city with ~450 instanced Coco vertical spires &
    barrio clusters (soaring 25m to 220m high!) with ZERO collisions against any walkway or building!
    """
    spires = archetypes.spires
    clusters = archetypes.clusters
    rects = _build_clearance_footprints(mesh.layout)
    placed = []

    def add_spire(x, y, z, scale_xy, scale_z, rot, idx):
        db = spires[idx % len(spires)]
        spawn_instance(inst_col, db, f'CocoSpire_{len(placed):03d}', (x, y, z), rot, (scale_xy, scale_xy, scale_z))
        placed.append((x, y, z + 60.0 * scale_z))

    def add_cluster(x, y, z, scale_xy, scale_z, rot, idx):
        db = clusters[idx % len(clusters)]
        spawn_instance(inst_col, db, f'CocoCluster_{len(placed):03d}', (x, y, z), rot, (scale_xy, scale_xy, scale_z))
        placed.append((x, y, z + 30.0 * scale_z))

    # 1. Iconic foreground flanking towers framing the Marigold Bridge entrance (Image 2 & 3!)
    fg_spots = [
        (-42, 12, -20, 0.95, 1.12), (-72, 22, -20, 1.10, 1.32), (-106, 10, -20, 1.25, 1.48),
        (-146, 24, -20, 1.22, 1.55), (-190, 38, -20, 1.32, 1.72), (-234, 56, -20, 1.38, 1.85),
        (42, 14, -20, 0.95, 1.15), (74, 22, -20, 1.12, 1.36), (110, 12, -20, 1.24, 1.50),
        (152, 26, -20, 1.22, 1.58), (196, 42, -20, 1.34, 1.75), (238, 60, -20, 1.38, 1.88),
        (-54, -24, -20, 1.15, 1.28), (56, -26, -20, 1.15, 1.32),
        (-118, -28, -20, 1.30, 1.55), (122, -28, -20, 1.30, 1.55),
    ]
    for k, (x, y, z, sxy, sz) in enumerate(fg_spots):
        if _is_clear(rects, x, y, 10.5):
            add_spire(x, y, z, sxy, sz, k * 0.72, k)
            rects.append((x - 13, x + 13, y - 13, y + 13))

    # 2. Automatic Collision-Safe ULTRA-DENSE Inner City Packing!
    # First pass: pack soaring mid-rise Coco spires in every open canyon > 15m from walks!
    for gy in range(28, 496, 22):
        for gx in range(-248, 252, 22):
            x = gx + RNG.uniform(-5.5, 5.5)
            y = gy + RNG.uniform(-5.5, 5.5)
            # Keep central visual corridor over Marigold Bridge & Plaza sky clear for vistas
            if abs(x) < 28 and y < 175:
                continue
            if _is_clear(rects, x, y, 14.0):
                sxy = RNG.uniform(0.76, 1.08)
                sz = RNG.uniform(0.95, 1.55) + (y / 480.0) * 0.35
                add_spire(x, y, -20, sxy, sz, RNG.uniform(0, 2 * pi), len(placed))
                rects.append((x - 11.5 * sxy, x + 11.5 * sxy, y - 11.5 * sxy, y + 11.5 * sxy))

    # Second pass: pack cozy stacked Barrio Clusters in smaller 8.5m pockets right beside alleys!
    for gy in range(32, 492, 15):
        for gx in range(-246, 250, 15):
            x = gx + RNG.uniform(-3.2, 3.2)
            y = gy + RNG.uniform(-3.2, 3.2)
            if abs(x) < 22 and y < 170:
                continue
            if _is_clear(rects, x, y, 8.2):
                sxy = RNG.uniform(0.75, 1.05)
                sz = RNG.uniform(0.75, 1.25)
                add_cluster(x, y, -20, sxy, sz, RNG.uniform(0, 2 * pi), len(placed))
                rects.append((x - 6.8 * sxy, x + 6.8 * sxy, y - 6.8 * sxy, y + 6.8 * sxy))

    # 3. Massive 360-degree Outer Amphitheater with Organic Mountain-Peak Silhouettes (Images 1, 2, 3!)
    for row_y in range(36, 524, 34):
        for side in (-1, 1):
            x = side * (272 + RNG.uniform(-10, 16))
            y = row_y + RNG.uniform(-9, 9)
            peak = 1.0 + 0.45 * sin(row_y * 0.032 + side) ** 2
            add_spire(x, y, -20, RNG.uniform(1.15, 1.48), RNG.uniform(1.25, 1.75) * peak, RNG.uniform(0, 2 * pi), len(placed))
    for row_y in range(-10, 590, 42):
        for side in (-1, 1):
            x = side * (330 + RNG.uniform(-14, 28))
            y = row_y + RNG.uniform(-12, 12)
            peak = 1.15 + 0.55 * cos(row_y * 0.025 - side) ** 2
            add_spire(x, y, -20, RNG.uniform(1.35, 1.75), RNG.uniform(1.55, 2.25) * peak, RNG.uniform(0, 2 * pi), len(placed))
    for row_i, ry in enumerate((518, 565, 620)):
        for rx in range(-325, 335, 38):
            x = rx + RNG.uniform(-10, 10)
            y = ry + RNG.uniform(-10, 10)
            peak = 1.0 + 0.5 * sin(rx * 0.022 + row_i) ** 2
            sxy = RNG.uniform(1.22, 1.65) + row_i * 0.14
            sz = (RNG.uniform(1.45, 2.05) + row_i * 0.30) * peak
            add_spire(x, y, -20, sxy, sz, RNG.uniform(0, 2 * pi), len(placed))

    # 4. Soaring High-Altitude Sky-Bridges crisscrossing between towering spires (Image 2!)
    sky_bridges = [
        ((-268, 125), (-182, 38), 52.0),
        ((268, 125), (192, 42), 54.0),
        ((-268, 275), (-188, 275), 62.0),
        ((268, 275), (188, 275), 64.0),
        ((-155, 315), (-55, 255), 58.0),
        ((158, 315), (55, 258), 60.0),
        ((-220, 518), (-85, 518), 76.0),
        ((85, 518), (220, 518), 78.0),
        ((-120, 565), (120, 565), 98.0),
        ((-270, 390), (-150, 390), 68.0),
        ((150, 390), (270, 390), 70.0),
    ]
    for (x0, y0), (x1, y1), hz in sky_bridges:
        aqueduct(mesh, x0, y0, x1, y1, hz, hz - 14.0, 3.6, 5, ('iron', 'bronze', 'indigo'), glow_trim='fuchsia')


# ==============================================================================
# LIVELY COCO SKELETON NPCS & COMPREHENSIVE PATH EVENTS ON EVERY WALK!
# ==============================================================================

def populate_npcs_and_path_events(layout):
    """
    Populates ~65 animated Coco skeleton NPCs across the ENTIRE 4x city (strolling bridges,
    plazas, cafés, supermarkets, meeting rooms, Grand Central Station, cemetery, alleys,
    fiesta stage!) AND guarantees EVERY core street & path has a rich discoverable event!
    """
    # 1. Core Street & Landmark Path Events (so EVERY path a user walks has fun surprises!)
    core_events = [
        ('evt-marigold-bridge', 'Puente de Flores · 마리골드 꽃잎의 다리',
         '황금빛 마리골드 꽃잎이 발걸음을 따라 환상적으로 흩날립니다!',
         0.0, 14.0, 0.0, 9.0, 'petal_whirl', [293.66, 369.99, 440.0, 587.33]),
        ('evt-arrival-gate', 'Puerta de Llegada · 환상의 나라 입성!',
         '죽은 자들의 땅에 오신 것을 환영합니다! 입국 검문소 건물 안에도 들어가 보세요.',
         0.0, 44.0, 0.0, 7.5, 'firework_warm', [329.63, 415.30, 493.88, 659.25]),
        ('evt-lantern-street', 'Calle de las Luces · 등불 골목의 속삭임',
         '양옆의 모든 알록달록한 상점과 집 안으로 직접 걸어 들어갈 수 있어요!',
         0.0, 62.0, 0.9, 6.5, 'lanterns', None),
        ('evt-plaza-ofrenda', 'Plaza de los Recuerdos · 추억의 오프렌다',
         '마리아치 악단의 세레나데와 함께 하늘로 황금 풍등이 떠오릅니다!',
         0.0, 74.5, 0.9, 6.8, 'guitar_serenade', [293.66, 369.99, 440.0, 587.33]),
        ('evt-alebrije-plaza', 'Pepita Alebrije · 수호 정령 알레브리헤',
         '찬란한 네온 날개의 알레브리헤가 광장 위로 환상의 불꽃을 수놓습니다!',
         9.2, 81.0, 0.9, 5.5, 'alebrije_swoop', [392.0, 493.88, 587.33, 783.99]),
        ('evt-belfry-walk', 'Paseo del Campanario · 종탑 산책로',
         '추억의 궁전 안으로 들어가 벽화를 감상하고 벤치에서 야경을 즐겨보세요!',
         0.0, 98.0, 2.7, 7.0, 'firework_festive', [440.0, 554.37, 659.25]),
        ('evt-lantern-quarter', 'Barrio de las Luces · 랜턴 지구 축제',
         '파펠 피카도 깃발 아래 다채로운 색종이 꽃가루와 불빛이 춤춥니다!',
         0.0, 126.0, 5.4, 8.0, 'confetti_swirl', None),
        ('evt-crown-overlook', 'Mirador de la Corona · 왕관 전망대',
         '서쪽 끝에서 스카이 케이블카(Teleférico)를 타고 별빛 정상과 중앙역 위로 날아보세요!',
         0.0, 157.0, 8.1, 7.5, 'firework_festive', [261.63, 329.63, 392.0, 523.25]),
        ('evt-lower-west', 'Ciudad Baja Oeste · 아래 도시 서쪽 회랑',
         '울퉁불퉁한 꿈의 골목(Callejón de los Sueños)을 따라 서쪽 카페와 마트로 떠나보세요!',
         -59.0, 73.0, LOWER_CITY, 7.5, 'lanterns', None),
        ('evt-lower-east', 'Ciudad Baja Este · 아래 도시 동쪽 회랑',
         '바로 앞에 코코 슈퍼마켓과 대회의실(Casa del Consejo), 그리고 중앙역이 있어요!',
         59.0, 58.0, LOWER_CITY, 7.5, 'firework_warm', None),
        ('evt-hillside-climb', 'Escalinata de la Ladera · 언덕 테라스 계단',
         '언덕 위 모든 층의 집들이 열려 있어요! 올라갈수록 환상적인 코코 마천루가 펼쳐집니다!',
         51.5, 46.0, -0.9, 6.5, 'lanterns', None),
    ]
    for rec in core_events:
        layout.add_event(*rec)

    # 2. Lively Coco Skeleton NPCs (~62 colorful characters across ALL districts!)
    # Format: (id, name, role, coat_color, hat, prop, path_pts[(x,y,z),...], floor, lines, speed)
    npc_defs = [
        # Marigold Bridge & Arrival Gate
        ('npc-hector', 'Héctor', '길잡이 음악가', '#8e44ad', 'sombrero', 'guitar',
         [(1.8, 8.0, 0.0), (1.8, 28.0, 0.0), (-1.8, 28.0, 0.0), (-1.8, 8.0, 0.0)], 0.0,
         ['¡Hola amigo! 마리골드 다리를 건너 환상의 도시에 온 걸 환영해!',
          '저 위 거대한 철교를 지나가는 빨간 트램 보이지? 중앙역에서 직접 탈 수 있어!']),
        ('npc-customs', 'Oficial Mateo', '입국 안내원', '#2d8a8e', 'cap', 'clipboard',
         [(-3.5, 42.5, 0.0), (3.5, 42.5, 0.0)], 0.0,
         ['어서 오세요! 양쪽 입국 검문소 건물 안에도 자유롭게 들어가실 수 있습니다.',
          '도시가 4배로 넓어져서 카페, 슈퍼마켓, 회의실, 케이블카까지 다 생겼답니다!']),
        ('npc-bridge-dancer', 'Camila', '꽃잎 무용수', '#e84393', 'crown', 'marigold',
         [(-2.2, 39.5, 0.0), (2.2, 47.0, 0.0), (-2.2, 47.0, 0.0)], 0.0,
         ['마리골드 꽃잎이 오늘따라 유난히 반짝이지 않나요?']),

        # Lantern Street & Plaza of Memories
        ('npc-mariachi-1', 'Don Miguel', '마리아치 기타리스트', '#c0392b', 'sombrero', 'guitar',
         [(-4.5, 73.5, 0.9)], 0.9,
         ['♪ Remember Me~ 광장에서 울려 퍼지는 기타 선율을 들어보세요!',
          'E 키를 눌러 주변의 카페와 골목 이벤트도 즐겨보세요!'], 0.0),
        ('npc-mariachi-2', 'Señora Elena', '마리아치 가수', '#d63078', 'crown', 'marigold',
         [(4.5, 73.5, 0.9)], 0.9,
         ['모든 집과 상점 문이 활짝 열려 있어요! 안쪽의 가족 오프렌다도 구경해 보세요!'], 0.0),
        ('npc-plaza-walker-1', 'Diego', '광장 산책객', '#2980b9', 'fedora', 'none',
         [(-11.0, 72.0, 0.9), (11.0, 72.0, 0.9), (11.0, 88.0, 0.9), (-11.0, 88.0, 0.9)], 0.9,
         ['광장 벤치에 앉아 알레브리헤와 밤하늘을 바라보면 정말 환상의 나라 같아요.']),
        ('npc-plaza-walker-2', 'Sofía', '꽃장수', '#f39c12', 'crown', 'marigold',
         [(-4.2, 57.5, 0.9), (-4.2, 68.0, 0.9), (4.2, 68.0, 0.9), (4.2, 57.5, 0.9)], 0.9,
         ['갓 꺾은 메리골드 꽃다발이에요! 이 거리의 상점들도 다 들어가 보실 수 있어요.']),
        ('npc-alebrije-guide', 'Lucía', '알레브리헤 연구가', '#00b894', 'crown', 'clipboard',
         [(6.2, 85.0, 0.9), (12.2, 85.0, 0.9)], 0.9,
         ['하늘 위를 나는 네온 알레브리헤들을 보셨나요? 수정 동굴(Cenote)에도 꼭 가보세요!']),

        # Belfry Walk, Palacio & Lantern Quarter & Crown Overlook
        ('npc-palacio-host', 'Maestro Julio', '궁전 큐레이터', '#9b59b6', 'tophat', 'none',
         [(-3.0, 104.5, 2.7), (3.0, 104.5, 2.7)], 2.7,
         ['Palacio de los Recuerdos 내부에 오신 것을 환영합니다! 안쪽 벤치에서 쉬어가세요.']),
        ('npc-belfry-stroll', 'Rosa', '야경 사진가', '#e67e22', 'fedora', 'none',
         [(-22.0, 98.0, 2.7), (22.0, 98.0, 2.7)], 2.7,
         ['종탑 산책로에서 보는 코코 야경이 최고예요! 동쪽으로 가면 중앙 기차역이 나옵니다.']),
        ('npc-lq-merchant', 'Carlos', '랜턴 장인', '#16a085', 'sombrero', 'lantern',
         [(-12.0, 118.0, 5.4), (12.0, 118.0, 5.4), (12.0, 134.0, 5.4), (-12.0, 134.0, 5.4)], 5.4,
         ['지붕마다 반짝이는 요정 불빛은 우리 도시의 자랑이죠!']),
        ('npc-crown-guide', 'Estrella', '케이블카 안내원', '#fd79a8', 'cap', 'lantern',
         [(-18.0, 158.0, 8.1), (-24.0, 158.0, 8.1)], 8.1,
         ['바로 여기 서쪽 승강장에서 스카이 케이블카(Teleférico)를 탈 수 있어요!',
          '별빛 정상(Mirador de las Estrellas)과 스카이 회의실까지 한 번에 날아갑니다!']),

        # Grand Central Trolley Station (Estación Central — Images 5, 6, 7!)
        ('npc-conductor', 'Jefe Ramón', '중앙역 기관사', '#c0392b', 'cap', 'lantern',
         [(114.5, 112.0, 2.7), (114.5, 132.0, 2.7)], 2.7,
         ['¡Todos a bordo! 플랫폼에서 E 키를 누르면 빨간 코코 트램에 탑승할 수 있습니다!',
          '도시 4개 구역 전체와 마리골드 다리 위 거대한 철교를 한 바퀴 순환합니다!']),
        ('npc-station-commuter-1', 'Valeria', '중앙역 승객', '#e84393', 'crown', 'coffee',
         [(106.0, 108.0, 2.7), (106.0, 136.0, 2.7), (114.0, 136.0, 2.7), (114.0, 108.0, 2.7)], 2.7,
         ['체크무늬 대리석 로비와 보랏빛 유리 돔 천장이 정말 영화 속 같아요!']),
        ('npc-station-commuter-2', 'Javier', '트램 여행객', '#3498db', 'fedora', 'briefcase',
         [(130.0, 108.0, 2.7), (130.0, 136.0, 2.7)], 2.7,
         ['동쪽 플랫폼 벤치에 앉아 트램이 들어오는 풍경을 구경하는 걸 좋아해요.']),
        ('npc-station-commuter-3', 'Marisol', '역전 바이올리니스트', '#f1c40f', 'crown', 'guitar',
         [(110.0, 122.0, 2.7)], 2.7,
         ['중앙역 시계다리 아래서 울리는 음악은 언제 들어도 황홀해요!'], 0.0),

        # Supermarkets (Grand Supermarket & West Mercado Express)
        ('npc-super-cashier', 'Doña Carmen', '슈퍼마켓 점장', '#27ae60', 'crown', 'none',
         [(84.0, 58.0, LOWER_CITY), (89.0, 58.0, LOWER_CITY)], LOWER_CITY,
         ['Supermercado Cempasúchil에 어서 오세요! 갓 구운 판 데 무에르토와 신선한 과일이 가득해요!']),
        ('npc-super-shopper-1', 'Pedro', '장보는 시민', '#e67e22', 'sombrero', 'marigold',
         [(81.0, 59.0, LOWER_CITY), (81.0, 66.0, LOWER_CITY), (86.5, 66.0, LOWER_CITY), (86.5, 59.0, LOWER_CITY)], LOWER_CITY,
         ['오프렌다에 올릴 마리골드 꽃과 촛불을 고르고 있어요! 통로가 넓어서 쇼핑하기 좋네요.']),
        ('npc-west-super-clerk', 'Isabel', '서쪽 마트 점원', '#1abc9c', 'cap', 'none',
         [(-152.0, 158.0, LOWER_CITY), (-147.0, 158.0, LOWER_CITY)], LOWER_CITY,
         ['서쪽 지구 Mercado Express입니다! 바로 옆에 서쪽 트램역도 있어요.']),

        # Meeting & Conference Centers (Casa del Consejo & Sala Mirador)
        ('npc-meeting-host', 'Arquitecto Luis', '도시계획 회의 진행자', '#5f27cd', 'fedora', 'briefcase',
         [(154.0, 61.0, LOWER_CITY), (154.0, 62.5, LOWER_CITY)], LOWER_CITY,
         ['Casa del Consejo 대회의실에 오신 걸 환영합니다! 회의 테이블 의자에 앉아 보세요.',
          'E 키로 대형 프레젠테이션 스크린 슬라이드를 넘기며 음성 채팅 회의도 가능해요!'], 0.4),
        ('npc-meeting-member', 'Directora Ana', '축제 총감독', '#ff6b81', 'crown', 'clipboard',
         [(149.5, 64.0, LOWER_CITY)], LOWER_CITY,
         ['오늘 안건은 4배 확장된 도시의 불꽃놀이와 트램 배차 간격입니다!'], 0.0),
        ('npc-sky-meeting-host', 'Maestro Víctor', '스카이 회의실 호스트', '#00cec9', 'tophat', 'briefcase',
         [(186.0, 179.0, 8.1)], 8.1,
         ['전망 좋은 Sala Mirador 스카이 회의실입니다! 바로 밖에서 케이블카도 탈 수 있어요.'], 0.0),

        # All 5 Cafés!
        ('npc-cafe-marigold', 'Barista Frida', '카페 마리골드 바리스타', '#e17055', 'crown', 'coffee',
         [(-48.5, 61.5, 2.7)], 2.7,
         ['Café Marigold에 오신 걸 환영해요! 시나몬 향 가득한 Café de Olla 한 잔 드실래요?'], 0.0),
        ('npc-cafe-estacion', 'Barista Tomás', '중앙역 카페 바리스타', '#0984e3', 'fedora', 'coffee',
         [(162.0, 123.0, 2.7)], 2.7,
         ['기차 타기 전에 따뜻한 에스프레소 한 잔 어떠세요? 테라스 벤치 전망이 끝내줍니다!'], 0.0),
        ('npc-cafe-abuelita', 'Abuelita Coco', '빵집 할머니', '#fdcb6e', 'crown', 'coffee',
         [(-149.0, 91.0, LOWER_CITY)], LOWER_CITY,
         ['손주야, 잘 왔구나! 따뜻한 판 데 무에르토와 코코아 먹고 벤치에서 푹 쉬다 가렴.'], 0.0),
        ('npc-cafe-mirador', 'Barista Clara', '절벽 전망 카페지기', '#e84393', 'crown', 'coffee',
         [(-198.0, 217.0, 8.1)], 8.1,
         ['서쪽 절벽 끝 Café del Mirador입니다! 저 멀리 반짝이는 코코 타워들이 한눈에 보여요.'], 0.0),
        ('npc-cafe-estrella', 'Barista Gabriel', '별빛 카페 바리스타', '#6c5ce7', 'fedora', 'coffee',
         [(-92.0, 347.0, 11.7)], 11.7,
         ['북쪽 예술가 마을의 Café Estrella예요! 별빛 정상으로 올라가기 전 쉬어가세요.'], 0.0),

        # Candlelit Panteón, Fiesta Stage, Cenote, Summit & Winding Alleys!
        ('npc-panteon-keeper', 'Abuelo Ernesto', '촛불 성소 지킴이', '#f39c12', 'sombrero', 'lantern',
         [(-3.2, 306.0, 11.7), (-3.2, 324.0, 11.7), (3.2, 324.0, 11.7), (3.2, 306.0, 11.7)], 11.7,
         ['수백 개의 촛불이 밤을 밝히는 Gran Panteón입니다. 저 앞 마우솔레움 안으로 들어가 촛불을 밝혀보세요.']),
        ('npc-panteon-visitor', 'Beatriz', '성소 참배객', '#a29bfe', 'crown', 'marigold',
         [(0.0, 333.0, 11.7)], 11.7,
         ['마우솔레움 안의 따뜻한 금빛 촛불을 보면 마음이 편안해져요.'], 0.0),
        ('npc-fiesta-star', 'Cantante Emilio', '피에스타 리드보컬', '#ff4757', 'sombrero', 'guitar',
         [(118.0, 391.0, 11.7), (112.0, 386.0, 11.7), (124.0, 386.0, 11.7)], 11.7,
         ['¡Viva la Música! 북동쪽 피에스타 광장의 라이브 무대에 오신 걸 환영합니다!']),
        ('npc-fiesta-dancer', 'Paloma', '축제 댄서', '#ff6b81', 'crown', 'marigold',
         [(110.0, 380.0, 11.7), (126.0, 380.0, 11.7)], 11.7,
         ['신나는 음악과 불꽃놀이! 이 도시는 매 순간이 축제예요!']),
        ('npc-cenote-explorer', 'Explorador Leo', '수정 동굴 탐험가', '#00d2d3', 'fedora', 'lantern',
         [(-82.0, 158.0, 5.4), (-82.0, 172.0, 5.4)], 5.4,
         ['세노테 수정 동굴의 청록빛 크리스탈을 만지면 신비로운 화음이 울려요!']),
        ('npc-gym-coach', 'Coach Dante', '야외 피트니스 코치', '#2ed573', 'cap', 'none',
         [(53.0, 84.0, 2.7), (59.0, 84.0, 2.7)], 2.7,
         ['뼈가 튼튼해야 오래 춤추죠! Plaza Fit에서 3회 운동하면 축하 불꽃이 터집니다!']),
        ('npc-summit-stargazer', 'Astrónoma Luna', '별빛 천문학자', '#70a1ff', 'tophat', 'lantern',
         [(-16.0, 474.0, 18.9), (16.0, 474.0, 18.9)], 18.9,
         ['별빛 정상(Mirador de las Estrellas)까지 올라오셨군요! 4배로 넓어진 환상의 도시가 발아래 펼쳐집니다!',
          '케이블카를 타고 크라운 전망대로 내려가실 수도 있어요!']),
        ('npc-north-station', 'Conductora Alma', '북쪽역 역무원', '#ff9f43', 'cap', 'lantern',
         [(84.0, 338.0, 11.7), (84.0, 354.0, 11.7)], 11.7,
         ['Estación Norte입니다! 트램이 곧 도착하니 E 키로 탑승해 보세요!']),
        ('npc-west-station', 'Conductor Pablo', '서쪽역 역무원', '#54a0ff', 'cap', 'lantern',
         [(-144.5, 116.0, 2.7), (-144.5, 130.0, 2.7)], 2.7,
         ['서쪽 시장역(Estación Oeste)입니다! 여기서 타면 마리골드 다리 위 거대한 철교를 지나 중앙역으로 갑니다!']),
        ('npc-east-station', 'Conductora Inés', '동쪽역 역무원', '#ff6b81', 'cap', 'lantern',
         [(196.0, 208.0, 8.1), (196.0, 224.0, 8.1)], 8.1,
         ['동쪽 절벽 전망역입니다! 스카이 회의실과 절벽 골목이 바로 옆에 있어요.']),
        # Extra strolling citizens in alleys & plazas
        ('npc-alley-w1', 'Nicolás', '기타 수집가', '#f368e0', 'sombrero', 'guitar',
         [(-55.0, 92.0, 3.8), (-53.0, 108.0, 4.4)], 4.0,
         ['울퉁불퉁한 이 골목의 모든 가게들이 다 열려 있어요!']),
        ('npc-alley-e1', 'Fernanda', '산책하는 화가', '#ff9ff3', 'crown', 'marigold',
         [(76.0, 94.0, 2.8), (94.0, 116.0, 2.8)], 2.8,
         ['색감이 정말 꿈속처럼 아름답지 않나요?']),
        ('npc-lower-stroll-1', 'Andrés', '하층 회랑 여행자', '#48dbfb', 'fedora', 'lantern',
         [(-59.0, 50.0, LOWER_CITY), (-59.0, 145.0, LOWER_CITY)], LOWER_CITY,
         ['서쪽 회랑을 따라 가면 아부엘리타 카페와 서쪽 슈퍼마켓이 나와요!']),
        ('npc-lower-stroll-2', 'Gabriela', '하층 회랑 상인', '#ff6b6b', 'crown', 'marigold',
         [(59.0, 50.0, LOWER_CITY), (59.0, 145.0, LOWER_CITY)], LOWER_CITY,
         ['동쪽 슈퍼마켓과 대회의실, 중앙역까지 걸어갈 수 있어요!']),
        ('npc-panteon-bridge', 'Sebastián', '촛불 순례자', '#feca57', 'sombrero', 'lantern',
         [(0.0, 185.0, 9.2), (0.0, 275.0, 11.0)], 10.0,
         ['이 촛불 언덕길을 넘어가면 영화 속 황금빛 묘지 성소가 펼쳐집니다!']),
        ('npc-artist-stroll', 'Jimena', '벽화 아티스트', '#ff9f43', 'crown', 'none',
         [(-104.0, 330.0, 11.7), (-80.0, 352.0, 11.7)], 11.7,
         ['북서쪽 예술가 마을에서는 모든 골목마다 신나는 이벤트가 숨어 있어요!']),
    ]

    for rec in npc_defs:
        layout.add_npc(*rec)
