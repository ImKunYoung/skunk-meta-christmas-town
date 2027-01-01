"""Core geometry primitives, Coco material palette, layout registry, and instanced archetypes."""
import random
from math import atan2, cos, pi, sin, sqrt
from pathlib import Path

import bpy

SCENE = 'Coco · Ciudad de los Muertos'
RNG = random.Random()
PBR_TEXTURES_DIR = Path(__file__).resolve().parent.parent / 'public' / 'assets' / 'textures'
PBR_UV_SCALE_METERS = 2.0

PBR_TEXTURE_SETS = ('plaster', 'masonry', 'paving', 'wood', 'metal', 'fabric')
SMOOTH_CREASE_ANGLE_RAD = (45.0 * pi / 180.0) + 1e-3

# Decoded mean (roughness_g, metalness_b) of public/assets/textures/<set>/orm.webp
PBR_ORM_MEANS = {
    'plaster': (0.9836, 1.0),
    'masonry': (0.9001, 1.0),
    'paving': (0.8779, 1.0),
    'wood': (0.8838, 1.0),
    'metal': (0.9474, 0.9394),
    'fabric': (0.9769, 1.0),
}

PALETTE_PBR_SET = {
    'basalt': 'masonry',
    'slate': 'masonry',
    'stone': 'masonry',
    'terracotta': 'masonry',
    'pave1': 'paving',
    'pave2': 'paving',
    'pave3': 'paving',
    'pave4': 'paving',
    'cobble-warm': 'paving',
    'cobble-gold': 'paving',
    'wood-floor': 'wood',
    'wood-dark': 'wood',
    'carpet': 'fabric',
    'interior-wall': 'plaster',
    'interior-warm': 'plaster',
    'interior-teal': 'plaster',
    'interior-rose': 'plaster',
    'plaster': 'plaster',
    'sand': 'plaster',
    'rose': 'plaster',
    'coral': 'plaster',
    'pink': 'plaster',
    'magenta': 'plaster',
    'wine': 'plaster',
    'indigo': 'plaster',
    'blue': 'plaster',
    'cyan': 'plaster',
    'teal': 'plaster',
    'jade': 'plaster',
    'mint': 'plaster',
    'ochre': 'plaster',
    'lilac': 'plaster',
    'ivory': 'plaster',
    'bone': 'plaster',
    'iron': 'metal',
    'verdigris': 'metal',
    'gold': 'metal',
    'bronze': 'metal',
}

# Rich Pixar Coco inspired palette: (hex_srgb, optional emission_strength, optional roughness, optional metallic)
# Quantized roughness bands (6 tiers across previously-defaulting entries):
#   0.18: reflective dark glass (navy) & twilight water (abyss)
#   0.42: satin lacquered alebrijes (al-*)
#   0.58: waxy organic foliage & marigold petals (leaf, eye, petal0..5)
#   0.72: burnished cobblestone paving (pave1..4, cobble-warm, cobble-gold)
#   0.84: matte painted stucco & plaster facades/interiors
#   0.88: rough carved stone & terracotta masonry (basalt, slate, stone, terracotta)
PALETTE = {
    'basalt': (0x281f42, 0.0, 0.88),
    'slate': (0x453864, 0.0, 0.88),
    'stone': (0x64517c, 0.0, 0.88),
    'pave1': (0x5d496e, 0.0, 0.72),
    'pave2': (0x4d4167, 0.0, 0.72),
    'pave3': (0x745877, 0.0, 0.72),
    'pave4': (0x513e61, 0.0, 0.72),
    'cobble-warm': (0x7e5a72, 0.0, 0.72),
    'cobble-gold': (0x926862, 0.0, 0.72),
    'marble-w': (0xf2e4d6, 0.0, 0.36),
    'marble-b': (0x231b3b, 0.0, 0.36),
    'wood-floor': (0x6c4032, 0.0, 0.62),
    'wood-dark': (0x442524, 0.0, 0.58),
    'carpet': (0x992c5c, 0.0, 0.88),
    'interior-wall': (0xf4c89e, 0.0, 0.84),
    'interior-warm': (0xe89c78, 0.0, 0.84),
    'interior-teal': (0x5ea6a8, 0.0, 0.84),
    'interior-rose': (0xd87598, 0.0, 0.84),
    'plaster': (0xffbe74, 0.0, 0.84),
    'sand': (0xed9468, 0.0, 0.84),
    'terracotta': (0xd65b3c, 0.0, 0.88),
    'rose': (0xd13c78, 0.0, 0.84),
    'coral': (0xeb4e58, 0.0, 0.84),
    'pink': (0xda3ca6, 0.0, 0.84),
    'magenta': (0xc72898, 0.0, 0.84),
    'wine': (0x8c2966, 0.0, 0.84),
    'indigo': (0x4b40a8, 0.0, 0.84),
    'blue': (0x2d6fd1, 0.0, 0.84),
    'cyan': (0x2c9ec4, 0.0, 0.84),
    'teal': (0x1f8a8e, 0.0, 0.84),
    'jade': (0x289c72, 0.0, 0.84),
    'mint': (0x62d4b0, 0.0, 0.84),
    'ochre': (0xe37f38, 0.0, 0.84),
    'lilac': (0xa36ed8, 0.0, 0.84),
    'navy': (0x1c1638, 0.0, 0.18),
    'iron': (0x1f3346, 0.0, 0.48, 0.85),
    'verdigris': (0x2d6c78, 0.0, 0.55, 0.75),
    'gold': (0xf0a958, 0.24, 0.42, 0.95),
    'bronze': (0xa2594a, 0.0, 0.52, 0.85),
    'ivory': (0xffe0b4, 0.0, 0.84),
    'bone': (0xfff0cc, 0.0, 0.84),
    'eye': (0x241836, 0.0, 0.58),
    'leaf': (0x1f6850, 0.0, 0.58),
    # Signature Coco glowing lights — calibrated 3-tier emissives:
    #   Tier 1 (focal pinpoints > 1.6 bloom threshold): candle
    #   Tier 2 (architectural trim & lanterns near threshold): neon-gold, amber, fuchsia, neon-red, orchid, aqua
    #   Tier 3 (broad glowing surfaces < 1.6 threshold): cream, peach, violet, screen-glow
    'amber': (0xffc14d, 1.7, 0.3),
    'cream': (0xffe8ad, 1.35, 0.3),
    'peach': (0xff7854, 1.3, 0.3),
    'orchid': (0xff5ae8, 1.6, 0.3),
    'fuchsia': (0xff2cb8, 1.7, 0.3),
    'aqua': (0x45fff4, 1.55, 0.3),
    'violet': (0xa082ff, 1.25, 0.3),
    'candle': (0xffd86b, 2.6, 0.25),
    'neon-gold': (0xffba2e, 1.75, 0.25),
    'neon-red': (0xff3c5f, 1.65, 0.25),
    'glass-violet': (0x8462ff, 0.85, 0.22),
    'glass-aqua': (0x45dbe8, 0.72, 0.22),
    'stain-1': (0xff6ed9, 1.55, 0.25),
    'stain-2': (0x4cf4ff, 1.55, 0.25),
    'stain-3': (0xffcb47, 1.65, 0.25),
    'screen-glow': (0xd2f5ff, 1.2, 0.2),
    'whiteboard': (0xf5f0ff, 0.35, 0.3),
    'petal0': (0xd4420a, 0.68, 0.58),
    'petal1': (0xf7660a, 0.78, 0.58),
    'petal2': (0xff8614, 0.88, 0.58),
    'petal3': (0xffa61d, 0.98, 0.58),
    'petal4': (0xffc83d, 1.12, 0.58),
    'petal5': (0xe34c0c, 0.74, 0.58),
    'abyss': (0x140e36, 0.14, 0.18),
    'al-lime': (0xc8f435, 0.45, 0.42),
    'al-jade': (0x52cc5c, 0.32, 0.42),
    'al-cyan': (0x24f0f0, 0.62, 0.42),
    'al-pink': (0xff48c4, 0.56, 0.42),
    'al-indigo': (0x5248c2, 0.26, 0.42),
    'al-gold': (0xffcf4d, 0.46, 0.42),
}

PETALS = ('petal0', 'petal1', 'petal1', 'petal2', 'petal2', 'petal3', 'petal4', 'petal5')
FACADES = (
    'rose', 'coral', 'pink', 'magenta', 'wine', 'indigo', 'blue',
    'cyan', 'teal', 'jade', 'mint', 'ochre', 'terracotta', 'sand', 'lilac',
)
WINDOWS = ('amber', 'amber', 'cream', 'cream', 'peach', 'orchid', 'aqua', 'violet', 'navy')
FAIRY_LIGHTS = ('fuchsia', 'neon-gold', 'aqua', 'peach', 'orchid', 'neon-red', 'violet')
FLOORS = ('pave1', 'pave2', 'pave3', 'pave4', 'cobble-warm')

SPAWNS = [[x, y] for y in (3, 0.9, -1.25, -3.4, 5.1, 7.2, 9.3, 11.4) for x in (0, -2, 2)]

LOWER_WALKS = [
    ('Marigold Bridge', -4.2, 4.2, -8, 37.5, 0),
    ('Arrival Gate', -9.5, 9.5, 37, 50, 0),
    ('Arrival Gate', -6.5, 6.5, 50, 56, 0, 0.9, 'y'),
    ('Lantern Street', -6.5, 6.5, 56, 69, 0.9),
    ('Plaza of Memories', -15, 15, 68, 92, 0.9),
    ('Plaza of Memories', -7, 7, 91.5, 95.5, 0.9),
    ('West Passage', -19, -14.5, 73, 87, 0.9),
    ('East Passage', 14.5, 19, 73, 87, 0.9),
    ('West Stair', -25, -19, 77, 83, 2.775, 0.975, 'x'),
    ('East Stair', 19, 25, 77, 83, 0.975, 2.775, 'x'),
    ('West Lookout', -36, -25, 75.5, 84.5, 2.7),
    ('East Lookout', 25, 36, 75.5, 84.5, 2.7),
    ('Belfry Walk', -31, -27, 84, 99, 2.7),
    ('Belfry Walk', 27, 31, 84, 99, 2.7),
    ('Belfry Walk', -27, 27, 96, 100, 2.7),
]
UPPER_WALKS = [
    ('Terrace Stair', -31, -27, 99, 111, 2.7, 5.4, 'y'),
    ('Terrace Stair', 27, 31, 99, 111, 2.7, 5.4, 'y'),
    ('Lantern Quarter', -32, 32, 111, 125, 5.4),
    ('Lantern Quarter', -17, 17, 125, 142, 5.4),
    ('West Gallery', -41, -17, 121, 138, 5.4),
    ('East Gallery', 17, 41, 121, 138, 5.4),
    ('Sky Stair', -6, 6, 142, 151, 5.4, 8.1, 'y'),
    ('Crown Overlook', -19, 19, 151, 163, 8.1),
]

BRIDGE_LAMPS = (-6, 1, 8, 15, 22, 29, 36)
# Perimeter-mounted lamps along Lantern Quarter, Galleries & Crown Overlook (never mid-walkway!)
UPPER_LAMPS = (
    (16.4, 111.55, 5.4), (16.4, 125.6, 5.4), (16.4, 137.4, 5.4),
    (40.45, 121.55, 5.4), (40.45, 137.45, 5.4), (18.4, 162.4, 8.1),
)
ALEBRIJE = (9.2, 84.85, 1.43)
UPPER_STALLS = ((8.1, 123.6, 'pink'), (10.4, 133.8, 'teal'), (33.7, 125.65, 'indigo'))
LOWER_CITY = -3.6
GATE_BRANCH = (9.5, 18.5, 45.55, 48.55)
CROWN_BRANCH = (10.4, 14, 163, 188.4)
FLIGHT_WIDTH, FLIGHT_GAP, LANDING = 2.3, 0.24, 2.2
SWITCH_WIDTH = 2 * FLIGHT_WIDTH + FLIGHT_GAP
HILL_STAIR = 11
HILL_RISE, HILL_RUN = 5.4, 6.4


def _is_fullbright_emissive(shade):
    spec = PALETTE.get(shade)
    return bool(spec and len(spec) > 1 and spec[1] >= 1.0)


def rgb(hex_color):
    def linear(c):
        c /= 255.0
        return c / 12.92 if c < 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return tuple(linear((hex_color >> n) & 255) for n in (16, 8, 0)) + (1.0,)


def _load_pbr_image(set_name, channel, colorspace):
    key = f'CocoPBR_{set_name}_{channel}'
    existing = bpy.data.images.get(key)
    if existing is not None:
        return existing
    img_path = PBR_TEXTURES_DIR / set_name / f'{channel}.webp'
    if img_path.exists() and hasattr(bpy.data.images, 'load'):
        img = bpy.data.images.load(str(img_path), check_existing=True)
        img.name = key
    else:
        img = bpy.data.images.new(key, width=4, height=4)
        img.filepath = str(img_path)
    if hasattr(img, 'colorspace_settings') and img.colorspace_settings is not None:
        img.colorspace_settings.name = colorspace
    return img


def _bind_pbr_texture_set(mat, shader, col, roughness, pbr_set, metallic=0.0):
    tree = mat.node_tree
    nodes = tree.nodes
    links = tree.links

    albedo_node = nodes.new('ShaderNodeTexImage')
    albedo_node.image = _load_pbr_image(pbr_set, 'albedo', 'sRGB')
    mix_node = nodes.new('ShaderNodeMix')
    mix_node.data_type = 'RGBA'
    mix_node.blend_type = 'MULTIPLY'
    mix_node.inputs['Factor'].default_value = 1.0
    mix_node.inputs['A'].default_value = col
    links.new(albedo_node.outputs['Color'], mix_node.inputs['B'])
    links.new(mix_node.outputs['Result'], shader.inputs['Base Color'])

    normal_tex = nodes.new('ShaderNodeTexImage')
    normal_tex.image = _load_pbr_image(pbr_set, 'normal', 'Non-Color')
    normal_map = nodes.new('ShaderNodeNormalMap')
    normal_map.inputs['Strength'].default_value = 0.75 if pbr_set in ('masonry', 'paving') else 0.55
    links.new(normal_tex.outputs['Color'], normal_map.inputs['Color'])
    links.new(normal_map.outputs['Normal'], shader.inputs['Normal'])

    orm_tex = nodes.new('ShaderNodeTexImage')
    orm_tex.image = _load_pbr_image(pbr_set, 'orm', 'Non-Color')
    sep = nodes.new('ShaderNodeSeparateColor')
    links.new(orm_tex.outputs['Color'], sep.inputs['Color'])

    rough_mean, metal_mean = PBR_ORM_MEANS.get(pbr_set, (1.0, 1.0))
    rough_mul = nodes.new('ShaderNodeMath')
    rough_mul.operation = 'MULTIPLY'
    rough_mul.inputs[1].default_value = min(1.0, roughness / rough_mean) if rough_mean > 0.0 else roughness
    links.new(sep.outputs['Green'], rough_mul.inputs[0])
    links.new(rough_mul.outputs['Value'], shader.inputs['Roughness'])
    if pbr_set == 'metal':
        base_metal = metallic if metallic > 0.0 else 1.0
        metal_mul = nodes.new('ShaderNodeMath')
        metal_mul.operation = 'MULTIPLY'
        metal_mul.inputs[1].default_value = min(1.0, base_metal / metal_mean) if metal_mean > 0.0 else base_metal
        links.new(sep.outputs['Blue'], metal_mul.inputs[0])
        links.new(metal_mul.outputs['Value'], shader.inputs['Metallic'])
    else:
        shader.inputs['Metallic'].default_value = metallic

    # Expose shared PBR set identifier in glTF material.extras.pbrSet
    mat['pbrSet'] = pbr_set


def make_materials():
    materials = {}
    for name, spec in PALETTE.items():
        hex_color = spec[0]
        emission = spec[1] if len(spec) > 1 else 0.0
        roughness = spec[2] if len(spec) > 2 else 0.80
        metallic = spec[3] if len(spec) > 3 else 0.0
        mat = bpy.data.materials.get('Coco | ' + name) or bpy.data.materials.new('Coco | ' + name)
        col = rgb(hex_color)
        mat.diffuse_color = col
        shader = next(node for node in mat.node_tree.nodes if node.type == 'BSDF_PRINCIPLED')
        shader.inputs['Base Color'].default_value = col
        shader.inputs['Roughness'].default_value = roughness
        shader.inputs['Metallic'].default_value = metallic
        pbr_set = PALETTE_PBR_SET.get(name)
        if pbr_set is not None:
            _bind_pbr_texture_set(mat, shader, col, roughness, pbr_set, metallic)
        if emission > 0:
            shader.inputs['Emission Color'].default_value = col
            shader.inputs['Emission Strength'].default_value = emission
        else:
            shader.inputs['Emission Strength'].default_value = 0.0
        materials[name] = mat
    return materials


