"""
Veilspire: put a Triverse AI model onto an existing rigged monster (Author: Claude).

The Warden (boss) models in public/assets/mobs/ are rigged Blender builds with the clips Idle / Walk / Attack / Hit /
Death. Their Heian-period redesigns were painted in Google Flow from each model's own preview render (same pose and
proportions) and turned into textured meshes by Triverse. This script swaps the old body for the new mesh and keeps
the rig and every clip:

  1. import the rigged model and the Triverse GLB; decimate the new mesh to --tris, textures to --tex px, metallic 0
  2. fit it over the old body: the best of 72 turns about the vertical (within --turn-range of --turn degrees) (by nearest-surface distance between the two
     point sets, both centred and scaled to the same height), then scaled per axis toward the old body's bounds
  3. copy the old body's bone weights onto it (Data Transfer, nearest face, interpolated) and bind it to the rig
  4. export the rig, the new body and all clips

  blender -b -P tools/blender/rig_triverse_boss.py -- <rigged.glb> <triverse.glb> <out.glb> [--tris 14000] [--tex 1024] [--turn 45 --turn-range 60] [--max-stretch 1.35] [--keep <material regex>] [--geodesic] [--material <name>]
"""
import math
import os
import re
import random
import sys

import bpy
from mathutils import Matrix, Vector
from mathutils.kdtree import KDTree

argv = sys.argv[sys.argv.index('--') + 1:]
RIGGED, AI, OUT = argv[:3]
opt = lambda k, d: type(d)(argv[argv.index(k) + 1]) if k in argv else d
TRIS, TEX = opt('--tris', 14000), opt('--tex', 1024)
# every reference image was painted from the old model's preview render (same camera), so the right turn is about the
# same for all of them; searching only near it stops long, nearly symmetric bodies (serpents) fitting back to front
TURN, TURN_RANGE = opt('--turn', 45.0), opt('--turn-range', 60.0)
MAX_STRETCH = opt('--max-stretch', 1.35)
# meshes of the rigged original to keep as they are (by material name), e.g. the horse's saddle and bridle, which the
# game hides on wild horses: only the rest of the old body is replaced
KEEP = re.compile(opt('--keep', '')) if '--keep' in argv else None
# weights by voxel-geodesic distance to the bones (ronin_weights.py) instead of copying the old body's: for bodies whose
# limbs differ from the old ones (copying gave the lion's legs the neighbouring leg's weights: tubes when it walks)
GEODESIC = '--geodesic' in argv

bpy.ops.wm.read_factory_settings(use_empty=True)


def imported(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def world_points(o, n=4000):
    """Up to n evaluated vertex positions of o in world space."""
    dg = bpy.context.evaluated_depsgraph_get(); ev = o.evaluated_get(dg); me = ev.to_mesh()
    vs = [o.matrix_world @ v.co for v in me.vertices]; ev.to_mesh_clear()
    random.Random(1).shuffle(vs)
    return vs[:n]


def bbox(pts):
    return Vector([min(p[i] for p in pts) for i in range(3)]), Vector([max(p[i] for p in pts) for i in range(3)])


def select_only(o):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o


# ---------------------------------------------------------------- the rigged original (rest pose)
old = imported(RIGGED)
rig = next(o for o in old if o.type == 'ARMATURE')
bodies = [o for o in old if o.type == 'MESH' and o.parent == rig]
if KEEP:  # split the kept materials' faces off into their own meshes (one mesh holds the horse and its tack)
    for o in list(bodies):
        idx = [i for i, sl in enumerate(o.material_slots) if sl.material and KEEP.search(sl.material.name)]
        if not idx or len(idx) == len(o.material_slots): continue
        select_only(o); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='DESELECT')
        for i in idx: o.active_material_index = i; bpy.ops.object.material_slot_select()
        bpy.ops.mesh.separate(type='SELECTED'); bpy.ops.object.mode_set(mode='OBJECT')
    bodies = [o for o in bpy.data.objects if o.type == 'MESH' and o.parent == rig]
