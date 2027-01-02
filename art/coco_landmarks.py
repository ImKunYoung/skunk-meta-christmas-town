"""Bespoke enterable hero landmarks for the 4x Coco Land of the Dead."""
from math import cos, pi, sin, sqrt

from coco_geom import (
    ALEBRIJE,
    BRIDGE_LAMPS,
    CROWN_BRANCH,
    FLIGHT_WIDTH,
    GATE_BRANCH,
    LOWER_CITY,
    LOWER_WALKS,
    PETALS,
    RNG,
    SWITCH_WIDTH,
    UPPER_LAMPS,
    UPPER_STALLS,
    aqueduct,
    arch,
    build_fountain,
    build_hollow_room_shell,
    build_pergola,
    build_planter,
    bunting,
    candle,
    cobbles,
    column_plinth,
    cypress,
    deck,
    deck_rails,
    facing_yaw,
    fairy_strip,
    flowers,
    frame,
    lamp,
    lantern,
    mirrored,
    paving,
    petal,
    place_arch_column,
    place_bench,
    place_bistro_seat,
    place_corbel,
    place_enterable_house,
    place_gazebo_bench,
    place_pier_plinth,
    rail,
    sign,
    skull,
    skull_baluster,
    slab,
    stairs,
    stairway,
    switchbacks,
)


def crossing(mesh):
    """01 | The Marigold Crossing — iconic glowing marigold bridge with flanking aqueducts."""
    aqueduct(mesh, 0, -8, 0, 37.7, -0.025, -20, 8.4, 9, ('wine', 'ochre', 'petal1'), glow_trim='neon-gold')
    for side in (-1, 1):
        x = side * 4.15
        mesh.box(x, 14.75, 0.105, 0.24, 45.5, 0.21, 'ochre')
        mesh.box(x, 14.75, 0.224, 0.20, 45.5, 0.052, 'petal3')
        rail(mesh, x, -7.91, x, 37.5, 0, lamp_color='peach', sparse=True)
        for y in BRIDGE_LAMPS:
            mesh.layout.circles.append((x - side * 0.33, y, 0.24, 0, 0.8))
            mesh.drum(x - side * 0.33, y, 0.25, 0.24, 0.24, 0.5, 'bronze', 8, 0.83)
            lantern(mesh, x - side * 0.33, y, 0.5, 'amber', 0.57)
        for i in range(13):
            skull_baluster(mesh, side * 4.21, -5.03 + i * 3.1, 0, -side * pi / 2)
        for _ in range(95):
            flowers(mesh, side * RNG.uniform(3.15, 4.10), RNG.uniform(-7.8, 37), 0.046, RNG.uniform(0.22, 0.44), 14)
    # Lush glowing marigold petal carpet (instanced cluster archetypes for fast GLB + dazzling glow)
    if mesh.inst_col is not None and mesh.archetypes is not None:
        # Advance RNG identically to the legacy 5,200-petal loop so downstream layout/NPCs stay deterministic
        for _ in range(5200):
            RNG.uniform(-4.06, 4.06)
            RNG.uniform(-7.95, 37.4)
            RNG.uniform(-0.01, 0.035)
            RNG.uniform(0.065, 0.175)
            RNG.random()
            RNG.choice(PETALS)
        clusters = mesh.archetypes.bridge_petal_clusters
        n_cols, n_rows = 3, 18
        col_w = 8.12 / n_cols
        row_l = (37.4 - (-7.95)) / n_rows
        for row in range(n_rows):
            cy = -7.95 + (row + 0.5) * row_l
            for col in range(n_cols):
                cx = -4.06 + (col + 0.5) * col_w
                crest = 0.02 + 0.03 * sin(cx * 3.7 + cy * 0.34) ** 2
                variant = (row * 5 + col * 7) % len(clusters)
                rot = pi if ((row + col) % 2 == 1) else 0.0
                mesh.spawn(clusters[variant], 'bp', (cx, cy, crest), rot_z=rot)
    else:
        for _ in range(5200):
            x = RNG.uniform(-4.06, 4.06)
            y = RNG.uniform(-7.95, 37.4)
            crest = 0.02 + 0.03 * sin(x * 3.7 + y * 0.34) ** 2
            petal(mesh, x, y, crest + RNG.uniform(-0.01, 0.035), RNG.uniform(0.065, 0.175),
                  RNG.random() * 2 * pi, RNG.choice(PETALS))
    mesh.box(0, -7.95, 0.62, 8.3, 0.12, 0.14, 'bronze')
    rail(mesh, -4.15, -7.91, 4.15, -7.91, 0, lamp_color='peach')
    # Dramatic flanking distant marigold aqueducts framing the Marigold Bridge south of the city
    for sx, yy, heading in [(-24, -4, 0.24), (25, -3, -0.26), (56, 2, -0.34), (-58, 4, 0.32)]:
        aqueduct(mesh, sx, yy - 42, sx + sin(heading) * 32, yy + 22, -4.8, -20,
                 5.0, 9, ('wine', 'coral', 'petal0'), glow_trim='peach')


def arrival(mesh, collection, inst_col, materials, archetypes):
    """02 | Arrival Gate — BOTH checkpoint towers are now hollow & enterable customs halls!"""
    for i in range(5):
        mesh.box(0, 44.4, -0.575 - i * 1.10, 19 + i * 3.0, 13.8 + i * 2.3, 1.1, 'slate' if i % 2 else 'basalt')
        mesh.box(0, 44.4, -1.055 - i * 1.10, 19.01 + i * 3.0, 13.81 + i * 2.3, 0.096, 'bronze')
    paving(mesh, -9.5, 9.5, 37.5, 50, 0)
    stairs(mesh, -6.5, 6.5, 50, 56, 0, 0.9, 'y')

    for side in (-1, 1):
        x = 6.0 * side
        cy = 42.5
        w, d, h = 4.64, 4.22, 9.0
        wall_t = 0.28
        door_w, door_h = 1.64, 2.38
        story = 3.05

        # Hollow ground-floor checkpoint room + collision registration (open south doorway at y=40.39)
        build_hollow_room_shell(
            mesh, x, cy, 0.0, w, d, story,
            wall_t=wall_t, door_w=door_w, door_h=door_h,
            wall_mat='teal', floor_mat='marble-w', ceiling_mat='wood-dark',
            side_lining_mat='interior-wall', back_lining_mat='interior-wall', front_lining_mat='interior-wall',
            ceiling_t=0.16, lining_inset=0.4, lining_h_inset=0.2, front_lining_inset=0.16,
            room_name='Arrival Checkpoint', collision_h=h, extra_thresh=0.95,
        )
        # Doorway ornate frame
        for s2 in (-1, 1):
            mesh.box(x + s2 * (door_w / 2 + 0.09), cy - d / 2 - 0.05, door_h / 2, 0.18, 0.18, door_h + 0.15, 'sand')
        mesh.box(x, cy - d / 2 - 0.05, door_h + 0.10, door_w + 0.36, 0.20, 0.22, 'gold')
        # Interior customs counter + glowing desk lamp + ceiling lantern
        mesh.box(x, cy + d / 2 - 0.72, 0.48, 2.2, 0.62, 0.92, 'wood-dark')
        mesh.box(x, cy + d / 2 - 0.72, 0.98, 2.28, 0.68, 0.08, 'gold')
        mesh.box(x + 0.55, cy + d / 2 - 0.72, 1.24, 0.24, 0.24, 0.32, 'aqua')
        mesh.box(x, cy, story - 0.29, 0.06, 0.06, 0.34, 'iron')
        mesh.drum(x, cy, story - 0.56, 0.24, 0.24, 0.28, 'amber', 6, 1.1)
        if side < 0:
            mesh.layout.add_spot(
                'arrival-checkpoint', 'Arrival Checkpoint',
                '입국 검문소 세관 카운터 · Customs Hall & Stamp Desk',
                x, cy - 0.2, 0.0, 2.6, 'rest', 'Stamp Your Land of the Dead Pass', False, 'lanterns',
            )

        # Upper checkpoint tower tiers (3.05m to 10.6m)
        mesh.box(x, cy, 5.15, 3.93, 3.50, 4.20, 'verdigris')
        for i in range(4):
            hz = 3.05 + 1.85 * i
            mesh.box(x, cy, hz, 4.32 - i * 0.26, 3.99 - i * 0.22, 0.17, 'gold')
            mesh.box(x, cy, hz + 0.13, 4.09 - i * 0.26, 3.86 - i * 0.22, 0.09, 'fuchsia' if i % 2 else 'neon-gold')
        for lateral in (-1, 1):
            a = x + lateral * 1.45
            mesh.box(a, 40.55, 3.03, 0.25, 0.38, 5.43, 'sand')
            lantern(mesh, a, 40.32, 1.86, 'amber')
            mesh.box(a, 41.22, 7.52, 0.27, 0.29, 1.8, 'gold')
        for i in range(3):
            a = x + (i - 1) * 0.74
            mesh.box(a, 40.78, 4.7, 0.38, 0.18, 1.32, 'eye')
            mesh.box(a, 40.67, 4.72, 0.23, 0.04, 1.14, 'aqua')
        mesh.box(x, cy, 6.55, 2.93, 2.88, 2.12, 'teal')
        mesh.box(x, 41.035, 6.98, 1.40, 0.15, 1.35, 'eye')
        mesh.gem(x, 40.908, 7.02, 0.45, 0.12, 0.48, 'amber', 8, 4)
        mesh.drum(x, cy, 8.05, 2.1, 2.1, 0.35, 'gold', 8, 0.86)
        mesh.drum(x, cy, 8.93, 1.8, 1.8, 1.52, 'wine', 8, 0.44)
        mesh.drum(x, cy, 9.86, 0.78, 0.78, 0.36, 'bronze', 8, 0.73)
        mesh.gem(x, cy, 10.26, 0.30, 0.30, 0.41, 'peach', 8, 4)
        mesh.box(side * 4.12, cy, 1.53, 0.72, 1.82, 3.06, 'teal')
        mesh.box(side * 4.11, 41.56, 2.84, 0.91, 0.13, 0.35, 'gold')

        # Perimeter-mounted lamps tucked cleanly against balustrade corners (never mid-walkway!)
        for a, b in [(9.22, 37.95), (9.22, 49.55), (6.30, 55.25)]:
            hz = 0.80 if b > 50 else 0.0
            lamp(mesh, side * a, b, hz, 'peach', collide=False)
        x0, x1, y0, y1 = GATE_BRANCH
        rail(mesh, side * 9.44, 37.45, side * 9.44, y0, 0, lamp_color='peach')
        rail(mesh, side * 9.44, y1, side * 9.44, 49.98, 0, lamp_color='peach')
        heights = (0, LOWER_CITY) if side > 0 else (LOWER_CITY, 0)
        stairway(mesh, 'Gate Stair', *mirrored(side, x0, x1), y0, y1, *heights, 'x')
        for y in (y0, y1):
            rail(mesh, side * x0, y, side * x1, y, 0, LOWER_CITY, 'peach')
        rail(mesh, side * 6.45, 50, side * 6.45, 56, 0, 0.9, 'peach')
        rail(mesh, side * 6.44, 37.46, side * 4.17, 37.46, 0, lamp_color='peach')
        rail(mesh, side * 9.44, 37.46, side * 6.44, 37.46, 0, lamp_color='peach')
        rail(mesh, side * 9.44, 49.93, side * 6.5, 49.93, 0, lamp_color='peach')

    # Grand glowing Arrival Arch
    point = frame(0, 42.5, 0)
    arch(mesh, point, 0, 3.05, 3.65, 3.37, 0.72, 1.61, 'teal')
    arch(mesh, frame(0, 41.62, 0), 0, 3.05, 3.67, 3.39, 0.14, 0.19, 'neon-gold')
    arch(mesh, frame(0, 41.65, 0), 0, 3.05, 4.19, 3.90, 0.072, 0.18, 'aqua')
    colors = ('cream', 'peach', 'fuchsia', 'amber', 'aqua', 'violet', 'neon-gold')
    for i in range(37):
        ang = pi * i / 36
        a, z = 3.94 * cos(ang), 3.05 + 3.68 * sin(ang)
        mesh.gem(a, 41.345, z, 0.11, 0.09, 0.11, colors[i % len(colors)], 6, 3)
    mesh.box(0, 42.12, 7.18, 5.15, 0.85, 0.71, 'basalt')
    mesh.box(0, 41.66, 6.86, 5.27, 0.15, 0.09, 'neon-gold')
    mesh.box(0, 41.66, 7.52, 5.27, 0.15, 0.09, 'neon-gold')
    sign(collection, materials, 'TIERRA DE LOS MUERTOS', 0, 41.62, 7.044, 0.461, 'cream')
    skull(mesh, 0, 41.61, 8.45, 0.88)
    for i in range(21):
        a = (i - 10) * 0.25
        flowers(mesh, a, 41.7, 7.54 + 0.29 * (1 - abs(i - 10) / 10), 0.24, 12)
    # Arrival Plaza benches & glowing flower planters overlooking the Marigold Bridge (clear of y=47 gate stairs!)
    place_bench(inst_col, mesh.layout, archetypes, 'arrival-west', 'Arrival Gate Bench West', -7.8, 39.2, 0.0, 0.0)
    place_bench(inst_col, mesh.layout, archetypes, 'arrival-east', 'Arrival Gate Bench East', 7.8, 39.2, 0.0, 0.0)
    build_planter(mesh, -5.2, 38.2, 0.0, 0.0, 1.4)
    build_planter(mesh, 5.2, 38.2, 0.0, 0.0, 1.4)


def portrait(mesh, x, y, z, w, h, paint):
    mesh.box(x, y, z + h * 0.5, w, 0.13, h, 'bronze')
    mesh.box(x, y - 0.09, z + h * 0.5, w * 0.92, 0.059, h * 0.91, 'gold')
    mesh.box(x, y - 0.13, z + h * 0.5, w * 0.77, 0.045, h * 0.77, paint)
    mesh.gem(x, y - 0.16, z + h * 0.425, w * 0.26, 0.045, h * 0.23, 'eye', 6, 3)
    mesh.gem(x, y - 0.203, z + h * 0.59, w * 0.19, 0.044, h * 0.19, 'bone', 8, 4)


