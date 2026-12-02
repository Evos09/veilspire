"""
Shared helpers for the Veilspire Blender build scripts (run headless: blender -b -P <script> -- <out>).
Everything is built from primitives + modifiers in Python so the assets are reproducible and editable.

Conventions: Z up, the model's front faces -Y (exported to glTF as +Z forward), metres.
Rigged models: each part is rigidly skinned to one bone (vertex group) — robust and animation-friendly.
"""
import math, os, sys, random
import bpy, bmesh
from mathutils import Vector, Euler

def out_dir(default):
    d = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else default
    os.makedirs(d, exist_ok=True)
    return d

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30
    MATS.clear()

# ------------------------------------------------------------------ materials
MATS = {}
def srgb(h):
    c = tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)

def mat(name, hexcol, rough=0.7, metal=0.0, emit=None, emit_strength=1.0):
    if name in MATS: return MATS[name]
    m = bpy.data.materials.new(name)
    if not m.node_tree: m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*srgb(hexcol), 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if emit:
        b.inputs['Emission Color'].default_value = (*srgb(emit), 1)
        b.inputs['Emission Strength'].default_value = emit_strength
    m.diffuse_color = (*srgb(hexcol), 1)  # workbench preview colour
    MATS[name] = m
    return m

# ------------------------------------------------------------------ geometry
def _apply_xf(o, loc, rot, scale):
    o.location = loc; o.rotation_euler = Euler([math.radians(a) for a in rot]); o.scale = scale
    bpy.ops.object.select_all(action='DESELECT'); bpy.context.view_layer.objects.active = o; o.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

def _mod(o, kind, **kw):
    m = o.modifiers.new('m', kind)
    for k, v in kw.items(): setattr(m, k, v)
    bpy.context.view_layer.objects.active = o; bpy.ops.object.modifier_apply(modifier='m')

# Metres per texture tile for the building materials (tools/make_building_textures.py) and how each is laid out:
# 'box' plain box projection; 'grain' box projection turned so v (the wood grain) runs along the face's long side;
# 'roof' projected from above, rows of tiles parallel to the nearest eave.
WORLD_UV = {'Plaster': (2.0, 'box'), 'Wood': (1.0, 'grain'), 'WoodLight': (2.0, 'grain'), 'WoodDark': (1.0, 'box'),
            'Stone': (2.0, 'box'), 'StoneDark': (2.0, 'box'), 'RoofTile': (2.24, 'roof'), 'Namako': (1.2, 'box'), 'Shoji': (1.0, 'box'),
            'Hiwada': (1.0, 'roof')}

def world_uvs(o, table=WORLD_UV):
    """Replace o's UVs with world-scale ones (object space in metres; apply scale first) for the materials in table."""
    bm = bmesh.new(); bm.from_mesh(o.data)
    uvl = bm.loops.layers.uv.active or bm.loops.layers.uv.new('UVMap')
    names = [m.name.split('.')[0] if m else '' for m in o.data.materials]
    rnd = random.Random(7)
    for f in bm.faces:
        spec = table.get(names[f.material_index] if f.material_index < len(names) else '')
        if not spec: continue
        size, mode = spec
        n = f.normal; ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        if mode == 'roof' and az < 0.995:  # slope: u along the eave, v up the slope, so courses of tiles run along the eave
            if ax > ay: uv = [(l.vert.co.y, l.vert.co.x * (-1 if n.x > 0 else 1)) for l in f.loops]
            else: uv = [(l.vert.co.x, l.vert.co.y * (-1 if n.y > 0 else 1)) for l in f.loops]
        else:
            if az >= ax and az >= ay: uv = [(l.vert.co.x, l.vert.co.y) for l in f.loops]
            elif ax >= ay: uv = [(l.vert.co.y * (1 if n.x > 0 else -1), l.vert.co.z) for l in f.loops]
            else: uv = [(-l.vert.co.x * (1 if n.y > 0 else -1), l.vert.co.z) for l in f.loops]
            if mode == 'grain':
                us, vs = [p[0] for p in uv], [p[1] for p in uv]
                if max(us) - min(us) > (max(vs) - min(vs)) * 1.2: uv = [(v, u) for u, v in uv]
                du, dv = rnd.random(), rnd.random()  # each timber shows a different stretch of grain
                uv = [(u + du * size, v + dv * size) for u, v in uv]
        for l, (u, v) in zip(f.loops, uv): l[uvl].uv = (u / size, v / size)
    bm.to_mesh(o.data); bm.free()

