"""Deterministic, original 4x Blender geometry for Coco · Land of the Dead (metres, +Y north).

Run with Blender 5.x or execute this file and call build()/export() through Blender MCP:
    import runpy
    city = runpy.run_path(r"/absolute/path/to/art/build_city.py")
    city["export"](city["build"]())
"""
import importlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import bpy

ART_DIR = Path(__file__).resolve().parent
ROOT = ART_DIR.parent
if str(ART_DIR) not in sys.path:
    sys.path.insert(0, str(ART_DIR))

import coco_geom
import coco_landmarks
import coco_world

importlib.reload(coco_geom)
importlib.reload(coco_landmarks)
importlib.reload(coco_world)

from coco_geom import Archetypes, Layout, Mesh, RNG, SCENE, SPAWNS, make_materials
from coco_landmarks import arrival, crossing, district, upper_district
from coco_world import (
    build_4x_expanded_districts,
    build_dense_coco_skyline,
    build_transit_network,
    lower_city_and_hills,
    populate_npcs_and_path_events,
)


def _setup_coco_blender_world(scene):
    """Rich twilight purple-indigo night world & cinematic Blender lighting for look() previews."""
    world = bpy.data.worlds.get('Coco | Fantasy Twilight') or bpy.data.worlds.new('Coco | Fantasy Twilight')
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputWorld')
    bg = nt.nodes.new('ShaderNodeBackground')
    bg.inputs['Color'].default_value = (0.045, 0.025, 0.135, 1.0)
    bg.inputs['Strength'].default_value = 1.15
    nt.links.new(bg.outputs['Background'], out.inputs['Surface'])
    scene.world = world

    # Add warm key + cool violet rim sun lights for gorgeous Blender viewport previews
    # (export_lights=False keeps Three.js lighting clean & dedicated)
    for lname, energy, col, rot in (
        ('Coco | Key Sun', 2.4, (1.0, 0.86, 0.68), (0.85, 0.2, -0.6)),
        ('Coco | Rim Sun', 1.3, (0.62, 0.45, 1.0), (1.1, -0.3, 2.4)),
    ):
        ldata = bpy.data.lights.new(lname, type='SUN')
        ldata.energy = energy
        ldata.color = col
        lobj = bpy.data.objects.new(lname, ldata)
        lobj.rotation_euler = rot
        scene.collection.objects.link(lobj)


def build():
    RNG.seed(24091917)
    window = bpy.context.window_manager.windows[0]
    old = bpy.data.scenes.get(SCENE)
    scene = bpy.data.scenes.new(SCENE if old is None else SCENE + ' · rebuilding')
    window.scene = scene

    if old is not None:
        objects = list(old.objects)
        geometry = {obj.data for obj in objects if obj.data}
        for obj in objects:
            bpy.data.objects.remove(obj, do_unlink=True)
        for col in list(old.collection.children):
            bpy.data.collections.remove(col)
        bpy.data.scenes.remove(old)
        bpy.data.batch_remove(ids=[data for data in geometry if data.users == 0])
        scene.name = SCENE

    # Clean unused orphan meshes from previous builds so ciudad.blend stays crisp & compact
    orphans = [m for m in bpy.data.meshes if m.users == 0]
    if orphans:
        bpy.data.batch_remove(ids=orphans)

    scene.unit_settings.system = 'METRIC'
    scene.unit_settings.scale_length = 1.0
    _setup_coco_blender_world(scene)

    layout = Layout()
    materials = make_materials()
    archetypes = Archetypes(materials)
    collection = scene.collection

    # Sub-collections for clean scene organization
    inst_col = bpy.data.collections.new('09 | Enterable Houses & Benches')
    sky_col = bpy.data.collections.new('10 | Coco Dense Skyline Spires')
    collection.children.link(inst_col)
    collection.children.link(sky_col)

    stages = [
        ('01 | The Marigold Crossing', lambda m: crossing(m)),
        ('02 | Arrival terraces and checkpoint', lambda m: arrival(m, collection, inst_col, materials, archetypes)),
        ('03 | Plaza, markets and Belfry Walk', lambda m: district(m, collection, inst_col, materials, archetypes)),
        ('04 | Lower City causeways', lambda m: lower_city_and_hills(m, collection, inst_col, materials, archetypes)),
        ('05 | Lantern Quarter and Crown Overlook', lambda m: upper_district(m, collection, inst_col, materials, archetypes)),
        ('07 | 4x Expanded Districts, Cafes, Markets & Meeting Halls',
         lambda m: build_4x_expanded_districts(m, collection, inst_col, materials, archetypes)),
        ('08 | Elevated Trolley Viaducts & Cable Car Network',
         lambda m: build_transit_network(m)),
        ('10 | High Sky-Bridges', lambda m: build_dense_coco_skyline(m, sky_col, archetypes)),
    ]
    for name, generate in stages:
        mesh = Mesh(name, layout, inst_col=inst_col, archetypes=archetypes)
        generate(mesh)
        mesh.finish(collection, materials)

    populate_npcs_and_path_events(layout)
    bpy.context.view_layer.update()

    # Frame a dramatic vista in Blender's 3D viewport
    for area in window.screen.areas:
        if area.type == 'VIEW_3D':
            from mathutils import Vector
            region = area.spaces.active.region_3d
            region.view_location = (0, 180, 22)
            region.view_distance = 320
            region.view_rotation = Vector((-0.18, 1.0, -0.22)).to_track_quat('-Z', 'Y')
            area.spaces.active.clip_end = 1600

    total_inst_faces = sum(len(o.data.polygons) for o in scene.objects if o.type == 'MESH')
    unique_meshes = {o.data for o in scene.objects if o.type == 'MESH'}
    unique_faces = sum(len(m.polygons) for m in unique_meshes)
    print(
        f'{scene.name}: {len(scene.objects)} objects ({len(unique_meshes)} unique meshes); '
        f'{unique_faces:,} unique faces ({total_inst_faces:,} instanced); '
        f'{len(layout.interiors)} enterable buildings; {len(layout.benches)} benches; '
        f'{len(layout.spots)} spots; {len(layout.events)} events; {len(layout.npcs)} NPCs; '
        f'{len(layout.speakers)} invisible speakers; {len(layout.fountains)} fountains'
    )
    return layout