def ofrenda(mesh):
    x, y, floor = 0, 80.2, 0.9
    mesh.drum(x, y, floor + 0.115, 3.35, 3.35, 0.23, 'basalt', 20)
    mesh.drum(x, y, floor + 0.247, 3.17, 3.17, 0.076, 'stone', 20)
    mesh.hoop(x, y, floor + 0.286, 3.10, 0.075, 0.014, 'neon-gold', 20)
    for level, (w, d, north) in enumerate(((4.75, 3.8, 0), (3.63, 2.75, 0.34), (2.58, 1.65, 0.68))):
        z = floor + 0.29 + level * 0.45
        front = y + north - d / 2
        mesh.box(x, y + north, z + 0.205, w, d, 0.41, ('wine', 'rose', 'wine')[level])
        mesh.box(x, y + north, z + 0.412, w + 0.12, d + 0.11, 0.076, 'sand')
        mesh.box(x, front - 0.029, z + 0.185, w * 0.84, 0.057, 0.33, 'pink' if level % 2 else 'indigo')
        shelf = z + 0.459
        for i in range(9):
            xx = x + (i - 4) * w * 0.095
            if i % 3 == 1:
                candle(mesh, xx, front + 0.22, shelf, RNG.uniform(0.14, 0.35), RNG.uniform(0.046, 0.068))
            else:
                flowers(mesh, xx, front + 0.20, shelf + 0.025, 0.14, 12)
        for side in (-1, 1):
            candle(mesh, x + w * 0.44 * side, y + north + 0.13, shelf, RNG.uniform(0.24, 0.42), 0.066)
            flowers(mesh, x + w * 0.39 * side, y + north + 0.41, shelf + 0.035, 0.20, 14)
    for xx, yy, z, w, h, shade in (
        (-1.36, -0.23, 0.75, 0.52, 0.64, 'jade'), (1.39, -0.22, 0.75, 0.52, 0.64, 'wine'),
        (-0.81, 0.40, 1.19, 0.47, 0.61, 'indigo'), (0.82, 0.39, 1.19, 0.47, 0.61, 'teal'),
        (0, 0.98, 1.64, 0.90, 1.13, 'wine'),
    ):
        portrait(mesh, x + xx, y + yy, floor + z, w, h, shade)
    mesh.box(x, y + 1.055, floor + 2.77, 1.12, 0.54, 0.14, 'gold')
    skull(mesh, x, y + 1.07, floor + 3.18, 0.59)
    for i in range(20):
        ang = i * 2 * pi / 20
        xx, yy = x + 2.85 * cos(ang), y + 2.85 * sin(ang)
        flowers(mesh, xx, yy, floor + 0.30, 0.17, 14)
        if i % 3 == 0:
            candle(mesh, xx, yy, floor + 0.30, 0.22, 0.056)
        mesh.box(x + 3.73 * cos(ang), y + 3.73 * sin(ang), floor + 0.023, 0.16, 0.36, 0.022, 'neon-gold', ang)


def wing_feather(mesh, point, root, tip, width, shade, accent):
    dx, dy, dz = (b - a for a, b in zip(root, tip))
    span = sqrt(dx * dx + dz * dz)
    nx, nz = -dz / span * width, dx / span * width
    x, y, z = root
    center = (x + dx * 0.49, y + dy * 0.49, z + dz * 0.49)
    mesh.add([
        point(*root),
        point(x + dx * 0.31 + nx, y + dy * 0.31, z + dz * 0.31 + nz),
        point(*tip),
        point(x + dx * 0.59 - nx * 0.76, y + dy * 0.59, z + dz * 0.59 - nz * 0.76),
        point(center[0], center[1] - 0.105, center[2]),
        point(center[0], center[1] + 0.048, center[2]),
    ], [(0, 4, 1), (1, 4, 2), (2, 4, 3), (3, 4, 0), (0, 1, 5), (1, 2, 5), (2, 3, 5), (3, 0, 5)], shade)
    mesh.add([
        point(center[0] + nx * 0.4, center[1] - 0.09, center[2] + nz * 0.4),
        point(x + dx * 0.85, y + dy * 0.85 - 0.041, z + dz * 0.85),
        point(center[0], center[1] - 0.128, center[2]),
        point(x + dx * 0.33, y + dy * 0.33 - 0.072, z + dz * 0.33),
    ], [(0, 1, 2, 3)], accent)


def alebrije(mesh):
    x, y, r = ALEBRIJE
    floor = 0.9
    mesh.drum(x, y, floor + 0.13, r, r, 0.26, 'basalt', 12)
    mesh.drum(x, y, floor + 0.38, 1.22, 1.22, 0.36, 'verdigris', 12, 0.86)
    mesh.drum(x, y, floor + 0.665, 1.27, 1.27, 0.21, 'slate', 12)
    mesh.hoop(x, y, floor + 0.776, 1.26, 0.084, 0.025, 'al-cyan', 20)
    point = frame(x, y, -0.25)

    def gem(u, v, h, w, d, rz, paint, sides=8, rings=4):
        mesh.gem(*point(u, v, floor + h), w, d, rz, paint, sides, rings)

    gem(0, 0.16, 1.63, 0.60, 1.19, 0.57, 'al-lime')
    gem(0, -0.66, 1.84, 0.62, 0.59, 0.63, 'al-jade')
    gem(0, -1.07, 2.15, 0.59, 0.53, 0.53, 'al-lime', 10, 5)
    gem(0, -1.48, 2.02, 0.45, 0.29, 0.30, 'al-cyan', 10, 4)
    gem(0, -1.68, 2.135, 0.21, 0.13, 0.128, 'al-indigo')
    for side in (-1, 1):
        gem(side * 0.38, -0.74, 1.265, 0.183, 0.23, 0.53, 'al-jade')
        gem(side * 0.41, 0.72, 1.245, 0.26, 0.35, 0.49, 'al-lime')
        wing_feather(mesh, point, (side * 0.275, -1.09, floor + 2.46),
                     (side * 0.68, -0.98, floor + 2.99), 0.16, 'al-jade', 'al-pink')
        gem(side * 0.34, -1.491, 2.298, 0.21, 0.103, 0.185, 'al-pink')
        gem(side * 0.338, -1.567, 2.302, 0.148, 0.069, 0.125, 'al-gold')
        gem(side * 0.331, -1.618, 2.303, 0.063, 0.049, 0.096, 'al-indigo')
        for i in range(7):
            f = i / 6
            wing_feather(mesh, point, (side * (0.36 + i * 0.065), 0.28 + f * 0.19, floor + 2.10 - f * 0.26),
                         (side * (1.73 + 1.22 * sin(f * pi * 0.82)), 0.37 + f * 0.85, floor + 4.12 - f * 1.85),
                         0.24 + f * 0.04, ('al-jade', 'al-cyan', 'al-indigo', 'al-pink')[i % 4],
                         ('al-cyan', 'al-lime', 'al-pink', 'al-gold')[i % 4])
    tail = [(0, 1.08, 1.8, 0.21), (0.14, 1.52, 1.91, 0.19), (0.42, 1.87, 2.11, 0.164),
            (0.79, 2.06, 2.41, 0.132), (1.13, 2.09, 2.71, 0.105), (1.39, 1.93, 2.96, 0.086), (1.40, 1.62, 3.15, 0.054)]
    rings = [mesh.ring(*point(u, v, floor + h), w, w, 7) for u, v, h, w in tail]
    for i, (bottom, top) in enumerate(zip(rings, rings[1:])):
        mesh.prism(bottom, top, ('al-jade', 'al-lime', 'al-pink', 'al-cyan')[i % 4])
    gem(1.40, 1.59, 3.24, 0.12, 0.13, 0.21, 'al-pink')
    for i in range(12):
        ang = i * 2 * pi / 12
        flowers(mesh, x + 1.16 * cos(ang), y + 1.16 * sin(ang), floor + 0.79, 0.142, 12)


def market_stall(mesh, x, y, z, cloth):
    mesh.layout.block(x, y, z, 2.56, 1.56, 2.14)
    mesh.layout.entrances.append((x, y - 1.52, z))
    if mesh.inst_col is not None and mesh.archetypes is not None and cloth in mesh.archetypes.market_stalls:
        mesh.spawn(mesh.archetypes.market_stalls[cloth], 'ms', (x, y, z))
        return
    mesh.box(x, y, z + 0.40, 2.32, 1.29, 0.80, 'slate')
    mesh.box(x, y, z + 0.82, 2.56, 1.56, 0.115, 'sand')
    mesh.box(x, y - 0.67, z + 0.39, 2.10, 0.09, 0.55, cloth)
    for s in (-1, 1):
        for a in (-1, 1):
            px, py = x + s * 1.16, y + a * 0.68
            mesh.box(px, py, z + 1.14, 0.10, 0.10, 2.28, 'bronze')
            column_plinth(mesh, px, py, z, 0.10, 0.10, shade='basalt', trim='bronze', height=0.22)
    for i in range(8):
        a = x + (i - 4) * 0.36
        b = a + 0.365
        for side in (-1, 1):
            low = y - 0.95 if side < 0 else y
            high = y if side < 0 else y + 0.95
            f = z + 2.14 if side < 0 else z + 2.46
            r = z + 2.46 if side < 0 else z + 2.14
            lower = [(a, low, f), (b, low, f), (b, high, r), (a, high, r)]
            mesh.prism(lower, [(u, v, h + 0.065) for u, v, h in lower], cloth if i % 2 else 'ivory')
    for i, xx in enumerate((x - 0.74, x, x + 0.74)):
        mesh.drum(xx, y - 0.12, z + 0.92, 0.33, 0.245, 0.12, 'bronze', 8, 0.85)
        mesh.gem(xx, y - 0.12, z + 1.07, 0.22, 0.18, 0.14, ('petal3', 'mint', 'coral')[i], 6, 3)
    lantern(mesh, x + 0.86, y - 0.62, z + 1.75, 'peach', 0.52)


def lantern_balcony(mesh, inst_col, archetypes, s):
    name, low, high = 'Lantern Balcony', 2.7, 9.0
    for x0, x1, y0, y1 in ((9.9, 13.03, 54.8, 79.4), (9.9, 23.8, 79.4, 83.5), (9.9, 13.03, 83.5, 92)):
        deck(mesh, name, *mirrored(s, x0, x1), y0, y1, high, beams=True)
    stairway(mesh, name, *mirrored(s, 21, 23.8), 83.5, 96, high, low, 'y')
    for x in (21, 23.8):
        rail(mesh, s * x, 83.5, s * x, 96, high, low, 'peach')
    # Leave open portal at y ∈ [54.8, 58.2] on inner rail (x = ±9.94) for the Lantern Sky-Bridge!
    for x0, y0, x1, y1 in ((9.94, 58.2, 9.94, 91.96), (9.94, 54.84, 12.97, 54.84),
                           (9.94, 91.96, 12.97, 91.96), (13.03, 79.44, 23.76, 79.44),
                           (23.76, 79.44, 23.76, 83.5), (13.03, 83.46, 21, 83.46)):
        rail(mesh, s * x0, y0, s * x1, y1, high, lamp_color='peach')
    for i, y in enumerate((57.8, 63.9, 70.0, 76.2, 88.5)):
        place_enterable_house(inst_col, mesh.layout, archetypes, s * 15.15, y, high,
                              angle=-s * pi / 2, variant=(i + (3 if s > 0 else 0)),
                              name_prefix='Balcony', room_label='Lantern Balcony Casa')
    # Solid architectural stone foundation slabs + rear pilasters supporting all Balcony houses (zero floating!)
    slab(mesh, *mirrored(s, 13.03, 17.55), 54.8, 79.4, high, pave=False, beams=True)
    slab(mesh, *mirrored(s, 13.03, 17.55), 85.8, 91.5, high, pave=False, beams=True)
    for py in (55.4, 67.0, 78.8, 86.2, 91.0):
        mesh.box(s * 17.2, py, (0.9 + high - 0.52) * 0.5, 0.52, 0.52, high - 0.52 - 0.9, 'basalt')
        column_plinth(mesh, s * 17.2, py, 0.9, 0.52, 0.52, shade='basalt', trim='bronze', height=0.38)
        mesh.box(s * 17.2, py, high - 0.52 - 0.12, 0.72, 0.72, 0.24, 'bronze')
        place_corbel(mesh, s * 16.94, py, high - 0.52, angle=-s * pi / 2, width=1.2, depth=2.0, height=1.05)
    for py in (55.4, 61.2, 67.0, 72.8, 78.8, 86.2, 91.0):
        place_corbel(mesh, s * 13.03, py, high - 0.52, angle=-s * pi / 2, width=1.2, depth=2.4, height=1.05)
    # Cozy overlook bench at the north alcove of each Lantern Balcony
    place_bench(inst_col, mesh.layout, archetypes, f'balcony-n-{"e" if s > 0 else "w"}',
                'Lantern Balcony Overlook Bench', s * 11.45, 91.0, high, 0.0, 'Sit & Overlook Plaza')


