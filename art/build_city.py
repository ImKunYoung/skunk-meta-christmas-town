"""Deterministic, original Blender geometry for the playable district (metres, +Y north).

Run with Blender 5.x or execute this file and call build()/export() through Blender MCP.
"""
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
    'petal5': (0xdc480a, 0.62), 'water': (0x147181, 0.28), 'ripple': (0x5ac7b7, 0.45),
    'abyss': (0x281f4c, 0.18), 'leaf': (0x245949,),
}
PETALS = ('petal0', 'petal1', 'petal1', 'petal2', 'petal2', 'petal3', 'petal4', 'petal5')
FACADES = ('rose', 'coral', 'pink', 'wine', 'indigo', 'blue', 'cyan', 'teal', 'jade', 'mint', 'ochre', 'sand', 'lilac')
WINDOWS = ('amber', 'amber', 'cream', 'cream', 'peach', 'orchid', 'aqua', 'violet', 'navy')
FLOORS = ('pave1', 'pave2', 'pave3', 'pave4', 'pave1')

# name, west, east, south, north, floor height; stairs also have end height and slope axis.
WALKS = [
    ('Marigold Bridge', -4.2, 4.2, -8, 37.5, 0),
    ('Arrival Gate', -9.5, 9.5, 37, 50, 0),
    ('Arrival Gate', -6.5, 6.5, 50, 56, 0, 0.9, 'y'),
    ('Lantern Street', -6.5, 6.5, 56, 69, 0.9),
    ('Plaza of Memories', -15, 15, 68, 92, 0.9),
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
BOXES = [(-8.25, -3.75, 40.4, 44.6), (3.75, 8.25, 40.4, 44.6),
         (-14.23, -8.05, 67.35, 73.85), (8.05, 14.23, 67.35, 73.85)]
CIRCLES = [(0, 80.2, 3.35)] + [
    (s*x, y, .28) for s in (-1, 1) for x,y in (
        (8.6,38.7),(8.6,48.65),(6,54.85),(5.98,59.25),(5.98,65.15),(7.16,70.6),
        (11.9,74.9),(11.9,89.3),(34.4,76.5),(34.4,83.4),(29,88.45),(29,94.2)
    )
]
SPAWNS = [[x, y] for y in (3, 0.9, -1.25, -3.4, 5.1, 7.2, 9.3, 11.4) for x in (0, -2, 2)]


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
        for y in (-6, 1, 8, 15, 22, 29, 36):
            mesh.drum(x-side*.33, y, .25, .24, .24, .5, 'bronze', 8, .83)
            lantern(mesh, x-side*.33, y, .5, 'amber', .57)
        for _ in range(100):
            flowers(mesh, side*RNG.uniform(3.22, 4.14), RNG.uniform(-7.8, 37), .04, RNG.uniform(.19,.38), 16)
    for _ in range(7500):
        x = RNG.uniform(-4.08, 4.08)
        y = RNG.uniform(-7.95, 37.4)
        petal(mesh, x, y, RNG.uniform(.006,.059), RNG.uniform(.061,.151), RNG.random()*2*pi, RNG.choice(PETALS))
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
    for i in range(33):
        angle = pi*i/32
        a, z = 3.91*cos(angle), 3.05+3.64*sin(angle)
        mesh.gem(a, 41.36, z, .10, .067, .10, 'peach' if i%4 else 'amber', 6, 3)
    mesh.box(0, 42.12, 7.18, 5.15, .85, .71, 'basalt')
    mesh.box(0, 41.66, 6.86, 5.27, .15, .09, 'gold')
    mesh.box(0, 41.66, 7.52, 5.27, .15, .09, 'gold')
    sign(collection, materials, 'TIERRA DE LOS MUERTOS', 0, 41.62, 7.044, .461)
    skull(mesh, 0, 41.61, 8.45, .88)
    for i in range(23):
        a = (i-11)*.236
        flowers(mesh, a, 41.7, 7.54 + .29*(1-abs(i-11)/11), .24, 14)


def fountain(mesh):
    x, y, floor = 0, 80.2, .9
    mesh.drum(x, y, floor+.105, 3.35, 3.35, .21, 'basalt', 24)
    mesh.drum(x, y, floor+.24, 3.14, 3.14, .14, 'mint', 24)
    mesh.drum(x, y, floor+.37, 3.02, 3.02, .17, 'teal', 24)
    mesh.hoop(x, y, floor+.51, 2.91, .31, .24, 'verdigris')
    mesh.hoop(x, y, floor+.64, 2.96, .34, .10, 'sand')
    mesh.hoop(x, y, floor+.694, 2.887, .06, .012, 'aqua')
    mesh.drum(x, y, floor+.462, 2.66, 2.66, .05, 'water', 36)
    for n, r in enumerate((1.28, 1.76, 2.1, 2.47)):
        mesh.hoop(x, y, floor+.492+n*.003, r, .028, .007, 'ripple', 34)
    mesh.drum(x, y, floor+.68, 1.36, 1.36, .34, 'basalt', 16, .93)
    mesh.drum(x, y, floor+1.1, .89, .89, .53, 'teal', 12, .83)
    mesh.drum(x, y, floor+1.39, .93, .93, .12, 'gold', 16)
    skull(mesh, x, y-.1, floor+2.48, 1.33)
    for i in range(24):
        a = i*2*pi/24
        flowers(mesh, x+1.21*cos(a), y+1.21*sin(a), floor+.88, .185, 13)
    for i in range(18):
        a = (i+RNG.random()*.18)*2*pi/18
        r = RNG.uniform(1.52, 2.17)
        xx, yy = x+r*cos(a), y+r*sin(a)
        h = RNG.uniform(.13,.34)
        mesh.drum(xx, yy, floor+.49+h/2, .09, .09, h, 'ivory', 7)
        mesh.gem(xx, yy, floor+.51+h+.025, .044, .044, .089, 'amber', 7, 3)
    for i in range(32):
        a = i*2*pi/32
        mesh.box(x+3.83*cos(a), y+3.83*sin(a), floor+.01, .19, .47, .03, 'gold', a+pi/4)


def district(mesh, collection, materials):
    for name, x0, x1, y0, y1, h, *slope in WALKS[3:]:
        if slope:
            other = slope[0]
            stairs(mesh, x0, x1, y0, y1, min(h,other), max(h,other), 'x', h>other)
        elif name != 'Belfry Walk':
            mesh.box((x0+x1)/2, (y0+y1)/2, h-.625, x1-x0, y1-y0, 1.25, 'basalt')
    for x0, x1, y0, y1 in [(-6.5,6.5,56,68.1), (-15,15,68.1,92), (-7,7,92,95.5),
                            (-19,-15,73,87), (15,19,73,87)]:
        paving(mesh, x0,x1,y0,y1,.9,1.36)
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
        rail(mesh, s*30.95, 98.89, s*29.03, 98.89, 2.7)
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
    # The route's cross-deck overlaps the two side approaches; keep the junctions level.
    aqueduct(mesh, -27,98,27,98,2.7,-16,4,8,('basalt','bronze','slate'))
    for s in (-1, 1):
        mesh.box(s*28,99.5,2.55,2,1,.3,'slate')
    rail(mesh,-6.95,95.44,6.95,95.44,.9)
    rail(mesh,-26.96,96.06,26.96,96.06,2.7)
    rail(mesh,-29.02,99.95,29.02,99.95,2.7)
    for x in (-20,-12,0,12,20):
        lamp(mesh,x,99.78,2.7,'aqua')
    for y in (58.0, 62.8, 66.2):
        bunting(mesh,-7.48,7.48,y,6.5,.88)
    for y in (71.2, 88.1):
        bunting(mesh,-17.65,17.65,y,8.35,1.28)
    fountain(mesh)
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


def hillside(mesh, x, y, w, d, tiers, base, seed_style):
    z = base
    for level in range(tiers):
        f = 1 - .62*level/tiers
        radius_x, radius_y = w*f/2, d*f/2
        u = x + sin(level*1.7+seed_style)*w*.085 + level*w*.008
        v = y + cos(level*.8+seed_style)*d*.10
        h = RNG.uniform(3.2,5.0) if level else RNG.uniform(4.6,7.2)
        mesh.drum(u,v,z+h/2,radius_x*.92,radius_y*.89,h, RNG.choice(['slate','basalt','wine','indigo']),8,1.16)
        mesh.drum(u,v,z+h-.13,radius_x*1.13,radius_y*1.04,.24,'bronze' if level%2 else 'slate',8)
        mesh.drum(u,v,z+h+.015,radius_x*1.12,radius_y*1.03,.10,'slate',8)
        z += h
        count = max(3, round((w+d)*f/10))
        detailed = y < 68 and level < tiers-2
        for i in range(count):
            a = i*2*pi/count + RNG.uniform(-.13,.13)
            xx, yy = u+radius_x*.76*sin(a), v-radius_y*.75*cos(a)
            house(mesh,xx,yy,z+.04,RNG.uniform(3.1,5.6),RNG.uniform(3.4,5.5),
                  RNG.choice([1, 1, 2, 2, 3]),RNG.choice(FACADES),a*.94,detailed)
            if i%2==0:
                shade = RNG.choice(['aqua','orchid','amber','peach'])
                for k in range(2):
                    mesh.gem(u+radius_x*1.055*sin(a+.14*k),v-radius_y*.97*cos(a+.14*k),z+.12,
                             .11,.11,.13,shade,6,3)
        z += RNG.uniform(1.1,2.8)
    # Varied small caps and glowing bell towers, not monolithic full-height buildings.
    house(mesh,u,v,z,RNG.uniform(4.1,5.8),RNG.uniform(4.0,5.45),2,RNG.choice(FACADES),.14,True)
    mesh.drum(u,v,z+6.8,1.74,1.55,.45,'gold',8,.86)
    mesh.gem(u,v,z+7.84,1.41,1.43,1.15,RNG.choice(['rose','blue','teal']),10,5)
    mesh.gem(u,v,z+9.03,.15,.15,.34,'amber',8,3)


def skyline(mesh):
    blocks = [
        (-24,42,19,19,5,-13), (25,46,19,22,5,-13), (-32,65,24,22,7,-12), (38,65,25,24,6,-13),
        (-48,52,25,21,7,-14), (51,57,25,23,7,-14), (-52,89,29,24,8,-16), (50,97,25,25,8,-15),
        (-28,109,23,22,7,-10), (31,111,24,22,8,-12), (-11,124,20,20,7,-14), (11,130,24,25,8,-11),
        (-49,128,32,25,9,-10), (51,139,31,27,9,-10), (-74,102,28,26,8,-14), (78,94,30,27,8,-16),
        (-75,148,32,26,9,-13), (77,151,32,28,9,-18), (-23,161,30,28,11,-11), (27,164,31,28,10,-9),
        (1,185,34,28,11,-12), (-46,181,31,33,10,-18), (54,186,34,33,10,-15),
        (-100,155,37,34,9,-14), (105,150,38,33,9,-16), (-74,202,37,34,10,-14), (83,204,37,33,9,-17),
        (-10,221,40,36,10,-12), (35,218,40,37,10,-15),
    ]
    for i, (x,y,w,d,n,h) in enumerate(blocks):
        hillside(mesh,x,y,w,d,n,h,i*.84)
    for x, y, xx, yy, deck, base, w, spans in [
        (-48,54,-26,57,10,-15,4.1,4), (24,52,48,56,12,-15,4.4,4),
        (-52,84,-31,69,22,0,4.1,4), (35,69,51,94,21,-15,4.5,5),
        (-49,100,-28,108,15,-15,4.4,4), (29,111,55,125,24,-14,4.2,5),
        (-29,111,31,112,18,-14,4.7,7), (-49,131,50,142,34,-14,5.1,11),
        (-74,139,-48,124,27,-14,4.0,5), (51,131,79,144,18,-14,4.2,5),
        (-22,160,28,164,46,-2,4.5,7), (-43,183,50,186,32,-13,4.6,9),
    ]:
        aqueduct(mesh,x,y,xx,yy,deck,base,w,spans,('basalt','indigo',RNG.choice(['aqua','orchid','gold'])))
    mesh.box(0, 95, -20.25, 440, 380, .5, 'abyss')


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
                           ('04 | Terraced city and viaducts', skyline)]:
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
    nav = dict(walks=WALKS, boxes=BOXES, circles=CIRCLES, spawns=SPAWNS)
    (root/'shared/district.json').write_text(json.dumps(nav, indent=2)+'\n', encoding='utf-8')
    scene = bpy.context.scene
    print(f'{target.name}: {target.stat().st_size:,} bytes; {sum(len(o.data.polygons) for o in scene.objects if o.type == "MESH"):,} Blender mesh faces')


if __name__ == '__main__':
    build()
    export()