def trim(o, test):
    bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if test(v.co)], context='VERTS'); bm.to_mesh(o.data); bm.free()

def jitter(o, amount, seed=0):
    rnd = random.Random(seed)
    for v in o.data.vertices: v.co *= 1 + (rnd.random() - 0.5) * amount

class Builder:
    """Collects primitive parts per output object; each part gets a vertex group named after its bone."""
    def __init__(self):
        self.parts = {}

    def finish(self, o, material, bone, obj, smooth=True, subdiv=0, bevel=0.0):
        o.data.materials.clear(); o.data.materials.append(material)
        if bevel: _mod(o, 'BEVEL', width=bevel, segments=2, limit_method='ANGLE')
        if subdiv: _mod(o, 'SUBSURF', levels=subdiv)
        for p in o.data.polygons: p.use_smooth = smooth
        if bone:
            vg = o.vertex_groups.new(name=bone); vg.add(list(range(len(o.data.vertices))), 1.0, 'REPLACE')
        self.parts.setdefault(obj, []).append(o)
        return o

    def sphere(self, r, loc, material, bone=None, obj='Body', scale=(1, 1, 1), rot=(0, 0, 0), seg=20, rings=12, subdiv=0, smooth=True, noise=0.0, seed=0):
        bpy.ops.mesh.primitive_uv_sphere_add(radius=r, segments=seg, ring_count=rings)
        o = bpy.context.active_object
        if noise: jitter(o, noise, seed)
        _apply_xf(o, loc, rot, scale); return self.finish(o, material, bone, obj, smooth, subdiv)

    def ico(self, r, loc, material, bone=None, obj='Body', scale=(1, 1, 1), rot=(0, 0, 0), sub=1, smooth=False, noise=0.0, seed=0):
        bpy.ops.mesh.primitive_ico_sphere_add(radius=r, subdivisions=sub)
        o = bpy.context.active_object
        if noise: jitter(o, noise, seed)
        _apply_xf(o, loc, rot, scale); return self.finish(o, material, bone, obj, smooth)

    def cone(self, r1, r2, depth, loc, material, bone=None, obj='Body', rot=(0, 0, 0), scale=(1, 1, 1), verts=20, cap=True, subdiv=0, smooth=True, bevel=0.0):
        bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r1, radius2=r2, depth=depth, end_fill_type='NGON' if cap else 'NOTHING')
        o = bpy.context.active_object; _apply_xf(o, loc, rot, scale); return self.finish(o, material, bone, obj, smooth, subdiv, bevel)

    def cyl(self, r, depth, loc, material, bone=None, obj='Body', rot=(0, 0, 0), scale=(1, 1, 1), verts=16, smooth=True, bevel=0.0):
        return self.cone(r, r, depth, loc, material, bone, obj, rot, scale, verts, True, 0, smooth, bevel)

    def box(self, size, loc, material, bone=None, obj='Body', rot=(0, 0, 0), bevel=0.0, smooth=False, subdiv=0):
        bpy.ops.mesh.primitive_cube_add(size=1)
        o = bpy.context.active_object; _apply_xf(o, loc, rot, size); return self.finish(o, material, bone, obj, smooth, subdiv, bevel)

    def torus(self, R, r, loc, material, bone=None, obj='Body', rot=(0, 0, 0), scale=(1, 1, 1), major=32, minor=8, half=False):
        bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, major_segments=major, minor_segments=minor)
        o = bpy.context.active_object
        if half: trim(o, lambda c: c.y < -0.001)
        _apply_xf(o, loc, rot, scale); return self.finish(o, material, bone, obj)

    def mesh(self, verts, faces, material, bone=None, obj='Body', smooth=True, subdiv=0, solidify=0.0):
        me = bpy.data.meshes.new('m'); me.from_pydata([Vector(v) for v in verts], [], faces); me.update()
        o = bpy.data.objects.new('m', me); bpy.context.scene.collection.objects.link(o)
        if solidify: _mod(o, 'SOLIDIFY', thickness=solidify)
        return self.finish(o, material, bone, obj, smooth, subdiv)

    def join(self, rig=None):
        """Join each object's parts; parent to the rig with an Armature modifier. Returns {name: obj}."""
        out = {}
        for name, objs in self.parts.items():
            bpy.ops.object.select_all(action='DESELECT')
            for o in objs: o.select_set(True)
            bpy.context.view_layer.objects.active = objs[0]
            if len(objs) > 1: bpy.ops.object.join()
            o = bpy.context.active_object; o.name = name; o.data.name = name
            if rig:
                o.parent = rig; o.modifiers.new('Armature', 'ARMATURE').object = rig
            out[name] = o
        self.parts = {}
        return out

