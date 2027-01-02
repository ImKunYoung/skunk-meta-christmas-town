"""4x Expanded Coco City World: irregular bumpy alleys, enterable hills, transit viaducts,
dense vertical skyline amphitheater, 55+ benches, 70+ NPCs, and path events everywhere."""
from collections import defaultdict
from math import atan2, cos, pi, sin, sqrt

from coco_geom import (
    CROWN_BRANCH,
    FLIGHT_WIDTH,
    GATE_BRANCH,
    HILL_RISE,
    HILL_RUN,
    HILL_STAIR,
    LOWER_CITY,
    RNG,
    SWITCH_WIDTH,
    aqueduct,
    arch,
    build_fountain,
    build_pergola,
    bunting,
    candle,
    column_plinth,
    deck,
    deck_rails,
    flowers,
    frame,
    lantern,
    mirrored,
    place_arch_column,
    place_bench,
    place_bistro_seat,
    place_corbel,
    place_enterable_house,
    place_gazebo_bench,
    place_pier_plinth,
    polyline_rail,
    rail,
    sign,
    slab,
    spawn_instance,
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
    """Smooth C1 Centripetal Catmull-Rom (alpha=0.5) 3D spline — mathematically guaranteed zero loops/overshoot!"""
    n = len(pts)
    if n < 2:
        return list(pts)

    def _knot(ti, pa, pb):
        d = sqrt((pb[0] - pa[0]) ** 2 + (pb[1] - pa[1]) ** 2 + (pb[2] - pa[2]) ** 2)
        return ti + max(1e-4, d) ** 0.5

    def _lerp(pa, pb, t0, t1, t):
        s = (t - t0) / max(1e-6, t1 - t0)
        return (pa[0] + (pb[0] - pa[0]) * s, pa[1] + (pb[1] - pa[1]) * s, pa[2] + (pb[2] - pa[2]) * s)

    out = []
    segs = n if closed else n - 1
    for i in range(segs):
        if closed:
            p0 = pts[(i - 1) % n]
            p1 = pts[i % n]
            p2 = pts[(i + 1) % n]
            p3 = pts[(i + 2) % n]
        else:
            p1 = pts[i]
            p2 = pts[i + 1]
            p0 = pts[i - 1] if i > 0 else (2 * p1[0] - p2[0], 2 * p1[1] - p2[1], 2 * p1[2] - p2[2])
            p3 = pts[i + 2] if i + 2 < n else (2 * p2[0] - p1[0], 2 * p2[1] - p1[1], 2 * p2[2] - p1[2])
        t0 = 0.0
        t1 = _knot(t0, p0, p1)
        t2 = _knot(t1, p1, p2)
        t3 = _knot(t2, p2, p3)
        for s in range(samples_per_seg):
            t = t1 + (t2 - t1) * (s / samples_per_seg)
            a1 = _lerp(p0, p1, t0, t1, t)
            a2 = _lerp(p1, p2, t1, t2, t)
            a3 = _lerp(p2, p3, t2, t3, t)
            b1 = _lerp(a1, a2, t0, t2, t)
            b2 = _lerp(a2, a3, t1, t3, t)
            out.append(_lerp(b1, b2, t1, t2, t))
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


# Module-level elevated Trolley Loop control points shared by winding_alley() house checks & build_transit_network()
TROLLEY_CTRL = [
    (122.0, 96.0, 2.7),     # Entering south end of Estación Central
    (122.0, 122.0, 2.7),    # Station 1: Estación Central (Grand Central Station!)
    (122.0, 152.0, 2.7),    # Exiting north end of Estación Central
    (132.0, 168.0, 3.2),    # Passing cleanly UNDER Puente de Cristal (z=8.8)
    (164.0, 152.0, 5.4),    # Sweeping south of Mirador del Consejo canyon
    (208.0, 156.0, 7.6),    # Rising cleanly east of Sala Mirador & Mirador del Consejo
    (212.0, 176.0, 8.1),    # Gliding flush outside Mirador del Consejo east edge (x=208)
    (211.5, 206.0, 8.1),    # Level approach to Station 4
    (211.5, 218.0, 8.1),    # Station 4: Estación Mirador Este
    (211.5, 230.0, 8.1),    # Level departure from Station 4
    (210.0, 250.0, 14.4),   # Soaring cleanly OVER Callejón del Reloj (z=8.1)
    (190.0, 294.0, 17.8),   # Soaring cleanly OVER Camino de las Linternas (z=10.0)
    (145.0, 345.0, 13.8),
    (108.0, 345.0, 11.7),   # Level approach into Station 3
    (92.0, 345.0, 11.7),    # Station 3: Estación Panteón Norte
    (76.0, 345.0, 11.7),    # Level departure from Station 3
    (36.0, 385.0, 21.5),    # Soaring high above Gran Panteón & Mausoleum!
    (-65.0, 398.0, 24.8),   # High NW vista over Artist Barrio
    (-155.0, 312.0, 23.8),
    (-168.0, 200.0, 13.8),
    (-150.0, 154.0, 7.6),   # Cleanly clearing West Supermarket roof (z=1.6)
    (-150.0, 134.0, 2.7),   # Level approach into Station 2
    (-150.0, 122.0, 2.7),   # Station 2: Estación Mercado Oeste
    (-150.0, 110.0, 2.7),   # Level departure from Station 2
    (-138.0, 58.0, 11.5),   # Rising toward the iconic South Iron Arch Sky-Bridge!
    (-68.0, 16.0, 17.5),
    (0.0, 12.0, 19.2),      # ICONIC GIANT ARCH BRIDGE RIGHT OVER MARIGOLD BRIDGE (Image 4!)
    (68.0, 20.0, 16.2),
    (116.0, 54.0, 10.2),    # Cleanly clearing Paseo del Comercio & east alley roofs
]

_TROLLEY_CACHE = None


def _trolley_samples():
    global _TROLLEY_CACHE
    if _TROLLEY_CACHE is None:
        smooth = catmull_rom(TROLLEY_CTRL, samples_per_seg=12, closed=True)
        _TROLLEY_CACHE = resample_polyline(smooth, spacing=6.5, closed=True)
    return _TROLLEY_CACHE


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
    start_dir=None,
    end_dir=None,
):
    """
    Generates an irregular, organically curving, gently bumpy (울퉁불퉁) Coco cobblestone street!
    - Endpoints lock cleanly perpendicular to deck edges (start_dir / end_dir) so joints sit flush with
      ZERO diagonal overhangs, ZERO floating corners, and ZERO railing clashes.
    - Mid-section adds organic horizontal meander + variable width + rolling stone bumps.
    - Every placed house, lamp, pier, and bunting checks all walks, other alleys, and transit corridors.
    """
    pts_in = list(ctrl_pts)
    # Insert smooth tangent-lock control points 2.1m inside each end so Catmull-Rom departs/arrives dead-square!
    if start_dir is not None and len(pts_in) >= 2:
        p0, p1 = pts_in[0], pts_in[1]
        d01 = max(2.5, sqrt((p1[0] - p0[0]) ** 2 + (p1[1] - p0[1]) ** 2))
        s_len = min(2.2, d01 * 0.28)
        z_lock = p0[2] + (p1[2] - p0[2]) * (s_len / d01)
        pts_in.insert(1, (p0[0] + start_dir[0] * s_len, p0[1] + start_dir[1] * s_len, z_lock))
    if end_dir is not None and len(pts_in) >= 2:
        pn, pp = pts_in[-1], pts_in[-2]
        dn = max(2.5, sqrt((pn[0] - pp[0]) ** 2 + (pn[1] - pp[1]) ** 2))
        e_len = min(2.2, dn * 0.28)
        z_lock = pn[2] - (pn[2] - pp[2]) * (e_len / dn)
        pts_in.insert(-1, (pn[0] - end_dir[0] * e_len, pn[1] - end_dir[1] * e_len, z_lock))

    smooth = catmull_rom(pts_in, samples_per_seg=10, closed=False)
    pts = resample_polyline(smooth, spacing=2.7, closed=False)
    n = len(pts)
    if n < 3:
        return []

    # Compute irregular organic meander + bumpy elevation modulation (smooth C1 taper to 0 at ends!)
    mod_pts = []
    widths = []
    for i, (x, y, z) in enumerate(pts):
        t = i / (n - 1)
        env = sin(pi * t) ** 2.4  # Zero value AND zero slope at both ends -> dead-square deck joints!
        p_prev = pts[max(0, i - 1)]
        p_next = pts[min(n - 1, i + 1)]
        tx, ty = p_next[0] - p_prev[0], p_next[1] - p_prev[1]
        tl = max(1e-5, sqrt(tx * tx + ty * ty))
        nx, ny = -ty / tl, tx / tl

        lat = env * wobble_amp * (
            0.65 * sin(t * pi * (2.6 + (seed_offset % 3)) + seed_offset * 1.1)
            + 0.35 * cos(t * pi * 5.3 + seed_offset * 2.3)
        )
        dz = env * bump_amp * (
            0.70 * sin(t * pi * 2.0 * bump_cycles + seed_offset * 0.7)
            + 0.30 * cos(t * pi * 3.7 * bump_cycles + seed_offset * 1.7)
        )
        w = base_width + env * 1.15 * (0.5 + 0.5 * sin(t * pi * 4.0 + seed_offset))
        mod_pts.append((x + nx * lat, y + ny * lat, z + dz))
        widths.append(w)

    # Precompute left/right edges at each vertex so adjacent quads share EXACT boundary vertices!
    lefts, rights, tangents = [], [], []
    for i, (x, y, z) in enumerate(mod_pts):
        if i == 0 and start_dir is not None:
            tx, ty = start_dir
        elif i == n - 1 and end_dir is not None:
            tx, ty = end_dir
        else:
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

    existing_quads = list(mesh.layout.quads)
    trolley_pts = _trolley_samples()

    def _point_near_other_surface(px, py, pz, pad, z_lo, z_hi, check_walks=True, check_quads=True):
        if check_walks:
            for w in mesh.layout.walks:
                wh0 = w[5]
                wh1 = w[6] if len(w) > 6 else wh0
                if min(wh0, wh1) - z_lo <= pz <= max(wh0, wh1) + z_hi:
                    if (w[1] - pad) <= px <= (w[2] + pad) and (w[3] - pad) <= py <= (w[4] + pad):
                        return True
        if check_quads:
            for q in existing_quads:
                qh0, qh1 = q[9], q[10]
                if min(qh0, qh1) - z_lo <= pz <= max(qh0, qh1) + z_hi:
                    qx0 = min(q[1], q[3], q[5], q[7])
                    qx1 = max(q[1], q[3], q[5], q[7])
                    qy0 = min(q[2], q[4], q[6], q[8])
                    qy1 = max(q[2], q[4], q[6], q[8])
                    if (qx0 - pad) <= px <= (qx1 + pad) and (qy0 - pad) <= py <= (qy1 + pad):
                        return True
        return False

    # Add navigation-only connection aprons into start/end decks flush with alley width for seamless footing
    for end_idx, sign_dir in ((0, -1.0), (n - 1, 1.0)):
        x, y, z = mod_pts[end_idx]
        tx, ty = tangents[end_idx]
        nx, ny = -ty, tx
        hw = widths[end_idx] * 0.5
        apron_len = 1.0
        p0 = (x + nx * hw, y + ny * hw)
        p1 = (x - nx * hw, y - ny * hw)
        p2 = (x + tx * sign_dir * apron_len - nx * hw, y + ty * sign_dir * apron_len - ny * hw)
        p3 = (x + tx * sign_dir * apron_len + nx * hw, y + ty * sign_dir * apron_len + ny * hw)
        mesh.layout.add_quad(name, p0, p1, p2, p3, z, z)

    # Build continuous walkable quads + slope-conforming cobblestone road + houses + grounded bunting & lamps!
    house_slots = set()
    bench_placed = 0
    for i in range(n - 1):
        l0, r0 = lefts[i], rights[i]
        l1, r1 = lefts[i + 1], rights[i + 1]
        z0, z1 = mod_pts[i][2], mod_pts[i + 1][2]
        mesh.layout.add_quad(name, l0[:2], r0[:2], r1[:2], l1[:2], z0, z1)

        # 3D Sloped Basalt Road Deck Prism
        thick = 0.58
        bottom = [(l0[0], l0[1], z0 - thick), (r0[0], r0[1], z0 - thick),
                  (r1[0], r1[1], z1 - thick), (l1[0], l1[1], z1 - thick)]
        top = [(l0[0], l0[1], z0), (r0[0], r0[1], z0),
               (r1[0], r1[1], z1), (l1[0], l1[1], z1)]
        mesh.prism(bottom, top, 'basalt')

        # Slope-conforming cobblestone relief strips
        mx = 0.25 * (l0[0] + r0[0] + l1[0] + r1[0])
        my = 0.25 * (l0[1] + r0[1] + l1[1] + r1[1])
        mz = 0.5 * (z0 + z1)
        tx, ty = tangents[i]
        ang = atan2(ty, tx)
        nx, ny = -ty, tx

        def _interp(p0, p1, u):
            return (p0[0] + (p1[0] - p0[0]) * u, p0[1] + (p1[1] - p0[1]) * u, p0[2] + (p1[2] - p0[2]) * u)

        for u0, u1 in ((0.06, 0.34), (0.37, 0.63), (0.66, 0.94)):
            ch = RNG.uniform(0.048, 0.068)
            a0 = _interp(l0, r0, u0)
            b0 = _interp(l0, r0, u1)
            b1 = _interp(l1, r1, u1)
            a1 = _interp(l1, r1, u0)
            p_a0 = _interp(a0, a1, 0.08)
            p_b0 = _interp(b0, b1, 0.08)
            p_b1 = _interp(b0, b1, 0.92)
            p_a1 = _interp(a0, a1, 0.92)
            lo = [(p[0], p[1], p[2] + 0.028) for p in (p_a0, p_b0, p_b1, p_a1)]
            hi = [(p[0], p[1], p[2] + ch) for p in (p_a0, p_b0, p_b1, p_a1)]
            mesh.prism(lo, hi, RNG.choice(('pave1', 'pave3', 'cobble-warm', 'cobble-gold')))

        # Support piers underneath tall elevated alley spans — ONLY when clear of lower walkable streets!
        if i % 4 == 2 and not _point_near_other_surface(mx, my, mz - 10.0, 2.2, 12.0, 9.2):
            pier_d = max(1.8, widths[i] * 0.55)
            mesh.box(mx, my, (mz - 0.58 - 20.0) * 0.5, 1.4, pier_d, mz + 19.5, 'basalt', ang)
            column_plinth(mesh, mx, my, -20.0, 1.4, pier_d, angle=ang, shade='basalt', trim='bronze', height=0.60, collar=False)
            mesh.box(mx, my, mz - 0.62, 1.8, max(2.2, widths[i] * 0.72), 0.32, 'bronze', ang)

        # Occasional glowing floor candles & marigold petal clusters tucked cleanly inside curb
        if i % 3 == 1 and 1 <= i <= n - 3:
            for side_pt in (l0, r0):
                px = side_pt[0] + (mx - side_pt[0]) * 0.14
                py = side_pt[1] + (my - side_pt[1]) * 0.14
                candle(mesh, px, py, z0, RNG.uniform(0.20, 0.36), 0.055)
                flowers(mesh, px, py, z0 + 0.02, 0.24, 6)

        # Overhead festive Papel Picado banners with grounded wrought-iron support posts (zero floating strings!)
        if arches and i % 5 == 2 and 2 <= i <= n - 3:
            for post_pt in (l0, r0):
                mesh.box(post_pt[0], post_pt[1], z0 + 2.50, 0.10, 0.10, 5.00, 'iron', ang)
                column_plinth(mesh, post_pt[0], post_pt[1], z0, 0.12, 0.12, angle=ang, shade='basalt', trim='bronze', height=0.26)
                mesh.gem(post_pt[0], post_pt[1], z0 + 5.08, 0.12, 0.12, 0.12, 'neon-gold', 6, 3)
            bunting(mesh, l0[0], l0[1], r0[0], r0[1], z0 + 4.9, 0.68)

        # Place crooked ENTERABLE houses densely nestled along the organic curve (strict collision checks!)
        placed_left = False
        placed_right = False
        if houses and 2 <= i <= n - 4 and i % house_every == 0:
            side = 1 if ((i // house_every + seed_offset) % 2 == 0) else -1
            if abs(z1 - z0) < 0.22:
                e0 = l0 if side > 0 else r0
                e1 = l1 if side > 0 else r1
                emx, emy, emz = 0.5 * (e0[0] + e1[0]), 0.5 * (e0[1] + e1[1]), 0.5 * (z0 + z1)
                edx, edy = e1[0] - e0[0], e1[1] - e0[1]
                el = max(1e-5, sqrt(edx * edx + edy * edy))
                ox, oy = (-edy / el, edx / el) if side > 0 else (edy / el, -edx / el)
                hx = emx + ox * 2.38
                hy = emy + oy * 2.38
                clear = True
                # 1. Clear of all other enterable buildings
                for px, py, pz in mesh.layout.interiors:
                    if abs(pz - emz) < 8.0 and (px - hx) ** 2 + (py - hy) ** 2 < 32.0:
                        clear = False
                        break
                # 2. Clear of ALL segments of this alley (using actual local width so curved corners never clip!)
                if clear:
                    for j_idx, (mx2, my2, _) in enumerate(mod_pts):
                        if j_idx in (i, i + 1):
                            continue
                        min_d = widths[j_idx] * 0.5 + 3.05
                        if (mx2 - hx) ** 2 + (my2 - hy) ** 2 < min_d * min_d:
                            clear = False
                            break
                # 3. Clear of ALL existing rectangular walks AND ALL previously built alleys!
                if clear and _point_near_other_surface(hx, hy, emz, 3.6, 8.5, 4.5):
                    clear = False
                # 4. Clear of the elevated Trolley Loop so no house roof clips the tram track!
                if clear:
                    for txp, typ, tzp in trolley_pts:
                        if (txp - hx) ** 2 + (typ - hy) ** 2 < 6.8 ** 2 and emz - 2.0 <= tzp <= emz + 12.0:
                            clear = False
                            break
                if clear:
                    h_angle = atan2(-ox, oy)
                    mesh.box(hx, hy, emz - 0.35, 5.4, 5.0, 0.70, 'basalt', h_angle)
                    hpt = frame(hx, hy, h_angle)
                    if not _point_near_other_surface(hx, hy, emz - 10.0, 2.6, 12.0, 9.2):
                        mesh.box(hx, hy, (emz - 0.70 - 20.0) * 0.5, 2.2, 2.2, emz + 19.3, 'slate', h_angle)
                        place_pier_plinth(mesh, hx, hy, -20.0, 2.2, 2.2, height=1.0, angle=h_angle, shade='basalt')
                        place_corbel(mesh, *hpt(0.0, 1.1, emz - 0.70), angle=h_angle + pi, width=2.0, depth=1.35, height=1.25)
                    else:
                        for cu in (-1.6, 1.6):
                            place_corbel(mesh, *hpt(cu, -2.5, emz - 0.70), angle=h_angle + pi, width=1.2, depth=1.4, height=1.1)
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

        # Place alley streetlamps cleanly OUTSIDE the handrail curb (never inside a deck or other alley!)
        if i % 6 == 3 and 2 <= i <= n - 3:
            lamp_side = 1 if (i // 6) % 2 == 0 else -1
            if (lamp_side > 0 and not placed_left) or (lamp_side < 0 and not placed_right):
                side_pt = l0 if lamp_side > 0 else r0
                ox, oy = (nx, ny) if lamp_side > 0 else (-nx, -ny)
                lx = side_pt[0] + ox * 0.34
                ly = side_pt[1] + oy * 0.34
                if not _point_near_other_surface(lx, ly, z0, 0.65, 3.5, 3.5):
                    mesh.box(lx, ly, z0 - 0.22, 0.55, 0.55, 0.44, 'basalt', ang)
                    spawn_instance(inst_col, archetypes.lamps[lantern_color],
                                   f'AlleyLamp_{name[:8]}_{i}', (lx, ly, z0))

        # Place scenic sit-able benches tucked cleanly along the curb (opposite houses, clear of ends!)
        if benches and bench_placed < 3 and n >= 9 and i in (n // 3, (2 * n) // 3) and 3 <= i <= n - 4 and abs(z1 - z0) < 0.25:
            side = -1 if placed_left else 1
            if (side > 0 and not placed_left) or (side < 0 and not placed_right):
                e0 = l0 if side > 0 else r0
                e1 = l1 if side > 0 else r1
                u = 0.05
                ex = e0[0] + (e1[0] - e0[0]) * u
                ey = e0[1] + (e1[1] - e0[1]) * u
                bz = z0 + (z1 - z0) * u
                ox, oy = (nx, ny) if side > 0 else (-nx, -ny)
                bx = ex - ox * 0.48
                by = ey - oy * 0.48
                b_ang = atan2(-ox, oy)
                place_bench(
                    inst_col, mesh.layout, archetypes,
                    f'alley-{seed_offset}-{bench_placed}', f'{name} Bench',
                    bx, by, bz, b_ang, 'Sit & Enjoy Alley View',
                )
                bench_placed += 1

    # Continuous miter-joined guard rails along unbroken runs (ZERO crooked gaps or double posts!)
    if rails:
        for side_val, edge_pts, lcol in ((1, lefts, 'peach'), (-1, rights, 'aqua')):
            run = []
            for i in range(n - 1):
                blocked = (i, side_val) in house_slots or (i - 1, side_val) in house_slots
                if blocked:
                    if len(run) >= 2:
                        polyline_rail(mesh, run, lamp_color=lcol, sparse=True)
                    run = []
                else:
                    if not run:
                        run.append(edge_pts[i])
                    run.append(edge_pts[i + 1])
            if len(run) >= 2:
                polyline_rail(mesh, run, lamp_color=lcol, sparse=True)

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
                slab(mesh, end, x1, v0, v1, z, pave=False, fascia=False)
                if not top:
                    py_post = v1 - 0.24 if j > 0 else v0 + 0.24
                    mesh.box(x1 - 0.30, py_post, z + (HILL_RISE - 0.52) / 2,
                             0.48, 0.48, HILL_RISE - 0.52, 'stone')
                    column_plinth(mesh, x1 - 0.30, py_post, z, 0.48, 0.48, shade='basalt', trim='bronze', height=0.34)
            front = v0 if j > 0 else v1
            rail(mesh, x0, front, end, front, z, sparse=True)
            for i in range(n_houses):
                u = x1 - 0.32 - (i + 0.5) * pitch
                v = front + j * 2.15
                h_ang = 0.0 if j > 0 else pi
                # EVERY hillside house is ENTERABLE: single-story terrace archetype on lower tiers (zero vertical clipping!)
                # and grand multi-story domed archetypes crowning the top tier!
                place_enterable_house(
                    inst_col, mesh.layout, archetypes, u, v, z,
                    angle=h_ang, variant=(level * 3 + i + (0 if j > 0 else 5)),
                    name_prefix=f'Hill_{side[0]}{int(y)}L{level}',
                    room_label=f'{side} Terrace {level + 1} Casa',
                    tier=None if top else 'terrace',
                )
        lantern(mesh, x0 + 0.12, y - 1.9, z + 1.16, 'aqua' if level % 2 else 'amber', 0.62)
        overlook_bench = HILLSIDE_OVERLOOK_BENCHES.get((x, y, level))
        if overlook_bench is not None:
            bench_id, bench_name = overlook_bench
            bench_x_offset = HILLSIDE_OVERLOOK_BENCH_X_OFFSETS.get((x, y, level), 1.2)
            place_bench(inst_col, mesh.layout, archetypes, bench_id, bench_name,
                        x0 + bench_x_offset, y - 1.9, z, angle=pi / 2, runtime=True)


HILLSIDE_OVERLOOK_BENCH_X_OFFSETS = {
    (-39, 162, 3): 10.5,
    (-39, 201, 4): 7.3,
    (39, 162, 3): 10.5,
}


HILLSIDE_OVERLOOK_BENCHES = {
    (-77, 45, 0): ('hill-w-south-t1-bench', 'West Hills Lower Terrace Bench'),
    (-39, 45, 1): ('hill-w-south-t2-bench', 'West Hills South Terrace Bench'),
    (-115, 84, 2): ('hill-w-mid-t3-bench', 'West Hills Lantern Terrace Bench'),
    (-39, 162, 3): ('hill-w-central-t4-bench', 'West Hills Central Terrace Bench'),
    (-39, 201, 4): ('hill-w-north-t5-bench', 'West Hills Skybridge Terrace Bench'),
    (-39, 201, 5): ('hill-w-upper-t6-bench', 'West Hills Summit Overlook Bench'),
    (39, 45, 0): ('hill-e-south-t1-bench', 'East Hills Lower Terrace Bench'),
    (39, 162, 1): ('hill-e-central-t2-bench', 'East Hills Lantern Step Bench'),
    (39, 45, 2): ('hill-e-south-t3-bench', 'East Hills South Terrace Bench'),
    (39, 162, 3): ('hill-e-central-t4-bench', 'East Hills Central Terrace Bench'),
    (77, 201, 4): ('hill-e-north-t5-bench', 'East Hills North Terrace Bench'),
    (39, 240, 5): ('hill-e-upper-t6-bench', 'East Hills Summit Overlook Bench'),
}

def _terrace_bridge_walks(overlays=None):
    source = OVERLAYS if overlays is None else overlays
    for item in source:
        if item.get('kind') != 'terrace-bridge':
            continue
        side = 'West' if item['x0'] < 0 else 'East'
        floor = float(item['floor'])
        terrace = round((floor - LOWER_CITY) / HILL_RISE) + 1
        yield (
            f'{side} Hills · Terrace {terrace}',
            float(item['x0']),
            float(item['x1']),
            float(item['n0']),
            float(item['n1']),
            floor,
        )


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
        # Exact openings from Lower City Spines & Dead-Ends into the 4x East, West & North Expansions!
        ('x', -spine - half_width): [(148.6, 153.4)],
        ('x', spine + half_width): [(42.0, 74.0), (149.3, 153.7)],
        ('x', -104.8): [(71.4, 74.6), (110.4, 113.6)],
        ('x', -66.8): [(227.4, 230.6)],
        ('x', 93.6): [(227.4, 230.6)],
    })
    for s in (-1, 1):
        gaps['x', s * gx1].append((gy0, gy1))
        rectangles.append((*mirrored(s, gx1, gx1 + 3.5), 34 - half_width, gy1))
        rectangles.append((*mirrored(s, spine - half_width, spine + half_width),
                           34 - half_width, 229 + half_width))
        aqueduct(mesh, s * spine, 34, s * spine, 229, LOWER_CITY - 0.56, -20, 3.0, 26,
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
        aqueduct(mesh, a, n, b, n, LOWER_CITY - 0.62, -20, 2.97, max(2, round((b - a) / 7.5)),
                 ('basalt', 'wine', 'bronze'))

    # Build enterable hillside terraces into one clean mesh per row
    from coco_geom import Mesh
    for y, plots in blocks.items():
        terraces = Mesh(f'06 | Hillside terraces · {y} m north', mesh.layout, inst_col=inst_col, archetypes=archetypes)
        for x, span, tiers in plots:
            hillside(terraces, inst_col, archetypes, x, y, span, tiers)
        terraces.finish(collection, materials)

    # Mirror upper hillside cross-bridges linking adjacent West Hills and East Hills terrace rows
    for region, bx0, bx1, by0, by1, bz in _terrace_bridge_walks():
        mesh.layout.walks.append((region, bx0, bx1, by0, by1, bz))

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
    #    -> Candlelit Rest Garden -> Guitar Bazaar -> West Gallery South (-36.5, 121, 5.4)
    # ------------------------------------------------------------------
    # Plaza deck for Café Marigold with full perimeter guard rails & flush North alley portals
    deck(mesh, 'Café Marigold', -56.0, -39.0, 56.0, 72.0, 2.7, pave=True)
    deck_rails(
        mesh, -56.0, -39.0, 56.0, 72.0, 2.7,
        openings={'north': [(-55.3, -50.7), (-44.7, -40.3)]},
        lamp_color='amber',
    )
    bespoke_cafe(mesh, collection, inst_col, materials, archetypes,
                 'cafe-marigold', 'Café Marigold', -48.5, 61.5, 2.7, angle=pi, accent='coral')
    # Connect West Lookout (-36, 80, 2.7) -> Café Marigold (-42.5, 72.0, 2.7) perpendicular at BOTH ends!
    winding_alley(
        mesh, inst_col, archetypes, 'Paseo de las Velas',
        [(-36.0, 80.0, 2.7), (-41.5, 78.5, 2.7), (-42.5, 72.0, 2.7)],
        base_width=4.4, bump_amp=0.12, bump_cycles=1.5, wobble_amp=0.45, houses=False,
        lantern_color='amber', seed_offset=1, start_dir=(-1.0, 0.0), end_dir=(0.0, -1.0),
        event_spec={
            'id': 'evt-paseo-velas', 'title': 'Paseo de las Velas · 촛불 카페 산책길',
            'detail': '따뜻한 시나몬 커피 향기와 함께 황금 촛불들이 길을 밝힙니다!',
            'effect': 'firework_warm', 'notes': [329.63, 392.0, 493.88],
        },
    )
    # Connect Café Marigold (-53, 72, 2.7) -> West Gallery SOUTH edge (-36.5, 121, 5.4), completely clear of Lantern Balcony stairs!
    winding_alley(
        mesh, inst_col, archetypes, 'Mercado de Guitarras',
        [(-53.0, 72.0, 2.7), (-57.5, 86.0, 3.3), (-55.0, 102.0, 4.1), (-46.5, 113.5, 4.8), (-36.5, 121.0, 5.4)],
        base_width=4.6, bump_amp=0.24, bump_cycles=3.5, wobble_amp=1.2, houses=True, house_every=3,
        lantern_color='peach', seed_offset=2, start_dir=(0.0, 1.0), end_dir=(0.0, 1.0),
        event_spec={
            'id': 'evt-guitar-row', 'title': 'Mercado de Guitarras Serenade',
            'detail': '울퉁불퉁한 기타 골목에서 황금 기타 선율과 마리골드 꽃잎이 흩날립니다!',
            'effect': 'guitar_serenade', 'notes': [293.66, 369.99, 440.0, 587.33],
        },
    )
    mesh.layout.add_spot(
        'rest-garden-west', 'Candlelit Rest Garden', '촛불 휴식 정원 · Jardín del Descanso',
        -57.5, 86.0, 3.3, 5.8, 'rest', 'Sit & Rest by the Candle Brazier', True, 'lanterns',
    )
    mesh.layout.add_spot(
        'guitar-bazaar', 'Mercado de Guitarras', '기타 공방 & 빵집 상업 거리 · Commercial Row',
        -55.0, 102.0, 4.1, 6.8, 'shop', 'Strum Golden Guitar & Browse Artisan Row', False, 'guitar_serenade',
    )

    # ------------------------------------------------------------------
    # 2. WEST OUTER 4x EXPANSION (X: -60 -> -244):
    #    Panadería & Café Abuelita (-150, 95, -3.6) + West Trolley Station (-150, 122, 2.7)
    #    + Mercado Express Supermarket (-152, 158, -3.6) + Far-West Café del Mirador (-198, 215, 8.1)
    #    + Chocolatería del Acantilado (-166, 286, 10.2) closing the West Ridge loop!
    # ------------------------------------------------------------------
    deck(mesh, 'Plaza Abuelita', -164.0, -134.0, 80.0, 108.0, LOWER_CITY, pave=True)
    deck_rails(
        mesh, -164.0, -134.0, 80.0, 108.0, LOWER_CITY,
        openings={
            'south': [(-141.6, -138.4)],
            'east': [(94.4, 97.6), (102.4, 106.6)],
            'north': [(-162.2, -157.8)],
        },
        lamp_color='peach', sparse=True,
    )
    bespoke_cafe(mesh, collection, inst_col, materials, archetypes,
                 'cafe-abuelita', 'Panadería & Café Abuelita', -149.0, 90.0, LOWER_CITY, angle=pi, accent='ochre')
    build_fountain(mesh, -149.0, 103.2, LOWER_CITY, radius=2.1, accent='amber')
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'abuelita-b1', 'Plaza Abuelita Gazebo East', -138.0, 87.5, LOWER_CITY, pi / 2)
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'abuelita-b2', 'Plaza Abuelita Gazebo West', -160.0, 95.0, LOWER_CITY, -pi / 2)
    place_bench(inst_col, mesh.layout, archetypes, 'abuelita-b3', 'Plaza Abuelita Fountain Bench', -142.0, 105.5, LOWER_CITY, 0.0)

    # Connect West Lower City cross-street (-104.8, 112, -3.6) -> Plaza Abuelita East (-134.0, 96.0, -3.6) cleanly SOUTH of Rampa Estación Oeste!
    winding_alley(
        mesh, inst_col, archetypes, 'Callejón del Farol Oeste',
        [(-104.8, 112.0, LOWER_CITY), (-115.0, 106.0, LOWER_CITY + 0.30), (-124.0, 98.0, LOWER_CITY + 0.15), (-134.0, 96.0, LOWER_CITY)],
        base_width=3.2, bump_amp=0.20, bump_cycles=2.0, wobble_amp=0.75, houses=True, house_every=4,
        lantern_color='amber', seed_offset=25, start_dir=(-1.0, 0.0), end_dir=(-1.0, 0.0),
        event_spec={
            'id': 'evt-farol-oeste', 'title': 'Callejón del Farol · 서쪽 등불 지름길',
            'detail': '끊어졌던 아래 도시와 아부엘리타 광장을 잇는 따뜻한 등불 골목에 풍등이 떠오릅니다!',
            'effect': 'lanterns', 'notes': [293.66, 369.99, 440.0],
        },
    )

    # Irregular bumpy alley continuing seamlessly from West end of Lower City y=73 cross-street (-104.8, 73.0, -3.6)
    # -> Plaza Abuelita South (-140.0, 80.0, -3.6) with ZERO overlap against Lower City causeways!
    winding_alley(
        mesh, inst_col, archetypes, 'Callejón de los Sueños',
        [(-104.8, 73.0, LOWER_CITY), (-120.0, 66.0, LOWER_CITY + 0.45), (-137.0, 68.5, LOWER_CITY + 0.15), (-140.0, 80.0, LOWER_CITY)],
        base_width=3.2, bump_amp=0.26, bump_cycles=3.0, wobble_amp=1.35, houses=True, house_every=3,
        lantern_color='fuchsia', seed_offset=3, start_dir=(-1.0, 0.0), end_dir=(0.0, 1.0),
        event_spec={
            'id': 'evt-suenos-alley', 'title': 'Callejón de los Sueños · 꿈의 골목',
            'detail': '형형색색의 파펠 피카도와 보랏빛 반딧불이가 울퉁불퉁한 골목길을 수놓습니다!',
            'effect': 'confetti_swirl', 'notes': [329.63, 415.30, 493.88, 659.25],
        },
    )

    # West Supermarket Plaza (Mercado Express) at (-152, 158, -3.6)
    deck(mesh, 'Plaza Mercado Oeste', -168.0, -136.0, 144.0, 174.0, LOWER_CITY, pave=True)
    deck_rails(
        mesh, -168.0, -136.0, 144.0, 174.0, LOWER_CITY,
        openings={
            'south': [(-162.2, -157.8)],
            'east': [(144.9, 149.1), (157.6, 162.4)],
            'west': [(155.7, 160.3)],
        },
        lamp_color='amber', sparse=True,
    )
    supermarket(mesh, collection, inst_col, materials, archetypes,
                'supermarket-west', 'Mercado Express · 서쪽 슈퍼마켓', -152.0, 162.0, LOWER_CITY, angle=0.0)
    # Connect West Lower Spine (-60.6, 151, -3.6) -> West Supermarket (-136.0, 160.0, -3.6) cleanly north of Rampa Mercado Oeste!
    winding_alley(
        mesh, inst_col, archetypes, 'Avenida del Mercado',
        [(-60.6, 151.0, LOWER_CITY), (-92.0, 146.0, LOWER_CITY + 0.6), (-114.0, 159.0, LOWER_CITY + 0.2), (-136.0, 160.0, LOWER_CITY)],
        base_width=4.8, bump_amp=0.28, bump_cycles=3.5, wobble_amp=1.8, houses=True, house_every=3,
        lantern_color='amber', seed_offset=4, start_dir=(-1.0, 0.0), end_dir=(-1.0, 0.0),
        event_spec={
            'id': 'evt-west-market', 'title': 'Avenida del Mercado · 야시장 행렬',
            'detail': '향긋한 판 데 무에르토 향기와 함께 공중에 황금 풍등이 떠오릅니다!',
            'effect': 'lanterns', 'notes': [261.63, 329.63, 392.0, 523.25],
        },
    )
    # Connect Plaza Abuelita North (-160, 108, -3.6) -> West Supermarket South (-160, 144, -3.6) arcing cleanly west of West Station!
    winding_alley(
        mesh, inst_col, archetypes, 'Callejón de la Panadería',
        [(-160.0, 108.0, LOWER_CITY), (-173.0, 126.0, LOWER_CITY + 0.45), (-160.0, 144.0, LOWER_CITY)],
        base_width=4.4, bump_amp=0.24, bump_cycles=2.5, wobble_amp=1.1, houses=True, house_every=4,
        lantern_color='peach', seed_offset=5, start_dir=(0.0, 1.0), end_dir=(0.0, 1.0),
        event_spec={
            'id': 'evt-bakery-lane', 'title': 'Panadería Aroma Burst',
            'detail': '따뜻한 시나몬과 꽃잎 바람이 골목을 감쌉니다!',
            'effect': 'firework_warm',
        },
    )

    # West Trolley Station (Estación Mercado Oeste) elevated at (-150, 122, 2.7), with clean perimeter rails & track portals!
    deck(mesh, 'Estación Mercado Oeste', -158.0, -142.0, 112.0, 134.0, 2.7, pave=True)
    deck_rails(
        mesh, -158.0, -142.0, 112.0, 134.0, 2.7,
        openings={
            'south': [(-152.6, -147.4)],
            'north': [(-152.6, -147.4)],
            'east': [(118.9, 123.1), (127.9, 132.1)],
        },
        lamp_color='aqua', sparse=True,
    )
    # Station canopy arches, grounded columns/eaves beams, visible tram rails across platform & benches
    for tx in (-150.85, -149.15):
        mesh.box(tx, 123.0, 2.7 + 0.05, 0.12, 22.0, 0.06, 'gold')
    for ry in (115.0, 122.0, 129.0):
        arch(mesh, frame(-150.0, ry, 0), 0, 2.7 + 4.4, 7.6, 4.2, 0.36, 0.44, 'iron', segs=12)
        arch(mesh, frame(-150.0, ry, 0), 0, 2.7 + 4.4, 7.3, 3.9, 0.10, 0.14, 'aqua', segs=12)
    # Grounded canopy eaves beams & columns (east columns sit outside ramp openings [118.9..123.1] and [127.9..132.1])
    for ex, col_ys in ((-157.78, (115.0, 122.0, 129.0)), (-142.22, (115.0, 118.2, 125.5, 133.2))):
        mesh.box(ex, 124.1, 2.7 + 4.22, 0.38, 18.8, 0.36, 'iron')
        for cy_col in col_ys:
            place_arch_column(mesh, ex, cy_col, 2.7, 0.36, 0.44, 4.04, 'iron', name='wsc')
    # Framed backing board mounted onto the east eaves beam for ESTACION OESTE
    mesh.box(-142.36, 122.0, 2.7 + 5.45, 0.22, 6.8, 1.05, 'indigo')
    mesh.box(-142.36, 122.0, 2.7 + 6.02, 0.28, 7.0, 0.12, 'bronze')
    mesh.box(-142.36, 122.0, 2.7 + 4.88, 0.28, 7.0, 0.12, 'bronze')
    for sy_strut in (118.8, 125.2):
        mesh.box(-142.28, sy_strut, 2.7 + 4.92, 0.22, 0.22, 1.10, 'iron')
    sign(collection, materials, 'ESTACION OESTE', -142.2, 122.0, 2.7 + 5.2, 0.62, 'aqua', rot_z=pi / 2)
    place_bench(inst_col, mesh.layout, archetypes, 'west-st-b1', 'West Station Bench South', -144.8, 115.5, 2.7, pi / 2, 'Sit & Wait for Trolley')
    place_bench(inst_col, mesh.layout, archetypes, 'west-st-b2', 'West Station Bench North', -144.8, 125.5, 2.7, pi / 2, 'Sit & Wait for Trolley')
    # Curved ramp starting at Plaza Abuelita East (-134, 104.5, -3.6) -> West Station East (-142, 121, 2.7) (clear of Farol Oeste!)
    winding_alley(
        mesh, inst_col, archetypes, 'Rampa Estación Oeste',
        [(-134.0, 104.5, LOWER_CITY), (-123.0, 113.0, -1.0), (-127.5, 121.0, 1.2), (-142.0, 121.0, 2.7)],
        base_width=4.2, bump_amp=0.10, bump_cycles=1.5, wobble_amp=0.35, houses=False,
        lantern_color='aqua', seed_offset=6, start_dir=(1.0, 0.0), end_dir=(-1.0, 0.0),
        event_spec={
            'id': 'evt-rampa-oeste', 'title': 'Rampa Estación Oeste · 서쪽역 트램 램프',
            'detail': '트램 종소리와 함께 황금 불빛이 플랫폼으로 안내합니다!',
            'effect': 'station_bell', 'notes': [392.0, 523.25],
        },
    )
    # Curved ramp from West Station East (-142, 130, 2.7) -> Plaza Mercado Oeste East (-136, 147, -3.6) with wide sweeping turn!
    winding_alley(
        mesh, inst_col, archetypes, 'Rampa Mercado Oeste',
        [(-142.0, 130.0, 2.7), (-125.0, 131.5, 0.4), (-119.5, 139.5, -1.5), (-124.5, 146.5, -2.8), (-136.0, 147.0, LOWER_CITY)],
        base_width=4.2, bump_amp=0.10, bump_cycles=1.5, wobble_amp=0.25, houses=False,
        lantern_color='peach', seed_offset=26, start_dir=(1.0, 0.0), end_dir=(-1.0, 0.0),
        event_spec={
            'id': 'evt-rampa-mercado-w', 'title': 'Rampa del Mercado · 야시장 연결 계단길',
            'detail': '서쪽 트램역에서 야시장 슈퍼마켓으로 곧장 이어지는 축제 꽃길입니다!',
            'effect': 'petal_whirl',
        },
    )

    # Far-West Cliffside Expansion (out to X = -244!) & Mirador Sunset Café (-198, 222, 8.1)
    deck(mesh, 'Mirador del Café Oeste', -216.0, -182.0, 200.0, 232.0, 8.1, pave=True)
    deck_rails(
        mesh, -216.0, -182.0, 200.0, 232.0, 8.1,
        openings={
            'west': [(212.7, 217.3), (218.6, 223.4)],
            'north': [(-200.3, -195.7)],
            'east': [(209.8, 214.2)],
        },
        lamp_color='fuchsia', sparse=True,
    )
    bespoke_cafe(mesh, collection, inst_col, materials, archetypes,
                 'cafe-mirador-west', 'Café del Mirador · 서쪽 전망 카페', -198.0, 222.0, 8.1, angle=0.0, accent='magenta')
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'west-cliff-b1', 'Sunset Cliff Gazebo 1', -213.0, 208.0, 8.1, pi / 2)
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'west-cliff-b2', 'Sunset Cliff Gazebo 2', -213.0, 225.0, 8.1, pi / 2)
    place_bench(inst_col, mesh.layout, archetypes, 'west-cliff-b3', 'Sunset Cliff South Bench', -198.0, 202.0, 8.1, pi)
    mesh.layout.wizardingModules.extend([
        {'id': 'wizarding-gateway-east', 'kind': 'village-gateway', 'x': -216.9, 'north': 221, 'floor': 8.1, 'foundationBase': -20.25, 'yaw': 1.5708, 'openingWidth': 4.4, 'height': 5.8, 'depth': 1.8, 'pierWidth': 0.9, 'thresholdHalfDepth': 1.7, 'lanternColor': '#ffbe55', 'region': 'Portal del Callejón Mágico'},
        {'id': 'wizarding-high-street', 'kind': 'cobble-street', 'floor': 8.1, 'foundationBase': -20.25, 'width': 6.2, 'curbHeight': 1.05, 'curbThickness': 0.42, 'lanternColor': '#ffbe55', 'candleCount': 30, 'sparkleCount': 100, 'points': [[-218, 221], [-227.5, 221.3], [-237.5, 222.5], [-247.5, 224.5], [-257.5, 227], [-267.5, 229.4], [-277, 231.2], [-286, 232]], 'region': 'Callejón del Encanto'},
        {'id': 'wizarding-shop-s1', 'kind': 'crooked-storefront', 'x': -233.31, 'north': 215.1, 'floor': 8.1, 'foundationBase': -20.25, 'yaw': -0.1194, 'depth': 5.2, 'width': 6.6, 'stories': 2, 'lean': 0.05, 'brickColor': '#a65446', 'upperColor': '#dec9a8', 'windowColor': '#ffcf70'},
        {'id': 'wizarding-shop-s2', 'kind': 'crooked-storefront', 'x': -243.84, 'north': 216.79, 'floor': 8.1, 'foundationBase': -20.25, 'yaw': -0.1974, 'depth': 5.2, 'width': 6.2, 'stories': 3, 'lean': -0.06, 'brickColor': '#7e5166', 'upperColor': '#d3c1b0', 'windowColor': '#6be5d8'},
        {'id': 'wizarding-shop-s3', 'kind': 'crooked-storefront', 'x': -264.1, 'north': 221.55, 'floor': 8.1, 'foundationBase': -20.25, 'yaw': -0.2355, 'depth': 5.2, 'width': 6.8, 'stories': 2, 'lean': 0.055, 'brickColor': '#9c6844', 'upperColor': '#e2d0b4', 'windowColor': '#ffb84d'},
        {'id': 'wizarding-shop-s4', 'kind': 'crooked-storefront', 'x': -273.52, 'north': 223.58, 'floor': 8.1, 'foundationBase': -20.25, 'yaw': -0.1873, 'depth': 5.2, 'width': 6.4, 'stories': 3, 'lean': -0.045, 'brickColor': '#685874', 'upperColor': '#d6c8dc', 'windowColor': '#c89bff'},
        {'id': 'wizarding-shop-n1', 'kind': 'crooked-storefront', 'x': -231.69, 'north': 228.7, 'floor': 8.1, 'foundationBase': -20.25, 'yaw': 3.0222, 'depth': 5.2, 'width': 6.4, 'stories': 3, 'lean': -0.05, 'brickColor': '#8c4e4a', 'upperColor': '#d8c4a6', 'windowColor': '#ffd270'},
        {'id': 'wizarding-shop-n2', 'kind': 'crooked-storefront', 'x': -250.84, 'north': 232.38, 'floor': 8.1, 'foundationBase': -20.25, 'yaw': 2.8966, 'depth': 5.2, 'width': 6.6, 'stories': 2, 'lean': 0.06, 'brickColor': '#5e6478', 'upperColor': '#cfd4de', 'windowColor': '#7ce8ff'},
        {'id': 'wizarding-shop-n3', 'kind': 'crooked-storefront', 'x': -260.9, 'north': 234.85, 'floor': 8.1, 'foundationBase': -20.25, 'yaw': 2.906, 'depth': 5.2, 'width': 6.2, 'stories': 3, 'lean': -0.055, 'brickColor': '#a46248', 'upperColor': '#e4cfa8', 'windowColor': '#ffbe55'},
        {'id': 'wizarding-shop-n4', 'kind': 'crooked-storefront', 'x': -280.9, 'north': 238.42, 'floor': 8.1, 'foundationBase': -20.25, 'yaw': 3.0529, 'depth': 5.2, 'width': 6.4, 'stories': 2, 'lean': 0.045, 'brickColor': '#7a4c60', 'upperColor': '#d8c2cc', 'windowColor': '#ffd46b'},
        {'id': 'wizarding-village-square', 'kind': 'village-square', 'x': -298, 'north': 232, 'floor': 8.1, 'foundationBase': -20.25, 'yaw': 0, 'width': 26, 'depth': 24, 'northOpening': 8.4, 'southOpening': 8.4, 'eastOpening': 6.8, 'westOpening': 9.2, 'monumentRadius': 1.6, 'lanternColor': '#ffbe55', 'crystalColor': '#7ce8ff', 'candleCount': 24, 'sparkleCount': 84, 'region': 'Plaza del Caldero Estelar'},
        {'id': 'wizarding-square-shop-west', 'kind': 'crooked-storefront', 'x': -315.1, 'north': 232, 'floor': 8.1, 'foundationBase': -20.25, 'yaw': -1.5708, 'width': 9.2, 'depth': 5.8, 'stories': 3, 'lean': 0.04, 'brickColor': '#6a4c70', 'upperColor': '#ddd0e6', 'windowColor': '#ffd270'},
        {'id': 'wizarding-square-shop-north', 'kind': 'crooked-storefront', 'x': -298, 'north': 247.9, 'floor': 8.1, 'foundationBase': -20.25, 'yaw': 3.1416, 'width': 8.4, 'depth': 5.4, 'stories': 3, 'lean': -0.05, 'brickColor': '#9a5646', 'upperColor': '#e0cca8', 'windowColor': '#ffbe55'},
        {'id': 'wizarding-square-shop-south', 'kind': 'crooked-storefront', 'x': -298, 'north': 216.1, 'floor': 8.1, 'foundationBase': -20.25, 'yaw': 0, 'width': 8.4, 'depth': 5.4, 'stories': 2, 'lean': 0.05, 'brickColor': '#586872', 'upperColor': '#ccd8dc', 'windowColor': '#6be5d8'},
        {'id': 'wizarding-square-lantern-ne', 'kind': 'lantern-post', 'x': -286.6, 'north': 236.2, 'floor': 8.1, 'yaw': 0, 'armSide': -1, 'lanternColor': '#ffd270'},
        {'id': 'wizarding-square-lantern-se', 'kind': 'lantern-post', 'x': -286.6, 'north': 227.8, 'floor': 8.1, 'yaw': 0, 'armSide': -1, 'lanternColor': '#ffd270'},
    ])

    # CLIFFSIDE CHOCOLATERÍA & WEST RIDGE CONNECTION: Mirador del Café Oeste (-198, 232, 8.1)
    # -> Chocolatería del Acantilado (-166, 286, 10.2) -> Barrio de los Artistas (-112, 342, 11.7)!
    deck(mesh, 'Chocolatería del Acantilado', -182.0, -150.0, 272.0, 300.0, 10.2, pave=True)
    deck_rails(
        mesh, -182.0, -150.0, 272.0, 300.0, 10.2,
        openings={
            'south': [(-168.3, -163.7)],
            'east': [(283.7, 288.3)],
        },
        lamp_color='fuchsia', sparse=True,
    )
    bespoke_cafe(mesh, collection, inst_col, materials, archetypes,
                 'cafe-acantilado', 'Chocolatería del Acantilado · 절벽 초콜릿 카페', -166.0, 292.0, 10.2, angle=0.0, accent='rose')
    build_fountain(mesh, -175.0, 281.0, 10.2, radius=1.9, accent='fuchsia')
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'acantilado-b1', 'Cliffside Chocolate Gazebo', -154.0, 278.0, 10.2, -pi / 2)
    winding_alley(
        mesh, inst_col, archetypes, 'Mirador del Acantilado Sur',
        [(-198.0, 232.0, 8.1), (-195.0, 254.0, 9.1), (-169.0, 262.0, 9.8), (-166.0, 272.0, 10.2)],
        base_width=4.6, bump_amp=0.24, bump_cycles=2.5, wobble_amp=1.1, houses=True, house_every=4,
        lantern_color='fuchsia', seed_offset=27, start_dir=(0.0, 1.0), end_dir=(0.0, 1.0),
        event_spec={
            'id': 'evt-acantilado-sur', 'title': 'Mirador del Acantilado · 서쪽 절벽 산책로',
            'detail': '달콤한 핫초코 향기와 형광 꽃잎이 절벽 바람을 타고 춤춥니다!',
            'effect': 'petal_whirl', 'notes': [349.23, 440.0, 523.25],
        },
    )
    winding_alley(
        mesh, inst_col, archetypes, 'Mirador del Acantilado Norte',
        [(-150.0, 286.0, 10.2), (-136.0, 296.0, 10.7), (-128.0, 326.0, 11.3), (-112.0, 342.0, 11.7)],
        base_width=4.6, bump_amp=0.24, bump_cycles=2.5, wobble_amp=1.1, houses=True, house_every=4,
        lantern_color='amber', seed_offset=28, start_dir=(1.0, 0.0), end_dir=(1.0, 0.0),
        event_spec={
            'id': 'evt-acantilado-norte', 'title': 'Sendero de los Colores · 색채의 능선길',
            'detail': '예술가 마을로 이어지는 길 위로 환상의 불꽃놀이가 터집니다!',
            'effect': 'firework_festive',
        },
    )

    # Grand bumpy western cliffside climb reaching X = -242!
    winding_alley(
        mesh, inst_col, archetypes, 'Cuesta de las Flores',
        [(-168.0, 158.0, LOWER_CITY), (-198.0, 166.0, -0.2), (-238.0, 184.0, 3.8), (-232.0, 212.0, 6.5), (-216.0, 215.0, 8.1)],
        base_width=4.6, bump_amp=0.34, bump_cycles=5.0, wobble_amp=2.2, houses=True, house_every=3,
        lantern_color='fuchsia', seed_offset=7, start_dir=(-1.0, 0.0), end_dir=(1.0, 0.0),
        event_spec={
            'id': 'evt-cuesta-flores', 'title': 'Cuesta de las Flores · 꽃언덕 바람',
            'detail': '서쪽 절벽의 불규칙한 꽃길 위로 알레브리헤의 날갯짓과 불꽃이 퍼집니다!',
            'effect': 'alebrije_swoop', 'notes': [349.23, 440.0, 523.25, 698.46],
        },
    )

    # Cenote Crystal Cave (-82, 165, 5.4) connecting West Gallery North (-36.5, 138, 5.4) -> NW Artist Barrio!
    cenote_cave(mesh, cx=-82.0, cy=165.0, z=5.4)
    winding_alley(
        mesh, inst_col, archetypes, 'Sendero del Cenote',
        [(-36.5, 138.0, 5.4), (-55.0, 140.0, 5.5), (-79.0, 143.5, 5.5), (-82.0, 154.0, 5.4)],
        base_width=4.4, bump_amp=0.18, bump_cycles=2.5, wobble_amp=0.75, houses=True, house_every=5,
        lantern_color='aqua', seed_offset=8, start_dir=(0.0, 1.0), end_dir=(0.0, 1.0),
        event_spec={
            'id': 'evt-cenote-approach', 'title': 'Cenote Crystal Mist',
            'detail': '청록빛 수정 동굴에서 신비로운 공명음이 울려 퍼집니다!',
            'effect': 'crystal_shimmer', 'notes': [392.0, 493.88, 587.33, 783.99],
        },
    )
    # Link Cenote Cave West (-92, 165, 5.4) -> West Sunset Café East (-182, 212, 8.1)
    winding_alley(
        mesh, inst_col, archetypes, 'Puente del Ocaso',
        [(-92.0, 165.0, 5.4), (-125.0, 184.0, 6.4), (-155.0, 202.0, 7.5), (-182.0, 212.0, 8.1)],
        base_width=4.4, bump_amp=0.26, bump_cycles=3.5, wobble_amp=1.7, houses=True, house_every=5,
        lantern_color='peach', seed_offset=9, start_dir=(-1.0, 0.0), end_dir=(-1.0, 0.0),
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
    #    + Sky Meeting Room Sala Mirador (184, 182, 8.1) + Far-East Cliffs (X=+244)!
    # ------------------------------------------------------------------
    # Grand Supermarket Plaza (flush against East Lower Spine at x=60.6, y=42..74, z=-3.6!)
    deck(mesh, 'Plaza Supermercado', 60.6, 102.0, 42.0, 74.0, LOWER_CITY, pave=True)
    deck_rails(
        mesh, 60.6, 102.0, 42.0, 74.0, LOWER_CITY,
        openings={'west': [(42.0, 74.0)], 'east': [(55.6, 60.4)]},
        lamp_color='amber', sparse=True,
    )
    supermarket(mesh, collection, inst_col, materials, archetypes,
                'supermarket-grand', 'Supermercado Cempasúchil · 코코 슈퍼마켓', 84.0, 62.0, LOWER_CITY, angle=0.0)

    # Grand Meeting & Conference Center Plaza (Casa del Consejo) at (154, 62, -3.6)
    deck(mesh, 'Plaza del Consejo', 136.0, 174.0, 44.0, 82.0, LOWER_CITY, pave=True)
    deck_rails(
        mesh, 136.0, 174.0, 44.0, 82.0, LOWER_CITY,
        openings={'west': [(55.6, 60.4)], 'north': [(151.8, 156.2)]},
        lamp_color='aqua', sparse=True,
    )
    meeting_center(mesh, collection, materials,
                   'meeting-consejo', 'Casa del Consejo · 대회의실 센터', 154.0, 64.0, LOWER_CITY, angle=0.0, big=True)
    build_fountain(mesh, 154.0, 50.0, LOWER_CITY, radius=2.0, accent='aqua')
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'consejo-b1', 'Conference Garden Gazebo West', 142.0, 50.5, LOWER_CITY, -pi / 2)
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'consejo-b2', 'Conference Garden Gazebo East', 166.0, 50.5, LOWER_CITY, pi / 2)
    place_bench(inst_col, mesh.layout, archetypes, 'super-plaza-b1', 'Supermarket Courtyard Bench', 68.0, 46.5, LOWER_CITY, pi)
    place_bench(inst_col, mesh.layout, archetypes, 'super-plaza-b2', 'Supermarket East Bench', 96.0, 46.5, LOWER_CITY, pi)

    # Bumpy festive alley linking Grand Supermarket (102, 58, -3.6) -> Casa del Consejo (136, 58, -3.6)
    winding_alley(
        mesh, inst_col, archetypes, 'Paseo del Comercio',
        [(102.0, 58.0, LOWER_CITY), (119.0, 53.0, LOWER_CITY + 0.45), (136.0, 58.0, LOWER_CITY)],
        base_width=4.8, bump_amp=0.22, bump_cycles=2.5, wobble_amp=1.35, houses=True, house_every=4,
        lantern_color='amber', seed_offset=10, start_dir=(1.0, 0.0), end_dir=(1.0, 0.0),
        event_spec={
            'id': 'evt-comercio', 'title': 'Paseo del Comercio · 상업 거리 축제',
            'detail': '상점가 골목에 경쾌한 기타 리듬과 황금 불빛이 춤을 춥니다!',
            'effect': 'guitar_serenade',
        },
    )

    # GRAND CENTRAL TROLLEY STATION (Estación Central de los Muertos, 122, 122, 2.7 — Images 5, 6, 7!)
    grand_central_station(
        mesh, collection, inst_col, materials, archetypes,
        cx=122.0, cy=122.0, z=2.7,
        stair_overlays=[item for item in OVERLAYS if item.get('kind') == 'station-stair'],
    )

    # Plaza Fit Gym Deck (56, 84, 2.7) connecting East Lookout (36, 80, 2.7) -> Grand Central Station West South Portal (102, 113.75, 2.7)!
    deck(mesh, 'Plaza Fit Gym', 48.0, 66.0, 76.0, 94.0, 2.7, pave=True)
    deck_rails(
        mesh, 48.0, 66.0, 76.0, 94.0, 2.7,
        openings={
            'west': [(81.8, 86.2)],
            'east': [(83.7, 88.3)],
            'north': [(53.8, 58.2)],
        },
        lamp_color='aqua',
    )
    # Calisthenics pull-up bars & glowing fitness pads
    for px in (53.0, 59.0):
        mesh.box(px, 85.0, 2.7 + 1.3, 0.14, 0.14, 2.6, 'iron')
        column_plinth(mesh, px, 85.0, 2.7, 0.14, 0.14, shade='basalt', trim='bronze', height=0.24)
    mesh.box(56.0, 85.0, 2.7 + 2.55, 6.2, 0.12, 0.12, 'neon-gold')
    mesh.box(56.0, 85.0, 2.7 + 0.04, 8.0, 4.5, 0.08, 'teal')
    place_bench(inst_col, mesh.layout, archetypes, 'gym-bench', 'Plaza Fit Rest Bench West', 50.5, 79.0, 2.7, pi)
    place_bench(inst_col, mesh.layout, archetypes, 'gym-bench-e', 'Plaza Fit Rest Bench East', 61.5, 79.0, 2.7, pi)
    mesh.layout.add_spot(
        'plaza-fit-gym', 'Plaza Fit Gym', '야외 피트니스 & 칼리스데닉스 파크',
        56.0, 85.0, 2.7, 6.5, 'fitness', 'Do a Workout Set (+1 Rep)', False, 'workout',
    )

    winding_alley(
        mesh, inst_col, archetypes, 'Paseo del Gimnasio',
        [(36.0, 80.0, 2.7), (42.0, 82.0, 2.7), (48.0, 84.0, 2.7)],
        base_width=4.4, bump_amp=0.12, bump_cycles=1.5, wobble_amp=0.35, houses=False,
        lantern_color='aqua', seed_offset=11, start_dir=(1.0, 0.0), end_dir=(1.0, 0.0),
        event_spec={
            'id': 'evt-paseo-gimnasio', 'title': 'Paseo del Gimnasio · 활력의 산책길',
            'detail': '동쪽 전망대에서 피트니스 파크와 중앙역으로 이어지는 길에 경쾌한 리듬이 울립니다!',
            'effect': 'confetti_swirl',
        },
    )
    # Dedicated South-West portal into Grand Central Station (102.0, 113.75, 2.7), 16.5m clear of Rampa de la Ciudad Baja!
    winding_alley(
        mesh, inst_col, archetypes, 'Avenida de la Estación',
        [(66.0, 86.0, 2.7), (80.0, 96.0, 2.9), (91.0, 111.0, 2.8), (102.0, 113.75, 2.7)],
        base_width=4.6, bump_amp=0.20, bump_cycles=3.0, wobble_amp=1.2, houses=True, house_every=4,
        lantern_color='amber', seed_offset=12, start_dir=(1.0, 0.0), end_dir=(1.0, 0.0),
        event_spec={
            'id': 'evt-station-ave', 'title': 'Estación Central Approach',
            'detail': '중앙역의 거대한 시계 종소리와 함께 트램 출발 안내가 울려 퍼집니다!',
            'effect': 'station_bell', 'notes': [392.0, 523.25, 659.25],
        },
    )

    # Dedicated North-West portal into Grand Central Station (102.0, 130.25, 2.7), completely clear of Avenida de la Estación!
    winding_alley(
        mesh, inst_col, archetypes, 'Rampa de la Ciudad Baja',
        [(60.6, 151.5, LOWER_CITY), (76.0, 144.0, -1.4), (90.0, 132.5, 0.9), (102.0, 130.25, 2.7)],
        base_width=4.4, bump_amp=0.12, bump_cycles=2.0, wobble_amp=0.6, houses=False,
        lantern_color='amber', seed_offset=29, start_dir=(1.0, 0.0), end_dir=(1.0, 0.0),
        event_spec={
            'id': 'evt-ciudad-baja-ramp', 'title': 'Rampa de la Estación · 하층 도시 연결 램프',
            'detail': '아래 도시 회랑에서 중앙 기차역으로 바로 올라가는 환상의 등불 길입니다!',
            'effect': 'lanterns',
        },
    )

    # Café de la Estación right outside the East entrance of Grand Central Station (162, 122, 2.7)!
    deck(mesh, 'Café de la Estación', 142.0, 174.0, 108.0, 136.0, 2.7, pave=True)
    deck_rails(
        mesh, 142.0, 174.0, 108.0, 136.0, 2.7,
        openings={
            'west': [(108.0, 136.0)],
            'south': [(151.8, 156.2)],
            'east': [(119.7, 124.3)],
        },
        lamp_color='amber', sparse=True,
    )
    bespoke_cafe(mesh, collection, inst_col, materials, archetypes,
                 'cafe-estacion', 'Café de la Estación · 중앙역 카페', 162.0, 124.0, 2.7, angle=0.0, accent='teal')
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'estacion-cafe-gz', 'Station Café Gazebo', 148.0, 131.0, 2.7, 0.0)
    # Ramp connecting Casa del Consejo North (154, 82, -3.6) up to Café de la Estación South (154, 108, 2.7)!
    winding_alley(
        mesh, inst_col, archetypes, 'Cuesta del Consejo',
        [(154.0, 82.0, LOWER_CITY), (165.0, 91.5, -0.5), (162.0, 101.0, 1.4), (154.0, 108.0, 2.7)],
        base_width=4.4, bump_amp=0.14, bump_cycles=2.0, wobble_amp=0.6, houses=False,
        lantern_color='aqua', seed_offset=13, start_dir=(0.0, 1.0), end_dir=(0.0, 1.0),
        event_spec={
            'id': 'evt-cuesta-consejo', 'title': 'Cuesta del Consejo · 중앙역 오르막길',
            'detail': '회의실 광장에서 중앙역 카페로 오르는 길에 황금 꽃잎이 흩날립니다!',
            'effect': 'petal_whirl',
        },
    )

    # Marigold Vault Tunnel (56, 120, 5.4) + North Portal Plaza (y=132..144) — clean connections with ZERO wall/stair clipping!
    marigold_tunnel(mesh, cx=56.0, cy=120.0, z=5.4)
    winding_alley(
        mesh, inst_col, archetypes, 'Rampa del Túnel Sur',
        [(56.0, 94.0, 2.7), (56.0, 101.0, 4.1), (56.0, 108.0, 5.4)],
        base_width=4.4, bump_amp=0.06, bump_cycles=1.0, wobble_amp=0.15, houses=False,
        lantern_color='amber', seed_offset=30, start_dir=(0.0, 1.0), end_dir=(0.0, 1.0),
        event_spec={
            'id': 'evt-tunel-sur', 'title': 'Rampa del Túnel · 메리골드 터널 남쪽 관문',
            'detail': '메리골드 아치 터널로 올라가는 계단길에 따뜻한 금빛 안개가 피어오릅니다!',
            'effect': 'tunnel_glow', 'notes': [329.63, 415.30, 493.88],
        },
    )
    # Connect East Gallery NORTH edge (36.5, 138, 5.4) -> North Tunnel Plaza WEST edge (51.8, 142, 5.4) with smooth sweeping curve!
    winding_alley(
        mesh, inst_col, archetypes, 'Acceso Túnel',
        [(36.5, 138.0, 5.4), (39.5, 142.0, 5.42), (45.5, 142.0, 5.42), (51.8, 142.0, 5.4)],
        base_width=4.6, bump_amp=0.08, bump_cycles=1.5, wobble_amp=0.0, houses=False,
        lantern_color='peach', seed_offset=14, start_dir=(0.0, 1.0), end_dir=(1.0, 0.0),
        event_spec={
            'id': 'evt-acceso-tunel', 'title': 'Acceso del Túnel · 등불 아치 진입로',
            'detail': '동쪽 회랑과 메리골드 터널을 잇는 다리 위로 풍등이 떠오릅니다!',
            'effect': 'lanterns',
        },
    )
    # East Rest Lounge overlooking Grand Central Station's vaulted glass roof + Pergola Café Patio!
    deck(mesh, 'East Rest Lounge', 74.0, 92.0, 148.0, 166.0, 5.4, pave=True)
    deck_rails(
        mesh, 74.0, 92.0, 148.0, 166.0, 5.4,
        openings={
            'west': [(154.8, 159.2)],
            'east': [(149.8, 154.2), (158.4, 162.6)],
        },
        lamp_color='amber',
    )
    build_pergola(mesh, 83.0, 152.2, 5.4, w=7.0, d=4.2, angle=0.0, accent='neon-gold', fairy='aqua')
    place_bistro_seat(inst_col, mesh.layout, archetypes, 'east-lounge-b1', 'East Skyline Bistro 1', 80.5, 151.8, 5.4, 0.0, 'Sit & View Grand Station')
    place_bistro_seat(inst_col, mesh.layout, archetypes, 'east-lounge-b2', 'East Skyline Bistro 2', 85.5, 151.8, 5.4, 0.0, 'Sit & View Grand Station')
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'east-lounge-gz', 'East Skyline Flower Gazebo', 83.0, 163.5, 5.4, 0.0)
    mesh.layout.add_spot(
        'rest-lounge-east', 'East Rest Lounge', '동쪽 전망 휴식 라운지 · Mirador del Descanso',
        83.0, 156.0, 5.4, 5.5, 'rest', 'Sit & Enjoy Grand Station Vista', True, 'lanterns',
    )
    # Connect Estación Central North edge (108, 146, 2.7) -> East Rest Lounge East-South (92, 152, 5.4) (8.5m clear of Puente de Cristal!)
    winding_alley(
        mesh, inst_col, archetypes, 'Pasarela Norte Estación',
        [(108.0, 146.0, 2.7), (103.5, 152.0, 4.1), (92.0, 152.0, 5.4)],
        base_width=4.4, bump_amp=0.10, bump_cycles=1.5, wobble_amp=0.35, houses=False,
        lantern_color='aqua', seed_offset=31, start_dir=(0.0, 1.0), end_dir=(-1.0, 0.0),
        event_spec={
            'id': 'evt-pasarela-estacion', 'title': 'Pasarela de la Estación · 중앙역 북쪽 구름다리',
            'detail': '중앙역 유리 돔을 올려다보며 동쪽 전망 라운지로 이어지는 환상의 구름다리입니다!',
            'effect': 'alebrije_swoop',
        },
    )
    # Connect North Tunnel Plaza North edge (56, 146, 5.4) -> East Rest Lounge West edge (74, 157, 5.4)
    winding_alley(
        mesh, inst_col, archetypes, 'Sendero de los Arcos',
        [(56.0, 146.0, 5.4), (62.5, 154.5, 5.55), (74.0, 157.0, 5.4)],
        base_width=4.4, bump_amp=0.18, bump_cycles=2.5, wobble_amp=0.85, houses=True, house_every=4,
        lantern_color='peach', seed_offset=15, start_dir=(0.0, 1.0), end_dir=(1.0, 0.0),
        event_spec={
            'id': 'evt-arcos-east', 'title': 'Sendero de los Arcos · 아치 산책로',
            'detail': '화려한 불빛 아치 아래에서 소원을 담은 풍등이 밤하늘로 오릅니다!',
            'effect': 'lanterns',
        },
    )

    # Sky Conference Center (Sala Mirador, 184, 182, 8.1) + East Cable Car Terminal (166, 182, 8.1) + East Trolley Station (x=208 platform, x=210.5 track)!
    deck(mesh, 'Mirador del Consejo', 160.0, 208.0, 168.0, 232.0, 8.1, pave=True)
    deck_rails(
        mesh, 160.0, 208.0, 168.0, 232.0, 8.1,
        openings={
            'west': [(175.9, 180.1)],
            'north': [(177.6, 182.4), (195.7, 200.3)],
            'east': [(212.0, 224.0)],
        },
        lamp_color='fuchsia', sparse=True,
    )
    meeting_center(mesh, collection, materials,
                   'meeting-mirador', 'Sala Mirador · 스카이 전망 회의실', 184.0, 182.0, 8.1, angle=0.0, big=False)
    # Grounded twin-post sign portal and framed backing board for ESTACION ESTE (clear of east opening [212, 224])
    for px_sign, sgn in ((203.6, 1), (207.6, -1)):
        mesh.box(px_sign, 224.16, 8.1 + 2.98, 0.26, 0.26, 5.96, 'iron')
        place_pier_plinth(mesh, px_sign, 224.16, 8.1, 0.36, 0.36, height=0.48, shade='basalt')
        place_corbel(mesh, px_sign + sgn * 0.13, 224.16, 8.1 + 4.84, angle=sgn * pi / 2, width=0.85, depth=0.55, height=0.65)
        if mesh.layout is not None:
            mesh.layout.block(px_sign, 224.16, 8.1, 0.48, 0.48, 5.96)
    mesh.box(206.5, 224.16, 8.1 + 5.45, 6.2, 0.22, 1.00, 'indigo')
    mesh.box(206.5, 224.16, 8.1 + 6.00, 6.4, 0.28, 0.12, 'bronze')
    mesh.box(206.5, 224.16, 8.1 + 4.90, 6.4, 0.28, 0.12, 'bronze')
    sign(collection, materials, 'ESTACION ESTE', 206.5, 224.0, 8.1 + 5.2, 0.58, 'fuchsia')
    place_bench(inst_col, mesh.layout, archetypes, 'east-sky-b1', 'East Sky Terminal Bench', 202.0, 212.0, 8.1, pi / 2, 'Sit & Wait for Trolley')
    place_bench(inst_col, mesh.layout, archetypes, 'east-sky-b2', 'Sky Meeting Patio Bench', 172.0, 174.0, 8.1, 0.0)
    mesh.layout.add_spot(
        'sky-rest-east', 'Sendero de los Arcos · Sky Terrace', '동쪽 스카이 전망대 & 케이블카 승강장',
        168.0, 182.0, 8.1, 6.2, 'rest', 'Enjoy Sky Panorama & Cable Car', True, 'firework_festive',
    )

    # Far-East Bumpy Cliffside Alley reaching X = +244! Passing cleanly UNDER soaring East Trolley Viaduct (z=14.4) into Mirador North (198, 232)!
    winding_alley(
        mesh, inst_col, archetypes, 'Callejón del Reloj',
        [(174.0, 122.0, 2.7), (218.0, 132.0, 4.4), (244.0, 162.0, 6.0), (244.0, 204.0, 7.2), (228.0, 240.0, 8.0), (200.0, 244.0, 8.1), (198.0, 232.0, 8.1)],
        base_width=4.6, bump_amp=0.32, bump_cycles=4.5, wobble_amp=2.0, houses=True, house_every=3,
        lantern_color='fuchsia', seed_offset=16, start_dir=(1.0, 0.0), end_dir=(0.0, -1.0),
        event_spec={
            'id': 'evt-reloj-cliff', 'title': 'Callejón del Reloj · 시계탑 절벽 골목',
            'detail': '동쪽 절벽 끝 구불구불한 골목에서 화려한 코코 불꽃놀이가 펼쳐집니다!',
            'effect': 'alebrije_swoop', 'notes': [293.66, 369.99, 440.0, 587.33],
        },
    )
    # Direct elevated sky-walk arcing cleanly OVER the northbound Trolley exit (z=3.2 at x=132 -> 5.6m clearance!)
    winding_alley(
        mesh, inst_col, archetypes, 'Puente de Cristal',
        [(92.0, 160.5, 5.4), (128.0, 168.0, 8.8), (160.0, 178.0, 8.1)],
        base_width=4.2, bump_amp=0.16, bump_cycles=2.0, wobble_amp=0.9, houses=False,
        lantern_color='aqua', seed_offset=17, start_dir=(1.0, 0.0), end_dir=(1.0, 0.0),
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

    # Grand Bumpy Candlelit Bridge & Hill Trail from Crown Overlook (0, 163, 8.1) -> Gran Panteón (0, 296, 11.7)
    winding_alley(
        mesh, inst_col, archetypes, 'Camino del Panteón',
        [(0.0, 163.0, 8.1), (-5.5, 205.0, 9.6), (4.5, 252.0, 10.6), (0.0, 296.0, 11.7)],
        base_width=5.4, bump_amp=0.28, bump_cycles=4.5, wobble_amp=1.5, houses=True, house_every=3,
        lantern_color='amber', seed_offset=18, start_dir=(0.0, 1.0), end_dir=(0.0, 1.0),
        event_spec={
            'id': 'evt-panteon-walk', 'title': 'Camino del Panteón · 촛불의 언덕길',
            'detail': '수백 개의 황금 촛불이 차례로 빛나며 기억의 멜로디가 울려 퍼집니다!',
            'effect': 'shrine_lanterns', 'notes': [261.63, 329.63, 392.0, 523.25],
        },
    )

    # Connect Lower City North-West (-66.8, 229, -3.6) -> Barrio de los Artistas (-80, 322, 11.7) cleanly south & west of y=240 hillside houses!
    winding_alley(
        mesh, inst_col, archetypes, 'Subida de los Artistas',
        [(-66.8, 229.0, LOWER_CITY), (-84.0, 225.5, -2.0), (-98.0, 252.0, 2.0), (-96.0, 288.0, 7.2), (-80.0, 322.0, 11.7)],
        base_width=3.2, bump_amp=0.20, bump_cycles=3.5, wobble_amp=1.1, houses=True, house_every=4,
        lantern_color='fuchsia', seed_offset=32, start_dir=(-1.0, 0.0), end_dir=(0.0, 1.0),
        event_spec={
            'id': 'evt-subida-artistas', 'title': 'Subida de los Artistas · 예술가 언덕 계단길',
            'detail': '하층 도시 북쪽 끝에서 별빛 예술가 마을로 오르는 환상적인 꽃길입니다!',
            'effect': 'confetti_swirl', 'notes': [329.63, 392.0, 493.88, 659.25],
        },
    )
    # Connect Lower City North-East (93.6, 229, -3.6) -> Estación Panteón Norte South (92, 330, 11.7)!
    winding_alley(
        mesh, inst_col, archetypes, 'Subida del Panteón Este',
        [(93.6, 229.0, LOWER_CITY), (112.0, 248.0, 1.0), (108.0, 290.0, 6.8), (92.0, 330.0, 11.7)],
        base_width=3.2, bump_amp=0.20, bump_cycles=3.5, wobble_amp=1.2, houses=True, house_every=4,
        lantern_color='amber', seed_offset=33, start_dir=(1.0, 0.0), end_dir=(0.0, 1.0),
        event_spec={
            'id': 'evt-subida-panteon-e', 'title': 'Subida del Panteón · 북쪽 성소 오르막길',
            'detail': '아래 도시에서 북쪽 트램역과 음악당으로 곧장 오르는 별빛 다리입니다!',
            'effect': 'lanterns', 'notes': [293.66, 369.99, 440.0, 587.33],
        },
    )

    # NW Artist Barrio Plaza & Café Estrella Norte (-92, 342, 11.7) with complete perimeter railings!
    deck(mesh, 'Barrio de los Artistas', -112.0, -72.0, 322.0, 362.0, 11.7, pave=True)
    deck_rails(
        mesh, -112.0, -72.0, 322.0, 362.0, 11.7,
        openings={
            'west': [(339.7, 344.3), (351.6, 356.4)],
            'south': [(-100.4, -95.6), (-81.6, -78.4)],
            'east': [(337.7, 342.3)],
        },
        lamp_color='fuchsia', sparse=True,
    )
    bespoke_cafe(mesh, collection, inst_col, materials, archetypes,
                 'cafe-estrella', 'Café Estrella Norte · 별빛 카페', -92.0, 348.0, 11.7, angle=0.0, accent='indigo')
    build_fountain(mesh, -92.0, 332.5, 11.7, radius=2.1, accent='aqua')
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'artist-b1', 'Artist Square Gazebo West', -104.0, 334.0, 11.7, -pi / 2)
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'artist-b2', 'Artist Square Gazebo East', -80.0, 334.0, 11.7, pi / 2)
    place_bench(inst_col, mesh.layout, archetypes, 'artist-b3', 'Artist Square Fountain Bench', -92.0, 326.5, 11.7, pi)
    # Connect Gran Panteón West (-26, 324, 11.7) -> Artist Barrio East (-72, 340, 11.7)
    winding_alley(
        mesh, inst_col, archetypes, 'Callejón de los Artistas',
        [(-26.0, 324.0, 11.7), (-49.0, 316.0, 12.1), (-72.0, 340.0, 11.7)],
        base_width=4.6, bump_amp=0.28, bump_cycles=3.0, wobble_amp=1.6, houses=True, house_every=4,
        lantern_color='fuchsia', seed_offset=19, start_dir=(-1.0, 0.0), end_dir=(-1.0, 0.0),
        event_spec={
            'id': 'evt-artists-alley', 'title': 'Callejón de los Artistas · 예술가 골목',
            'detail': '형광빛 알레브리헤 조각과 오색 꽃가루가 골목에 쏟아집니다!',
            'effect': 'confetti_swirl',
        },
    )
    # Connect Cenote Cave North (-82, 176, 5.4) -> NW Artist Barrio South (-98, 322, 11.7) (well clear of Mirador Norte & Subida Artistas!)
    winding_alley(
        mesh, inst_col, archetypes, 'Sendero de los Alebrijes',
        [(-82.0, 176.0, 5.4), (-118.0, 228.0, 8.2), (-120.0, 276.0, 10.2), (-98.0, 322.0, 11.7)],
        base_width=4.8, bump_amp=0.34, bump_cycles=5.0, wobble_amp=1.8, houses=True, house_every=3,
        lantern_color='aqua', seed_offset=20, start_dir=(0.0, 1.0), end_dir=(0.0, 1.0),
        event_spec={
            'id': 'evt-alebrije-trail', 'title': 'Sendero de los Alebrijes · 정령의 길',
            'detail': '거대한 네온 날개 알레브리헤가 머리 위를 선회하며 빛의 가루를 뿌립니다!',
            'effect': 'alebrije_swoop',
        },
    )

    # NE Fiesta Concert Plaza (118, 388, 11.7) + North Trolley Station (92, 345, 11.7) — flush along y=368 (ZERO overlapping decks!)
    deck(mesh, 'Estación Panteón Norte', 76.0, 108.0, 330.0, 368.0, 11.7, pave=True)
    deck_rails(
        mesh, 76.0, 108.0, 330.0, 368.0, 11.7,
        openings={
            'south': [(90.4, 93.6)],
            'west': [(333.6, 338.4), (342.4, 347.6)],
            'east': [(342.4, 347.6)],
            'north': [(96.0, 108.0)],
        },
        lamp_color='neon-gold', sparse=True,
    )
    # Station canopy arches, grounded columns/eaves beams & visible tram rails oriented cleanly along the East-West trolley track (y=345)
    for ty in (344.15, 345.85):
        mesh.box(92.0, ty, 11.7 + 0.05, 32.0, 0.12, 0.06, 'gold')
    for sy_col in (-7.38, 7.38):
        mesh.box(92.0, 345.0 + sy_col, 11.7 + 4.4, 16.6, 0.42, 0.34, 'iron')
    for rx in (84.0, 92.0, 100.0):
        arch(mesh, frame(rx, 345.0, pi / 2), 0, 11.7 + 4.4, 7.2, 4.2, 0.36, 0.44, 'iron', segs=12, base=11.7)
        arch(mesh, frame(rx, 345.0, pi / 2), 0, 11.7 + 4.4, 6.9, 3.9, 0.10, 0.14, 'neon-gold', segs=12)
    # Grounded twin-post sign portal framing the west trolley opening [342.4, 347.6] for ESTACION NORTE
    for py_sign, sgn, c_ang in ((341.4, 1, pi), (348.6, -1, 0.0)):
        mesh.box(76.36, py_sign, 11.7 + 2.98, 0.26, 0.26, 5.96, 'iron')
        place_pier_plinth(mesh, 76.36, py_sign, 11.7, 0.36, 0.36, height=0.48, shade='basalt')
        place_corbel(mesh, 76.36, py_sign + sgn * 0.13, 11.7 + 4.82, angle=c_ang, width=0.85, depth=0.55, height=0.65)
        if mesh.layout is not None:
            mesh.layout.block(76.36, py_sign, 11.7, 0.48, 0.48, 5.96)
    mesh.box(76.36, 345.0, 11.7 + 5.45, 0.22, 7.2, 1.05, 'indigo')
    mesh.box(76.36, 345.0, 11.7 + 6.02, 0.28, 7.4, 0.12, 'bronze')
    mesh.box(76.36, 345.0, 11.7 + 4.88, 0.28, 7.4, 0.12, 'bronze')
    sign(collection, materials, 'ESTACION NORTE', 76.2, 345.0, 11.7 + 5.2, 0.62, 'neon-gold', rot_z=-pi / 2)
    place_bench(inst_col, mesh.layout, archetypes, 'north-st-b1', 'North Station Bench', 82.0, 353.0, 11.7, 0.0, 'Sit & Wait for Trolley')
    fiesta_concert_stage(mesh, collection, inst_col, materials, archetypes, cx=118.0, cy=388.0, z=11.7)
    # Connect Gran Panteón East (26, 324, 11.7) -> North Station West pedestrian portal (76, 336, 11.7, clear of y=345 trolley tracks!)
    winding_alley(
        mesh, inst_col, archetypes, 'Paseo de la Música',
        [(26.0, 324.0, 11.7), (50.0, 318.0, 12.0), (76.0, 336.0, 11.7)],
        base_width=4.8, bump_amp=0.26, bump_cycles=3.0, wobble_amp=1.6, houses=True, house_every=4,
        lantern_color='amber', seed_offset=21, start_dir=(1.0, 0.0), end_dir=(1.0, 0.0),
        event_spec={
            'id': 'evt-musica-lane', 'title': 'Paseo de la Música · 마리아치 행진',
            'detail': '트럼펫과 기타의 화음이 울리며 밤하늘에 불꽃이 피어납니다!',
            'effect': 'concert_finale', 'notes': [293.66, 369.99, 440.0, 587.33, 739.99],
        },
    )
    # Connect East Sky Meeting Terrace North (180, 232, 8.1) -> North-East Barrio (140, 376, 11.7), clear of Callejón del Reloj & Trolley!
    winding_alley(
        mesh, inst_col, archetypes, 'Camino de las Linternas',
        [(180.0, 232.0, 8.1), (184.0, 274.0, 9.4), (222.0, 316.0, 10.6), (212.0, 356.0, 11.4), (140.0, 376.0, 11.7)],
        base_width=4.8, bump_amp=0.34, bump_cycles=5.0, wobble_amp=2.2, houses=True, house_every=3,
        lantern_color='peach', seed_offset=22, start_dir=(0.0, 1.0), end_dir=(-1.0, 0.0),
        event_spec={
            'id': 'evt-linternas-ne', 'title': 'Camino de las Linternas · 동북부 등불 절벽길',
            'detail': '수십 개의 주황빛 풍등이 절벽 너머로 환상적인 물결을 이룹니다!',
            'effect': 'alebrije_swoop',
        },
    )

    # FAR-NORTH SUMMIT: Mirador de las Estrellas (X: -36..+36, Y: 454..490, Z: 18.9) — True 500m North!
    deck(mesh, 'Mirador de las Estrellas', -36.0, 36.0, 454.0, 490.0, 18.9, pave=True)
    deck_rails(
        mesh, -36.0, 36.0, 454.0, 490.0, 18.9,
        openings={'west': [(467.6, 472.4)], 'east': [(467.6, 472.4)], 'north': [(-4.8, 4.8)]},
        lamp_color='fuchsia', sparse=True,
    )
    aqueduct(mesh, -34, 472, 34, 472, 18.4, -20, 8.0, 6, ('basalt', 'indigo', 'gold'), glow_trim='fuchsia')
    # Grand Starlight Wishing Archway & Panoramic Benches!
    arch(mesh, frame(0, 482, 0), 0, 18.9 + 1.2, 8.5, 7.2, 0.75, 1.5, 'indigo', segs=16, base=18.9)
    arch(mesh, frame(0, 481.2, 0), 0, 18.9 + 1.2, 8.5, 7.2, 0.18, 0.22, 'neon-gold', segs=16, base=18.9, collide=False)
    arch(mesh, frame(0, 481.2, 0), 0, 18.9 + 1.2, 7.8, 6.5, 0.16, 0.20, 'fuchsia', segs=16, base=18.9, collide=False)
    # Framed crest backing board anchored down onto the Wishing Arch extrados
    mesh.box(0.0, 481.20, 18.9 + 9.55, 12.4, 0.30, 1.15, 'indigo')
    mesh.box(0.0, 481.20, 18.9 + 10.18, 12.8, 0.38, 0.14, 'gold')
    mesh.box(0.0, 481.20, 18.9 + 8.92, 12.8, 0.38, 0.14, 'gold')
    mesh.box(0.0, 481.65, 18.9 + 9.10, 3.6, 0.80, 0.45, 'indigo')
    for sx_strut in (-5.6, -2.8, 2.8, 5.6):
        z_extrados = 18.9 + 1.2 + 7.95 * sqrt(max(0.0, 1.0 - (sx_strut / 9.25) ** 2))
        z_board_bot = 18.9 + 8.95
        sh = max(0.30, z_board_bot - (z_extrados - 0.20))
        mesh.box(sx_strut, 481.65, (z_extrados - 0.20) + sh * 0.5, 0.34, 1.05, sh, 'iron')
    sign(collection, materials, 'MIRADOR DE LAS ESTRELLAS', 0, 481.0, 18.9 + 9.3, 0.72, 'cream')
    for bx in (-22.0, -10.0, 10.0, 22.0):
        place_bench(inst_col, mesh.layout, archetypes, f'summit-b-{int(bx+30)}', 'Starlight Summit Bench',
                    bx, 485.0, 18.9, 0.0, 'Sit & Gaze Over the 4x City')
    # Enterable Starlight Observatory Café (Café Mirador de las Estrellas) + Starlight Fountain!
    bespoke_cafe(mesh, collection, inst_col, materials, archetypes,
                 'cafe-estrellas-summit', 'Café Mirador de las Estrellas · 별빛 정상 카페',
                 -22.5, 461.5, 18.9, angle=pi, accent='indigo')
    build_fountain(mesh, 22.5, 468.5, 18.9, radius=2.3, accent='fuchsia')
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'summit-gazebo-e', 'Starlight Fountain Gazebo',
                       22.5, 475.5, 18.9, 0.0, 'Sit Under the Starlight Dome')
    mesh.layout.add_spot(
        'starlight-summit', 'Mirador de las Estrellas',
        '별빛 정상 전망대 · 4배 확장 도시 파노라마 & 케이블카 종점',
        0.0, 474.0, 18.9, 9.0, 'shrine', 'Launch Grand Starlight Fireworks Finale', False, 'concert_finale',
    )
    mesh.layout.gothicModules.extend([
        {
            'id': 'gothic-viaduct-north', 'kind': 'arched-viaduct',
            'x': 0, 'north': 518, 'floor': 18.9, 'width': 6.8, 'length': 57,
            'pierBase': -20.25, 'archBays': 4, 'glassColor': '#ffd27d', 'farLod': True,
            'region': 'Viaducto Gótico',
        },
        {
            'id': 'gothic-courtyard-gate', 'kind': 'pointed-archway',
            'x': 0, 'north': 547, 'floor': 18.9, 'openingWidth': 6.4, 'height': 8.6,
            'depth': 2.0, 'pierWidth': 1.0, 'glassColor': '#5c8cff',
            'region': 'Portal del Castillo',
        },
        {
            'id': 'gothic-grand-courtyard', 'kind': 'castle-courtyard',
            'x': 0, 'north': 563, 'floor': 18.9, 'width': 36, 'depth': 34,
            'pierBase': -20.25, 'southOpening': 6.8, 'northOpening': 30.2,
            'glassColor': '#ffd27d', 'farLod': True, 'region': 'Patio del Castillo',
        },
        {
            'id': 'gothic-courtyard-north-wall-w', 'kind': 'crenellated-parapet',
            'x': -8.75, 'north': 580.3, 'floor': 18.9, 'length': 6.2,
            'height': 1.45, 'thickness': 0.56,
        },
        {
            'id': 'gothic-courtyard-north-wall-e', 'kind': 'crenellated-parapet',
            'x': 8.75, 'north': 580.3, 'floor': 18.9, 'length': 6.2,
            'height': 1.45, 'thickness': 0.56,
        },
        {
            'id': 'gothic-hall-portal', 'kind': 'pointed-archway',
            'x': 0, 'north': 580, 'floor': 18.9, 'openingWidth': 6.0, 'height': 7.8,
            'depth': 1.8, 'pierWidth': 0.9, 'glassColor': '#d9487b',
            'region': 'Salón de las Velas',
        },
        {
            'id': 'gothic-candlelit-hall', 'kind': 'candlelit-hall',
            'x': 0, 'north': 592.5, 'floor': 18.9, 'width': 10, 'length': 26,
            'height': 8.4, 'pierBase': -20.25, 'southOpening': 6, 'glassColor': '#d9487b',
            'secondaryColor': '#5c8cff', 'candleColor': '#ffd27d', 'farLod': True,
            'region': 'Salón de las Velas',
        },
        {
            'id': 'gothic-stair-west', 'kind': 'gothic-staircase',
            'x': -13.5, 'north': 584.8, 'floor': 18.9, 'width': 3.0, 'run': 9.6,
            'rise': 4.8, 'landingDepth': 1.4, 'pierBase': -20.25,
            'glassColor': '#ffd27d', 'region': 'Escalera Oeste',
        },
        {
            'id': 'gothic-stair-east', 'kind': 'gothic-staircase',
            'x': 13.5, 'north': 584.8, 'floor': 18.9, 'width': 3.0, 'run': 9.6,
            'rise': 4.8, 'landingDepth': 1.4, 'pierBase': -20.25,
            'glassColor': '#ffd27d', 'region': 'Escalera Este',
        },
        {
            'id': 'gothic-gallery-west', 'kind': 'ribbed-corridor',
            'x': -13.5, 'north': 598.66, 'floor': 23.7, 'width': 3.6, 'length': 15.32,
            'height': 4.8, 'openArcade': True, 'pierBase': -20.25,
            'glassColor': '#d9487b', 'region': 'Galería Oeste',
        },
        {
            'id': 'gothic-gallery-east', 'kind': 'ribbed-corridor',
            'x': 13.5, 'north': 598.66, 'floor': 23.7, 'width': 3.6, 'length': 15.32,
            'height': 4.8, 'openArcade': True, 'pierBase': -20.25,
            'glassColor': '#5c8cff', 'region': 'Galería Este',
        },
        {
            'id': 'gothic-rampart-north-west', 'kind': 'crenellated-parapet',
            'x': -8.89, 'north': 610.2, 'floor': 23.7, 'length': 13.42,
            'height': 1.45, 'thickness': 0.56, 'walkwayWidth': 3.6,
            'southParapet': True, 'southOpening': 4.56, 'southOpeningOffset': -4.61,
            'pierBase': -20.25, 'region': 'Almena Norte',
            'northOpening': 2.4, 'northOpeningOffset': -4.61,
        },
        {
            'id': 'gothic-rampart-north-east', 'kind': 'crenellated-parapet',
            'x': 8.89, 'north': 610.2, 'floor': 23.7, 'length': 13.42,
            'height': 1.45, 'thickness': 0.56, 'walkwayWidth': 3.6,
            'southParapet': True, 'southOpening': 4.56, 'southOpeningOffset': 4.61,
            'pierBase': -20.25, 'region': 'Almena Norte',
            'northOpening': 2.4, 'northOpeningOffset': 4.61,
        },
        {
            'id': 'gothic-balcony-west', 'kind': 'gothic-balcony',
            'x': -17.0, 'north': 608.1, 'floor': 23.7, 'yaw': 1.5708,
            'width': 3.2, 'depth': 3.2, 'pierBase': -20.25, 'region': 'Balcón Oeste',
        },
        {
            'id': 'gothic-balcony-east', 'kind': 'gothic-balcony',
            'x': 17.0, 'north': 608.1, 'floor': 23.7, 'yaw': -1.5708,
            'width': 3.2, 'depth': 3.2, 'pierBase': -20.25, 'region': 'Balcón Este',
        },
        {
            'id': 'gothic-stair-tower', 'kind': 'gothic-staircase',
            'x': 0, 'north': 613.5, 'floor': 23.7, 'width': 3.8, 'run': 9.0,
            'rise': 6.0, 'landingDepth': 2.8, 'topLandingDepth': 1.8, 'pierBase': -20.25,
            'groundBottomLanding': True, 'glassColor': '#5c8cff',
            'region': 'Escalera de la Torre',
        },
        {
            'id': 'gothic-clock-tower', 'kind': 'clock-astronomy-tower',
            'x': 0, 'north': 625, 'floor': 18.9, 'foundationBase': -20.25,
            'width': 10.4, 'shaftHeight': 10.8, 'upperDeckHeight': 15.3, 'spireHeight': 16.0,
            'entrySide': 'south', 'entryWidth': 3.8, 'clockColor': '#ffd27d', 'glassColor': '#5c8cff',
            'farLod': True, 'region': 'Torre del Reloj y Astronomía',
        },
        {
            'id': 'gothic-turret-sw', 'kind': 'conical-turret',
            'x': -18.8, 'north': 547, 'floor': 18.9, 'foundationBase': -20.25,
            'radius': 3.2, 'shaftHeight': 14.0, 'spireHeight': 10.5,
            'walkableDeck': True, 'entrySide': 'east', 'entryWidth': 2, 'entryOffset': 0.4,
            'glassColor': '#d9487b', 'farLod': True, 'region': 'Torreón Suroeste',
        },
        {
            'id': 'gothic-turret-se', 'kind': 'conical-turret',
            'x': 18.8, 'north': 547, 'floor': 18.9, 'foundationBase': -20.25,
            'radius': 3.2, 'shaftHeight': 14.0, 'spireHeight': 10.5,
            'walkableDeck': True, 'entrySide': 'west', 'entryWidth': 2, 'entryOffset': 0.4,
            'glassColor': '#5c8cff', 'farLod': True, 'region': 'Torreón Sureste',
        },
        {
            'id': 'gothic-turret-nw', 'kind': 'conical-turret',
            'x': -18.8, 'north': 613.38, 'floor': 18.9, 'foundationBase': -20.25,
            'radius': 3.4, 'shaftHeight': 16.5, 'spireHeight': 12.0,
            'walkableDeck': True, 'entrySide': 'east', 'entryWidth': 2, 'entryOffset': 0.98,
            'glassColor': '#5c8cff', 'farLod': True, 'region': 'Torreón Noroeste',
        },
        {
            'id': 'gothic-turret-ne', 'kind': 'conical-turret',
            'x': 18.8, 'north': 613.38, 'floor': 18.9, 'foundationBase': -20.25,
            'radius': 3.4, 'shaftHeight': 16.5, 'spireHeight': 12.0,
            'walkableDeck': True, 'entrySide': 'west', 'entryWidth': 2, 'entryOffset': 0.98,
            'glassColor': '#d9487b', 'farLod': True, 'region': 'Torreón Noreste',
        },
        {
            'id': 'gothic-window-w1', 'kind': 'stained-glass-window',
            'x': -18.28, 'north': 558, 'floor': 20.25, 'yaw': 1.5708,
            'width': 3.0, 'height': 5.2, 'glassColor': '#d9487b', 'secondaryColor': '#5c8cff',
        },
        {
            'id': 'gothic-window-w2', 'kind': 'stained-glass-window',
            'x': -18.28, 'north': 570, 'floor': 20.25, 'yaw': 1.5708,
            'width': 3.0, 'height': 5.2, 'glassColor': '#5c8cff', 'secondaryColor': '#ffd27d',
        },
        {
            'id': 'gothic-window-e1', 'kind': 'stained-glass-window',
            'x': 18.28, 'north': 558, 'floor': 20.25, 'yaw': -1.5708,
            'width': 3.0, 'height': 5.2, 'glassColor': '#5c8cff', 'secondaryColor': '#d9487b',
        },
        {
            'id': 'gothic-window-e2', 'kind': 'stained-glass-window',
            'x': 18.28, 'north': 570, 'floor': 20.25, 'yaw': -1.5708,
            'width': 3.0, 'height': 5.2, 'glassColor': '#d9487b', 'secondaryColor': '#ffd27d',
        },
        {
            'id': 'gothic-stair-turret-sw-1', 'kind': 'gothic-staircase',
            'x': -9.8, 'north': 556.08, 'floor': 18.9, 'yaw': 3.1416,
            'width': 2.0, 'run': 14.8, 'rise': 10.9, 'bottomLandingDepth': 1.6,
            'topLandingDepth': 0, 'glassColor': '#d9487b', 'region': 'Torreón Suroeste',
        },
        {
            'id': 'gothic-stair-turret-sw-2', 'kind': 'gothic-staircase',
            'x': -12.9, 'north': 547.4, 'floor': 29.8, 'yaw': 1.5708,
            'width': 2.0, 'run': 4.2, 'rise': 3.1, 'bottomLandingDepth': 2.0,
            'bottomLandingRailSides': ['left', 'back'],
            'topLandingDepth': 0.6, 'pierBase': -20.25, 'bottomPierBase': -20.25,
            'glassColor': '#d9487b', 'region': 'Torreón Suroeste',
        },
        {
            'id': 'gothic-stair-turret-se-1', 'kind': 'gothic-staircase',
            'x': 9.8, 'north': 556.08, 'floor': 18.9, 'yaw': 3.1416,
            'width': 2.0, 'run': 14.8, 'rise': 10.9, 'bottomLandingDepth': 1.6,
            'topLandingDepth': 0, 'glassColor': '#5c8cff', 'region': 'Torreón Sureste',
        },
        {
            'id': 'gothic-stair-turret-se-2', 'kind': 'gothic-staircase',
            'x': 12.9, 'north': 547.4, 'floor': 29.8, 'yaw': -1.5708,
            'width': 2.0, 'run': 4.2, 'rise': 3.1, 'bottomLandingDepth': 2.0,
            'bottomLandingRailSides': ['right', 'back'],
            'topLandingDepth': 0.6, 'pierBase': -20.25, 'bottomPierBase': -20.25,
            'glassColor': '#5c8cff', 'region': 'Torreón Sureste',
        },
        {
            'id': 'gothic-stair-turret-nw-1', 'kind': 'gothic-staircase',
            'x': -8.6, 'north': 611.76, 'floor': 23.7, 'yaw': -1.5708,
            'width': 2.0, 'run': 7.6, 'rise': 5.6, 'bottomLandingDepth': 2.2,
            'bottomLandingRailSides': ['left', 'back'],
            'topLandingDepth': 0, 'pierBase': -20.25, 'groundBottomLanding': True,
            'glassColor': '#5c8cff', 'region': 'Torreón Noroeste',
        },
        {
            'id': 'gothic-landing-turret-nw', 'kind': 'gothic-balcony',
            'x': -3.8, 'north': 613.06, 'floor': 29.3, 'yaw': -1.5708,
            'width': 4.64, 'depth': 2.0, 'pierBase': -20.25, 'region': 'Torreón Noroeste',
        },
        {
            'id': 'gothic-stair-turret-nw-2', 'kind': 'gothic-staircase',
            'x': -9.1, 'north': 614.36, 'floor': 29.3, 'yaw': 1.5708,
            'width': 2.0, 'run': 8.6, 'rise': 6.1, 'bottomLandingDepth': 0,
            'topLandingDepth': 2.0, 'pierBase': -20.25, 'glassColor': '#5c8cff',
            'region': 'Torreón Noroeste',
        },
        {
            'id': 'gothic-stair-turret-ne-1', 'kind': 'gothic-staircase',
            'x': 8.6, 'north': 611.76, 'floor': 23.7, 'yaw': 1.5708,
            'width': 2.0, 'run': 7.6, 'rise': 5.6, 'bottomLandingDepth': 2.2,
            'bottomLandingRailSides': ['right', 'back'],
            'topLandingDepth': 0, 'pierBase': -20.25, 'groundBottomLanding': True,
            'glassColor': '#d9487b', 'region': 'Torreón Noreste',
        },
        {
            'id': 'gothic-landing-turret-ne', 'kind': 'gothic-balcony',
            'x': 3.8, 'north': 613.06, 'floor': 29.3, 'yaw': 1.5708,
            'width': 4.64, 'depth': 2.0, 'pierBase': -20.25, 'region': 'Torreón Noreste',
        },
        {
            'id': 'gothic-stair-turret-ne-2', 'kind': 'gothic-staircase',
            'x': 9.1, 'north': 614.36, 'floor': 29.3, 'yaw': -1.5708,
            'width': 2.0, 'run': 8.6, 'rise': 6.1, 'bottomLandingDepth': 0,
            'topLandingDepth': 2.0, 'pierBase': -20.25, 'glassColor': '#d9487b',
            'region': 'Torreón Noreste',
        },
    ])

    # Twin Far-North Bumpy Panoramic Climbing Loops connecting NW & NE Barrios up to Mirador de las Estrellas!
    winding_alley(
        mesh, inst_col, archetypes, 'Arco de las Estrellas Oeste',
        [(-112.0, 354.0, 11.7), (-186.0, 386.0, 13.8), (-216.0, 434.0, 15.8), (-125.0, 466.0, 17.6), (-36.0, 470.0, 18.9)],
        base_width=4.8, bump_amp=0.34, bump_cycles=5.5, wobble_amp=2.2, houses=True, house_every=3,
        lantern_color='fuchsia', seed_offset=23, start_dir=(-1.0, 0.0), end_dir=(1.0, 0.0),
        event_spec={
            'id': 'evt-north-west-ridge', 'title': 'Arco de las Estrellas · 서북부 별빛 능선',
            'detail': '밤하늘의 오로라와 꽃잎 폭포가 정상으로 향하는 길을 비춥니다!',
            'effect': 'alebrije_swoop',
        },
    )
    winding_alley(
        mesh, inst_col, archetypes, 'Arco de las Estrellas Este',
        [(140.0, 396.0, 11.7), (206.0, 424.0, 14.2), (168.0, 464.0, 16.8), (96.0, 474.0, 18.0), (36.0, 470.0, 18.9)],
        base_width=4.8, bump_amp=0.34, bump_cycles=5.5, wobble_amp=2.2, houses=True, house_every=3,
        lantern_color='aqua', seed_offset=24, start_dir=(1.0, 0.0), end_dir=(-1.0, 0.0),
        event_spec={
            'id': 'evt-north-east-ridge', 'title': 'Arco de las Estrellas · 동북부 별빛 능선',
            'detail': '환상의 나라 파노라마 위로 축제의 대불꽃이 터져 오릅니다!',
            'effect': 'firework_festive',
        },
    )

    # Crown Overlook West Cable Car Hub Platform (flush against Crown Overlook at x=-19.0!)
    # Open South edge at x∈[-26.2,-21.8] so Puente del Teleférico stays cleanly south of West Hills 162m!
    deck(mesh, 'Teleférico Corona', -30.0, -19.0, 154.0, 162.0, 8.1, pave=True)
    deck_rails(
        mesh, -30.0, -19.0, 154.0, 162.0, 8.1,
        openings={'east': [(155.0, 160.2)], 'south': [(-26.2, -21.8)]},
        lamp_color='aqua',
    )
    # Framed backing board mounted cleanly atop the Crown Hub diagonal gantry crossbeam at (-20.5, 157.5)
    mesh.box(-20.5 + 0.10, 157.5 + 0.10, 15.52, 5.4, 0.24, 0.86, 'indigo', -pi / 4)
    mesh.box(-20.5 + 0.10, 157.5 + 0.10, 15.98, 5.5, 0.30, 0.10, 'bronze', -pi / 4)
    mesh.box(-20.5 + 0.10, 157.5 + 0.10, 15.06, 5.5, 0.30, 0.10, 'bronze', -pi / 4)
    sign(collection, materials, 'TELEFERICO', -20.5, 157.5, 15.32, 0.45, 'aqua', rot_z=-pi / 4)
    place_bench(inst_col, mesh.layout, archetypes, 'cable-hub-b', 'Teleférico Waiting Bench', -28.2, 158.0, 8.1, -pi / 2, 'Sit & Watch Cable Cars')
    # Connect Teleférico Corona South (-24, 154, 8.1) -> Cenote Crystal Cave East (-72, 165, 5.4), clear of West Hills 162m AND Sendero del Cenote!
    winding_alley(
        mesh, inst_col, archetypes, 'Puente del Teleférico',
        [(-24.0, 154.0, 8.1), (-26.0, 148.5, 7.6), (-50.0, 149.8, 6.5), (-64.0, 162.0, 5.7), (-72.0, 165.0, 5.4)],
        base_width=4.4, bump_amp=0.14, bump_cycles=2.0, wobble_amp=0.45, houses=False,
        lantern_color='aqua', seed_offset=34, start_dir=(0.0, -1.0), end_dir=(-1.0, 0.0),
        event_spec={
            'id': 'evt-puente-teleferico', 'title': 'Puente del Teleférico · 케이블카 하늘다리',
            'detail': '크라운 전망대 케이블카 승강장에서 세노테 수정 동굴로 이어지는 하늘다리입니다!',
            'effect': 'crystal_shimmer', 'notes': [392.0, 493.88, 587.33],
        },
    )