def used(o): return {o.material_slots[p.material_index].material for p in o.data.polygons if o.material_slots}
kept = [o for o in bodies if KEEP and used(o) and all(m and KEEP.search(m.name) for m in used(o))]
bodies = [o for o in bodies if o not in kept]
for o in old:
    if o.type == 'MESH' and o not in bodies and o not in kept: bpy.data.objects.remove(o)  # the importer's bone-shape icosphere
for a in bpy.data.actions: a.use_fake_user = True
if rig.animation_data: rig.animation_data.action = None
for b in rig.pose.bones: b.location = (0, 0, 0); b.rotation_quaternion = (1, 0, 0, 0); b.rotation_euler = (0, 0, 0); b.scale = (1, 1, 1)
bpy.context.view_layer.update()
if len(bodies) > 1:
    bpy.ops.object.select_all(action='DESELECT')
    for o in bodies: o.select_set(True)
    bpy.context.view_layer.objects.active = bodies[0]; bpy.ops.object.join()
src = bodies[0]
opts = world_points(src)
omin, omax = bbox(opts); ocen = (omin + omax) / 2; osize = omax - omin

# ---------------------------------------------------------------- the Triverse mesh
new = [o for o in imported(AI) if o.type == 'MESH']
bpy.ops.object.select_all(action='DESELECT')
for o in new: o.select_set(True)
bpy.context.view_layer.objects.active = new[0]
if len(new) > 1: bpy.ops.object.join()
body = bpy.context.active_object
mw = body.matrix_world.copy(); body.parent = None; body.matrix_world = mw
for o in [o for o in bpy.data.objects if o.type == 'EMPTY']: bpy.data.objects.remove(o)
select_only(body); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
tris = lambda o: sum(len(p.vertices) - 2 for p in o.data.polygons)
# Triverse splits its mesh along every UV seam; decimating that pulls the pieces apart into see-through cracks, so the
# seams are welded first (the UVs stay per face corner)
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.remove_doubles(threshold=1e-5); bpy.ops.mesh.delete_loose(use_verts=True, use_edges=True, use_faces=False)
bpy.ops.object.mode_set(mode='OBJECT')
if tris(body) > TRIS:
    m = body.modifiers.new('d', 'DECIMATE'); m.ratio = TRIS / tris(body); bpy.ops.object.modifier_apply(modifier='d')
for mat in bpy.data.materials:  # Triverse leaves metallic at the glTF default (1)
    bsdf = next((n for n in (mat.node_tree.nodes if mat.node_tree else []) if n.type == 'BSDF_PRINCIPLED'), None)
    if bsdf and mat.users and any(s.material == mat for s in body.material_slots):
        for link in list(bsdf.inputs['Metallic'].links): mat.node_tree.links.remove(link)
        bsdf.inputs['Metallic'].default_value = 0.0
for img in bpy.data.images:
    if img.size[0] > TEX: img.scale(TEX, TEX)

# ---------------------------------------------------------------- fit: best turn about Z, then per-axis stretch
npts = world_points(body, 2500)
nmin, nmax = bbox(npts); ncen = (nmin + nmax) / 2
k = osize.z / max(1e-6, (nmax - nmin).z)  # same height
tree = KDTree(len(opts))
for i, p in enumerate(opts): tree.insert(p - ocen, i)
tree.balance()
best = (1e18, 0.0)
for step in range(72):
    a = step * math.tau / 72
    if abs((math.degrees(a) - TURN + 180) % 360 - 180) > TURN_RANGE: continue
    R = Matrix.Rotation(a, 3, 'Z')
    moved = [R @ ((p - ncen) * k) for p in npts[::3]]
    back = KDTree(len(moved))
    for i, p in enumerate(moved): back.insert(p, i)
    back.balance()
    # both ways, so a shorter body can't hide inside the old one
    cost = sum(tree.find(p)[2] for p in moved) / len(moved) + sum(back.find(p - ocen)[2] for p in opts[::6]) / len(opts[::6])
    if cost < best[0]: best = (cost, a)