class Layout:
    """Stores all walkable surfaces, obstacles, enterable rooms, benches, events, transit, and NPCs."""

    def __init__(self):
        self.walks = list(LOWER_WALKS) + list(UPPER_WALKS)
        self.quads = []
        self.boxes = []
        self.obbs = []
        self.circles = [(0, 80.2, 3.35, 0.9, 5.9), (*ALEBRIJE, 0.9, 6.9)]
        self.entrances = []
        self.interiors = []
        self.benches = []
        self.spots = []
        self.events = []
        self.npcs = []
        self.speakers = []
        self.fountains = []
        self.transit = {'trolley': None, 'cablecars': []}
        self.alebrijes = []
        self.meetingScreens = []
        self.overlays = []
        self.gothicModules = []
        self.wizardingModules = []

    def block(self, x, y, z, width, depth, height):
        self.boxes.append((x - width / 2, x + width / 2, y - depth / 2, y + depth / 2, z, z + height))

    def block_obb(self, cx, cy, half_w, half_d, angle, bottom, top):
        c, s = cos(angle), sin(angle)
        # If nearly axis-aligned, use cheaper AABB
        if abs(s) < 1e-4:
            self.boxes.append((cx - half_w, cx + half_w, cy - half_d, cy + half_d, bottom, top))
        elif abs(c) < 1e-4:
            self.boxes.append((cx - half_d, cx + half_d, cy - half_w, cy + half_w, bottom, top))
        else:
            self.obbs.append((cx, cy, half_w, half_d, c, s, bottom, top))

    def add_quad(self, name, a, b, c, d, h0, h1=None):
        if h1 is None:
            h1 = h0
        self.quads.append((name, a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1], h0, h1))

    def add_enterable_room(self, name, cx, cy, z, w, d, h, angle, wall_t=0.28, door_w=1.64,
                           door_front=True, door_back=False, extra_thresh=0.95, add_default_interior=True):
        """Registers walkable interior + threshold AND 4-wall hollow collision with open doorway."""
        pt = frame(cx, cy, angle)
        c, s = cos(angle), sin(angle)
        inner_hw = w / 2 - wall_t * 0.5
        inner_hd = d / 2 - wall_t * 0.5
        # Walkable floor covers interior + threshold projecting outside the front (and optional back) door
        front_ext = -d / 2 - extra_thresh if door_front else -inner_hd
        back_ext = d / 2 + extra_thresh if door_back else inner_hd
        # Use axis-aligned walk if orthogonal, else quad
        if abs(s) < 1e-4 or abs(c) < 1e-4:
            corners = [pt(-inner_hw, front_ext, z), pt(inner_hw, front_ext, z),
                       pt(inner_hw, back_ext, z), pt(-inner_hw, back_ext, z)]
            xs = [p[0] for p in corners]
            ys = [p[1] for p in corners]
            self.walks.append((name, min(xs), max(xs), min(ys), max(ys), z))
        else:
            p0 = pt(-inner_hw, front_ext, z)
            p1 = pt(inner_hw, front_ext, z)
            p2 = pt(inner_hw, back_ext, z)
            p3 = pt(-inner_hw, back_ext, z)
            self.add_quad(name, p0, p1, p2, p3, z, z)

        # Left and right solid side walls
        for side in (-1, 1):
            wx, wy, _ = pt(side * (w / 2 - wall_t / 2), 0, z)
            self.block_obb(wx, wy, wall_t / 2, d / 2, angle, z, z + h)

        def _block_end_wall(v, has_door):
            if has_door:
                seg = max(0.22, (w - door_w) / 2)
                for side in (-1, 1):
                    u = side * (door_w / 2 + seg / 2)
                    wx, wy, _ = pt(u, v, z)
                    self.block_obb(wx, wy, seg / 2, wall_t / 2, angle, z, z + h)
            else:
                wx, wy, _ = pt(0, v, z)
                self.block_obb(wx, wy, w / 2, wall_t / 2, angle, z, z + h)

        # Front and back walls (split around doorway when open)
        _block_end_wall(-d / 2 + wall_t / 2, door_front)
        if door_front:
            ex, ey, _ = pt(0, -d / 2 - 0.78, z)
            self.entrances.append((ex, ey, z))
        _block_end_wall(d / 2 - wall_t / 2, door_back)

        # Interior reachable verification point slightly inside center
        if add_default_interior:
            ix, iy, _ = pt(0, -0.15, z)
            self.interiors.append((ix, iy, z))

    def add_bench(self, bench_id, name, x, y, z, yaw, seat_label='Sit & Rest', runtime=False):
        rec = {
            'id': bench_id,
            'name': name,
            'x': round(x, 3),
            'north': round(y, 3),
            'floor': round(z, 4 if runtime else 3),
            'yaw': round(yaw, 4),
            'label': seat_label,
        }
        if runtime:
            rec['runtime'] = True
        self.benches.append(rec)

    def add_spot(self, spot_id, name, subtitle, x, y, z, radius, kind, action, sit=False, event='festive'):
        self.spots.append({
            'id': spot_id,
            'name': name,
            'subtitle': subtitle,
            'x': round(x, 3),
            'north': round(y, 3),
            'floor': round(z, 4),
            'radius': round(radius, 2),
            'kind': kind,
            'action': action,
            'sit': sit,
            'event': event,
        })

    def add_event(self, event_id, title, detail, x, y, z, radius, effect, notes=None):
        rec = {
            'id': event_id,
            'title': title,
            'detail': detail,
            'x': round(x, 3),
            'north': round(y, 3),
            'floor': round(z, 3),
            'radius': round(radius, 2),
            'effect': effect,
        }
        if notes:
            rec['notes'] = notes
        self.events.append(rec)

    def add_npc(self, npc_id, name, role, color, hat, prop, path, floor, speed=1.35, sound=None):
        rec = {
            'id': npc_id,
            'name': name,
            'role': role,
            'color': color,
            'hat': hat,
            'prop': prop,
            'path': [[round(p[0], 4), round(p[1], 4), round(p[2], 6)] for p in path],
            'floor': round(floor, 4),
            'speed': round(speed, 2),
        }
        if sound:
            rec['sound'] = sound
        self.npcs.append(rec)

    def add_speaker(self, speaker_id, name, theme, x, y, z, radius=7.0, ref_dist=1.5, volume=1.0):
        """Invisible spatial park audio emitter (zero visible geometry in Blender or Three.js)."""
        self.speakers.append({
            'id': speaker_id,
            'name': name,
            'theme': theme,
            'x': round(x, 2),
            'north': round(y, 2),
            'floor': round(z, 2),
            'radius': round(radius, 1),
            'refDist': round(ref_dist, 1),
            'volume': round(volume, 2),
        })

    def add_fountain(self, x, y, z, radius=2.4, color='aqua'):
        self.fountains.append({
            'x': round(x, 2),
            'north': round(y, 2),
            'floor': round(z, 2),
            'radius': round(radius, 2),
            'color': color,
        })


class Mesh:
    """Fast pure-Python Blender mesh builder supporting multi-material faces."""

    def __init__(self, name, layout=None, inst_col=None, archetypes=None):
        self.name = name
        self.layout = layout
        self.inst_col = inst_col
        self.archetypes = archetypes
        self.verts = []
        self.faces = []
        self.shades = []
        self.smooth = []

    def spawn(self, datablock, prefix, loc, rot_z=0.0, scale=(1.0, 1.0, 1.0)):
        idx = self.archetypes.next_id()
        return spawn_instance(self.inst_col, datablock, f'{prefix}{idx}', loc, rot_z, scale)

    def add(self, points, faces, shade, smooth=False):
        i = len(self.verts)
        self.verts.extend(points)
        self.faces.extend(tuple(i + j for j in f) for f in faces)
        self.shades.extend([shade] * len(faces))
        if isinstance(smooth, (list, tuple)):
            self.smooth.extend(bool(s) for s in smooth)
        else:
            self.smooth.extend([bool(smooth)] * len(faces))

    def prism(self, lower, upper, shade, smooth_sides=False):
        n = len(lower)
        faces = [tuple(range(n - 1, -1, -1)), tuple(range(n, n * 2))] + [
            (i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n)
        ]
        smooth = [False, False] + [bool(smooth_sides)] * n if smooth_sides else False
        self.add(lower + upper, faces, shade, smooth=smooth)

    def box(self, x, y, z, w, d, h, shade, angle=0):
        c, s = cos(angle), sin(angle)
        points = [
            (x + a * c - b * s, y + a * s + b * c, z - h / 2)
            for a, b in [(-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2)]
        ]
        self.prism(points, [(a, b, z + h / 2) for a, b, _ in points], shade)

    def ring(self, x, y, z, rx, ry, sides, angle=0):
        return [
            (x + rx * cos(angle + i * 2 * pi / sides), y + ry * sin(angle + i * 2 * pi / sides), z)
            for i in range(sides)
        ]

    def drum(self, x, y, z, rx, ry, h, shade, sides=10, taper=1):
        self.prism(
            self.ring(x, y, z - h / 2, rx, ry, sides, pi / sides),
            self.ring(x, y, z + h / 2, rx * taper, ry * taper, sides, pi / sides),
            shade,
            smooth_sides=(sides >= 8 and not _is_fullbright_emissive(shade)),
        )

    def hoop(self, x, y, z, radius, width, height, shade, sides=20):
        points = []
        for dz, r in [
            (-height / 2, radius - width), (-height / 2, radius),
            (height / 2, radius - width), (height / 2, radius),
        ]:
            points.extend(self.ring(x, y, z + dz, r, r, sides, pi / sides))
        faces = []
        smooth = []
        smooth_cyl = sides >= 8 and not _is_fullbright_emissive(shade)
        for i in range(sides):
            j = (i + 1) % sides
            faces.extend([
                (i, j, j + sides, i + sides),
                (i + 2 * sides, i + 3 * sides, j + 3 * sides, j + 2 * sides),
                (i + sides, j + sides, j + 3 * sides, i + 3 * sides),
                (j, i, i + 2 * sides, j + 2 * sides),
            ])
            smooth.extend([False, False, smooth_cyl, smooth_cyl])
        self.add(points, faces, shade, smooth=smooth)

    def gem(self, x, y, z, rx, ry, rz, shade, sides=8, rings=4):
        points = [(x, y, z - rz)]
        for i in range(1, rings):
            p = -pi / 2 + i * pi / rings
            points.extend(self.ring(x, y, z + rz * sin(p), rx * cos(p), ry * cos(p), sides))
        points.append((x, y, z + rz))
        faces = []
        for i in range(sides):
            j = (i + 1) % sides
            faces.extend([
                (0, 1 + j, 1 + i),
                (len(points) - 1, len(points) - 1 - sides + i, len(points) - 1 - sides + j),
            ])
            for r in range(rings - 2):
                a = 1 + r * sides
                faces.append((a + i, a + j, a + j + sides, a + i + sides))
        self.add(points, faces, shade, smooth=(sides >= 8 and rings >= 4))

    def quad_tube(self, verts, shade, smooth_sides=None):
        faces = [(0, 1, 2, 3)]
        smooth = [False]
        for i in range(0, len(verts) - 4, 4):
            for j in range(4):
                k = (j + 1) % 4
                faces.append((i + j, i + 4 + j, i + 4 + k, i + k))
                smooth.append(bool(smooth_sides and j in smooth_sides))
        last = len(verts) - 4
        faces.append((last + 3, last + 2, last + 1, last))
        smooth.append(False)
        self.add(verts, faces, shade, smooth=smooth if smooth_sides else False)

    def sloped_beam(self, a, b, half_w, z_bot, height, shade, lateral_offset=0.0):
        dx, dy = b[0] - a[0], b[1] - a[1]
        hl = max(1e-4, sqrt(dx * dx + dy * dy))
        nx, ny = -dy / hl, dx / hl
        lo_off = lateral_offset - half_w
        hi_off = lateral_offset + half_w
        lo = [
            (a[0] + nx * hi_off, a[1] + ny * hi_off, a[2] + z_bot),
            (a[0] + nx * lo_off, a[1] + ny * lo_off, a[2] + z_bot),
            (b[0] + nx * lo_off, b[1] + ny * lo_off, b[2] + z_bot),
            (b[0] + nx * hi_off, b[1] + ny * hi_off, b[2] + z_bot),
        ]
        hi = [(p[0], p[1], p[2] + height) for p in lo]
        self.prism(lo, hi, shade)

    def strip(self, point, bottom, top, depth, shade, smooth_sides=None):
        points = [
            point(px, side * depth / 2, pz)
            for (x_bot, z_bot), (x_top, z_top) in zip(bottom, top)
            for side, px, pz in [
                (-1, x_bot, z_bot),
                (-1, x_top, z_top),
                (1, x_top, z_top),
                (1, x_bot, z_bot),
            ]
        ]
        self.quad_tube(points, shade, smooth_sides=smooth_sides)

    def _assign_box_projected_uvs(self, data, uv_scale=PBR_UV_SCALE_METERS, generate_ao_uv=True):
        if not self.faces or not self.verts:
            return
        inv_scale = 1.0 / max(1e-4, float(uv_scale))
        uv0_layer = data.uv_layers.new(name='UVMap')
        uv0_data = uv0_layer.data
        uv1_data = data.uv_layers.new(name='UVMap_AO').data if generate_ao_uv else None

        xs = [v[0] for v in self.verts]
        ys = [v[1] for v in self.verts]
        zs = [v[2] for v in self.verts]
        min_x, max_x = min(xs), max(xs)
        min_y, max_y = min(ys), max(ys)
        min_z, max_z = min(zs), max(zs)
        span_x = max(1e-4, max_x - min_x)
        span_y = max(1e-4, max_y - min_y)
        span_z = max(1e-4, max_z - min_z)

        loop_idx = 0
        for face in self.faces:
            n_verts = len(face)
            if n_verts >= 3:
                p0 = self.verts[face[0]]
                p1 = self.verts[face[1]]
                p2 = self.verts[face[2]]
                ax, ay, az = p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]
                bx, by, bz = p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]
                nx = abs(ay * bz - az * by)
                ny = abs(az * bx - ax * bz)
                nz = abs(ax * by - ay * bx)
            else:
                nx, ny, nz = 0.0, 0.0, 1.0

            if nz >= nx and nz >= ny:
                axis = 2
            elif nx >= ny:
                axis = 0
            else:
                axis = 1

            for vi in face:
                vx, vy, vz = self.verts[vi]
                if axis == 2:
                    u0, v0 = vx * inv_scale, vy * inv_scale
                    u1, v1 = (vx - min_x) / span_x, (vy - min_y) / span_y
                elif axis == 0:
                    u0, v0 = vy * inv_scale, vz * inv_scale
                    u1, v1 = (vy - min_y) / span_y, (vz - min_z) / span_z
                else:
                    u0, v0 = vx * inv_scale, vz * inv_scale
                    u1, v1 = (vx - min_x) / span_x, (vz - min_z) / span_z
                uv0_data[loop_idx].uv = (u0, v0)
                if uv1_data is not None:
                    uv1_data[loop_idx].uv = (u1, v1)
                loop_idx += 1

    def to_datablock(self, materials, uv_scale=PBR_UV_SCALE_METERS, generate_ao_uv=True):
        data = bpy.data.meshes.new(self.name)
        data.from_pydata(self.verts, [], self.faces)
        if data.validate():
            raise RuntimeError(f'Invalid generated mesh: {self.name}')
        if any(self.smooth) and hasattr(data.polygons, 'foreach_set'):
            data.polygons.foreach_set('use_smooth', self.smooth)
            try:
                import bmesh
            except ImportError:
                bmesh = None
            if bmesh is not None:
                bm = bmesh.new()
                bm.from_mesh(data)
                for edge in bm.edges:
                    if (
                        len(edge.link_faces) == 2
                        and edge.link_faces[0].smooth
                        and edge.link_faces[1].smooth
                    ):
                        edge.smooth = edge.calc_face_angle(0.0) <= SMOOTH_CREASE_ANGLE_RAD
                    else:
                        edge.smooth = False
                bm.to_mesh(data)
                bm.free()
        slots = {}
        for shade in dict.fromkeys(self.shades):
            slots[shade] = len(data.materials)
            data.materials.append(materials[shade])
        data.polygons.foreach_set('material_index', [slots[s] for s in self.shades])
        self._assign_box_projected_uvs(data, uv_scale=uv_scale, generate_ao_uv=generate_ao_uv)
        data.update()
        return data

    def finish(self, collection, materials):
        if not self.verts:
            return None
        data = self.to_datablock(materials)
        obj = bpy.data.objects.new(self.name, data)
        collection.objects.link(obj)
        return obj


def spawn_instance(collection, datablock, name, loc, rot_z=0.0, scale=(1.0, 1.0, 1.0)):
    obj = bpy.data.objects.new(name, datablock)
    obj.location = loc
    obj.rotation_euler = (0.0, 0.0, rot_z)
    obj.scale = scale
    collection.objects.link(obj)
    return obj


def frame(x, y, angle):
    c, s = cos(angle), sin(angle)
    return lambda u, v, z: (x + u * c - v * s, y + u * s + v * c, z)


ARCH_COLUMN_PLINTH_SCALE = 1.22


def place_arch_column(mesh, x, y, z, width, depth, height, shade, name='ac', angle=0.0, collide=True):
    """Spawns an instanced ArchCol_<shade> column (or box fallback) and registers its plinth collider."""
    use_inst = (
        mesh.inst_col is not None
        and mesh.archetypes is not None
        and shade in mesh.archetypes.arch_columns
    )
    if use_inst:
        mesh.spawn(mesh.archetypes.arch_columns[shade], name, (x, y, z), rot_z=angle, scale=(width, depth, height))
    else:
        mesh.box(x, y, z + height * 0.5, width, depth, height, shade, angle)
    if collide and mesh.layout is not None:
        plinth_scale = ARCH_COLUMN_PLINTH_SCALE if use_inst else 1.0
        mesh.layout.block_obb(
            x,
            y,
            width * plinth_scale * 0.5,
            depth * plinth_scale * 0.5,
            angle,
            z,
            z + height,
        )