# ==============================================================================
# ELEVATED COCO SKY-TROLLEY VIADUCT LOOP & SKY CABLE CAR (TELEFÉRICO) NETWORK
# ==============================================================================

def build_transit_network(mesh):
    """
    Builds the monumental Elevated Coco Trolley Viaduct Loop (with giant multi-tier iron arch
    bridges inspired by Image 4!) AND Twin Suspended Sky Cable Car (Teleférico) lines!
    Exports exact sampled 3D spline paths & boarding stations into layout.transit for Three.js!
    """
    # 1. CLOSED ELEVATED TROLLEY LOOP (~1,220m soaring cleanly around ALL 4 quadrants!)
    pts = _trolley_samples()
    n = len(pts)
    pier_clear_rects = _build_clearance_footprints(mesh.layout, include_transit=False)

    # Build continuous SLOPED 3D elevated viaduct girder, twin glowing rails, grounded piers & fairy lights!
    for i in range(n):
        a = pts[i]
        b = pts[(i + 1) % n]
        dx, dy = b[0] - a[0], b[1] - a[1]
        seg_len = sqrt(dx * dx + dy * dy)
        if seg_len < 0.1:
            continue
        ang = atan2(dy, dx)
        mx, my, mz = (a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5

        # Skip building heavy viaduct girder inside Grand Central Station track bed (already has rails!)
        in_central = (116 < mx < 128 and 96 < my < 148)
        if not in_central:
            # Smooth sloped 3D girder prism from a to b (zero stair-stepping on climbs!)
            hw = 2.15
            mesh.sloped_beam(a, b, hw, -0.60, 0.52, 'iron')
            # Twin sloped steel/gold tram rails & trackside fairy-light ribbons!
            for side in (-1, 1):
                for off, rw, rh, zoff, col in (
                    (0.85, 0.08, 0.12, -0.08, 'gold'),
                    (hw, 0.07, 0.14, -0.18, 'neon-gold' if i % 2 == 0 else 'fuchsia'),
                ):
                    mesh.sloped_beam(a, b, rw, zoff, rh, col, lateral_offset=side * off)
            # Grounded iron piers every 5 segments — ONLY when completely clear of ALL walkable plazas, alleys & cafés!
            over_marigold = (abs(mx) < 18.0 and -15.0 < my < 55.0)
            if i % 5 == 0 and mz > 3.5 and not over_marigold and _is_clear(pier_clear_rects, mx, my, 2.8):
                pier_h = mz + 19.6
                mesh.box(mx, my, (mz - 0.6 - 20.0) * 0.5, 1.35, 3.2, pier_h, 'iron', ang)
                column_plinth(mesh, mx, my, -20.0, 1.35, 3.2, angle=ang, shade='basalt', trim='bronze', height=0.75, collar=False)
                # Grounded tiered capital corbel supporting the girder cleanly
                mesh.box(mx, my, mz - 1.0, 2.2, 3.8, 0.55, 'bronze', ang)
                mesh.box(mx, my, mz - 1.55, 3.4, 3.4, 0.45, 'iron', ang)
                mesh.box(mx, my, mz - 1.35, 2.3, 3.9, 0.14, 'amber', ang)

    # Iconic Wide-Span Belle-Époque Iron Arch Bridge soaring cleanly OVER the Marigold Bridge (grounded to piers!)
    bridge_pts = sorted((p for p in pts if abs(p[0]) <= 24.0 and abs(p[1] - 12.0) <= 6.0), key=lambda p: p[0])

    def _bridge_girder_bottom(x_pos):
        for p0, p1 in zip(bridge_pts, bridge_pts[1:]):
            if p0[0] <= x_pos <= p1[0] and p1[0] > p0[0]:
                frac = (x_pos - p0[0]) / (p1[0] - p0[0])
                return p0[2] + (p1[2] - p0[2]) * frac - 0.60
        return 19.2 - 0.60

    for side in (-1, 1):
        px = side * 16.5
        z_girder_bot = _bridge_girder_bottom(px)
        cap_h = 0.80
        cap_top = z_girder_bot + 0.04
        cap_bot = cap_top - cap_h
        shaft_bot = -20.1
        shaft_top = cap_bot + 0.04
        mesh.box(px, 12.0, (shaft_bot + shaft_top) * 0.5, 2.4, 4.4, shaft_top - shaft_bot, 'iron')
        place_pier_plinth(mesh, px, 12.0, -20.0, 2.4, 4.4, height=1.2, shade='basalt')
        mesh.box(px, 12.0, cap_top - cap_h * 0.5, 3.0, 5.0, cap_h, 'gold')
        for sx in (-1, 1):
            for cy_off in (-1.3, 1.3):
                place_corbel(mesh, px + sx * 1.2, 12.0 + cy_off, cap_bot, angle=sx * pi / 2, width=1.2, depth=0.35, height=0.90)
        for sy in (-1, 1):
            place_corbel(mesh, px, 12.0 + sy * 2.2, cap_bot, angle=0.0 if sy < 0 else pi, width=1.2, depth=0.35, height=0.90)
        # Solid iron corbel abutments anchoring the arch feet directly into both piers!
        mesh.box(px - side * 0.9, 12.0, 5.2, 2.2, 4.4, 1.4, 'bronze')
        mesh.box(px - side * 0.6, 12.0, 5.2, 2.4, 4.6, 0.25, 'gold')
    arch_rx, arch_rz, arch_w = 15.6, 13.0, 0.95
    arch(mesh, frame(0.0, 12.0, 0.0), 0, 5.2, arch_rx, arch_rz, arch_w, 3.8, 'iron', segs=20)
    arch(mesh, frame(0.0, 12.0, 0.0), 0, 5.2, 15.1, 12.5, 0.20, 4.0, 'neon-gold', segs=20)
    # Graceful vertical Belle-Époque spandrel columns aligned to the true arch ellipse and viaduct girder underside!
    rx_mid, rz_mid = arch_rx + arch_w * 0.5, arch_rz + arch_w * 0.5
    rx_out, rz_out = arch_rx + arch_w, arch_rz + arch_w
    for u in (-12.5, -9.5, -6.5, -3.5, 3.5, 6.5, 9.5, 12.5):
        z_mid = 5.2 + rz_mid * sqrt(max(0.0, 1.0 - (u / rx_mid) ** 2))
        z_out = 5.2 + rz_out * sqrt(max(0.0, 1.0 - (u / rx_out) ** 2))
        z_top = _bridge_girder_bottom(u) + 0.04
        col_h = z_top - z_mid
        if col_h <= 0.12:
            continue
        for sy in (-1.55, 1.55):
            mesh.box(u, 12.0 + sy, z_mid + col_h * 0.5, 0.32, 0.32, col_h, 'iron')
            if z_top - z_out > 0.30:
                mesh.box(u, 12.0 + sy, (z_out + z_top) * 0.5, 0.14, 0.38, 0.24, 'gold')

    # Find exact spline index (or explicit continuous t) for each of the 10 Trolley Stations
    station_defs = [
        ('central', 'Estación Central (중앙역)', 122.0, 122.0, 2.7, 114.5, 122.0, 2.7, None),
        ('east', 'Estación Mirador Este (동쪽 전망역)', 211.5, 218.0, 8.1, 204.5, 218.0, 8.1, None),
        ('north', 'Estación Panteón Norte (북쪽 성소역)', 92.0, 345.0, 11.7, 84.0, 345.0, 11.7, None),
        ('velas', 'Estación Mirador Velas (촛불 전망역)', -2.52, 397.88, 23.84, -2.0, 391.5, 23.8, 0.409),
        ('northwest', 'Estación Acantilado Noroeste (북서쪽 절벽역)', -123.39, 356.28, 25.16, -120.5, 350.0, 25.16, 0.512),
        ('west-mirador', 'Estación Mirador Oeste (서쪽 전망역)', -169.57, 219.18, 15.85, -175.0, 220.0, 15.9, 0.626),
        ('west', 'Estación Mercado Oeste (서쪽 시장역)', -150.0, 122.0, 2.7, -144.5, 122.0, 2.7, None),
        ('west-hills', 'Estación Terrazas Oeste (서쪽 테라스역)', -140.68, 62.43, 10.75, -148.5, 61.0, 10.8, 0.750),
        ('south', 'Estación Puerta Sur (남쪽 관문역)', -0.02, 11.99, 19.2, 0.0, 18.0, 19.2, 0.869),
        ('lower-city', 'Estación Ciudad Baja (아래 도시역)', 117.75, 57.6, 9.52, 127.2, 64.0, 9.5, 0.970),
    ]
    stations_out = []
    for sid, sname, tx, ty, tz, px, py, pz, explicit_t in station_defs:
        if explicit_t is None:
            best_i = min(range(n), key=lambda k: (pts[k][0] - tx) ** 2 + (pts[k][1] - ty) ** 2)
            station_t = round(best_i / n, 5)
        else:
            station_t = explicit_t
        stations_out.append({
            'id': sid,
            'name': sname,
            't': station_t,
            'track': [round(tx, 2), round(ty, 2), round(tz, 2)],
            'platform': [round(px, 2), round(py, 2), round(pz, 2)],
        })

    # Infill station boarding platforms and switchback stair towers (PR #586)
    mesh.layout.walks.extend([
        ('Estación Puerta Sur', -7.0, 4.2, 15.5, 21.5, 19.2),
        ('Estación Puerta Sur', 4.2, 9.0, 17.3, 19.5, 19.2),
        ('Estación Puerta Sur', 6.7, 9.0, 19.5, 25.9, 19.2, 16.46, 'y'),
        ('Estación Puerta Sur', 4.2, 9.0, 25.9, 28.1, 16.46),
        ('Estación Puerta Sur', 4.2, 6.5, 19.5, 25.9, 13.71, 16.46, 'y'),
        ('Estación Puerta Sur', 4.2, 9.0, 17.3, 19.5, 13.71),
        ('Estación Puerta Sur', 6.7, 9.0, 19.5, 25.9, 13.71, 10.97, 'y'),
        ('Estación Puerta Sur', 4.2, 9.0, 25.9, 28.1, 10.97),
        ('Estación Puerta Sur', 4.2, 6.5, 19.5, 25.9, 8.23, 10.97, 'y'),
        ('Estación Puerta Sur', 4.2, 9.0, 17.3, 19.5, 8.23),
        ('Estación Puerta Sur', 6.7, 9.0, 19.5, 25.9, 8.23, 5.49, 'y'),
        ('Estación Puerta Sur', 4.2, 9.0, 25.9, 28.1, 5.49),
        ('Estación Puerta Sur', 4.2, 6.5, 19.5, 25.9, 2.74, 5.49, 'y'),
        ('Estación Puerta Sur', 4.2, 9.0, 17.3, 19.5, 2.74),
        ('Estación Puerta Sur', 6.7, 9.0, 19.5, 25.9, 2.74, 0.0, 'y'),
        ('Estación Puerta Sur', 3.8, 9.0, 25.9, 28.1, 0.0),
        ('Estación Acantilado Noroeste', -124.0, -118.0, 344.0, 352.0, 25.16),
        ('Estación Acantilado Noroeste', -118.0, -112.0, 348.3, 350.8, 25.16, 22.46, 'x'),
        ('Estación Acantilado Noroeste', -112.0, -109.8, 345.6, 350.8, 22.46),
        ('Estación Acantilado Noroeste', -118.0, -112.0, 345.6, 348.1, 19.77, 22.46, 'x'),
        ('Estación Acantilado Noroeste', -119.8, -118.0, 345.6, 350.8, 19.77),
        ('Estación Acantilado Noroeste', -118.0, -112.0, 348.3, 350.8, 19.77, 17.08, 'x'),
        ('Estación Acantilado Noroeste', -112.0, -109.8, 345.6, 350.8, 17.08),
        ('Estación Acantilado Noroeste', -118.0, -112.0, 345.6, 348.1, 14.39, 17.08, 'x'),
        ('Estación Acantilado Noroeste', -119.8, -118.0, 345.6, 350.8, 14.39),
        ('Estación Acantilado Noroeste', -118.0, -112.0, 348.3, 350.8, 14.39, 11.7, 'x'),
        ('Estación Acantilado Noroeste', -112.0, -109.8, 345.6, 350.8, 11.7),
        ('Estación Mirador Oeste', -177.5, -172.5, 216.0, 224.0, 15.9),
        ('Estación Mirador Oeste', -179.7, -177.5, 216.0, 218.2, 15.9),
        ('Estación Mirador Oeste', -179.7, -177.5, 218.2, 225.7, 15.9, 12.0, 'y'),
        ('Estación Mirador Oeste', -181.9, -177.5, 225.7, 227.7, 12.0),
        ('Estación Mirador Oeste', -181.9, -179.8, 218.2, 225.7, 8.1, 12.0, 'y'),
        ('Estación Mirador Oeste', -183.5, -179.8, 216.0, 218.2, 8.1),
        ('Estación Ciudad Baja', 125.2, 129.4, 60.8, 71.2, 9.5),
        ('Estación Ciudad Baja', 123.0, 125.2, 69.0, 71.2, 9.5),
        ('Estación Ciudad Baja', 123.0, 125.2, 63.2, 69.0, 6.4, 9.5, 'y'),
        ('Estación Ciudad Baja', 123.0, 125.2, 60.5, 63.2, 6.4),
        ('Estación Ciudad Baja', 102.1, 123.0, 60.5, 62.3, -3.6, 6.4, 'x'),
        ('Estación Ciudad Baja', 100.5, 102.1, 60.5, 62.3, -3.6),
        ('Estación Ciudad Baja', 129.4, 131.5, 69.6, 71.2, 9.5),
        ('Estación Ciudad Baja', 129.4, 131.5, 61.6, 69.6, 5.13, 9.5, 'y'),
        ('Estación Ciudad Baja', 129.4, 133.7, 60.5, 61.6, 5.13),
        ('Estación Ciudad Baja', 131.6, 133.7, 61.6, 69.6, 5.13, 0.77, 'y'),
        ('Estación Ciudad Baja', 131.6, 135.9, 69.6, 71.2, 0.77),
        ('Estación Ciudad Baja', 133.8, 135.9, 61.6, 69.6, -3.6, 0.77, 'y'),
        ('Estación Ciudad Baja', 133.8, 137.5, 60.5, 61.6, -3.6),
        ('Estación Mirador Velas', -7.0, 3.0, 388.5, 394.5, 23.8),
        ('Estación Mirador Velas', -3.2, -0.8, 386.3, 388.5, 23.8),
        ('Estación Mirador Velas', -3.2, -0.8, 373.3, 386.3, 19.8, 23.8, 'y'),
        ('Estación Mirador Velas', -3.2, -0.8, 371.1, 373.3, 19.8),
        ('Estación Mirador Velas', -3.2, -0.8, 358.1, 371.1, 15.8, 19.8, 'y'),
        ('Estación Mirador Velas', -3.2, -0.8, 355.9, 358.1, 15.8),
        ('Estación Mirador Velas', -3.2, -0.8, 342.5, 355.9, 11.7, 15.8, 'y'),
        ('Estación Mirador Velas', -3.2, -0.8, 340.5, 342.5, 11.7),
        ('Estación Terrazas Oeste', -157.5, -146.0, 58.0, 64.0, 10.8),
        ('Estación Terrazas Oeste', -157.5, -152.5, 64.0, 66.5, 10.8),
        ('Estación Terrazas Oeste', -154.9, -152.5, 66.5, 78.7, 10.8, 7.92, 'y'),
        ('Estación Terrazas Oeste', -157.5, -152.5, 78.7, 81.0, 7.92),
        ('Estación Terrazas Oeste', -157.5, -155.1, 66.5, 78.7, 5.04, 7.92, 'y'),
        ('Estación Terrazas Oeste', -157.5, -152.5, 64.0, 66.5, 5.04),
        ('Estación Terrazas Oeste', -154.9, -152.5, 66.5, 78.7, 5.04, 2.16, 'y'),
        ('Estación Terrazas Oeste', -157.5, -152.5, 78.7, 81.0, 2.16),
        ('Estación Terrazas Oeste', -157.5, -155.1, 66.5, 78.7, -0.72, 2.16, 'y'),
        ('Estación Terrazas Oeste', -157.5, -152.5, 64.0, 66.5, -0.72),
        ('Estación Terrazas Oeste', -154.9, -152.5, 66.5, 78.7, -0.72, -3.6, 'y'),
        ('Estación Terrazas Oeste', -157.5, -152.5, 78.7, 81.5, -3.6),
    ])

    mesh.layout.transit['trolley'] = {
        'points': [[round(p[0], 2), round(p[1], 2), round(p[2], 2)] for p in pts],
        'stations': stations_out,
        'vehicles': [dict(v) for v in TROLLEY_VEHICLES],
    }

    # 2. TWIN RIDEABLE SKY CABLE CAR (TELEFÉRICO) LINES!
    norte_heading = atan2(76.0, 6.0)
    este_heading = atan2(8.0, 68.0)
    cable_lines = [
        {
            'id': 'teleferico-norte',
            'name': 'Teleférico de las Estrellas (정상 케이블카)',
            'start': {'name': 'Crown Hub (크라운 승강장)', 'pos': [-24.0, 158.0, 8.1], 'platform': [-24.0, 158.0, 8.1]},
            'end': {'name': 'Mirador de las Estrellas (별빛 정상)', 'pos': [0.0, 464.0, 18.9], 'platform': [0.0, 464.0, 18.9]},
            'cable_pts': [
                (-20.5, 157.5, 14.5), (-16.5, 235.0, 26.5), (-12.0, 310.0, 36.0),
                (-6.0, 388.0, 32.0), (0.0, 464.0, 25.0),
            ],
            'pylons': [
                # Shared diagonal Crown Hub portal gantry (clear of both North and East departures & Hillside Stair)
                {'kind': 'portal', 'x': -20.5, 'y': 157.5, 'z_base': 8.1, 'z_top': 14.80, 'angle': -pi / 4, 'half_span': 2.9},
                # Mid Canyon Tower perpendicular to teleferico-norte with widened crossbeam depth
                {'kind': 'tower', 'x': -12.0, 'y': 310.0, 'z_base': -20.0, 'z_top': 36.30, 'angle': norte_heading - pi / 2, 'beam_w': 6.0, 'beam_d': 1.20, 'beam_offset': 0.0},
                # Summit portal gantry perpendicular to teleferico-norte arrival
                {'kind': 'portal', 'x': 0.0, 'y': 464.0, 'z_base': 18.9, 'z_top': 25.30, 'angle': norte_heading - pi / 2, 'half_span': 2.7},
            ],
            'color': 'fuchsia',
        },
        {
            'id': 'teleferico-este',
            'name': 'Teleférico de la Estación (중앙역 횡단 케이블카)',
            'start': {'name': 'Crown Hub (크라운 승강장)', 'pos': [-24.0, 158.0, 8.1], 'platform': [-24.0, 158.0, 8.1]},
            'end': {'name': 'Sala Mirador (스카이 회의실 승강장)', 'pos': [166.0, 182.0, 8.1], 'platform': [166.0, 182.0, 8.1]},
            'cable_pts': [
                (-20.5, 157.5, 14.5), (36.0, 166.5, 28.5), (98.0, 174.0, 34.0), (166.0, 182.0, 14.5),
            ],
            'pylons': [
                # East Canyon Tower: shaft shifted south of car0 with widened crossbeam perpendicular to teleferico-este
                {'kind': 'tower', 'x': 98.0, 'y': 172.4, 'z_base': -20.0, 'z_top': 34.22, 'angle': este_heading + pi / 2, 'beam_w': 8.4, 'beam_d': 0.95, 'beam_offset': 3.6, 'cantilever_corbel': True},
                # Sala Mirador portal gantry perpendicular to teleferico-este arrival
                {'kind': 'portal', 'x': 166.0, 'y': 182.0, 'z_base': 8.1, 'z_top': 14.80, 'angle': este_heading + pi / 2, 'half_span': 2.7},
            ],
            'color': 'aqua',
        },
    ]

    for line in cable_lines:
        # Build open portal gantry arches at passenger platforms (zero poles in walkway!) and towers in canyons
        for pylon in line['pylons']:
            px, py, z_base, z_top = pylon['x'], pylon['y'], pylon['z_base'], pylon['z_top']
            beam_angle = pylon['angle']
            ca, sa = cos(beam_angle), sin(beam_angle)
            h = z_top - z_base
            if pylon['kind'] == 'portal':
                half_span = pylon['half_span']
                beam_len = half_span * 2.0 + 0.8
                for side in (-half_span, half_span):
                    sgn = -1 if side > 0 else 1
                    lx = px + side * ca
                    ly = py + side * sa
                    mesh.box(lx, ly, z_base + h * 0.5, 0.48, 0.48, h, 'iron', beam_angle)
                    place_pier_plinth(mesh, lx, ly, z_base, 0.56, 0.56, height=0.70, angle=beam_angle, shade='basalt')
                    place_corbel(
                        mesh,
                        lx + sgn * 0.24 * ca,
                        ly + sgn * 0.24 * sa,
                        z_top - 0.275,
                        angle=beam_angle + sgn * pi / 2,
                        width=1.2,
                        depth=0.95,
                        height=1.15,
                    )
                    mesh.layout.block(lx, ly, z_base, 0.52, 0.52, h)
                    mesh.layout.block(lx, ly, z_base, 0.72, 0.72, 0.70)
                mesh.box(px, py, z_top, beam_len, 0.65, 0.55, 'bronze', beam_angle)
                mesh.box(px, py, z_top + 0.34, beam_len - 0.4, 0.20, 0.16, line['color'], beam_angle)
                for side in (-half_span, half_span):
                    mesh.gem(px + side * ca, py + side * sa, z_top + 0.55, 0.28, 0.28, 0.28, line['color'], 6, 3)
            else:
                beam_w = pylon['beam_w']
                beam_d = pylon['beam_d']
                beam_off = pylon['beam_offset']
                bx = px + beam_off * ca
                by = py + beam_off * sa
                mesh.box(px, py, z_base + h * 0.5, 1.1, 1.1, h, 'iron', beam_angle)
                column_plinth(mesh, px, py, z_base, 1.1, 1.1, angle=beam_angle, shade='basalt', trim='bronze', height=0.80)
                mesh.box(bx, by, z_top, beam_w, beam_d, 0.55, 'bronze', beam_angle)
                if pylon.get('cantilever_corbel'):
                    place_corbel(
                        mesh,
                        px + 0.55 * ca,
                        py + 0.55 * sa,
                        z_top - 0.275,
                        angle=beam_angle + pi / 2,
                        width=1.0,
                        depth=0.95,
                        height=1.10,
                    )
                gem_span = beam_w * 0.5 - 0.35
                for side in (-gem_span, gem_span):
                    mesh.gem(bx + side * ca, by + side * sa, z_top + 0.5, 0.25, 0.25, 0.25, line['color'], 6, 3)
        # Export resampled cable spline for runtime dual-track TubeGeometry (no baked static cable prisms or neon cubes)
        c_smooth = resample_polyline(catmull_rom(line['cable_pts'], samples_per_seg=8, closed=False), spacing=12.0)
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

def _build_clearance_footprints(layout, include_transit=True):
    """Collects 2D bounding boxes of every walkable surface, interior, and transit path for strict collision safety."""
    rects = []
    for w in layout.walks:
        rects.append((w[1], w[2], w[3], w[4]))
    for q in layout.quads:
        xs = (q[1], q[3], q[5], q[7])
        ys = (q[2], q[4], q[6], q[8])
        rects.append((min(xs), max(xs), min(ys), max(ys)))
    for ix, iy, _ in layout.interiors:
        rects.append((ix - 3.2, ix + 3.2, iy - 3.2, iy + 3.2))
    if include_transit:
        if layout.transit.get('trolley'):
            for px, py, _ in layout.transit['trolley']['points']:
                rects.append((px - 4.5, px + 4.5, py - 4.5, py + 4.5))
        for line in layout.transit.get('cablecars', ()):
            for px, py, _ in line['points']:
                rects.append((px - 5.0, px + 5.0, py - 5.0, py + 5.0))
    return rects


def _is_clear(rects, x, y, pad):
    for x0, x1, y0, y1 in rects:
        if x0 - pad <= x <= x1 + pad and y0 - pad <= y <= y1 + pad:
            return False
    return True


def build_dense_coco_skyline(mesh, inst_col, archetypes):
    """
    Surrounds AND densely packs the ENTIRE 4x city with instanced Coco vertical spires &
    barrio clusters (soaring 25m to 220m high!) with EXACT measured bounding radii so ZERO
    spires or clusters ever clip a walkway, plaza, house, trolley, or cable car!
    """
    spires = archetypes.spires
    clusters = archetypes.clusters
    spire_radii = archetypes.spire_radii
    cluster_radii = archetypes.cluster_radii
    rects = _build_clearance_footprints(mesh.layout, include_transit=True)
    placed = []

    def try_add_spire(x, y, z, scale_xy, scale_z, rot, idx, push_dir=None):
        si = idx % len(spires)
        rad = spire_radii[si] * scale_xy
        pad = rad + 3.5
        if push_dir is not None:
            px_d, py_d = push_dir
            for _ in range(6):
                if _is_clear(rects, x, y, pad):
                    break
                x += px_d * 14.0
                y += py_d * 14.0
        if not _is_clear(rects, x, y, pad):
            return False
        spawn_instance(inst_col, spires[si], f'CocoSpire_{len(placed):03d}', (x, y, z), rot, (scale_xy, scale_xy, scale_z))
        placed.append((x, y, z + 60.0 * scale_z))
        rects.append((x - rad * 0.72, x + rad * 0.72, y - rad * 0.72, y + rad * 0.72))
        return True

    def try_add_cluster(x, y, z, scale_xy, scale_z, rot, idx):
        ci = idx % len(clusters)
        rad = cluster_radii[ci] * scale_xy
        pad = rad + 2.8
        if not _is_clear(rects, x, y, pad):
            return False
        spawn_instance(inst_col, clusters[ci], f'CocoCluster_{len(placed):03d}', (x, y, z), rot, (scale_xy, scale_xy, scale_z))
        placed.append((x, y, z + 30.0 * scale_z))
        rects.append((x - rad * 0.75, x + rad * 0.75, y - rad * 0.75, y + rad * 0.75))
        return True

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
        try_add_spire(x, y, z, sxy, sz, k * 0.72, k)

    # 2. Automatic Collision-Safe ULTRA-DENSE Inner City Packing!
    for gy in range(28, 496, 22):
        for gx in range(-248, 252, 22):
            x = gx + RNG.uniform(-5.5, 5.5)
            y = gy + RNG.uniform(-5.5, 5.5)
            if abs(x) < 28 and y < 175:
                continue
            sxy = RNG.uniform(0.76, 1.08)
            sz = RNG.uniform(0.95, 1.55) + (y / 480.0) * 0.35
            try_add_spire(x, y, -20, sxy, sz, RNG.uniform(0, 2 * pi), len(placed))

    for gy in range(32, 492, 15):
        for gx in range(-246, 250, 15):
            x = gx + RNG.uniform(-3.2, 3.2)
            y = gy + RNG.uniform(-3.2, 3.2)
            if abs(x) < 22 and y < 170:
                continue
            sxy = RNG.uniform(0.75, 1.05)
            sz = RNG.uniform(0.75, 1.25)
            try_add_cluster(x, y, -20, sxy, sz, RNG.uniform(0, 2 * pi), len(placed))

    # 3. Massive 360-degree Outer Amphitheater (automatically pushed outward when near any cliff walk/summit!)
    for row_y in range(36, 524, 34):
        for side in (-1, 1):
            x = side * (284 + RNG.uniform(-6, 16))
            y = row_y + RNG.uniform(-9, 9)
            peak = 1.0 + 0.45 * sin(row_y * 0.032 + side) ** 2
            try_add_spire(x, y, -20, RNG.uniform(1.15, 1.48), RNG.uniform(1.25, 1.75) * peak,
                          RNG.uniform(0, 2 * pi), len(placed), push_dir=(side, 0.0))
    for row_y in range(-10, 590, 42):
        for side in (-1, 1):
            x = side * (342 + RNG.uniform(-10, 24))
            y = row_y + RNG.uniform(-12, 12)
            peak = 1.15 + 0.55 * cos(row_y * 0.025 - side) ** 2
            try_add_spire(x, y, -20, RNG.uniform(1.35, 1.75), RNG.uniform(1.55, 2.25) * peak,
                          RNG.uniform(0, 2 * pi), len(placed), push_dir=(side, 0.0))
    for row_i, ry in enumerate((534, 582, 636)):
        for rx in range(-325, 335, 38):
            x = rx + RNG.uniform(-10, 10)
            y = ry + RNG.uniform(-10, 10)
            # Keep the central northern Gothic castle & viaduct corridor clear of outer spires.
            if abs(x) < 95.0 and y > 495.0:
                continue
            peak = 1.0 + 0.5 * sin(rx * 0.022 + row_i) ** 2
            sxy = RNG.uniform(1.22, 1.65) + row_i * 0.14
            sz = (RNG.uniform(1.45, 2.05) + row_i * 0.30) * peak
            try_add_spire(x, y, -20, sxy, sz, RNG.uniform(0, 2 * pi), len(placed), push_dir=(0.0, 1.0))

    # 4. Soaring Suspended High-Altitude Sky-Bridges crisscrossing cleanly between towering spires (ZERO dangling piers!)
    sky_bridges = [
        ((-268, 125), (-182, 38), 52.0),
        ((268, 125), (192, 42), 54.0),
        ((-268, 275), (-188, 275), 62.0),
        ((268, 275), (188, 275), 64.0),
        ((-155, 315), (-55, 255), 58.0),
        ((158, 315), (55, 258), 60.0),
        ((-220, 518), (-85, 518), 76.0),
        ((85, 518), (220, 518), 78.0),
        ((-270, 390), (-150, 390), 68.0),
        ((150, 390), (270, 390), 70.0),
    ]
    for (x0, y0), (x1, y1), hz in sky_bridges:
        length = sqrt((x1 - x0) ** 2 + (y1 - y0) ** 2)
        ang = atan2(y1 - y0, x1 - x0)
        mx, my = (x0 + x1) * 0.5, (y0 + y1) * 0.5
        pt = frame(x0, y0, ang)
        mesh.box(mx, my, hz, length, 3.2, 0.65, 'iron', ang)
        mesh.box(mx, my, hz + 0.42, length, 3.4, 0.18, 'bronze', ang)
        mesh.box(mx, my, hz - 0.12, length, 3.45, 0.16, 'fuchsia', ang)
        # Graceful overhead suspension arch above the sky-bridge deck (anchored onto deck ends, zero dangling legs!)
        arch_rx = length * 0.46
        arch_rz = min(14.0, length * 0.14)
        arch(mesh, pt, length * 0.5, hz + 0.2, arch_rx, arch_rz, 0.45, 2.8, 'iron', segs=14)
        arch(mesh, pt, length * 0.5, hz + 0.2, length * 0.45, min(13.6, length * 0.135), 0.14, 3.0, 'neon-gold', segs=14)
        # Instanced side railings and vertical suspension hangers linking overhead arch to deck
        deck_top = hz + 0.51
        if mesh.inst_col is not None and mesh.archetypes is not None:
            n_rail_segs = max(2, round(length / 20.0))
            seg_len = length / n_rail_segs
            for si in range(n_rail_segs):
                rx_pos, ry_pos, rz_pos = pt(si * seg_len, 0.0, deck_top)
                mesh.spawn(
                    mesh.archetypes.skybridge_rail_span,
                    'sbr',
                    (rx_pos, ry_pos, rz_pos),
                    rot_z=ang,
                    scale=(seg_len / 20.0, 1.0, 1.0),
                )
            n_hangers = 8
            for k in range(1, n_hangers):
                t = pi * k / n_hangers
                u = length * 0.5 + arch_rx * cos(t)
                hanger_h = (hz + 0.2 + arch_rz * sin(t)) - deck_top
                if hanger_h > 0.35:
                    hx, hy, hz_pos = pt(u, 0.0, deck_top)
                    mesh.spawn(
                        mesh.archetypes.skybridge_hanger_pair,
                        'sbh',
                        (hx, hy, hz_pos),
                        rot_z=ang,
                        scale=(1.0, 1.0, hanger_h),
                    )


# ==============================================================================
# LIVELY COCO SKELETON NPCS & COMPREHENSIVE PATH EVENTS ON EVERY WALK!
# ==============================================================================

def populate_npcs_and_path_events(layout):
    """
    Populates:
      1. 28 INVISIBLE spatial theme-park speakers (zero visible geometry!) across every district,
         playing 8 Coco-inspired amusement-park musical themes that shift smoothly as you walk!
      2. 62+ interactive path events so EVERY SINGLE street, bridge, gallery, terrace, alley,
         stair, tunnel, cave, café, and plaza greets walkers with magical surprises!
      3. 60 animated Coco skeleton NPCs with diverse musical instruments (guitar, violin, trumpet,
         accordion, maracas, singer) & role-matched proximity audio!
    """
    # ------------------------------------------------------------------
    # 1. INVISIBLE SPATIAL SPEAKERS (Zero visible 3D meshes!)
    # ------------------------------------------------------------------
    speakers = [
        # (id, name, theme, x, y, z, radius, ref_dist, volume)
        ('spk-bridge-south', 'Puente de Flores South', 'bridge_overture', 0.0, 6.0, 0.0, 7.0, 1.5, 1.0),
        ('spk-bridge-gate', 'Puerta de Llegada', 'bridge_overture', 0.0, 42.0, 0.0, 7.0, 1.5, 1.0),
        ('spk-lantern-st', 'Calle de las Luces', 'plaza_fiesta', 0.0, 63.0, 0.9, 6.5, 1.4, 0.95),
        ('spk-plaza-center', 'Plaza de los Recuerdos', 'plaza_fiesta', 0.0, 75.0, 0.9, 7.5, 1.6, 1.05),
        ('spk-belfry', 'Paseo del Campanario', 'plaza_fiesta', 0.0, 99.0, 2.7, 7.0, 1.5, 0.95),
        ('spk-cafe-plaza', 'Café Plaza Terrace', 'cafe_bolero', -11.0, 80.0, 0.9, 5.5, 1.2, 0.95),
        ('spk-cafe-marigold', 'Café Marigold Garden', 'cafe_bolero', -48.5, 66.0, 2.7, 6.0, 1.4, 1.0),
        ('spk-guitar-row', 'Mercado de Guitarras', 'carnival_mercado', -55.0, 102.5, 4.1, 7.0, 1.5, 0.95),
        ('spk-lantern-qtr', 'Barrio de las Luces', 'sky_carousel', 0.0, 128.0, 5.4, 7.5, 1.6, 1.0),
        ('spk-west-gallery', 'Chocolatería Galería', 'cafe_bolero', -24.0, 127.0, 5.4, 5.5, 1.2, 0.92),
        ('spk-east-gallery', 'Café de las Luces', 'cafe_bolero', 24.0, 127.0, 5.4, 5.5, 1.2, 0.92),
        ('spk-crown', 'Mirador de la Corona', 'sky_carousel', 0.0, 157.0, 8.1, 7.5, 1.6, 1.05),
        ('spk-lower-west', 'Ciudad Baja Oeste', 'carnival_mercado', -59.0, 92.0, LOWER_CITY, 7.0, 1.5, 0.95),
        ('spk-lower-north', 'Terrazas del Norte', 'sky_carousel', 0.0, 229.0, LOWER_CITY, 7.5, 1.6, 0.90),
        ('spk-abuelita', 'Plaza & Café Abuelita', 'cafe_bolero', -149.0, 96.0, LOWER_CITY, 6.5, 1.5, 1.0),
        ('spk-station-west', 'Estación Mercado Oeste', 'station_promenade', -150.0, 122.0, 2.7, 7.0, 1.5, 0.98),
        ('spk-super-west', 'Mercado Express', 'carnival_mercado', -152.0, 159.0, LOWER_CITY, 7.0, 1.5, 1.0),
        ('spk-mirador-west', 'Café del Mirador Oeste', 'cafe_bolero', -198.0, 218.0, 8.1, 6.5, 1.5, 1.0),
        ('spk-acantilado', 'Chocolatería Acantilado', 'cafe_bolero', -166.0, 286.0, 10.2, 6.0, 1.4, 1.0),
        ('spk-cenote', 'Cenote Crystal Cave', 'cenote_mystic', -82.0, 165.0, 5.4, 7.5, 1.6, 1.05),
        ('spk-alebrije-path', 'Sendero de los Alebrijes', 'cenote_mystic', -120.46, 245.72, 8.85, 7.0, 1.5, 0.95),
        ('spk-tunnel', 'Marigold Vault Tunnel', 'cenote_mystic', 56.0, 120.0, 5.4, 6.5, 1.4, 1.0),
        ('spk-super-grand', 'Supermercado Cempasúchil', 'carnival_mercado', 84.0, 60.0, LOWER_CITY, 7.0, 1.5, 1.0),
        ('spk-consejo', 'Casa del Consejo', 'station_promenade', 154.0, 62.0, LOWER_CITY, 7.0, 1.5, 0.95),
        ('spk-station-central', 'Estación Central', 'station_promenade', 114.5, 122.0, 2.7, 7.5, 1.6, 1.08),
        ('spk-cafe-estacion', 'Café de la Estación', 'cafe_bolero', 162.0, 122.0, 2.7, 5.5, 1.2, 1.0),
        ('spk-east-cliff', 'Callejón del Reloj & Mirador', 'sky_carousel', 196.0, 186.0, 8.1, 7.5, 1.6, 1.0),
        ('spk-camino-panteon', 'Camino del Panteón', 'panteon_serenade', 0.4, 229.6, 10.45, 7.0, 1.5, 1.0),
        ('spk-panteon', 'Gran Panteón de las Velas', 'panteon_serenade', 0.0, 324.0, 11.7, 8.0, 1.8, 1.08),
        ('spk-cafe-velas', 'Café de las Velas', 'cafe_bolero', -17.0, 333.0, 11.7, 5.5, 1.2, 0.95),
        ('spk-artists', 'Barrio de los Artistas', 'cafe_bolero', -92.0, 342.0, 11.7, 6.5, 1.5, 1.0),
        ('spk-station-north', 'Estación Panteón Norte', 'station_promenade', 92.0, 345.0, 11.7, 7.0, 1.5, 0.98),
        ('spk-fiesta-stage', 'Plaza de la Música', 'carnival_mercado', 118.0, 386.0, 11.7, 8.0, 1.8, 1.12),
        ('spk-ridge-nw', 'Arco de las Estrellas Oeste', 'sky_carousel', -197.9, 447.1, 16.57, 7.5, 1.6, 0.95),
        ('spk-ridge-ne', 'Arco de las Estrellas Este', 'sky_carousel', 167.2, 465.0, 16.86, 7.5, 1.6, 0.95),
        ('spk-summit', 'Mirador de las Estrellas', 'panteon_serenade', 0.0, 474.0, 18.9, 8.0, 1.8, 1.10),
        # Infill Trolley Station Speakers (6 platforms)
        ('spk-station-acantilado-nw', 'Estación Acantilado Noroeste', 'station_promenade', -121.5, 350.0, 25.16, 7.0, 1.5, 0.98),
        ('spk-station-puerta-sur', 'Estación Puerta Sur', 'station_promenade', -1.4, 18.5, 19.2, 7.0, 1.5, 0.98),
        ('spk-station-mirador-oeste', 'Estación Mirador Oeste', 'station_promenade', -175.0, 220.0, 15.9, 7.0, 1.5, 0.98),
        ('spk-station-ciudad-baja', 'Estación Ciudad Baja', 'station_promenade', 127.3, 66.0, 9.5, 7.0, 1.5, 0.98),
        ('spk-station-mirador-velas', 'Estación Mirador Velas', 'station_promenade', -2.0, 391.5, 23.8, 7.0, 1.5, 0.98),
        ('spk-station-terrazas-oeste', 'Estación Terrazas Oeste', 'station_promenade', -151.75, 61.0, 10.8, 7.0, 1.5, 0.98),
        # Outer Scenic Corridor & Overlook Speakers (18 corridors)
        ('spk-subida-artistas', 'Subida de los Artistas', 'cafe_bolero', -98.81, 266.11, 4.2314, 7.5, 1.6, 0.95),
        ('spk-av-mercado', 'Avenida del Mercado', 'carnival_mercado', -99.97, 150.43, -2.9658, 7.5, 1.6, 0.95),
        ('spk-subida-panteon', 'Subida del Panteón Este', 'panteon_serenade', 110.88, 278.09, 5.2881, 7.5, 1.6, 0.95),
        ('spk-mirador-acantilado-n', 'Mirador del Acantilado Norte', 'cafe_bolero', -130.45, 313.58, 11.2344, 7.5, 1.6, 0.95),
        ('spk-east-rest-lounge', 'East Rest Lounge', 'sky_carousel', 83.0, 157.0, 5.4, 7.5, 1.6, 0.95),
        ('spk-puente-cristal', 'Puente de Cristal', 'sky_carousel', 127.63, 168.17, 8.6839, 7.5, 1.6, 0.95),
        ('spk-mirador-acantilado-s', 'Mirador del Acantilado Sur', 'cafe_bolero', -188.16, 257.89, 9.4585, 7.5, 1.6, 0.95),
        ('spk-callejon-artistas', 'Callejón de los Artistas', 'cafe_bolero', -54.47, 318.9, 11.9644, 7.0, 1.5, 0.95),
        ('spk-paseo-musica', 'Paseo de la Música', 'panteon_serenade', 52.75, 320.61, 11.8023, 7.0, 1.5, 0.95),
        ('spk-puente-teleferico', 'Puente del Teleférico', 'cenote_mystic', -49.72, 149.89, 6.453, 7.0, 1.5, 0.95),
        ('spk-sendero-cenote', 'Sendero del Cenote', 'cenote_mystic', -62.4, 140.49, 5.5621, 7.0, 1.5, 0.95),
        ('spk-rampa-ciudad-baja', 'Rampa de la Ciudad Baja', 'station_promenade', 82.34, 139.28, -0.3422, 7.0, 1.5, 0.95),
        ('spk-callejon-panaderia', 'Callejón de la Panadería', 'cafe_bolero', -173.01, 126.03, -3.321, 7.0, 1.5, 0.95),
        ('spk-rampa-mercado-oeste', 'Rampa Mercado Oeste', 'carnival_mercado', -119.96, 137.48, -1.1649, 7.0, 1.5, 0.95),
        ('spk-paseo-comercio', 'Paseo del Comercio', 'carnival_mercado', 119.02, 52.85, -3.0359, 7.0, 1.5, 0.95),
        ('spk-rampa-estacion-oeste', 'Rampa Estación Oeste', 'station_promenade', -123.98, 117.54, 0.1967, 7.0, 1.5, 0.95),
        ('spk-cuesta-consejo', 'Cuesta del Consejo', 'station_promenade', 164.27, 95.7, 0.3784, 7.0, 1.5, 0.95),
        ('spk-callejon-suenos', 'Callejón de los Sueños', 'cafe_bolero', -126.32, 65.31, -3.3745, 7.0, 1.5, 0.95),
    ]
    for spk in speakers:
        layout.add_speaker(*spk)

    # ------------------------------------------------------------------
    # 2. COMPREHENSIVE PATH EVENTS ON EVERY SINGLE STREET, BRIDGE & TERRACE!
    # ------------------------------------------------------------------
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
        ('evt-west-passage', 'Pasaje Poniente · 서쪽 회랑의 꽃바람',
         '광장 서쪽 카페 테라스와 언덕 계단을 잇는 길에 마리골드 회오리가 춤춥니다!',
         -16.8, 80.0, 0.9, 5.5, 'petal_whirl', [293.66, 369.99, 440.0]),
        ('evt-east-passage', 'Pasaje Oriente · 동쪽 회랑의 등불',
         '동쪽 계단으로 오르는 길에 환상적인 청록빛 별가루가 피어오릅니다!',
         16.8, 80.0, 0.9, 5.5, 'crystal_shimmer', [329.63, 440.0, 523.25]),
        ('evt-west-lookout', 'Mirador Poniente · 서쪽 전망대의 멜로디',
         '카페 마리골드와 기타 골목이 한눈에 내려다보이는 서쪽 전망대입니다!',
         -30.5, 80.0, 2.7, 6.5, 'lanterns', [293.66, 392.0, 493.88]),
        ('evt-east-lookout', 'Mirador Oriente · 동쪽 전망대의 축제',
         '저 멀리 중앙 기차역과 빨간 트램이 달리는 환상의 야경이 펼쳐집니다!',
         30.5, 80.0, 2.7, 6.5, 'firework_warm', [349.23, 440.0, 587.33]),
        ('evt-belfry-walk', 'Paseo del Campanario · 종탑 산책로',
         '추억의 궁전 안으로 들어가 벽화를 감상하고 벤치에서 야경을 즐겨보세요!',
         0.0, 98.0, 2.7, 7.0, 'firework_festive', [440.0, 554.37, 659.25]),
        ('evt-arrival-checkpoint', 'Puesto de Llegada · 입국 검문소 대합실',
         '입국 검문소 안쪽 세관 데스크에 따뜻한 황금 등불이 반짝이며 환영 인사를 건넵니다!',
         6.0, 42.3, 0.0, 2.4, 'lanterns', [329.63, 392.0, 523.25]),
        ('evt-belfry-court', 'Patio del Campanario · 종탑 안뜰 광장',
         '종탑 안뜰을 가로지르자 메리골드 꽃잎이 추억의 궁전 정문 앞으로 흩날립니다!',
         0.0, 100.4, 2.7, 3.5, 'petal_whirl', [349.23, 440.0, 523.25]),
        ('evt-balcony-skybridge', 'Puente de los Faroles · 등불 하늘다리',
         '등불 거리 위를 가로지르는 공중 다리에서 황금 불꽃놀이가 터집니다!',
         0.0, 56.5, 9.0, 6.5, 'firework_festive', [392.0, 493.88, 587.33, 783.99]),
        ('evt-terrace-stair-w', 'Escalinata Poniente · 서쪽 테라스 계단',
         '발걸음마다 황금빛 풍등이 하늘로 떠오르며 랜턴 지구로 안내합니다!',
         -29.0, 105.0, 4.05, 5.5, 'lanterns', [293.66, 369.99, 440.0]),
        ('evt-terrace-stair-e', 'Escalinata Oriente · 동쪽 테라스 계단',
         '오색 파펠 피카도가 바람에 흩날리며 축제의 하모니가 울립니다!',
         29.0, 105.0, 4.05, 5.5, 'confetti_swirl', [329.63, 440.0, 554.37]),
        ('evt-lantern-quarter', 'Barrio de las Luces · 랜턴 지구 축제',
         '파펠 피카도 깃발 아래 다채로운 색종이 꽃가루와 불빛이 춤춥니다!',
         0.0, 126.0, 5.4, 8.0, 'confetti_swirl', None),
        ('evt-west-gallery', 'Galería Poniente · 서쪽 분수 카페 회랑',
         '청록빛 분수대와 달콤한 핫초코 향기가 감도는 환상의 서쪽 회랑입니다!',
         -28.0, 129.5, 5.4, 7.0, 'crystal_shimmer', [329.63, 392.0, 523.25]),
        ('evt-east-gallery', 'Galería Oriente · 동쪽 분수 테라스 회랑',
         '분홍빛 빛의 분수 옆 카페에서 잠시 쉬어가 보세요!',
         28.0, 129.5, 5.4, 7.0, 'firework_warm', [349.23, 440.0, 587.33]),
        ('evt-sky-stair', 'Escalera del Cielo · 하늘 계단의 축복',
         '왕관 전망대로 오르는 계단 양옆에서 빛의 꽃잎이 소용돌이칩니다!',
         0.0, 146.5, 6.75, 6.0, 'petal_whirl', [293.66, 369.99, 440.0, 587.33]),
        ('evt-crown-overlook', 'Mirador de la Corona · 왕관 전망대',
         '서쪽 끝에서 스카이 케이블카(Teleférico)를 타고 별빛 정상과 중앙역 위로 날아보세요!',
         0.0, 157.0, 8.1, 7.5, 'firework_festive', [261.63, 329.63, 392.0, 523.25]),
        ('evt-teleferico-hub', 'Teleférico Corona · 하늘 케이블카 승강장',
         '케이블카가 빛을 내며 출발합니다! E 키로 탑승하거나 하늘다리로 세노테 동굴에 가보세요!',
         -24.0, 158.0, 8.1, 6.0, 'station_bell', [523.25, 659.25, 783.99]),
        ('evt-crown-stair', 'Escalinata de la Corona · 왕관 협곡 계단',
         '아래 도시의 신비로운 계곡으로 내려가는 길에 보랏빛 반딧불이가 반짝입니다!',
         12.2, 176.0, 2.2, 6.5, 'lanterns', None),
        ('evt-gate-stair-w', 'Bajada Poniente · 입국 관문 서쪽 계단',
         '마리골드 다리 아래 숨겨진 하층 도시로 향하는 비밀 계단입니다!',
         -14.0, 47.0, -1.8, 5.5, 'petal_whirl', None),
        ('evt-gate-stair-e', 'Bajada Oriente · 입국 관문 동쪽 계단',
         '아래 도시의 슈퍼마켓과 대회의실, 언덕 마을로 이어지는 길입니다!',
         14.0, 47.0, -1.8, 5.5, 'petal_whirl', None),
        ('evt-lower-west', 'Ciudad Baja Oeste · 아래 도시 서쪽 회랑',
         '울퉁불퉁한 꿈의 골목(Callejón de los Sueños)을 따라 서쪽 카페와 마트로 떠나보세요!',
         -59.0, 73.0, LOWER_CITY, 7.5, 'lanterns', None),
        ('evt-lower-west-north', 'Corredor Norte Oeste · 하층 서북 회랑',
         '높이 솟은 코코 언덕 마을 사이를 지나는 마법의 돌길입니다!',
         -59.0, 189.0, LOWER_CITY, 7.5, 'confetti_swirl', None),
        ('evt-lower-east', 'Ciudad Baja Este · 아래 도시 동쪽 회랑',
         '바로 앞에 코코 슈퍼마켓과 대회의실(Casa del Consejo), 그리고 중앙역이 있어요!',
         59.0, 58.0, LOWER_CITY, 7.5, 'firework_warm', None),
        ('evt-lower-east-north', 'Corredor Norte Este · 하층 동북 회랑',
         '북쪽 성소와 트램역으로 올라가는 오르막길이 바로 앞에 열려 있습니다!',
         59.0, 189.0, LOWER_CITY, 7.5, 'lanterns', None),
        ('evt-lower-cross-north', 'Avenida de las Colinas · 북쪽 언덕 대로',
         '수십 층으로 쌓인 알록달록 코코 집들이 밤하늘을 수놓습니다!',
         0.0, 229.0, LOWER_CITY, 8.0, 'firework_festive', [293.66, 369.99, 440.0, 587.33]),
        ('evt-hillside-climb', 'Escalinata de la Ladera · 동쪽 언덕 테라스',
         '언덕 위 모든 층의 집들이 열려 있어요! 올라갈수록 환상적인 코코 마천루가 펼쳐집니다!',
         51.5, 46.0, -0.9, 6.5, 'lanterns', None),
        ('evt-hillside-west', 'Terrazas del Oeste · 서쪽 언덕 테라스',
         '가파른 계단을 오를 때마다 반짝이는 요정 불빛과 음악이 가까워집니다!',
         -28.0, 44.0, 1.8, 6.5, 'firework_warm', None),
        ('evt-hillside-high', 'Mirador de la Colina · 고지대 언덕 전망대',
         '하늘 높이 쌓인 언덕 테라스에서 도시 전체의 화려한 불빛이 펼쳐집니다!',
         -31.0, 200.0, 12.6, 7.5, 'alebrije_swoop', None),
        ('evt-station-central-hall', 'Estación Central · 중앙역 시계탑 대합실',
         '황금 시계 아래로 빨간 코코 트램이 미끄러져 들어옵니다! E 키로 탑승해 보세요!',
         114.5, 122.0, 2.7, 8.0, 'station_bell', [392.0, 523.25, 659.25, 783.99]),
        ('evt-plaza-abuelita', 'Plaza Abuelita · 할머니 광장 분수대',
         '갓 구운 판 데 무에르토와 따뜻한 분수대 불빛이 반겨줍니다!',
         -149.0, 100.0, LOWER_CITY, 8.0, 'firework_warm', [293.66, 369.99, 440.0]),
        ('evt-mirador-west-plaza', 'Mirador del Café Oeste · 서쪽 절벽 전망 광장',
         '보랏빛 하늘 아래 서쪽 절벽 끝 카페에서 환상적인 파노라마를 즐기세요!',
         -198.0, 212.0, 8.1, 8.0, 'alebrije_swoop', None),
        ('evt-barrio-artistas', 'Barrio de los Artistas · 예술가 광장 축제',
         '분수대와 별빛 카페 주변으로 알레브리헤의 빛가루가 흩날립니다!',
         -92.0, 336.0, 11.7, 8.5, 'confetti_swirl', [349.23, 440.0, 523.25, 698.46]),
        ('evt-panteon-square', 'Gran Panteón de las Velas · 촛불 성소 광장',
         '수백 개의 황금 촛불이 출렁이며 깊은 감동의 코코 선율이 울려 퍼집니다!',
         0.0, 316.0, 11.7, 8.5, 'shrine_lanterns', [261.63, 329.63, 392.0, 523.25]),
        ('evt-fiesta-plaza', 'Plaza de la Música · 피에스타 음악당 대축제',
         '마리아치 악단의 신나는 합주와 함께 밤하늘 가득 대불꽃이 터집니다!',
         118.0, 378.0, 11.7, 9.0, 'concert_finale', [293.66, 369.99, 440.0, 587.33, 739.99]),
        ('evt-starlight-summit', 'Mirador de las Estrellas · 별빛 정상의 기적',
         '환상의 나라 최고봉에 오르셨습니다! 은하수 아래 별빛 축제가 펼쳐집니다!',
         0.0, 474.0, 18.9, 9.0, 'concert_finale', [293.66, 369.99, 440.0, 587.33, 739.99]),
        # Outdoor Lower City Plazas & Hillside Overlook Terrace Events
        ('evt-plaza-mercado-oeste', 'Plaza Mercado Oeste · 서쪽 시장 광장 축제',
         '서쪽 야시장 광장 위로 따뜻한 황금 풍등과 꽃잎이 피어오릅니다!',
         -152.0, 149.0, LOWER_CITY, 7.5, 'lanterns', [261.63, 329.63, 392.0, 523.25]),
        ('evt-plaza-supermercado', 'Plaza Supermercado · 슈퍼마켓 광장 연주회',
         '경쾌한 아코디언 선율과 함께 슈퍼마켓 앞 광장에 색종이 꽃가루가 흩날립니다!',
         82.0, 48.0, LOWER_CITY, 7.5, 'confetti_swirl', [293.66, 369.99, 440.0]),
        ('evt-plaza-consejo', 'Plaza del Consejo · 대회의실 분수 광장',
         '대회의실 분수대 위로 청록빛과 황금빛 등불이 나란히 떠오릅니다!',
         154.0, 47.0, LOWER_CITY, 7.5, 'shrine_lanterns', [329.63, 415.30, 493.88, 659.25]),
        ('evt-hill-west-mid', 'Terrazas del Oeste · 서쪽 중턱 등불 테라스',
         '서쪽 외곽 언덕 중턱 테라스에서 황금 풍등이 밤하늘로 날아오릅니다!',
         -109.5, 82.0, 7.2, 6.5, 'lanterns', [293.66, 369.99, 440.0]),
        ('evt-hill-west-central', 'Mirador Oeste Central · 서쪽 중앙 언덕 테라스',
         '서쪽 중앙 언덕 4층 테라스 위로 마리골드 꽃잎 바람이 감싸 돕니다!',
         -33.5, 160.0, 12.6, 6.5, 'petal_whirl', [349.23, 440.0, 523.25]),
        ('evt-hill-west-upper', 'Cumbre del Oeste · 서쪽 정상 언덕 전망대',
         '서쪽 언덕 꼭대기 6층 테라스 위로 네온 알레브리헤의 빛이 쏟아집니다!',
         -31.0, 199.0, 23.4, 6.5, 'alebrije_swoop', [392.0, 493.88, 587.33, 783.99]),
        ('evt-hill-east-south', 'Terrazas del Este · 동쪽 남부 언덕 테라스',
         '동쪽 남부 언덕 3층 테라스에서 따뜻한 불꽃이 아래 도시를 비춥니다!',
         44.5, 43.0, 7.2, 6.5, 'firework_warm', [261.63, 329.63, 392.0]),
        ('evt-hill-east-central', 'Mirador Este Central · 동쪽 중앙 언덕 테라스',
         '동쪽 중앙 언덕 4층 테라스에 아코디언과 기타 화음이 울려 퍼집니다!',
         44.5, 160.0, 12.6, 6.5, 'guitar_serenade', [329.63, 415.30, 493.88]),
        ('evt-hill-east-upper', 'Cumbre del Este · 동쪽 정상 언덕 전망대',
         '동쪽 언덕 최고층 테라스에서 별빛과 함께 축제 피날레 불꽃이 터집니다!',
         47.0, 238.0, 23.4, 6.5, 'concert_finale', [293.66, 369.99, 440.0, 587.33]),
        ('evt-hill-west-lower-t1', '서쪽 언덕 첫째 테라스',
         '아래 도시에서 올라온 첫 번째 서쪽 테라스에 따뜻한 주황빛 등불이 켜집니다!',
         -71.5, 43.0, LOWER_CITY, 6.5, 'lanterns', [261.63, 329.63, 392.0]),
        ('evt-hill-west-skybridge-t5', '서쪽 언덕 5층 하늘다리',
         '서쪽 5층 테라스를 잇는 하늘다리 위로 황금빛 마리골드 꽃잎이 흩날립니다!',
         -33.5, 199.0, 18.0, 6.5, 'petal_whirl', [392.0, 493.88, 587.33]),
        ('evt-hill-east-lower-t1', '동쪽 언덕 첫째 테라스',
         '동쪽 언덕 첫째 테라스 돌길 너머로 은은한 축제 불꽃이 밤하늘을 물들입니다!',
         44.5, 43.0, LOWER_CITY, 6.5, 'firework_warm', [293.66, 369.99, 440.0]),
        ('evt-hill-east-step-t2', '동쪽 언덕 둘째 테라스',
         '동쪽 2층 테라스 골목에 잔잔한 어쿠스틱 기타 선율이 울려 퍼집니다!',
         44.5, 160.0, 1.8, 6.5, 'guitar_serenade', [329.63, 415.30, 493.88]),
        ('evt-hill-east-skybridge-t5', '동쪽 언덕 5층 등불 전망대',
         '동쪽 5층 테라스에서 피에스타 광장과 스카이 회의실의 화려한 야경이 한눈에 펼쳐집니다!',
         85.5, 199.0, 18.0, 6.5, 'lanterns', [349.23, 440.0, 523.25]),
        # Curated Interior Walking Events (Lantern Street Shop, Crown Tower, Hillside Casa)
        ('evt-lantern-shop-west', 'Taller de Faroles · 종이 등불 공방',
         '선반 가득 매달린 종이 등불들이 발걸음에 맞춰 황금빛으로 출렁입니다!',
         -10.41, 71.2, 0.9, 2.2, 'lanterns', [293.66, 369.99, 440.0]),
        ('evt-lantern-shop-east', 'Tienda de Máscaras · 축제 가면 상점',
         '알록달록한 축제 가면과 리본 사이로 경쾌한 색종이 꽃가루가 흩날립니다!',
         10.41, 71.2, 0.9, 2.2, 'confetti_swirl', [329.63, 415.30, 493.88]),
        ('evt-crown-tower-east', 'Torre de la Corona · 왕관탑 종소리 방',
         '왕관탑 동쪽 석실 천장에서 맑은 은빛 풍경 소리와 별가루가 쏟아집니다!',
         7.62, 152.56, 8.1, 2.0, 'crystal_shimmer', [392.0, 493.88, 587.33]),
        ('evt-west-casa-hearth', 'Hogar del Oeste · 서쪽 테라스 마리골드 사랑방',
         '언덕 집 창가로 스며든 밤바람이 마리골드 꽃잎을 방 안 가득 흩날립니다!',
         -68.89, 46.56, 7.2, 2.2, 'petal_whirl', [293.66, 369.99, 440.0]),
        ('evt-east-casa-balcony', 'Sala de las Velas · 동쪽 테라스 촛불 방',
         '아늑한 언덕 집 탁자 위 촛불들이 따뜻한 불꽃과 함께 여행객을 반겨줍니다!',
         47.11, 46.56, LOWER_CITY, 2.2, 'firework_warm', [349.23, 440.0, 523.25]),
        ('evt-lantern-quarter-casa', 'Casa del Tejedor · 랜턴 지구 직조 공방',
         '랜턴 지구 작업실의 오색 실타래 위로 따뜻한 등불 빛이 부드럽게 감돕니다!',
         -12.52, 118.71, 5.4, 2.2, 'lanterns', [329.63, 440.0, 523.25]),
        # Estación Central Upper Balconies & Bridged Upper Terrace Casa Anchor Rooms
        ('evt-station-balcony-w-t2', '중앙역 서쪽 2층 발코니',
         '서쪽 철제 발코니 난간 너머로 체크무늬 대합실과 황금 시계가 한눈에 들어옵니다!',
         103.8, 108.0, 7.1, 4.5, 'lanterns', [329.63, 440.0, 523.25]),
        ('evt-station-balcony-e-t2', '중앙역 동쪽 2층 발코니',
         '동쪽 2층 철제 회랑을 걸으면 보랏빛 유리 천장 아래로 은은한 트램 종소리가 울려 퍼집니다!',
         140.2, 130.0, 7.1, 4.5, 'crystal_shimmer', [392.0, 493.88, 587.33]),
        ('evt-station-balcony-w-t3', '중앙역 서쪽 최상층 발코니',
         '보랏빛 유리 아치 바로 아래 최상층 회랑에서 황금 시계 구름다리와 열차 선로를 내려다보세요!',
         103.8, 122.0, 11.1, 5.0, 'crystal_shimmer', [523.25, 659.25, 783.99]),
        ('evt-station-balcony-e-t3', '중앙역 동쪽 최상층 발코니',
         '동쪽 최상층 철제 발코니에 오르면 대합실 전체를 울리는 종소리와 등불 물결이 발아래 펼쳐집니다!',
         140.2, 122.0, 11.1, 5.0, 'station_bell', [440.0, 554.37, 659.25, 880.0]),
        ('evt-casa-e4-hearth', '동쪽 4층 테라스 화롯방',
         '테라스 다리를 건너 들어선 동쪽 4층 카사 안쪽에서 따뜻한 등불 화로가 여행객을 반겨줍니다!',
         47.11, 203.2, 12.6, 2.2, 'firework_warm', [329.63, 415.3, 493.88]),
        ('evt-casa-w5-lantern', '서쪽 5층 테라스 마리골드 사랑방',
         '하늘다리를 건너 들어온 서쪽 5층 카사 방 안에 황금빛 마리골드 꽃잎과 등불 빛이 가득합니다!',
         -30.89, 203.2, 18.0, 2.2, 'petal_whirl', [392.0, 493.88, 587.33]),
        ('evt-casa-e5-candles', '동쪽 5층 테라스 별빛 서재',
         '동쪽 5층 하늘다리 너머 아늑한 카사 서재에서 은은한 촛불과 밤하늘의 고요함을 느껴보세요!',
         47.11, 242.2, 18.0, 2.2, 'lanterns', [349.23, 440.0, 523.25]),
        ('evt-casa-w6-hearth', '서쪽 6층 정상 테라스 화롯방',
         '서쪽 정상 하늘다리를 건너 들어선 6층 카사 안쪽에서 따뜻한 등불 화로가 밤하늘 아래 반짝입니다!',
         -30.89, 203.2, 23.4, 2.2, 'firework_warm', [329.63, 415.3, 493.88]),
        ('evt-casa-e6-hearth', '동쪽 6층 정상 테라스 별빛 화롯방',
         '동쪽 정상 하늘다리 너머 가장 높은 카사 안에서 은은한 화로 불빛과 별빛 정취가 흐릅니다!',
         47.11, 242.2, 23.4, 2.2, 'lanterns', [349.23, 440.0, 523.25]),
        # Mid-Tier Hillside & Alley Casa Anchor Rooms (Linternas, Acantilado Norte, Arco Este, Reloj)
        ('evt-casa-linternas-hearth', '등불 길 화로 사랑방',
         '등불 길 골목에서 들어선 아늑한 카사 안쪽에서 쌍등불 화로가 따뜻한 주황빛으로 반겨줍니다!',
         184.62, 241.48, 8.3909, 2.2, 'lanterns', [329.63, 440.0, 523.25]),
        ('evt-casa-acantilado-n-hearth', '북쪽 절벽 전망 화롯방',
         '북쪽 절벽 길목 카사에 들어서면 산바람을 막아주는 돌화로와 은은한 불꽃 선율이 흐릅니다!',
         -136.53, 288.52, 10.5295, 2.2, 'firework_warm', [293.66, 369.99, 440.0]),
        ('evt-casa-arco-e-hearth', '동쪽 별빛 아치 화로 성소',
         '동쪽 별빛 아치 아래 고요한 카사 안에서 마리골드 꽃잎과 화로 촛불이 잔잔히 빛납니다!',
         150.4, 393.24, 11.9808, 2.2, 'petal_whirl', [392.0, 493.88, 587.33]),
        ('evt-casa-reloj-hearth', '시계 골목 기타 화롯방',
         '시계 골목 안쪽 카사로 발을 들이면 따뜻한 화로 곁에서 부드러운 기타 화음이 울려 퍼집니다!',
         183.96, 118.32, 3.0441, 2.2, 'guitar_serenade', [349.23, 440.0, 523.25]),
        # Lower Hillside Terrace & Mid-Tier Lane Casa Anchor Rooms (West T2, East T2, Alebrijes, Panteón)
        ('evt-casa-w2-hearth', '서쪽 2층 테라스 화롯방',
         '서쪽 2층 테라스 길목의 아늑한 카사에 들어서면 따뜻한 돌화로와 쌍등불이 반겨줍니다!',
         -36.05, 164.15, 1.8, 2.2, 'firework_warm', [329.63, 415.3, 493.88]),
        ('evt-casa-e2-hearth', '동쪽 2층 테라스 화롯방',
         '동쪽 2층 계단 옆 카사 안쪽으로 들어서면 주황빛 쌍등불과 포근한 화로 온기가 감돕니다!',
         85.11, 203.15, 1.8, 2.2, 'lanterns', [349.23, 440.0, 523.25]),
        ('evt-casa-alebrijes-hearth', '알레브리헤 길 화로 사랑방',
         '알레브리헤 오솔길 옆 카사에 들어서면 따뜻한 화로 곁으로 잔잔한 기타 선율이 흐릅니다!',
         -125.61, 245.2, 8.8473, 2.2, 'guitar_serenade', [293.66, 369.99, 440.0]),
        ('evt-casa-panteon-hearth', '판테온 길 화로 성소',
         '판테온으로 이어지는 길목 카사 안에서 마리골드 꽃잎과 화로 촛불이 고요히 빛납니다!',
         -5.01, 229.04, 10.3731, 2.2, 'petal_whirl', [392.0, 493.88, 587.33]),
        # Infill Trolley Station Arrival Events (6 platforms)
        ('evt-station-acantilado-nw', 'Estación Acantilado Noroeste · 북서쪽 절벽역',
         '북서쪽 절벽 승강장에 청아한 트램 종소리가 울려 퍼지며 별빛 야경이 발아래 펼쳐집니다!',
         -121.5, 350.0, 25.16, 5.5, 'station_bell', [392.0, 523.25, 659.25]),
        ('evt-station-puerta-sur', 'Estación Puerta Sur · 남쪽 관문역',
         '마리골드 다리 위 남쪽 관문 승강장에 황금빛 트램 종소리와 축제 불빛이 반겨줍니다!',
         -1.4, 18.5, 19.2, 5.5, 'station_bell', [349.23, 440.0, 587.33]),
        ('evt-station-mirador-oeste', 'Estación Mirador Oeste · 서쪽 전망역',
         '서쪽 절벽 전망 승강장에 산들바람과 함께 경쾌한 트램 출발 종소리가 울립니다!',
         -175.0, 220.0, 15.9, 5.0, 'station_bell', [329.63, 440.0, 523.25]),
        ('evt-station-ciudad-baja', 'Estación Ciudad Baja · 아래 도시역',
         '아래 도시역 고가 승강장 위로 황금 등불이 반짝이며 트램 도착을 알립니다!',
         127.3, 66.0, 9.5, 5.0, 'station_bell', [293.66, 392.0, 523.25]),
        ('evt-station-mirador-velas', 'Estación Mirador Velas · 촛불 전망역',
         '촛불 성소가 한눈에 내려다보이는 승강장에서 따뜻한 종소리가 울려 퍼집니다!',
         -2.0, 391.5, 23.8, 5.5, 'station_bell', [392.0, 493.88, 659.25]),
        ('evt-station-terrazas-oeste', 'Estación Terrazas Oeste · 서쪽 테라스역',
         '서쪽 언덕 테라스를 내려다보는 승강장에 트램 종소리와 밤공기가 감돕니다!',
         -151.75, 61.0, 10.8, 5.5, 'station_bell', [329.63, 415.30, 523.25]),
    ]
    for rec in core_events:
        layout.add_event(*rec)

    # Outdoor Lower City Plaza & Hillside Overlook Interactive Spots
    outdoor_spots = [
        ('spot-plaza-abuelita-fountain', 'Plaza Abuelita Fountain',
         '할머니 광장 야외 분수대 · Outdoor Courtyard Fountain',
         -149.0, 100.2, LOWER_CITY, 2.8, 'rest', 'Make a Wish at Plaza Abuelita Fountain', False, 'firework_warm'),
        ('spot-plaza-mercado-oeste', 'Plaza Mercado Oeste Courtyard',
         '서쪽 시장 광장 마당 · West Market Night Courtyard',
         -152.0, 149.0, LOWER_CITY, 2.8, 'concert', 'Join the West Market Courtyard Rhythm', False, 'lanterns'),
        ('spot-plaza-supermercado', 'Plaza Supermercado Courtyard',
         '슈퍼마켓 광장 휴식터 · Cempasúchil Plaza Courtyard',
         82.0, 48.0, LOWER_CITY, 2.8, 'rest', 'Pause in the Supermarket Courtyard', False, 'petal_whirl'),
        ('spot-plaza-consejo-fountain', 'Plaza del Consejo Fountain',
         '대회의실 광장 분수대 · Council Garden Fountain',
         154.0, 46.8, LOWER_CITY, 2.8, 'shrine', 'Release Lanterns Over Council Fountain', False, 'shrine_lanterns'),
        ('spot-west-hills-south-overlook', 'West Hills South Overlook',
         '서쪽 남부 언덕 전망대 · Lower West Terrace Overlook',
         -34.0, 43.0, 1.8, 2.4, 'rest', 'Admire the Lower City from West Hills', False, 'lanterns'),
        ('spot-west-hills-summit-terrace', 'West Hills Summit Terrace',
         '서쪽 언덕 정상 테라스 · High West Skyline Shrine',
         -31.0, 199.0, 23.4, 2.4, 'shrine', 'Light a Summit Lantern on West Hills', False, 'alebrije_swoop'),
        ('spot-east-hills-central-overlook', 'East Hills Central Overlook',
         '동쪽 중앙 언덕 전망대 · Mid-Tier East Terrace Stage',
         44.5, 160.0, 12.6, 2.4, 'concert', 'Enjoy the East Hills Terrace Serenade', False, 'guitar_serenade'),
        ('spot-east-hills-summit-terrace', 'East Hills Summit Terrace',
         '동쪽 언덕 정상 테라스 · High East Skyline Shrine',
         47.0, 238.0, 23.4, 2.4, 'shrine', 'Celebrate at the East Hills Summit', False, 'concert_finale'),
        ('spot-west-hills-lower-terrace', 'West Hills Lower Terrace',
         '서쪽 언덕 첫째 테라스 · First-Tier Stone Courtyard',
         -71.5, 43.0, LOWER_CITY, 2.4, 'rest', 'Release a Marigold Courtyard Lantern', False, 'lanterns'),
        ('spot-west-hills-skybridge-terrace', 'West Hills Skybridge Overlook',
         '서쪽 언덕 하늘다리 전망대 · Fifth-Tier Skybridge Crossing',
         -33.5, 199.0, 18.0, 2.4, 'rest', 'Watch Petals Drift Across the Skybridge', False, 'petal_whirl'),
        ('spot-east-hills-lower-terrace', 'East Hills Lower Terrace',
         '동쪽 언덕 첫째 테라스 · First-Tier Lantern Walkway',
         44.5, 43.0, LOWER_CITY, 2.4, 'rest', 'Light the Lower Terrace Sparklers', False, 'firework_warm'),
        ('spot-east-hills-lantern-step', 'East Hills Lantern Step',
         '동쪽 언덕 등불 계단 테라스 · Second-Tier Music Porch',
         44.5, 160.0, 1.8, 2.4, 'rest', 'Listen to the Hillside Guitar Echo', False, 'guitar_serenade'),
        ('spot-east-hills-north-terrace', 'East Hills North Overlook',
         '동쪽 언덕 5층 등불 전망대 · Fifth-Tier Lantern Overlook',
         85.5, 199.0, 18.0, 2.4, 'rest', 'Gaze Across the Illuminated East Skyline', False, 'lanterns'),
        # Plaza of Memories Central Ofrenda Shrine & Curated Interior Spots
        ('plaza-ofrenda', 'Plaza of Memories Ofrenda',
         '추억 광장 중앙 오프렌다 · Central Remembrance Altar',
         0.0, 74.5, 0.9, 3.2, 'shrine', 'Light a Remembrance Candle', False, 'shrine_lanterns'),
        ('lantern-street-atelier', 'Papel Picado Atelier',
         '등불 거리 종이 공방 · Lantern & Banner Workshop',
         -10.41, 65.0, 0.9, 2.4, 'shop', 'Craft a Papel Picado Banner', False, 'confetti_swirl'),
        ('lantern-street-florist', 'Florería Cempasúchil',
         '등불 거리 마리골드 꽃가게 · Marigold Florist Shop',
         10.41, 58.8, 0.9, 2.4, 'shop', 'Gather Fresh Marigold Petals', False, 'petal_whirl'),
        ('crown-tower-gallery', 'Crown Tower Lantern Gallery',
         '왕관탑 등불 갤러리 · West Tower Sanctuary',
         -7.62, 152.56, 8.1, 2.0, 'shrine', 'Light the Crown Tower Beacon', False, 'lanterns'),
        ('west-terrace-casa-altar', 'West Terrace Family Ofrenda',
         '서쪽 테라스 가족 오프렌다 · Hillside Casa Altar',
         -68.89, 46.56, LOWER_CITY, 2.2, 'shrine', 'Light a Family Remembrance Candle', False, 'shrine_lanterns'),
        ('east-terrace-casa-parlor', 'East Terrace Guitar Parlor',
         '동쪽 테라스 기타 살롱 · Hillside Casa Music Room',
         47.11, 46.56, 7.2, 2.2, 'rest', 'Strum the Parlor Guitar', False, 'guitar_serenade'),
        # Estación Central Upper Balcony & Bridged Upper Terrace Casa Vantage Spots
        ('station-upper-balcony', 'Estación Central Upper Gallery',
         '중앙역 최상층 철제 발코니 · Vaulted Glass Overlook',
         103.8, 122.0, 11.1, 2.2, 'rest', 'Gaze Across the Vaulted Concourse', False, 'crystal_shimmer'),
        ('casa-e4-hearth', 'East Terrace 4 Hearth Casa',
         '동쪽 4층 테라스 화롯방 · Bridged Hillside Hearth',
         47.1, 203.2, 12.6, 2.2, 'rest', 'Warm Your Hands by the Casa Hearth', False, 'firework_warm'),
        ('casa-w5-parlor', 'West Terrace 5 Marigold Parlor',
         '서쪽 5층 테라스 마리골드 사랑방 · Skybridge Lantern Room',
         -30.9, 203.2, 18.0, 2.2, 'rest', 'Scatter Marigold Petals by the Hearth', False, 'petal_whirl'),
        ('casa-e5-study', 'East Terrace 5 Starlight Study',
         '동쪽 5층 테라스 별빛 서재 · Upper Terrace Candle Nook',
         47.1, 242.2, 18.0, 2.2, 'shrine', 'Light a Starlight Study Candle', False, 'shrine_lanterns'),
        ('casa-w6-hearth', 'West Terrace 6 Summit Hearth Casa',
         '서쪽 6층 정상 테라스 화롯방 · Summit Skywalk Hearth Room',
         -30.9, 203.2, 23.4, 2.2, 'rest', 'Warm Your Hands at the West Summit Hearth', False, 'petal_whirl'),
        ('casa-e6-hearth', 'East Terrace 6 Summit Hearth Shrine',
         '동쪽 6층 정상 테라스 별빛 화롯방 · Highest Terrace Lantern Sanctuary',
         47.1, 242.2, 23.4, 2.2, 'shrine', 'Light a Summit Hearth Candle', False, 'shrine_lanterns'),
        # Mid-Tier Hillside & Alley Casa Hearth Discovery Spots
        ('casa-linternas-hearth', 'Camino de las Linternas Hearth Casa',
         '등불 길 화로 사랑방 · Lantern Walk Hearth Parlor',
         184.62, 241.48, 8.3909, 2.2, 'rest', 'Tend the Lantern Walk Hearth', False, 'lanterns'),
        ('casa-acantilado-n-hearth', 'North Cliff Overlook Hearth Casa',
         '북쪽 절벽 전망 화롯방 · Cliffside Ember Sanctuary',
         -136.53, 288.52, 10.5295, 2.2, 'rest', 'Warm Up by the Cliffside Hearth', False, 'firework_warm'),
        ('casa-arco-e-hearth', 'East Star Arch Hearth Shrine',
         '동쪽 별빛 아치 화로 성소 · Starlight Arch Candle Room',
         150.4, 393.24, 11.9808, 2.2, 'shrine', 'Light a Star Arch Hearth Candle', False, 'shrine_lanterns'),
        ('casa-reloj-hearth', 'Clock Alley Hearth Parlor',
         '시계 골목 기타 화롯방 · Clockmaker Alley Music Nook',
         183.96, 118.32, 3.0441, 2.2, 'rest', 'Listen to the Clock Alley Hearth Chords', False, 'guitar_serenade'),
        # Lower Hillside Terrace & Mid-Tier Lane Casa Hearth Discovery Spots
        ('casa-w2-hearth', 'West Terrace 2 Hearth Casa',
         '서쪽 2층 테라스 화롯방 · Lower Terrace Lantern Hearth',
         -36.05, 164.15, 1.8, 2.2, 'rest', 'Warm Up by the West Terrace Hearth', False, 'firework_warm'),
        ('casa-e2-hearth', 'East Terrace 2 Hearth Casa',
         '동쪽 2층 테라스 화롯방 · Lower East Lantern Parlor',
         85.11, 203.15, 1.8, 2.2, 'rest', 'Tend the East Terrace Hearth', False, 'lanterns'),
        ('casa-alebrijes-hearth', 'Alebrije Trail Hearth Parlor',
         '알레브리헤 길 화로 사랑방 · Spirit-Guide Trail Hearth',
         -125.61, 245.2, 8.8473, 2.2, 'rest', 'Listen to the Alebrije Trail Hearth Chords', False, 'guitar_serenade'),
        ('casa-panteon-hearth', 'Panteón Road Hearth Shrine',
         '판테온 길 화로 성소 · Candlelight Lane Sanctuary',
         -5.01, 229.04, 10.3731, 2.2, 'shrine', 'Light a Panteón Road Hearth Candle', False, 'shrine_lanterns'),
        # Transit Terminal Stations (12 remaining unique physical hubs; Estación Central is registered in grand_central_station)
        ('station-mirador-este', 'Estación Mirador Este',
         '동쪽 전망역 · East Lookout Trolley Station',
         204.5, 218.0, 8.1, 6.5, 'station', 'Ring Departure Bell & Board Trolley', False, 'station_bell'),
        ('station-panteon-norte', 'Estación Panteón Norte',
         '북쪽 성소역 · North Sanctuary Trolley Station',
         84.0, 345.0, 11.7, 6.5, 'station', 'Ring Departure Bell & Board Trolley', False, 'station_bell'),
        ('station-mirador-velas', 'Estación Mirador Velas',
         '촛불 전망역 · Candle Sanctuary Trolley Station',
         -2.0, 391.5, 23.8, 6.5, 'station', 'Ring Departure Bell & Board Trolley', False, 'station_bell'),
        ('station-acantilado-noroeste', 'Estación Acantilado Noroeste',
         '북서쪽 절벽역 · Northwest Cliff Trolley Station',
         -120.5, 350.0, 25.16, 6.5, 'station', 'Ring Departure Bell & Board Trolley', False, 'station_bell'),
        ('station-mirador-oeste', 'Estación Mirador Oeste',
         '서쪽 전망역 · West Mirador Trolley Station',
         -175.0, 220.0, 15.9, 6.5, 'station', 'Ring Departure Bell & Board Trolley', False, 'station_bell'),
        ('station-mercado-oeste', 'Estación Mercado Oeste',
         '서쪽 시장역 · West Market Trolley Station',
         -144.5, 122.0, 2.7, 6.5, 'station', 'Ring Departure Bell & Board Trolley', False, 'station_bell'),
        ('station-terrazas-oeste', 'Estación Terrazas Oeste',
         '서쪽 테라스역 · West Hills Terrace Trolley Station',
         -148.5, 61.0, 10.8, 6.5, 'station', 'Ring Departure Bell & Board Trolley', False, 'station_bell'),
        ('station-puerta-sur', 'Estación Puerta Sur',
         '남쪽 관문역 · South Gate Trolley Station',
         0.0, 18.0, 19.2, 6.5, 'station', 'Ring Departure Bell & Board Trolley', False, 'station_bell'),
        ('station-ciudad-baja', 'Estación Ciudad Baja',
         '아래 도시역 · Lower City Trolley Station',
         127.2, 64.0, 9.5, 6.5, 'station', 'Ring Departure Bell & Board Trolley', False, 'station_bell'),
        ('station-crown-hub', 'Crown Hub',
         '크라운 승강장 · Teleférico Twin Cable-Car Terminal',
         -24.0, 158.0, 8.1, 6.0, 'station', 'Check Cable Car Departures', False, 'station_bell'),
        ('station-mirador-estrellas', 'Estación Mirador de las Estrellas',
         '별빛 정상 승강장 · Starlight Summit Cable-Car Terminal',
         0.0, 464.0, 18.9, 6.0, 'station', 'Check Summit Cable Car Departures', False, 'station_bell'),
        ('station-sala-mirador', 'Estación Sala Mirador',
         '스카이 회의실 승강장 · East Cable-Car Terminal',
         166.0, 182.0, 8.1, 6.0, 'station', 'Check East Cable Car Departures', False, 'station_bell'),
        ('east-overlook-pavilion', 'East Overlook Lantern Pavilion',
         '동쪽 전망대 등불 정자 · East Overlook Pavilion & Cliffside Lanterns',
         204.5, 206.0, 8.1, 4.2, 'rest', 'Rest Beneath the East Overlook Lanterns', False, 'lanterns'),
    ]
    for rec in outdoor_spots:
        layout.add_spot(*rec)

    # ------------------------------------------------------------------
    # 3. LIVELY COCO SKELETON NPCS (60 characters with rich musical instruments & sounds!)
    # Format: (id, name, role, color, hat, prop, path, floor, speed, sound)
    # ------------------------------------------------------------------
    npc_defs = [
        # Marigold Bridge & Arrival Gate
        ('npc-hector', 'Héctor', '길잡이 기타리스트', '#8e44ad', 'sombrero', 'guitar',
         [(1.8, 8.0, 0.0), (1.8, 37.5, 0.0), (-1.8, 37.5, 0.0), (-1.8, 8.0, 0.0)], 0.0, 1.35, 'guitar'),
        ('npc-customs', 'Oficial Mateo', '입국 안내원', '#2d8a8e', 'cap', 'clipboard',
         [(-3.5, 45.0, 0.0), (3.5, 45.0, 0.0)], 0.0, 1.1, 'conductor'),
        ('npc-bridge-dancer', 'Camila', '마라카스 꽃잎 무용수', '#e84393', 'crown', 'maracas',
         [(-2.2, 39.5, 0.0), (2.2, 43.8, 0.0), (-2.2, 43.8, 0.0)], 0.0, 1.4, 'maracas'),

        # Lantern Street & Plaza of Memories (Full Mariachi Trio + Café Barista!)
        ('npc-mariachi-1', 'Don Miguel', '마리아치 기타리스트', '#c0392b', 'sombrero', 'guitar',
         [(-4.5, 73.5, 0.9)], 0.9, 0.0, 'guitar'),
        ('npc-mariachi-2', 'Señora Elena', '마리아치 가수', '#d63078', 'crown', 'marigold',
         [(4.5, 73.5, 0.9)], 0.9, 0.0, 'singer'),
        ('npc-mariachi-trumpet', 'Maestro Rodrigo', '마리아치 트럼펫 연주자', '#f39c12', 'sombrero', 'trumpet',
         [(0.0, 69.2, 0.9)], 0.9, 0.0, 'trumpet'),
        ('npc-plaza-cafe-barista', 'Barista Sofía', '광장 노천 카페 바리스타', '#e17055', 'crown', 'coffee',
         [(-10.8, 86.2, 0.9)], 0.9, 0.0, 'coffee'),
        ('npc-plaza-walker-1', 'Diego', '광장 산책객', '#2980b9', 'fedora', 'none',
         [(-6.5, 74.0, 0.9), (11.0, 74.0, 0.9), (11.0, 88.0, 0.9), (-8.5, 88.0, 0.9)], 0.9, 1.3, 'lantern'),
        ('npc-plaza-walker-2', 'Valentina', '등불 거리 꽃장수', '#f39c12', 'crown', 'marigold',
         [(-4.2, 57.5, 0.9), (-4.2, 68.0, 0.9), (4.2, 68.0, 0.9), (4.2, 57.5, 0.9)], 0.9, 1.25, 'maracas'),
        ('npc-alebrije-guide', 'Lucía', '알레브리헤 연구가', '#00b894', 'crown', 'clipboard',
         [(6.2, 87.0, 0.9), (9.8, 87.0, 0.9)], 0.9, 1.1, 'crystal'),

        # Belfry Walk, Palacio, Lantern Quarter, Galleries & Crown Overlook
        ('npc-palacio-host', 'Maestro Julio', '궁전 아코디언 악사', '#9b59b6', 'tophat', 'accordion',
         [(-3.0, 104.5, 2.7), (3.0, 104.5, 2.7)], 2.7, 0.9, 'accordion'),
        ('npc-belfry-stroll', 'Rosa', '종탑 바이올리니스트', '#e67e22', 'fedora', 'violin',
         [(-18.0, 101.5, 2.7), (18.0, 101.5, 2.7)], 2.7, 1.2, 'violin'),
        ('npc-lq-merchant', 'Carlos', '랜턴 장인', '#16a085', 'sombrero', 'lantern',
         [(-18.5, 128.0, 5.4), (18.5, 128.0, 5.4), (18.5, 125.6, 5.4), (-18.5, 125.6, 5.4)], 5.4, 1.35, 'lantern'),
        ('npc-gallery-cafe-w', 'Barista Lucero', '서쪽 회랑 초콜릿 카페지기', '#d35400', 'crown', 'coffee',
         [(-20.8, 125.6, 5.4)], 5.4, 0.0, 'coffee'),
        ('npc-gallery-cafe-e', 'Barista Mateo', '동쪽 회랑 별빛 카페지기', '#8e44ad', 'fedora', 'coffee',
         [(20.8, 125.6, 5.4)], 5.4, 0.0, 'coffee'),
        ('npc-crown-musician', 'Don Alejandro', '왕관 전망대 기타리스트', '#c0392b', 'sombrero', 'guitar',
         [(4.5, 158.0, 8.1)], 8.1, 0.0, 'guitar'),
        ('npc-crown-guide', 'Estrella', '케이블카 안내원', '#fd79a8', 'cap', 'lantern',
         [(-24.0, 156.5, 8.1), (2.0, 156.5, 8.1)], 8.1, 1.2, 'conductor'),

        # Grand Central Trolley Station (Estación Central)
        ('npc-conductor', 'Jefe Ramón', '중앙역 기관사', '#c0392b', 'cap', 'lantern',
         [(114.5, 112.0, 2.7), (114.5, 132.0, 2.7)], 2.7, 1.25, 'conductor'),
        ('npc-station-commuter-1', 'Valeria', '중앙역 승객', '#e84393', 'crown', 'coffee',
         [(106.0, 109.5, 2.7), (106.0, 136.0, 2.7), (112.0, 136.0, 2.7), (112.0, 109.5, 2.7)], 2.7, 1.35, 'coffee'),
        ('npc-station-commuter-2', 'Javier', '트램 여행객', '#3498db', 'fedora', 'briefcase',
         [(130.0, 108.0, 2.7), (130.0, 136.0, 2.7)], 2.7, 1.25, 'meeting'),
        ('npc-station-violinist', 'Marisol', '역전 바이올리니스트', '#f1c40f', 'crown', 'violin',
         [(110.0, 122.0, 2.7)], 2.7, 0.0, 'violin'),
        ('npc-station-accordion', 'Don Felipe', '대합실 아코디언 연주자', '#16a085', 'fedora', 'accordion',
         [(133.0, 122.0, 2.7)], 2.7, 0.0, 'accordion'),

        # Supermarkets (Grand Supermarket & West Mercado Express)
        ('npc-super-cashier', 'Doña Carmen', '슈퍼마켓 점장', '#27ae60', 'crown', 'none',
         [(84.0, 59.0, LOWER_CITY), (89.0, 59.0, LOWER_CITY)], LOWER_CITY, 1.1, 'market'),
        ('npc-super-shopper-1', 'Pedro', '장보는 시민', '#e67e22', 'sombrero', 'marigold',
         [(81.0, 59.0, LOWER_CITY), (81.0, 66.0, LOWER_CITY), (83.0, 66.0, LOWER_CITY), (83.0, 59.0, LOWER_CITY)], LOWER_CITY, 1.25, 'market'),
        ('npc-west-super-clerk', 'Isabel', '서쪽 마트 점원', '#1abc9c', 'cap', 'none',
         [(-152.0, 156.0, LOWER_CITY), (-147.0, 156.0, LOWER_CITY)], LOWER_CITY, 1.1, 'market'),

        # Meeting & Conference Centers (Casa del Consejo & Sala Mirador)
        ('npc-meeting-host', 'Arquitecto Luis', '도시계획 회의 진행자', '#5f27cd', 'fedora', 'briefcase',
         [(151.8, 59.5, LOWER_CITY), (150.5, 63.0, LOWER_CITY)], LOWER_CITY, 0.4, 'meeting'),
        ('npc-meeting-member', 'Directora Ana', '축제 총감독', '#ff6b81', 'crown', 'clipboard',
         [(149.5, 64.0, LOWER_CITY)], LOWER_CITY, 0.0, 'meeting'),
        ('npc-sky-meeting-host', 'Maestro Víctor', '스카이 회의실 호스트', '#00cec9', 'tophat', 'briefcase',
         [(184.0, 179.0, 8.1)], 8.1, 0.0, 'meeting'),

        # All Enterable Cafés!
        ('npc-cafe-marigold', 'Barista Frida', '카페 마리골드 바리스타', '#e17055', 'crown', 'coffee',
         [(-48.5, 60.5, 2.7)], 2.7, 0.0, 'coffee'),
        ('npc-cafe-marigold-gtr', 'Trovador Paco', '카페 마리골드 기타리스트', '#d35400', 'sombrero', 'guitar',
         [(-45.0, 67.5, 2.7)], 2.7, 0.0, 'guitar'),
        ('npc-cafe-estacion', 'Barista Tomás', '중앙역 카페 바리스타', '#0984e3', 'fedora', 'coffee',
         [(162.0, 123.0, 2.7)], 2.7, 0.0, 'coffee'),
        ('npc-cafe-abuelita', 'Abuelita Coco', '빵집 할머니', '#fdcb6e', 'crown', 'coffee',
         [(-149.0, 91.0, LOWER_CITY)], LOWER_CITY, 0.0, 'coffee'),
        ('npc-cafe-mirador', 'Barista Clara', '절벽 전망 카페지기', '#e84393', 'crown', 'coffee',
         [(-198.0, 217.0, 8.1)], 8.1, 0.0, 'coffee'),
        ('npc-cafe-acantilado', 'Barista Renata', '절벽 초콜릿 카페지기', '#c0392b', 'crown', 'coffee',
         [(-166.0, 288.0, 10.2)], 10.2, 0.0, 'coffee'),
        ('npc-cafe-estrella', 'Barista Gabriel', '별빛 카페 바리스타', '#6c5ce7', 'fedora', 'coffee',
         [(-92.0, 347.0, 11.7)], 11.7, 0.0, 'coffee'),
        ('npc-cafe-velas', 'Barista Aurora', '촛불 성소 카페지기', '#a55eea', 'crown', 'coffee',
         [(-17.2, 333.5, 11.7)], 11.7, 0.0, 'coffee'),
        ('npc-cafe-summit', 'Barista Celeste', '별빛 정상 카페지기', '#5352ed', 'crown', 'coffee',
         [(-22.5, 463.5, 18.9)], 18.9, 0.0, 'coffee'),

        # Candlelit Panteón, Fiesta Stage (FULL MARIACHI BAND!), Cenote, Summit & Winding Alleys!
        ('npc-panteon-keeper', 'Abuelo Ernesto', '촛불 성소 지킴이', '#f39c12', 'sombrero', 'lantern',
         [(-3.2, 306.0, 11.7), (-3.2, 326.8, 11.7), (3.2, 326.8, 11.7), (3.2, 306.0, 11.7)], 11.7, 1.15, 'lantern'),
        ('npc-panteon-violin', 'Señorita Alma', '성소 바이올리니스트', '#a29bfe', 'crown', 'violin',
         [(3.8, 327.5, 11.7)], 11.7, 0.0, 'violin'),
        ('npc-panteon-visitor', 'Beatriz', '성소 참배객', '#a29bfe', 'crown', 'marigold',
         [(0.0, 333.0, 11.7)], 11.7, 0.0, 'singer'),
        ('npc-fiesta-star', 'Cantante Emilio', '피에스타 리드보컬 & 기타', '#ff4757', 'sombrero', 'guitar',
         [(118.0, 384.5, 11.7), (121.0, 391.5, 11.7), (115.0, 391.5, 11.7)], 11.7, 1.1, 'guitar'),
        ('npc-fiesta-trumpet', 'Trompetista Arturo', '피에스타 트럼펫 연주자', '#ffa502', 'sombrero', 'trumpet',
         [(113.5, 393.5, 11.7)], 11.7, 0.0, 'trumpet'),
        ('npc-fiesta-accordion', 'Acordeonista Bruno', '피에스타 아코디언 연주자', '#2ed573', 'fedora', 'accordion',
         [(122.5, 393.5, 11.7)], 11.7, 0.0, 'accordion'),
        ('npc-fiesta-dancer', 'Paloma', '축제 마라카스 댄서', '#ff6b81', 'crown', 'maracas',
         [(110.0, 383.0, 11.7), (126.0, 383.0, 11.7)], 11.7, 1.45, 'maracas'),
        ('npc-cenote-explorer', 'Explorador Leo', '수정 동굴 탐험가', '#00d2d3', 'fedora', 'lantern',
         [(-82.0, 158.0, 5.4), (-82.0, 172.0, 5.4)], 5.4, 1.15, 'crystal'),
        ('npc-gym-coach', 'Coach Dante', '야외 피트니스 코치', '#2ed573', 'cap', 'none',
         [(53.0, 84.0, 2.7), (59.0, 84.0, 2.7)], 2.7, 1.35, 'coach'),
        ('npc-summit-stargazer', 'Astrónoma Luna', '별빛 천문학자', '#70a1ff', 'tophat', 'lantern',
         [(12.0, 474.0, 18.9), (-22.0, 466.0, 18.9)], 18.9, 1.1, 'crystal'),
        ('npc-north-station', 'Conductora Alma', '북쪽역 역무원', '#ff9f43', 'cap', 'lantern',
         [(86.0, 338.0, 11.7), (86.0, 354.0, 11.7)], 11.7, 1.2, 'conductor'),
        ('npc-west-station', 'Conductor Pablo', '서쪽역 역무원', '#54a0ff', 'cap', 'lantern',
         [(-144.0, 116.0, 2.7), (-144.0, 130.0, 2.7)], 2.7, 1.2, 'conductor'),
        ('npc-east-station', 'Conductora Inés', '동쪽역 역무원', '#ff6b81', 'cap', 'lantern',
         [(203.0, 210.0, 8.1), (203.0, 224.0, 8.1)], 8.1, 1.2, 'conductor'),
        # Extra strolling citizens & street musicians in alleys & plazas
        ('npc-alley-w1', 'Nicolás', '기타 골목 연주자', '#f368e0', 'sombrero', 'guitar',
         [(-57.0, 92.0, 3.63358), (-53.5, 106.0, 4.398201)], 4.0, 1.1, 'guitar'),
        ('npc-alley-e1', 'Fernanda', '산책하는 화가', '#ff9ff3', 'crown', 'marigold',
         [(76.0, 93.0, 2.917113), (92.0, 111.0, 2.733999)], 2.8, 1.2, 'maracas'),
        ('npc-lower-stroll-1', 'Andrés', '하층 회랑 트럼펫 악사', '#48dbfb', 'fedora', 'trumpet',
         [(-59.0, 50.0, LOWER_CITY), (-59.0, 145.0, LOWER_CITY)], LOWER_CITY, 1.3, 'trumpet'),
        ('npc-lower-stroll-2', 'Gabriela', '하층 회랑 상인', '#ff6b6b', 'crown', 'marigold',
         [(59.0, 50.0, LOWER_CITY), (59.0, 145.0, LOWER_CITY)], LOWER_CITY, 1.3, 'maracas'),
        ('npc-panteon-bridge', 'Sebastián', '촛불 언덕 기타리스트', '#feca57', 'sombrero', 'guitar',
         [(-4.0, 195.0, 9.344489), (6.0, 265.0, 10.931874)], 10.0, 1.2, 'guitar'),
        ('npc-artist-stroll', 'Jimena', '예술가 마을 바이올리니스트', '#ff9f43', 'crown', 'violin',
         [(-104.0, 327.0, 11.7), (-91.0, 345.0, 11.7)], 11.7, 1.25, 'violin'),
        ('npc-balcony-musician', 'Mateo el Trovador', '하늘다리 세레나데 악사', '#e056fd', 'sombrero', 'guitar',
         [(10.0, 55.9, 9.0), (-11.4, 55.9, 9.0)], 9.0, 0.9, 'guitar'),
        # Outdoor Lower City Plaza & Hillside Overlook Terrace NPCs
        ('npc-plaza-abuelita-musician', 'Don Mateo', '할머니 광장 기타리스트', '#e67e22', 'sombrero', 'guitar',
         [(-155.5, 106.5, LOWER_CITY), (-145.5, 106.5, LOWER_CITY), (-145.5, 95.0, LOWER_CITY), (-149.0, 94.0, LOWER_CITY)], LOWER_CITY, 1.15, 'guitar'),
        ('npc-plaza-mercado-vendor', 'Doña Marisol', '서쪽 시장 광장 꽃상인', '#f39c12', 'crown', 'marigold',
         [(-165.0, 148.0, LOWER_CITY), (-141.0, 148.0, LOWER_CITY), (-141.0, 152.5, LOWER_CITY), (-165.0, 152.5, LOWER_CITY)], LOWER_CITY, 1.2, 'maracas'),
        ('npc-plaza-super-musician', 'Trovador Diego', '슈퍼마켓 광장 아코디언 악사', '#16a085', 'fedora', 'accordion',
         [(61.5, 48.0, LOWER_CITY), (96.0, 48.0, LOWER_CITY), (96.0, 52.0, LOWER_CITY), (61.5, 52.0, LOWER_CITY)], LOWER_CITY, 1.15, 'accordion'),
        ('npc-plaza-consejo-guide', 'Maestro Esteban', '대회의실 광장 트럼펫 악사', '#5f27cd', 'sombrero', 'trumpet',
         [(144.0, 46.5, LOWER_CITY), (164.0, 46.5, LOWER_CITY), (164.0, 56.5, LOWER_CITY), (144.0, 56.5, LOWER_CITY)], LOWER_CITY, 1.2, 'trumpet'),
        ('npc-hill-w-south-t2', 'Luciana', '서쪽 남부 언덕 바이올리니스트', '#e84393', 'crown', 'violin',
         [(-36.2, 43.0, 1.8), (-29.5, 43.0, 1.8)], 1.8, 1.0, 'violin'),
        ('npc-hill-w-mid-t3', 'Rafael', '서쪽 중턱 언덕 등불지기', '#2980b9', 'fedora', 'lantern',
         [(-112.2, 82.0, 7.2), (-105.5, 82.0, 7.2)], 7.2, 1.05, 'lantern'),
        ('npc-hill-w-central-t4', 'Doña Beatriz', '서쪽 중앙 언덕 주민', '#f368e0', 'crown', 'marigold',
         [(-36.2, 160.0, 12.6), (-29.5, 160.0, 12.6)], 12.6, 0.95, 'singer'),
        ('npc-hill-w-upper-t6', 'Don Aurelio', '서쪽 정상 테라스 기타리스트', '#c0392b', 'sombrero', 'guitar',
         [(-31.6, 199.0, 23.4), (-29.2, 199.0, 23.4)], 23.4, 0.9, 'guitar'),
        ('npc-hill-e-south-t3', 'Señora Carmen', '동쪽 남부 언덕 마라카스 악사', '#ff9f43', 'crown', 'maracas',
         [(41.8, 43.0, 7.2), (48.5, 43.0, 7.2)], 7.2, 1.05, 'maracas'),
        ('npc-hill-e-central-t4', 'Maestro Joaquín', '동쪽 중앙 언덕 아코디언 악사', '#00b894', 'fedora', 'accordion',
         [(41.8, 160.0, 12.6), (48.5, 160.0, 12.6)], 12.6, 1.0, 'accordion'),
        ('npc-hill-e-north-t5', 'Sofía de la Colina', '동쪽 북부 언덕 등불 산책객', '#6c5ce7', 'tophat', 'lantern',
         [(84.4, 199.0, 18.0), (86.8, 199.0, 18.0)], 18.0, 0.9, 'lantern'),
        ('npc-hill-e-upper-t6', 'Cantante Valeria', '동쪽 정상 테라스 트럼펫 악사', '#ff4757', 'sombrero', 'trumpet',
         [(46.4, 238.0, 23.4), (48.8, 238.0, 23.4)], 23.4, 0.9, 'trumpet'),
        # Zero-GLB Micro-Expansion NPCs: Plazas, Curved Corridors, and Flagship Casas (PR #576)
        ('npc-acantilado-host', 'Doña Valeria', '절벽 테라스 호스트', '#d35400', 'crown', 'coffee',
         [(-170.0, 278.0, 10.2)], 10.2, 0.0, 'coffee'),
        ('npc-estacion-host', 'Don Ramiro', '중앙역 광장 바리스타', '#2980b9', 'fedora', 'coffee',
         [(152.0, 114.0, 2.7)], 2.7, 0.0, 'coffee'),
        ('npc-mirador-w-host', 'Luciana', '서쪽 전망 테라스 안내원', '#9b59b6', 'crown', 'lantern',
         [(-202.0, 206.0, 8.1)], 8.1, 0.0, 'lantern'),
        ('npc-lower-musician', 'Trovador Mateo', '하부 도시 정자 기타리스트', '#f39c12', 'sombrero', 'guitar',
         [(-36.5, 34.0, -3.6)], -3.6, 0.0, 'guitar'),
        ('npc-arco-w', 'Vigilante Aurora', '서쪽 별빛 아치 순찰대원', '#3498db', 'cap', 'lantern',
         [(-205.0, 445.0, 16.591932), (-174.6, 457.1, 16.739339), (-142.4, 462.3, 17.551922), (-174.6, 457.1, 16.739339)], 16.5919, 1.25, 'lantern'),
        ('npc-arco-e', 'Sereno Joaquín', '동쪽 별빛 아치 등불지기', '#e67e22', 'sombrero', 'lantern',
         [(194.6, 445.7, 15.362034), (168.1, 464.5, 16.848086), (136.8, 472.5, 17.584683), (168.1, 464.5, 16.848086)], 15.362, 1.25, 'lantern'),
        ('npc-linternas', 'Farolera Sofía', '등불의 길 안내원', '#e84393', 'crown', 'lantern',
         [(191.2, 284.5, 9.592354), (209.5, 300.4, 10.330606), (224.3, 319.6, 10.427327), (209.5, 300.4, 10.330606)], 9.5924, 1.2, 'lantern'),
        ('npc-reloj', 'Relojero Félix', '시계 골목 순회 기술자', '#16a085', 'tophat', 'briefcase',
         [(236.5, 149.7, 5.628098), (247.6, 179.6, 6.491019), (242.9, 211.7, 7.209768), (247.6, 179.6, 6.491019)], 5.6281, 1.3, 'conductor'),
        ('npc-alebrijes', 'Guía Mariposa', '알레브리헤 오솔길 관찰자', '#a55eea', 'crown', 'marigold',
         [(-96.3, 196.5, 6.524671), (-116.1, 222.0, 7.878273), (-122.7, 253.6, 9.205067), (-116.1, 222.0, 7.878273)], 6.5247, 1.2, 'maracas'),
        ('npc-panteon', 'Cantor Emiliano', '성소 산책로 바이올리니스트', '#c0392b', 'fedora', 'violin',
         [(-5.5, 199.0, 9.533674), (-1.0, 227.9, 10.364115), (3.5, 257.2, 10.834174), (-1.0, 227.9, 10.364115)], 9.5336, 1.15, 'violin'),
        ('npc-flores', 'Florista Carmen', '꽃의 언덕길 마리골드 정원사', '#ff9f43', 'crown', 'marigold',
         [(-165.0, 155.0, LOWER_CITY), (-202.8, 168.8, 0.413108), (-234.7, 177.8, 3.001431), (-202.8, 168.8, 0.413108)], LOWER_CITY, 1.15, 'maracas'),
        ('npc-ocaso', 'Caminante Diego', '노을 다리 산책 안내원', '#1abc9c', 'sombrero', 'guitar',
         [(-116.5, 178.5, 6.113504), (-135.0, 189.6, 6.533622), (-153.4, 200.8, 7.52227), (-135.0, 189.6, 6.533622)], 6.1135, 1.2, 'guitar'),
        ('npc-casa-plaza', 'Abuela Beatriz', '추억 광장 카사 안주인', '#d63078', 'crown', 'marigold',
         [(-16.2, 70.8, 0.9)], 0.9, 0.0, 'lantern'),
        ('npc-casa-belfry', 'Artesano Lorenzo', '종탑 안뜰 카사 공예가', '#0984e3', 'fedora', 'clipboard',
         [(-9.8, 102.6, 2.7)], 2.7, 0.0, 'conductor'),
        ('npc-casa-balcony', 'Poeta Clara', '등불 발코니 카사 시인', '#6c5ce7', 'crown', 'lantern',
         [(-13.4, 57.8, 9.0)], 9.0, 0.0, 'singer'),
        ('npc-casa-arco-w', 'Astrónoma Elena', '별빛 아치 카사 별지기', '#00cec9', 'tophat', 'lantern',
         [(-121.2, 351.6, 11.9335)], 11.9335, 0.0, 'crystal'),
        # Elevated Landmark NPCs: Bridged Hillside Casas & Elevated Transit Stations
        ('npc-casa-w5-parlor', 'Doña Soledad', '서쪽 5층 사랑방 안주인', '#e67e22', 'crown', 'marigold',
         [(-31.5, 202.0, 18.0)], 18.0, 0.0, 'lantern'),
        ('npc-casa-e5-study', 'Erudito Marcos', '동쪽 5층 별빛 서재 학자', '#6c5ce7', 'tophat', 'lantern',
         [(46.5, 241.0, 18.0)], 18.0, 0.0, 'crystal'),
        ('npc-casa-e4-hearth', 'Don Hernán', '동쪽 4층 화롯방 기타리스트', '#d35400', 'sombrero', 'guitar',
         [(46.5, 202.0, 12.6)], 12.6, 0.0, 'guitar'),
        ('npc-station-upper-balcony', 'Vigía Camila', '중앙역 상층 회랑 안내원', '#0984e3', 'cap', 'lantern',
         [(104.2, 116.0, 11.1), (104.2, 128.0, 11.1)], 11.1, 1.15, 'conductor'),
        ('npc-station-clock-bridge', 'Relojero Mateo', '황금 시계 다리 바이올리니스트', '#f39c12', 'fedora', 'violin',
         [(116.0, 122.0, 8.5), (128.0, 122.0, 8.5)], 8.5, 1.15, 'violin'),
        ('npc-station-puerta-sur', 'Conductora Lucía', '남쪽 관문역 역무원', '#e84393', 'cap', 'lantern',
         [(-4.5, 18.0, 19.2), (2.5, 18.0, 19.2)], 19.2, 1.15, 'conductor'),
        ('npc-station-acantilado-nw', 'Conductor Tomás', '북서쪽 절벽역 역무원', '#00b894', 'cap', 'clipboard',
         [(-121.5, 346.0, 25.16), (-121.5, 350.8, 25.16)], 25.16, 1.15, 'conductor'),
        # Summit & Mid-Tier Hearth Casa Hosts and Outer Trolley Station Conductors
        ('npc-casa-w6-hearth', 'Doña Consuelo', '서쪽 6층 정상 화롯방 안주인', '#e67e22', 'crown', 'marigold',
         [(-31.5, 202.0, 23.4)], 23.4, 0.0, 'lantern'),
        ('npc-casa-e6-hearth', 'Don Salvador', '동쪽 6층 정상 별빛 화롯방 지킴이', '#6c5ce7', 'tophat', 'lantern',
         [(46.5, 241.0, 23.4)], 23.4, 0.0, 'crystal'),
        ('npc-casa-linternas-hearth', 'Farolera Teresa', '등불 길 화로 사랑방 안주인', '#f39c12', 'crown', 'lantern',
         [(183.22, 241.48, 8.3909)], 8.3909, 0.0, 'lantern'),
        ('npc-casa-acantilado-n-hearth', 'Don Rodrigo', '북쪽 절벽 화롯방 지킴이', '#c0392b', 'fedora', 'coffee',
         [(-137.93, 288.52, 10.5295)], 10.5295, 0.0, 'coffee'),
        ('npc-casa-arco-e-hearth', 'Guardiana Amparo', '동쪽 별빛 아치 화로 성소 지킴이', '#00cec9', 'tophat', 'lantern',
         [(149.0, 393.24, 11.9808)], 11.9808, 0.0, 'crystal'),
        ('npc-casa-reloj-hearth', 'Trovador Alonso', '시계 골목 화롯방 기타리스트', '#d35400', 'sombrero', 'guitar',
         [(182.56, 118.32, 3.0441)], 3.0441, 0.0, 'guitar'),
        ('npc-station-mirador-oeste', 'Conductora Mariana', '서쪽 전망역 역무원', '#0984e3', 'cap', 'lantern',
         [(-175.5, 217.5, 15.9), (-175.5, 222.5, 15.9)], 15.9, 1.15, 'conductor'),
        ('npc-station-ciudad-baja', 'Conductor Miguel', '아래 도시역 역무원', '#e84393', 'cap', 'clipboard',
         [(127.2, 62.5, 9.5), (127.2, 69.5, 9.5)], 9.5, 1.15, 'conductor'),
        # Infill Trolley Station Conductors & Remaining Hearth Casa Hosts
        ('npc-station-mirador-velas', 'Conductora Ximena', '촛불 전망역 역무원', '#f39c12', 'cap', 'lantern',
         [(-5.0, 391.5, 23.8), (1.0, 391.5, 23.8)], 23.8, 1.15, 'conductor'),
        ('npc-station-terrazas-oeste', 'Conductor Julián', '서쪽 테라스역 역무원', '#1abc9c', 'cap', 'clipboard',
         [(-154.0, 61.0, 10.8), (-148.0, 61.0, 10.8)], 10.8, 1.15, 'conductor'),
        ('npc-casa-w2-hearth', 'Doña Ofelia', '서쪽 2층 화롯방 안주인', '#e67e22', 'crown', 'lantern',
         [(-34.75, 164.15, 1.8)], 1.8, 0.0, 'lantern'),
        ('npc-casa-e2-hearth', 'Don Octavio', '동쪽 2층 화롯방 지킴이', '#0984e3', 'fedora', 'coffee',
         [(86.41, 203.15, 1.8)], 1.8, 0.0, 'coffee'),
        ('npc-casa-alebrijes-hearth', 'Guardiana Nayeli', '알레브리헤 길 화로 사랑방 안주인', '#a55eea', 'crown', 'marigold',
         [(-124.13, 245.46, 8.8473)], 8.8473, 0.0, 'crystal'),
        ('npc-casa-panteon-hearth', 'Velador Patricio', '판테온 길 화로 성소 지킴이', '#6c5ce7', 'tophat', 'lantern',
         [(-3.56, 229.04, 10.3731)], 10.3731, 0.0, 'lantern'),
        # Outer Scenic Corridor & Overlook Patrolling Ambient NPCs (12 non-musical NPCs covering all 18 corridors)
        ('npc-corridor-acantilado-n', 'Mirador Clara', '북쪽 절벽 전망 산책객', '#e17055', 'crown', 'coffee',
         [(-148.69, 286.09, 10.239341), (-135.39, 298.23, 10.69915), (-126.65, 329.14, 11.346642), (-113.29, 341.88, 11.676632), (-126.65, 329.14, 11.346642), (-135.39, 298.23, 10.69915)], 10.2393, 1.15, 'coffee'),
        ('npc-corridor-acantilado-s', 'Vigía Samuel', '남쪽 절벽 전망 등불지기', '#d35400', 'fedora', 'lantern',
         [(-197.99, 233.32, 8.159469), (-195.44, 254.32, 9.089726), (-169.99, 261.36, 9.782005), (-166.03, 270.68, 10.149771), (-169.99, 261.36, 9.782005), (-195.44, 254.32, 9.089726)], 8.1595, 1.15, 'lantern'),
        ('npc-corridor-puente-cristal', 'Cristalera Nadia', '수정 다리 안내원', '#00cec9', 'crown', 'lantern',
         [(93.35, 160.54, 5.527477), (117.27, 164.93, 8.014865), (140.63, 172.1, 8.847132), (158.65, 177.94, 8.130688), (140.63, 172.1, 8.847132), (117.27, 164.93, 8.014865)], 5.5275, 1.2, 'crystal'),
        ('npc-corridor-east-lounge', 'Anfitrión Gael', '동쪽 휴식 라운지 호스트', '#0984e3', 'tophat', 'coffee',
         [(77.5, 155.5, 5.4), (88.5, 155.5, 5.4), (88.5, 160.5, 5.4), (77.5, 160.5, 5.4)], 5.4, 1.1, 'coffee'),
        ('npc-corridor-av-mercado', 'Mercadera Dulce', '시장 대로 꽃상인', '#f39c12', 'crown', 'marigold',
         [(-61.93, 150.97, -3.574499), (-93.16, 146.53, -3.083738), (-116.06, 159.55, -3.368597), (-134.67, 160.0, -3.58856), (-116.06, 159.55, -3.368597), (-93.16, 146.53, -3.083738)], -3.5745, 1.2, 'market'),
        ('npc-corridor-rampa-baja', 'Guía Braulio', '아래 도시 경사로 역무원', '#2980b9', 'cap', 'clipboard',
         [(61.91, 151.43, -3.429103), (95.41, 130.89, 1.721611), (100.68, 130.28, 2.505361), (95.41, 130.89, 1.721611)], -3.4291, 1.2, 'conductor'),
        ('npc-corridor-cenote-teleferico', 'Exploradora Alma', '세노테·케이블카 다리 탐험가', '#00b894', 'fedora', 'lantern',
         [(-36.69, 139.19, 5.407244), (-78.29, 142.93, 5.472545), (-81.96, 152.66, 5.412778), (-76.0, 164.0, 5.4), (-65.84, 163.15, 5.617595), (-47.18, 149.24, 6.569099), (-26.48, 148.46, 7.578035), (-24.11, 152.7, 7.989529), (-26.48, 148.46, 7.578035), (-47.18, 149.24, 6.569099), (-65.84, 163.15, 5.617595), (-76.0, 164.0, 5.4), (-81.96, 152.66, 5.412778), (-78.29, 142.93, 5.472545)], 5.4072, 1.25, 'crystal'),
        ('npc-corridor-rampas-oeste', 'Inspector Diego', '서쪽 역 경사로 순찰원', '#54a0ff', 'cap', 'lantern',
         [(-132.74, 104.58, -3.362968), (-123.32, 112.63, -1.053891), (-123.98, 117.54, 0.196747), (-132.84, 121.61, 1.866142), (-143.2, 121.5, 2.7), (-143.2, 129.5, 2.7), (-122.89, 133.16, -0.088714), (-119.72, 140.0, -1.666778), (-126.67, 147.02, -2.997993), (-134.66, 147.0, -3.508036), (-126.67, 147.02, -2.997993), (-119.72, 140.0, -1.666778), (-122.89, 133.16, -0.088714), (-143.2, 129.5, 2.7), (-143.2, 121.5, 2.7), (-132.84, 121.61, 1.866142), (-123.98, 117.54, 0.196747), (-123.32, 112.63, -1.053891)], -3.363, 1.25, 'conductor'),
        ('npc-corridor-comercio-consejo', 'Mensajero Hugo', '상점가·의회 언덕 전달원', '#27ae60', 'fedora', 'briefcase',
         [(103.36, 57.93, -3.560944), (124.5, 53.74, -3.34044), (142.0, 58.0, -3.6), (142.0, 74.0, -3.6), (154.13, 83.26, -3.319226), (155.38, 85.26, -2.778698), (164.27, 90.8, -0.612584), (162.3, 100.59, 1.275332), (154.15, 106.73, 2.539021), (162.3, 100.59, 1.275332), (164.27, 90.8, -0.612584), (155.38, 85.26, -2.778698), (154.13, 83.26, -3.319226), (142.0, 74.0, -3.6), (142.0, 58.0, -3.6), (124.5, 53.74, -3.34044)], -3.5609, 1.25, 'market'),
        ('npc-corridor-subida-artistas', 'Pintora Frida', '예술가 언덕길 산책 화가', '#e84393', 'crown', 'marigold',
         [(-68.13, 228.95, -3.480234), (-83.47, 225.53, -2.059437), (-92.15, 235.21, -0.291916), (-98.7, 258.15, 2.944906), (-94.73, 292.32, 7.808942), (-80.08, 320.69, 11.541527), (-76.0, 334.0, 11.7), (-70.73, 339.86, 11.71599), (-49.96, 315.51, 12.128614), (-27.33, 323.92, 11.723076), (-49.96, 315.51, 12.128614), (-70.73, 339.86, 11.71599), (-76.0, 334.0, 11.7), (-80.08, 320.69, 11.541527), (-94.73, 292.32, 7.808942), (-98.7, 258.15, 2.944906), (-92.15, 235.21, -0.291916), (-83.47, 225.53, -2.059437)], -3.4802, 1.25, 'lantern'),
        ('npc-corridor-subida-panteon', 'Sereno Rubén', '동쪽 성소 오르막 등불지기', '#6c5ce7', 'sombrero', 'lantern',
         [(94.89, 229.11, -3.369308), (108.62, 241.4, -0.202614), (112.5, 253.98, 1.897556), (107.11, 293.91, 7.291187), (92.08, 328.66, 11.546508), (92.0, 333.5, 11.7), (72.25, 334.96, 11.745071), (57.77, 322.54, 12.099651), (42.79, 318.67, 12.015246), (27.36, 323.93, 11.717463), (42.79, 318.67, 12.015246), (57.77, 322.54, 12.099651), (72.25, 334.96, 11.745071), (92.0, 333.5, 11.7), (92.08, 328.66, 11.546508), (107.11, 293.91, 7.291187), (112.5, 253.98, 1.897556), (108.62, 241.4, -0.202614)], -3.3693, 1.25, 'lantern'),
        ('npc-corridor-suenos-panaderia', 'Panadera Lucero', '꿈의 골목·빵집 골목 제빵사', '#fdcb6e', 'crown', 'coffee',
         [(-106.15, 72.91, -3.561958), (-123.53, 65.26, -3.299306), (-134.58, 66.65, -3.32775), (-139.13, 73.22, -3.548205), (-139.0, 83.5, -3.6), (-156.0, 83.5, -3.6), (-161.14, 111.62, -3.517683), (-173.01, 126.03, -3.321023), (-160.12, 142.7, -3.573209), (-173.01, 126.03, -3.321023), (-161.14, 111.62, -3.517683), (-156.0, 83.5, -3.6), (-139.0, 83.5, -3.6), (-139.13, 73.22, -3.548205), (-134.58, 66.65, -3.32775), (-123.53, 65.26, -3.299306)], -3.562, 1.2, 'coffee'),
        # Gothic Castle Seed Cast (4 residents; 1 solo violinist)
        ('npc-gothic-viaduct-guard', 'Guardián Esteban', '고딕 다리 등불지기', '#6c5ce7', 'fedora', 'lantern',
         [(0.0, 504.0, 18.9), (0.0, 555.5, 18.9)], 18.9, 1.15, 'lantern'),
        ('npc-gothic-courtyard-violin', 'Violinista Valeria', '성 안뜰 바이올리니스트', '#d9487b', 'crown', 'violin',
         [(-8.0, 558.0, 18.9), (8.0, 558.0, 18.9), (8.0, 568.0, 18.9), (-8.0, 568.0, 18.9)], 18.9, 1.1, 'violin'),
        ('npc-gothic-hall-keeper', 'Veladora Beatriz', '촛불의 전당 지킴이', '#f39c12', 'crown', 'lantern',
         [(0.0, 594.0, 18.9)], 18.9, 0.0, 'lantern'),
        ('npc-gothic-clock-astronomer', 'Relojero Agustín', '시계 천문탑 학자', '#5c8cff', 'tophat', 'lantern',
         [(0.0, 625.0, 29.7)], 29.7, 0.0, 'crystal'),
        # West Wizarding Village Cast (10 residents; 1 cauldron plaza ensemble)
        ('npc-wizarding-portal-guide', 'Portero Lorenzo', '마법 골목 관문 안내원', '#a55eea', 'tophat', 'lantern',
         [(-216.9, 221.0, 8.1)], 8.1, 0.0, 'lantern'),
        ('npc-wizarding-alley-merchant', 'Botánica Marisol', '마법 골목 상점 주인', '#00b894', 'crown', 'marigold',
         [(-218.8, 221.0, 8.1), (-227.5, 221.3, 8.1), (-237.5, 222.5, 8.1), (-247.5, 224.5, 8.1), (-257.5, 227.0, 8.1), (-267.5, 229.4, 8.1), (-277.0, 231.2, 8.1), (-288.5, 232.0, 8.1), (-277.0, 231.2, 8.1), (-267.5, 229.4, 8.1), (-257.5, 227.0, 8.1), (-247.5, 224.5, 8.1), (-237.5, 222.5, 8.1), (-227.5, 221.3, 8.1)], 8.1, 1.15, 'market'),
        ('npc-wizarding-plaza-guitar', 'Trovador Aurelio', '별빛 가마솥 광장 기타리스트', '#e67e22', 'sombrero', 'guitar',
         [(-292.0, 228.0, 8.1)], 8.1, 0.0, 'guitar'),
        ('npc-wizarding-plaza-brewer', 'Alquimista Jimena', '별빛 가마솥 광장 차 제조사', '#00cec9', 'fedora', 'coffee',
         [(-304.0, 226.0, 8.1), (-304.0, 238.0, 8.1), (-292.0, 238.0, 8.1), (-292.0, 230.5, 8.1), (-292.0, 238.0, 8.1), (-304.0, 238.0, 8.1)], 8.1, 1.1, 'coffee'),
        ('npc-wizarding-plaza-violin', 'Violinista Paloma', '별빛 가마솥 광장 바이올리니스트', '#9b59b6', 'crown', 'violin',
         [(-293.0, 239.5, 8.1)], 8.1, 0.0, 'violin'),
        ('npc-wizarding-alley-chandler', 'Cerera Isabela', '마법 골목 양초 공방 주인', '#f39c12', 'fedora', 'lantern',
         [(-246.0, 222.5, 8.1)], 8.1, 0.0, 'lantern'),
        ('npc-wizarding-alley-herbalist', 'Herbolario Tomás', '마법 골목 약초 상점 주인', '#1abc9c', 'tophat', 'marigold',
         [(-248.0, 226.5, 8.1)], 8.1, 0.0, 'market'),
        ('npc-wizarding-square-west-keeper', 'Librera Sofía', '서쪽 마법 서점 지킴이', '#8e44ad', 'crown', 'lantern',
         [(-308.0, 232.0, 8.1)], 8.1, 0.0, 'lantern'),
        ('npc-wizarding-square-north-keeper', 'Alfarero Mateo', '북쪽 골동품 상점 주인', '#e74c3c', 'tophat', 'coffee',
         [(-296.5, 241.5, 8.1)], 8.1, 0.0, 'market'),
        ('npc-wizarding-square-courier', 'Mensajera Camila', '별빛 가마솥 광장 전령', '#3498db', 'cap', 'briefcase',
         [(-298.0, 223.0, 8.1), (-294.0, 225.5, 8.1), (-290.0, 232.0, 8.1), (-294.0, 225.5, 8.1)], 8.1, 1.1, 'market'),
    ]

    seated_npc_bench_slots = {
        # Cafe musicians on bistro chairs (single-slot seats)
        'npc-cafe-marigold-gtr': ('cafe-marigold-patio1', 0),
        'npc-station-accordion': ('station-bistro-1', 0),
        # Conference room members on conference chairs (single-slot seats)
        'npc-meeting-member': ('meeting-consejo-seat-0-0', 0),
        'npc-sky-meeting-host': ('meeting-mirador-seat-0-0', 0),
        # Casa parlor & hearth residents on outer slot 1 of 3-slot benches (keeping center slot 0 open for players)
        'npc-casa-plaza': ('casa-plaza-bench', 1),
        'npc-casa-belfry': ('casa-belfry-bench', 1),
        'npc-casa-balcony': ('casa-balcony-bench', 1),
        'npc-casa-arco-w': ('casa-arco-oeste-bench', 1),
        'npc-casa-w5-parlor': ('casa-w5-parlor-bench', 1),
        'npc-casa-e5-study': ('casa-e5-study-bench', 1),
        'npc-casa-e4-hearth': ('casa-e4-hearth-bench', 1),
        'npc-casa-w6-hearth': ('casa-w6-hearth-bench', 1),
        'npc-casa-e6-hearth': ('casa-e6-hearth-bench', 1),
        'npc-casa-linternas-hearth': ('casa-linternas-hearth-bench', 1),
        'npc-casa-acantilado-n-hearth': ('casa-acantilado-n-bench', 1),
        'npc-casa-arco-e-hearth': ('casa-arco-e-hearth-bench', 1),
        'npc-casa-reloj-hearth': ('casa-reloj-hearth-bench', 1),
        'npc-casa-w2-hearth': ('casa-w2-hearth-bench', 1),
        'npc-casa-e2-hearth': ('casa-e2-hearth-bench', 1),
        'npc-casa-alebrijes-hearth': ('casa-alebrijes-hearth-bench', 1),
        'npc-casa-panteon-hearth': ('casa-panteon-hearth-bench', 1),
    }

    stationary_npc_facing_yaw = {
        'npc-gothic-hall-keeper': 3.1416,
        'npc-gothic-clock-astronomer': 3.1416,
        'npc-wizarding-portal-guide': -1.5708,
        'npc-wizarding-plaza-guitar': 0.9828,
        'npc-wizarding-plaza-violin': 2.5536,
        'npc-wizarding-alley-chandler': 0.245,
        'npc-wizarding-alley-herbalist': -2.8966,
        'npc-wizarding-square-west-keeper': -1.5708,
        'npc-wizarding-square-north-keeper': 3.1416,
    }

    for rec in npc_defs:
        seat_info = seated_npc_bench_slots.get(rec[0])
        facing_yaw = stationary_npc_facing_yaw.get(rec[0])
        kwargs = {}
        if seat_info is not None:
            kwargs['seat_bench_id'] = seat_info[0]
            kwargs['seat_slot_index'] = seat_info[1]
        if facing_yaw is not None:
            kwargs['facing_yaw'] = facing_yaw
        layout.add_npc(*rec, **kwargs)

    # Zero-GLB Micro-Expansion Spots: Plazas & Flagship Casas (PR #576)
    expansion_spot_defs = [
        ('plaza-acantilado', 'Chocolatería del Acantilado Terrace',
         '절벽 초콜릿 광장 노천 테라스 · Cliffside Cocoa & Marigold Breeze',
         -174.0, 278.0, 10.2, 3.2, 'cafe', 'Sip Hot Chocolate on the Cliff Terrace', True, 'firework_warm'),
        ('plaza-estacion', 'Café de la Estación Plaza Kiosk',
         '중앙역 카페 광장 키오스크 · Open-Air Espresso & Trolley View',
         148.0, 117.0, 2.7, 3.2, 'cafe', 'Order Espresso at the Station Kiosk', True, 'firework_warm'),
        ('plaza-mirador-w', 'Mirador del Café Oeste Terrace',
         '서쪽 전망 카페 노천 테라스 · Sunset Overlook & Café de Olla',
         -206.0, 209.0, 8.1, 3.2, 'cafe', 'Relax at the West Overlook Café Terrace', True, 'firework_warm'),
        ('lower-city-rest', 'Lower City Lantern Pavilion',
         '하부 도시 등불 정자 · Promenade Rest & Guitar Echoes',
         -40.0, 34.0, -3.6, 3.2, 'rest', 'Rest Beneath the Lower City Lanterns', True, 'lanterns'),
        ('casa-plaza', 'Plaza Casa Ofrenda',
         '추억 광장 카사 제단 · Candlelit Family Shrine & Portraits',
         -18.4, 70.0, 0.9, 2.2, 'shrine', 'Light a Candle at the Plaza Casa Shrine', False, 'shrine_lanterns'),
        ('casa-belfry', 'Belfry Court Casa Workshop',
         '종탑 안뜰 카사 공방 · Papel Picado & Lantern Craft Table',
         -10.8, 105.0, 2.7, 2.2, 'rest', 'Admire the Papel Picado Craft Table', False, 'lanterns'),
        ('casa-balcony', 'Lantern Balcony Casa Salon',
         '등불 발코니 카사 서재 · Quiet Reading Nook & Songbooks',
         -15.8, 58.6, 9.0, 2.2, 'rest', 'Browse the Lantern Balcony Songbooks', True, 'lanterns'),
        ('casa-arco-w', 'Arco de las Estrellas Casa Shrine',
         '별빛 아치 카사 성소 · Starlight Candle Altar & Keepsakes',
         -123.6, 352.6, 11.9335, 2.2, 'shrine', 'Offer a Marigold at the Starlight Casa Shrine', False, 'shrine_lanterns'),
    ]
    for srec in expansion_spot_defs:
        layout.add_spot(*srec)

    layout.alebrijes.extend(dict(item) for item in ALEBRIJES)
    layout.meetingScreens.extend(dict(item) for item in MEETING_SCREENS)
    layout.overlays.extend(dict(item) for item in OVERLAYS)
    for bench in EXPANSION_RUNTIME_BENCHES:
        layout.add_bench(
            bench['id'],
            bench['name'],
            bench['x'],
            bench['north'],
            bench['floor'],
            bench['yaw'],
            bench['label'],
            runtime=True,
        )


