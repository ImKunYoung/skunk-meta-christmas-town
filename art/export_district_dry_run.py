"""Headless dry-run helper that stubs bpy, runs art/build_city.py:build(),
and serializes the 18-key district nav payload to stdout as JSON.

This script never writes to art/ciudad.blend, public/assets/ciudad.glb, or
shared/district.json and runs in standard Python 3 without Blender installed.
"""
import contextlib
import json
import sys
import types
from pathlib import Path


class _Socket:
    def __init__(self):
        self.default_value = None


class _SocketDict(dict):
    def __getitem__(self, key):
        if key not in self:
            self[key] = _Socket()
        return super().__getitem__(key)


class _Node:
    def __init__(self, ntype=''):
        self.type = ntype
        self.inputs = _SocketDict()
        self.outputs = _SocketDict()


class _NodeList(list):
    def new(self, ntype):
        node = _Node(ntype)
        self.append(node)
        return node


class _Links:
    def new(self, _src, _dst):
        pass


class _NodeTree:
    def __init__(self, default_bsdf=False):
        self.nodes = _NodeList()
        self.links = _Links()
        if default_bsdf:
            self.nodes.new('BSDF_PRINCIPLED')


class _World:
    def __init__(self, name):
        self.name = name
        self.node_tree = _NodeTree()


class _Image:
    def __init__(self, name, width=4, height=4):
        self.name = name
        self.width = width
        self.height = height
        self.filepath = ''
        self.colorspace_settings = types.SimpleNamespace(name='sRGB')


class _ImageStore:
    def __init__(self):
        self._items = {}

    def get(self, name):
        return self._items.get(name)

    def new(self, name, width=4, height=4):
        img = _Image(name, width=width, height=height)
        self._items[name] = img
        return img

    def load(self, filepath, check_existing=False):
        name = Path(filepath).name
        if check_existing and name in self._items:
            return self._items[name]
        img = _Image(name)
        img.filepath = filepath
        self._items[name] = img
        return img

    def __iter__(self):
        return iter(self._items.values())


class _Material:
    def __init__(self, name):
        self.name = name
        self.diffuse_color = None
        self.node_tree = _NodeTree(default_bsdf=True)
        self._custom_props = {}

    def __setitem__(self, key, value):
        self._custom_props[key] = value

    def __getitem__(self, key):
        return self._custom_props[key]

    def get(self, key, default=None):
        return self._custom_props.get(key, default)


class _UVLoop:
    __slots__ = ('uv',)

    def __init__(self):
        self.uv = (0.0, 0.0)


class _UVLayer:
    def __init__(self, name, loop_count):
        self.name = name
        self.data = [_UVLoop() for _ in range(loop_count)]


class _UVLayers(list):
    def __init__(self, loop_count_fn):
        super().__init__()
        self._loop_count_fn = loop_count_fn

    def new(self, name='UVMap'):
        layer = _UVLayer(name, self._loop_count_fn())
        self.append(layer)
        return layer


class _Polygons:
    def __init__(self, count=0):
        self._count = count

    def __len__(self):
        return self._count

    def foreach_set(self, _attr, _vals):
        pass


class _Coord:
    __slots__ = ('x', 'y', 'z')

    def __init__(self, x, y, z):
        self.x = x
        self.y = y
        self.z = z


class _Vertex:
    __slots__ = ('co',)

    def __init__(self, xyz):
        self.co = _Coord(xyz[0], xyz[1], xyz[2])


class _MeshData:
    def __init__(self, name):
        self.name = name
        self.users = 1
        self.materials = []
        self.polygons = _Polygons(0)
        self.vertices = []
        self._loop_count = 0
        self.uv_layers = _UVLayers(lambda: self._loop_count)

    def from_pydata(self, verts, _edges, faces):
        self.vertices = [_Vertex(v) for v in verts]
        self.polygons = _Polygons(len(faces))
        self._loop_count = sum(len(f) for f in faces)

    def validate(self):
        return False

    def update(self):
        pass


class _CurveData:
    def __init__(self, name, ctype=''):
        self.name = name
        self.type = ctype
        self.users = 1
        self.materials = []


class _LightData:
    def __init__(self, name, type=''):
        self.name = name
        self.type = type
        self.users = 1


class _Object:
    def __init__(self, name, data):
        self.name = name
        self.data = data
        self.type = 'MESH' if isinstance(data, _MeshData) else 'OTHER'
        self.location = (0.0, 0.0, 0.0)
        self.rotation_euler = (0.0, 0.0, 0.0)
        self.scale = (1.0, 1.0, 1.0)


class _LinkList:
    def __init__(self):
        self._items = []

    def link(self, item):
        self._items.append(item)

    def unlink(self, item):
        self._items.remove(item)

    def __contains__(self, item):
        return item in self._items

    def __len__(self):
        return len(self._items)

    def __iter__(self):
        return iter(self._items)


class _Collection:
    def __init__(self, name):
        self.name = name
        self.objects = _LinkList()
        self.children = _LinkList()


class _Scene:
    def __init__(self, name):
        self.name = name
        self.collection = _Collection(name)
        self.objects = []
        self.unit_settings = types.SimpleNamespace(system='METRIC', scale_length=1.0)
        self.world = None


class _Store:
    def __init__(self, factory):
        self._factory = factory
        self._items = {}

    def get(self, name):
        return self._items.get(name)

    def new(self, name, *args, **kwargs):
        obj = self._factory(name, *args, **kwargs)
        self._items[name] = obj
        return obj

    def remove(self, obj, **_kwargs):
        self._items.pop(getattr(obj, 'name', None), None)

    def __iter__(self):
        return iter(self._items.values())


def _forbid_file_write(op_name):
    def _blocked(*_args, **_kwargs):
        raise RuntimeError(f'Headless dry-run forbids bpy.ops.{op_name}')

    return _blocked


def install_bpy_stub():
    bpy = types.ModuleType('bpy')
    bpy.data = types.SimpleNamespace(
        worlds=_Store(_World),
        materials=_Store(_Material),
        images=_ImageStore(),
        meshes=_Store(_MeshData),
        curves=_Store(_CurveData),
        lights=_Store(_LightData),
        objects=_Store(_Object),
        collections=_Store(_Collection),
        scenes=_Store(_Scene),
        batch_remove=lambda ids=None: None,
    )
    window = types.SimpleNamespace(scene=None, screen=types.SimpleNamespace(areas=[]))
    bpy.context = types.SimpleNamespace(
        window_manager=types.SimpleNamespace(windows=[window]),
        view_layer=types.SimpleNamespace(update=lambda: None),
        scene=None,
    )
    bpy.ops = types.SimpleNamespace(
        wm=types.SimpleNamespace(save_as_mainfile=_forbid_file_write('wm.save_as_mainfile')),
        export_scene=types.SimpleNamespace(gltf=_forbid_file_write('export_scene.gltf')),
    )
    sys.modules['bpy'] = bpy
    return bpy


def main():
    install_bpy_stub()
    art_dir = Path(__file__).resolve().parent
    if str(art_dir) not in sys.path:
        sys.path.insert(0, str(art_dir))

    with contextlib.redirect_stdout(sys.stderr):
        import build_city
        layout = build_city.build()

    nav = build_city.build_nav_payload(layout)
    sys.stdout.write(json.dumps(nav, ensure_ascii=False, separators=(',', ':')) + '\n')


if __name__ == '__main__':
    main()