def district(mesh, collection, inst_col, materials, archetypes):
    """03 | Plaza of Memories, Lantern Street, Belfry Walk — EVERY building & Palacio is ENTERABLE!"""
    for name, x0, x1, y0, y1, h, *slope in LOWER_WALKS[3:]:
        if slope:
            other = slope[0]
            stairs(mesh, x0, x1, y0, y1, min(h, other), max(h, other), 'x', h > other)
        elif name in ('West Lookout', 'East Lookout'):
            mesh.box((x0 + x1) / 2, (y0 + y1) / 2, h - 0.625, x1 - x0, y1 - y0, 1.25, 'basalt')
    # Non-overlapping basalt slabs for Lantern Street, Plaza of Memories, and West/East Passages (z=0.9)
    for x0, x1, y0, y1 in [(-6.5, 6.5, 56, 68.1), (-15, 15, 68.1, 92), (-7, 7, 92, 95.5),
                           (-19, -15, 73, 87), (15, 19, 73, 87)]:
        mesh.box((x0 + x1) / 2, (y0 + y1) / 2, 0.9 - 0.625, x1 - x0, y1 - y0, 1.25, 'basalt')
    cobbles(mesh, -6.5, 6.5, 56, 68.1, 0.9)
    for x0, x1, y0, y1 in [(-15, 15, 68.1, 92), (-7, 7, 92, 95.5),
                           (-19, -15, 73, 87), (15, 19, 73, 87)]:
        paving(mesh, x0, x1, y0, y1, 0.9, 1.8)
    deck(mesh, 'Belfry Court', -27, 27, 100, 102.15, 2.7)
    slab(mesh, -27, 27, 102.15, 106.93, 2.7)

    for s in (-1, 1):
        deck(mesh, 'Lantern Street', *mirrored(s, 6.5, 9.12), 56, 68, 0.9)
        slab(mesh, *mirrored(s, 9.12, 13.54), 56, 68, 0.9)
        rail(mesh, s * 6.5, 56, s * 13.54, 56, 0.9)
        for i, y in enumerate((58.8, 65.0, 71.2)):
            # Enterable Lantern Street & Plaza Corner Shops (2-story flat-cornice variants clearing Lantern Balcony at z=9!)
            place_enterable_house(inst_col, mesh.layout, archetypes, s * 11.15, y, 0.9,
                                  angle=-s * pi / 2, variant=i + (0 if s < 0 else 3),
                                  name_prefix='LanternSt', room_label='Lantern Street Shop', tier='under_balcony')
        # Curb-aligned streetlamps tucked cleanly between shop fronts (zero mid-road poles!)
        for ly, lcol in ((56.4, 'amber'), (61.9, 'aqua'), (67.9, 'amber')):
            lamp(mesh, s * 8.65, ly, 0.9, lcol, collide=False)
        for i, (south, north, y) in enumerate(((68.15, 73, 70.75), (87, 92, 89.45))):
            deck(mesh, 'Plaza of Memories', *mirrored(s, 15, 20.2), south, north, 0.9)
            rail(mesh, s * 20.17, south + 0.04, s * 20.17, north - 0.04, 0.9)
            place_enterable_house(inst_col, mesh.layout, archetypes, s * 17.95, y, 0.9,
                                  angle=-s * pi / 2, variant=i + 2 + (0 if s < 0 else 3),
                                  name_prefix='PlazaHouse', room_label='Plaza Casa', tier='under_balcony')
        rail(mesh, s * 15, 68.19, s * 20.17, 68.19, 0.9)
        rail(mesh, s * 18.93, 73.04, s * 20.17, 73.04, 0.9)
        rail(mesh, s * 18.93, 86.96, s * 20.17, 87.04, 0.9)
        lantern_balcony(mesh, inst_col, archetypes, s)
        # Perimeter plaza lamps tucked along outer plaza curbs (never blocking walking space!)
        for y in (72.6, 87.4, 91.6):
            lamp(mesh, s * 14.72, y, 0.9, 'amber', collide=False)
        for a in (77.06, 82.94):
            rail(mesh, s * 15.03, a + (a - 80) * 1.33, s * 18.94, a + (a - 80) * 1.33, 0.9)
            rail(mesh, s * 19.03, a, s * 24.94, a, 0.9, 2.7)
        rail(mesh, s * 18.93, 73.1, s * 18.93, 77.03, 0.9)
        rail(mesh, s * 18.93, 82.98, s * 18.93, 86.93, 0.9)
        rail(mesh, s * 20.17, 91.94, s * 7.03, 91.94, 0.9)
        rail(mesh, s * 6.95, 92, s * 6.95, 95.44, 0.9)
        rail(mesh, s * 25.05, 75.59, s * 25.05, 77, 2.7)
        rail(mesh, s * 25.05, 83, s * 25.05, 84.43, 2.7)
        # Clean opening on outer edge of West/East Lookout (y ∈ [77.8, 82.2]) matching curved alleys!
        rail(mesh, s * 25.05, 75.59, s * 35.96, 75.59, 2.7)
        rail(mesh, s * 35.96, 75.59, s * 35.96, 77.8, 2.7)
        rail(mesh, s * 35.96, 82.2, s * 35.96, 84.43, 2.7)
        rail(mesh, s * 35.96, 84.43, s * 31, 84.43, 2.7)
        rail(mesh, s * 27, 84.43, s * 25.05, 84.43, 2.7)
        rail(mesh, s * 30.95, 84.46, s * 30.95, 98.89, 2.7)
        rail(mesh, s * 27.05, 84.46, s * 27.05, 96, 2.7)
        for a in (88.1, 91.1):
            skull_baluster(mesh, s * 20.17, a, 0.9, -s * pi / 2)
        # Mounted cleanly ON the outer balustrade curbs (fixes mid-road poles on Belfry Walk!)
        for a, b in [(35.65, 75.95), (35.65, 84.05), (30.72, 88.45), (30.72, 94.2)]:
            lamp(mesh, a * s, b, 2.7, 'aqua', collide=False)
        aqueduct(mesh, 29 * s, 84.5, 29 * s, 99, 2.70, -20, 4, 3, ('basalt', 'bronze', 'slate'), glow_trim='fuchsia')
        rail(mesh, s * 26.97, 100, s * 26.97, 106.89, 2.7)
        for i in range(4):
            a = s * (9.8 + i * 5.05)
            place_enterable_house(inst_col, mesh.layout, archetypes, a, 104.35, 2.7,
                                  angle=0.0, variant=i + (1 if s > 0 else 6),
                                  name_prefix='BelfryCasa', room_label='Belfry Court Casa')
            cypress(mesh, s * (7.32 + i * 5.05), 105.55, 2.7, 4.4 + i % 2 * 1.5)
        for i in range(6):
            flowers(mesh, s * (6.45 + 1.02 * i), 91.45, 0.95, 0.31, 22)

    # Connect West & East Lantern Balconies with a magical glowing Sky-Bridge right over Lantern Street!
    deck(mesh, 'Lantern Balcony', -10.0, 10.0, 54.8, 58.2, 9.0, pave=True, beams=True)
    if mesh.inst_col is not None and mesh.archetypes is not None:
        truss_bays = 5
        bay_len = 19.2 / truss_bays
        for bi in range(truss_bays):
            bx = -9.6 + (bi + 0.5) * bay_len
            mesh.spawn(mesh.archetypes.bridge_truss, 'lbtr', (bx, 56.5, 8.48), scale=(bay_len, 3.0, 1.15))
        mesh.spawn(mesh.archetypes.bridge_bracket, 'lbbr', (-9.8, 56.5, 8.48), rot_z=0.0, scale=(2.2, 3.0, 2.1))
        mesh.spawn(mesh.archetypes.bridge_bracket, 'lbbr', (9.8, 56.5, 8.48), rot_z=pi, scale=(2.2, 3.0, 2.1))
    rail(mesh, -9.96, 54.84, 9.96, 54.84, 9.0, lamp_color='neon-gold')
    rail(mesh, -9.96, 58.16, 9.96, 58.16, 9.0, lamp_color='fuchsia')
    arch(mesh, frame(0.0, 56.5, 0.0), 0.0, 9.0 + 1.2, 3.6, 2.9, 0.24, 0.34, 'bronze', segs=12, base=9.0)
    arch(mesh, frame(0.0, 56.5, 0.0), 0.0, 9.0 + 1.2, 3.48, 2.78, 0.08, 0.14, 'neon-gold', segs=12, base=9.0, collide=False)
    place_bench(inst_col, mesh.layout, archetypes, 'balcony-bridge-w', 'Lantern Sky-Bridge Bench West',
                -5.6, 57.5, 9.0, 0.0, 'Sit & View Marigold Bridge')
    place_bench(inst_col, mesh.layout, archetypes, 'balcony-bridge-e', 'Lantern Sky-Bridge Bench East',
                5.6, 57.5, 9.0, 0.0, 'Sit & View Marigold Bridge')

    paving(mesh, -36, -25, 75.5, 84.5, 2.7, 1.8)
    paving(mesh, 25, 36, 75.5, 84.5, 2.7, 1.8)
    aqueduct(mesh, -27, 98, 27, 98, 2.7, -20, 4, 8, ('basalt', 'bronze', 'slate'), glow_trim='neon-gold')
    rail(mesh, -6.95, 95.44, 6.95, 95.44, 0.9)
    for a, b in ((-26.96, -23.8), (-21, 21), (23.8, 26.96)):
        rail(mesh, a, 96.06, b, 96.06, 2.7)
    rail(mesh, -26.96, 106.89, 26.96, 106.89, 2.7)
    # Belfry balustrade lamps mounted cleanly on the south parapet edge (zero mid-walkway poles!)
    for x in (-19.0, -10.5, -4.5, 4.5, 10.5, 19.0):
        lamp(mesh, x, 96.24, 2.7, 'aqua', collide=False)
    for y in (58.0, 62.8, 66.2):
        bunting(mesh, -7.48, y, 7.48, y, 6.5, 0.88)
    for y in (71.2, 88.1):
        bunting(mesh, -17.65, y, 17.65, y, 8.35, 1.28)
    ofrenda(mesh)
    alebrije(mesh)

    # CAFÉ PLAZA DE LOS RECUERDOS — Enchanted open-air café pergola & bistro terrace in North-West Plaza!
    # Placed cleanly in x ∈ [-14.5, -9.8], y ∈ [83.2, 89.2] (completely clear of west lookout walk (-16,80)->(-10,77)!)
    build_pergola(mesh, -12.1, 86.2, 0.9, w=4.4, d=5.8, angle=0.0, accent='neon-gold', fairy='fuchsia')
    place_bistro_seat(inst_col, mesh.layout, archetypes, 'plaza-bistro-1', 'Café Plaza Bistro 1',
                      -13.0, 84.5, 0.9, pi / 2, 'Sit & Sip Café de Olla')
    place_bistro_seat(inst_col, mesh.layout, archetypes, 'plaza-bistro-2', 'Café Plaza Bistro 2',
                      -13.0, 86.2, 0.9, pi / 2, 'Sit & Sip Café de Olla')
    place_bistro_seat(inst_col, mesh.layout, archetypes, 'plaza-bistro-3', 'Café Plaza Bistro 3',
                      -13.0, 87.9, 0.9, pi / 2, 'Sit & Sip Café de Olla')
    build_planter(mesh, -14.2, 82.6, 0.9, 0.0, 1.3)
    build_planter(mesh, -14.2, 89.8, 0.9, 0.0, 1.3)
    mesh.layout.add_spot(
        'cafe-plaza-terrace', 'Café Plaza de los Recuerdos',
        '추억 광장 노천 카페 테라스 · Open-Air Bistro & Churros',
        -12.1, 86.2, 0.9, 4.8, 'cafe', 'Sit & Enjoy Plaza Café de Olla', True, 'firework_warm',
    )

    # Cozy Plaza, Lookout & Belfry sit-able benches & flower gazebos! (Clear of browser & navigation test paths)
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'plaza-n-gazebo', 'Ofrenda Flower Gazebo Bench',
                       0.0, 94.3, 0.9, 0.0, 'Sit in Marigold Gazebo')
    place_bench(inst_col, mesh.layout, archetypes, 'plaza-nw-bench', 'Plaza North-West Bench', -7.2, 91.0, 0.9, 0.0)
    place_bench(inst_col, mesh.layout, archetypes, 'plaza-ne-bench', 'Plaza North-East Bench', 9.2, 91.0, 0.9, 0.0)
    place_bench(inst_col, mesh.layout, archetypes, 'belfry-w', 'Belfry West Bench', -15.5, 97.0, 2.7, 0.0)
    place_bench(inst_col, mesh.layout, archetypes, 'belfry-c-w', 'Belfry Center-West Bench', -7.2, 97.0, 2.7, 0.0)
    place_bench(inst_col, mesh.layout, archetypes, 'belfry-c-e', 'Belfry Center-East Bench', 7.2, 97.0, 2.7, 0.0)
    place_bench(inst_col, mesh.layout, archetypes, 'belfry-e', 'Belfry East Bench', 15.5, 97.0, 2.7, 0.0)
    place_bench(inst_col, mesh.layout, archetypes, 'lookout-w-b', 'West Lookout Scenic Bench', -30.5, 76.4, 2.7, pi)
    place_bench(inst_col, mesh.layout, archetypes, 'lookout-e-b', 'East Lookout Scenic Bench', 30.5, 76.4, 2.7, pi)

    # GRAND ENTERABLE PALACIO DE LOS RECUERDOS (Belfry Court Main Hall, x=0, y=104.95, z=2.7)
    px, py, pz = 0.0, 104.95, 2.7
    pw, pd, ph = 12.5, 6.15, 5.4
    # Hollow grand interior floor, ceiling, walls, glowing chandeliers & indoor mural!
    build_hollow_room_shell(
        mesh, px, py, pz, pw, pd, ph,
        wall_t=0.34, door_w=2.40, door_h=3.2,
        wall_mat='wine', floor_mat='marble-w', ceiling_mat='wood-dark',
        side_lining_mat='interior-wall', back_lining_mat='interior-rose',
        floor_inset=0.12, ceiling_z=4.95, ceiling_t=0.25,
        header_pad=0.10, lining_inset=0.5, lining_h_inset=0.5,
        room_name='Palacio de los Recuerdos', extra_thresh=1.1,
    )
    mesh.box(px, py, pz + 0.140, pw - 3.2, pd - 2.4, 0.02, 'carpet')
    # Grand open portal frame & glowing chandeliers inside
    for s in (-1, 1):
        mesh.box(px + s * 1.32, py - pd / 2 - 0.06, pz + 1.65, 0.24, 0.22, 3.3, 'gold')
        mesh.box(px + s * 3.2, py, pz + 4.60, 0.08, 0.08, 0.70, 'iron')
        mesh.drum(px + s * 3.2, py, pz + 4.15, 0.52, 0.52, 0.28, 'amber', 8)
    mesh.box(px, py - pd / 2 - 0.06, pz + 3.32, 2.9, 0.24, 0.26, 'neon-gold')
    mesh.box(px, py, pz + 4.615, 0.10, 0.10, 0.67, 'iron')
    mesh.drum(px, py, pz + 4.15, 0.72, 0.72, 0.34, 'amber', 10)
    # Interior glowing ancestor altar & museum portrait display at back wall
    mesh.box(px, py + pd / 2 - 0.75, pz + 0.55, 5.8, 0.85, 1.0, 'rose')
    for bx in (-2.2, -1.1, 0.0, 1.1, 2.2):
        candle(mesh, px + bx, py + pd / 2 - 0.95, pz + 1.08, 0.32, 0.06)
        portrait(mesh, px + bx, py + pd / 2 - 0.42, pz + 1.45, 0.72, 0.92, 'indigo')
    place_bench(inst_col, mesh.layout, archetypes, 'palacio-in-w', 'Palacio Gallery Bench West', px - 3.8, py + 0.8, pz, 0.0)
    place_bench(inst_col, mesh.layout, archetypes, 'palacio-in-e', 'Palacio Gallery Bench East', px + 3.8, py + 0.8, pz, 0.0)
    mesh.layout.add_spot(
        'palacio-recuerdos', 'Palacio de los Recuerdos',
        '추억의 궁전 조상 제단 · Ancestor Altar & Portrait Gallery',
        px, py + 0.25, pz, 4.2, 'shrine', 'Light a Remembrance Candle at the Altar', False, 'shrine_lanterns',
    )

    # Upper cornice, sign, twin bell towers, and giant calavera crown
    mesh.box(px, py, pz + 5.33, 13.3, 6.83, 0.41, 'neon-gold')
    mesh.box(px, py, pz + 5.74, 11.4, 5.58, 0.47, 'rose')
    mesh.box(px, 101.81, 5.94, 6.9, 0.23, 0.92, 'eye')
    sign(collection, materials, 'PLAZA DE LOS RECUERDOS', 0, 101.68, 5.74, 0.50, 'cream')
    for s in (-1, 1):
        x = s * 4.6
        mesh.box(x, 104.90, 10.61, 3.35, 3.27, 4.8, 'coral')
        mesh.box(x, 103.24, 11.43, 1.55, 0.19, 2.21, 'eye')
        mesh.gem(x, 103.17, 11.19, 0.63, 0.12, 0.77, 'neon-gold', 8, 4)
        mesh.drum(x, 104.90, 13.08, 2.31, 2.31, 0.29, 'gold', 8, 0.79)
        mesh.gem(x, 104.90, 13.98, 1.83, 1.81, 1.12, 'teal', 10, 5)
        mesh.gem(x, 104.90, 15.3, 0.28, 0.28, 0.43, 'amber', 8, 4)
        fairy_strip(mesh, x - 1.75, 103.2, 13.1, x + 1.75, 103.2, 13.1, 'fuchsia', 0.65)
    skull(mesh, 0, 101.84, 8.81, 1.11)