TROLLEY_VEHICLES = [
    {
        'id': 'trolley-red',
        'name': 'Tranvía Rojo (빨간 전망 트램)',
        'body': 12069181,
        'trim': 15773013,
        'stripe': 16762437,
        'offset': 0,
    },
    {
        'id': 'trolley-pink',
        'name': 'Tranvía Rosa (분홍 축제 트램)',
        'body': 14236838,
        'trim': 16765286,
        'stripe': 5636084,
        'offset': 0.333,
    },
    {
        'id': 'trolley-gold',
        'name': 'Tranvía Dorado (황금 마리골드 트램)',
        'body': 15108654,
        'trim': 10169694,
        'stripe': 16737004,
        'offset': 0.667,
    },
]

ALEBRIJES = [
    {
        'id': 'alebrije-plaza-jaguar',
        'archetype': 'jaguar',
        'district': 'Plaza of Memories',
        'cx': 0,
        'cy': 26,
        'cz': -78,
        'rx': 32,
        'rz': 24,
        'speed': 0.24,
        'wingBeatRate': 4.6,
        'colA': 3538932,
        'colB': 16728780,
        'name': '청록빛 재규어 수호령',
        'lore': '추억 광장 상공을 선회하며 마리골드 별빛 가루를 흩뿌리는 날개 달린 재규어 알레브리헤입니다.',
    },
    {
        'id': 'alebrije-station-owl',
        'archetype': 'owl',
        'district': 'Estación Central',
        'cx': 118,
        'cy': 36,
        'cz': -122,
        'rx': 38,
        'rz': 32,
        'speed': 0.21,
        'wingBeatRate': 4.2,
        'colA': 13172533,
        'colB': 4584191,
        'name': '라임빛 올빼미 길잡이',
        'lore': '중앙역 시계탑 위를 유유히 날며 트램 여행객들의 밤길을 비추는 올빼미 알레브리헤입니다.',
    },
    {
        'id': 'alebrije-terrace-hummingbird',
        'archetype': 'hummingbird',
        'district': 'West Hills',
        'cx': -110,
        'cy': 30,
        'cz': -115,
        'rx': 42,
        'rz': 34,
        'speed': 0.19,
        'wingBeatRate': 7.4,
        'colA': 16740072,
        'colB': 16763709,
        'name': '분홍빛 벌새 정령',
        'lore': '서쪽 언덕 테라스 사이를 경쾌한 날갯짓으로 누비며 꽃잎 바람을 일으키는 벌새 알레브리헤입니다.',
    },
    {
        'id': 'alebrije-panteon-serpent',
        'archetype': 'serpent',
        'district': 'Gran Panteón de las Velas',
        'cx': 0,
        'cy': 40,
        'cz': -315,
        'rx': 48,
        'rz': 38,
        'speed': 0.18,
        'wingBeatRate': 3.8,
        'colA': 6223858,
        'colB': 10909951,
        'name': '보랏빛 깃털 뱀 수호령',
        'lore': '촛불 성소 위의 밤하늘을 부드러운 물결처럼 가로지르며 기억의 촛불을 지키는 깃털 뱀 알레브리헤입니다.',
    },
    {
        'id': 'alebrije-artistas-dragonfly',
        'archetype': 'dragonfly',
        'district': 'Barrio de los Artistas',
        'cx': -92,
        'cy': 38,
        'cz': -342,
        'rx': 45,
        'rz': 35,
        'speed': 0.22,
        'wingBeatRate': 6.8,
        'colA': 16749112,
        'colB': 16727494,
        'name': '노을빛 잠자리 뮤즈',
        'lore': '예술가 마을 분수와 별빛 카페 상공에서 네온빛 영감을 뿌려주는 잠자리 알레브리헤입니다.',
    },
    {
        'id': 'alebrije-linternas-moth',
        'archetype': 'moth',
        'district': 'Camino de las Linternas',
        'cx': 145,
        'cy': 42,
        'cz': -375,
        'rx': 46,
        'rz': 36,
        'speed': 0.2,
        'wingBeatRate': 5.8,
        'colA': 6487966,
        'colB': 16730308,
        'name': '비취빛 달나방 정령',
        'lore': '등불 길의 호박빛 풍등 무리와 함께 춤추듯 선회하는 달나방 알레브리헤입니다.',
    },
    {
        'id': 'alebrije-summit-eagle',
        'archetype': 'eagle',
        'district': 'Mirador de las Estrellas',
        'cx': 0,
        'cy': 46,
        'cz': -465,
        'rx': 52,
        'rz': 34,
        'speed': 0.23,
        'wingBeatRate': 3.5,
        'colA': 16765005,
        'colB': 5108479,
        'name': '황금빛 별독수리 수호령',
        'lore': '별빛 정상 전망대의 가장 높은 하늘에서 도시 전체를 내려다보는 황금 독수리 알레브리헤입니다.',
    },
    {
        'id': 'alebrije-lower-quetzal',
        'archetype': 'quetzal',
        'district': 'Lower City',
        'cx': 48,
        'cy': 24,
        'cz': -34,
        'rx': 44,
        'rz': 22,
        'speed': 0.26,
        'wingBeatRate': 6.2,
        'colA': 16730308,
        'colB': 7077709,
        'name': '자홍빛 케찰 전령',
        'lore': '아랫마을 골목과 입구 다리 사이를 날렵하게 누비며 새로 도착한 방문객을 반기는 케찰 알레브리헤입니다.',
    },
    {
        'id': 'alebrije-mirador-falcon',
        'archetype': 'falcon',
        'district': 'Mirador del Café Oeste',
        'cx': -196,
        'cy': 34,
        'cz': -216,
        'rx': 42,
        'rz': 36,
        'speed': 0.23,
        'wingBeatRate': 5.4,
        'colA': 4040191,
        'colB': 16747586,
        'name': '코발트빛 협곡 매 수호령',
        'lore': '서쪽 카페 전망대와 협곡 절벽 위를 날렵하게 선회하며 노을빛 별가루를 흩뿌리는 매 알레브리헤입니다.',
    },
    {
        'id': 'alebrije-consejo-xolo',
        'archetype': 'xolo',
        'district': 'Mirador del Consejo',
        'cx': 184,
        'cy': 35,
        'cz': -212,
        'rx': 40,
        'rz': 34,
        'speed': 0.21,
        'wingBeatRate': 4.9,
        'colA': 16735400,
        'colB': 4587467,
        'name': '산호빛 날개 숄로 길잡이',
        'lore': '대회의실 전망대와 동쪽 전망역 사이를 유유히 날며 방문객의 길을 밝혀 주는 날개 달린 숄로 알레브리헤입니다.',
    },
    {
        'id': 'alebrije-west-hills-moth',
        'archetype': 'moth',
        'district': 'West Hills',
        'cx': -32,
        'cy': 36,
        'cz': -195,
        'rx': 46,
        'rz': 48,
        'speed': 0.2,
        'wingBeatRate': 5.5,
        'colA': 16755200,
        'colB': 4587508,
        'name': '호박빛 서쪽 언덕 달나방',
        'lore': '서쪽 언덕 테라스와 하늘다리 카사 상공을 부드럽게 선회하며 마리골드 빛가루를 흩뿌리는 달나방 알레브리헤입니다.',
    },
    {
        'id': 'alebrije-east-hills-quetzal',
        'archetype': 'quetzal',
        'district': 'East Hills',
        'cx': 52,
        'cy': 36,
        'cz': -195,
        'rx': 46,
        'rz': 52,
        'speed': 0.21,
        'wingBeatRate': 6.0,
        'colA': 4587508,
        'colB': 16735882,
        'name': '비취빛 동쪽 언덕 케찰',
        'lore': '동쪽 언덕 테라스와 화롯방 카사 위 밤하늘을 긴 꼬리 깃털로 수놓으며 비행하는 케찰 알레브리헤입니다.',
    },
    {
        'id': 'alebrije-gothic-owl',
        'archetype': 'owl',
        'district': 'Patio del Castillo',
        'cx': 0,
        'cy': 48,
        'cz': -563,
        'rx': 36,
        'rz': 30,
        'speed': 0.21,
        'wingBeatRate': 4.0,
        'colA': 6065407,
        'colB': 14239867,
        'name': '사파이어빛 고딕 올빼미 수호령',
        'lore': '고딕 성 안뜰과 시계 천문탑 상공을 유유히 선회하며 스테인드글라스 별빛 가루를 흩뿌리는 올빼미 알레브리헤입니다.',
    },
    {
        'id': 'alebrije-wizarding-dragonfly',
        'archetype': 'dragonfly',
        'district': 'Plaza del Caldero Estelar',
        'cx': -298,
        'cy': 32,
        'cz': -236,
        'rx': 34,
        'rz': 28,
        'speed': 0.24,
        'wingBeatRate': 6.6,
        'colA': 8186111,
        'colB': 16760405,
        'name': '별빛 가마솥 잠자리 정령',
        'lore': '별빛 가마솥 광장과 마법 골목 상공을 반짝이며 선회하고 황금 등불 가루를 뿌리는 잠자리 알레브리헤입니다.',
    },
]

