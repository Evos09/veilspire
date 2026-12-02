"""
Veilspire: dialogue portraits (roadmap step 9). Author: Claude

Renders a head-and-shoulders portrait of each NPC character model for the dialogue box (src/ui/Dialogue.tsx):
  public/assets/characters/<name>.glb  ->  public/assets/portraits/<name>.png  (256 x 256, EEVEE, warm key light)

  blender -b -P tools/blender/render_portraits.py -- public/assets [name ...]
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402
import lib  # noqa: E402

BASE = lib.out_dir('public/assets')
argv = sys.argv[sys.argv.index('--') + 2:] if '--' in sys.argv else []
NAMES = argv or ['hayame', 'farmer', 'merchant', 'monk', 'fisher']
OUT = os.path.abspath(os.path.join(BASE, 'portraits')); os.makedirs(OUT, exist_ok=True)  # Blender needs an absolute render path


def light(name, kind, energy, loc, aim, color=(1, 1, 1), size=1.0):
    """Add a light at `loc` pointing at `aim`."""
    d = bpy.data.lights.new(name, kind); d.energy = energy; d.color = color
    if kind == 'AREA': d.size = size
    o = bpy.data.objects.new(name, d); o.location = loc; bpy.context.scene.collection.objects.link(o)
    o.rotation_euler = (Vector(aim) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    return o


for name in NAMES:
    lib.reset()
    bpy.ops.import_scene.gltf(filepath=os.path.join(BASE, 'characters', f'{name}.glb'))
    bpy.context.view_layer.update()
    meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    pts = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
    top = max(p.z for p in pts); bot = min(p.z for p in pts); h = top - bot
    head = Vector((0, 0, top - h * 0.085))  # roughly eye level
    sc = bpy.context.scene
    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam')); sc.collection.objects.link(cam)
    cam.data.lens = 85
    cam.location = head + Vector((0.16, -1.4, 0.03)) * (h / 1.75)  # glTF +Z (front) is Blender -Y: in front, a little to the side
    cam.rotation_euler = (head - Vector((0, 0, h * 0.035)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.camera = cam
    light('Key', 'AREA', 180, (1.4, -1.8, top + 0.6), head, (1.0, 0.86, 0.68), 1.5)
    light('Rim', 'AREA', 120, (-1.2, 1.4, top + 0.4), head, (0.6, 0.7, 1.0), 1.0)
    light('Fill', 'AREA', 40, (-1.6, -1.6, top - 0.3), head, (1.0, 0.9, 0.8), 2.0)
    if not sc.world: sc.world = bpy.data.worlds.new('W')
    sc.world.use_nodes = True
    sc.world.node_tree.nodes['Background'].inputs[0].default_value = (0.05, 0.035, 0.025, 1)
    for eng in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT', 'CYCLES'):
        try:
            sc.render.engine = eng; break
        except TypeError:
            continue
    sc.render.resolution_x = sc.render.resolution_y = 256
    sc.render.filepath = os.path.join(OUT, f'{name}.png')
    bpy.ops.render.render(write_still=True)
    print('PORTRAIT', sc.render.filepath, sc.render.engine)
print('DONE portraits')