def gallery_balcony(mesh, inst_col, archetypes, s, base):
    name, high = 'Lantern Balcony', base + 8.1
    x, south, north = 41, 123.6, 125.8
    outer = x + SWITCH_WIDTH
    deck(mesh, name, *mirrored(s, x, outer), south, north, base)
    rail(mesh, s * x, south, s * outer, south, base)
    rail(mesh, s * outer, south, s * outer, north, base)
    rail(mesh, s * (x + FLIGHT_WIDTH), north, s * outer, north, base)
    switchbacks(mesh, name, s, x, north, 9, base, 8.1, 1)
    deck(mesh, name, *mirrored(s, 25.5, x), south, north, high, beams=True)
    deck(mesh, name, *mirrored(s, 25.5, 29.2), north, 136.2, high, beams=True)
    for x0, y0, x1, y1 in ((25.5, south, x, south), (25.5, south, 25.5, 136.2),
                           (25.5, 136.2, 29.2, 136.2), (29.2, north, x, north)):
        rail(mesh, s * x0, y0, s * x1, y1, high, lamp_color='peach')
    place_enterable_house(inst_col, mesh.layout, archetypes, s * 31.8, 132.9, high,
                          angle=-s * pi / 2, wide=True, variant=0 if s > 0 else 1,
                          name_prefix='GalleryHigh', room_label='Gallery Balcony Casa')
    # Supporting stone foundation slab + rear columns grounding GalleryHigh cleanly to the Gallery deck!
    slab(mesh, *mirrored(s, 29.2, 34.6), 129.6, 136.2, high, pave=False, beams=True)
    for py in (130.0, 135.8):
        mesh.box(s * 34.25, py, (base + high - 0.52) * 0.5, 0.52, 0.52, high - 0.52 - base, 'basalt')
        mesh.layout.block(s * 34.25, py, base, 0.52, 0.52, high - 0.52 - base)
        column_plinth(mesh, s * 34.25, py, base, 0.52, 0.52, shade='basalt', trim='bronze', height=0.38)
        mesh.box(s * 34.25, py, high - 0.52 - 0.12, 0.72, 0.72, 0.24, 'bronze')
        place_corbel(mesh, s * 33.99, py, high - 0.52, angle=-s * pi / 2, width=1.2, depth=2.0, height=1.05)
    for py in (126.4, 130.0, 133.0, 135.8):
        place_corbel(mesh, s * 29.2, py, high - 0.52, angle=-s * pi / 2, width=1.2, depth=2.2, height=1.05)


def upper_district(mesh, collection, inst_col, materials, archetypes):
    """05 | Lantern Quarter, Galleries & Crown Overlook — ALL buildings & Crown towers ENTERABLE!"""
    ramp_south, ramp_north = 99, 111
    low, plaza, crest = 2.7, 5.4, 8.1
    for s in (-1, 1):
        left, right = sorted((27 * s, 31 * s))
        stairs(mesh, left, right, ramp_south, ramp_north, low, plaza, 'y')
        aqueduct(mesh, 29 * s, 99, 29 * s, 111, low - 0.13, -20, 4.0, 3, ('basalt', 'indigo', 'slate'), glow_trim='aqua')
        rail(mesh, s * 27.035, 99, s * 27.035, 111, low, plaza, 'peach')
        rail(mesh, s * 30.965, 99, s * 30.965, 111, low, plaza, 'aqua')
        rail(mesh, s * 31.0, 111.04, s * 31.95, 111.04, plaza)
        rail(mesh, s * 31.96, 111.06, s * 31.96, 120.96, plaza)
        # Clean openings on West Gallery south edge (x∈[-38.8,-34.2] for Mercado de Guitarras)
        # and on BOTH Gallery north edges (x∈[±38.8,±34.2] for Sendero del Cenote & Acceso Túnel),
        # keeping x=±40.96 completely clear of the gallery_balcony switchback stairs!
        if s < 0:
            rail(mesh, -31.98, 121.04, -34.2, 121.04, plaza)
            rail(mesh, -38.8, 121.04, -40.96, 121.04, plaza)
        else:
            rail(mesh, 31.98, 121.04, 40.96, 121.04, plaza)
        rail(mesh, s * 40.96, 121.04, s * 40.96, 123.6, plaza)
        rail(mesh, s * 40.96, 125.8, s * 40.96, 137.95, plaza)
        rail(mesh, s * 40.96, 137.95, s * 38.8, 137.95, plaza)
        rail(mesh, s * 34.2, 137.95, s * 17.04, 137.95, plaza)
        rail(mesh, s * 16.96, 138.04, s * 16.96, 141.96, plaza)
        rail(mesh, s * 16.96, 141.96, s * 6.04, 141.96, plaza)
        rail(mesh, s * 5.96, 142, s * 5.96, 151, plaza, crest, 'peach')
        rail(mesh, s * 6.02, 151.05, s * 18.96, 151.05, crest)
        # Leave opening at West Crown (x=-19, y=155..160) for Sky Cable Car Terminal!
        if s < 0:
            rail(mesh, s * 18.96, 151.05, s * 18.96, 155.0, crest)
            rail(mesh, s * 18.96, 160.2, s * 18.96, 162.95, crest)
        else:
            rail(mesh, s * 18.96, 151.05, s * 18.96, 162.95, crest)
        for a in (33.5, 39.8):
            skull_baluster(mesh, s * a, 137.97, plaza, pi / 2)
        for a, b in [(32.8, 121.22), (39.8, 121.22), (15.65, 141.72)]:
            flowers(mesh, s * a, b, plaza + 0.023, 0.29, 18)
        # Enterable Lantern Quarter Houses!
        for i, x in enumerate((12.52, 18.56)):
            place_enterable_house(inst_col, mesh.layout, archetypes, s * x, 119.45, plaza,
                                  angle=0.0, wide=True, variant=i + (0 if s < 0 else 1),
                                  name_prefix='LanternQtr', room_label='Lantern Quarter Casa')
        place_enterable_house(inst_col, mesh.layout, archetypes, s * 31.2, 132.38, plaza,
                              angle=-s * pi / 2, wide=True, variant=1 if s > 0 else 0,
                              name_prefix='GalleryCasa', room_label='Gallery Casa', tier='wide_under')
        gallery_balcony(mesh, inst_col, archetypes, s, plaza)

        # Enterable Crown Overlook Twin Towers (open door facing north onto Crown Overlook at y=153.24!)
        a = s * 7.62
        tc_y = 152.02
        tw, td, th = 3.3, 2.5, 4.5
        build_hollow_room_shell(
            mesh, a, tc_y, crest, tw, td, 2.9, angle=pi,
            wall_t=0.25, door_w=1.45, door_h=2.3,
            wall_mat='indigo', floor_mat='wood-floor', ceiling_mat='wood-dark',
            ceiling_z=2.85, ceiling_t=0.15, header_pad=0.05,
            room_name='Crown Tower', collision_h=th, extra_thresh=0.95,
        )
        mesh.box(a, tc_y, crest + 2.64, 0.06, 0.06, 0.42, 'iron')
        mesh.drum(a, tc_y, crest + 2.35, 0.20, 0.20, 0.24, 'aqua', 6)
        # Upper tower body & dome
        mesh.box(a, tc_y, crest + 3.7, 3.17, 2.30, 1.60, 'indigo')
        mesh.box(a, tc_y, crest + 3.24, 3.29, 2.44, 0.16, 'neon-gold')
        mesh.box(a, 150.83, crest + 2.66, 1.01, 0.15, 1.58, 'eye')
        mesh.gem(a, 150.72, crest + 2.70, 0.34, 0.09, 0.55, 'amber', 8, 4)
        mesh.drum(a, tc_y, crest + 4.60, 1.92, 1.51, 0.32, 'gold', 8, 0.92)
        mesh.drum(a, tc_y, crest + 5.13, 1.72, 1.32, 0.83, 'wine', 8, 0.46)
        mesh.gem(a, tc_y, crest + 5.77, 0.29, 0.29, 0.29, 'fuchsia', 8, 4)

    for x0, x1, n0, n1, h in [(-32, 32, 111, 125, plaza), (-17, 17, 125, 142, plaza),
                              (-41, -32, 121, 125, plaza), (32, 41, 121, 125, plaza),
                              (-41, -17, 125, 138, plaza), (17, 41, 125, 138, plaza),
                              (-19, 19, 151, 163, crest)]:
        mesh.box((x0 + x1) / 2, (n0 + n1) / 2, h - 0.585, x1 - x0, n1 - n0, 1.17, 'basalt')
        paving(mesh, x0, x1, n0, n1, h, 2.0)
    stairs(mesh, -6, 6, 142, 151, plaza, crest, 'y')
    for a, b, c, d, h, w, n in [(-32, 111, 32, 111, plaza, 3.4, 11),
                                (-41, 125, 41, 125, plaza, 3.5, 12),
                                (-17, 141, 17, 141, plaza, 2.8, 6),
                                (-19, 162, 19, 162, crest, 3.0, 7)]:
        aqueduct(mesh, a, b, c, d, h - 0.17, -20, w, n, ('basalt', 'indigo', 'bronze'), glow_trim='fuchsia')
    rail(mesh, -26.98, 111.04, 26.98, 111.04, plaza)
    x0, x1, y0, y1 = CROWN_BRANCH
    # Exact central north opening x ∈ [-2.7, 2.7] matching Camino del Panteón width (5.4m) with ZERO gap!
    rail(mesh, -18.96, 162.96, -2.7, 162.96, crest)
    rail(mesh, 2.7, 162.96, x0, 162.96, crest)
    rail(mesh, x1, 162.96, 18.96, 162.96, crest)
    stairway(mesh, 'Crown Stair', x0, x1, y0, y1, crest, LOWER_CITY, 'y')
    for x in (x0, x1):
        rail(mesh, x, y0, x, y1, crest, LOWER_CITY, 'peach')
    for a in (-17, -13, -9, -5, 5, 9, 17):
        skull_baluster(mesh, a, 162.91, crest)
    for a, b, h in UPPER_LAMPS:
        for s in (-1, 1):
            lamp(mesh, s * a, b, h, 'aqua' if a > 18 else 'amber', collide=False)
    for a, b, cloth in UPPER_STALLS:
        for s in (-1, 1):
            market_stall(mesh, s * a, b, plaza, cloth)
    for y, w, h in [(114.3, 13.7, plaza + 6.16), (124.05, 21.0, plaza + 7.15), (134.3, 14.2, plaza + 5.45)]:
        bunting(mesh, -w, y, w, y, h, 0.84)
    for i in range(28):
        ang = i * 2 * pi / 28
        mesh.box(4.2 * cos(ang), 131.45 + 4.2 * sin(ang), plaza + 0.028, 0.15, 0.53, 0.037,
                 'bronze' if i % 2 else 'neon-gold', ang + pi / 4)
    for a in (-13.1, -8.8, 8.8, 13.1):
        for b in (126.2, 139.9):
            flowers(mesh, a, b, plaza + 0.015, 0.32, 20)

    # ENCHANTED WONDERLAND FOUNTAINS & CAFÉ TERRACES in West & East Galleries (clear of x=±25 & x=0!)
    build_fountain(mesh, -20.8, 132.5, plaza, radius=1.85, accent='aqua')
    build_fountain(mesh, 20.8, 132.5, plaza, radius=1.85, accent='fuchsia')
    # West Gallery Chocolatería & Café Patio (y ∈ [121.7, 124.9], completely clear of x=-25 and y=126!)
    build_pergola(mesh, -20.8, 123.3, plaza, w=5.2, d=3.2, angle=0.0, accent='peach', fairy='amber')
    place_bistro_seat(inst_col, mesh.layout, archetypes, 'wg-bistro-1', 'Chocolatería Galería Bistro 1',
                      -22.4, 122.8, plaza, pi, 'Sit & Drink Hot Chocolate')
    place_bistro_seat(inst_col, mesh.layout, archetypes, 'wg-bistro-2', 'Chocolatería Galería Bistro 2',
                      -20.8, 122.8, plaza, pi, 'Sit & Drink Hot Chocolate')
    place_bistro_seat(inst_col, mesh.layout, archetypes, 'wg-bistro-3', 'Chocolatería Galería Bistro 3',
                      -19.2, 122.8, plaza, pi, 'Sit & Drink Hot Chocolate')
    mesh.layout.add_spot(
        'cafe-gallery-west', 'Chocolatería de la Galería',
        '서쪽 회랑 핫초코 & 츄러스 노천 카페',
        -20.8, 123.3, plaza, 5.2, 'cafe', 'Sip Mexican Hot Chocolate & Churros', True, 'firework_warm',
    )
    # East Gallery Café de las Luces Patio (y ∈ [121.7, 124.9], completely clear of x=+25 and y=126!)
    build_pergola(mesh, 20.8, 123.3, plaza, w=5.2, d=3.2, angle=0.0, accent='aqua', fairy='fuchsia')
    place_bistro_seat(inst_col, mesh.layout, archetypes, 'eg-bistro-1', 'Café de las Luces Bistro 1',
                      19.2, 122.8, plaza, pi, 'Sit & Enjoy Lantern Glow')
    place_bistro_seat(inst_col, mesh.layout, archetypes, 'eg-bistro-2', 'Café de las Luces Bistro 2',
                      20.8, 122.8, plaza, pi, 'Sit & Enjoy Lantern Glow')
    place_bistro_seat(inst_col, mesh.layout, archetypes, 'eg-bistro-3', 'Café de las Luces Bistro 3',
                      22.4, 122.8, plaza, pi, 'Sit & Enjoy Lantern Glow')
    mesh.layout.add_spot(
        'cafe-gallery-east', 'Café de las Luces',
        '동쪽 회랑 별빛 테라스 카페',
        20.8, 123.3, plaza, 5.2, 'cafe', 'Sit & Drink Cinnamon Espresso', True, 'lanterns',
    )

    # Scenic benches & flower gazebos in Lantern Quarter, Galleries & Crown Overlook!
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'lq-west', 'Lantern Quarter Gazebo West', -15.4, 131.5, plaza, -pi / 2)
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'lq-east', 'Lantern Quarter Gazebo East', 15.4, 131.5, plaza, pi / 2)
    place_bench(inst_col, mesh.layout, archetypes, 'lq-s-w', 'Lantern Quarter South Bench West', -12.0, 112.0, plaza, 0.0)
    place_bench(inst_col, mesh.layout, archetypes, 'lq-s-e', 'Lantern Quarter South Bench East', 12.0, 112.0, plaza, 0.0)
    place_bench(inst_col, mesh.layout, archetypes, 'wg-north-b', 'West Gallery Fountain Bench', -20.8, 136.8, plaza, 0.0)
    place_bench(inst_col, mesh.layout, archetypes, 'eg-north-b', 'East Gallery Fountain Bench', 20.8, 136.8, plaza, 0.0)
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'crown-w', 'Crown Overlook Gazebo West', -13.2, 161.4, crest, pi)
    place_bench(inst_col, mesh.layout, archetypes, 'crown-w2', 'Crown Overlook West Lounge', -16.8, 152.4, crest, pi)
    place_bench(inst_col, mesh.layout, archetypes, 'crown-e', 'Crown Overlook Bench East', 6.8, 161.4, crest, pi)
    place_bench(inst_col, mesh.layout, archetypes, 'crown-e2', 'Crown Overlook East Lounge', 16.5, 155.5, crest, pi / 2)

    p = frame(0, 152.07, 0)
    arch(mesh, p, 0, crest + 2.43, 5.68, 3.46, 0.52, 1.30, 'indigo')
    arch(mesh, frame(0, 151.36, 0), 0, crest + 2.45, 5.75, 3.53, 0.14, 0.20, 'neon-gold')
    for i in range(23):
        a = pi * i / 22
        mesh.gem(5.95 * cos(a), 151.192, crest + 2.46 + 3.70 * sin(a), 0.085, 0.085, 0.085,
                 ('peach', 'aqua', 'amber', 'fuchsia')[i % 4], 6, 3)
    mesh.box(0, 151.95, crest + 6.32, 7.62, 0.48, 0.75, 'basalt')
    sign(collection, materials, 'MIRADOR DE LA CORONA', 0, 151.65, crest + 6.16, 0.52, 'cream')
    skull(mesh, 0, 151.80, crest + 7.53, 0.86)


