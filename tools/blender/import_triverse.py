"""
Veilspire: bring a Triverse AI model into the game (Author: Claude).

Triverse (https://triverse.ai) turns a reference image (made with Google Flow) into a textured ~50k-triangle GLB. That
is far too heavy for a prop drawn hundreds of times, so this script decimates it to a triangle budget, scales its
textures down, and writes the game model plus an optional far LOD:

  blender -b -P tools/blender/import_triverse.py -- <in.glb> <out.glb> --tris 4000 [--lod <out_lod1.glb> --lod-tris 600] [--tex 1024] [--no-merge]

The sources live in assets_src/triverse/ (<name>_ref.jpg the Flow image, <name>.glb the Triverse download).
The game scales each model to its slot (height / footprint), so only the proportions matter here.
"""
import os
import sys

import bpy

argv = sys.argv[sys.argv.index('--') + 1:]
SRC, OUT = argv[0], argv[1]
opt = lambda k, d: type(d)(argv[argv.index(k) + 1]) if k in argv else d
TRIS, LOD, LOD_TRIS, TEX = opt('--tris', 4000), opt('--lod', ''), opt('--lod-tris', 600), opt('--tex', 1024)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
bpy.ops.object.select_all(action='DESELECT')
for o in meshes: o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1: bpy.ops.object.join()
body = bpy.context.active_object
mw = body.matrix_world.copy(); body.parent = None; body.matrix_world = mw
for o in [o for o in bpy.data.objects if o is not body]: bpy.data.objects.remove(o)  # the empty "world" parent
bpy.ops.object.select_all(action='DESELECT'); body.select_set(True); bpy.context.view_layer.objects.active = body
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
for mat in bpy.data.materials:  # Triverse leaves metallic at the glTF default (1): stone and bark reflected the sky
    bsdf = next((n for n in (mat.node_tree.nodes if mat.node_tree else []) if n.type == 'BSDF_PRINCIPLED'), None)
    if bsdf:
        for link in list(bsdf.inputs['Metallic'].links): mat.node_tree.links.remove(link)
        bsdf.inputs['Metallic'].default_value = 0.0
for img in bpy.data.images:  # 2k JPEGs -> TEX px
    if img.size[0] > TEX: img.scale(TEX, TEX)


def tris(o): return sum(len(p.vertices) - 2 for p in o.data.polygons)


def decimate(o, target):
    src = tris(o)
    if src > target:
        m = o.modifiers.new('d', 'DECIMATE'); m.ratio = target / src; m.use_collapse_triangulate = True
        bpy.context.view_layer.objects.active = o; bpy.ops.object.modifier_apply(modifier='d')
    print(f'DECIMATE {os.path.basename(SRC)}: {src} -> {tris(o)} tris')


def export(path):
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_image_format='JPEG', export_jpeg_quality=85,
                              export_animations=False, export_yup=True, use_selection=False)
    print('EXPORTED', path, os.path.getsize(path))


if '--no-merge' not in argv:  # Triverse splits vertices along uv seams; joined, solid shapes decimate lower (not foliage)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=1e-5)
    bpy.ops.object.mode_set(mode='OBJECT')
full = body.copy(); full.data = body.data.copy()  # the LOD is decimated from the original: chained decimation stalls
decimate(body, TRIS)
export(OUT)
if LOD:  # decimate both the original and the game model to the LOD budget; keep whichever gets lower
    bpy.context.scene.collection.objects.link(full)
    decimate(full, LOD_TRIS); decimate(body, LOD_TRIS)
    bpy.data.objects.remove(full if tris(full) > tris(body) else body)
    export(LOD)