MEETING_SCREENS = [
    {
        'spotId': 'meeting-consejo',
        'x': 154,
        'y': -1.05,
        'north': 70.14,
    },
    {
        'spotId': 'meeting-mirador',
        'x': 184,
        'y': 10.65,
        'north': 186.64,
    },
]

OVERLAYS = [{'id': 'east-overlook-pavilion',
  'kind': 'lantern-pavilion',
  'x': 204.5,
  'north': 206,
  'floor': 8.1,
  'radius': 4.2,
  'lanternCount': 8,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'spot', 'id': 'east-overlook-pavilion'}},
 {'id': 'acantilado-cafe-terrace',
  'kind': 'cafe-terrace',
  'x': -174,
  'north': 276.5,
  'floor': 10.2,
  'width': 4.8,
  'depth': 3.4,
  'yaw': 0,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'spot', 'id': 'plaza-acantilado'}},
 {'id': 'estacion-plaza-kiosk',
  'kind': 'plaza-kiosk',
  'x': 148,
  'north': 114,
  'floor': 2.7,
  'yaw': 0.4,
  'accent': 4587508,
  'discovery': {'type': 'spot', 'id': 'plaza-estacion'}},
 {'id': 'mirador-west-cafe-terrace',
  'kind': 'cafe-terrace',
  'x': -206,
  'north': 206,
  'floor': 8.1,
  'width': 4.8,
  'depth': 3.4,
  'yaw': 0,
  'accent': 16750218,
  'secondary': 4587508,
  'discovery': {'type': 'spot', 'id': 'plaza-mirador-w'}},
 {'id': 'lower-city-lantern-pavilion',
  'kind': 'lantern-pavilion',
  'x': -40,
  'north': 34,
  'floor': -3.6,
  'pierFloor': -20.0,
  'radius': 3.2,
  'lanternCount': 8,
  'accent': 16762949,
  'secondary': 16736010,
  'discovery': {'type': 'spot', 'id': 'lower-city-rest'}},
 {'id': 'station-stair-west-lower',
  'kind': 'station-stair',
  'x0': 105,
  'x1': 106.8,
  'n0': 101,
  'n1': 109,
  'z0': 2.7,
  'z1': 7.1,
  'axis': 'y',
  'accent': 16762949,
  'landings': [{'x0': 104.6, 'x1': 106.8, 'n0': 109, 'n1': 111, 'floor': 7.1}],
  'discovery': {'type': 'structural'}},
 {'id': 'station-stair-east-lower',
  'kind': 'station-stair',
  'x0': 137.2,
  'x1': 139,
  'n0': 107.4,
  'n1': 115.4,
  'z0': 2.7,
  'z1': 7.1,
  'axis': 'y',
  'accent': 16762949,
  'landings': [{'x0': 137.2, 'x1': 139.4, 'n0': 115.4, 'n1': 117.4, 'floor': 7.1}],
  'discovery': {'type': 'structural'}},
 {'id': 'station-stair-west-bridge-s',
  'kind': 'station-stair',
  'x0': 102.8,
  'x1': 105,
  'n0': 117.6,
  'n1': 120.4,
  'z0': 7.1,
  'z1': 8.5,
  'axis': 'y',
  'accent': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'station-stair-west-bridge-n',
  'kind': 'station-stair',
  'x0': 102.8,
  'x1': 105,
  'n0': 123.6,
  'n1': 126.4,
  'z0': 8.5,
  'z1': 7.1,
  'axis': 'y',
  'accent': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'station-stair-east-bridge-s',
  'kind': 'station-stair',
  'x0': 139,
  'x1': 141.2,
  'n0': 117.6,
  'n1': 120.4,
  'z0': 7.1,
  'z1': 8.5,
  'axis': 'y',
  'accent': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'station-stair-east-bridge-n',
  'kind': 'station-stair',
  'x0': 139,
  'x1': 141.2,
  'n0': 123.6,
  'n1': 126.4,
  'z0': 8.5,
  'z1': 7.1,
  'axis': 'y',
  'accent': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'station-stair-west-upper',
  'kind': 'station-stair',
  'x0': 105,
  'x1': 106.8,
  'n0': 134,
  'n1': 141.5,
  'z0': 7.1,
  'z1': 11.1,
  'groundFloor': 2.7,
  'axis': 'y',
  'accent': 4587508,
  'landings': [{'x0': 104.6, 'x1': 106.8, 'n0': 132, 'n1': 134, 'floor': 7.1},
               {'x0': 104.6, 'x1': 106.8, 'n0': 141.5, 'n1': 143.5, 'floor': 11.1}],
  'discovery': {'type': 'structural'}},
 {'id': 'station-stair-east-upper',
  'kind': 'station-stair',
  'x0': 137.2,
  'x1': 139,
  'n0': 134,
  'n1': 141.5,
  'z0': 7.1,
  'z1': 11.1,
  'groundFloor': 2.7,
  'axis': 'y',
  'accent': 4587508,
  'landings': [{'x0': 137.2, 'x1': 139.4, 'n0': 132, 'n1': 134, 'floor': 7.1},
               {'x0': 137.2, 'x1': 139.4, 'n0': 141.5, 'n1': 143.5, 'floor': 11.1}],
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-y45-t3',
  'kind': 'terrace-bridge',
  'x0': -61.16,
  'x1': -39.1,
  'n0': 41,
  'n1': 43.1,
  'floor': 7.2,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-y123-t3',
  'kind': 'terrace-bridge',
  'x0': -99.16,
  'x1': -77.1,
  'n0': 119,
  'n1': 121.1,
  'floor': 7.2,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-y201-t5',
  'kind': 'terrace-bridge',
  'x0': -61.16,
  'x1': -39.1,
  'n0': 197,
  'n1': 199.1,
  'floor': 18,
  'accent': 16762949,
  'secondary': 16735882,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-y240-t4',
  'kind': 'terrace-bridge',
  'x0': -61.16,
  'x1': -39.1,
  'n0': 236,
  'n1': 238.1,
  'floor': 12.6,
  'accent': 4587508,
  'secondary': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-x115-t4',
  'kind': 'terrace-bridge',
  'x0': -117.2,
  'x1': -115,
  'n0': 80.5,
  'n1': 122.6,
  'floor': 12.6,
  'accent': 4587508,
  'secondary': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-x77-t4',
  'kind': 'terrace-bridge',
  'x0': -79.2,
  'x1': -77,
  'n0': 197.5,
  'n1': 239.6,
  'floor': 12.6,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-x39-s-t4',
  'kind': 'terrace-bridge',
  'x0': -41.2,
  'x1': -39,
  'n0': 158.5,
  'n1': 200.6,
  'floor': 12.6,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-x39-n-t5',
  'kind': 'terrace-bridge',
  'x0': -41.2,
  'x1': -39,
  'n0': 199.1,
  'n1': 239.6,
  'floor': 18,
  'accent': 16735882,
  'secondary': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-east-x39-s-t4',
  'kind': 'terrace-bridge',
  'x0': 36.8,
  'x1': 39,
  'n0': 158.5,
  'n1': 200.6,
  'floor': 12.6,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-east-x39-n-t5',
  'kind': 'terrace-bridge',
  'x0': 36.8,
  'x1': 39,
  'n0': 197.5,
  'n1': 239.6,
  'floor': 18,
  'accent': 16735882,
  'secondary': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-east-x77-t4',
  'kind': 'terrace-bridge',
  'x0': 74.8,
  'x1': 77,
  'n0': 199.1,
  'n1': 239.6,
  'floor': 12.6,
  'accent': 4587508,
  'secondary': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-east-y201-t4',
  'kind': 'terrace-bridge',
  'x0': 54.84,
  'x1': 76.9,
  'n0': 197,
  'n1': 199.1,
  'floor': 12.6,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-east-y240-t5',
  'kind': 'terrace-bridge',
  'x0': 54.84,
  'x1': 82.1,
  'n0': 236,
  'n1': 238.1,
  'floor': 18,
  'accent': 16762949,
  'secondary': 16735882,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-x34-s-t6',
  'kind': 'terrace-bridge',
  'x0': -36.15,
  'x1': -33.95,
  'n0': 158.5,
  'n1': 199.05,
  'floor': 23.4,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-x34-n-t6',
  'kind': 'terrace-bridge',
  'x0': -36.15,
  'x1': -33.95,
  'n0': 199.05,
  'n1': 239.6,
  'floor': 23.4,
  'accent': 16735882,
  'secondary': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-east-x44-s-t6',
  'kind': 'terrace-bridge',
  'x0': 41.85,
  'x1': 44.05,
  'n0': 160.05,
  'n1': 199.05,
  'floor': 23.4,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-east-x44-n-t6',
  'kind': 'terrace-bridge',
  'x0': 41.85,
  'x1': 44.05,
  'n0': 199.05,
  'n1': 239.6,
  'floor': 23.4,
  'accent': 16735882,
  'secondary': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-east-x44-south-t6',
  'kind': 'terrace-bridge',
  'x0': 41.85,
  'x1': 44.05,
  'n0': 41.5,
  'n1': 160.05,
  'floor': 23.4,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-y45-t2',
  'kind': 'terrace-bridge',
  'x0': -61.16,
  'x1': -39.1,
  'n0': 41,
  'n1': 43.1,
  'floor': 1.8,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-y123-t2',
  'kind': 'terrace-bridge',
  'x0': -99.16,
  'x1': -77.1,
  'n0': 119,
  'n1': 121.1,
  'floor': 1.8,
  'accent': 4587508,
  'secondary': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-y201-t2',
  'kind': 'terrace-bridge',
  'x0': -61.16,
  'x1': -41.2,
  'n0': 197,
  'n1': 199.1,
  'floor': 1.8,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-x39-s-t2',
  'kind': 'terrace-bridge',
  'x0': -41.2,
  'x1': -39,
  'n0': 158.5,
  'n1': 200.6,
  'floor': 1.8,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-y240-t2',
  'kind': 'terrace-bridge',
  'x0': -61.16,
  'x1': -39.1,
  'n0': 236,
  'n1': 238.1,
  'floor': 1.8,
  'accent': 4587508,
  'secondary': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-east-x39-s-t2',
  'kind': 'terrace-bridge',
  'x0': 36.8,
  'x1': 39,
  'n0': 158.5,
  'n1': 200.6,
  'floor': 1.8,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-east-y201-t2',
  'kind': 'terrace-bridge',
  'x0': 54.84,
  'x1': 76.9,
  'n0': 197,
  'n1': 199.1,
  'floor': 1.8,
  'accent': 4587508,
  'secondary': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-east-y240-t2',
  'kind': 'terrace-bridge',
  'x0': 54.84,
  'x1': 76.9,
  'n0': 236,
  'n1': 238.1,
  'floor': 1.8,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-east-x39-s-t3',
  'kind': 'terrace-bridge',
  'x0': 36.8,
  'x1': 39,
  'n0': 158.5,
  'n1': 200.6,
  'floor': 7.2,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-east-y201-t3',
  'kind': 'terrace-bridge',
  'x0': 54.84,
  'x1': 76.9,
  'n0': 197,
  'n1': 199.1,
  'floor': 7.2,
  'accent': 4587508,
  'secondary': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-east-y240-t3',
  'kind': 'terrace-bridge',
  'x0': 54.84,
  'x1': 76.9,
  'n0': 236,
  'n1': 238.1,
  'floor': 7.2,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-x39-s-t3',
  'kind': 'terrace-bridge',
  'x0': -41.2,
  'x1': -39,
  'n0': 158.5,
  'n1': 200.6,
  'floor': 7.2,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-y240-t3',
  'kind': 'terrace-bridge',
  'x0': -61.16,
  'x1': -39.1,
  'n0': 236,
  'n1': 238.1,
  'floor': 7.2,
  'accent': 4587508,
  'secondary': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-y45-t5',
  'kind': 'terrace-bridge',
  'x0': -61.16,
  'x1': -33.95,
  'n0': 41,
  'n1': 43.1,
  'floor': 18,
  'accent': 16762949,
  'secondary': 16735882,
  'discovery': {'type': 'structural'}},
 {'id': 'bridge-west-y123-t5',
  'kind': 'terrace-bridge',
  'x0': -99.16,
  'x1': -71.95,
  'n0': 119,
  'n1': 121.1,
  'floor': 18,
  'accent': 16735882,
  'secondary': 16762949,
  'discovery': {'type': 'structural'}},
 {'id': 'trolley-station-northwest',
  'kind': 'trolley-infill-station',
  'floor': 25.16,
  'groundFloor': 11.7,
  'pierFloor': -20.0,
  'accent': 16762949,
  'secondary': 4587508,
  'deck': {'x0': -124, 'x1': -118, 'n0': 344, 'n1': 352},
  'towerBounds': [-119.8, -109.8, 345.6, 350.8],
  'landings': [[-112, -109.8, 345.6, 350.8, 22.46],
               [-119.8, -118, 345.6, 350.8, 19.77],
               [-112, -109.8, 345.6, 350.8, 17.08],
               [-119.8, -118, 345.6, 350.8, 14.39],
               [-112, -109.8, 345.6, 350.8, 11.7]],
  'flights': [[-118, -112, 348.3, 350.8, 25.16, 22.46, 'x'],
              [-118, -112, 345.6, 348.1, 19.77, 22.46, 'x'],
              [-118, -112, 348.3, 350.8, 19.77, 17.08, 'x'],
              [-118, -112, 345.6, 348.1, 14.39, 17.08, 'x'],
              [-118, -112, 348.3, 350.8, 14.39, 11.7, 'x']],
  'discovery': {'type': 'transit', 'id': 'trolley:northwest'}},
 {'id': 'trolley-station-south',
  'kind': 'trolley-infill-station',
  'floor': 19.2,
  'groundFloor': 0,
  'pierFloor': -20.0,
  'accent': 16762949,
  'secondary': 16737004,
  'deck': {'x0': -7, 'x1': 4.2, 'n0': 15.5, 'n1': 21.5},
  'towerBounds': [4.2, 9, 17.3, 28.1],
  'landings': [[4.2, 9, 17.3, 19.5, 19.2],
               [4.2, 9, 25.9, 28.1, 16.46],
               [4.2, 9, 17.3, 19.5, 13.71],
               [4.2, 9, 25.9, 28.1, 10.97],
               [4.2, 9, 17.3, 19.5, 8.23],
               [4.2, 9, 25.9, 28.1, 5.49],
               [4.2, 9, 17.3, 19.5, 2.74],
               [3.8, 9, 25.9, 28.1, 0]],
  'flights': [[6.7, 9, 19.5, 25.9, 19.2, 16.46],
              [4.2, 6.5, 19.5, 25.9, 13.71, 16.46],
              [6.7, 9, 19.5, 25.9, 13.71, 10.97],
              [4.2, 6.5, 19.5, 25.9, 8.23, 10.97],
              [6.7, 9, 19.5, 25.9, 8.23, 5.49],
              [4.2, 6.5, 19.5, 25.9, 2.74, 5.49],
              [6.7, 9, 19.5, 25.9, 2.74, 0]],
  'discovery': {'type': 'transit', 'id': 'trolley:south'}},
 {'id': 'trolley-station-west-mirador',
  'kind': 'trolley-infill-station',
  'floor': 15.9,
  'groundFloor': 8.1,
  'pierFloor': -20.0,
  'accent': 16762949,
  'secondary': 4587508,
  'deck': {'x0': -177.5, 'x1': -172.5, 'n0': 216.0, 'n1': 224.0},
  'towerBounds': [-181.9, -177.5, 216.0, 227.7],
  'landings': [[-179.7, -177.5, 216.0, 218.2, 15.9],
               [-181.9, -177.5, 225.7, 227.7, 12.0],
               [-183.5, -179.8, 216.0, 218.2, 8.1]],
  'flights': [[-179.7, -177.5, 218.2, 225.7, 15.9, 12.0],
              [-181.9, -179.8, 218.2, 225.7, 8.1, 12.0]],
  'discovery': {'type': 'transit', 'id': 'trolley:west-mirador'}},
 {'id': 'trolley-station-lower-city',
  'kind': 'trolley-infill-station',
  'floor': 9.5,
  'groundFloor': -3.6,
  'pierFloor': -20.0,
  'accent': 16762949,
  'secondary': 16737004,
  'deck': {'x0': 125.2, 'x1': 129.4, 'n0': 60.8, 'n1': 71.2},
  'landings': [[123.0, 125.2, 69.0, 71.2, 9.5],
               [123.0, 125.2, 60.5, 63.2, 6.4],
               [100.5, 102.1, 60.5, 62.3, -3.6],
               [129.4, 131.5, 69.6, 71.2, 9.5],
               [129.4, 133.7, 60.5, 61.6, 5.13],
               [131.6, 135.9, 69.6, 71.2, 0.77],
               [133.8, 137.5, 60.5, 61.6, -3.6]],
  'flights': [[123.0, 125.2, 63.2, 69.0, 6.4, 9.5],
              [102.1, 123.0, 60.5, 62.3, -3.6, 6.4, 'x'],
              [129.4, 131.5, 61.6, 69.6, 5.13, 9.5],
              [131.6, 133.7, 61.6, 69.6, 5.13, 0.77],
              [133.8, 135.9, 61.6, 69.6, -3.6, 0.77]],
  'discovery': {'type': 'transit', 'id': 'trolley:lower-city'}},
 {'id': 'trolley-station-velas',
  'kind': 'trolley-infill-station',
  'floor': 23.8,
  'groundFloor': 11.7,
  'pierFloor': -20.0,
  'accent': 16762949,
  'secondary': 4587508,
  'deck': {'x0': -7.0, 'x1': 3.0, 'n0': 388.5, 'n1': 394.5},
  'landings': [[-3.2, -0.8, 386.3, 388.5, 23.8],
               [-3.2, -0.8, 371.1, 373.3, 19.8],
               [-3.2, -0.8, 355.9, 358.1, 15.8],
               [-3.2, -0.8, 340.5, 342.5, 11.7]],
  'flights': [[-3.2, -0.8, 373.3, 386.3, 19.8, 23.8],
              [-3.2, -0.8, 358.1, 371.1, 15.8, 19.8],
              [-3.2, -0.8, 342.5, 355.9, 11.7, 15.8]],
  'discovery': {'type': 'transit', 'id': 'trolley:velas'}},
 {'id': 'trolley-station-west-hills',
  'kind': 'trolley-infill-station',
  'floor': 10.8,
  'groundFloor': -3.6,
  'pierFloor': -20.0,
  'accent': 16762949,
  'secondary': 16737004,
  'deck': {'x0': -157.5, 'x1': -146.0, 'n0': 58.0, 'n1': 64.0},
  'towerBounds': [-157.5, -152.5, 64.0, 81.0],
  'landings': [[-157.5, -152.5, 64.0, 66.5, 10.8],
               [-157.5, -152.5, 78.7, 81.0, 7.92],
               [-157.5, -152.5, 64.0, 66.5, 5.04],
               [-157.5, -152.5, 78.7, 81.0, 2.16],
               [-157.5, -152.5, 64.0, 66.5, -0.72],
               [-157.5, -152.5, 78.7, 81.5, -3.6]],
  'flights': [[-154.9, -152.5, 66.5, 78.7, 10.8, 7.92],
              [-157.5, -155.1, 66.5, 78.7, 5.04, 7.92],
              [-154.9, -152.5, 66.5, 78.7, 5.04, 2.16],
              [-157.5, -155.1, 66.5, 78.7, -0.72, 2.16],
              [-154.9, -152.5, 66.5, 78.7, -0.72, -3.6]],
  'discovery': {'type': 'transit', 'id': 'trolley:west-hills'}},
 {'id': 'casa-hearth-e4',
  'kind': 'casa-hearth',
  'x': 47.11,
  'north': 204.55,
  'floor': 12.6,
  'yaw': 3.1416,
  'accent': 16762949,
  'secondary': 16739146,
  'discovery': {'type': 'spot', 'id': 'casa-e4-hearth'}},
 {'id': 'casa-hearth-w5',
  'kind': 'casa-hearth',
  'x': -30.89,
  'north': 204.55,
  'floor': 18,
  'yaw': 3.1416,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'spot', 'id': 'casa-w5-parlor'}},
 {'id': 'casa-hearth-e5',
  'kind': 'casa-hearth',
  'x': 47.11,
  'north': 243.55,
  'floor': 18,
  'yaw': 3.1416,
  'accent': 16762949,
  'secondary': 16744118,
  'discovery': {'type': 'spot', 'id': 'casa-e5-study'}},
 {'id': 'casa-hearth-linternas',
  'kind': 'casa-hearth',
  'x': 185.97,
  'north': 241.51,
  'floor': 8.3909,
  'yaw': -1.5857,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'spot', 'id': 'casa-linternas-hearth'}},
 {'id': 'casa-hearth-acantilado-n',
  'kind': 'casa-hearth',
  'x': -135.56,
  'north': 287.58,
  'floor': 10.5295,
  'yaw': -0.8028,
  'accent': 16762949,
  'secondary': 16739146,
  'discovery': {'type': 'spot', 'id': 'casa-acantilado-n-hearth'}},
 {'id': 'casa-hearth-arco-e',
  'kind': 'casa-hearth',
  'x': 150.75,
  'north': 391.93,
  'floor': 11.9808,
  'yaw': -0.2594,
  'accent': 16762949,
  'secondary': 16744118,
  'discovery': {'type': 'spot', 'id': 'casa-arco-e-hearth'}},
 {'id': 'casa-hearth-reloj',
  'kind': 'casa-hearth',
  'x': 184.14,
  'north': 116.98,
  'floor': 3.0441,
  'yaw': -0.1295,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'spot', 'id': 'casa-reloj-hearth'}},
 {'id': 'casa-hearth-w6',
  'kind': 'casa-hearth',
  'x': -30.89,
  'north': 204.55,
  'floor': 23.4,
  'yaw': 3.1416,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'spot', 'id': 'casa-w6-hearth'}},
 {'id': 'casa-hearth-e6',
  'kind': 'casa-hearth',
  'x': 47.11,
  'north': 243.55,
  'floor': 23.4,
  'yaw': 3.1416,
  'accent': 16762949,
  'secondary': 16744118,
  'discovery': {'type': 'spot', 'id': 'casa-e6-hearth'}},
 {'id': 'casa-hearth-w2',
  'kind': 'casa-hearth',
  'x': -36.05,
  'north': 165.5,
  'floor': 1.8,
  'yaw': 3.1416,
  'accent': 16762949,
  'secondary': 16739146,
  'discovery': {'type': 'spot', 'id': 'casa-w2-hearth'}},
 {'id': 'casa-hearth-e2',
  'kind': 'casa-hearth',
  'x': 85.11,
  'north': 204.5,
  'floor': 1.8,
  'yaw': 3.1416,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'spot', 'id': 'casa-e2-hearth'}},
 {'id': 'casa-hearth-alebrijes',
  'kind': 'casa-hearth',
  'x': -126.95,
  'north': 245.05,
  'floor': 8.8473,
  'yaw': 1.4588,
  'accent': 16762949,
  'secondary': 16744118,
  'discovery': {'type': 'spot', 'id': 'casa-alebrijes-hearth'}},
 {'id': 'casa-hearth-panteon',
  'kind': 'casa-hearth',
  'x': -6.33,
  'north': 229.32,
  'floor': 10.3731,
  'yaw': 1.7833,
  'accent': 16762949,
  'secondary': 4587508,
  'discovery': {'type': 'spot', 'id': 'casa-panteon-hearth'}}]