R = Matrix.Rotation(best[1], 4, 'Z')
body.matrix_world = Matrix.Translation(ocen) @ R @ Matrix.Scale(k, 4) @ Matrix.Translation(-ncen)
select_only(body); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
fmin, fmax = bbox(world_points(body, 4000)); fsize = fmax - fmin; fcen = (fmin + fmax) / 2
s = [max(0.75, min(MAX_STRETCH, osize[i] / max(1e-6, fsize[i]))) for i in range(3)]  # toward the old bounds (long serpents: more)
body.matrix_world = Matrix.Translation(ocen) @ Matrix.Diagonal((*s, 1)) @ Matrix.Translation(-fcen)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
print(f'FIT turn {math.degrees(best[1]):.0f} deg, height x{k:.3f}, axis stretch {tuple(round(v, 2) for v in s)}')

# ---------------------------------------------------------------- weights, bind to the rig
if GEODESIC:  # voxel-geodesic distance to each bone through the new body (ronin_weights.py): a leg follows its own bones
    import subprocess, tempfile  # even where the new mesh's legs sit beside the old body's other leg
    import numpy as np
    me = body.data; me.calc_loop_triangles()
    V = np.array([v.co[:] for v in me.vertices], np.float32); T = np.array([t.vertices[:] for t in me.loop_triangles], np.int32)
    bs = [b for b in rig.data.bones if b.use_deform]
    W = rig.matrix_world
    tmp = tempfile.mkdtemp(); dump, out = os.path.join(tmp, 'dump.npz'), os.path.join(tmp, 'w.npz')
    np.savez(dump, verts=V, tris=T, bone_names=np.array([b.name for b in bs]), dense=np.array(1),
             heads=np.array([(W @ b.head_local)[:] for b in bs]), tails=np.array([(W @ b.tail_local)[:] for b in bs]))
    subprocess.run(['python', os.path.join(os.path.dirname(__file__), 'ronin_weights.py'), dump, out], check=True)
    R = np.load(out); J, Wt = R['joints'], R['weights']
    groups = [body.vertex_groups.new(name=b.name) for b in bs]
    for vi in range(len(V)):
        for j in range(4):
            if Wt[vi, j] > 0: groups[J[vi, j]].add([vi], float(Wt[vi, j]), 'REPLACE')
else:  # copy the old body's weights from its nearest surface
    for g in src.vertex_groups: body.vertex_groups.new(name=g.name)
    dt = body.modifiers.new('w', 'DATA_TRANSFER'); dt.object = src
    dt.use_vert_data = True; dt.data_types_verts = {'VGROUP_WEIGHTS'}; dt.vert_mapping = 'POLYINTERP_NEAREST'
    dt.layers_vgroup_select_src = 'ALL'; dt.layers_vgroup_select_dst = 'NAME'
    select_only(body); bpy.ops.object.modifier_apply(modifier='w')
bpy.data.objects.remove(src)
body.name = body.data.name = 'Body'
if opt('--material', ''):  # the game finds some parts by material name (the horse's coat colours every non-tack one)
    taken = bpy.data.materials.get(opt('--material', ''))
    if taken: taken.name += '_old'
    for sl in body.material_slots:
        if sl.material: sl.material.name = opt('--material', '')
body.parent = rig; body.matrix_parent_inverse = rig.matrix_world.inverted()
body.modifiers.new('Armature', 'ARMATURE').object = rig
print('TRIS', tris(body))

os.makedirs(os.path.dirname(OUT) or '.', exist_ok=True)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_image_format='JPEG', export_jpeg_quality=85,
                          export_animations=True, export_animation_mode='ACTIONS', export_force_sampling=True,
                          export_skins=True, export_yup=True, use_selection=False)
print('EXPORTED', OUT, os.path.getsize(OUT))