# ==============================================================================
# NEW HERO ENTERABLE LANDMARKS FOR THE 4x COCO WONDERLAND!
# ==============================================================================

def _station_stair_walks(name, stair_overlays, cx, cy, z):
    dx, dy, dz = cx - 122.0, cy - 122.0, z - 2.7
    walks = []
    for stair in stair_overlays:
        landings = stair.get('landings') or ()
        stair_n0 = stair['n0']
        for landing in landings:
            if landing['n0'] < stair_n0:
                walks.append((
                    name,
                    float(landing['x0']) + dx,
                    float(landing['x1']) + dx,
                    float(landing['n0']) + dy,
                    float(landing['n1']) + dy,
                    float(landing['floor']) + dz,
                ))
        walks.append((
            name,
            float(stair['x0']) + dx,
            float(stair['x1']) + dx,
            float(stair['n0']) + dy,
            float(stair['n1']) + dy,
            float(stair['z0']) + dz,
            float(stair['z1']) + dz,
            stair.get('axis', 'y'),
        ))
        for landing in landings:
            if landing['n0'] >= stair_n0:
                walks.append((
                    name,
                    float(landing['x0']) + dx,
                    float(landing['x1']) + dx,
                    float(landing['n0']) + dy,
                    float(landing['n1']) + dy,
                    float(landing['floor']) + dz,
                ))
    return walks


def grand_central_station(
    mesh, collection, inst_col, materials, archetypes,
    cx=122.0, cy=122.0, z=2.7, stair_overlays=(),
):
    """
    Estación Central de los Muertos (inspired directly by Images 5, 6, 7!).
    Cathedral-scale enterable iron & violet-glass vaulted railway hall, overhead golden clock
    footbridge, checkered marble concourse lobby with arched stained-glass windows, warm multi-globe
    station streetlamps, kiosks, benches, dual rail tracks, and active Trolley Boarding Platform!
    Tracks run North-South through x = cx (x ∈ [cx-4.5, cx+4.5]), platforms on West & East sides!
    """
    hw, hd = 20.0, 24.0
    name = 'Estación Central'
    # Main station deck (completely walkable across both platforms, north & south concourse decks,
    # with clean cutouts at the foot of the West & East iron balcony stairways!)
    # West platform & Checkered Lobby (x: cx-20 .. cx-4.0, cutout around x ∈ [cx-17.0, cx-15.2], y ∈ [cy-21.0, cy-13.0])
    deck(mesh, name, cx - hw, cx - 17.0, cy - hd, cy + hd, z, pave=False)
    deck(mesh, name, cx - 15.2, cx - 4.0, cy - hd, cy + hd, z, pave=False)
    deck(mesh, name, cx - 17.0, cx - 15.2, cy - hd, cy - 21.0, z, pave=False)
    deck(mesh, name, cx - 17.0, cx - 15.2, cy - 13.0, cy + hd, z, pave=False)
    # East platform (x: cx+4.0 .. cx+20, cutout around x ∈ [cx+15.2, cx+17.0], y ∈ [cy-14.6, cy-6.6])
    deck(mesh, name, cx + 4.0, cx + 15.2, cy - hd, cy + hd, z, pave=False)
    deck(mesh, name, cx + 17.0, cx + hw, cy - hd, cy + hd, z, pave=False)
    deck(mesh, name, cx + 15.2, cx + 17.0, cy - hd, cy - 14.6, z, pave=False)
    deck(mesh, name, cx + 15.2, cx + 17.0, cy - 6.6, cy + hd, z, pave=False)
    # Track bed (slightly recessed -0.25m, also bridge-crossable at south & north ends + overhead footbridge!)
    deck(mesh, name, cx - 4.2, cx + 4.2, cy - hd, cy - hd + 6.5, z, pave=False)
    deck(mesh, name, cx - 4.2, cx + 4.2, cy + hd - 6.5, cy + hd, z, pave=False)
    # Walkable wrought-iron side balconies (z+4.4 = 7.1, z+8.4 = 11.1) and clock footbridge (z+5.8 = 8.5)
    deck(mesh, name, cx - 19.4, cx - 17.0, cy - 22.0, cy - 4.4, z + 4.4, pave=False)
    deck(mesh, name, cx - 19.4, cx - 17.0, cy + 4.4, cy + 22.0, z + 4.4, pave=False)
    deck(mesh, name, cx + 17.0, cx + 19.4, cy - 22.0, cy - 4.4, z + 4.4, pave=False)
    deck(mesh, name, cx + 17.0, cx + 19.4, cy + 4.4, cy + 22.0, z + 4.4, pave=False)
    deck(mesh, name, cx - 19.4, cx + 19.4, cy - 1.6, cy + 1.6, z + 5.8, pave=False)
    deck(mesh, name, cx - 19.4, cx - 17.0, cy - 22.0, cy + 22.0, z + 8.4, pave=False)
    deck(mesh, name, cx + 17.0, cx + 19.4, cy - 22.0, cy + 22.0, z + 8.4, pave=False)
    # Sloped iron stair flights & landings connecting z=2.7 <-> 7.1 <-> 8.5 <-> 11.1
    mesh.layout.walks.extend(_station_stair_walks(name, stair_overlays, cx, cy, z))
    # Subtle track bed slab underneath
    mesh.box(cx, cy, z - 0.38, 8.6, hd * 2, 0.35, 'basalt')
    # Steel rails running all the way through the station (North-South)
    for tx in (cx - 2.1, cx - 0.5, cx + 0.5, cx + 2.1):
        mesh.box(tx, cy, z - 0.14, 0.12, hd * 2 + 8.0, 0.14, 'gold')
    # Wooden sleepers
    for sy in range(int(cy - hd + 6), int(cy + hd - 6), 2):
        mesh.box(cx, sy, z - 0.21, 5.2, 0.28, 0.08, 'wood-dark')

    # Checkered black-and-white marble floor on West Concourse Lobby (Image 6 bottom!)
    tile = 2.0
    if mesh.inst_col is not None and mesh.archetypes is not None:
        strip_x = cx - hw + 8.0
        for pair in range(11):
            strip_y = cy - hd + 3.0 + pair * (tile * 2.0)
            mesh.spawn(mesh.archetypes.checkered_floor_strip, 'gc_fl', (strip_x, strip_y, z))
    else:
        for ix in range(8):
            for iy in range(22):
                tx = cx - hw + 1.0 + ix * tile
                ty = cy - hd + 2.0 + iy * tile
                mesh.box(tx, ty, z + 0.015, tile - 0.02, tile - 0.02, 0.03,
                         'marble-w' if (ix + iy) % 2 == 0 else 'marble-b')
    # Warm stone platform paving on East side
    paving(mesh, cx + 4.0, cx + hw, cy - hd, cy + hd, z, 2.4)
    # Perimeter guard rails on exposed North/South platform ends (leaving track bay & Pasarela Norte open!)
    rail(mesh, cx - hw + 0.05, cy - hd + 0.05, cx - 4.2, cy - hd + 0.05, z, lamp_color='amber', sparse=True)
    rail(mesh, cx + 4.2, cy - hd + 0.05, cx + hw - 0.05, cy - hd + 0.05, z, lamp_color='amber', sparse=True)
    rail(mesh, cx - hw + 0.05, cy + hd - 0.05, cx - 16.2, cy + hd - 0.05, z, lamp_color='aqua', sparse=True)
    rail(mesh, cx - 11.8, cy + hd - 0.05, cx - 4.2, cy + hd - 0.05, z, lamp_color='aqua', sparse=True)
    rail(mesh, cx + 4.2, cy + hd - 0.05, cx + hw - 0.05, cy + hd - 0.05, z, lamp_color='aqua', sparse=True)
    # Glowing platform safety trims along track edges
    for side in (-1, 1):
        mesh.box(cx + side * 4.12, cy, z + 0.025, 0.24, hd * 2 - 12.0, 0.04, 'neon-gold')

    # Monumental dark wrought-iron & purple-violet glass vaulted cathedral roof (Images 5, 7!)
    vault_h = 12.0
    for i in range(9):
        ry = cy - hd + 2.0 + i * 5.5
        # Side iron columns (outside walkable interior paths)
        for side in (-1, 1):
            col_x = cx + side * (hw - 0.6)
            mesh.box(col_x, ry, z + vault_h / 2, 0.65, 0.65, vault_h, 'iron')
            column_plinth(mesh, col_x, ry, z, 0.65, 0.65, shade='basalt', trim='bronze', height=0.48)
            mesh.box(col_x, ry, z + vault_h, 0.85, 0.85, 0.35, 'gold')
            mesh.layout.block(col_x, ry, z, 0.65, 0.65, vault_h)
            # Instanced support corbels anchoring cantilevered side galleries to each vault column
            for gz in (z + 4.4, z + 8.4):
                place_corbel(mesh, cx + side * (hw - 0.92), ry, gz - 0.12,
                             angle=-side * pi / 2, width=1.4, depth=2.0, height=1.5)
            # Multi-level ornate side galleries / balconies inside the station (Images 5, 7!)
            if i < 8:
                rail_x = cx + side * (hw - 3.0)
                for gz in (z + 4.4, z + 8.4):
                    mesh.box(cx + side * (hw - 1.8), ry + 2.75, gz - 0.12, 2.4, 5.4, 0.24, 'iron')
                    # Open bronze top/bottom/mid rails with vertical balusters and amber light trim
                    if mesh.inst_col is not None and mesh.archetypes is not None:
                        mesh.spawn(
                            mesh.archetypes.station_gallery_rail_bay,
                            'gc_rail',
                            (rail_x, ry + 2.75, gz),
                            rot_z=0.0 if side > 0 else pi,
                        )
                    else:
                        mesh.box(rail_x, ry + 2.75, gz + 0.04, 0.12, 5.4, 0.10, 'bronze')
                        mesh.box(rail_x, ry + 2.75, gz + 0.42, 0.08, 5.4, 0.08, 'iron')
                        mesh.box(rail_x, ry + 2.75, gz + 0.80, 0.12, 5.4, 0.10, 'bronze')
                        for bi in range(5):
                            by = ry + 0.60 + bi * 1.075
                            mesh.box(rail_x, by, gz + 0.42, 0.09, 0.09, 0.78, 'bronze')
                        mesh.box(cx + side * (hw - 2.9), ry + 2.75, gz + 1.02, 0.14, 5.4, 0.10, 'amber')
        # Vaulted iron arch ribs overhead
        arch(mesh, frame(cx, ry, 0), 0, z + vault_h, hw - 0.6, 10.5, 0.45, 0.52, 'iron', segs=14)
        # Luminous purple-violet glass skylight vault panels between ribs!
        if i < 8:
            arch(mesh, frame(cx, ry + 2.75, 0), 0, z + vault_h + 0.35, hw - 0.2, 10.7, 0.12, 5.1, 'glass-violet', segs=12)
    # Dramatic glowing magenta/violet stained-glass rose arches on West & East outer walls (Image 6!)
    # West side opens twin dedicated bays at j==1 (y=114, Avenida de la Estación) & j==3 (y=130, Rampa Ciudad Baja);
    # East side opens central bay at j==2 (y=122, Café de la Estación)!
    for side in (-1, 1):
        wx = cx + side * (hw - 0.22)
        for j in range(5):
            wy = cy - 16.0 + j * 8.0
            is_portal = (side < 0 and j in (1, 3)) or (side > 0 and j == 2)
            if is_portal:
                mesh.box(wx, wy, z + 4.4, 0.45, 6.2, 0.35, 'neon-gold')
                continue
            mesh.box(wx, wy, z + 2.1, 0.42, 6.8, 4.2, 'basalt')
            mesh.layout.block(wx, wy, z, 0.55, 6.8, 4.2)
            # Grounded basalt sill, flanking jamb piers, header lintel, and upper spandrel wall
            mesh.box(wx, wy, z + 4.45, 0.50, 6.8, 0.50, 'basalt')
            for dy in (-2.85, 2.85):
                mesh.box(wx, wy + dy, z + 6.8, 0.42, 1.10, 4.2, 'basalt')
            mesh.box(wx, wy, z + 9.15, 0.50, 6.8, 0.50, 'basalt')
            mesh.box(wx, wy, z + 10.7, 0.42, 6.8, 2.6, 'basalt')
            # Glowing stained glass arch window above
            mesh.box(wx, wy, z + 6.8, 0.28, 4.6, 4.2, ('stain-1', 'stain-2', 'stain-3')[j % 3])
            mesh.box(wx, wy, z + 6.8, 0.36, 0.18, 4.2, 'iron')
            mesh.box(wx, wy, z + 6.8, 0.36, 4.6, 0.18, 'iron')

    # Overhead Golden Clock Pedestrian Bridge spanning the tracks (Images 5 & 7!)
    bz = z + 5.8
    if mesh.inst_col is not None and mesh.archetypes is not None:
        truss_bays = 8
        bay_len = 32.8 / truss_bays
        for bi in range(truss_bays):
            bx = cx - 16.4 + (bi + 0.5) * bay_len
            mesh.spawn(mesh.archetypes.bridge_truss, 'gctr', (bx, cy, bz - 0.52), scale=(bay_len, 2.9, 0.90))
        mesh.spawn(mesh.archetypes.bridge_bracket, 'gcbr', (cx - 19.2, cy, bz - 0.52), rot_z=0.0, scale=(2.8, 2.9, 2.0))
        mesh.spawn(mesh.archetypes.bridge_bracket, 'gcbr', (cx + 19.2, cy, bz - 0.52), rot_z=pi, scale=(2.8, 2.9, 2.0))
    for sy in (-1.55, 1.55):
        rail(mesh, cx - 19.0, cy + sy, cx + 19.0, cy + sy, bz, lamp_color='neon-gold', sparse=True)
    # Iconic Giant Glowing Station Clock suspended from center of bridge (Y-extruded bezel facing -Y)
    clock_sides = 12
    clock_r = 1.55
    clock_angles = [pi / clock_sides + k * 2 * pi / clock_sides for k in range(clock_sides)]
    clock_front = [
        (cx + clock_r * cos(a), cy - 2.07, bz + 0.8 - clock_r * sin(a))
        for a in clock_angles
    ]
    clock_back = [
        (cx + clock_r * cos(a), cy - 1.72, bz + 0.8 - clock_r * sin(a))
        for a in clock_angles
    ]
    mesh.prism(clock_front, clock_back, 'bronze', smooth_sides=True)
    for sx in (-0.72, 0.72):
        mesh.box(cx + sx, cy - 1.65, bz - 0.10, 0.16, 0.24, 0.12, 'bronze')
    mesh.gem(cx, cy - 2.08, bz + 0.8, 1.25, 0.14, 1.25, 'cream', 12, 4)
    mesh.box(cx, cy - 2.25, bz + 1.05, 0.10, 0.08, 0.78, 'eye')
    mesh.box(cx + 0.32, cy - 2.25, bz + 0.8, 0.65, 0.08, 0.10, 'eye')

    # Multi-globe vintage golden station lamps aligned cleanly along kiosk & outer column lines (clear platform!)
    station_lamp_coords = [
        (cx - 13.5, cy - 16.2), (cx - 13.5, cy - 4.2), (cx - 13.5, cy + 4.2), (cx - 13.5, cy + 16.2),
        (cx + 15.6, cy - 16.2), (cx + 15.6, cy - 5.2), (cx + 15.6, cy + 5.2), (cx + 15.6, cy + 16.2),
    ]
    for lx, ly in station_lamp_coords:
        mesh.drum(lx, ly, z + 2.0, 0.16, 0.16, 4.0, 'iron', 8, 0.7)
        column_plinth(mesh, lx, ly, z, 0.32, 0.32, shade='basalt', trim='bronze', height=0.32, round_base=True, sides=8)
        mesh.box(lx, ly, z + 3.9, 1.35, 0.14, 0.14, 'bronze')
        for gx in (-0.55, 0.0, 0.55):
            mesh.gem(lx + gx, ly, z + 4.25, 0.28, 0.28, 0.28, 'cream', 8, 4)
        mesh.layout.circles.append((lx, ly, 0.24, z, z + 4.2))

    # Vintage Ticket Kiosks (Image 7 left!), Station Benches & Concourse Espresso Bistro Corner!
    for sy in (cy - 10.0, cy + 10.0):
        kx = cx - 13.5
        mesh.box(kx, sy, z + 1.35, 3.2, 3.8, 2.7, 'teal')
        mesh.box(kx, sy, z + 2.85, 3.6, 4.2, 0.32, 'bronze')
        mesh.box(kx + 1.62, sy, z + 1.55, 0.08, 2.4, 1.15, 'amber')
        mesh.layout.block(kx, sy, z, 3.2, 3.8, 2.9)
    place_bench(inst_col, mesh.layout, archetypes, 'station-w1', 'Station Platform Bench W1', cx - 8.5, cy - 11.5, z, -pi / 2, 'Sit & Wait for Trolley')
    place_bench(inst_col, mesh.layout, archetypes, 'station-w2', 'Station Platform Bench W2', cx - 8.5, cy + 11.5, z, -pi / 2, 'Sit & Wait for Trolley')
    place_bench(inst_col, mesh.layout, archetypes, 'station-e1', 'Station Platform Bench E1', cx + 10.0, cy - 11.5, z, pi / 2, 'Sit & Wait for Trolley')
    place_bench(inst_col, mesh.layout, archetypes, 'station-e2', 'Station Platform Bench E2', cx + 10.0, cy + 11.5, z, pi / 2, 'Sit & Wait for Trolley')
    place_bistro_seat(inst_col, mesh.layout, archetypes, 'station-bistro-1', 'Concourse Café Bistro 1', cx + 12.2, cy - 3.6, z, pi / 2, 'Sip Espresso Before Boarding')
    place_bistro_seat(inst_col, mesh.layout, archetypes, 'station-bistro-2', 'Concourse Café Bistro 2', cx + 12.2, cy + 3.6, z, pi / 2, 'Sip Espresso Before Boarding')

    # Station Sign mounted cleanly on a dark cornice frieze seated into the west columns and spandrel wall
    mesh.box(cx - hw + 0.06, cy, z + 9.95, 0.70, 11.4, 1.35, 'basalt')
    mesh.box(cx - hw - 0.28, cy, z + 10.62, 0.10, 11.5, 0.12, 'neon-gold')
    mesh.box(cx - hw - 0.28, cy, z + 9.28, 0.10, 11.5, 0.12, 'neon-gold')
    for sy in (-5.5, 0.0, 5.5):
        place_corbel(mesh, cx - hw + 0.28, cy + sy, z + 9.28, angle=-pi / 2, width=0.75, depth=0.50, height=0.80)
    sign(collection, materials, 'ESTACION CENTRAL', cx - hw - 0.32, cy, z + 9.62, 0.85, 'neon-gold', rot_z=-pi / 2)
    mesh.layout.interiors.append((cx - 9.0, cy, z))
    mesh.layout.interiors.append((cx + 9.0, cy, z))
    mesh.layout.entrances.append((cx - hw - 1.2, cy - 8.25, z))
    mesh.layout.add_spot(
        'grand-central-station', 'Estación Central de los Muertos',
        '중앙 기차·트램역 · Grand Central Trolley Hall',
        cx - 7.5, cy, z, 8.5, 'station', 'Ring Departure Bell & Board Trolley', False, 'station_bell',
    )
    place_bench(
        inst_col, mesh.layout, archetypes,
        'station-clock-bridge-bench', 'Estación Central Clock Bridge Bench',
        cx + 4.5, cy + 1.0, z + 5.8, 0.0, 'Sit & Rest', runtime=True,
    )
    mesh.layout.add_spot(
        'spot-station-clock-footbridge', 'Estación Central Clock Footbridge',
        '중앙역 황금 시계 구름다리 · Golden Clock Overpass',
        cx, cy, z + 5.8, 2.6, 'rest', 'Ring the Golden Clock Chime', False, 'crystal_shimmer',
    )
    mesh.layout.add_event(
        'evt-station-clock-footbridge', '중앙역 황금 시계 구름다리',
        '선로 위 황금 시계 구름다리에서 중앙역 대합실과 양쪽 2층 발코니가 한눈에 펼쳐집니다!',
        cx, cy, z + 5.8, 6.5, 'crystal_shimmer', [523.25, 659.25, 783.99, 1046.5],
    )