EXPANSION_RUNTIME_BENCHES = [
    {
        'id': 'acantilado-terrace-bench',
        'name': 'Chocolatería Cliff Terrace Bench',
        'x': -177,
        'north': 278,
        'floor': 10.2,
        'yaw': 1.5708,
        'label': 'Sit & Drink Hot Chocolate',
    },
    {
        'id': 'estacion-plaza-bench',
        'name': 'Café de la Estación Plaza Bench',
        'x': 145,
        'north': 114,
        'floor': 2.7,
        'yaw': -1.5708,
        'label': 'Sip Espresso Before Boarding',
    },
    {
        'id': 'mirador-west-terrace-bench',
        'name': 'Mirador West Terrace Bench',
        'x': -209,
        'north': 206,
        'floor': 8.1,
        'yaw': 1.5708,
        'label': 'Sit at Café Terrace',
    },
    {
        'id': 'lower-city-pavilion-bench',
        'name': 'Lower City Pavilion Bench',
        'x': -43.5,
        'north': 33,
        'floor': -3.6,
        'yaw': 0,
        'label': 'Sit & Enjoy Lantern Glow',
    },
    {
        'id': 'casa-plaza-bench',
        'name': 'Plaza Casa Hearth Bench',
        'x': -17.2,
        'north': 69.4,
        'floor': 0.9,
        'yaw': 0,
        'label': 'Sit & Rest',
    },
    {
        'id': 'casa-belfry-bench',
        'name': 'Belfry Court Casa Bench',
        'x': -9.2,
        'north': 105,
        'floor': 2.7,
        'yaw': 3.1416,
        'label': 'Sit & Rest',
    },
    {
        'id': 'casa-balcony-bench',
        'name': 'Lantern Balcony Casa Reading Bench',
        'x': -15.6,
        'north': 56.6,
        'floor': 9,
        'yaw': 0,
        'label': 'Sit & Enjoy Lantern Glow',
    },
    {
        'id': 'casa-arco-oeste-bench',
        'name': 'Arco de las Estrellas Casa Bench',
        'x': -122.3,
        'north': 350.6,
        'floor': 11.9335,
        'yaw': 0.3,
        'label': 'Sit & Rest',
    },
    {
        'id': 'station-balcony-w-t2-bench',
        'name': 'Estación Central West Mezzanine Bench',
        'x': 103.2,
        'north': 103.0,
        'floor': 7.1,
        'yaw': 1.5708,
        'label': 'Sit & Rest',
    },
    {
        'id': 'station-balcony-e-t2-bench',
        'name': 'Estación Central East Mezzanine Bench',
        'x': 140.8,
        'north': 108.0,
        'floor': 7.1,
        'yaw': -1.5708,
        'label': 'Sit & Rest',
    },
    {
        'id': 'station-balcony-w-t3-bench',
        'name': 'Estación Central West Upper Gallery Bench',
        'x': 103.0,
        'north': 119.25,
        'floor': 11.1,
        'yaw': 1.5708,
        'label': 'Sit & Enjoy Lantern Glow',
    },
    {
        'id': 'station-balcony-e-t3-bench',
        'name': 'Estación Central East Upper Gallery Bench',
        'x': 141.0,
        'north': 119.25,
        'floor': 11.1,
        'yaw': -1.5708,
        'label': 'Sit & Enjoy Lantern Glow',
    },
    {
        'id': 'casa-e4-hearth-bench',
        'name': 'East Terrace 4 Casa Hearth Bench',
        'x': 45.7,
        'north': 203.2,
        'floor': 12.6,
        'yaw': 1.5708,
        'label': 'Sit & Rest',
    },
    {
        'id': 'casa-w5-parlor-bench',
        'name': 'West Terrace 5 Casa Parlor Bench',
        'x': -32.3,
        'north': 203.2,
        'floor': 18,
        'yaw': 1.5708,
        'label': 'Sit & Enjoy Lantern Glow',
    },
    {
        'id': 'casa-e5-study-bench',
        'name': 'East Terrace 5 Casa Study Bench',
        'x': 45.7,
        'north': 242.2,
        'floor': 18,
        'yaw': 1.5708,
        'label': 'Sit & Rest',
    },
    {
        'id': 'casa-linternas-hearth-bench',
        'name': 'Camino de las Linternas Hearth Bench',
        'x': 184.6,
        'north': 242.88,
        'floor': 8.3909,
        'yaw': 3.1267,
        'label': 'Sit & Enjoy Lantern Glow',
    },
    {
        'id': 'casa-acantilado-n-bench',
        'name': 'North Cliff Overlook Casa Hearth Bench',
        'x': -135.56,
        'north': 289.53,
        'floor': 10.5295,
        'yaw': -2.3735,
        'label': 'Sit & Rest',
    },
    {
        'id': 'casa-arco-e-hearth-bench',
        'name': 'East Star Arch Casa Hearth Bench',
        'x': 151.75,
        'north': 393.6,
        'floor': 11.9808,
        'yaw': -1.8302,
        'label': 'Sit & Enjoy Lantern Glow',
    },
    {
        'id': 'casa-reloj-hearth-bench',
        'name': 'Clock Alley Casa Hearth Bench',
        'x': 185.35,
        'north': 118.5,
        'floor': 3.0441,
        'yaw': -1.7003,
        'label': 'Sit & Rest',
    },
    {
        'id': 'casa-w6-hearth-bench',
        'name': 'West Terrace 6 Casa Hearth Bench',
        'x': -32.3,
        'north': 203.2,
        'floor': 23.4,
        'yaw': 1.5708,
        'label': 'Sit & Enjoy Lantern Glow',
    },
    {
        'id': 'casa-e6-hearth-bench',
        'name': 'East Terrace 6 Casa Hearth Bench',
        'x': 45.7,
        'north': 242.2,
        'floor': 23.4,
        'yaw': 1.5708,
        'label': 'Sit & Rest',
    },
    {
        'id': 'casa-w2-hearth-bench',
        'name': 'West Terrace 2 Casa Hearth Bench',
        'x': -37.45,
        'north': 164.15,
        'floor': 1.8,
        'yaw': 1.5708,
        'label': 'Sit & Rest',
    },
    {
        'id': 'casa-e2-hearth-bench',
        'name': 'East Terrace 2 Casa Hearth Bench',
        'x': 83.71,
        'north': 203.15,
        'floor': 1.8,
        'yaw': 1.5708,
        'label': 'Sit & Enjoy Lantern Glow',
    },
    {
        'id': 'casa-alebrijes-hearth-bench',
        'name': 'Alebrije Trail Casa Hearth Bench',
        'x': -125.45,
        'north': 243.81,
        'floor': 8.8473,
        'yaw': -0.112,
        'label': 'Sit & Rest',
    },
    {
        'id': 'casa-panteon-hearth-bench',
        'name': 'Panteón Road Casa Hearth Bench',
        'x': -5.31,
        'north': 227.67,
        'floor': 10.3731,
        'yaw': 0.2125,
        'label': 'Sit & Enjoy Lantern Glow',
    },
    # Infill Trolley Station Platform Benches (2 per station, 12 total)
    {
        'id': 'station-nw-bench-1',
        'name': 'Northwest Cliff Station South Bench',
        'x': -122.8,
        'north': 346.6,
        'floor': 25.16,
        'yaw': 1.5708,
        'label': 'Sit & Rest',
    },
    {
        'id': 'station-nw-bench-2',
        'name': 'Northwest Cliff Station North Bench',
        'x': -122.8,
        'north': 349.8,
        'floor': 25.16,
        'yaw': 1.5708,
        'label': 'Sit & Enjoy Lantern Glow',
    },
    {
        'id': 'station-south-bench-1',
        'name': 'South Gate Station West Bench',
        'x': -4.0,
        'north': 20.4,
        'floor': 19.2,
        'yaw': 0,
        'label': 'Sit & Rest',
    },
    {
        'id': 'station-south-bench-2',
        'name': 'South Gate Station East Bench',
        'x': 1.0,
        'north': 20.4,
        'floor': 19.2,
        'yaw': 0,
        'label': 'Sit & Enjoy Lantern Glow',
    },
    {
        'id': 'station-west-mirador-bench-1',
        'name': 'West Mirador Station South Bench',
        'x': -173.4,
        'north': 218.5,
        'floor': 15.9,
        'yaw': -1.5708,
        'label': 'Sit & Rest',
    },
    {
        'id': 'station-west-mirador-bench-2',
        'name': 'West Mirador Station North Bench',
        'x': -173.4,
        'north': 221.5,
        'floor': 15.9,
        'yaw': -1.5708,
        'label': 'Sit & Enjoy Lantern Glow',
    },
    {
        'id': 'station-lower-city-bench-1',
        'name': 'Lower City Station South Bench',
        'x': 126.0,
        'north': 63.6,
        'floor': 9.5,
        'yaw': 1.5708,
        'label': 'Sit & Rest',
    },
    {
        'id': 'station-lower-city-bench-2',
        'name': 'Lower City Station North Bench',
        'x': 126.0,
        'north': 66.8,
        'floor': 9.5,
        'yaw': 1.5708,
        'label': 'Sit & Enjoy Lantern Glow',
    },
    {
        'id': 'station-velas-bench-1',
        'name': 'Candle Overlook Station West Bench',
        'x': -4.5,
        'north': 393.4,
        'floor': 23.8,
        'yaw': 0,
        'label': 'Sit & Rest',
    },
    {
        'id': 'station-velas-bench-2',
        'name': 'Candle Overlook Station East Bench',
        'x': 0.5,
        'north': 393.4,
        'floor': 23.8,
        'yaw': 0,
        'label': 'Sit & Enjoy Lantern Glow',
    },
    {
        'id': 'station-west-hills-bench-1',
        'name': 'West Terraces Station West Bench',
        'x': -154.5,
        'north': 59.1,
        'floor': 10.8,
        'yaw': 3.1416,
        'label': 'Sit & Rest',
    },
    {
        'id': 'station-west-hills-bench-2',
        'name': 'West Terraces Station East Bench',
        'x': -149.0,
        'north': 59.1,
        'floor': 10.8,
        'yaw': 3.1416,
        'label': 'Sit & Enjoy Lantern Glow',
    },
]
