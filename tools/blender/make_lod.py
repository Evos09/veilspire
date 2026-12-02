"""
Veilspire: skinned-character LOD generator (roadmap step 6). Author: Claude

Imports a rigged character GLB, collapse-decimates every skinned mesh to --ratio of its triangles and exports a
geometry-only GLB next to it: positions, normals, UVs and skin weights with no materials, textures or animations.
Blender's collapse decimation interpolates vertex-group weights, so the LOD deforms like the original.
The game binds the LOD mesh to the full model's own skeleton (joints matched by bone name) and gives it the full
model's material, so the LOD file stays small and the textures are downloaded once.

  blender -b -P tools/blender/make_lod.py -- public/assets/characters/ronin.glb public/assets/characters/ronin_lod1.glb --ratio 0.04

--only Body,... keeps only the meshes named (the wayfarer's kasa and mask are their own meshes, drawn in full at every distance).
Static props keep their materials with --keep-materials (the flora LODs are drawn with their own materials):

  blender -b -P tools/blender/make_lod.py -- public/assets/flora/palm.glb public/assets/flora/palm_lod1.glb --ratio 0.12 --keep-materials

src/player/Player.js uses <model>_lod1.glb for the scanned Ronin in two ways: as its shadow caster, and as the visible
mesh beyond LOD_DIST. When the file is missing the full mesh is used for everything, as before.
"""
import sys
import bpy

sys.path.insert(0, __import__('os').path.dirname(__file__))
import lib  # noqa: E402

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if len(argv) < 2:
    sys.exit('usage: blender -b -P make_lod.py -- <in.glb> <out.glb> [--ratio 0.04]')
SRC, OUT = argv[0], argv[1]
RATIO = float(argv[argv.index('--ratio') + 1]) if '--ratio' in argv else 0.04
KEEP_MATERIALS = '--keep-materials' in argv
ONLY = argv[argv.index('--only') + 1].split(',') if '--only' in argv else None  # (meshes to keep, by name: the wayfarer's body without its kasa and mask)

lib.reset()
bpy.ops.import_scene.gltf(filepath=SRC)
for act in list(bpy.data.actions):  # the LOD rides the full model's skeleton and clips
    bpy.data.actions.remove(act)
for o in bpy.data.objects:
    if o.type == 'ARMATURE' and o.animation_data:
        o.animation_data_clear()

for o in [o for o in bpy.data.objects if o.type == 'MESH']:
    if ONLY and o.name not in ONLY:
        bpy.data.objects.remove(o); continue
    if not KEEP_MATERIALS and not o.vertex_groups:  # the glTF importer's bone-display icosphere, not part of the character
        bpy.data.objects.remove(o); continue
    before = sum(len(p.vertices) - 2 for p in o.data.polygons)
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    # glTF splits vertices along UV seams: collapsing those pulls the seams open into see-through cracks, so weld them
    # first (UVs stay per corner); props then get their hard edges back by angle below
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=0.0001); bpy.ops.object.mode_set(mode='OBJECT')
    m = o.modifiers.new('LOD', 'DECIMATE'); m.decimate_type = 'COLLAPSE'; m.ratio = RATIO; m.use_collapse_triangulate = True
    # decimate must run before the armature modifier, i.e. on the rest-pose mesh
    while o.modifiers.find('LOD') > 0:
        bpy.ops.object.modifier_move_up(modifier='LOD')
    bpy.ops.object.modifier_apply(modifier='LOD')
    if not KEEP_MATERIALS:  # characters: smooth scan surface; props keep their authored (faceted) edges
        bpy.ops.object.shade_smooth()
    else:
        bpy.ops.object.shade_smooth_by_angle(angle=0.7)
    after = sum(len(p.vertices) - 2 for p in o.data.polygons)
    print(f'LOD {o.name}: {before} -> {after} tris ({after / max(before, 1):.2%})')

# (export_attributes: custom per-vertex attributes ride along, interpolated by the decimation: the wayfarer's cloth
# weights, build_wayfarer.py, so its shadow and far body move in the wind with it)
lib.export(OUT, animations=False, export_materials='EXPORT' if KEEP_MATERIALS else 'NONE', export_normals=True, export_attributes=True)