def supermarket(mesh, collection, inst_col, materials, archetypes, spot_id, label, cx, cy, z, angle=0.0):
    """
    Fully ENTERABLE festive Coco Supermarket (슈퍼마켓)!
    18m wide × 14m deep open hall with glowing SUPERMERCADO marquee, 4 colorful stocked grocery
    aisles (produce, pan de muerto bakery, marigold flowers, spices/drinks), 3 checkout counters,
    shopping carts, and spacious navigable aisles!
    """
    w, d, h = 18.0, 14.0, 5.2
    pt = frame(cx, cy, angle)
    build_hollow_room_shell(
        mesh, cx, cy, z, w, d, h, angle=angle,
        wall_t=0.32, door_w=3.4, door_h=2.7,
        wall_mat='ochre', front_wall_mat='teal', floor_mat='marble-w', ceiling_mat='ivory',
        side_lining_mat='interior-wall', back_lining_mat='interior-wall',
        ceiling_t=0.24, header_pad=0.20, lining_inset=0.5, lining_h_inset=0.3,
        room_name=label, extra_thresh=1.4, add_default_interior=False,
    )
    # Ceiling LED/lantern light bars inside supermarket
    for lu in (-4.8, 0.0, 4.8):
        mesh.box(*pt(lu, 0.0, z + h - 0.28), 0.45, d - 2.8, 0.12, 'cream', angle)
    # Wide storefront display windows
    for side in (-1, 1):
        mesh.box(*pt(side * 5.2, -d / 2 - 0.04, z + 1.8), 4.6, 0.12, 2.2, 'glass-aqua', angle)
    # Festive striped awning & glowing neon roofline + SUPERMERCADO marquee!
    mesh.box(*pt(0, -d / 2 - 0.75, z + 3.15), w - 0.6, 1.5, 0.18, 'coral', angle)
    for cu in (-7.8, -4.6, -2.0, 2.0, 4.6, 7.8):
        place_corbel(mesh, *pt(cu, -d / 2, z + 3.06), angle=angle, width=0.9, depth=1.35, height=0.85)
    mesh.box(*pt(0, -d / 2 - 0.18, z + h + 0.35), w + 0.5, 0.45, 0.85, 'basalt', angle)
    mesh.box(*pt(0, -d / 2 - 0.42, z + h + 0.82), w + 0.6, 0.12, 0.14, 'neon-gold', angle)
    mesh.box(*pt(0, -d / 2 - 0.42, z + h - 0.12), w + 0.6, 0.12, 0.14, 'fuchsia', angle)
    sx, sy, _ = pt(0, -d / 2 - 0.45, 0)
    sign(collection, materials, 'SUPERMERCADO', sx, sy, z + h + 0.18, 0.72, 'neon-gold', rot_z=angle)

    # 3 Stocked Colorful Grocery Gondola Aisles inside (spacious 2.6m walkways between aisles!)
    aisle_goods = [
        ('petal3', 'petal2', 'rose'),   # Marigold & Fruit aisle
        ('ochre', 'sand', 'ivory'),     # Pan de Muerto Bakery aisle
        ('aqua', 'mint', 'violet'),     # Beverages & Sweets aisle
    ]
    for idx, au in enumerate((-5.2, 0.0, 5.2)):
        ax, ay, _ = pt(au, 1.6, z)
        mesh.box(ax, ay, z + 0.95, 1.15, 6.2, 1.85, 'wood-dark', angle)
        mesh.layout.block_obb(ax, ay, 0.62, 3.15, angle, z, z + 2.0)
        c0, c1, c2 = aisle_goods[idx]
        for tier_i, tz in enumerate((0.55, 1.12, 1.68)):
            col = (c0, c1, c2)[tier_i]
            for side in (-1, 1):
                for gy in (-2.2, -0.75, 0.75, 2.2):
                    mesh.box(*pt(au + side * 0.54, 1.6 + gy, z + tz), 0.28, 1.1, 0.34, col, angle)
        # Glowing aisle category sign above
        mesh.box(*pt(au, 1.6, z + 2.35), 1.4, 0.16, 0.42, ('amber', 'peach', 'aqua')[idx], angle)

    # Back wall Fresh Bakery & Cold Chiller Display
    mesh.box(*pt(0, d / 2 - 0.82, z + 1.15), w - 2.4, 0.85, 2.2, 'glass-aqua', angle)
    mesh.layout.block_obb(*pt(0, d / 2 - 0.82, z)[:2], (w - 2.4) / 2, 0.45, angle, z, z + 2.2)

    # 2 Checkout Counters with glowing cash registers near front-left and front-right!
    for side in (-1, 1):
        ck_u, ck_v = side * 5.6, -4.1
        ckx, cky, _ = pt(ck_u, ck_v, z)
        mesh.box(ckx, cky, z + 0.52, 2.4, 1.1, 0.98, 'indigo', angle)
        mesh.box(*pt(ck_u, ck_v, z + 1.04), 2.5, 1.18, 0.08, 'gold', angle)
        mesh.box(*pt(ck_u + side * 0.4, ck_v, z + 1.32), 0.52, 0.45, 0.44, 'screen-glow', angle)
        mesh.layout.block_obb(ckx, cky, 1.25, 0.6, angle, z, z + 1.4)

    # Bench outside storefront
    bx, by, _ = pt(-5.4, -d / 2 - 1.45, z)
    place_bench(inst_col, mesh.layout, archetypes, f'{spot_id}-bench', f'{label} Bench', bx, by, z, angle)

    ix, iy, _ = pt(0, -2.5, z)
    mesh.layout.interiors.append((ix, iy, z))
    mesh.layout.add_spot(
        spot_id, label, '코코 마켓 · 빵·과일·메리골드 슈퍼마켓',
        ix, iy, z, 6.2, 'supermarket', 'Sample Pan de Muerto & Ring Checkout', False, 'supermarket_chime',
    )