def _round_deep(val, digits=4):
    if isinstance(val, float):
        return round(val, digits)
    if isinstance(val, list):
        return [_round_deep(v, digits) for v in val]
    if isinstance(val, tuple):
        return [_round_deep(v, digits) for v in val]
    if isinstance(val, dict):
        return {k: _round_deep(v, digits) for k, v in val.items()}
    return val


def _optimize_city_glb(root, target):
    """Run scripts/optimize-city-glb.js via Node.js so ciudad.glb meets runtime GLB budgets."""
    node_bin = shutil.which('node')
    if not node_bin:
        raise RuntimeError(
            "Node.js ('node') was not found on PATH; install Node.js to run "
            "scripts/optimize-city-glb.js (or pass skip_optimize=True / --skip-optimize / "
            "SKIP_GLB_OPTIMIZE=1 for offline debugging)."
        )
    optimizer = root / 'scripts/optimize-city-glb.js'
    if not optimizer.is_file():
        raise FileNotFoundError(f'GLB optimizer script not found: {optimizer}')
    try:
        subprocess.run(
            [node_bin, str(optimizer), '--input', str(target), '--output', str(target)],
            cwd=str(root),
            check=True,
        )
    except subprocess.CalledProcessError as exc:
        raise RuntimeError(
            f'GLB optimization failed (exit {exc.returncode}) while running {optimizer}'
        ) from exc


def build_nav_payload(layout):
    return {
        'walks': _round_deep(layout.walks),
        'quads': _round_deep(layout.quads),
        'boxes': _round_deep(layout.boxes),
        'obbs': _round_deep(layout.obbs),
        'circles': _round_deep(layout.circles),
        'spawns': SPAWNS,
        'entrances': _round_deep(layout.entrances),
        'interiors': _round_deep(layout.interiors),
        'benches': _round_deep(layout.benches),
        'spots': _round_deep(layout.spots),
        'events': _round_deep(layout.events),
        'npcs': _round_deep(layout.npcs, 6),
        'speakers': _round_deep(layout.speakers),
        'fountains': _round_deep(layout.fountains),
        'transit': _round_deep(layout.transit),
        'alebrijes': _round_deep(layout.alebrijes),
        'meetingScreens': _round_deep(layout.meetingScreens),
        'overlays': _round_deep(layout.overlays),
    }


def export(layout, root=ROOT, skip_optimize=None):
    root = Path(root)
    if skip_optimize is None:
        skip_optimize = os.environ.get('SKIP_GLB_OPTIMIZE', '').strip().lower() in ('1', 'true', 'yes')
    (root / 'public/assets').mkdir(parents=True, exist_ok=True)
    (root / 'shared').mkdir(parents=True, exist_ok=True)
    (root / 'art').mkdir(parents=True, exist_ok=True)

    if bpy.context.scene.name != SCENE:
        raise RuntimeError('Activate the generated Coco scene before exporting')

    # Save updated live Blender project file art/ciudad.blend
    blend_target = root / 'art/ciudad.blend'
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_target))

    # Export Draco-compressed glTF binary (shared datablocks auto-instance in glTF!)
    target = root / 'public/assets/ciudad.glb'
    result = bpy.ops.export_scene.gltf(
        filepath=str(target),
        export_format='GLB',
        export_yup=True,
        use_active_scene=True,
        export_cameras=False,
        export_lights=False,
        export_texcoords=False,
        export_tangents=False,
        export_animations=False,
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=5,
        export_draco_position_quantization=16,
    )
    if result != {'FINISHED'}:
        raise RuntimeError(f'glTF export failed: {result}')

    nav = build_nav_payload(layout)

    (root / 'shared/district.json').write_text(
        json.dumps(nav, ensure_ascii=False, separators=(',', ':')) + '\n',
        encoding='utf-8',
    )

    if skip_optimize:
        print('Skipping GLB optimization (skip_optimize enabled).')
    else:
        _optimize_city_glb(root, target)

    print(
        f'{target.name}: {target.stat().st_size:,} bytes; '
        f'{blend_target.name}: {blend_target.stat().st_size:,} bytes; '
        f'district.json: {(root / "shared/district.json").stat().st_size:,} bytes'
    )


if __name__ == '__main__':
    export(build(), skip_optimize=True if '--skip-optimize' in sys.argv else None)