def arch(mesh, point, x, spring, rx, rz, width, depth, shade, segs=16, base=None, collide=True):
    angles = [pi - i * pi / segs for i in range(segs + 1)]
    inner = [(x + rx * cos(t), spring + rz * sin(t)) for t in angles]
    outer = [(x + (rx + width) * cos(t), spring + (rz + width) * sin(t)) for t in angles]
    mesh.strip(
        point,
        inner,
        outer,
        depth,
        shade,
        smooth_sides=None if _is_fullbright_emissive(shade) else (1, 3),
    )
    if base is not None and spring > base + 0.05:
        p0 = point(0.0, 0.0, 0.0)
        p1 = point(1.0, 0.0, 0.0)
        angle = atan2(p1[1] - p0[1], p1[0] - p0[0])
        leg_h = spring - base
        for side in (-1, 1):
            u = x + side * (rx + width * 0.5)
            lx, ly, lz = point(u, 0.0, base)
            place_arch_column(mesh, lx, ly, lz, width, depth, leg_h, shade, name='ac', angle=angle, collide=collide)


def fairy_strip(mesh, x0, y0, z0, x1, y1, z1, color='fuchsia', spacing=0.95, bulb_r=0.075):
    """Coco signature glowing bulb string along eaves, bridges, and roofs."""
    dist = sqrt((x1 - x0) ** 2 + (y1 - y0) ** 2 + (z1 - z0) ** 2)
    count = max(2, round(dist / spacing))
    for i in range(count + 1):
        t = i / count
        x = x0 + (x1 - x0) * t
        y = y0 + (y1 - y0) * t
        z = z0 + (z1 - z0) * t
        mesh.box(x, y, z, bulb_r * 2, bulb_r * 2, bulb_r * 2, color)


def column_plinth(mesh, x, y, z, w, d=None, angle=0.0, shade='basalt', trim='bronze',
                  height=0.28, collar=True, round_base=False, sides=8):
    """Grounded stepped column/pier base plinth with optimizer-safe >=0.07m dimensions."""
    d = w if d is None else d
    step = max(0.08, min(0.22, min(w, d) * 0.25))
    h_base = max(0.12, height * 0.65)
    h_col = max(0.08, height - h_base)
    if round_base:
        mesh.drum(x, y, z + h_base * 0.5, w * 0.5 + step, d * 0.5 + step, h_base, shade, sides)
        if collar:
            mesh.drum(x, y, z + h_base + h_col * 0.5,
                      w * 0.5 + step * 0.5, d * 0.5 + step * 0.5, h_col, trim, sides)
    else:
        mesh.box(x, y, z + h_base * 0.5, w + 2.0 * step, d + 2.0 * step, h_base, shade, angle)
        if collar:
            mesh.box(x, y, z + h_base + h_col * 0.5, w + step, d + step, h_col, trim, angle)


def _add_corbel_parts(mesh, x, y, z, angle=0.0, width=1.0, depth=1.0, height=1.0,
                      body='iron', accent='bronze'):
    """Architectural knee-brace corbel bracket with top bearing flange, wall backplate, and sloped brace.
    Local origin (0,0,0) is the top-back wall junction; projects along local -Y by `depth` and drops -Z by `height`.
    """
    pt = frame(x, y, angle)
    w_flange = max(0.14, 0.24 * width)
    w_brace = max(0.10, 0.18 * width)
    flange_h = max(0.09, 0.18 * height)
    back_t = max(0.09, 0.18 * depth)
    # Top horizontal bearing flange
    mesh.box(*pt(0.0, -depth * 0.5, z - flange_h * 0.5), w_flange, depth, flange_h, accent, angle)
    # Vertical wall backplate
    mesh.box(*pt(0.0, -back_t * 0.5, z - height * 0.5), w_flange, back_t, height, body, angle)
    # Diagonal knee brace prism connecting lower backplate up to outer flange
    y_back = -back_t * 0.85
    y_tip = -depth * 0.92
    z_bot = z - height * 0.94
    z_top = z - flange_h * 0.85
    brace_t = max(0.10, min(depth, height) * 0.20)
    hw = w_brace * 0.5
    lo = [
        pt(-hw, y_back, z_bot),
        pt(hw, y_back, z_bot),
        pt(hw, y_tip, z_top - brace_t),
        pt(-hw, y_tip, z_top - brace_t),
    ]
    hi = [
        pt(-hw, y_back, z_bot + brace_t),
        pt(hw, y_back, z_bot + brace_t),
        pt(hw, y_tip, z_top),
        pt(-hw, y_tip, z_top),
    ]
    mesh.prism(lo, hi, body)


def place_corbel(mesh, x, y, z, angle=0.0, width=1.0, depth=1.0, height=1.0):
    """Spawns an instanced corbel bracket (or falls back to inline geometry when uninstanced)."""
    if mesh.inst_col is not None and mesh.archetypes is not None:
        mesh.spawn(mesh.archetypes.corbel, 'cb', (x, y, z), angle, (width, depth, height))
        return
    _add_corbel_parts(mesh, x, y, z, angle, width, depth, height)


def place_pier_plinth(mesh, x, y, z, w, d=None, height=0.65, angle=0.0, shade='basalt'):
    """Spawns an instanced PierPlinth_<shade> base (or falls back to column_plinth when uninstanced)."""
    d = w if d is None else d
    if mesh.inst_col is not None and mesh.archetypes is not None and shade in mesh.archetypes.pier_plinths:
        mesh.spawn(mesh.archetypes.pier_plinths[shade], 'plinth', (x, y, z), rot_z=angle, scale=(w, d, height))
        return
    column_plinth(mesh, x, y, z, w, d, angle=angle, shade=shade, height=height)


def aqueduct(mesh, x, y, end_x, end_y, deck, base, width, spans, theme, glow_trim=None):
    length = sqrt((end_x - x) ** 2 + (end_y - y) ** 2)
    if length < 0.2:
        return
    angle = atan2(end_y - y, end_x - x)
    point = frame(x, y, angle)
    span = length / spans
    body, trim, crest = theme
    spring = max(base + 0.7, deck - min(8.2, (deck - base) * 0.52))
    rx, rz = span * 0.43, (deck - spring) * 0.82
    for i in range(spans + 1):
        u = i * span
        pier_w = span * 0.17
        pier_d = width * 0.77
        pier_h = spring - base
        mesh.box(*point(u, 0, (spring + base) / 2), pier_w, pier_d, pier_h, body, angle)
        mesh.box(*point(u, 0, spring - 0.24), span * 0.22, width * 0.86, 0.28, trim, angle)
        if pier_h > 0.3:
            plinth_h = min(1.2, max(0.35, pier_h * 0.16))
            px, py, pz = point(u, 0, base)
            if mesh.inst_col is not None and mesh.archetypes is not None and body in mesh.archetypes.pier_plinths:
                mesh.spawn(mesh.archetypes.pier_plinths[body], 'plinth', (px, py, pz), rot_z=angle, scale=(pier_w, pier_d, plinth_h))
            else:
                mesh.box(px, py, base + plinth_h * 0.5, pier_w * 1.34, pier_d * 1.26, plinth_h, trim, angle)
    for i in range(spans):
        u = (i + 0.5) * span
        section = [(u - rx, spring)]
        section.extend((u - rx * cos(j * pi / 10), spring + rz * sin(j * pi / 10)) for j in range(1, 10))
        section.append((u + rx, spring))
        sides = [(i * span, spring), *section, ((i + 1) * span, spring)]
        mesh.strip(point, sides, [(a, deck - 0.25) for a, _ in sides], width * 0.77, body)
        arch(mesh, point, u, spring - 0.025, rx - 0.023, rz - 0.02, span * 0.041, width * 0.8, trim, segs=10)
    mesh.box(*point(length / 2, 0, deck - 0.19), length, width, 0.18, trim, angle)
    mesh.box(*point(length / 2, 0, deck - 0.035), length, width - 0.12, 0.07, crest, angle)
    for side in (-1, 1):
        mesh.box(*point(length / 2, side * (width / 2 + 0.02), deck - 0.125), length, 0.09, 0.09, crest, angle)
        if glow_trim:
            mesh.box(*point(length / 2, side * (width / 2 + 0.08), deck - 0.23), length, 0.07, 0.08, glow_trim, angle)


_RAIL_RUN_SPACING = 1.8
_RAIL_BALUSTERS_PER_SPAN = 2


def _add_rail_post_parts(mesh, x, y, z, angle=0.0, lamp_color=None, capped=False, collar=True):
    """Grounded stepped plinth + iron rail stanchion + optional glowing lamp cap (all dims >= 0.07m)."""
    if collar:
        mesh.box(x, y, z + 0.05, 0.27, 0.27, 0.10, 'basalt', angle)
        mesh.box(x, y, z + 0.14, 0.21, 0.21, 0.08, 'bronze', angle)
    else:
        mesh.box(x, y, z + 0.07, 0.27, 0.27, 0.14, 'basalt', angle)
    mesh.box(x, y, z + 0.48, 0.13, 0.13, 0.96, 'iron', angle)
    if capped and lamp_color:
        mesh.box(x, y, z + 1.03, 0.14, 0.14, 0.14, lamp_color, angle)


def _add_rail_balusters(mesh, p0, p1, angle, count=_RAIL_BALUSTERS_PER_SPAN):
    """Evenly spaced intermediate iron balusters (>= 0.08m square) between two post bases."""
    for b_i in range(1, count + 1):
        t = b_i / (count + 1)
        bx = p0[0] + (p1[0] - p0[0]) * t
        by = p0[1] + (p1[1] - p0[1]) * t
        bz = p0[2] + (p1[2] - p0[2]) * t
        mesh.box(bx, by, bz + 0.44, 0.08, 0.08, 0.88, 'iron', angle)


def _spawn_rail_post(mesh, x, y, z, angle, lamp_color, capped):
    if capped and lamp_color in mesh.archetypes.rail_post_capped:
        mesh.spawn(mesh.archetypes.rail_post_capped[lamp_color], 'rc', (x, y, z), angle)
    else:
        _add_rail_post_parts(mesh, x, y, z, angle, lamp_color, capped, collar=False)


def rail(mesh, x, y, end_x, end_y, z, end_z=None, lamp_color='aqua', sparse=False):
    dist = sqrt((end_x - x) ** 2 + (end_y - y) ** 2)
    if dist < 0.08:
        return
    angle = atan2(end_y - y, end_x - x)
    point = frame(x, y, angle)
    end_z = z if end_z is None else end_z
    rails = [(0.93, 0.11, 'bronze'), (0.56, 0.07, 'verdigris')]
    if not sparse:
        rails.append((0.22, 0.07, 'iron'))
    for height, w, shade in rails:
        floor = [(0, z + height - w / 2), (dist, end_z + height - w / 2)]
        top = [(0, z + height + w / 2), (dist, end_z + height + w / 2)]
        mesh.strip(point, floor, top, w, shade)
    step = 2.4 if sparse else 1.75
    count = max(1, round(dist / step))
    posts = [point((k / count) * dist, 0, z * (1 - k / count) + end_z * (k / count)) for k in range(count + 1)]
    use_inst = mesh.inst_col is not None and mesh.archetypes is not None
    if use_inst:
        dz = end_z - z
        if (
            sparse
            and lamp_color == 'peach'
            and abs(dist - HILL_RUN) < 0.05
            and abs(abs(dz) - HILL_RISE * 0.5) < 0.05
        ):
            db = mesh.archetypes.rail_stair_up if dz > 0 else mesh.archetypes.rail_stair_down
            mesh.spawn(db, 'rs', (x, y, z), angle)
            return
        actual_step = dist / count
        sx = actual_step / _RAIL_RUN_SPACING
        can_batch = (
            abs(dz) < 1e-4
            and lamp_color in mesh.archetypes.rail_post_runs[4]
            and 0.65 <= sx <= 1.6
        )
        n_posts = len(posts)
        i = 0
        while i < n_posts:
            rem = n_posts - i
            a, b, h = posts[i]
            batched_n = 0
            if can_batch and i % 2 == 0:
                if rem >= 8:
                    mesh.spawn(mesh.archetypes.rail_post_runs[8][lamp_color], 'r8', (a, b, h), angle, (sx, 1.0, 1.0))
                    batched_n = 8
                elif rem == 5:
                    mesh.spawn(mesh.archetypes.rail_post_runs[5][lamp_color], 'r5', (a, b, h), angle, (sx, 1.0, 1.0))
                    batched_n = 5
                elif rem >= 4:
                    mesh.spawn(mesh.archetypes.rail_post_runs[4][lamp_color], 'r4', (a, b, h), angle, (sx, 1.0, 1.0))
                    batched_n = 4
                elif rem == 3:
                    mesh.spawn(mesh.archetypes.rail_post_runs[3][lamp_color], 'r3', (a, b, h), angle, (sx, 1.0, 1.0))
                    batched_n = 3
                elif rem >= 2:
                    mesh.spawn(mesh.archetypes.rail_post_runs[2][lamp_color], 'r2', (a, b, h), angle, (sx, 1.0, 1.0))
                    batched_n = 2
            if batched_n:
                if not sparse and i + batched_n < n_posts:
                    _add_rail_balusters(
                        mesh, posts[i + batched_n - 1], posts[i + batched_n], angle,
                        count=1,
                    )
                i += batched_n
                continue
            if abs(dz) >= 1e-4:
                _add_rail_post_parts(mesh, a, b, h, angle, lamp_color, i % 2 == 0, collar=False)
            else:
                _spawn_rail_post(mesh, a, b, h, angle, lamp_color, i % 2 == 0)
            if not sparse and i + 1 < n_posts:
                _add_rail_balusters(
                    mesh, posts[i], posts[i + 1], angle,
                    count=1,
                )
            i += 1
        return
    for i, (a, b, h) in enumerate(posts):
        _add_rail_post_parts(mesh, a, b, h, angle, lamp_color, i % 2 == 0)
        if i + 1 < len(posts):
            _add_rail_balusters(
                mesh, posts[i], posts[i + 1], angle,
                count=1 if sparse else _RAIL_BALUSTERS_PER_SPAN,
            )


def polyline_rail(mesh, pts, lamp_color='aqua', sparse=False):
    """
    Continuous miter-joined railing along any 3D polyline so curved/sloped walkways have
    crisp, unbroken handrails with ZERO crooked gaps or overlapping double corner posts!
    """
    if len(pts) < 2:
        return
    # Remove near-duplicate consecutive vertices
    clean = [pts[0]]
    for p in pts[1:]:
        prev = clean[-1]
        if sqrt((p[0] - prev[0]) ** 2 + (p[1] - prev[1]) ** 2) >= 0.08:
            clean.append(p)
    n = len(clean)
    if n < 2:
        return

    # Compute smooth mitered horizontal normals at every vertex
    seg_n = []
    for i in range(n - 1):
        dx = clean[i + 1][0] - clean[i][0]
        dy = clean[i + 1][1] - clean[i][1]
        sl = max(1e-5, sqrt(dx * dx + dy * dy))
        seg_n.append((-dy / sl, dx / sl))

    miters = []
    for i in range(n):
        if i == 0:
            miters.append(seg_n[0])
        elif i == n - 1:
            miters.append(seg_n[-1])
        else:
            n0, n1 = seg_n[i - 1], seg_n[i]
            mx, my = n0[0] + n1[0], n0[1] + n1[1]
            ml = sqrt(mx * mx + my * my)
            if ml < 1e-4:
                miters.append(n0)
            else:
                mx, my = mx / ml, my / ml
                dot = max(0.55, mx * n0[0] + my * n0[1])
                scale = min(1.5, 1.0 / dot)
                miters.append((mx * scale, my * scale))

    bars = [(0.93, 0.11, 'bronze'), (0.56, 0.07, 'verdigris')]
    if not sparse:
        bars.append((0.22, 0.07, 'iron'))

    for height, w, shade in bars:
        hw = w * 0.5
        verts = []
        for (x, y, z), (mx, my) in zip(clean, miters):
            verts.extend([
                (x - mx * hw, y - my * hw, z + height - hw),
                (x - mx * hw, y - my * hw, z + height + hw),
                (x + mx * hw, y + my * hw, z + height + hw),
                (x + mx * hw, y + my * hw, z + height - hw),
            ])
        mesh.quad_tube(verts, shade)

    # Evenly spaced vertical posts along arc length (no double posts at joints!)
    step = 2.6 if sparse else 1.95
    cum = [0.0]
    for a, b in zip(clean, clean[1:]):
        cum.append(cum[-1] + sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2))
    total = cum[-1]
    count = max(1, round(total / step))
    use_inst = (
        mesh.inst_col is not None
        and mesh.archetypes is not None
        and lamp_color in mesh.archetypes.rail_post_runs[4]
    )
    posts = []
    seg_i = 0
    for k in range(count + 1):
        target = (k / count) * total
        while seg_i < n - 2 and cum[seg_i + 1] < target:
            seg_i += 1
        span = max(1e-5, cum[seg_i + 1] - cum[seg_i])
        t = (target - cum[seg_i]) / span
        a, b = clean[seg_i], clean[seg_i + 1]
        px = a[0] + (b[0] - a[0]) * t
        py = a[1] + (b[1] - a[1]) * t
        pz = a[2] + (b[2] - a[2]) * t
        ang = atan2(b[1] - a[1], b[0] - a[0])
        is_sloped = abs(b[2] - a[2]) > 0.10 * span
        posts.append((px, py, pz, ang, is_sloped))

    def _can_batch_poly(start, run_len):
        if start + run_len > len(posts):
            return None
        x0, y0, z0, ang0, _ = posts[start]
        x1, y1, z1, _, _ = posts[start + run_len - 1]
        if abs(z1 - z0) > 0.02:
            return None
        actual_step = sqrt((x1 - x0) ** 2 + (y1 - y0) ** 2) / (run_len - 1)
        sx = actual_step / _RAIL_RUN_SPACING
        if not (0.65 <= sx <= 1.6):
            return None
        c, s = cos(ang0), sin(ang0)
        for m in range(1, run_len):
            xm, ym, zm, angm, _ = posts[start + m]
            if abs(zm - z0) > 0.02 or abs(angm - ang0) > 0.04:
                return None
            ex = x0 + m * actual_step * c
            ey = y0 + m * actual_step * s
            if (xm - ex) ** 2 + (ym - ey) ** 2 > 0.01:
                return None
        return sx

    k = 0
    while k < len(posts):
        px, py, pz, ang, is_sloped = posts[k]
        batched_n = 0
        if use_inst and k % 2 == 0:
            for run_n, tag in ((8, 'r8'), (5, 'r5'), (4, 'r4'), (3, 'r3'), (2, 'r2')):
                sx_run = _can_batch_poly(k, run_n)
                if sx_run is not None:
                    mesh.spawn(
                        mesh.archetypes.rail_post_runs[run_n][lamp_color],
                        tag,
                        (px, py, pz),
                        ang,
                        (sx_run, 1.0, 1.0),
                    )
                    batched_n = run_n
                    break
        if batched_n:
            if not sparse and k + batched_n < len(posts):
                _add_rail_balusters(
                    mesh, posts[k + batched_n - 1], posts[k + batched_n], posts[k + batched_n - 1][3],
                    count=1,
                )
            k += batched_n
            continue
        _add_rail_post_parts(mesh, px, py, pz, ang, lamp_color, k % 2 == 0, collar=False)
        if not sparse and k + 1 < len(posts):
            _add_rail_balusters(
                mesh, posts[k], posts[k + 1], ang,
                count=1,
            )
        k += 1