def meeting_center(mesh, collection, materials, spot_id, label, cx, cy, z,
                   angle=0.0, big=True):
    """
    Fully ENTERABLE Meeting & Conference Center (회의실 · Casa del Consejo / Sala Mirador)!
    Features grand arched entrance, long mahogany conference table, sit-able conference chairs
    all around the table (multiplayer friends can sit & talk over voice chat!), illuminated
    presentation screen (interactive slide switching!), whiteboard, and coffee bar!
    """
    w = 18.0 if big else 13.0
    d = 13.5 if big else 10.5
    h = 5.0
    pt = frame(cx, cy, angle)
    build_hollow_room_shell(
        mesh, cx, cy, z, w, d, h, angle=angle,
        wall_t=0.32, door_w=3.0, door_h=2.7,
        wall_mat='indigo', floor_mat='wood-floor', ceiling_mat='wood-dark',
        side_lining_mat='interior-wall', back_lining_mat='interior-wall',
        floor_z=0.088, floor_t=0.04, floor_inset=0.52,
        ceiling_t=0.24, header_pad=0.20, lining_inset=0.5, lining_h_inset=0.3,
        room_name=label, extra_thresh=1.35, add_default_interior=False,
    )
    # Plush carpet & tall glowing arched glass windows
    mesh.box(*pt(0, 0.4, z + 0.140), w - 3.6, d - 3.4, 0.02, 'carpet', angle)
    for side in (-1, 1):
        mesh.box(*pt(side * (w / 2 + 0.04), 0, z + 2.5), 0.10, d * 0.58, 2.6, 'glass-violet', angle)
        mesh.box(*pt(side * (w / 2 - 0.36), 0, z + 2.5), 0.06, d * 0.56, 2.5, 'glass-aqua', angle)

    # Roof cornice, dome & glowing Coco fairy lights + SALA DE REUNIONES marquee!
    mesh.box(*pt(0, 0, z + h + 0.18), w + 0.6, d + 0.6, 0.34, 'wine', angle)
    mesh.box(*pt(0, -d / 2 - 0.32, z + h + 0.22), w + 0.7, 0.12, 0.14, 'aqua', angle)
    mesh.box(*pt(0, d / 2 + 0.32, z + h + 0.22), w + 0.7, 0.12, 0.14, 'fuchsia', angle)
    mesh.drum(*pt(0, 0, z + h + 1.15), 2.8, 2.8, 1.5, 'gold', 10, 0.85)
    mesh.gem(*pt(0, 0, z + h + 2.45), 2.4, 2.4, 1.4, 'teal', 10, 4)
    sx, sy, _ = pt(0, -d / 2 - 0.38, 0)
    sign(collection, materials, 'SALA DE REUNIONES', sx, sy, z + h - 0.45, 0.56, 'aqua', rot_z=angle)

    # Interior Hanging Chandeliers
    for cu in ((-3.5, 3.5) if big else (0.0,)):
        mesh.box(*pt(cu, 0.6, z + h - 0.435), 0.08, 0.08, 0.63, 'iron', angle)
        mesh.drum(*pt(cu, 0.6, z + h - 0.85), 0.65, 0.65, 0.28, 'amber', 8)
        mesh.hoop(*pt(cu, 0.6, z + h - 0.85), 0.78, 0.08, 0.08, 'neon-gold', 12)

    # Long Mahogany Conference Table right in the heart of the room!
    tw, td = (6.6, 2.1) if big else (4.8, 1.8)
    tx, ty, _ = pt(0, 0.6, z)
    mesh.box(tx, ty, z + 0.78, tw, td, 0.12, 'wood-dark', angle)
    mesh.box(tx, ty, z + 0.85, tw - 0.3, td - 0.3, 0.03, 'gold', angle)
    for leg_u in (-tw * 0.34, tw * 0.34):
        mesh.box(*pt(leg_u, 0.6, z + 0.38), 0.35, td * 0.68, 0.76, 'iron', angle)
    mesh.layout.block_obb(tx, ty, tw / 2, td / 2, angle, z, z + 0.9)

    # Conference Chairs around the table (and register sit-able meeting seats!)
    chair_us = (-2.2, 0.0, 2.2) if big else (-1.4, 1.4)
    for ci, cu in enumerate(chair_us):
        for side_v in (-1, 1):
            cv = 0.6 + side_v * (td / 2 + 0.55)
            ch_x, ch_y, _ = pt(cu, cv, z)
            # Chair geometry
            mesh.box(ch_x, ch_y, z + 0.45, 0.58, 0.54, 0.08, 'rose', angle)
            mesh.box(*pt(cu, cv + side_v * 0.24, z + 0.78), 0.58, 0.08, 0.62, 'rose', angle)
            mesh.box(ch_x, ch_y, z + 0.22, 0.12, 0.12, 0.44, 'iron', angle)
            # Register sit-able conference seat facing the table & presentation screen!
            look_angle = angle if side_v > 0 else angle + pi
            mesh.layout.add_bench(
                f'{spot_id}-seat-{ci}-{1 if side_v > 0 else 0}',
                f'{label} Seat', ch_x, ch_y, z, facing_yaw(look_angle), 'Sit at Conference Table',
            )

    # Giant Glowing Presentation Screen on back wall (interactive in Three.js!)
    mesh.box(*pt(0, d / 2 - 0.46, z + 2.55), 5.6, 0.14, 2.7, 'basalt', angle)
    mesh.box(*pt(0, d / 2 - 0.54, z + 2.55), 5.2, 0.06, 2.4, 'screen-glow', angle)
    # Whiteboard on left interior wall + Coffee refreshment station on right interior wall!
    mesh.box(*pt(-w / 2 + 0.46, 0.6, z + 2.1), 0.10, 3.6, 1.6, 'whiteboard', angle)
    mesh.box(*pt(w / 2 - 0.95, 0.6, z + 0.48), 0.75, 3.2, 0.92, 'wood-dark', angle)
    mesh.box(*pt(w / 2 - 0.95, 0.6, z + 1.15), 0.48, 0.52, 0.42, 'bronze', angle)
    mesh.layout.block_obb(*pt(w / 2 - 0.95, 0.6, z)[:2], 0.42, 1.65, angle, z, z + 1.4)

    ix, iy, _ = pt(0, -2.8, z)
    mesh.layout.interiors.append((ix, iy, z))
    mesh.layout.add_spot(
        spot_id, label, '코코 컨퍼런스 회의실 · Conference Table & Slides',
        ix, iy, z, 6.2, 'meeting', 'Switch Presentation Slide & Ring Bell', False, 'meeting_slide',
    )


def bespoke_cafe(mesh, collection, inst_col, materials, archetypes, spot_id, label, cx, cy, z,
                 angle=0.0, accent='coral'):
    """
    Fully ENTERABLE signature Coco Café with warm espresso bar, pastry vitrine, cozy indoor seats,
    glowing CAFÉ marquee, pergola patio, and outdoor sit-able café benches!
    """
    w, d, h = 9.2, 7.6, 4.4
    pt = frame(cx, cy, angle)
    build_hollow_room_shell(
        mesh, cx, cy, z, w, d, h, angle=angle,
        wall_t=0.28, door_w=2.3, door_h=2.5,
        wall_mat=accent, floor_mat='wood-floor', ceiling_mat='wood-dark',
        side_lining_mat='interior-warm', back_lining_mat='interior-warm',
        floor_z=0.088, floor_t=0.04, floor_inset=0.48,
        ceiling_z=h - 0.12, ceiling_t=0.22, header_pad=0.20, lining_inset=0.4, lining_h_inset=0.3,
        room_name=label, extra_thresh=1.25,
    )
    for side in (-1, 1):
        mesh.box(*pt(side * 2.8, -d / 2 - 0.04, z + 1.7), 1.9, 0.10, 1.8, 'amber', angle)
    # Festive striped awning & fairy-light roof
    mesh.box(*pt(0, -d / 2 - 0.85, z + 2.85), w - 0.4, 1.7, 0.14, 'ochre', angle)
    for cu in (-4.1, -1.5, 1.5, 4.1):
        place_corbel(mesh, *pt(cu, -d / 2, z + 2.78), angle=angle, width=0.85, depth=1.50, height=0.75)
    mesh.box(*pt(0, 0, z + h + 0.15), w + 0.5, d + 0.5, 0.30, 'wine', angle)
    mesh.box(*pt(0, -d / 2 - 0.28, z + h + 0.18), w + 0.6, 0.10, 0.12, 'neon-gold', angle)
    mesh.box(*pt(0, d / 2 + 0.28, z + h + 0.18), w + 0.6, 0.10, 0.12, 'fuchsia', angle)
    sx, sy, _ = pt(0, -d / 2 - 0.32, 0)
    sign(collection, materials, 'CAFE', sx, sy, z + h - 0.55, 0.65, 'cream', rot_z=angle)
    # Interior Espresso Counter & Pastries at back wall
    mesh.box(*pt(0, d / 2 - 1.05, z + 0.52), w - 2.2, 0.85, 0.98, 'wood-dark', angle)
    mesh.box(*pt(0, d / 2 - 1.05, z + 1.04), w - 2.1, 0.92, 0.08, 'marble-w', angle)
    mesh.box(*pt(-1.6, d / 2 - 1.05, z + 1.32), 0.72, 0.48, 0.48, 'bronze', angle)
    mesh.box(*pt(1.2, d / 2 - 1.05, z + 1.24), 1.4, 0.55, 0.34, 'glass-aqua', angle)
    mesh.layout.block_obb(*pt(0, d / 2 - 1.05, z)[:2], (w - 2.2) / 2, 0.48, angle, z, z + 1.4)
    # Hanging warm café pendant lights
    for lu in (-2.2, 0.0, 2.2):
        mesh.box(*pt(lu, 0.2, z + h - 0.46), 0.06, 0.06, 0.68, 'iron', angle)
        mesh.drum(*pt(lu, 0.2, z + h - 0.9), 0.24, 0.24, 0.28, 'amber', 6, 1.15)
    # Glowing fairy-light outdoor terrace pergola & flower planters flanking every café!
    px_p, py_p, _ = pt(0.0, -d / 2 - 2.45, z)
    build_pergola(mesh, px_p, py_p, z, w=8.2, d=3.6, angle=angle, accent='neon-gold', fairy='amber')
    for side in (-1, 1):
        flx, fly, _ = pt(side * 3.9, -d / 2 - 0.55, z)
        build_planter(mesh, flx, fly, z, angle, 1.15)
    # Sit-able indoor café seats & cozy outdoor patio bistro sets!
    b1x, b1y, _ = pt(-2.8, -0.4, z)
    place_bench(inst_col, mesh.layout, archetypes, f'{spot_id}-in', f'{label} Indoor Seat',
                b1x, b1y, z, angle - pi / 2, 'Sit & Drink Café de Olla')
    b1bx, b1by, _ = pt(2.8, -0.4, z)
    place_bistro_seat(inst_col, mesh.layout, archetypes, f'{spot_id}-in2', f'{label} Window Bistro',
                      b1bx, b1by, z, angle + pi / 2, 'Sit & Sip Café de Olla')
    b2x, b2y, _ = pt(-2.6, -d / 2 - 2.05, z)
    place_bistro_seat(inst_col, mesh.layout, archetypes, f'{spot_id}-patio1', f'{label} Patio Bistro West',
                      b2x, b2y, z, angle, 'Sit at Café Terrace')
    b3x, b3y, _ = pt(2.6, -d / 2 - 2.05, z)
    place_bistro_seat(inst_col, mesh.layout, archetypes, f'{spot_id}-patio2', f'{label} Patio Bistro East',
                      b3x, b3y, z, angle, 'Sit at Café Terrace')

    ix, iy, _ = pt(0, -0.8, z)
    mesh.layout.interiors.append((ix, iy, z))
    mesh.layout.add_spot(
        spot_id, label, '코코 감성 카페 · Café de Olla & Pan de Muerto',
        ix, iy, z, 5.5, 'cafe', 'Sit & Drink Café de Olla', True, 'firework_warm',
    )


def candlelit_panteon(mesh, collection, inst_col, materials, archetypes, cx=0.0, cy=326.0, z=11.7):
    """
    Gran Panteón de las Velas & Baroque Mausoleum (inspired directly by Image 0!).
    Hundreds of glowing golden candles & marigold flower shrines lining the grand stone terrace
    leading into a soaring ENTERABLE Baroque Mausoleum bathed in golden candlelight!
    """
    # Wide candlelit cemetery plaza terrace with complete perimeter guard rails
    # Inset walkable bounds by 0.02 m so perimeter samples stay strictly inside the Draco-quantized visual slab
    mesh.layout.walks.append(('Gran Panteón de las Velas', cx - 25.98, cx + 25.98, cy - 29.98, cy + 15.98, z))
    slab(mesh, cx - 26.0, cx + 26.0, cy - 30.0, cy + 16.0, z, pave=True)
    deck_rails(
        mesh, cx - 26.0, cx + 26.0, cy - 30.0, cy + 16.0, z,
        openings={
            'south': [(cx - 2.7, cx + 2.7)],
            'west': [(cy - 4.3, cy + 0.3)],
            'east': [(cy - 4.4, cy + 0.4)],
        },
        lamp_color='amber', sparse=True,
    )
    aqueduct(mesh, cx - 24, cy - 10, cx + 24, cy - 10, z - 0.5, -20, 6.0, 6, ('basalt', 'bronze', 'stone'), glow_trim='amber')

    # Sea of golden candles, miniature glowing family shrines & marigolds flanking the central avenue (Image 0!)
    for side in (-1, 1):
        for row in range(6):
            ry = cy - 26.0 + row * 4.6
            # Candle border right along the central glowing stone aisle
            for k in range(3):
                candle(mesh, cx + side * (3.6 + k * 0.45), ry + k * 0.9, z, RNG.uniform(0.22, 0.52), 0.075)
            # Family altar graves & glowing candles spreading outward across the terrace
            for col in range(3):
                gx = cx + side * (7.5 + col * 5.6 + RNG.uniform(-0.6, 0.6))
                gy = ry + RNG.uniform(-0.8, 0.8)
                mesh.box(gx, gy, z + 0.35, 2.2, 1.5, 0.70, 'slate')
                mesh.box(gx, gy + 0.52, z + 1.05, 1.3, 0.35, 0.95, 'stone')
                mesh.box(gx, gy + 0.32, z + 1.05, 0.7, 0.08, 0.55, 'amber')
                flowers(mesh, gx, gy - 0.2, z + 0.72, 0.45, 12)
                for c2 in (-0.65, 0.0, 0.65):
                    candle(mesh, gx + c2, gy - 0.45, z + 0.72, RNG.uniform(0.20, 0.44), 0.065)
                mesh.layout.block(gx, gy, z, 2.25, 1.55, 1.6)

    # Grand ENTERABLE Baroque Mausoleum Cathedral (Image 0 centerpiece!)
    mx, my, mz = cx, cy + 7.5, z
    mw, md, mh = 12.0, 10.5, 9.5
    build_hollow_room_shell(
        mesh, mx, my, mz, mw, md, 6.8,
        wall_t=0.45, door_w=2.8, door_h=3.6,
        wall_mat='plaster', floor_mat='marble-w', ceiling_mat='stone',
        floor_t=0.06, floor_inset=0.2, ceiling_z=6.4, ceiling_t=0.28, header_pad=0.20,
        room_name='Mausoleo de las Velas', collision_h=mh, extra_thresh=1.5,
    )
    # Flanking Baroque columns & glowing arched candle niches (Image 0!)
    for side in (-1, 1):
        for col_u in (2.2, 4.6):
            mesh.drum(mx + side * col_u, my - md / 2 - 0.25, mz + 3.1, 0.38, 0.38, 6.2, 'ivory', 8)
            column_plinth(mesh, mx + side * col_u, my - md / 2 - 0.25, mz, 0.76, 0.76, shade='stone', trim='gold', height=0.52)
            mesh.layout.circles.append((mx + side * col_u, my - md / 2 - 0.25, 0.38, mz, mz + 6.2))
            mesh.box(mx + side * 3.4, my - md / 2 - 0.08, mz + 2.2, 1.1, 0.18, 1.7, 'amber')
            mesh.box(mx + side * 3.4, my - md / 2 - 0.08, mz + 4.8, 1.1, 0.18, 1.5, 'amber')
    # Ornate arched entrance & grand glowing Baroque crown dome!
    arch(mesh, frame(mx, my - md / 2 - 0.12, 0), 0, mz + 2.4, 1.55, 1.55, 0.36, 0.42, 'neon-gold', segs=12)
    mesh.box(mx, my, mz + 7.2, mw + 0.8, md + 0.8, 0.65, 'gold')
    mesh.box(mx, my - md / 2 + 0.5, mz + 9.4, 5.4, 3.6, 3.8, 'ivory')
    mesh.gem(mx, my - md / 2 - 1.2, mz + 9.5, 1.3, 0.35, 1.5, 'candle', 10, 4)
    mesh.drum(mx, my, mz + 9.0, 4.4, 4.4, 2.8, 'stone', 12, 0.88)
    mesh.gem(mx, my, mz + 11.8, 4.0, 4.0, 2.8, 'wine', 12, 5)
    mesh.gem(mx, my, mz + 15.0, 0.45, 0.45, 1.2, 'neon-gold', 8, 4)
    # Interior glowing candle sanctuary altar
    mesh.box(mx, my + 2.8, mz + 0.55, 4.6, 1.4, 1.1, 'wine')
    for ci in range(7):
        candle(mesh, mx + (ci - 3) * 0.65, my + 2.5, mz + 1.12, RNG.uniform(0.32, 0.58), 0.075)
    mesh.box(mx, my, mz + 6.02, 0.10, 0.10, 0.78, 'iron')
    mesh.drum(mx, my, mz + 5.5, 0.85, 0.85, 0.35, 'candle', 10)
    sign(collection, materials, 'SANTUARIO DE LAS VELAS', mx, my - md / 2 - 0.42, mz + 7.1, 0.48, 'candle')

    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'panteon-w', 'Candlelit Sanctuary Gazebo West', cx - 5.2, cy - 4.0, z, -pi / 2)
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'panteon-e', 'Candlelit Sanctuary Gazebo East', cx + 5.2, cy - 4.0, z, pi / 2)
    # Enterable Candlelit Sanctuary Tea & Coffee House (Café de las Velas) on West Wing!
    bespoke_cafe(mesh, collection, inst_col, materials, archetypes,
                 'cafe-velas', 'Café de las Velas · 촛불 성소 카페', cx - 17.2, cy + 9.2, z, angle=0.0, accent='wine')
    # Tranquil Candlelit Rest Garden & Benches on East Wing!
    build_fountain(mesh, cx + 17.5, cy + 7.5, z, radius=2.1, accent='amber')
    place_bench(inst_col, mesh.layout, archetypes, 'panteon-garden-1', 'Sanctuary Reflection Bench 1', cx + 13.5, cy + 7.5, z, -pi / 2)
    place_bench(inst_col, mesh.layout, archetypes, 'panteon-garden-2', 'Sanctuary Reflection Bench 2', cx + 21.5, cy + 7.5, z, pi / 2)
    place_bench(inst_col, mesh.layout, archetypes, 'panteon-garden-3', 'Sanctuary Reflection Bench 3', cx + 17.5, cy + 12.2, z, 0.0)

    mesh.layout.add_spot(
        'candlelit-shrine', 'Santuario de las Velas',
        '촛불 성소 & 마우솔레움 · Remember Me Sanctuary',
        mx, my - 1.0, mz, 7.5, 'shrine', 'Light a Remembrance Candle', False, 'shrine_lanterns',
    )