# ------------------------------------------------------------------ armature + animation
def armature(bones, name='Rig'):
    """bones: [(name, head, tail, parent, roll_vector or None)] -> armature object (rest pose)."""
    data = bpy.data.armatures.new(name); rig = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(rig); bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for n, h, t, parent, roll in bones:
        eb = data.edit_bones.new(n); eb.head, eb.tail = Vector(h), Vector(t)
        if roll is not None: eb.align_roll(Vector(roll))
        if parent: eb.parent = data.edit_bones[parent]; eb.use_connect = False
    bpy.ops.object.mode_set(mode='OBJECT')
    rig.animation_data_create()
    for b in rig.pose.bones: b.rotation_mode = 'XYZ'
    return rig

def clip(rig, name, frames, loc_bone=None):
    """frames: [(frame, {bone: (rx, ry, rz) degrees, 'loc': (x, y, z) applied to loc_bone})]."""
    act = bpy.data.actions.new(name); act.use_fake_user = True
    rig.animation_data.action = act
    pb = rig.pose.bones
    for f, keys in frames:
        for b in pb:
            b.rotation_euler = Euler([math.radians(v) for v in keys.get(b.name, (0, 0, 0))]); b.location = (0, 0, 0)
        if loc_bone and 'loc' in keys: pb[loc_bone].location = keys['loc']
        for b in pb:
            b.keyframe_insert('rotation_euler', frame=f); b.keyframe_insert('location', frame=f)
    return act

def rest(rig):
    for b in rig.pose.bones: b.rotation_euler = (0, 0, 0); b.location = (0, 0, 0)

# ------------------------------------------------------------------ export / preview
def export(path, animations=True, **kw):
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_animations=animations, export_animation_mode='ACTIONS',
                              export_force_sampling=True, export_skins=True, export_apply=False, export_yup=True, use_selection=False, **kw)
    print('EXPORTED', path)

def preview(path, res=(640, 640), elev=15, azim=35, zoom=1.0):
    """Workbench render of every mesh in the scene, framed automatically, for quick visual checks."""
    sc = bpy.context.scene
    bpy.context.view_layer.update()  # apply pending transforms before measuring bounds
    objs = [o for o in sc.objects if o.type == 'MESH' and o.visible_get()]
    if not objs: return
    pts = [o.matrix_world @ Vector(c) for o in objs for c in o.bound_box]
    mn = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    mx = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    ctr = (mn + mx) / 2; d = (mx - mn).length * 1.25 / zoom
    cam = bpy.data.objects.new('PreviewCam', bpy.data.cameras.new('PreviewCam')); sc.collection.objects.link(cam)
    a, e = math.radians(azim), math.radians(elev)
    cam.location = ctr + Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * d
    cam.rotation_euler = (ctr - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.camera = cam
    sc.render.engine = 'BLENDER_WORKBENCH'
    sh = sc.display.shading; sh.light = 'STUDIO'; sh.color_type = 'MATERIAL'; sh.show_shadows = True; sh.show_cavity = True
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.filepath = path
    if not sc.world: sc.world = bpy.data.worlds.new('W')
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam)
