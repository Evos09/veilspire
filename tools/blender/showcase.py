"""
Lays out every Blender-built Veilspire asset in one scene for browsing in Blender's viewport and saves it
as assets_src/veilspire_showcase.blend:  humans, creatures, buildings, flora and swords in labelled rows.
Run:  blender -b -P tools/blender/showcase.py      (then open the .blend in Blender)
"""
import os, glob, math
import bpy

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
A = os.path.join(ROOT, 'public', 'assets')
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene

def place(path, x, y, scale=1.0, label=None):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    for o in [o for o in bpy.data.objects if o not in before and o.parent is None]:
        o.location = (x, y, 0); o.scale = (scale,) * 3
    if label:
        bpy.ops.object.text_add(location=(x - 1.2, y - 2.2, 0.02))
        t = bpy.context.active_object; t.data.body = label; t.data.size = 0.35

y = 0
for folder, gap, s in (('characters', 3.0, 1.0), ('mobs', 5.0, 1.0), ('buildings', 18.0, 1.0), ('flora', 9.0, 1.0), ('weapons', 1.2, 2.0)):
    files = sorted(glob.glob(os.path.join(A, folder, '*.glb')))
    per_row = 10 if folder == 'mobs' else 20
    for i, f in enumerate(files):
        place(f, (i % per_row) * gap, y - (i // per_row) * gap * 1.2, s, os.path.splitext(os.path.basename(f))[0])
    y -= math.ceil(len(files) / per_row) * gap * 1.2 + 6

sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
sun.rotation_euler = (math.radians(50), 0, math.radians(30)); sun.data.energy = 4; sc.collection.objects.link(sun)
if not sc.world: sc.world = bpy.data.worlds.new('World')
sc.world.color = (0.18, 0.2, 0.24)
out = os.path.join(ROOT, 'assets_src', 'veilspire_showcase.blend')
bpy.ops.wm.save_as_mainfile(filepath=out)
print('SAVED', out)