def deck_rails(mesh, x0, x1, y0, y1, z, openings=None, lamp_color='amber', sparse=False):
    """Perimeter guard rails around all 4 edges of a rectangular deck with exact openings."""
    openings = openings or {}
    inset = 0.04

    def emit(side, fixed, lo, hi):
        gaps = sorted(openings.get(side, ()))
        cur = lo
        for g0, g1 in gaps:
            if g1 <= cur:
                continue
            if g0 >= hi:
                break
            if g0 - cur > 0.18:
                if side in ('south', 'north'):
                    rail(mesh, cur, fixed, g0, fixed, z, lamp_color=lamp_color, sparse=sparse)
                else:
                    rail(mesh, fixed, cur, fixed, g0, z, lamp_color=lamp_color, sparse=sparse)
            cur = max(cur, g1)
        if hi - cur > 0.18:
            if side in ('south', 'north'):
                rail(mesh, cur, fixed, hi, fixed, z, lamp_color=lamp_color, sparse=sparse)
            else:
                rail(mesh, fixed, cur, fixed, hi, z, lamp_color=lamp_color, sparse=sparse)

    emit('south', y0 + inset, x0 + inset, x1 - inset)
    emit('north', y1 - inset, x0 + inset, x1 - inset)
    emit('west', x0 + inset, y0 + inset, y1 - inset)
    emit('east', x1 - inset, y0 + inset, y1 - inset)


def _advance_flower_rng(count):
    """Consume the exact global RNG draws of `flowers(..., count)` to preserve downstream determinism."""
    first_angle = 0.0
    for i in range(count):
        RNG.random()
        ang = RNG.random() * 2 * pi
        if i == 0:
            first_angle = ang
        RNG.uniform(0.01, 0.13)
        RNG.uniform(0.075, 0.18)
        RNG.random()
        RNG.choice(PETALS)
    return first_angle


def _add_fountain_parts(mesh, x, y, z, radius=2.45, accent='aqua', rng=None):
    mesh.drum(x, y, z + 0.24, radius, radius, 0.48, 'basalt', 14)
    mesh.hoop(x, y, z + 0.50, radius + 0.05, 0.24, 0.14, 'stone', 14)
    mesh.hoop(x, y, z + 0.58, radius + 0.03, 0.07, 0.05, 'neon-gold', 14)
    # Shimmering glowing water pool (raised cleanly above basalt base top at z+0.48)
    mesh.drum(x, y, z + 0.48, radius - 0.18, radius - 0.18, 0.08, accent, 14)
    # Tiered stone-and-gold fountain column & bowls
    mesh.drum(x, y, z + 1.05, 0.52, 0.52, 1.25, 'verdigris', 10, 0.72)
    mesh.drum(x, y, z + 1.62, radius * 0.48, radius * 0.48, 0.18, 'gold', 12, 1.18)
    mesh.drum(x, y, z + 1.73, radius * 0.44, radius * 0.44, 0.06, accent, 12)
    mesh.drum(x, y, z + 2.25, 0.26, 0.26, 0.96, 'bronze', 8, 0.75)
    mesh.gem(x, y, z + 2.86, 0.34, 0.34, 0.42, 'amber', 8, 4)
    # Marigold petals & candles nestled along the rim
    for i in range(8):
        ang = i * 2 * pi / 8
        rx, ry = x + (radius - 0.10) * cos(ang), y + (radius - 0.10) * sin(ang)
        if i % 2 == 0:
            _add_flowers_parts(mesh, rx, ry, z + 0.58, 0.22, 8, rng=rng)
        else:
            candle(mesh, rx, ry, z + 0.57, 0.20, 0.05)


def build_fountain(mesh, x, y, z, radius=2.45, accent='aqua'):
    """Magical glowing Coco plaza fountain with turquoise-gold water tiers & floating marigolds."""
    if mesh.layout is not None:
        mesh.layout.circles.append((x, y, radius + 0.12, z, z + 3.4))
        mesh.layout.add_fountain(x, y, z, radius, accent)
    if mesh.inst_col is not None and mesh.archetypes is not None and accent in mesh.archetypes.fountains:
        _advance_flower_rng(4 * 8)
        base_r, db = mesh.archetypes.fountains[accent]
        s = radius / base_r
        mesh.spawn(db, 'fn', (x, y, z), scale=(s, s, 1.0))
        return
    _add_fountain_parts(mesh, x, y, z, radius, accent)


def _add_planter_parts(mesh, x, y, z, angle=0.0, w=1.5, rng=None):
    pt = frame(x, y, angle)
    mesh.box(x, y, z + 0.24, w, 0.62, 0.48, 'terracotta', angle)
    mesh.box(x, y, z + 0.50, w + 0.08, 0.68, 0.08, 'gold', angle)
    for u in (-w * 0.30, 0.0, w * 0.30):
        px, py, _ = pt(u, 0.0, z)
        _add_flowers_parts(mesh, px, py, z + 0.54, 0.26, 10, rng=rng)
    candle(mesh, x, y, z + 0.54, 0.22, 0.05)


def build_planter(mesh, x, y, z, angle=0.0, w=1.5):
    """Colorful Talavera flower planter bursting with glowing marigold blooms & warm candle."""
    if mesh.inst_col is not None and mesh.archetypes is not None:
        _advance_flower_rng(3 * 10)
        base_w, db = mesh.archetypes.planter
        mesh.spawn(db, 'pl', (x, y, z), rot_z=angle, scale=(w / base_w, 1.0, 1.0))
        return
    _add_planter_parts(mesh, x, y, z, angle, w)


def _add_pergola_post_parts(mesh, x, y, z, angle=0.0):
    h = 3.25
    mesh.box(x, y, z + h * 0.5, 0.16, 0.16, h, 'iron', angle)
    mesh.box(x, y, z + 0.22, 0.28, 0.28, 0.44, 'bronze', angle)
    _add_lantern_parts(mesh, x, y, z + h - 0.55, 'amber', 0.52)


