"""Deterministic, original Blender geometry for the playable district (metres, +Y north).

Run with Blender 5.x or execute this file and call build()/export() through Blender MCP.
"""
import heapq
import json
import random
from math import atan2, cos, pi, sin, sqrt
from pathlib import Path

import bpy

SCENE = 'Coco · Ciudad de los Muertos'
ROOT = Path(__file__).resolve().parents[1]
RNG = random.Random()
PALETTE = {
    'basalt': (0x302744,), 'slate': (0x514561,), 'stone': (0x665674,),
    'pave1': (0x68546c,), 'pave2': (0x5b506c,), 'pave3': (0x796171,), 'pave4': (0x594660,),
    'plaster': (0xffb771,), 'sand': (0xe58d68,), 'rose': (0xb14e75,), 'coral': (0xdf5858,),
    'pink': (0xb44d91,), 'wine': (0x863a70,), 'indigo': (0x534f92,), 'blue': (0x3974b9,),
    'cyan': (0x568eae,), 'teal': (0x307c82,), 'jade': (0x368668,), 'mint': (0x76bea6,),
    'ochre': (0xcf7a45,), 'lilac': (0x987bb5,), 'navy': (0x25203c,), 'iron': (0x253b49,),
    'verdigris': (0x346671,), 'gold': (0xdf9960, 0.17), 'bronze': (0xa05855,),
    'ivory': (0xffd2a0,), 'bone': (0xffe9bd,), 'eye': (0x2d2039,),
    'amber': (0xffbd58, 2.2), 'cream': (0xffdc9c, 2.1), 'peach': (0xff8061, 1.4),
    'orchid': (0xf883ed, 1.1), 'aqua': (0x6df5ee, 1.0), 'violet': (0x9b95ff, 1.25),
    'petal0': (0xc43d09, 0.56), 'petal1': (0xf2610a, 0.64),
    'petal2': (0xff8011, 0.73), 'petal3': (0xff9e19, 0.81), 'petal4': (0xffbe37, 0.92),
    'petal5': (0xdc480a, 0.62), 'abyss': (0x211b4b, 0.18), 'leaf': (0x245949,),
    'al-lime': (0xc5ec33, 0.27), 'al-jade': (0x58bd52, 0.18), 'al-cyan': (0x25dcdb, 0.38),
    'al-pink': (0xf04db8, 0.32), 'al-indigo': (0x49419f, 0.11), 'al-gold': (0xffca4d, 0.25),
}
PETALS = ('petal0', 'petal1', 'petal1', 'petal2', 'petal2', 'petal3', 'petal4', 'petal5')
FACADES = ('rose', 'coral', 'pink', 'wine', 'indigo', 'blue', 'cyan', 'teal', 'jade', 'mint', 'ochre', 'sand', 'lilac')
WINDOWS = ('amber', 'amber', 'cream', 'cream', 'peach', 'orchid', 'aqua', 'violet', 'navy')
FLOORS = ('pave1', 'pave2', 'pave3', 'pave4', 'pave1')