def cenote_cave(mesh, cx=-82.0, cy=165.0, z=5.4):
    """Enterable glowing turquoise-violet Cenote Crystal Cave with 4-way open crystal portals!"""
    deck(mesh, 'Cenote Crystal Cave', cx - 10.0, cx + 10.0, cy - 11.0, cy + 11.0, z, pave=True)
    deck_rails(
        mesh, cx - 10.0, cx + 10.0, cy - 11.0, cy + 11.0, z,
        openings={
            'south': [(cx - 2.2, cx + 2.2)],
            'north': [(cx - 2.4, cx + 2.4)],
            'west': [(cy - 2.2, cy + 2.2)],
            'east': [(cy - 2.2, cy + 2.2)],
        },
        lamp_color='aqua', sparse=True,
    )
    # Organic cavernous rock arches flanking North & South + elevated central vault leaving open West/East portals!
    for ry in (cy - 9.2, cy - 6.0, cy + 6.0, cy + 9.2):
        arch(mesh, frame(cx, ry, 0), 0, z, 9.2, 7.8, 1.35, 3.2, 'basalt', segs=10)
    # Raised central lantern vault overhead spanning cleanly across West/East openings (spring at z+4.2!)
    for ry in (cy - 1.8, cy + 1.8):
        arch(mesh, frame(cx, ry, 0), 0, z + 4.2, 9.2, 4.6, 1.15, 3.4, 'basalt', segs=10)
        arch(mesh, frame(cx, ry, 0), 0, z + 4.1, 8.9, 4.4, 0.14, 0.22, 'aqua', segs=10)
    # Grounded vault piers flanking West/East portals (clear of y in [cy-2.2, cy+2.2]) + springer header beams
    for side in (-1, 1):
        px = cx + side * 9.775
        mesh.box(px, cy, z + 3.98, 1.15, 7.6, 0.44, 'basalt')
        for py in (cy - 3.4, cy + 3.4):
            place_arch_column(mesh, px, py, z, 1.15, 1.15, 3.76, 'basalt', name='cvp')
    # Glowing crystal portal archways framing West & East side entrances
    for side in (-1, 1):
        arch(mesh, frame(cx + side * 9.5, cy, pi / 2), 0, z, 3.6, 4.2, 0.48, 0.9, 'slate', segs=10)
        arch(mesh, frame(cx + side * 9.5, cy, pi / 2), 0, z, 3.45, 4.05, 0.12, 0.22, 'aqua', segs=10)
    # Glowing turquoise & violet stalagmite crystals in the 4 cave corners (clear of all 4 portals!)
    for side in (-1, 1):
        for dy, col in ((-8.2, 'aqua'), (-4.6, 'violet'), (4.6, 'violet'), (8.2, 'aqua')):
            cy2 = cy + dy
            cx2 = cx + side * 7.6
            mesh.drum(cx2, cy2, z + 1.6, 0.70, 0.70, 3.2, col, 6, 0.15)
            mesh.drum(cx2 - side * 0.45, cy2 + (0.45 if dy < 0 else -0.45), z + 0.9, 0.40, 0.40, 1.8, 'fuchsia', 6, 0.15)
            mesh.layout.circles.append((cx2, cy2, 0.85, z, z + 3.2))
    mesh.layout.add_spot(
        'cenote-cave', 'Cenote Crystal Cave',
        '발광 수정 세노테 동굴 · Gruta del Cenote',
        cx, cy, z, 7.2, 'cave', 'Resonate the Cenote Crystals', False, 'crystal_shimmer',
    )


def marigold_tunnel(mesh, cx=56.0, cy=120.0, z=5.4):
    """Glowing arched Marigold Lantern Vault Tunnel + open North Portal Plaza connecting East Gallery & Promenades!"""
    deck(mesh, 'Marigold Vault Tunnel', cx - 4.2, cx + 4.2, cy - 12.0, cy + 12.0, z, pave=True)
    # Open North Portal Plaza (y = 132..146) so Acceso Túnel & Sendero de los Arcos connect cleanly outside tunnel walls!
    deck(mesh, 'Marigold Vault Tunnel', cx - 4.2, cx + 4.2, cy + 12.0, cy + 26.0, z, pave=True)
    deck_rails(
        mesh, cx - 4.2, cx + 4.2, cy + 12.0, cy + 26.0, z,
        openings={
            'south': [(cx - 4.2, cx + 4.2)],
            'west': [(cy + 19.7, cy + 24.3)],
            'north': [(cx - 2.2, cx + 2.2)],
        },
        lamp_color='amber',
    )
    for i in range(7):
        ry = cy - 10.5 + i * 3.5
        arch(mesh, frame(cx, ry, 0), 0, z, 4.0, 4.4, 0.55, 3.3, 'wine', segs=10)
        arch(mesh, frame(cx, ry, 0), 0, z + 0.05, 3.92, 4.32, 0.10, 0.18, 'neon-gold', segs=10)
        for side in (-1, 1):
            lantern(mesh, cx + side * 3.5, ry, z + 2.1, 'amber' if i % 2 == 0 else 'peach', 0.75)
    mesh.layout.add_spot(
        'marigold-tunnel', 'Marigold Vault Tunnel',
        '메리골드 아치 터널 · Túnel de Cempasúchil',
        cx, cy, z, 6.2, 'tunnel', 'Echo Through the Lantern Vault', False, 'tunnel_glow',
    )


def fiesta_concert_stage(mesh, collection, inst_col, materials, archetypes, cx=118.0, cy=388.0, z=11.7):
    """Grand North-East Fiesta Musical Stage & Dancing Plaza!"""
    slab(mesh, cx - 22.0, cx + 22.0, cy - 20.0, cy + 20.0, z, pave=True)
    for x0, x1, y0, y1 in (
        (cx - 22.0, cx + 22.0, cy - 20.0, cy + 8.7),
        (cx - 22.0, cx + 22.0, cy + 10.9, cy + 20.0),
        (cx - 22.0, cx - 10.8, cy + 8.7, cy + 10.9),
        (cx + 10.8, cx + 22.0, cy + 8.7, cy + 10.9),
    ):
        mesh.layout.walks.append(('Plaza de la Música', x0, x1, y0, y1, z))
    deck_rails(
        mesh, cx - 22.0, cx + 22.0, cy - 20.0, cy + 20.0, z,
        openings={
            'south': [(cx - 22.0, cx - 10.0)],
            'east': [(cy - 14.4, cy - 9.6), (cy + 5.6, cy + 10.4)],
        },
        lamp_color='fuchsia', sparse=True,
    )
    # Raised illuminated concert stage (walkable deck at z + 1.1 with symmetric side stairs)
    stage_z = z + 1.1
    mesh.box(cx, cy + 12.5, z + 0.55, 16.0, 8.0, 1.1, 'wine')
    mesh.box(cx, cy + 8.5, z + 1.12, 16.2, 0.25, 0.14, 'neon-gold')
    arch(mesh, frame(cx, cy + 13.0, 0), 0, stage_z, 7.6, 6.8, 0.85, 3.8, 'indigo', segs=14)
    arch(mesh, frame(cx, cy + 11.1, 0), 0, stage_z, 7.6, 6.8, 0.16, 0.22, 'fuchsia', segs=14)
    arch(mesh, frame(cx, cy + 11.1, 0), 0, stage_z, 6.9, 6.1, 0.14, 0.20, 'aqua', segs=14)
    mesh.layout.walks.append(('Plaza de la Música', cx - 8.0, cx + 8.0, cy + 8.5, cy + 16.5, stage_z))
    # Collision bounds along stage base perimeter (below stage_z) and rear stage arch pillars/backdrop
    mesh.layout.block(cx, cy + 12.5, z, 16.0, 8.0, 1.05)
    for side in (-1, 1):
        mesh.layout.block(cx + side * 8.025, cy + 13.0, stage_z, 0.85, 3.8, 4.5)
        place_pier_plinth(mesh, cx + side * 8.025, cy + 13.0, stage_z, 0.86, 3.20, height=0.50, shade='wine')
    mesh.layout.block(cx, cy + 16.35, stage_z, 16.0, 0.30, 1.2)
    # Visible rear guardrail along the 1.1m stage drop-off and side edge rails clear of the stairways
    rail(mesh, cx - 7.85, cy + 16.35, cx + 7.85, cy + 16.35, stage_z, lamp_color='fuchsia', sparse=True)
    for side in (-1, 1):
        rail(mesh, cx + side * 7.85, cy + 15.05, cx + side * 7.85, cy + 16.35, stage_z, lamp_color='fuchsia', sparse=True)
    # Symmetric side stairways connecting Plaza de la Música (z) to stage top (stage_z)
    stairway(mesh, 'Plaza de la Música', cx - 10.8, cx - 8.0, cy + 8.7, cy + 10.9, z, stage_z, 'x')
    stairway(mesh, 'Plaza de la Música', cx + 8.0, cx + 10.8, cy + 8.7, cy + 10.9, stage_z, z, 'x')
    for ry in (cy + 8.7, cy + 10.9):
        rail(mesh, cx - 10.8, ry, cx - 8.0, ry, z, stage_z, 'fuchsia', sparse=True)
        rail(mesh, cx + 10.8, ry, cx + 8.0, ry, z, stage_z, 'fuchsia', sparse=True)
    # Slim dark-iron backing bar & end brackets mounted directly onto the stage arch extrados
    mesh.box(cx, cy + 11.12, z + 8.58, 7.2, 0.22, 0.68, 'iron')
    for side in (-1, 1):
        mesh.box(cx + side * 3.35, cy + 11.16, z + 8.16, 0.14, 0.18, 0.34, 'iron')
    sign(collection, materials, 'FIESTA DE LA MUSICA', cx, cy + 11.0, z + 8.36, 0.65, 'neon-gold')
    # Grounded criss-crossing bunting spans anchored to stage arch piers, cantina pergola NW roof corner, and east gazebo crown
    bunting(mesh, cx + 7.0, cy + 11.15, cx - 16.8, cy - 9.6, z + 5.0, 0.38, end_z=z + 3.32)
    bunting(mesh, cx - 7.2, cy + 11.15, cx + 14.38, cy - 12.5, z + 4.8, 0.30, end_z=z + 3.22)
    for bx in (-11.0, -3.5, 3.5, 11.0):
        place_bench(inst_col, mesh.layout, archetypes, f'fiesta-b-{int(bx+20)}', 'Fiesta Concert Bench',
                    cx + bx, cy - 4.0, z, pi, 'Sit & Watch Concert')
    # Fiesta Glowing Fountain & Cantina Café Pergola Terrace!
    build_fountain(mesh, cx, cy - 12.8, z, radius=2.3, accent='fuchsia')
    build_pergola(mesh, cx - 13.2, cy - 12.2, z, w=7.2, d=5.2, angle=0.0, accent='neon-gold', fairy='fuchsia')
    for bi, bu in enumerate((-15.5, -13.2, -10.9)):
        place_bistro_seat(inst_col, mesh.layout, archetypes, f'fiesta-bistro-{bi}', f'Cantina de la Música Bistro {bi+1}',
                          cx + bu, cy - 12.6, z, pi, 'Sit & Enjoy Fiesta Music')
    place_gazebo_bench(inst_col, mesh.layout, archetypes, 'fiesta-gazebo-e', 'Fiesta Music Gazebo East',
                       cx + 14.5, cy - 12.5, z, pi / 2, 'Sit & Listen to Mariachi')
    mesh.layout.add_spot(
        'cafe-cantina-musica', 'Cantina & Café de la Música',
        '피에스타 음악당 노천 카페 · Live Music Café Patio',
        cx - 13.2, cy - 12.2, z, 5.5, 'cafe', 'Sit & Toast to the Mariachi Band', True, 'concert_finale',
    )
    mesh.layout.add_spot(
        'fiesta-concert', 'Plaza de la Música',
        '피에스타 야외 음악당 · Live Mariachi Stage',
        cx, cy + 12.5, stage_z, 8.5, 'concert', 'Encore Mariachi Finale & Fireworks', False, 'concert_finale',
    )