def _add_pergola_canopy_parts(mesh, x, y, z, w=7.2, d=5.2, angle=0.0, accent='neon-gold', fairy='fuchsia'):
    pt = frame(x, y, angle)
    h = 3.25
    hw, hd = w * 0.5, d * 0.5
    # Perimeter beams + decorative trellis rafters + hanging fairy lights
    for sy in (-1, 1):
        mesh.box(*pt(0, sy * hd, z + h), w + 0.3, 0.14, 0.16, 'wood-dark', angle)
        mesh.box(*pt(0, sy * hd, z + h + 0.11), w + 0.32, 0.08, 0.08, accent, angle)
    for sx in (-1, 1):
        mesh.box(*pt(sx * hw, 0, z + h), 0.14, d + 0.3, 0.16, 'wood-dark', angle)
    rafters = max(3, round(w / 1.45))
    for i in range(rafters + 1):
        u = -hw + (i / rafters) * w
        mesh.box(*pt(u, 0, z + h + 0.10), 0.09, d + 0.15, 0.09, 'bronze', angle)
        if i % 2 == 0:
            p0 = pt(u, -hd, z + h - 0.08)
            p1 = pt(u, hd, z + h - 0.08)
            fairy_strip(mesh, p0[0], p0[1], p0[2], p1[0], p1[1], p1[2],
                        fairy if (i // 2) % 2 == 0 else 'amber', spacing=1.05, bulb_r=0.07)


def build_pergola(mesh, x, y, z, w=7.2, d=5.2, angle=0.0, accent='neon-gold', fairy='fuchsia'):
    """Open-air fairy-light café patio pergola (slim perimeter posts + glowing overhead canopy)."""
    pt = frame(x, y, angle)
    h = 3.25
    hw, hd = w * 0.5, d * 0.5
    if mesh.layout is not None:
        for sx in (-1, 1):
            for sy in (-1, 1):
                px, py, _ = pt(sx * hw, sy * hd, z)
                mesh.layout.circles.append((px, py, 0.22, z, z + h))
    if mesh.inst_col is not None and mesh.archetypes is not None:
        key = (accent, fairy)
        if key in mesh.archetypes.pergolas:
            w0, d0, db = mesh.archetypes.pergolas[key]
            mesh.spawn(db, 'pg', (x, y, z), rot_z=angle, scale=(w / w0, d / d0, 1.0))
            return
        for sx in (-1, 1):
            for sy in (-1, 1):
                px, py, _ = pt(sx * hw, sy * hd, z)
                mesh.spawn(mesh.archetypes.pergola_post, 'pp', (px, py, z), rot_z=angle)
        _add_pergola_canopy_parts(mesh, x, y, z, w, d, angle, accent, fairy)
        return
    for sx in (-1, 1):
        for sy in (-1, 1):
            px, py, _ = pt(sx * hw, sy * hd, z)
            _add_pergola_post_parts(mesh, px, py, z, angle)
    _add_pergola_canopy_parts(mesh, x, y, z, w, d, angle, accent, fairy)


def petal(mesh, x, y, z, size, angle, shade):
    point = frame(x, y, angle)
    corners = [(-0.77, -0.28), (-0.26, -0.58), (0.77, -0.41), (0.97, 0.13), (0.29, 0.51), (-0.72, 0.26)]
    vertices = [point(a * size, b * size, z + abs(a) * size * 0.23) for a, b in corners]
    mesh.add(vertices + [point(0, 0, z + 0.02)], [(i, (i + 1) % 6, 6) for i in range(6)], shade)


def _add_flowers_parts(mesh, x, y, z, size, count, rng=None):
    rsrc = RNG if rng is None else rng
    for _ in range(count):
        r = size * sqrt(rsrc.random())
        angle = rsrc.random() * 2 * pi
        a, b = x + r * cos(angle), y + r * sin(angle)
        h = z + (1 - r / size) * size * 0.48 + rsrc.uniform(0.01, 0.13)
        petal(mesh, a, b, h, rsrc.uniform(0.075, 0.18), rsrc.random() * 2 * pi, rsrc.choice(PETALS))


def flowers(mesh, x, y, z, size, count):
    if mesh.inst_col is not None and mesh.archetypes is not None:
        rot = _advance_flower_rng(count)
        tier = 6 if count <= 8 else (12 if count <= 15 else 18)
        base_size, db = mesh.archetypes.flower_clusters[tier]
        s = size / base_size
        mesh.spawn(db, 'fl', (x, y, z), rot_z=rot, scale=(s, s, 1.0))
        return
    _add_flowers_parts(mesh, x, y, z, size, count)


def _add_lantern_parts(mesh, x, y, z, color='amber', scale=1.0):
    def drum(h, r, depth, shade, taper=1):
        mesh.drum(x, y, z + h * scale, r * scale, r * scale, depth * scale, shade, 6, taper)
    drum(0, 0.18, 0.10, 'bronze')
    drum(0.22, 0.14, 0.38, color, 1.25)
    drum(0.43, 0.23, 0.10, 'iron')
    drum(0.53, 0.21, 0.15, 'bronze', 0.56)


def lantern(mesh, x, y, z, color='amber', scale=1.0):
    if mesh.inst_col is not None and mesh.archetypes is not None and color in mesh.archetypes.lanterns:
        mesh.spawn(mesh.archetypes.lanterns[color], 'lt', (x, y, z), scale=(scale, scale, scale))
        return
    _add_lantern_parts(mesh, x, y, z, color, scale)


def _add_street_lamp_parts(mesh, x, y, floor, color='amber', lantern_scale=1.0):
    mesh.drum(x, y, floor + 0.16, 0.28, 0.28, 0.32, 'basalt', 8, 0.82)
    mesh.hoop(x, y, floor + 0.33, 0.25, 0.05, 0.05, 'gold', 8)
    mesh.drum(x, y, floor + 0.48, 0.12, 0.12, 0.56, 'iron', 8, 0.64)
    mesh.drum(x, y, floor + 1.78, 0.058, 0.058, 2.40, 'verdigris', 8, 0.75)
    mesh.drum(x, y, floor + 2.89, 0.14, 0.14, 0.12, 'gold', 8)
    _add_lantern_parts(mesh, x, y, floor + 2.94, color, lantern_scale)


def lamp(mesh, x, y, floor, color='amber', collide=True):
    if collide and mesh.layout is not None:
        mesh.layout.circles.append((x, y, 0.26, floor, floor + 2.91))
    if mesh.inst_col is not None and mesh.archetypes is not None and color in mesh.archetypes.lamps:
        mesh.spawn(mesh.archetypes.lamps[color], 'lm', (x, y, floor))
        return
    _add_street_lamp_parts(mesh, x, y, floor, color)


def paving(mesh, x0, x1, y0, y1, height, tile=2.1):
    """Lightweight textured paving tiles raised cleanly above basalt slab to eliminate coplanar Z-fighting."""
    w, d = x1 - x0, y1 - y0
    if w < 0.1 or d < 0.1:
        return
    rows = max(1, min(16, round(d / tile)))
    dy = d / rows
    for j in range(rows):
        parts = max(1, min(16, round(w / tile) + j % 2))
        dx = w / parts
        for i in range(parts):
            mesh.box(x0 + dx * (i + 0.5), y0 + dy * (j + 0.5), height + 0.040, dx - 0.03, dy - 0.03, 0.024,
                     RNG.choice(FLOORS))


def cobbles(mesh, x0, x1, y0, y1, height, tile=0.72):
    rows = max(1, round((y1 - y0) / tile))
    dy = (y1 - y0) / rows
    for j in range(rows):
        count = max(1, round((x1 - x0) / tile) + j % 2)
        dx = (x1 - x0) / count
        for i in range(count):
            x, y = x0 + (i + 0.5) * dx, y0 + (j + 0.5) * dy
            w, d = dx * 0.46, dy * 0.46
            top = height + RNG.uniform(0.046, 0.068)
            bot = height + 0.028
            mesh.box(x, y, (bot + top) / 2, w * 1.9, d * 1.9, top - bot,
                     RNG.choice(FLOORS), RNG.uniform(-0.08, 0.08))


def _add_skull_baluster_parts(mesh, x, y, floor, angle=0):
    point = frame(x, y, angle)
    mesh.drum(x, y, floor + 0.10, 0.23, 0.23, 0.18, 'basalt', 8, 0.94)
    mesh.drum(x, y, floor + 0.335, 0.165, 0.165, 0.33, 'slate', 8, 0.72)
    mesh.drum(x, y, floor + 0.49, 0.21, 0.21, 0.085, 'stone', 8)
    mesh.gem(*point(0, 0, floor + 0.655), 0.19, 0.18, 0.201, 'stone', 8, 4)
    for side in (-1, 1):
        mesh.gem(*point(side * 0.073, -0.153, floor + 0.658), 0.047, 0.036, 0.06, 'navy', 6, 3)


def skull_baluster(mesh, x, y, floor, angle=0):
    if mesh.inst_col is not None and mesh.archetypes is not None:
        mesh.spawn(mesh.archetypes.skull_baluster, 'sb', (x, y, floor), rot_z=angle)
        return
    _add_skull_baluster_parts(mesh, x, y, floor, angle)


def stairs(mesh, x0, x1, y0, y1, low, high, axis, flip=False, suspended=False):
    count = max(2, round((high - low) / 0.15))
    for step in range(count):
        h = low + (step + 1) * (high - low) / count
        i = count - 1 - step if flip else step
        if axis == 'y':
            d = (y1 - y0) / count
            x, y, w = (x0 + x1) / 2, y0 + (i + 0.5) * d, x1 - x0
        else:
            w = (x1 - x0) / count
            x, y, d = x0 + (i + 0.5) * w, (y0 + y1) / 2, y1 - y0
        thickness = 0.22 if suspended else 0.08
        if not suspended:
            slate_h = max(0.05, h - low + 1 - thickness - 0.01)
            mesh.box(x, y, low - 1 + slate_h / 2, max(0.05, w - 0.02), max(0.05, d - 0.02), slate_h, 'slate')
        mesh.box(x, y, h - thickness / 2, w + 0.012, d + 0.012, thickness, 'stone')
        if axis == 'y':
            mesh.box(x, y + (-1 if not flip else 1) * (d / 2 - 0.018), h + 0.005, w - 0.12, 0.075, 0.04, 'gold')
        else:
            mesh.box(x + (-1 if not flip else 1) * (w / 2 - 0.018), y, h + 0.005, 0.08, d - 0.12, 0.04, 'gold')
    if suspended:
        xmin, xmax = min(x0, x1), max(x0, x1)
        ymin, ymax = min(y0, y1), max(y0, y1)
        z_lo, z_hi = min(low, high), max(low, high)
        start_z, end_z = (z_hi, z_lo) if flip else (z_lo, z_hi)
        if axis == 'y':
            run = ymax - ymin
            if run > 0.05:
                beams = (
                    (xmin, 0.12, -0.30, -0.02),
                    (xmax, 0.12, -0.30, -0.02),
                    ((xmin + xmax) / 2, 0.16, -0.34, -0.06),
                )
                for bx, bw, bot_off, top_off in beams:
                    pt = frame(bx, ymin, pi / 2)
                    mesh.strip(
                        pt,
                        [(0, start_z + bot_off), (run, end_z + bot_off)],
                        [(0, start_z + top_off), (run, end_z + top_off)],
                        bw,
                        'basalt',
                    )
        else:
            run = xmax - xmin
            if run > 0.05:
                beams = (
                    (ymin, 0.12, -0.30, -0.02),
                    (ymax, 0.12, -0.30, -0.02),
                    ((ymin + ymax) / 2, 0.16, -0.34, -0.06),
                )
                for by, bw, bot_off, top_off in beams:
                    pt = frame(xmin, by, 0.0)
                    mesh.strip(
                        pt,
                        [(0, start_z + bot_off), (run, end_z + bot_off)],
                        [(0, start_z + top_off), (run, end_z + top_off)],
                        bw,
                        'basalt',
                    )


def mirrored(side, x0, x1):
    return (x0, x1) if side > 0 else (-x1, -x0)


def slab(mesh, x0, x1, y0, y1, h, pave=False, fascia=True, beams=False):
    w, d = x1 - x0, y1 - y0
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    mesh.box(cx, cy, h - 0.26, w, d, 0.52, 'basalt')
    if fascia and w >= 0.4 and d >= 0.4:
        # Perimeter bronze fascia cornice (>= 0.08m projection, 0.14m tall, cleanly below walkable top h)
        mesh.box(cx, cy, h - 0.10, w + 0.16, d + 0.16, 0.14, 'bronze')
    if beams and w >= 1.5 and d >= 1.5:
        # Optional underside structural iron trim girders below the 0.52m slab
        b_h, b_w, b_z = 0.24, 0.22, h - 0.64
        if w >= d:
            mesh.box(cx, y0 + 0.22, b_z, w - 0.2, b_w, b_h, 'iron')
            mesh.box(cx, y1 - 0.22, b_z, w - 0.2, b_w, b_h, 'iron')
            n_ribs = max(2, round(w / 6.0) + 1)
            for i in range(n_ribs):
                rx = x0 + 0.25 + (w - 0.5) * (i / (n_ribs - 1))
                mesh.box(rx, cy, b_z, b_w, d - 0.3, b_h, 'iron')
        else:
            mesh.box(x0 + 0.22, cy, b_z, b_w, d - 0.2, b_h, 'iron')
            mesh.box(x1 - 0.22, cy, b_z, b_w, d - 0.2, b_h, 'iron')
            n_ribs = max(2, round(d / 6.0) + 1)
            for i in range(n_ribs):
                ry = y0 + 0.25 + (d - 0.5) * (i / (n_ribs - 1))
                mesh.box(cx, ry, b_z, w - 0.3, b_w, b_h, 'iron')
    if pave and min(w, d) > 0.2:
        paving(mesh, x0, x1, y0, y1, h, 2.2)


def deck(mesh, name, x0, x1, y0, y1, h, pave=True, fascia=True, beams=False):
    mesh.layout.walks.append((name, x0, x1, y0, y1, h))
    slab(mesh, x0, x1, y0, y1, h, pave, fascia=fascia, beams=beams)


def stairway(mesh, name, x0, x1, y0, y1, h0, h1, axis):
    low, high = min(h0, h1), max(h0, h1)
    count = max(2, round((high - low) / 0.15))
    half_riser = 0.5 * (high - low) / count
    span = abs(x1 - x0) if axis == 'x' else abs(y1 - y0)
    slope = (high - low) / span if span > 1e-6 else 0.0
    # Keep single-step landing drop (SWEEP_SPACING * slope + shift) strictly within SWEEP_RISE (0.14 m)
    shift = min(half_riser, max(0.0, 0.13 - 0.16 * slope))
    mesh.layout.walks.append((name, x0, x1, y0, y1, round(h0 + shift, 4), round(h1 + shift, 4), axis))
    stairs(mesh, x0, x1, y0, y1, low, high, axis, h0 > h1, suspended=True)


def switchbacks(mesh, name, side, x0, y0, run, base, rise, levels):
    """Two separated flights per storey. Each full landing opens on the inner side."""
    north = y0 + run
    x1 = x0 + SWITCH_WIDTH
    a, b = x0 + FLIGHT_WIDTH, x1 - FLIGHT_WIDTH
    use_sb_inst = (
        mesh.inst_col is not None
        and mesh.archetypes is not None
        and side == 1
        and abs(run - HILL_RUN) < 0.05
        and abs(rise - HILL_RISE) < 0.05
    )
    for level in range(levels + 1):
        h = base + level * rise
        if level:
            deck(mesh, name, *mirrored(side, x0, x1), y0 - LANDING, y0, h, pave=False, fascia=False)
            if not use_sb_inst:
                rail(mesh, side * x0, y0 - LANDING, side * x1, y0 - LANDING, h, lamp_color='peach', sparse=True)
                rail(mesh, side * x1, y0 - LANDING, side * x1, y0, h, sparse=True)
        if level == levels:
            rail(mesh, side * x0, y0, side * b, y0, h, sparse=True)
            break
        mid = h + rise / 2
        stairway(mesh, name, *mirrored(side, x0, a), y0, north, h, mid, 'y')
        stairway(mesh, name, *mirrored(side, b, x1), y0, north, h + rise, mid, 'y')
        deck(mesh, name, *mirrored(side, x0, x1), north, north + LANDING, mid, pave=False, fascia=False)
        if use_sb_inst:
            mesh.spawn(mesh.archetypes.rail_switchback_stairs, 'rsb', (x0, y0, h), 0.0)
        else:
            for x, south_height in ((x0, h), (a, h), (b, h + rise), (x1, h + rise)):
                rail(mesh, side * x, y0, side * x, north, south_height, mid, 'peach', sparse=True)
            for x in (x0, x1):
                rail(mesh, side * x, north, side * x, north + LANDING, mid, sparse=True)
            rail(mesh, side * x0, north + LANDING, side * x1, north + LANDING, mid, sparse=True)


def candle(mesh, x, y, z, height, width):
    mesh.drum(x, y, z + height * 0.5, width, width, height, 'ivory', 6, 0.88)
    mesh.gem(x, y, z + height + 0.07, width * 0.65, width * 0.65, 0.085, 'candle', 6, 3)


def skull(mesh, x, y, z, scale):
    def gem(a, b, c, w, d, h, shade):
        mesh.gem(x + a * scale, y + b * scale, z + c * scale, w * scale, d * scale, h * scale, shade, 10, 5)
    gem(0, 0, 0, 0.77, 0.48, 0.72, 'bone')
    gem(0, -0.03, -0.46, 0.49, 0.40, 0.42, 'ivory')
    for side in (-1, 1):
        gem(side * 0.32, -0.394, -0.019, 0.223, 0.112, 0.226, 'rose')
        gem(side * 0.32, -0.475, -0.019, 0.162, 0.064, 0.164, 'eye')
        gem(side * 0.52, -0.371, -0.26, 0.108, 0.056, 0.09, 'mint')
        gem(side * 0.065, -0.455, -0.26, 0.075, 0.059, 0.103, 'wine')
    gem(0, -0.407, 0.39, 0.15, 0.08, 0.15, 'teal')
    gem(0, -0.471, 0.39, 0.064, 0.038, 0.064, 'petal3')
    for i in range(7):
        a = (i - 3) * 0.11
        gem(a, -0.43 + abs(a) * 0.2, -0.57, 0.048, 0.075, 0.078, 'bone')


def bunting(mesh, x0, y0, x1, y1, z, sway=0.9):
    """Colorful festive Papel Picado banner line between any two 3D points."""
    dist = sqrt((x1 - x0) ** 2 + (y1 - y0) ** 2)
    angle = atan2(y1 - y0, x1 - x0)
    pt = frame(x0, y0, angle)
    count = max(3, round(dist / 0.95))
    shades = ('fuchsia', 'neon-gold', 'aqua', 'rose', 'peach', 'violet', 'petal3')
    for i in range(count):
        t = (i + 0.5) / count
        u = t * dist
        top = z - sway * sin(pi * t)
        mesh.box(*pt(u, 0, top + 0.03), dist / count + 0.02, 0.035, 0.04, 'bronze', angle)
        shade = shades[i % len(shades)]
        mesh.box(*pt(u, 0, top - 0.26), 0.62, 0.035, 0.46, shade, angle)
        if i % 2 == 0:
            mesh.box(*pt(u + 0.38, 0, top - 0.03), 0.11, 0.11, 0.12, 'cream', angle)


def cypress(mesh, x, y, z, h):
    mesh.drum(x, y, z + 0.55, 0.12, 0.12, 1.1, 'bronze', 6, 0.65)
    mesh.gem(x, y, z + h * 0.59, h * 0.21, h * 0.22, h * 0.46, 'leaf', 8, 4)
    mesh.gem(x - 0.19, y - 0.11, z + h * 0.56, h * 0.13, h * 0.15, h * 0.35, 'jade', 8, 4)


def sign(collection, materials, words, x, y, z, size, shade='bone', rot_z=0.0):
    data = bpy.data.curves.new(words, 'FONT')
    data.body = words
    data.align_x = 'CENTER'
    data.size = size
    data.space_character = 1.08
    data.resolution_u = 3
    data.extrude = 0.016
    data.materials.append(materials[shade])
    obj = bpy.data.objects.new(words, data)
    obj.location = (x, y, z)
    obj.rotation_euler = (pi / 2, 0.0, rot_z)
    collection.objects.link(obj)
    return obj


def build_hollow_room_shell(
    mesh,
    cx,
    cy,
    z,
    w,
    d,
    wall_h,
    angle=0.0,
    wall_t=0.28,
    door_w=1.64,
    door_h=2.38,
    wall_mat='teal',
    floor_mat='wood-floor',
    ceiling_mat='wood-dark',
    front_wall_mat=None,
    side_wall_mat=None,
    back_wall_mat=None,
    side_lining_mat=None,
    back_lining_mat=None,
    front_lining_mat=None,
    floor_z=0.088,
    floor_t=0.04,
    floor_inset=0.28,
    ceiling_z=None,
    ceiling_t=0.22,
    ceiling_inset=None,
    header_pad=0.04,
    lining_inset=0.40,
    lining_h_inset=0.30,
    front_lining_inset=0.16,
    register_room=True,
    room_name=None,
    collision_h=None,
    door_front=True,
    door_back=False,
    extra_thresh=0.95,
    add_default_interior=True,
):
    """Builds a hollow 4-wall room shell with open front doorway and optional collision registration."""
    if register_room and mesh.layout is not None:
        mesh.layout.add_enterable_room(
            room_name or mesh.name,
            cx, cy, z, w, d,
            wall_h if collision_h is None else collision_h,
            angle,
            wall_t=wall_t,
            door_w=door_w,
            door_front=door_front,
            door_back=door_back,
            extra_thresh=extra_thresh,
            add_default_interior=add_default_interior,
        )

    pt = frame(cx, cy, angle)
    front_mat = wall_mat if front_wall_mat is None else front_wall_mat
    side_mat = wall_mat if side_wall_mat is None else side_wall_mat
    back_mat = wall_mat if back_wall_mat is None else back_wall_mat
    c_inset = floor_inset if ceiling_inset is None else ceiling_inset
    c_z = (wall_h - ceiling_t / 2) if ceiling_z is None else ceiling_z

    # Floor and ceiling
    mesh.box(*pt(0, 0, z + floor_z), w - floor_inset, d - floor_inset, floor_t, floor_mat, angle)
    mesh.box(*pt(0, 0, z + c_z), w - c_inset, d - c_inset, ceiling_t, ceiling_mat, angle)

    # Front wall split around doorway + optional front interior lining
    seg = (w - door_w) / 2
    for side in (-1, 1):
        u = side * (door_w / 2 + seg / 2)
        mesh.box(*pt(u, -d / 2 + wall_t / 2, z + wall_h / 2), seg, wall_t, wall_h, front_mat, angle)
        if front_lining_mat is not None:
            mesh.box(
                *pt(u, -d / 2 + wall_t + 0.045, z + wall_h / 2),
                seg - front_lining_inset, 0.03, wall_h - lining_h_inset, front_lining_mat, angle,
            )

    # Header above open doorway
    head_h = wall_h - door_h
    if head_h > 0:
        mesh.box(
            *pt(0, -d / 2 + wall_t / 2, z + door_h + head_h / 2),
            door_w + header_pad, wall_t, head_h, front_mat, angle,
        )

    # Side walls + optional side interior lining
    for side in (-1, 1):
        mesh.box(*pt(side * (w / 2 - wall_t / 2), 0, z + wall_h / 2), wall_t, d, wall_h, side_mat, angle)
        if side_lining_mat is not None:
            mesh.box(
                *pt(side * (w / 2 - wall_t - 0.045), 0, z + wall_h / 2),
                0.03, d - lining_inset, wall_h - lining_h_inset, side_lining_mat, angle,
            )

    # Back wall + optional back interior lining
    mesh.box(*pt(0, d / 2 - wall_t / 2, z + wall_h / 2), w, wall_t, wall_h, back_mat, angle)
    if back_lining_mat is not None:
        mesh.box(
            *pt(0, d / 2 - wall_t - 0.045, z + wall_h / 2),
            w - lining_inset, 0.03, wall_h - lining_h_inset, back_lining_mat, angle,
        )


# ==============================================================================
# INSTANCED ARCHETYPES (Enterable Houses, Benches, Lamps, Dense Coco Towers)
# ==============================================================================

def build_bench_datablock(materials):
    """Ornate Coco wrought-iron and carved wood bench with plush cushion & warm side lantern (faces -Y)."""
    m = Mesh('Archetype | Bench')
    # Wooden seat, warm festive cushion & carved backrest
    m.box(0, 0, 0.46, 1.95, 0.56, 0.08, 'wood-dark')
    m.box(0, -0.02, 0.52, 1.74, 0.46, 0.05, 'wine')
    m.box(0, 0.24, 0.84, 1.95, 0.08, 0.48, 'wood-dark')
    m.box(0, 0.24, 1.09, 2.02, 0.10, 0.06, 'gold')
    # Decorative marigold accent blossoms along top backrest crest
    for sx in (-0.68, 0.0, 0.68):
        m.gem(sx, 0.22, 1.15, 0.11, 0.09, 0.08, 'petal3', 6, 3)
    # Iron legs & curved armrests
    for sx in (-0.86, 0.0, 0.86):
        m.box(sx, -0.20, 0.23, 0.08, 0.09, 0.46, 'iron')
        m.box(sx, 0.22, 0.46, 0.08, 0.09, 0.92, 'iron')
    for sx in (-0.95, 0.95):
        m.box(sx, 0.02, 0.65, 0.08, 0.56, 0.07, 'bronze')
        m.box(sx, -0.22, 0.55, 0.07, 0.07, 0.20, 'bronze')
    # Cozy warm lantern beside left armrest
    m.box(-1.12, 0.10, 0.42, 0.12, 0.12, 0.84, 'iron')
    m.box(-1.12, 0.10, 0.92, 0.18, 0.18, 0.26, 'amber')
    m.box(-1.12, 0.10, 1.09, 0.24, 0.24, 0.08, 'bronze')
    return m.to_datablock(materials)


def build_bistro_set_datablock(materials):
    """Charming Coco Café Bistro Table + Glowing Candle + Café de Olla Mugs + Wrought-Iron Chair (faces -Y)."""
    m = Mesh('Archetype | CafeBistro')
    # Round café bistro table positioned slightly in front of seat (-Y)
    m.drum(0.0, -0.66, 0.04, 0.28, 0.28, 0.08, 'iron', 8)
    m.drum(0.0, -0.66, 0.39, 0.06, 0.06, 0.68, 'iron', 8)
    m.drum(0.0, -0.66, 0.74, 0.48, 0.48, 0.06, 'marble-w', 12)
    m.hoop(0.0, -0.66, 0.74, 0.49, 0.04, 0.07, 'gold', 12)
    # Glowing table candle & two cozy terracotta coffee mugs + pastry plate
    m.drum(0.0, -0.66, 0.84, 0.06, 0.06, 0.14, 'ivory', 6)
    m.gem(0.0, -0.66, 0.96, 0.06, 0.06, 0.08, 'candle', 6, 3)
    m.drum(-0.22, -0.56, 0.83, 0.06, 0.06, 0.12, 'terracotta', 6)
    m.drum(0.22, -0.74, 0.83, 0.06, 0.06, 0.12, 'teal', 6)
    m.drum(0.18, -0.52, 0.79, 0.13, 0.13, 0.04, 'ochre', 8)
    # Cozy café bistro chair centered at (0, 0) facing -Y toward the table & view
    m.box(0, 0.0, 0.45, 0.56, 0.50, 0.07, 'rose')
    m.box(0, 0.24, 0.82, 0.56, 0.07, 0.66, 'wood-dark')
    m.box(0, 0.24, 1.16, 0.60, 0.09, 0.05, 'gold')
    for sx in (-0.23, 0.23):
        m.box(sx, -0.20, 0.22, 0.05, 0.05, 0.44, 'iron')
        m.box(sx, 0.22, 0.44, 0.05, 0.05, 0.88, 'iron')
    return m.to_datablock(materials)


def build_gazebo_bench_datablock(materials):
    """Enchanted Coco Wonderland Marigold Arch Gazebo Bench with hanging fairy lanterns (faces -Y)."""
    m = Mesh('Archetype | GazeboBench')
    # Ornate wooden & cushion bench base
    m.box(0, 0, 0.46, 2.1, 0.58, 0.08, 'wood-dark')
    m.box(0, -0.02, 0.52, 1.9, 0.48, 0.05, 'rose')
    m.box(0, 0.25, 0.86, 2.1, 0.08, 0.52, 'wood-dark')
    m.box(0, 0.25, 1.13, 2.18, 0.10, 0.06, 'gold')
    for sx in (-0.92, 0.0, 0.92):
        m.box(sx, -0.22, 0.23, 0.08, 0.09, 0.46, 'iron')
        m.box(sx, 0.24, 0.46, 0.08, 0.09, 0.92, 'iron')
    # Twin side marigold flower planter boxes + graceful wrought-iron fairy arch overhead!
    for sx in (-1.28, 1.28):
        m.box(sx, 0.05, 0.26, 0.44, 0.56, 0.52, 'terracotta')
        m.box(sx, 0.05, 0.54, 0.50, 0.62, 0.07, 'gold')
        m.gem(sx, 0.05, 0.68, 0.24, 0.24, 0.18, 'petal3', 6, 3)
        m.box(sx, 0.12, 1.48, 0.09, 0.09, 2.2, 'iron')
        lantern(m, sx * 0.82, 0.12, 2.12, 'amber', 0.54)
    # Overhead glowing marigold trellis arch
    arch(m, frame(0.0, 0.12, 0.0), 0.0, 2.28, 1.24, 0.85, 0.11, 0.24, 'bronze', segs=10)
    arch(m, frame(0.0, 0.12, 0.0), 0.0, 2.28, 1.16, 0.78, 0.06, 0.09, 'neon-gold', segs=10)
    for k in range(5):
        ang = pi * (k + 1) / 6
        m.gem(1.30 * cos(ang), 0.12, 2.34 + 0.90 * sin(ang), 0.14, 0.12, 0.12,
              'petal3' if k % 2 == 0 else 'fuchsia', 6, 3)
    return m.to_datablock(materials)


def build_street_lamp_datablock(materials, glow='amber'):
    m = Mesh(f'Archetype | Lamp_{glow}')
    _add_street_lamp_parts(m, 0, 0, 0, glow)
    return m.to_datablock(materials)


def build_lantern_datablock(materials, color='amber'):
    m = Mesh(f'Archetype | Lantern_{color}')
    _add_lantern_parts(m, 0, 0, 0, color, 1.0)
    return m.to_datablock(materials)


def build_rail_post_datablock(materials, lamp_color=None):
    tag = f'Capped_{lamp_color}' if lamp_color else 'Plain'
    m = Mesh(f'Archetype | RailPost_{tag}')
    _add_rail_post_parts(m, 0, 0, 0, 0.0, lamp_color, capped=bool(lamp_color))
    return m.to_datablock(materials)


def build_rail_post_run_datablock(materials, count, lamp_color, spacing=_RAIL_RUN_SPACING):
    m = Mesh(f'Archetype | RailRun{count}_{lamp_color}')
    for k in range(count):
        u = k * spacing
        _add_rail_post_parts(m, u, 0, 0, 0.0, lamp_color, capped=(k % 2 == 0))
        if k + 1 < count:
            _add_rail_balusters(m, (u, 0.0, 0.0), ((k + 1) * spacing, 0.0, 0.0), 0.0)
    return m.to_datablock(materials)


def build_rail_stair_run_datablock(materials, lamp_color, rise, run=HILL_RUN):
    tag = 'Up' if rise >= 0 else 'Down'
    m = Mesh(f'Archetype | RailRunStair{tag}_{lamp_color}')
    count = max(1, round(run / 2.4))
    pts = [((k / count) * run, 0.0, (k / count) * rise) for k in range(count + 1)]
    for k, (u, v, h) in enumerate(pts):
        _add_rail_post_parts(m, u, v, h, 0.0, lamp_color, capped=(k % 2 == 0))
        if k + 1 < len(pts):
            _add_rail_balusters(m, pts[k], pts[k + 1], 0.0, count=1)
    return m.to_datablock(materials)


def build_rail_switchback_stairs_datablock(materials, lamp_color='peach', rise=HILL_RISE, run=HILL_RUN):
    """Combined 4 sloped stair rails + 3 north landing rails + 2 upper south landing rails for one hillside tier."""
    m = Mesh(f'Archetype | RailRunSwitchback_{lamp_color}')
    mid = rise * 0.5
    for lx, z0 in ((0.0, 0.0), (FLIGHT_WIDTH, 0.0), (SWITCH_WIDTH - FLIGHT_WIDTH, rise), (SWITCH_WIDTH, rise)):
        rail(m, lx, 0.0, lx, run, z0, mid, lamp_color, sparse=True)
    for lx in (0.0, SWITCH_WIDTH):
        rail(m, lx, run, lx, run + LANDING, mid, sparse=True)
    rail(m, 0.0, run + LANDING, SWITCH_WIDTH, run + LANDING, mid, sparse=True)
    rail(m, 0.0, -LANDING, SWITCH_WIDTH, -LANDING, rise, lamp_color='peach', sparse=True)
    rail(m, SWITCH_WIDTH, -LANDING, SWITCH_WIDTH, 0.0, rise, sparse=True)
    return m.to_datablock(materials)


def build_baluster_datablock(materials):
    m = Mesh('Archetype | Baluster')
    m.box(0.0, 0.0, 0.44, 0.08, 0.08, 0.88, 'iron')
    return m.to_datablock(materials)


def build_corbel_datablock(materials, body='iron', accent='bronze'):
    m = Mesh('Archetype | Corbel')
    _add_corbel_parts(m, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, body=body, accent=accent)
    return m.to_datablock(materials)


def build_bridge_truss_datablock(materials):
    """Unit-normalized underside bridge truss bay (x,y in [-0.5,0.5], z in [-1.0,0.0])."""
    m = Mesh('Archetype | BridgeTruss')
    for sy in (-0.45, 0.45):
        m.box(0.0, sy, -0.06, 1.0, 0.08, 0.12, 'iron')
        m.box(0.0, sy, -0.94, 1.0, 0.08, 0.12, 'iron')
        for sx in (-0.46, 0.46):
            m.box(sx, sy, -0.50, 0.08, 0.08, 0.76, 'iron')
        m.sloped_beam((-0.44, sy, -0.90), (0.44, sy, -0.10), 0.035, -0.04, 0.08, 'bronze')
        m.sloped_beam((-0.44, sy, -0.10), (0.44, sy, -0.90), 0.035, -0.04, 0.08, 'bronze')
    m.box(0.0, 0.0, -0.94, 0.08, 0.82, 0.10, 'iron')
    return m.to_datablock(materials)


def build_bridge_bracket_datablock(materials):
    """Unit-normalized cantilevered underside support bracket (x in [0,1], y in [-0.5,0.5], z in [-1,0])."""
    m = Mesh('Archetype | BridgeBracket')
    for sy in (-0.44, 0.44):
        m.box(0.50, sy, -0.06, 1.0, 0.09, 0.12, 'iron')
        m.box(0.06, sy, -0.56, 0.12, 0.09, 0.88, 'iron')
        m.sloped_beam((0.08, sy, -0.92), (0.94, sy, -0.12), 0.045, -0.05, 0.10, 'bronze')
    m.box(0.06, 0.0, -0.88, 0.10, 0.80, 0.12, 'iron')
    return m.to_datablock(materials)


def build_arch_column_datablock(materials, shade, trim='gold'):
    """Unit-normalized grounded arch column (footprint 1x1, z in [0.0, 1.0])."""
    m = Mesh(f'Archetype | ArchCol_{shade}')
    m.box(0.0, 0.0, 0.04, 1.22, 1.22, 0.08, trim)
    m.box(0.0, 0.0, 0.50, 1.0, 1.0, 0.84, shade)
    m.box(0.0, 0.0, 0.96, 1.18, 1.18, 0.08, trim)
    return m.to_datablock(materials)


def build_pier_plinth_datablock(materials, body, trim):
    """Unit-normalized widened aqueduct pier base plinth (z in [0.0, 1.0])."""
    m = Mesh(f'Archetype | PierPlinth_{body}')
    m.box(0.0, 0.0, 0.275, 1.34, 1.26, 0.55, body)
    m.box(0.0, 0.0, 0.775, 1.18, 1.14, 0.45, trim)
    return m.to_datablock(materials)


def build_skybridge_hanger_pair_datablock(materials):
    """Paired vertical sky-bridge hanger rods at v = +-1.35 (z in [0.0, 1.0])."""
    m = Mesh('Archetype | SkybridgeHangerPair')
    for sy in (-1.35, 1.35):
        m.box(0.0, sy, 0.50, 0.14, 0.14, 1.0, 'iron')
        m.box(0.0, sy, 0.03, 0.24, 0.24, 0.06, 'gold')
        m.box(0.0, sy, 0.97, 0.24, 0.24, 0.06, 'gold')
    return m.to_datablock(materials)


def build_skybridge_rail_span_datablock(materials, span_len=20.0):
    """Paired 20m high-altitude sky-bridge side railing span at v = +-1.62."""
    m = Mesh('Archetype | SkybridgeRailSpan')
    for sy in (-1.62, 1.62):
        m.box(span_len * 0.5, sy, 0.93, span_len, 0.12, 0.12, 'bronze')
        m.box(span_len * 0.5, sy, 0.54, span_len, 0.08, 0.08, 'verdigris')
        for k in range(4):
            u = (k + 0.5) * (span_len / 4.0)
            m.box(u, sy, 0.48, 0.14, 0.14, 0.96, 'iron')
            if k % 2 == 0:
                m.box(u, sy, 1.03, 0.16, 0.16, 0.14, 'neon-gold')
    return m.to_datablock(materials)


def build_station_gallery_rail_bay_datablock(materials):
    """5.4m Estacion Central side-gallery open bronze railing bay (3 rails, 5 balusters, amber top trim)."""
    m = Mesh('Archetype | StationGalleryRailBay')
    m.box(0.0, 0.0, 0.04, 0.12, 5.4, 0.10, 'bronze')
    m.box(0.0, 0.0, 0.42, 0.08, 5.4, 0.08, 'iron')
    m.box(0.0, 0.0, 0.80, 0.12, 5.4, 0.10, 'bronze')
    for bi in range(5):
        by = -2.15 + bi * 1.075
        m.box(0.0, by, 0.42, 0.09, 0.09, 0.78, 'bronze')
    m.box(0.10, 0.0, 1.02, 0.14, 5.4, 0.10, 'amber')
    return m.to_datablock(materials)


def build_fountain_datablock(materials, radius=2.1, accent='aqua'):
    m = Mesh(f'Archetype | Fountain_{accent}')
    local_rng = random.Random(31041 + sum(ord(c) for c in accent))
    _add_fountain_parts(m, 0, 0, 0, radius, accent, rng=local_rng)
    return m.to_datablock(materials)


def build_planter_datablock(materials, w=1.3):
    m = Mesh('Archetype | Planter')
    local_rng = random.Random(42073)
    _add_planter_parts(m, 0, 0, 0, 0.0, w, rng=local_rng)
    return m.to_datablock(materials)


def build_pergola_post_datablock(materials):
    m = Mesh('Archetype | PergolaPost')
    _add_pergola_post_parts(m, 0, 0, 0, 0.0)
    return m.to_datablock(materials)


def build_pergola_datablock(materials, w, d, accent, fairy):
    m = Mesh(f'Archetype | Pergola_{accent}_{fairy}')
    hw, hd = w * 0.5, d * 0.5
    for sx in (-1, 1):
        for sy in (-1, 1):
            _add_pergola_post_parts(m, sx * hw, sy * hd, 0.0, 0.0)
    _add_pergola_canopy_parts(m, 0, 0, 0, w, d, 0.0, accent, fairy)
    return m.to_datablock(materials)


def build_flower_cluster_datablock(materials, count, base_size, seed):
    m = Mesh(f'Archetype | Flowers_{count}')
    local_rng = random.Random(seed)
    _add_flowers_parts(m, 0, 0, 0, base_size, count, rng=local_rng)
    return m.to_datablock(materials)


def build_bridge_petal_cluster_datablock(materials, width, length, count, seed, variant_idx=0):
    m = Mesh(f'Archetype | BridgePetals_{variant_idx}')
    local_rng = random.Random(seed)
    hw, hl = width * 0.5, length * 0.5
    for _ in range(count):
        lx = local_rng.uniform(-hw, hw)
        ly = local_rng.uniform(-hl, hl)
        lz = local_rng.uniform(-0.01, 0.035)
        petal(m, lx, ly, lz, local_rng.uniform(0.065, 0.175),
              local_rng.random() * 2 * pi, local_rng.choice(PETALS))
    return m.to_datablock(materials)


def build_skull_baluster_datablock(materials):
    m = Mesh('Archetype | SkullBaluster')
    _add_skull_baluster_parts(m, 0, 0, 0, 0.0)
    return m.to_datablock(materials)


def build_checkered_floor_strip_datablock(materials, cols=8, rows=2, tile=2.0):
    """Reusable 8x2 checkered marble floor strip (0.03m thick) for Grand Central Station."""
    m = Mesh('Archetype | CheckeredFloorStrip')
    half_x = (cols - 1) * tile * 0.5
    half_y = (rows - 1) * tile * 0.5
    for ix in range(cols):
        for iy in range(rows):
            tx = ix * tile - half_x
            ty = iy * tile - half_y
            m.box(tx, ty, 0.015, tile - 0.02, tile - 0.02, 0.03,
                  'marble-w' if (ix + iy) % 2 == 0 else 'marble-b')
    return m.to_datablock(materials)


def _add_market_stall_parts(mesh, x, y, z, cloth):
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
    _add_lantern_parts(mesh, x + 0.86, y - 0.62, z + 1.75, 'peach', 0.52)


def build_market_stall_datablock(materials, cloth):
    m = Mesh(f'Archetype | MarketStall_{cloth}')
    _add_market_stall_parts(m, 0, 0, 0, cloth)
    return m.to_datablock(materials)


def build_enterable_house_archetype(materials, spec):
    """
    Creates ONE shared Blender Mesh datablock for a fully hollow, enterable, furnished Coco house!
    Local coords: centered at (0, 0), ground floor at z=0, open doorway centered on -Y face!
    """
    name = spec['name']
    w = spec['w']
    d = spec['d']
    floors = spec['floors']
    paint = spec['paint']
    trim = spec['trim']
    roof = spec['roof']
    fairy = spec['fairy']
    interior_kind = spec['interior']
    interior_wall = spec['inwall']
    door_w = spec.get('door_w', 1.66)
    door_h = 2.38
    wall_t = 0.26
    story = spec.get('story', 3.05)
    h = floors * story

    m = Mesh(f'Archetype | House_{name}')

    # Ground-floor hollow room shell (cleanly raised above deck paving; collision registered per instance)
    build_hollow_room_shell(
        m, 0, 0, 0, w, d, story,
        wall_t=wall_t, door_w=door_w, door_h=door_h,
        wall_mat=paint, floor_mat='wood-floor', ceiling_mat='wood-dark',
        side_lining_mat=interior_wall, back_lining_mat=interior_wall, front_lining_mat=interior_wall,
        floor_z=0.088, floor_t=0.04, floor_inset=0.44,
        ceiling_z=story - 0.10, ceiling_t=0.18,
        lining_inset=0.45, lining_h_inset=0.2, front_lining_inset=0.18,
        register_room=False,
    )
    # Plinth base outside (split around doorway, offset slightly above z=0 to avoid coplanar bottom with walls)
    seg = (w - door_w) / 2
    for side in (-1, 1):
        u = side * (door_w / 2 + seg / 2)
        m.box(u, -d / 2 - 0.04, 0.19, seg + 0.06, 0.14, 0.34, 'basalt')
    # Ornate arched doorway jambs & glowing porch lantern
    for side in (-1, 1):
        m.box(side * (door_w / 2 + 0.09), -d / 2 - 0.05, door_h / 2, 0.18, 0.18, door_h + 0.16, trim)
    m.box(0, -d / 2 - 0.05, door_h + 0.10, door_w + 0.36, 0.20, 0.22, trim)
    m.box(0, -d / 2 - 0.14, door_h + 0.24, door_w + 0.18, 0.08, 0.09, fairy)

    # Interior warm glowing pendant chandelier hanging from ceiling
    m.box(0, 0.0, story - 0.35, 0.06, 0.06, 0.42, 'iron')
    m.drum(0, 0.0, story - 0.62, 0.22, 0.22, 0.26, 'amber', 6, 1.15)
    m.drum(0, 0.0, story - 0.47, 0.28, 0.28, 0.07, 'gold', 6)

    # Interior rug in center (walkable, cleanly above +0.108m wood floor!)
    m.box(0, -0.05, 0.140, min(2.1, w - 1.8), min(1.8, d - 1.8), 0.02, 'carpet')

    # Furnishings tucked near back wall (y > d/2 - 1.1) and side corners so center stays 100% navigable!
    by = d / 2 - 0.68
    if interior_kind == 'ofrenda':
        # Cozy Mexican family ofrenda altar on back wall!
        m.box(0, by, 0.42, 1.9, 0.68, 0.78, 'wine')
        m.box(0, by + 0.10, 0.96, 1.4, 0.42, 0.32, 'rose')
        m.box(0, by + 0.24, 1.48, 0.62, 0.08, 0.74, 'gold')
        m.box(0, by + 0.20, 1.48, 0.48, 0.06, 0.58, 'indigo')
        for cx in (-0.72, -0.36, 0.36, 0.72):
            candle(m, cx, by - 0.14, 0.82, 0.22, 0.045)
        for cx in (-0.52, 0.0, 0.52):
            m.gem(cx, by - 0.06, 0.88, 0.18, 0.16, 0.12, 'petal3', 6, 3)
        # Side wooden bench/table
        m.box(-w / 2 + 0.65, 0.0, 0.42, 0.52, 1.35, 0.08, 'wood-dark')
        m.box(-w / 2 + 0.65, -0.52, 0.21, 0.08, 0.08, 0.42, 'wood-dark')
        m.box(-w / 2 + 0.65, 0.52, 0.21, 0.08, 0.08, 0.42, 'wood-dark')
    elif interior_kind == 'cafe':
        # Espresso bar counter at back wall + hanging cup rack + glowing menu
        m.box(0, by - 0.08, 0.52, w - 1.2, 0.65, 0.96, 'wood-dark')
        m.box(0, by - 0.08, 1.03, w - 1.12, 0.74, 0.08, 'marble-w')
        m.box(-0.65, by - 0.05, 1.26, 0.55, 0.38, 0.38, 'bronze')
        m.box(0.55, by - 0.05, 1.20, 0.72, 0.42, 0.26, 'glass-aqua')
        m.box(0, d / 2 - 0.32, 2.05, 1.8, 0.08, 0.72, 'basalt')
        m.box(0, d / 2 - 0.36, 2.05, 1.64, 0.04, 0.58, 'amber')
    elif interior_kind == 'bakery':
        # Panadería shelves & glowing oven at back
        m.box(0, by, 0.48, w - 1.2, 0.66, 0.92, 'sand')
        m.box(0, by, 0.96, w - 1.1, 0.72, 0.08, 'ivory')
        for bx in (-0.85, -0.28, 0.28, 0.85):
            m.gem(bx, by - 0.05, 1.08, 0.22, 0.18, 0.11, 'ochre', 6, 3)
        m.box(0, d / 2 - 0.42, 1.78, 1.4, 0.35, 0.75, 'terracotta')
        m.box(0, d / 2 - 0.56, 1.72, 0.92, 0.08, 0.45, 'peach')
    elif interior_kind == 'guitar':
        # Guitar artisan shop: workbench & glowing colorful guitars mounted on back wall!
        m.box(0, by, 0.46, w - 1.3, 0.62, 0.86, 'wood-dark')
        for gx, gcol in ((-0.9, 'ivory'), (-0.3, 'gold'), (0.3, 'coral'), (0.9, 'aqua')):
            m.gem(gx, d / 2 - 0.36, 1.55, 0.19, 0.07, 0.26, gcol, 8, 3)
            m.box(gx, d / 2 - 0.36, 1.98, 0.06, 0.05, 0.48, 'wood-dark')
    elif interior_kind == 'florist':
        # Glowing flower & candle boutique
        m.box(0, by, 0.42, w - 1.3, 0.68, 0.80, 'teal')
        for fx in (-0.95, -0.32, 0.32, 0.95):
            m.drum(fx, by - 0.04, 0.96, 0.24, 0.24, 0.28, 'bronze', 6)
            m.gem(fx, by - 0.04, 1.18, 0.26, 0.24, 0.18, RNG.choice(PETALS), 6, 3)
        for cx in (-1.2, 1.2):
            candle(m, cx, by - 0.10, 0.85, 0.26, 0.05)
    elif interior_kind == 'bookshop':
        # Tall colorful bookshelves along back wall & glowing painting
        m.box(0, d / 2 - 0.48, 1.25, w - 1.1, 0.42, 2.35, 'wood-dark')
        for tier in (0.45, 0.95, 1.45, 1.95):
            for bi, bcol in enumerate(('rose', 'aqua', 'gold', 'violet', 'coral', 'mint')):
                m.box(-1.05 + bi * 0.42, d / 2 - 0.62, tier, 0.34, 0.16, 0.32, bcol)
    else:
        # Cantina / Lounge bar counter with glowing neon back-bar
        m.box(0, by, 0.50, w - 1.2, 0.66, 0.96, 'wine')
        m.box(0, by, 1.00, w - 1.1, 0.72, 0.08, 'gold')
        m.box(0, d / 2 - 0.34, 1.75, w - 1.5, 0.12, 0.95, 'indigo')
        for bx, bcol in ((-0.75, 'aqua'), (-0.25, 'fuchsia'), (0.25, 'amber'), (0.75, 'orchid')):
            m.drum(bx, d / 2 - 0.44, 1.55, 0.08, 0.08, 0.36, bcol, 6)

    # Interior glowing window frames on ground floor side/front walls
    for side in (-1, 1):
        m.box(side * (w / 2 + 0.04), 0.1, 1.58, 0.09, 0.88, 1.15, 'amber')
        m.box(side * (w / 2 - wall_t - 0.04), 0.1, 1.58, 0.06, 0.82, 1.08, 'cream')
    # Front flanking ground-floor windows if wide enough
    if seg > 1.05:
        for side in (-1, 1):
            u = side * (door_w / 2 + seg / 2)
            m.box(u, -d / 2 - 0.04, 1.58, 0.62, 0.10, 0.96, 'amber')
            m.box(u, -d / 2 + wall_t + 0.04, 1.58, 0.58, 0.06, 0.90, 'cream')

    # Upper floors (solid stylish upper stories with balconies, windows, domes & Coco fairy lights!)
    if floors > 1:
        uh = (floors - 1) * story
        m.box(0, 0, story + 0.03 + (uh - 0.03) / 2, w - 0.06, d - 0.06, uh - 0.03, paint)
        for st in range(1, floors):
            tz = st * story
            m.box(0, 0, tz - 0.09, w + 0.18, d + 0.18, 0.12, trim)
            # Front windows + Juliet balcony on 2nd floor
            for u in (-w * 0.27, 0.0, w * 0.27):
                wcol = RNG.choice(WINDOWS[:7])
                m.box(u, -d / 2 - 0.05, tz + 1.52, 0.72, 0.12, 1.16, wcol)
                m.box(u, -d / 2 - 0.08, tz + 0.90, 0.88, 0.22, 0.09, trim)
            if st == 1:
                bw = w * 0.64
                m.box(0, -d / 2 - 0.42, tz + 0.08, bw, 0.86, 0.16, trim)
                # Underside support corbels under cantilevered Juliet balcony
                for cx_c in (-bw * 0.40, 0.0, bw * 0.40):
                    _add_corbel_parts(m, cx_c, -d / 2, tz, angle=0.0, width=0.85, depth=0.78, height=0.68)
                # Open wrought-iron balcony railing (bottom rail, top rail, side returns & balusters)
                m.box(0, -d / 2 - 0.82, tz + 0.20, bw, 0.08, 0.08, 'iron')
                m.box(0, -d / 2 - 0.82, tz + 0.90, bw, 0.09, 0.08, 'iron')
                for b_side in (-1, 1):
                    sx_r = b_side * (bw * 0.5 - 0.04)
                    m.box(sx_r, -d / 2 - 0.44, tz + 0.90, 0.08, 0.80, 0.08, 'iron')
                    m.box(sx_r, -d / 2 - 0.42, tz + 0.55, 0.08, 0.08, 0.72, 'iron')
                n_bal = 7
                for bi in range(n_bal):
                    bx_r = -bw * 0.5 + 0.06 + (bw - 0.12) * (bi / (n_bal - 1))
                    m.box(bx_r, -d / 2 - 0.82, tz + 0.55, 0.08, 0.08, 0.72, 'iron')
                m.box(0, -d / 2 - 0.84, tz + 0.98, w * 0.66, 0.09, 0.08, fairy)
            # Side & back windows
            for side in (-1, 1):
                m.box(side * (w / 2 + 0.04), 0, tz + 1.52, 0.09, 0.82, 1.12, RNG.choice(WINDOWS[:7]))
                m.box(side * w * 0.24, d / 2 + 0.04, tz + 1.52, 0.72, 0.09, 1.12, RNG.choice(WINDOWS[:7]))

    # Roof cornice, parapet, optional cupola/dome & SIGNATURE COCO FAIRY-LIGHT EAVE OUTLINES!
    m.box(0, 0, h - 0.12, w + 0.24, d + 0.24, 0.16, trim)
    m.box(0, 0, h + 0.17, w + 0.52, d + 0.50, 0.28, roof)
    # Glowing fairy-light neon strips & corner bulbs tracing ALL 4 roof eaves (signature Images 2, 3, 9, 10!)
    hw, hd = w / 2 + 0.31, d / 2 + 0.30
    m.box(0, -hd, h + 0.18, w + 0.58, 0.09, 0.11, fairy)
    m.box(0, hd, h + 0.18, w + 0.58, 0.09, 0.11, fairy)
    m.box(-hw, 0, h + 0.18, 0.09, d + 0.44, 0.11, fairy)
    m.box(hw, 0, h + 0.18, 0.09, d + 0.44, 0.11, fairy)
    # Rooftop turret or cupola dome on half the archetypes
    if spec.get('dome'):
        m.drum(0, 0.1, h + 0.72, w * 0.26, d * 0.26, 0.92, trim, 8, 0.88)
        m.gem(0, 0.1, h + 1.48, w * 0.25, d * 0.25, 0.65, spec['dome'], 8, 4)
        m.box(0, 0.1, h + 2.22, 0.18, 0.18, 0.22, 'neon-gold')
    elif spec.get('penthouse'):
        m.box(w * 0.12, d * 0.12, h + 0.80, w * 0.54, d * 0.52, 1.02, spec['penthouse'])
        m.box(w * 0.12, d * 0.12, h + 1.38, w * 0.60, d * 0.58, 0.14, roof)
        m.box(w * 0.12, d * 0.12 - d * 0.33, h + 1.39, w * 0.62, 0.08, 0.09, 'neon-gold')
    # Warm exterior porch lantern beside entrance
    lantern(m, door_w / 2 + 0.36, -d / 2 - 0.22, 2.15, 'amber', 0.65)
    return m.to_datablock(materials)


HOUSE_SPECS = [
    {'name': 'Ofrenda_Rose', 'w': 4.6, 'd': 4.2, 'floors': 2, 'paint': 'rose', 'trim': 'plaster', 'roof': 'wine', 'fairy': 'fuchsia', 'interior': 'ofrenda', 'inwall': 'interior-wall', 'dome': 'teal'},
    {'name': 'Cafe_Ochre', 'w': 4.6, 'd': 4.2, 'floors': 2, 'paint': 'ochre', 'trim': 'ivory', 'roof': 'basalt', 'fairy': 'neon-gold', 'interior': 'cafe', 'inwall': 'interior-warm', 'penthouse': 'coral'},
    {'name': 'Bakery_Coral', 'w': 4.6, 'd': 4.2, 'floors': 2, 'paint': 'coral', 'trim': 'sand', 'roof': 'indigo', 'fairy': 'peach', 'interior': 'bakery', 'inwall': 'interior-wall', 'penthouse': 'pink'},
    {'name': 'Guitar_Teal', 'w': 4.6, 'd': 4.2, 'floors': 2, 'paint': 'teal', 'trim': 'gold', 'roof': 'wine', 'fairy': 'aqua', 'interior': 'guitar', 'inwall': 'interior-teal', 'dome': 'rose'},
    {'name': 'Florist_Magenta', 'w': 4.6, 'd': 4.2, 'floors': 3, 'paint': 'magenta', 'trim': 'plaster', 'roof': 'basalt', 'fairy': 'neon-gold', 'interior': 'florist', 'inwall': 'interior-rose', 'dome': 'indigo'},
    {'name': 'Books_Indigo', 'w': 4.6, 'd': 4.2, 'floors': 2, 'paint': 'indigo', 'trim': 'lilac', 'roof': 'bronze', 'fairy': 'orchid', 'interior': 'bookshop', 'inwall': 'interior-wall', 'penthouse': 'teal'},
    {'name': 'Cantina_Jade', 'w': 4.6, 'd': 4.2, 'floors': 3, 'paint': 'jade', 'trim': 'sand', 'roof': 'wine', 'fairy': 'fuchsia', 'interior': 'cantina', 'inwall': 'interior-warm', 'dome': 'coral'},
    {'name': 'Villa_Blue', 'w': 4.6, 'd': 4.2, 'floors': 2, 'paint': 'blue', 'trim': 'ivory', 'roof': 'basalt', 'fairy': 'aqua', 'interior': 'ofrenda', 'inwall': 'interior-teal', 'penthouse': 'ochre'},
    {'name': 'Casa_Terracotta', 'w': 4.6, 'd': 4.2, 'floors': 3, 'paint': 'terracotta', 'trim': 'gold', 'roof': 'indigo', 'fairy': 'neon-red', 'interior': 'cafe', 'inwall': 'interior-warm', 'dome': 'magenta'},
    {'name': 'Atelier_Lilac', 'w': 4.6, 'd': 4.2, 'floors': 2, 'paint': 'lilac', 'trim': 'plaster', 'roof': 'wine', 'fairy': 'violet', 'interior': 'bookshop', 'inwall': 'interior-rose', 'penthouse': 'cyan'},
    # Wide archetypes (for Lantern Quarter & wider plazas)
    {'name': 'Wide_Rose', 'w': 5.6, 'd': 4.8, 'floors': 2, 'paint': 'rose', 'trim': 'gold', 'roof': 'indigo', 'fairy': 'fuchsia', 'interior': 'guitar', 'inwall': 'interior-wall', 'dome': 'aqua'},
    {'name': 'Wide_Jade', 'w': 5.6, 'd': 4.8, 'floors': 3, 'paint': 'jade', 'trim': 'plaster', 'roof': 'wine', 'fairy': 'neon-gold', 'interior': 'cafe', 'inwall': 'interior-warm', 'dome': 'coral'},
]

_HOUSE_SPECS_BY_NAME = {spec['name']: spec for spec in HOUSE_SPECS}


def _derive_house_specs(prefix, base_names, overrides=None, per_spec=None):
    overrides = overrides or {}
    per_spec = per_spec or {}
    derived = []
    for base_name in base_names:
        base = _HOUSE_SPECS_BY_NAME[base_name]
        spec = {k: v for k, v in base.items() if k not in ('dome', 'penthouse')}
        spec['name'] = f'{prefix}_{base_name.split("_", 1)[1]}'
        spec.update(overrides)
        if base_name in per_spec:
            spec.update(per_spec[base_name])
        derived.append(spec)
    return derived


# Single-story tall terrace houses (total roof height 4.53m < 4.88m underside of upper hillside slab — ZERO vertical clipping!)
TERRACE_HOUSE_SPECS = _derive_house_specs(
    'Terrace',
    ('Ofrenda_Rose', 'Cafe_Ochre', 'Bakery_Coral', 'Guitar_Teal',
     'Florist_Magenta', 'Books_Indigo', 'Cantina_Jade', 'Villa_Blue'),
    overrides={'floors': 1, 'story': 4.25},
)

# 2-story flat-cornice houses (total height 6.38m < 7.58m underside of z+8.1m Lantern/Gallery Balconies!)
UNDER_BALCONY_SPECS = _derive_house_specs(
    'Under',
    ('Ofrenda_Rose', 'Cafe_Ochre', 'Bakery_Coral', 'Guitar_Teal',
     'Books_Indigo', 'Villa_Blue'),
    overrides={'floors': 2},
    per_spec={'Villa_Blue': {'interior': 'cantina'}},
)

WIDE_UNDER_SPECS = _derive_house_specs(
    'WideUnder',
    ('Wide_Rose', 'Wide_Jade'),
    overrides={'floors': 2},
)


def build_skyline_tower_archetypes(materials, count=6):
    """
    Creates ultra-dense vertical Coco city spire archetypes (inspired by Images 1, 2, 3, 9, 10!).
    Each spire rises 55–120m from a stepped pyramid/arch base with dozens of stacked crooked
    colorful glowing houses, fairy-light rooflines, domes, and upper iron scaffolding/cranes!
    Instancing 6 shared datablocks varied by yaw rotation and scale creates a jaw-dropping
    infinite vertical wonderland with tiny GLB size and minimal draw calls!
    """
    towers = []
    local_rng = random.Random(77319)
    for idx in range(count):
        m = Mesh(f'Archetype | CocoSpire_{idx:02d}')
        tiers = 6 + (idx % 4)
        base_r = 9.0 + (idx % 3) * 2.5
        # Dramatic stepped Aztec/colonial arch base
        m.box(0, 0, 5.0, base_r * 1.9, base_r * 1.9, 10.0, 'basalt')
        m.box(0, 0, 10.3, base_r * 2.05, base_r * 2.05, 0.7, 'bronze')
        # Glowing basal arches
        for a in range(4):
            ang = a * pi / 2
            pt = frame(0, 0, ang)
            m.box(*pt(0, -base_r * 0.97, 5.2), base_r * 0.75, 0.4, 5.8, 'amber', ang)
        z = 10.6
        for t in range(tiers):
            frac = t / max(1, tiers - 1)
            # Coco towers flare out slightly mid-way like organic stacked neighborhoods, then taper!
            spread = base_r * (1.05 + 0.35 * sin(frac * pi) - 0.35 * frac)
            tier_h = 8.5 + local_rng.uniform(-1.0, 2.5)
            # Supporting iron/stone platform slab + cantilevered struts
            m.box(0, 0, z - 0.4, spread * 1.9, spread * 1.9, 0.8, 'slate')
            m.box(0, 0, z - 0.42, spread * 1.98, spread * 1.98, 0.18,
                  FAIRY_LIGHTS[(idx + t) % len(FAIRY_LIGHTS)])
            # Central structural core column (offset above platform slab to avoid coplanar faces)
            m.box(0, 0, z + 0.04 + (tier_h - 0.08) * 0.5, spread * 0.95, spread * 0.95, tier_h - 0.08, 'basalt')
            # Cluster of 6-9 crooked colorful glowing houses wrapped tightly around this tier!
            n_houses = 6 + (t % 3)
            for k in range(n_houses):
                ang = (k / n_houses) * 2 * pi + t * 0.42 + local_rng.uniform(-0.18, 0.18)
                rad = spread * local_rng.uniform(0.55, 0.92)
                hx, hy = rad * cos(ang), rad * sin(ang)
                hw = local_rng.uniform(4.2, 6.8)
                hd = local_rng.uniform(3.8, 5.6)
                hh = local_rng.uniform(5.2, 9.2)
                paint = local_rng.choice(FACADES)
                fairy = local_rng.choice(FAIRY_LIGHTS)
                hz = z + 0.06 + k * 0.06 + local_rng.uniform(0.0, 1.5)
                m.box(hx, hy, hz + hh / 2, hw, hd, hh, paint, ang)
                # Signature Coco glowing neon fairy-light roofline!
                m.box(hx, hy, hz + hh + 0.16, hw + 0.36, hd + 0.36, 0.24, fairy, ang)
                # Glowing windows on outer faces
                pt = frame(hx, hy, ang)
                for wy in (-hd * 0.51, hd * 0.51):
                    for wu in (-hw * 0.25, hw * 0.25):
                        m.box(*pt(wu, wy, hz + hh * 0.55), 0.95, 0.14, 1.35, local_rng.choice(WINDOWS[:7]), ang)
                for wx in (-hw * 0.51, hw * 0.51):
                    m.box(*pt(wx, 0, hz + hh * 0.55), 0.14, 0.95, 1.35, local_rng.choice(WINDOWS[:7]), ang)
                # Occasional glowing dome on corner house
                if k % 3 == 0:
                    m.gem(hx, hy, hz + hh + 1.25, hw * 0.28, hd * 0.28, 1.25,
                          local_rng.choice(('rose', 'teal', 'indigo', 'ochre')), 6, 3)
                    m.box(hx, hy, hz + hh + 2.55, 0.35, 0.35, 0.35, 'neon-gold')
            z += tier_h
        # Crown cathedral dome or iconic Coco top construction crane (Image 1!)
        if idx % 3 == 0:
            # Glowing iron spire + tiny construction crane silhouette at very top (Image 1!)
            m.box(0, 0, z + 6.0, 1.1, 1.1, 12.0, 'iron')
            m.box(3.5, 0, z + 11.8, 11.0, 0.7, 0.7, 'iron', 0.15)
            m.box(8.5, 0.6, z + 12.0, 0.55, 0.55, 0.55, 'aqua')
            m.box(-1.8, -0.2, z + 12.0, 0.55, 0.55, 0.55, 'fuchsia')
        else:
            m.drum(0, 0, z + 2.2, 4.4, 4.4, 4.4, 'indigo', 8, 0.85)
            m.gem(0, 0, z + 6.4, 3.8, 3.8, 3.4, local_rng.choice(('teal', 'rose', 'magenta')), 8, 4)
            m.box(0, 0, z + 10.2, 0.55, 0.55, 0.95, 'neon-gold')
        towers.append(m.to_datablock(materials))
    return towers


def build_barrio_cluster_archetypes(materials, count=6):
    """
    Compact stacked Coco hillside house clusters (12m footprint, 16-36m tall) used to pack
    every inner gap between alleys and plazas so the city feels astonishingly dense (Images 2, 3, 9)!
    """
    clusters = []
    local_rng = random.Random(55109)
    for idx in range(count):
        m = Mesh(f'Archetype | CocoCluster_{idx:02d}')
        # Stone arch foundation rising from abyss up to street heights
        m.box(0, 0, 8.0, 9.5, 9.5, 22.0, 'basalt')
        m.box(0, 0, 19.2, 10.4, 10.4, 0.6, 'bronze')
        z = 19.5
        for tier in range(3 + (idx % 2)):
            spread = 4.6 - tier * 0.55
            for k in range(4):
                ang = k * pi / 2 + tier * 0.55 + local_rng.uniform(-0.22, 0.22)
                hx = spread * cos(ang) * local_rng.uniform(0.55, 0.95)
                hy = spread * sin(ang) * local_rng.uniform(0.55, 0.95)
                hw = local_rng.uniform(3.8, 5.4)
                hd = local_rng.uniform(3.4, 4.8)
                hh = local_rng.uniform(4.1, 4.95)
                paint = local_rng.choice(FACADES)
                fairy = local_rng.choice(FAIRY_LIGHTS)
                hz = z + 0.08 + tier * 0.11 + k * 0.07
                m.box(hx, hy, hz + hh / 2, hw, hd, hh, paint, ang)
                m.box(hx, hy, hz + hh + 0.14, hw + 0.30, hd + 0.30, 0.20, fairy, ang)
                pt = frame(hx, hy, ang)
                for wy in (-hd * 0.51, hd * 0.51):
                    m.box(*pt(0, wy, hz + hh * 0.55), 0.9, 0.12, 1.2, local_rng.choice(WINDOWS[:7]), ang)
                for wx in (-hw * 0.51, hw * 0.51):
                    m.box(*pt(wx, 0, hz + hh * 0.55), 0.12, 0.9, 1.2, local_rng.choice(WINDOWS[:7]), ang)
            z += 5.4
        m.drum(0, 0, z + 1.4, 2.2, 2.2, 2.4, 'gold', 8, 0.85)
        m.gem(0, 0, z + 3.8, 2.0, 2.0, 1.9, local_rng.choice(('rose', 'teal', 'indigo', 'magenta')), 8, 4)
        m.box(0, 0, z + 5.9, 0.35, 0.35, 0.45, 'neon-gold')
        clusters.append(m.to_datablock(materials))
    return clusters


class Archetypes:
    """Registry of shared Blender mesh datablocks for instant instancing."""

    def __init__(self, materials):
        self.materials = materials
        self._id_counter = 0
        self.bench = build_bench_datablock(materials)
        self.bistro = build_bistro_set_datablock(materials)
        self.gazebo_bench = build_gazebo_bench_datablock(materials)
        self.lamps = {c: build_street_lamp_datablock(materials, c) for c in ('amber', 'aqua', 'peach', 'fuchsia')}
        self.lanterns = {c: build_lantern_datablock(materials, c) for c in ('amber', 'aqua', 'peach')}
        rail_colors = ('aqua', 'amber', 'peach', 'fuchsia', 'neon-gold')
        self.rail_post_plain = build_rail_post_datablock(materials, None)
        self.rail_post_capped = {c: build_rail_post_datablock(materials, c) for c in rail_colors}
        self.rail_post_runs = {
            n: {c: build_rail_post_run_datablock(materials, n, c) for c in rail_colors}
            for n in (2, 3, 4, 5, 8)
        }
        self.rail_stair_up = build_rail_stair_run_datablock(materials, 'peach', HILL_RISE * 0.5)
        self.rail_stair_down = build_rail_stair_run_datablock(materials, 'peach', -HILL_RISE * 0.5)
        self.rail_switchback_stairs = build_rail_switchback_stairs_datablock(materials)
        self.baluster = build_baluster_datablock(materials)
        self.corbel = build_corbel_datablock(materials)
        self.bridge_truss = build_bridge_truss_datablock(materials)
        self.bridge_bracket = build_bridge_bracket_datablock(materials)
        self.arch_columns = {
            shade: build_arch_column_datablock(materials, shade, trim)
            for shade, trim in (('iron', 'gold'), ('basalt', 'slate'), ('indigo', 'gold'), ('bronze', 'gold'))
        }
        self.pier_plinths = {
            'wine': build_pier_plinth_datablock(materials, 'wine', 'ochre'),
            'basalt': build_pier_plinth_datablock(materials, 'basalt', 'slate'),
        }
        self.skybridge_hanger_pair = build_skybridge_hanger_pair_datablock(materials)
        self.skybridge_rail_span = build_skybridge_rail_span_datablock(materials, 20.0)
        self.station_gallery_rail_bay = build_station_gallery_rail_bay_datablock(materials)
        self.fountains = {acc: (2.1, build_fountain_datablock(materials, 2.1, acc)) for acc in ('aqua', 'amber', 'fuchsia')}
        self.planter = (1.3, build_planter_datablock(materials, 1.3))
        self.skull_baluster = build_skull_baluster_datablock(materials)
        self.checkered_floor_strip = build_checkered_floor_strip_datablock(materials)
        self.pergola_post = build_pergola_post_datablock(materials)
        self.pergolas = {
            ('neon-gold', 'amber'): (8.2, 3.6, build_pergola_datablock(materials, 8.2, 3.6, 'neon-gold', 'amber')),
            ('neon-gold', 'fuchsia'): (7.2, 5.2, build_pergola_datablock(materials, 7.2, 5.2, 'neon-gold', 'fuchsia')),
            ('peach', 'amber'): (5.2, 3.2, build_pergola_datablock(materials, 5.2, 3.2, 'peach', 'amber')),
            ('aqua', 'fuchsia'): (5.2, 3.2, build_pergola_datablock(materials, 5.2, 3.2, 'aqua', 'fuchsia')),
            ('neon-gold', 'aqua'): (7.0, 4.2, build_pergola_datablock(materials, 7.0, 4.2, 'neon-gold', 'aqua')),
        }
        self.bridge_petal_clusters = [
            build_bridge_petal_cluster_datablock(materials, 2.7, 2.52, 96, 71001 + i, i)
            for i in range(2)
        ]
        self.flower_clusters = {
            6: (0.24, build_flower_cluster_datablock(materials, 6, 0.24, 61001)),
            12: (0.28, build_flower_cluster_datablock(materials, 12, 0.28, 61002)),
            18: (0.32, build_flower_cluster_datablock(materials, 18, 0.32, 61003)),
        }
        self.market_stalls = {c: build_market_stall_datablock(materials, c) for c in ('indigo', 'pink', 'teal')}
        self.houses = []
        self.wide_houses = []
        for spec in HOUSE_SPECS:
            db = build_enterable_house_archetype(materials, spec)
            entry = (spec, db)
            if spec['w'] > 5.0:
                self.wide_houses.append(entry)
            else:
                self.houses.append(entry)
        self.terrace_houses = [(s, build_enterable_house_archetype(materials, s)) for s in TERRACE_HOUSE_SPECS]
        self.under_balcony_houses = [(s, build_enterable_house_archetype(materials, s)) for s in UNDER_BALCONY_SPECS]
        self.wide_under_houses = [(s, build_enterable_house_archetype(materials, s)) for s in WIDE_UNDER_SPECS]
        self.spires = build_skyline_tower_archetypes(materials, count=6)
        self.clusters = build_barrio_cluster_archetypes(materials, count=6)
        self.spire_radii = [max(sqrt(v.co.x ** 2 + v.co.y ** 2) for v in db.vertices) for db in self.spires]
        self.cluster_radii = [max(sqrt(v.co.x ** 2 + v.co.y ** 2) for v in db.vertices) for db in self.clusters]

    def next_id(self):
        val = self._id_counter
        self._id_counter += 1
        return val


def place_enterable_house(collection, layout, archetypes, x, y, z, angle=0.0, wide=False,
                          variant=None, name_prefix='House', room_label=None, tier=None):
    """Places an instanced enterable house AND registers its hollow walls, doorway, and interior."""
    if tier == 'terrace':
        pool = archetypes.terrace_houses
    elif tier == 'under_balcony':
        pool = archetypes.under_balcony_houses
    elif tier == 'wide_under':
        pool = archetypes.wide_under_houses
    else:
        pool = archetypes.wide_houses if wide else archetypes.houses
    idx = (variant if variant is not None else RNG.randrange(len(pool))) % len(pool)
    spec, db = pool[idx]
    spawn_instance(collection, db, f'{name_prefix}_{spec["name"]}_{len(layout.interiors):04d}', (x, y, z), angle)
    label = room_label or f'Casa · {spec["name"].split("_")[0]}'
    story = spec.get('story', 3.05)
    layout.add_enterable_room(
        label, x, y, z, spec['w'], spec['d'], spec['floors'] * story, angle,
        wall_t=0.26, door_w=spec.get('door_w', 1.66), door_front=True, door_back=False, extra_thresh=1.35,
    )
    return spec


def facing_yaw(angle):
    """Converts a Blender Z rotation (local -Y forward) into Three.js facing yaw."""
    return atan2(sin(angle), -cos(angle))


def _place_seat(collection, layout, datablock, obj_name, seat_id, name, x, y, z, angle, seat_label):
    spawn_instance(collection, datablock, obj_name, (x, y, z), angle)
    layout.add_bench(seat_id, name, x, y, z, facing_yaw(angle), seat_label)


def place_bench(collection, layout, archetypes, bench_id, name, x, y, z, angle=0.0, seat_label='Sit & Rest', runtime=False):
    """Places an ornate sit-able bench; local bench faces -Y so seated player looks along angle + pi.
    When runtime=True, registers bench metadata without spawning a static Blender mesh instance or box collider.
    """
    if runtime:
        layout.add_bench(bench_id, name, x, y, z, facing_yaw(angle), seat_label, runtime=True)
    else:
        _place_seat(collection, layout, archetypes.bench, f'Bench_{bench_id}', bench_id, name, x, y, z, angle, seat_label)
        layout.block_obb(x, y, 0.86, 0.22, angle, z, z + 0.95)


def place_bistro_seat(collection, layout, archetypes, seat_id, name, x, y, z, angle=0.0, seat_label='Sit at Café Bistro'):
    """Places a cozy Café Bistro Table & Chair set; player can sit with warm coffee & candle."""
    _place_seat(collection, layout, archetypes.bistro, f'Bistro_{seat_id}', seat_id, name, x, y, z, angle, seat_label)
    # Compact collision just on the round bistro table pedestal so player never walks through the table
    pt = frame(x, y, angle)
    tx, ty, _ = pt(0.0, -0.66, z)
    layout.circles.append((tx, ty, 0.42, z, z + 0.85))


def place_gazebo_bench(collection, layout, archetypes, bench_id, name, x, y, z, angle=0.0, seat_label='Sit in Flower Gazebo'):
    """Places an enchanted marigold flower-arch gazebo bench for dreamy wonderland resting!"""
    _place_seat(collection, layout, archetypes.gazebo_bench, f'Gazebo_{bench_id}', bench_id, name, x, y, z, angle, seat_label)
    layout.block_obb(x, y, 1.05, 0.24, angle, z, z + 0.95)