# name, west, east, south, north, floor height; stairs also have end height and slope axis.
LOWER_WALKS = [
    ('Marigold Bridge', -4.2, 4.2, -8, 37.5, 0),
    ('Arrival Gate', -9.5, 9.5, 37, 50, 0),
    ('Arrival Gate', -6.5, 6.5, 50, 56, 0, 0.9, 'y'),
    ('Lantern Street', -6.5, 6.5, 56, 69, 0.9),
    # Sidewalks taking the visitor to the street-facing house fronts.
    ('Lantern Street', 6.5, 7.12, 56, 69, 0.9),
    ('Lantern Street', -7.12, -6.5, 56, 69, 0.9),
    ('Plaza of Memories', -15, 15, 68, 92, 0.9),
    ('Plaza of Memories', 15, 15.68, 68, 92, 0.9),
    ('Plaza of Memories', -15.68, -15, 68, 92, 0.9),
    # Belfry Walk strip in front of the houses north of the walk.
    ('Belfry Walk', 7, 22.7, 100, 101.3, 2.7),
    ('Belfry Walk', -22.7, -7, 100, 101.3, 2.7),
    ('Plaza of Memories', -7, 7, 91.5, 95.5, 0.9),
    ('West Passage', -19, -14.5, 73, 87, 0.9),
    ('East Passage', 14.5, 19, 73, 87, 0.9),
    ('West Stair', -25, -19, 77, 83, 2.7, 0.9, 'x'),
    ('East Stair', 19, 25, 77, 83, 0.9, 2.7, 'x'),
    ('West Lookout', -36, -25, 75.5, 84.5, 2.7),
    ('East Lookout', 25, 36, 75.5, 84.5, 2.7),
    ('Belfry Walk', -31, -27, 84, 99, 2.7),
    ('Belfry Walk', 27, 31, 84, 99, 2.7),
    ('Belfry Walk', -29, 29, 96, 100, 2.7),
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
WALKS = LOWER_WALKS + UPPER_WALKS
BRIDGE_LAMPS = (-6, 1, 8, 15, 22, 29, 36)
UPPER_LAMPS = ((4.9,114.7,5.4),(5.7,128.4,5.4),(10.9,137.9,5.4),
               (38.8,124.5,5.4),(38.8,135.1,5.4),(14.8,159.8,8.1))
ALEBRIJE = (9.2, 84.85, 1.43)
UPPER_STALLS = ((8.1,123.6,'pink'), (10.4,133.8,'teal'), (39.45,130.1,'indigo'))
MARKET_BLOCKS = ((9.65, 21.65, 116.55, 122.35), (28.05, 34.35, 129.2, 135.6),
                 (6.05, 9.25, 150.85, 153.2),
                 *((x-1.28,x+1.28,y-.83,y+.83) for x,y,_ in UPPER_STALLS))
BOXES = [(-8.25, -3.75, 40.4, 44.6), (3.75, 8.25, 40.4, 44.6),
         (-14.23, -8.05, 67.35, 73.85), (8.05, 14.23, 67.35, 73.85)] + [
    box for x0, x1, y0, y1 in MARKET_BLOCKS for box in ((x0,x1,y0,y1), (-x1,-x0,y0,y1))
]
CIRCLES = [(0, 80.2, 3.35), ALEBRIJE] + [
    (s*x, y, .28) for s in (-1, 1) for x,y in (
        (8.6,38.7),(8.6,48.65),(6,54.85),(5.98,59.25),(5.98,65.15),(7.16,70.6),
        (11.9,74.9),(11.9,89.3),(34.4,76.5),(34.4,83.4),(29,88.45),(29,94.2),
        *((3.82, y) for y in BRIDGE_LAMPS), *((x, y) for x,y,_ in UPPER_LAMPS)
    )
]
SPAWNS = [[x, y] for y in (3, 0.9, -1.25, -3.4, 5.1, 7.2, 9.3, 11.4) for x in (0, -2, 2)]

# Walkability data recorded while the skyline hillsides are generated. The
# export writes these alongside the static lists above; collider entries
# carry an optional [z0, z1] floor range so stacked tiers can share the
# plan lists (see shared/navigation.js).
DYN_BOXES = []          # [x0, x1, y0, y1, z0, z1] building footprints
DYN_CIRCLES = []        # [cx, cy, radius, z0, z1] drum footprints over a deck
TERRACES = []           # [name, cx, cy, rx, ry, height] hillside tier decks
DYN_WALKS_STREETS = []  # skyline streets and gate approaches (height 0)
DYN_WALKS_TIERS = []    # hillside stairs joining tier decks
DYN_WALKS_PORTALS = []  # slopes from playable decks down to the streets
BLOCK_TIER0 = []        # (label, u, v, deck_rx, deck_ry, top) per skyline block
STAIR_JOBS = []         # (prev tier, curr tier) pairs; built once every
                        # building is recorded, so stairs dodge them all

# Decorative hillside clusters: (x, y, w, d, tiers, base height of tier 0 drum).
SKYLINE_BLOCKS = [
    (-24,42,19,19,5,-13), (25,46,19,22,5,-13), (-32,65,24,22,7,-12), (38,65,25,24,6,-13),
    (-48,52,25,21,7,-14), (51,57,25,23,7,-14), (-52,89,29,24,8,-16), (50,97,25,25,8,-15),
    (-45,107,23,22,8,-10), (46,111,24,22,9,-12), (-55,129,20,20,9,-14), (55,132,24,25,9,-11),
    (-61,143,32,25,9,-10), (59,151,31,27,10,-10), (-74,102,28,26,8,-14), (78,94,30,27,8,-16),
    (-75,151,32,26,9,-13), (77,157,32,28,9,-18), (-28,178,30,26,11,-11), (29,181,31,28,11,-9),
    (0,195,34,28,12,-12), (-50,185,31,33,10,-18), (56,190,34,33,10,-15),
    (-100,155,37,34,9,-14), (105,150,38,33,9,-16), (-74,202,37,34,10,-14), (83,204,37,33,9,-17),
    (-10,221,40,36,10,-12), (35,218,40,37,10,-15),
]
# Decorative viaducts between clusters: (x, y, end_x, end_y, deck, base, width, spans).
SKYLINE_AQUEDUCTS = [
    (-48,54,-26,57,10,-15,4.1,4), (24,52,48,56,12,-15,4.4,4),
    (-52,84,-31,69,22,0,4.1,4), (35,69,51,94,21,-15,4.5,5),
    (-49,98,-47,120,15,-15,4.4,4), (48,110,57,131,23,-14,4.2,5),
    (-51,132,51,138,32,-14,5.1,1), (-50,171,51,173,25,-14,5.1,11),
    (-74,139,-51,124,24,-14,4.0,5), (51,138,81,151,19,-14,4.2,5),
    (-27,184,28,188,44,-2,4.5,7), (-51,189,51,193,32,-13,4.6,9),
]


def rgb(hex_color):
    def linear(c):
        c /= 255
        return c / 12.92 if c < 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return tuple(linear((hex_color >> n) & 255) for n in (16, 8, 0)) + (1,)


class Mesh:
    def __init__(self, name):
        self.name = name
        self.verts = []
        self.faces = []
        self.shades = []

    def add(self, points, faces, shade):
        i = len(self.verts)
        self.verts.extend(points)
        self.faces.extend(tuple(i + j for j in f) for f in faces)
        self.shades.extend([shade] * len(faces))

    def prism(self, lower, upper, shade):
        n = len(lower)
        self.add(lower + upper, [tuple(range(n - 1, -1, -1)), tuple(range(n, n * 2))] + [
            (i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n)
        ], shade)

    def box(self, x, y, z, w, d, h, shade, angle=0):
        c, s = cos(angle), sin(angle)
        points = [(x + a * c - b * s, y + a * s + b * c, z - h / 2)
                  for a, b in [(-w/2, -d/2), (w/2, -d/2), (w/2, d/2), (-w/2, d/2)]]
        self.prism(points, [(a, b, z + h/2) for a, b, _ in points], shade)

    def ring(self, x, y, z, rx, ry, sides, angle=0):
        return [(x + rx * cos(angle + i * 2*pi/sides),
                 y + ry * sin(angle + i * 2*pi/sides), z) for i in range(sides)]

    def drum(self, x, y, z, rx, ry, h, shade, sides=12, taper=1):
        self.prism(self.ring(x, y, z - h/2, rx, ry, sides, pi/sides),
                   self.ring(x, y, z + h/2, rx*taper, ry*taper, sides, pi/sides), shade)

    def hoop(self, x, y, z, radius, width, height, shade, sides=24):
        points = []
        for dz, r in [(-height/2, radius-width), (-height/2, radius),
                      (height/2, radius-width), (height/2, radius)]:
            points.extend(self.ring(x, y, z + dz, r, r, sides, pi/sides))
        faces = []
        for i in range(sides):
            j = (i + 1) % sides
            faces.extend([(i, j, j+sides, i+sides), (i+2*sides, i+3*sides, j+3*sides, j+2*sides),
                          (i+sides, j+sides, j+3*sides, i+3*sides), (j, i, i+2*sides, j+2*sides)])
        self.add(points, faces, shade)

    def gem(self, x, y, z, rx, ry, rz, shade, sides=10, rings=4):
        points = [(x, y, z-rz)]
        for i in range(1, rings):
            p = -pi/2 + i*pi/rings
            points.extend(self.ring(x, y, z + rz*sin(p), rx*cos(p), ry*cos(p), sides))
        points.append((x, y, z+rz))
        faces = []
        for i in range(sides):
            j = (i+1) % sides
            faces.extend([(0, 1+j, 1+i), (len(points)-1, len(points)-1-sides+i, len(points)-1-sides+j)])
            for r in range(rings-2):
                a = 1 + r*sides
                faces.append((a+i, a+j, a+j+sides, a+i+sides))
        self.add(points, faces, shade)

    def strip(self, point, bottom, top, depth, shade):
        points = [point(x, side * depth/2, z) for (x, z), (_, high) in zip(bottom, top)
                  for side, z in [(-1, z), (-1, high), (1, high), (1, z)]]
        faces = [(0, 1, 2, 3)]
        for i in range(0, len(points)-4, 4):
            for j in range(4):
                k = (j + 1) % 4
                faces.append((i+j, i+4+j, i+4+k, i+k))
        last = len(points)-4
        faces.append((last+3, last+2, last+1, last))
        self.add(points, faces, shade)

    def finish(self, collection, materials):
        data = bpy.data.meshes.new(self.name)
        data.from_pydata(self.verts, [], self.faces)
        if data.validate():
            raise RuntimeError(f'Invalid generated mesh: {self.name}')
        slots = {}
        for shade in dict.fromkeys(self.shades):
            slots[shade] = len(data.materials)
            data.materials.append(materials[shade])
        data.polygons.foreach_set('material_index', [slots[s] for s in self.shades])
        data.update()
        obj = bpy.data.objects.new(self.name, data)
        collection.objects.link(obj)
        return obj


def frame(x, y, angle):
    c, s = cos(angle), sin(angle)
    return lambda u, v, z: (x + u*c - v*s, y + u*s + v*c, z)


def arch(mesh, point, x, spring, rx, rz, width, depth, shade):
    angles = [pi - i*pi/20 for i in range(21)]
    inner = [(x + rx*cos(t), spring + rz*sin(t)) for t in angles]
    outer = [(x + (rx+width)*cos(t), spring + (rz+width)*sin(t)) for t in angles]
    mesh.strip(point, inner, outer, depth, shade)


def aqueduct(mesh, x, y, end_x, end_y, deck, base, width, spans, theme):
    length = sqrt((end_x-x)**2 + (end_y-y)**2)
    angle = atan2(end_y-y, end_x-x)
    point = frame(x, y, angle)
    span = length/spans
    body, trim, crest = theme
    spring = max(base + 0.7, deck - min(8.2, (deck-base)*0.52))
    rx, rz = span * 0.43, (deck - spring) * 0.82
    for i in range(spans+1):
        u = i * span
        mesh.box(*point(u, 0, (spring+base)/2), span*.17, width*.77, spring-base, body, angle)
        mesh.box(*point(u, 0, spring-.24), span*.22, width*.86, .28, trim, angle)
    for i in range(spans):
        u = (i+.5)*span
        section = [(u-rx, spring)]
        section.extend((u-rx*cos(j*pi/16), spring+rz*sin(j*pi/16)) for j in range(1, 16))
        section.append((u+rx, spring))
        # Spandrel fills above the arched opening up to the flush deck.
        sides = [(i*span, spring), *section, ((i+1)*span, spring)]
        mesh.strip(point, sides, [(a, deck-.25) for a, _ in sides], width*.77, body)
        arch(mesh, point, u, spring-.025, rx-.023, rz-.02, span*.041, width*.8, trim)
    mesh.box(*point(length/2, 0, deck-.165), length, width, .19, trim, angle)
    mesh.box(*point(length/2, 0, deck-.035), length, width-.08, .07, crest, angle)
    for side in [-1, 1]:
        mesh.box(*point(length/2, side*(width/2-.055), deck-.115), length, .11, .12, crest, angle)


def rail(mesh, x, y, end_x, end_y, z, end_z=None, lamp_color='aqua'):
    dist = sqrt((end_x-x)**2 + (end_y-y)**2)
    angle = atan2(end_y-y, end_x-x)
    point = frame(x, y, angle)
    end_z = z if end_z is None else end_z
    rails = [(.93, .12, 'bronze'), (.59, .075, 'verdigris'), (.22, .055, 'iron')]
    for height, w, shade in rails:
        floor = [(0, z+height-w/2), (dist, end_z+height-w/2)]
        top = [(0, z+height+w/2), (dist, end_z+height+w/2)]
        mesh.strip(point, floor, top, w, shade)
    count = max(1, round(dist/1.4))
    for i in range(count+1):
        t = i/count
        a, b, h = point(t*dist, 0, z*(1-t) + end_z*t)
        mesh.box(a, b, h+.48, .14, .14, .96, 'iron', angle)
        if i % 3 == 0:
            mesh.gem(a, b, h+1.04, .11, .11, .1, lamp_color, 6, 3)
        if i < count:
            a, b, h = point((t+.5/count)*dist, 0, z*(1-t-.5/count)+end_z*(t+.5/count))
            mesh.box(a, b, h+.48, .06, .06, .85, 'verdigris', angle)


def petal(mesh, x, y, z, size, angle, shade):
    point = frame(x, y, angle)
    corners = [(-.77, -.28), (-.26, -.58), (.77, -.41), (.97, .13), (.29, .51), (-.72, .26)]
    vertices = [point(a*size, b*size, z + abs(a)*size*.23) for a, b in corners]
    mesh.add(vertices + [point(0, 0, z+.02)], [(i, (i+1)%6, 6) for i in range(6)], shade)


def flowers(mesh, x, y, z, size, count):
    for _ in range(count):
        r = size * sqrt(RNG.random())
        angle = RNG.random() * 2*pi
        a, b = x + r*cos(angle), y + r*sin(angle)
        h = z + (1-r/size)*size*.48 + RNG.uniform(.01, .13)
        petal(mesh, a, b, h, RNG.uniform(.068, .17), RNG.random()*2*pi, RNG.choice(PETALS))


def lantern(mesh, x, y, z, color='amber', scale=1):
    def drum(h, r, depth, shade, taper=1):
        mesh.drum(x, y, z+h*scale, r*scale, r*scale, depth*scale, shade, 6, taper)
    drum(0, .18, .10, 'bronze')
    drum(.22, .14, .38, color, 1.25)
    drum(.43, .23, .10, 'iron')
    drum(.53, .21, .15, 'bronze', .56)
    for a in range(6):
        angle = pi*a/3
        mesh.box(x+.146*scale*cos(angle), y+.146*scale*sin(angle), z+.22*scale,
                 .018*scale, .025*scale, .35*scale, 'bronze', angle)


def lamp(mesh, x, y, floor, color='amber'):
    mesh.drum(x, y, floor+.14, .27, .27, .28, 'basalt', 8, .8)
    mesh.drum(x, y, floor+.43, .12, .12, .55, 'iron', 8, .62)
    mesh.drum(x, y, floor+1.74, .061, .061, 2.44, 'verdigris', 8, .72)
    mesh.drum(x, y, floor+2.87, .125, .125, .12, 'gold', 8)
    lantern(mesh, x, y, floor+2.91, color)


def paving(mesh, x0, x1, y0, y1, height, tile=1.15):
    rows = round((y1-y0)/tile)
    dy = (y1-y0)/rows
    for j in range(rows):
        parts = round((x1-x0)/tile) + j%2
        dx = (x1-x0)/parts
        for i in range(parts):
            mesh.box(x0+dx*(i+.5), y0+dy*(j+.5), height-.018, dx-.022, dy-.025, .04,
                     RNG.choice(FLOORS))


def cobbles(mesh, x0, x1, y0, y1, height, tile=.56):
    rows = round((y1-y0)/tile)
    dy = (y1-y0)/rows
    for j in range(rows):
        count = round((x1-x0)/tile) + j%2
        dx = (x1-x0)/count
        for i in range(count):
            x, y = x0+(i+.5)*dx, y0+(j+.5)*dy
            w, d = dx*.475, dy*.475
            r = RNG.uniform(.037,.066)
            edge = [(-w+r,-d), (w-r,-d), (w,-d+r), (w,d-r),
                    (w-r,d), (-w+r,d), (-w,d-r), (-w,-d+r)]
            top = height+RNG.uniform(.016,.039)
            mesh.prism([(x+a,y+b,height-.016) for a,b in edge],
                       [(x+a*.93,y+b*.92,top) for a,b in edge], RNG.choice(FLOORS))


def skull_baluster(mesh, x, y, floor, angle=0):
    point = frame(x,y,angle)
    mesh.drum(x,y,floor+.10,.23,.23,.18,'basalt',8,.94)
    mesh.drum(x,y,floor+.335,.165,.165,.33,'slate',8,.72)
    mesh.drum(x,y,floor+.49,.21,.21,.085,'stone',8)
    mesh.gem(*point(0,0,floor+.655),.19,.18,.201,'stone',8,5)
    mesh.gem(*point(0,-.02,floor+.543),.13,.136,.102,'slate',8,4)
    for side in (-1,1):
        mesh.gem(*point(side*.073,-.153,floor+.658),.047,.036,.06,'navy',7,4)
        mesh.gem(*point(side*.049,-.132,floor+.534),.032,.024,.036,'pave3',6,3)
    mesh.gem(*point(0,-.167,floor+.595),.027,.022,.034,'basalt',6,3)


def stairs(mesh, x0, x1, y0, y1, low, high, axis, flip=False):
    count = round((high-low)/.15)
    for step in range(count):
        h = low+(step+1)*(high-low)/count
        i = count-1-step if flip else step
        if axis == 'y':
            d = (y1-y0)/count
            x, y, w = (x0+x1)/2, y0+(i+.5)*d, x1-x0
        else:
            w = (x1-x0)/count
            x, y, d = x0+(i+.5)*w, (y0+y1)/2, y1-y0
        mesh.box(x, y, (h+low-1)/2, w, d, h-low+1, 'slate')
        mesh.box(x, y, h-.04, w+.012, d+.012, .08, 'stone')
        if axis == 'y':
            mesh.box(x, y-d/2+.038, h-.018, w-.12, .075, .04, 'gold')
        else:
            mesh.box(x+(-1 if not flip else 1)*(w/2-.04), y, h-.018, .08, d-.12, .04, 'gold')


def paned_window(box, x, y, z, w, h, shade):
    box(x, y, z, w+.17, .15, h+.15, 'basalt')
    box(x, y-.09, z, w, .055, h, shade)
    box(x, y-.126, z, .043, .042, h, 'bronze')
    box(x, y-.129, z-h*.04, w, .048, .043, 'bronze')
    box(x, y-.12, z-h/2-.09, w+.31, .33, .10, 'sand')


def house(mesh, x, y, z, w, d, floors, paint, angle=0, detailed=False):
    story = RNG.uniform(2.66, 3.22)
    h = floors*story
    point = frame(x, y, angle)
    # Solid footprint for navigation: axis-aligned bounds of the rotated
    # plan, blocking only floors near the house's own level so stacked
    # hillside tiers above it stay walkable.
    _hx = abs(cos(angle))*w/2 + abs(sin(angle))*d/2 + .1
    _hy = abs(sin(angle))*w/2 + abs(cos(angle))*d/2 + .1
    DYN_BOXES.append([x-_hx, x+_hx, y-_hy, y+_hy, z-.5, z+4])

    def box(u, v, a, width, depth, tall, shade):
        mesh.box(*point(u, v, a), width, depth, tall, shade, angle)

    roof = RNG.choice(['wine', 'basalt', 'indigo', 'bronze'])
    trim = RNG.choice(['plaster', 'sand', 'lilac', 'gold'])
    box(0, 0, z+h/2, w, d, h, paint)
    box(0, 0, z+.18, w+.22, d+.23, .36, 'basalt')
    box(0, 0, z+h-.10, w+.2, d+.2, .16, trim)
    box(0, 0, z+h+.12, w+.55, d+.52, .28, roof)
    box(0, 0, z+h+.3, w+.37, d+.34, .09, trim)
    if RNG.random() < .53:
        box(w*.13, d*.14, z+h+.72, w*.58, d*.55, .80, RNG.choice(FACADES))
        box(w*.13, d*.14, z+h+1.14, w*.65, d*.62, .13, roof)
    n = max(2, round(w/1.68))
    for story_no in range(floors):
        tier = z+story_no*story
        if story_no and detailed:
            box(0, 0, tier-.08, w+.16, d+.17, .10, trim)
        for i in range(n):
            u = ((i+.5)/n-.5)*w
            shade = RNG.choice(WINDOWS)
            if detailed and story_no == 0 and i == n//2:
                box(u, -d/2-.045, tier+1.19, 1.39, .15, 2.38, trim)
                box(u, -d/2-.13, tier+1.09, 1.09, .06, 2.16, 'iron')
                box(u, -d/2-.17, tier+1.67, .81, .05, .75, shade)
                box(u, -d/2-.195, tier+1.65, .048, .04, .81, 'iron')
                box(u, -d/2-.185, tier+.97, .065, .06, .065, 'gold')
            elif detailed:
                paned_window(box, u, -d/2, tier+1.53, .71, 1.15, shade)
            else:
                box(u, -d/2-.038, tier+1.53, .62, .09, .93, shade)
        for side in [-1, 1]:
            for i in range(max(1, round(d/2.65))):
                v = ((i+.5)/max(1, round(d/2.65))-.5)*d
                box(side*(w/2+.035), v, tier+1.57, .082, .62, 1.04, RNG.choice(WINDOWS))
        if detailed and story_no > 0 and RNG.random() < .58:
            box(0, -d/2-.47, tier+.09, w*.62, 1.02, .21, trim)
            a, b, _ = point(-w*.31, -d/2-.91, 0)
            c, e, _ = point(w*.31, -d/2-.91, 0)
            rail(mesh, a, b, c, e, tier+.19, lamp_color='peach')
    if detailed:
        for side in [-1, 1]:
            box(side*(w/2-.11), -d/2-.045, z+h/2, .23, .15, h, trim)
        box(0, -d/2-.56, z+2.62, w*.78, 1.18, .12, trim)
        for i in range(9):
            u = (i-4)*w*.083
            box(u, -d/2-1.12, z+2.53, w*.085, .09, .21, paint if i%2 else 'ivory')
        a, b, _ = point(w*.35, -d/2-.18, 0)
        lantern(mesh, a, b, z+2.32, RNG.choice(['amber', 'aqua', 'peach']), .73)


def skull(mesh, x, y, z, scale):
    def gem(a,b,c,w,d,h,shade):
        mesh.gem(x+a*scale, y+b*scale, z+c*scale, w*scale, d*scale, h*scale, shade, 12, 6)
    gem(0, 0, 0, .77, .48, .72, 'bone')
    gem(0, -.03, -.46, .49, .40, .42, 'ivory')
    for side in [-1, 1]:
        gem(side*.32, -.394, -.019, .223, .112, .226, 'rose')
        gem(side*.32, -.475, -.019, .162, .064, .164, 'eye')
        gem(side*.52, -.371, -.26, .108, .056, .09, 'mint')
        gem(side*.065, -.455, -.26, .075, .059, .103, 'wine')
    gem(0, -.407, .39, .15, .08, .15, 'teal')
    gem(0, -.471, .39, .064, .038, .064, 'petal3')
    for i in range(7):
        a = (i-3)*.11
        gem(a, -.43+abs(a)*.2, -.57, .048, .075, .078, 'bone')


def bunting(mesh, x0, x1, y, z, sway):
    count = round((x1-x0)/.88)
    for i in range(count):
        a = i/count
        b = (i+1)/count
        x = x0+(a+b)/2*(x1-x0)
        top = z-sway*sin(pi*(a+b)/2)
        mesh.box(x, y, top+.033, (x1-x0)/count+.018, .033, .044, 'bronze')
        shade = ['orchid', 'gold', 'aqua', 'rose', 'peach', 'indigo', 'petal2'][i%7]
        # Four rows with the central cells selectively punched out.
        cells = [(u, v) for u in range(5) for v in range(4)
                 if u in (0, 4) or v in (0, 3) or (u+v)%3 == 0]
        for u, v in cells:
            left, high = x-.34+u*.136, top-v*.13
            corners = [(left, y, high), (left, y+.018, high-.136),
                       (left+.139, y+.018, high-.136), (left+.139, y, high)]
            mesh.add(corners, [(0,1,2,3)], shade)
        if i%3 == 0:
            mesh.gem(x+.39, y, top-.035, .064, .055, .077, 'cream', 6, 3)


def cypress(mesh, x, y, z, h):
    mesh.drum(x, y, z+.55, .12, .12, 1.1, 'bronze', 6, .65)
    mesh.gem(x, y, z+h*.59, h*.21, h*.22, h*.46, 'leaf', 10, 5)
    mesh.gem(x-.19, y-.11, z+h*.56, h*.13, h*.15, h*.35, 'jade', 8, 5)


def sign(collection, materials, words, x, y, z, size, shade='bone'):
    data = bpy.data.curves.new(words, 'FONT')
    data.body = words
    data.align_x = 'CENTER'
    data.size = size
    data.space_character = 1.1
    data.resolution_u = 4
    data.extrude = .013
    data.materials.append(materials[shade])
    obj = bpy.data.objects.new(words, data)
    obj.location = (x,y,z)
    obj.rotation_euler.x = pi/2
    collection.objects.link(obj)


def crossing(mesh):
    aqueduct(mesh, 0, -8, 0, 37.7, -.025, -17, 8.4, 9, ('wine', 'ochre', 'petal1'))
    for side in [-1, 1]:
        x = side*4.15
        # A low warm curb keeps the petal silhouette open to the neighboring aqueducts.
        mesh.box(x, 14.75, .105, .24, 45.5, .21, 'ochre')
        mesh.box(x, 14.75, .224, .20, 45.5, .052, 'petal3')
        for y in BRIDGE_LAMPS:
            mesh.drum(x-side*.33, y, .25, .24, .24, .5, 'bronze', 8, .83)
            lantern(mesh, x-side*.33, y, .5, 'amber', .57)
        for i in range(13):
            skull_baluster(mesh,side*4.21,-5.03+i*3.1,0,-side*pi/2)
        for _ in range(148):
            flowers(mesh, side*RNG.uniform(3.12, 4.13), RNG.uniform(-7.8, 37), .046, RNG.uniform(.21,.43), 21)
    for _ in range(11500):
        x = RNG.uniform(-4.08, 4.08)
        y = RNG.uniform(-7.95, 37.4)
        crest = .02 + .031 * sin(x*3.7+y*.34)**2
        petal(mesh, x, y, crest+RNG.uniform(-.011,.038), RNG.uniform(.053,.156), RNG.random()*2*pi, RNG.choice(PETALS))
    mesh.box(0, -7.95, .62, 8.3, .12, .14, 'bronze')
    rail(mesh, -4.15, -7.91, 4.15, -7.91, 0, lamp_color='peach')
    for sign_x, yy, heading in [(-22, 9, .29), (23, 10, -.32), (49, 22, -.50)]:
        aqueduct(mesh, sign_x, yy-32, sign_x+sin(heading)*67, yy+66, -4.8, -19,
                 5.0, 15, ('wine', 'coral', 'petal0'))


def arrival(mesh, collection, materials):
    for i in range(5):
        mesh.box(0, 44.4, -.575-i*1.10, 19+i*3.0, 13.8+i*2.3, 1.1, 'slate' if i%2 else 'basalt')
        mesh.box(0, 44.4, -1.055-i*1.10, 19.01+i*3.0, 13.81+i*2.3, .096, 'bronze')
    paving(mesh, -9.5, 9.5, 37.5, 50, 0)
    stairs(mesh, -6.5, 6.5, 50, 56, 0, .9, 'y')
    for side in [-1, 1]:
        x = 6*side
        mesh.box(x, 42.5, 1.41, 4.5, 4.2, 2.82, 'teal')
        mesh.box(x, 42.5, .21, 4.64, 4.22, .42, 'basalt')
        mesh.box(x, 42.5, 3.21, 3.93, 3.50, 5.22, 'verdigris')
        for i in range(4):
            h = 1.17+2.25*i
            mesh.box(x, 42.5, h, 4.32-i*.26, 3.99-i*.22, .17, 'gold')
            mesh.box(x, 42.5, h+.13, 4.09-i*.26, 3.86-i*.22, .09, 'basalt')
        for lateral in [-1, 1]:
            a = x+lateral*1.45
            mesh.box(a, 40.65, 3.03, .25, .38, 5.43, 'sand')
            lantern(mesh, a, 40.40, 1.86, 'amber')
            mesh.box(a, 41.22, 7.52, .27, .29, 1.8, 'gold')
        for i in range(3):
            a = x+(i-1)*.74
            mesh.box(a, 40.78, 4.7, .38, .18, 1.32, 'eye')
            mesh.box(a, 40.67, 4.72, .23, .04, 1.14, 'aqua')
        mesh.box(x, 42.5, 6.55, 2.93, 2.88, 2.12, 'teal')
        mesh.box(x, 41.035, 6.98, 1.40, .15, 1.35, 'eye')
        mesh.gem(x, 40.908, 7.02, .45, .12, .48, 'amber', 10, 4)
        mesh.drum(x, 42.5, 8.05, 2.1, 2.1, .35, 'gold', 8, .86)
        mesh.drum(x, 42.5, 8.93, 1.8, 1.8, 1.52, 'wine', 8, .44)
        mesh.drum(x, 42.5, 9.86, .78, .78, .36, 'bronze', 8, .73)
        mesh.gem(x, 42.5, 10.26, .30, .30, .41, 'peach', 8, 4)
        mesh.box(side*4.12, 42.5, 1.53, .72, 1.82, 3.06, 'teal')
        mesh.box(side*4.11, 41.56, 2.84, .91, .13, .35, 'gold')
        for a, b in [(8.6, 38.7), (8.6, 48.65), (6.0, 54.85)]:
            h = .75 if b>50 else .0
            lamp(mesh, side*a, b, h, 'peach')
        rail(mesh, side*9.44, 37.45, side*9.44, 49.98, 0, lamp_color='peach')
        rail(mesh, side*6.45, 50, side*6.45, 56, 0, .9, 'peach')
        rail(mesh, side*6.44, 37.46, side*4.17, 37.46, 0, lamp_color='peach')
        rail(mesh, side*9.44, 37.46, side*6.44, 37.46, 0, lamp_color='peach')
        rail(mesh, side*9.44, 49.93, side*6.5, 49.93, 0, lamp_color='peach')
    point = frame(0, 42.5, 0)
    arch(mesh, point, 0, 3.05, 3.65, 3.37, .72, 1.61, 'teal')
    arch(mesh, frame(0,41.62,0), 0, 3.05, 3.67, 3.39, .14, .19, 'gold')
    arch(mesh, frame(0,41.65,0), 0, 3.05, 4.19, 3.90, .072, .18, 'aqua')
    colors = ('cream','peach','orchid','amber','aqua','violet','peach')
    for i in range(41):
        angle = pi*i/40
        a, z = 3.94*cos(angle), 3.05+3.68*sin(angle)
        mesh.gem(a, 41.43, z, .14, .075, .14, 'bronze', 8, 3)
        mesh.gem(a, 41.345, z, .092, .079, .092, colors[i%len(colors)], 8, 4)
    mesh.box(0, 42.12, 7.18, 5.15, .85, .71, 'basalt')
    mesh.box(0, 41.66, 6.86, 5.27, .15, .09, 'gold')
    mesh.box(0, 41.66, 7.52, 5.27, .15, .09, 'gold')
    sign(collection, materials, 'TIERRA DE LOS MUERTOS', 0, 41.62, 7.044, .461)
    skull(mesh, 0, 41.61, 8.45, .88)
    for i in range(23):
        a = (i-11)*.236
        flowers(mesh, a, 41.7, 7.54 + .29*(1-abs(i-11)/11), .24, 14)


def candle(mesh, x, y, z, height, width):
    mesh.drum(x,y,z+height*.5,width,width,height,'ivory',8,.87)
    mesh.drum(x,y,z+height+.008,width*.55,width*.55,.024,'ochre',7)
    mesh.gem(x,y,z+height+.075,width*.55,width*.55,.08,'amber',8,4)
    mesh.gem(x,y-.025,z+height+.051,width*.26,width*.25,.037,'cream',6,3)


def portrait(mesh, x, y, z, w, h, paint):
    mesh.box(x,y,z+h*.5,w,.13,h,'bronze')
    mesh.box(x,y-.09,z+h*.5,w*.92,.059,h*.91,'gold')
    mesh.box(x,y-.13,z+h*.5,w*.77,.045,h*.77,paint)
    mesh.gem(x,y-.16,z+h*.425,w*.26,.045,h*.23,'eye',8,4)
    mesh.gem(x,y-.203,z+h*.59,w*.19,.044,h*.19,'bone',10,5)
    for sign in (-1,1):
        mesh.gem(x+sign*w*.068,y-.243,z+h*.588,w*.048,.019,h*.043,'eye',7,4)
    mesh.box(x,y-.164,z+h*.174,w*.39,.033,h*.055,'gold')


def ofrenda(mesh):
    x, y, floor = 0, 80.2, .9
    mesh.drum(x,y,floor+.115,3.35,3.35,.23,'basalt',24)
    mesh.drum(x,y,floor+.247,3.17,3.17,.076,'stone',24)
    mesh.hoop(x,y,floor+.286,3.10,.075,.012,'gold',24)
    for level, (w,d,north) in enumerate(((4.75,3.8,0),(3.63,2.75,.34),(2.58,1.65,.68))):
        z = floor+.29+level*.45
        front = y+north-d/2
        mesh.box(x,y+north,z+.205,w,d,.41,('wine','rose','wine')[level])
        mesh.box(x,y+north,z+.412,w+.12,d+.11,.076,'sand')
        mesh.box(x,front-.029,z+.185,w*.84,.057,.33,'pink' if level%2 else 'indigo')
        for i in range(round(w/.29)):
            xx = x+(i-(round(w/.29)-1)/2)*.234
            mesh.box(xx,front-.062,z+.18,.10,.026,.095,'gold',pi/4)
        shelf = z+.459
        for i in range(11):
            xx = x+(i-5)*w*.081
            if i%3==1:
                candle(mesh,xx,front+.22,shelf,RNG.uniform(.13,.35),RNG.uniform(.046,.068))
            else:
                flowers(mesh,xx,front+.20,shelf+.025,.13,17)
        for side in (-1,1):
            candle(mesh,x+w*.44*side,y+north+.13,shelf,RNG.uniform(.22,.40),.066)
            flowers(mesh,x+w*.39*side,y+north+.41,shelf+.035,.20,22)
            mesh.gem(x+w*.28*side,front+.61,shelf+.077,.158,.144,.078,'ochre',10,5)
            mesh.box(x+w*.28*side,front+.61,shelf+.13,.164,.037,.027,'ivory',.60*side)
    for xx, yy, z, w, h, shade in (
        (-1.36,-.23, .75,.52,.64,'jade'), (1.39,-.22,.75,.52,.64,'wine'),
        (-.81,.40,1.19,.47,.61,'indigo'), (.82,.39,1.19,.47,.61,'teal'),
        (0,.98,1.64,.90,1.13,'wine'),
    ):
        portrait(mesh,x+xx,y+yy,floor+z,w,h,shade)
    mesh.box(x,y+1.055,floor+2.77,1.12,.54,.14,'gold')
    skull(mesh,x,y+1.07,floor+3.18,.59)
    for i in range(25):
        angle = i*2*pi/25
        xx, yy = x+2.85*cos(angle), y+2.85*sin(angle)
        flowers(mesh,xx,yy,floor+.30,.17,22)
        if i%4==0:
            candle(mesh,xx,yy,floor+.30,.21,.056)
        mesh.box(x+3.73*cos(angle),y+3.73*sin(angle),floor+.023,.16,.36,.022,'gold',angle)


def wing_feather(mesh, point, root, tip, width, shade, accent):
    dx, dy, dz = (b-a for a,b in zip(root,tip))
    span = sqrt(dx*dx+dz*dz)
    nx, nz = -dz/span*width, dx/span*width
    x,y,z = root
    center = (x+dx*.49,y+dy*.49,z+dz*.49)
    mesh.add([point(*root),
              point(x+dx*.31+nx,y+dy*.31,z+dz*.31+nz), point(*tip),
              point(x+dx*.59-nx*.76,y+dy*.59,z+dz*.59-nz*.76),
              point(center[0],center[1]-.105,center[2]), point(center[0],center[1]+.048,center[2])],
             [(0,4,1),(1,4,2),(2,4,3),(3,4,0),(0,1,5),(1,2,5),(2,3,5),(3,0,5)], shade)
    mesh.add([point(center[0]+nx*.4,center[1]-.09,center[2]+nz*.4),
              point(x+dx*.85,y+dy*.85-.041,z+dz*.85),
              point(center[0],center[1]-.128,center[2]),
              point(x+dx*.33,y+dy*.33-.072,z+dz*.33)],
             [(0,1,2,3)], accent)


def alebrije(mesh):
    x,y,r = ALEBRIJE
    floor = .9
    mesh.drum(x,y,floor+.13,r,r,.26,'basalt',12)
    mesh.drum(x,y,floor+.38,1.22,1.22,.36,'verdigris',12,.86)
    mesh.drum(x,y,floor+.665,1.27,1.27,.21,'slate',12)
    mesh.hoop(x,y,floor+.776,1.26,.084,.023,'al-cyan',24)
    point = frame(x,y,-.25)

    def gem(u,v,h,w,d,rz,paint,sides=10,rings=5):
        mesh.gem(*point(u,v,floor+h),w,d,rz,paint,sides,rings)

    gem(0,.16,1.63,.60,1.19,.57,'al-lime')
    gem(0,-.66,1.84,.62,.59,.63,'al-jade')
    gem(0,-1.07,2.15,.59,.53,.53,'al-lime',12,6)
    gem(0,-1.48,2.02,.45,.29,.30,'al-cyan',12,5)
    gem(0,-1.68,2.135,.21,.13,.128,'al-indigo')
    gem(0,-1.62,1.906,.29,.19,.092,'al-indigo')
    for side in (-1,1):
        gem(side*.38,-.74,1.265,.183,.23,.53,'al-jade')
        gem(side*.41,.72,1.245,.26,.35,.49,'al-lime')
        for a,b in [(.39,-.92),(.46,.51)]:
            gem(side*a,b,.868,.23,.30,.11,'al-indigo')
            for i in range(3):
                gem(side*a+(i-1)*.087,b-.216,.865,.034,.125,.056,'al-gold',8,4)
        wing_feather(mesh,point,(side*.275,-1.09,floor+2.46),(side*.68,-.98,floor+2.99),
                     .16,'al-jade','al-pink')
        gem(side*.34,-1.491,2.298,.21,.103,.185,'al-pink')
        gem(side*.338,-1.567,2.302,.148,.069,.125,'al-gold')
        gem(side*.331,-1.618,2.303,.063,.049,.096,'al-indigo')
        gem(side*.317,-1.654,2.335,.027,.022,.027,'cream',7,3)
        for i in range(5):
            gem(side*(.19+i*.067),-1.56+i*.062,1.995-i*.023,
                .035,.045,.036,'al-pink' if i%2 else 'al-cyan',7,4)
        for i in range(8):
            f = i/7
            wing_feather(mesh,point,(side*(.36+i*.059),.28+f*.19,floor+2.10-f*.26),
                         (side*(1.73+1.22*sin(f*pi*.82)),.37+f*.85,floor+4.12-f*1.85),
                         .235+f*.045,('al-jade','al-cyan','al-indigo','al-pink')[i%4],
                         ('al-cyan','al-lime','al-pink','al-gold')[i%4])
        for i in range(6):
            f = i/5
            wing_feather(mesh,point,(side*(.4+i*.075),.17+f*.15,floor+2.06),
                         (side*(1.19+f*1.36),.23+f*.63,floor+2.90-f*.59),
                         .157,('al-pink','al-indigo','al-cyan')[i%3],'al-gold')
        for i in range(9):
            gem(side*(.47-.068*abs(i%3-1)), -.57+i*.185,1.58+.22*sin(i*1.37),.105,.063,.071,
                ('al-pink','al-indigo','al-cyan')[i%3],8,4)
    gem(0,-1.42,2.418,.118,.072,.152,'al-indigo')
    for i in range(4):
        gem(0,-1.466+i*.052,2.45+i*.058,.055,.052,.063,'al-gold',8,4)
    tail = [(0,1.08,1.8,.21),(.14,1.52,1.91,.19),(.42,1.87,2.11,.164),
            (.79,2.06,2.41,.132),(1.13,2.09,2.71,.105),(1.39,1.93,2.96,.086),(1.40,1.62,3.15,.054)]
    rings = [mesh.ring(*point(u,v,floor+h),w,w,8) for u,v,h,w in tail]
    for i, (bottom, top) in enumerate(zip(rings,rings[1:])):
        mesh.prism(bottom,top,('al-jade','al-lime','al-pink','al-cyan')[i%4])
    gem(1.40,1.59,3.24,.12,.13,.21,'al-pink')
    for i in range(14):
        angle = i*2*pi/14
        flowers(mesh,x+1.16*cos(angle),y+1.16*sin(angle),floor+.79,.142,16)


def district(mesh, collection, materials):
    for name, x0, x1, y0, y1, h, *slope in LOWER_WALKS[3:]:
        if slope:
            other = slope[0]
            stairs(mesh, x0, x1, y0, y1, min(h,other), max(h,other), 'x', h>other)
        elif name != 'Belfry Walk':
            mesh.box((x0+x1)/2, (y0+y1)/2, h-.625, x1-x0, y1-y0, 1.25, 'basalt')
    cobbles(mesh,-7.12,7.12,56,68.1,.9)
    for x0, x1, y0, y1 in [(-15.68,15.68,68.1,92), (-7,7,92,95.5),
                            (-19,-15,73,87), (15,19,73,87)]:
        paving(mesh,x0,x1,y0,y1,.9,1.09)
    for s in [-1, 1]:
        paint = ('wine', 'cyan', 'ochre', 'pink', 'teal') if s<0 else ('ochre','jade','indigo','coral','cyan')
        for i, y in enumerate([59.25, 65.15, 70.6]):
            house(mesh, s*(10.2+i*.47), y, .7, 5.4+i*.5, 6.1, i%2+2, paint[i], -s*pi/2, True)
            house(mesh, s*(13.4+i*.65), y+1.0, 6.1+i*.8, 5.1, 4.9, 2, RNG.choice(FACADES), -s*pi/2, True)
            lamp(mesh, s*(5.98 if y<68 else 7.16), y, .9, 'amber' if i%2==0 else 'aqua')
        for i, y in enumerate([71.15, 90.2]):
            house(mesh, s*18.7, y, .5, 5.75, 5.95, 3, paint[i+3], -s*pi/2, True)
            house(mesh, s*20.0, y+.65, 8.3, 4.75, 4.62, 2, RNG.choice(FACADES), -s*pi/2, True)
        for y in [74.9, 89.3]:
            lamp(mesh, s*11.9, y, .9, 'amber')
        for a in [77.06, 82.94]:
            rail(mesh, s*15.03, a+(a-80)*1.33, s*18.94, a+(a-80)*1.33, .9)
            rail(mesh, s*19.03, a, s*24.94, a, .9, 2.7)
        rail(mesh, s*18.93, 73.1, s*18.93, 77.03, .9)
        rail(mesh, s*18.93, 82.98, s*18.93, 86.93, .9)
        rail(mesh, s*14.93, 87.03, s*14.93, 91.94, .9)
        rail(mesh, s*14.93, 91.94, s*7.03, 91.94, .9)
        rail(mesh, s*6.95, 92, s*6.95, 95.44, .9)
        rail(mesh, s*25.05, 75.59, s*25.05, 77, 2.7)
        rail(mesh, s*25.05, 83, s*25.05, 84.43, 2.7)
        rail(mesh, s*25.05, 75.59, s*35.96, 75.59, 2.7)
        rail(mesh, s*35.96, 75.59, s*35.96, 84.43, 2.7)
        rail(mesh, s*35.96, 84.43, s*31, 84.43, 2.7)
        rail(mesh, s*27, 84.43, s*25.05, 84.43, 2.7)
        rail(mesh, s*30.95, 84.46, s*30.95, 98.89, 2.7)
        rail(mesh, s*27.05, 84.46, s*27.05, 96, 2.7)
        for a in (88.1,91.1):
            skull_baluster(mesh,s*15.05,a,.9,-s*pi/2)
        for a,b in [(34.4,76.5),(34.4,83.4),(29,88.45),(29,94.2)]:
            lamp(mesh, a*s,b,2.7,'aqua')
        aqueduct(mesh, 29*s, 84.5, 29*s, 99, 2.70, -14.5, 4, 3, ('basalt','bronze','slate'))
        for i in range(4):
            a, b = s*(10.5+i*3.1), 103.35+RNG.uniform(-.95,.95)
            house(mesh, a,b,.88,5.75,5.35,2+i%2,RNG.choice(FACADES),0,True)
            cypress(mesh, s*(12.8+i*3.18), 100.85, .84, 4.4 + i%2*1.5)
        for i in range(6):
            a, b = s*(6.45+1.02*i), 92.81
            flowers(mesh, a,b,.95,.31,45)
    paving(mesh, -36,-25,75.5,84.5,2.7,1.28)
    paving(mesh, 25,36,75.5,84.5,2.7,1.28)
    aqueduct(mesh,-27,98,27,98,2.7,-16,4,8,('basalt','bronze','slate'))
    rail(mesh,-6.95,95.44,6.95,95.44,.9)
    rail(mesh,-26.96,96.06,26.96,96.06,2.7)
    # Gaps in the north rail where the strip reaches the house fronts.
    rail(mesh,-26.96,99.95,-22.7,99.95,2.7)
    rail(mesh,-7,99.95,7,99.95,2.7)
    rail(mesh,22.7,99.95,26.96,99.95,2.7)
    for x in (-20,-12,0,12,20):
        lamp(mesh,x,99.78,2.7,'aqua')
    for y in (58.0, 62.8, 66.2):
        bunting(mesh,-7.48,7.48,y,6.5,.88)
    for y in (71.2, 88.1):
        bunting(mesh,-17.65,17.65,y,8.35,1.28)
    ofrenda(mesh)
    alebrije(mesh)
    mesh.box(0, 103.2, 4.42, 12.5, 6.15, 7.1, 'wine')
    mesh.box(0, 103.2, 8.03, 13.3, 6.83, .41, 'gold')
    mesh.box(0, 103.2, 8.44, 11.4, 5.58, .47, 'rose')
    mesh.box(0, 100.06, 5.94, 6.9, .23, .92, 'eye')
    sign(collection, materials, 'PLAZA DE LOS RECUERDOS', 0, 99.93, 5.74, .50)
    for x in [-4.75, -2.35, 0, 2.35, 4.75]:
        mesh.box(x, 99.99, 3.19, 1.13, .34, 3.0, 'sand')
        mesh.box(x, 99.77, 3.29, .81, .12, 2.69, 'eye')
        mesh.box(x, 99.69, 3.76, .67, .06, 1.43, 'amber')
        mesh.box(x, 99.63, 3.74, .055, .11, 1.45, 'bronze')
    for s in [-1,1]:
        x = s*4.6
        mesh.box(x,103.15,10.61,3.35,3.27,4.8,'coral')
        mesh.box(x,101.49,11.43,1.55,.19,2.21,'eye')
        mesh.gem(x,101.42,11.19,.63,.12,.77,'gold',10,4)
        mesh.drum(x,103.15,13.08,2.31,2.31,.29,'gold',8,.79)
        mesh.gem(x,103.15,13.98,1.83,1.81,1.12,'teal',12,6)
        mesh.gem(x,103.15,15.3,.28,.28,.43,'amber',8,4)
    skull(mesh, 0, 100.09, 8.81, 1.11)
    # Floor for the Belfry Walk house-front strip (added to LOWER_WALKS).
    for s in (-1, 1):
        mesh.box(s*14.85, 100.65, 2.075, 15.7, 1.3, 1.25, 'basalt')
        paving(mesh, min(s*7, s*22.7), max(s*7, s*22.7), 100, 101.3, 2.7, 1.09)


def market_stall(mesh, x, y, z, cloth):
    mesh.box(x,y,z+.40,2.32,1.29,.80,'slate')
    mesh.box(x,y,z+.82,2.56,1.56,.115,'sand')
    mesh.box(x,y-.67,z+.39,2.10,.09,.55,cloth)
    for s in (-1,1):
        for a in (-1,1):
            mesh.box(x+s*1.16,y+a*.68,z+1.14,.10,.10,2.28,'bronze')
    for i in range(10):
        a = x+(i-5)*.292
        b = a+.294
        for side in (-1,1):
            low = y-.95 if side < 0 else y
            high = y if side < 0 else y+.95
            f = z+2.14 if side < 0 else z+2.46
            r = z+2.46 if side < 0 else z+2.14
            lower = [(a,low,f),(b,low,f),(b,high,r),(a,high,r)]
            mesh.prism(lower,[(u,v,h+.065) for u,v,h in lower],cloth if i%2 else 'ivory')
        mesh.box((a+b)/2,y-.94,z+2.095,.294,.059,.13,cloth if i%2 else 'ivory')
    for i, xx in enumerate((x-.74,x,x+.74)):
        mesh.drum(xx,y-.12,z+.92,.33,.245,.12,'bronze',10,.85)
        for j in range(7):
            theta = j*2*pi/7
            mesh.gem(xx+.18*cos(theta),y-.12+.132*sin(theta),z+1.02,.079,.074,.084,
                     ('petal2','jade','rose')[i],7,4)
        mesh.gem(xx,y-.12,z+1.097,.089,.080,.072,('petal3','mint','coral')[i],7,4)
    lantern(mesh,x+.86,y-.62,z+1.75,'peach',.52)


def upper_district(mesh, collection, materials):
    ramp_south, ramp_north = 99,111
    low, plaza, crest = 2.7,5.4,8.1
    for s in (-1,1):
        left,right = sorted((27*s,31*s))
        stairs(mesh,left,right,ramp_south,ramp_north,low,plaza,'y')
        aqueduct(mesh,29*s,99,29*s,111,low-.13,-16,4.0,3,('basalt','indigo','slate'))
        rail(mesh,s*27.035,99,s*27.035,111,low,plaza,'peach')
        rail(mesh,s*30.965,99,s*30.965,111,low,plaza,'aqua')
        rail(mesh,s*31.0,111.04,s*31.95,111.04,plaza)
        rail(mesh,s*31.96,111.06,s*31.96,120.96,plaza)
        rail(mesh,s*31.98,121.04,s*40.96,121.04,plaza)
        rail(mesh,s*40.96,121.04,s*40.96,137.95,plaza)
        rail(mesh,s*40.96,137.95,s*17.04,137.95,plaza)
        rail(mesh,s*16.96,138.04,s*16.96,141.96,plaza)
        rail(mesh,s*16.96,141.96,s*6.04,141.96,plaza)
        rail(mesh,s*5.96,142,s*5.96,151,plaza,crest,'peach')
        rail(mesh,s*6.02,151.05,s*18.96,151.05,crest)
        rail(mesh,s*18.96,151.05,s*18.96,162.95,crest)
        for a in (33.7,37.6):
            skull_baluster(mesh,s*a,137.97,plaza,pi/2)
        for a,b in [(34.5,121.22),(37,121.22),(39.4,121.22),(15.65,141.72)]:
            flowers(mesh,s*a,b,plaza+.023,.29,36)
        for i,x in enumerate((12.52,18.56)):
            house(mesh,s*x,119.45,plaza,5.64,5.60,2+i%2,
                  ('ochre','jade','rose','teal')[i+(2 if s>0 else 0)],0,True)
        house(mesh,s*31.2,132.38,plaza,6.16,6.16,3,'pink' if s>0 else 'cyan',-s*pi/2,True)
        house(mesh,s*31.8,132.9,plaza+8.25,4.92,5.55,2,'coral' if s>0 else 'lilac',-s*pi/2,True)
        # Towers flank the stair without narrowing the open span below the arch.
        a = s*7.62
        mesh.box(a,152.02,crest+2.25,3.17,2.30,4.50,'indigo')
        mesh.box(a,152.02,crest+.32,3.25,2.35,.64,'basalt')
        mesh.box(a,152.02,crest+3.24,3.29,2.44,.16,'gold')
        mesh.box(a,150.83,crest+2.66,1.01,.15,1.58,'eye')
        mesh.gem(a,150.72,crest+2.70,.34,.09,.55,'amber',9,5)
        mesh.drum(a,152.02,crest+4.60,1.92,1.51,.32,'gold',8,.92)
        mesh.drum(a,152.02,crest+5.13,1.72,1.32,.83,'wine',8,.46)
        mesh.gem(a,152.02,crest+5.77,.29,.29,.29,'orchid',8,4)
    for x0,x1,n0,n1,h in [(-32,32,111,125,plaza), (-17,17,125,142,plaza),
                           (-41,-32,121,125,plaza),(32,41,121,125,plaza),
                           (-41,-17,125,138,plaza),(17,41,125,138,plaza),
                           (-19,19,151,163,crest)]:
        mesh.box((x0+x1)/2,(n0+n1)/2,h-.585,x1-x0,n1-n0,1.17,'basalt')
        paving(mesh,x0,x1,n0,n1,h,1.09)
    stairs(mesh,-6,6,142,151,plaza,crest,'y')
    for a,b,c,d,h,w,n in [(-32,111,32,111,plaza,3.4,11),
                            (-41,125,41,125,plaza,3.5,12),
                            (-17,141,17,141,plaza,2.8,6),
                            (-19,162,19,162,crest,3.0,7)]:
        aqueduct(mesh,a,b,c,d,h-.17,-18,w,n,('basalt','indigo','bronze'))
    rail(mesh,-26.98,111.04,26.98,111.04,plaza)
    rail(mesh,-18.96,162.96,18.96,162.96,crest)
    for a in (-17,-13,-9,-5,0,5,9,13,17):
        skull_baluster(mesh,a,162.91,crest)
    for a,b,h in UPPER_LAMPS:
        for s in (-1,1):
            lamp(mesh,s*a,b,h,'aqua' if a>12 else 'amber')
    for a,b,cloth in UPPER_STALLS:
        for s in (-1,1):
            market_stall(mesh,s*a,b,plaza,cloth)
    for y,w,h in [(114.3,13.7,plaza+6.16),(124.05,21.0,plaza+7.15),(134.3,14.2,plaza+5.45)]:
        bunting(mesh,-w,w,y,h,.84)
    for i in range(38):
        a = i*2*pi/38
        mesh.box(4.2*cos(a),131.45+4.2*sin(a),plaza+.028,.15,.53,.037,
                 'bronze' if i%2 else 'gold',a+pi/4)
    for a in (-13.1,-8.8,8.8,13.1):
        for b in (126.2,139.9):
            flowers(mesh,a,b,plaza+.015,.32,52)
    for i in range(29):
        x = (i-14)*.36
        flowers(mesh,x,154.14,crest+.022,.19,16)
    for s in (-1,1):
        for i in range(6):
            flowers(mesh,s*(8.1+i*1.45),162.38,crest+.022,.23,24)
    p = frame(0,152.07,0)
    arch(mesh,p,0,crest+2.43,5.68,3.46,.52,1.30,'indigo')
    arch(mesh,frame(0,151.36,0),0,crest+2.45,5.75,3.53,.14,.20,'gold')
    for i in range(23):
        a = pi*i/22
        mesh.gem(5.95*cos(a),151.192,crest+2.46+3.70*sin(a),.075,.078,.075,
                 ('peach','aqua','amber','orchid')[i%4],7,3)
    mesh.box(0,151.95,crest+6.32,7.62,.48,.75,'basalt')
    sign(collection,materials,'MIRADOR DE LA CORONA',0,151.65,crest+6.16,.52)
    skull(mesh,0,151.80,crest+7.53,.86)


def _house_bounds(hh):
    hx = abs(cos(hh[2]))*hh[3]/2 + abs(sin(hh[2]))*hh[4]/2 + .1
    hy = abs(sin(hh[2]))*hh[3]/2 + abs(cos(hh[2]))*hh[4]/2 + .1
    return (hh[0]-hx, hh[0]+hx, hh[1]-hy, hh[1]+hy)


def hillside(mesh, x, y, w, d, tiers, base, seed_style, label):
    z = base
    prev = None
    for level in range(tiers):
        f = 1 - .62*level/tiers
        radius_x, radius_y = w*f/2, d*f/2
        u = x + sin(level*1.7+seed_style)*w*.085 + level*w*.008
        v = y + cos(level*.8+seed_style)*d*.10
        h = RNG.uniform(3.2,5.0) if level else RNG.uniform(4.6,7.2)
        if not level:
            # The ground tier tops out at street level (0) so a skyline
            # street can run straight onto its deck.
            h = -base
        mesh.drum(u,v,z+h/2,radius_x*.92,radius_y*.89,h, RNG.choice(['slate','basalt','wine','indigo']),8,1.16)
        mesh.drum(u,v,z+h-.13,radius_x*1.13,radius_y*1.04,.24,'bronze' if level%2 else 'slate',8)
        mesh.drum(u,v,z+h+.015,radius_x*1.12,radius_y*1.03,.10,'slate',8)
        z += h
        count = max(3, round((w+d)*f/10))
        detailed = y < 68 and level < tiers-2
        tier_houses = []
        for i in range(count):
            a = i*2*pi/count + RNG.uniform(-.13,.13)
            xx, yy = u+radius_x*.76*sin(a), v-radius_y*.75*cos(a)
            hw, hd = RNG.uniform(3.1,5.6), RNG.uniform(3.4,5.5)
            house(mesh,xx,yy,z+.04,hw,hd,
                  RNG.choice([1, 1, 2, 2, 3]),RNG.choice(FACADES),a*.94,detailed)
            tier_houses.append((xx, yy, a*.94, hw, hd))
            for k in range(3 + int(i%2==0)):
                t = a+(k-1.3)*.127
                shade = ('aqua','orchid','amber','peach')[(i+k+level)%4]
                mesh.gem(u+radius_x*1.057*sin(t),v-radius_y*.971*cos(t),z+.115,
                         .096,.096,.112,shade,6,3)
        # Walkable deck ring around this tier: wide enough to stand in
        # front of every house on it.
        stands = [(hx+sin(ang)*(hd/2+1.1), hy-cos(ang)*(hd/2+1.1)) for hx, hy, ang, _hw, hd in tier_houses]
        deck_rx = max([abs(sx-u) for sx, _ in stands] + [radius_x*.92+.8]) + 1.3
        deck_ry = max([abs(sy-v) for _, sy in stands] + [radius_y*.89+.8]) + 1.3
        # Neighbouring ground decks can overlap in plan; a few millimetres
        # of per-block offset keep their top faces from z-fighting.
        _eps = (round(seed_style*10) + level*7) % 5 * .008
        mesh.drum(u, v, z-.3+_eps, deck_rx, deck_ry, .6, 'slate', 16)
        TERRACES.append([f'Hillside {label} tier {level+1}', u, v, deck_rx*.97, deck_ry*.97, z])
        if not level:
            BLOCK_TIER0.append((label, u, v, deck_rx, deck_ry, z))
        if prev is not None:
            pu, pv, prx, pry, ptop, phouses = prev
            # The drum above blocks the deck below it (only at that floor).
            DYN_CIRCLES.append([u, v, min(radius_x*.92, radius_y*.89)-1.6, ptop-.5, z-.5])
            STAIR_JOBS.append((prev, (u, v, deck_rx, deck_ry, z, tier_houses)))
        prev = (u, v, deck_rx, deck_ry, z, tier_houses)
        z += RNG.uniform(1.1,2.8)
    # Varied small caps and glowing bell towers, not monolithic full-height buildings.
    cap_w, cap_d = RNG.uniform(4.1,5.8), RNG.uniform(4.0,5.45)
    house(mesh,u,v,z,cap_w,cap_d,2,RNG.choice(FACADES),.14,True)
    _b = _house_bounds((u, v, .14, cap_w, cap_d))
    DYN_BOXES.append([_b[0], _b[1], _b[2], _b[3], prev[4]-.5, z+4])
    mesh.drum(u,v,z+6.8,1.74,1.55,.45,'gold',8,.86)
    mesh.gem(u,v,z+7.84,1.41,1.43,1.15,RNG.choice(['rose','blue','teal']),10,5)
    mesh.gem(u,v,z+9.03,.15,.15,.34,'amber',8,3)


def _build_hillside_stair(mesh, prev, curr):
    """Landing + slope + landing joining two tier decks, placed on the
    side with the longer run and shifted clear of every recorded building."""
    pu, pv, prx, pry, ptop, _phouses = prev
    u, v, deck_rx, deck_ry, z, _houses = curr

    def _edge(cu, cv, crx, cry, cx_s, north):
        t = max(.05, 1-((cx_s-cu)/crx)**2)
        return cv + (cry if north else -cry)*sqrt(t)

    def _plan(cx_s, north):
        ey_low = _edge(pu, pv, prx, pry, cx_s, north)
        ey_up = _edge(u, v, deck_rx, deck_ry, cx_s, north)
        if north:
            return (ey_low+2, ey_low, ey_up, ey_up-1.5)  # land, slope ends, land
        return (ey_low-2, ey_low, ey_up, ey_up+1.5)

    def _hit_score(rect):
        """Buildings the stair footprint (grown by the visitor's body
        radius) would soil, as (count, overlap area)."""
        x0, x1, y0, y1 = rect
        x0, x1, y0, y1 = x0-.33, x1+.33, y0-.33, y1+.33
        count = area = 0
        for b in DYN_BOXES:
            if b[4] <= z and b[5] >= ptop and b[0] < x1 and b[1] > x0 and b[2] < y1 and b[3] > y0:
                count += 1
                area += (min(b[1], x1)-max(b[0], x0)) * (min(b[3], y1)-max(b[2], y0))
        return count, area

    south_run = _plan(pu, False)[2] - _plan(pu, False)[1]
    north_run = _plan(pu, True)[1] - _plan(pu, True)[2]
    sides = (False, True) if south_run >= north_run else (True, False)
    centres = [pu+off*prx for off in (0, .25, -.25, .4, -.4, .55, -.55, .7, -.7, .85, -.85)]
    centres += [u+off*deck_rx for off in (0, .4, -.4, .7, -.7)]
    chosen = None
    fallback = None
    for north in sides:
        for cx_s in centres:
            ys, y0s, y1s, yn = _plan(cx_s, north)
            run = (y0s-y1s) if north else (y1s-y0s)
            if run < .8:
                continue
            ya, yb = min(ys, yn), max(ys, yn)
            score = _hit_score((cx_s-1.3, cx_s+1.3, ya, yb))
            if score[0] == 0:
                chosen = (north, cx_s, ys, y0s, y1s, yn)
                break
            if fallback is None or score < fallback[0]:
                fallback = (score, (north, cx_s, ys, y0s, y1s, yn))
        if chosen:
            break
    if chosen is None:
        chosen = fallback[1] if fallback else (sides[0], pu, *_plan(pu, sides[0]))
    north, cx_s, ys, y0s, y1s, yn = chosen
    xa, xb = cx_s-1.3, cx_s+1.3
    DYN_WALKS_TIERS.append(['Hillside Stair', xa, xb, min(ys, y0s), max(ys, y0s), ptop])
    DYN_WALKS_TIERS.append(['Hillside Stair', xa, xb, min(y0s, y1s), max(y0s, y1s), ptop, z, 'y'] if not north
                           else ['Hillside Stair', xa, xb, min(y0s, y1s), max(y0s, y1s), z, ptop, 'y'])
    DYN_WALKS_TIERS.append(['Hillside Stair', xa, xb, min(y1s, yn), max(y1s, yn), z])
    if north:
        stairs(mesh, xa, xb, y1s, y0s, ptop, z, 'y', True)
        rail(mesh, xa, y1s, xa, y0s, z, ptop)
        rail(mesh, xb, y1s, xb, y0s, z, ptop)
        mesh.box(cx_s, (ys+y0s)/2, ptop-.3, 2.6, abs(y0s-ys), .6, 'slate')
        mesh.box(cx_s, y0s+1, ptop-8, 2.4, 1.4, 16, 'basalt')
    else:
        stairs(mesh, xa, xb, y0s, y1s, ptop, z, 'y')
        rail(mesh, xa, y0s, xa, y1s, ptop, z)
        rail(mesh, xb, y0s, xb, y1s, ptop, z)
        mesh.box(cx_s, (ys+y0s)/2, ptop-.3, 2.6, abs(y0s-ys), .6, 'slate')
        mesh.box(cx_s, y0s-1, ptop-8, 2.4, 1.4, 16, 'basalt')


def _seg_dist(px, py, ax, ay, bx, by):
    dx, dy = bx-ax, by-ay
    length2 = dx*dx + dy*dy
    if not length2:
        return sqrt((px-ax)**2 + (py-ay)**2)
    t = max(0, min(1, ((px-ax)*dx + (py-ay)*dy)/length2))
    return sqrt((px-(ax+t*dx))**2 + (py-(ay+t*dy))**2)


def _find_street_path(start, goal, blocked, cols, rows, ox, oy, cell):
    """A* over the obstacle grid; returns cell-centre points or None."""
    def _cell(px, py):
        ix = min(cols-1, max(0, int((px-ox)/cell)))
        iy = min(rows-1, max(0, int((py-oy)/cell)))
        return ix, iy
    six, siy = _cell(*start)
    gix, giy = _cell(*goal)
    start_i, goal_i = siy*cols+six, giy*cols+gix
    if start_i == goal_i:
        return [(ox+(six+.5)*cell, oy+(siy+.5)*cell)]
    gscore = [float('inf')]*(cols*rows)
    came = [-1]*(cols*rows)
    visited = bytearray(cols*rows)
    gscore[start_i] = 0
    heap = [((abs(six-gix)+abs(siy-giy))*cell, start_i)]
    while heap:
        _f, cur = heapq.heappop(heap)
        if cur == goal_i:
            break
        if visited[cur]:
            continue
        visited[cur] = 1
        cx, cy = cur % cols, cur//cols
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = cx+dx, cy+dy
            if not (0 <= nx < cols and 0 <= ny < rows):
                continue
            ni = ny*cols+nx
            if blocked[ni] and ni != goal_i:
                continue
            ng = gscore[cur] + cell
            if ng < gscore[ni]:
                gscore[ni] = ng
                came[ni] = cur
                heapq.heappush(heap, (ng + (abs(nx-gix)+abs(ny-giy))*cell, ni))
    if gscore[goal_i] == float('inf'):
        return None
    path = []
    cur = goal_i
    while cur != -1:
        path.append((ox+(cur % cols+.5)*cell, oy+(cur//cols+.5)*cell))
        cur = came[cur]
    path.reverse()
    return path


def _merge_street_rects(rects):
    merged = []
    for orient in ('h', 'v'):
        groups = {}
        for o, fixed, lo, hi in rects:
            if o == orient:
                groups.setdefault(fixed, []).append((lo, hi))
        for fixed, ivs in groups.items():
            ivs.sort()
            clo, chi = ivs[0]
            for lo, hi in ivs[1:]:
                if lo <= chi+.01:
                    chi = max(chi, hi)
                else:
                    merged.append((orient, fixed, clo, chi))
                    clo, chi = lo, hi
            merged.append((orient, fixed, clo, chi))
    return merged


def _street_geometry(mesh, rects):
    for orient, fixed, lo, hi in rects:
        length = hi-lo
        mid = (lo+hi)/2
        if orient == 'h':
            mesh.box(mid, fixed, -.315, length, 5, .63, 'slate')
            for s in (-1, 1):
                mesh.box(mid, fixed+s*2.41, .235, length, .18, .5, 'bronze')
            px = lo+5.5
            while px < hi-2:
                for s in (-1, 1):
                    mesh.box(px, fixed+s*1.7, -9.75, 1.4, 1.4, 18.5, 'basalt')
                    mesh.gem(px, fixed+s*2.41, .62, .09, .09, .09, 'amber', 6, 3)
                px += 11
        else:
            mesh.box(fixed, mid, -.33, 5, length, .63, 'slate')
            for s in (-1, 1):
                mesh.box(fixed+s*2.41, mid, .22, .18, length, .5, 'bronze')
            py = lo+5.5
            while py < hi-2:
                for s in (-1, 1):
                    mesh.box(fixed+s*1.7, py, -9.75, 1.4, 1.4, 18.5, 'basalt')
                    mesh.gem(fixed+s*2.41, py, .62, .09, .09, .09, 'amber', 6, 3)
                py += 11


def skyline(mesh):
    for i, (x, y, w, d, n, h) in enumerate(SKYLINE_BLOCKS):
        hillside(mesh, x, y, w, d, n, h, i*.84, str(i+1))
    for _prev, _curr in STAIR_JOBS:
        _build_hillside_stair(mesh, _prev, _curr)
    for x, y, xx, yy, deck, base, w, spans in SKYLINE_AQUEDUCTS:
        aqueduct(mesh, x, y, xx, yy, deck, base, w, spans, ('basalt', 'indigo', RNG.choice(['aqua', 'orchid', 'gold'])))
    mesh.box(0, 95, -20.25, 440, 380, .5, 'abyss')

    # Slopes from the high playable decks down to street level (0), where
    # the skyline streets run. Bridge and arrival portals are already at 0.
    portal_slopes = [
        (['Skyline Stair', -31.5, -26.5, 138, 146, 5.4, 0, 'y'], (-31.5, -26.5, 138, 146, 0, 5.4, 'y', True), (-29, 144.5)),
        (['Skyline Stair', 26.5, 31.5, 138, 146, 5.4, 0, 'y'], (26.5, 31.5, 138, 146, 0, 5.4, 'y', True), (29, 144.5)),
        (['Skyline Stair', -2.5, 2.5, 163, 175, 8.1, 0, 'y'], (-2.5, 2.5, 163, 175, 0, 8.1, 'y', True), (0, 173)),
        (['Skyline Stair', -27, -19, 154.5, 159.5, 0, 8.1, 'x'], (-27, -19, 154.5, 159.5, 0, 8.1, 'x', False), (-25, 157)),
        (['Skyline Stair', 19, 27, 154.5, 159.5, 8.1, 0, 'x'], (19, 27, 154.5, 159.5, 0, 8.1, 'x', True), (25, 157)),
    ]
    for walk, sargs, (px_, py_) in portal_slopes:
        DYN_WALKS_PORTALS.append(walk)
        stairs(mesh, *sargs)
        mesh.box(px_, py_, -8, 2.4, 2.4, 16, 'basalt')

    # Obstacle grid for routing the skyline streets. Streets run at height
    # 0, the same level as the bridge, arrival court and every hillside
    # ground-tier deck, so those floors are passable and only their
    # buildings block the way; elevated decks and stairs are obstacles.
    cell, ox, oy, cols, rows = 2.5, -132.5, -12.5, 108, 105
    blocked = bytearray(cols*rows)
    def _mark(x0, x1, y0, y1, pad):
        ix0 = max(0, int((x0-pad-ox)//cell))
        ix1 = min(cols-1, int((x1+pad-ox)//cell))
        iy0 = max(0, int((y0-pad-oy)//cell))
        iy1 = min(rows-1, int((y1+pad-oy)//cell))
        for iy in range(iy0, iy1+1):
            cyy = oy+(iy+.5)*cell
            if not (y0-pad <= cyy <= y1+pad):
                continue
            for ix in range(ix0, ix1+1):
                if x0-pad <= ox+(ix+.5)*cell <= x1+pad:
                    blocked[iy*cols+ix] = 1
    for walk in WALKS:
        if len(walk) > 6 or walk[5] != 0:
            _mark(walk[1], walk[2], walk[3], walk[4], 2.6)
    for box in BOXES:
        _mark(box[0], box[1], box[2], box[3], 2.5)
    for x0, x1, y0, y1 in [
        (6.8, 13.8, 55, 72.5), (-13.8, -6.8, 55, 72.5),
        (15.4, 22, 67, 75), (15.4, 22, 86, 94), (-22, -15.4, 67, 75), (-22, -15.4, 86, 94),
        (6.8, 23, 99.3, 106.8), (-23, -6.8, 99.3, 106.8), (-6.6, 6.6, 99.8, 106.6),
    ]:
        _mark(x0, x1, y0, y1, 2.5)
    for bx0, bx1, by0, by1, bz0, bz1 in DYN_BOXES:
        if bz0 <= 0 <= bz1:
            _mark(bx0, bx1, by0, by1, 2.5)
    for ccx, ccy, cr, cz0, cz1 in DYN_CIRCLES:
        if not (cz0 <= 0 <= cz1):
            continue
        rr = cr+2.5
        ix0 = max(0, int((ccx-rr-ox)//cell))
        ix1 = min(cols-1, int((ccx+rr-ox)//cell))
        iy0 = max(0, int((ccy-rr-oy)//cell))
        iy1 = min(rows-1, int((ccy+rr-oy)//cell))
        for iy in range(iy0, iy1+1):
            cyy = oy+(iy+.5)*cell
            for ix in range(ix0, ix1+1):
                cxx = ox+(ix+.5)*cell
                if (cxx-ccx)**2 + (cyy-ccy)**2 < rr*rr:
                    blocked[iy*cols+ix] = 1
    for iy in range(rows):
        cy_ = oy+(iy+.5)*cell
        for ix in range(cols):
            if blocked[iy*cols+ix]:
                continue
            cx_ = ox+(ix+.5)*cell
            if any(_seg_dist(cx_, cy_, ax, ay, bx_, by_) < 3.4 for ax, ay, bx_, by_, *_ in SKYLINE_AQUEDUCTS):
                blocked[iy*cols+ix] = 1

    portal_exits = [(-4, 18), (4, 18), (-9, 44), (9, 44), (-29, 146), (29, 146), (0, 175), (-27, 157), (27, 157)]

    def _approach(side, u0, v0, deck_rx, deck_ry):
        if side == 'south':
            walk = ['Skyline Street', u0-2.5, u0+2.5, v0-deck_ry-6.5, v0-deck_ry+2, 0]
            slab = (u0-2.5, u0+2.5, v0-deck_ry-6.5, v0-deck_ry)
        elif side == 'north':
            walk = ['Skyline Street', u0-2.5, u0+2.5, v0+deck_ry-2, v0+deck_ry+6.5, 0]
            slab = (u0-2.5, u0+2.5, v0+deck_ry, v0+deck_ry+6.5)
        elif side == 'west':
            walk = ['Skyline Street', u0-deck_rx-6.5, u0-deck_rx+2, v0-2.5, v0+2.5, 0]
            slab = (u0-deck_rx-6.5, u0-deck_rx, v0-2.5, v0+2.5)
        else:
            walk = ['Skyline Street', u0+deck_rx-2, u0+deck_rx+6.5, v0-2.5, v0+2.5, 0]
            slab = (u0+deck_rx, u0+deck_rx+6.5, v0-2.5, v0+2.5)
        DYN_WALKS_STREETS.append(walk)
        sx0, sx1, sy0, sy1 = slab
        mesh.box((sx0+sx1)/2, (sy0+sy1)/2, -.32, sx1-sx0, sy1-sy0, .64, 'slate')
        if sx1-sx0 > sy1-sy0:
            for s in (-1, 1):
                mesh.box((sx0+sx1)/2, (sy0+sy1)/2+s*2.41, .23, sx1-sx0, .18, .5, 'bronze')
            for px in (sx0+1.5, sx1-1.5):
                for s in (-1, 1):
                    mesh.box(px, (sy0+sy1)/2+s*1.7, -6.5, 1.4, 1.4, 12, 'basalt')
        else:
            for s in (-1, 1):
                mesh.box((sx0+sx1)/2+s*2.41, (sy0+sy1)/2, .23, .18, sy1-sy0, .5, 'bronze')
            for py in (sy0+1.5, sy1-1.5):
                for s in (-1, 1):
                    mesh.box((sx0+sx1)/2+s*1.7, py, -6.5, 1.4, 1.4, 12, 'basalt')

    street_rects = []
    for bi, (bx, by, bw, bd, _bn, _bh) in enumerate(SKYLINE_BLOCKS):
        label, u0, v0, deck_rx, deck_ry, _top0 = BLOCK_TIER0[bi]
        gates = {'south': (u0, v0-deck_ry-4), 'north': (u0, v0+deck_ry+4),
                 'west': (u0-deck_rx-4, v0), 'east': (u0+deck_rx+4, v0)}
        # Try every portal/gate pairing, closest gate approach first.
        candidates = sorted(
            ((p, s) for p in portal_exits for s in ('south', 'north', 'west', 'east')),
            key=lambda ps: (ps[0][0]-gates[ps[1]][0])**2 + (ps[0][1]-gates[ps[1]][1])**2)
        for p, side in candidates:
            path = _find_street_path(p, gates[side], blocked, cols, rows, ox, oy, cell)
            if path is None:
                continue
            if len(path) >= 2:
                runs = []
                run_start, prev_p, pdir = path[0], path[0], None
                for pt in path[1:]:
                    d = (0 if pt[0] == prev_p[0] else (1 if pt[0] > prev_p[0] else -1),
                         0 if pt[1] == prev_p[1] else (1 if pt[1] > prev_p[1] else -1))
                    if pdir is not None and d != pdir:
                        runs.append((run_start, prev_p))
                        run_start = prev_p
                    pdir, prev_p = d, pt
                runs.append((run_start, prev_p))
                for ri, (a, b) in enumerate(runs):
                    ext_a = 5 if ri == 0 else 2.5
                    ext_b = 5 if ri == len(runs)-1 else 2.5
                    if a[1] == b[1]:
                        lo, hi = (a[0]-ext_a, b[0]+ext_b) if b[0] >= a[0] else (b[0]-ext_b, a[0]+ext_a)
                        street_rects.append(('h', a[1], lo, hi))
                    else:
                        lo, hi = (a[1]-ext_a, b[1]+ext_b) if b[1] >= a[1] else (b[1]-ext_b, a[1]+ext_a)
                        street_rects.append(('v', a[0], lo, hi))
            _approach(side, u0, v0, deck_rx, deck_ry)
            break
        else:
            raise RuntimeError(f'No skyline street reaches hillside block {label}')

    merged = _merge_street_rects(street_rects)
    for orient, fixed, lo, hi in merged:
        if orient == 'h':
            DYN_WALKS_STREETS.append(['Skyline Street', lo, hi, fixed-2.5, fixed+2.5, 0])
        else:
            DYN_WALKS_STREETS.append(['Skyline Street', fixed-2.5, fixed+2.5, lo, hi, 0])
    _street_geometry(mesh, merged)


def build():
    RNG.seed(24091917)
    window = bpy.context.window_manager.windows[0]
    old = bpy.data.scenes.get(SCENE)
    scene = bpy.data.scenes.new(SCENE if old is None else SCENE+' · rebuilding')
    window.scene = scene
    if old is not None:
        objects = list(old.objects)
        geometry = {obj.data for obj in objects if obj.data}
        for obj in objects:
            bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.scenes.remove(old)
        bpy.data.batch_remove(ids=[data for data in geometry if data.users == 0])
        scene.name = SCENE
    scene.unit_settings.system = 'METRIC'
    scene.unit_settings.scale_length = 1.0
    scene.world = bpy.data.worlds.get('Coco | Violet night') or bpy.data.worlds.new('Coco | Violet night')
    scene.world.color = (.042,.027,.108)
    materials = {}
    for name, (hex_color, *strength) in PALETTE.items():
        mat = bpy.data.materials.get('Coco | '+name) or bpy.data.materials.new('Coco | '+name)
        mat.diffuse_color = rgb(hex_color)
        mat.use_nodes = True
        shader = mat.node_tree.nodes.get('Principled BSDF')
        shader.inputs['Base Color'].default_value = mat.diffuse_color
        shader.inputs['Roughness'].default_value = .58 if name in ('water', 'ripple','gold') else .82
        if strength:
            shader.inputs['Emission Color'].default_value = mat.diffuse_color
            shader.inputs['Emission Strength'].default_value = strength[0]
        materials[name] = mat
    collection = scene.collection
    for name, generate in [('01 | The Marigold Crossing', crossing),
                           ('02 | Arrival terraces and checkpoint', lambda m: arrival(m, collection, materials)),
                           ('03 | Plaza, markets and Belfry Walk', lambda m: district(m, collection, materials)),
                           ('04 | Terraced city and viaducts', skyline),
                           ('05 | Lantern Quarter and Crown Overlook', lambda m: upper_district(m, collection, materials))]:
        mesh = Mesh(name)
        generate(mesh)
        mesh.finish(collection, materials)
    bpy.context.view_layer.update()
    for area in window.screen.areas:
        if area.type == 'VIEW_3D':
            from mathutils import Vector
            region = area.spaces.active.region_3d
            region.view_location = (0,45,9)
            region.view_distance = 90
            region.view_rotation = Vector((-.19,1,-.13)).to_track_quat('-Z','Y')
            area.spaces.active.clip_end = 650
    print(f'{scene.name}: {len(scene.objects)} objects; metric scale {scene.unit_settings.scale_length}')
    return scene


def export(root=ROOT):
    root = Path(root)
    (root/'public/assets').mkdir(parents=True, exist_ok=True)
    (root/'shared').mkdir(parents=True, exist_ok=True)
    target = root/'public/assets/ciudad.glb'
    if bpy.context.scene.name != SCENE:
        raise RuntimeError('Activate the generated Coco scene before exporting')
    result = bpy.ops.export_scene.gltf(filepath=str(target), export_format='GLB', export_yup=True,
                                      use_active_scene=True, export_cameras=False, export_lights=False,
                                      export_texcoords=False, export_tangents=False, export_animations=False,
                                      export_draco_mesh_compression_enable=True,
                                      export_draco_mesh_compression_level=5,
                                      export_draco_position_quantization=16)
    if result != {'FINISHED'}:
        raise RuntimeError(f'glTF export failed: {result}')
    nav = dict(walks=WALKS+DYN_WALKS_STREETS+DYN_WALKS_TIERS+DYN_WALKS_PORTALS,
               terraces=TERRACES, boxes=BOXES+DYN_BOXES, circles=CIRCLES+DYN_CIRCLES,
               spawns=SPAWNS)
    (root/'shared/district.json').write_text(json.dumps(nav, indent=2)+'\n', encoding='utf-8')
    scene = bpy.context.scene
    print(f'{target.name}: {target.stat().st_size:,} bytes; {sum(len(o.data.polygons) for o in scene.objects if o.type == "MESH"):,} Blender mesh faces')


if __name__ == '__main__':
    build()
    export()
