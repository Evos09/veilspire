"""
Veilspire: the player's ronin after assets_src/concepts/player_ref.png (Author: Claude).

The reference is a lean wandering ronin: a wide woven-straw kasa with a cord and tassel, a dark mask and a long scarf,
a torn charcoal poncho with brown wear over a dark kimono, crossed leather straps on the chest, a grey-white sash under
a knotted brown rope belt with a brass ring and a tassel, an olive pouch, brown leather bracers, fingerless gloves, wide
dark hakama with a banded hem, shins wrapped in crossed brown cord, tabi and straw sandals. The scanned Ronin
(assets_src/ronin.glb: 1.5M triangles, a 4K albedo on a scattered auto-unwrap) has that silhouette. This script makes
the game's player out of it, 'wayfarer':

  1. bake: the scan collapse-decimated to --tris (seams welded first) with a fresh UV layout (Smart UV Project; a strip
     on the right of the atlas is kept for the added parts), and the scan baked onto it in Cycles (selected to active):
     its colour, a tangent-space normal map of the folds and tears the decimation took out, and the low mesh's own
     position per texel (a float map that the painting reads its regions from)
  2. head: his face. The scan's head is masked and hooded under the kasa; it is cut away in the bake (the kasa, found
     as a fitted cone, is kept) and replaced by a bust made with Triverse from a portrait in his style
     (assets_src/triverse/npcs/wayfarer_head.glb, _ref.jpg): placed on the neck, cut below the jaw (the scarf covers
     the join), decimated to --head-tris and baked (colour and normal) into its own box of the atlas, denser than the
     body. Its upper lids carry a blink (_FACE: the offset to the closed lid, played by render/Cloth.ts)
  3. paint (wayfarer_paint.py, system Python with numpy + PIL): the colour repainted region by region after the
     reference, with masks from each texel's position on the body (the kasa, sash, rope, bracers, straps, hem bands,
     shin cords, poncho wear), and the added parts' swatches, the head's bake laid into its box
  4. rig: the parts the scan lacks modelled small and joined in (the kasa's cord and tassel, a pouch, a rope tail),
     the cloth weight per vertex (_CLOTH: 0 where cloth lies on the body, rising to 1 at free, ragged edges; _CLOTHDIR:
     the way out from the body there) for the game's wind (src/render/Cloth.ts), the shared skeleton on the scan's
     joints (rig_ronin.BONES), voxel-geodesic skin weights (ronin_weights.py), the katana pinned, every shared
     clip (build_humans.add_clips), previews, then public/assets/characters/wayfarer.glb and its LOD (wayfarer_lod1.glb).
     The kasa (tilted back off his face) and a cloth mask over his nose and mouth are their own meshes, Hat_kasa and
     Mask, so they come off and on with the head slot (src/player/Player.js HEAD_MESH)

  blender -b -P tools/blender/build_wayfarer.py -- [--stage all|bake|head|paint|rig] [--tris 36000] [--head-tris 9000] [--tex 2048] [--work <dir>]

Work files (the low mesh, the bakes, the painted maps) go to --work (default: <temp>/veilspire_wayfarer); the bake stage
takes a few minutes, so paint and rig can be re-run on their own. Needs python with numpy, scipy and PIL.
"""
import json
import math
import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(__file__))
import bpy
import bmesh
from mathutils import Matrix, Vector

import lib

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
opt = lambda k, d: type(d)(argv[argv.index(k) + 1]) if k in argv else d
STAGE, TRIS, TEX, HEAD_TRIS = opt('--stage', 'all'), opt('--tris', 36000), opt('--tex', 2048), opt('--head-tris', 9000)
WORK = opt('--work', os.path.join(tempfile.gettempdir(), 'veilspire_wayfarer'))
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC = os.path.join(ROOT, 'assets_src', 'ronin.glb')
HEAD_SRC = os.path.join(ROOT, 'assets_src', 'triverse', 'npcs', 'wayfarer_head.glb')
OUT = os.path.join(ROOT, 'public', 'assets', 'characters')
PREV = os.path.join(ROOT, 'assets_src', 'previews')
NAME = 'wayfarer'
BODY_U = 0.78          # the body's UV islands fill u 0..BODY_U; the head's box and the added parts' swatches sit to the right of it
LOD_RATIO = 0.27       # wayfarer_lod1: shadows and distance (render/CharacterLOD.ts)
os.makedirs(WORK, exist_ok=True)
W = lambda f: os.path.join(WORK, f)

# The head's box in the atlas (u0, v0, u1, v1): 440 x 1230 texels at 2048, ~4 times the body's density (the face is
# what the eye goes to)
HEAD_BOX = (0.786, 0.4, 0.998, 0.998)
FACE_GAIN = 1.6     # (the face's islands: this many times the texels across of the rest of the head)
# The added parts' swatches in the atlas (u0, v0, u1, v1), painted by wayfarer_paint.py: their UVs are the primitive's
# own, fitted into the swatch
SWATCH = {'cord': (0.786, 0.0, 0.83, 0.2), 'tassel': (0.83, 0.0, 0.874, 0.2), 'pouch': (0.874, 0.0, 1.0, 0.2),
          'flap': (0.786, 0.2, 0.9, 0.28), 'rope': (0.9, 0.2, 0.944, 0.39), 'brass': (0.944, 0.2, 1.0, 0.28),
          'mask': (0.786, 0.28, 0.9, 0.39)}
# Where the Triverse bust goes on the scan, measured on grid renders of both: the bust's own frame is a unit cube
# (front -Y, z up) with its eyes at z 0.15 and its skull's middle at y -0.05; on the scan the eyes are at 1.765 m (as
# the scan's own masked face had them) and the skull's middle over the neck bone. Chin to crown is then 23.5 cm.
HEAD_SCALE, HEAD_EYE, HEAD_Y, HEAD_SRC_EYE, HEAD_SRC_Y = 0.15, 1.765, -0.083, 0.15, -0.05
# Below the jaw the bust is cut along a plane sloping down to the front (its shirt collar goes, the neck stays inside
# the scarf): in the bust's units, through z -0.55 at the back (y 0.6) and z -0.95 at the front (y -0.4)
HEAD_CUT = ((0.6, -0.55), (-0.4, -0.95))
# Its eyes (bust units, measured on a close render of its texture: x, z of each eye's middle; half the width and height
# of the opening, corner to corner and lid to lid), for the blink
EYES = ((-0.205, 0.157), (0.205, 0.157)); EYE_HALF = (0.1, 0.026)
# The kasa is tilted back by this much about the top of the head, its front brim lifted off his face (the scan wears
# it pulled down over the eyes, 30 degrees forward)
KASA_TILT, KASA_PIVOT = 32.0, (0.0, -0.1, 1.86)
# The mask covers the face below this (bust units: the bridge of the nose, 2 cm under the eyes) and in front of this
# (the ears' front edge)
MASK_TOP, MASK_BACK = 0.0, 0.1


# ------------------------------------------------------------------ 1. bake
def load_scan():
    """The scan as 'Scan', as rig_ronin.load() leaves it: one mesh, transforms applied, feet on z = 0, front -Y."""
    lib.reset()
    bpy.ops.import_scene.gltf(filepath=SRC)
    hi = next(o for o in bpy.data.objects if o.type == 'MESH')
    bpy.ops.object.select_all(action='DESELECT'); hi.select_set(True); bpy.context.view_layer.objects.active = hi
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    for o in [o for o in bpy.data.objects if o.type == 'EMPTY']: bpy.data.objects.remove(o)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    hi.data.transform(Matrix.Translation((0, 0, -min(v.co.z for v in hi.data.vertices))))
    hi.name = 'Scan'
    return hi


def active(o):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o


def kasa_of(V):
    """Which of these vertices (n x 3, the scan's frame) are the kasa: a cone fitted to the top surface round the head
    (in each 10 degree sector and 2 cm ring the highest vertex; the scan's hat is one surface with its head), and all
    within 1.5 cm of it or above it, and the fringe hanging off its rim. The kasa sits 30 degrees forward on the scan."""
    import numpy as np
    x, y, z = V.T; rh = np.hypot(x, y + 0.1); ang = np.arctan2(x, -(y + 0.1)); top = []
    for a0 in np.radians(np.arange(-180, 180, 10)):
        for r0 in np.arange(0.12, 0.34, 0.02):
            s = np.flatnonzero((ang >= a0) & (ang < a0 + math.radians(10)) & (rh >= r0) & (rh < r0 + 0.02) & (z > 1.6))
            if len(s): top.append(s[np.argmax(z[s])])
    P = V[top]
    def frame(q):  # (pitch, roll: the cone's axis leaning forward, sideways)
        up = np.array([math.sin(q[3]), -math.sin(q[2]) * math.cos(q[3]), math.cos(q[2]) * math.cos(q[3])]); return np.array([q[0], q[1], 1.8]), up / np.linalg.norm(up)
    def res(q, P):  # height over the cone h0 + k r in its own frame
        c0, up = frame(q); v = P - c0; zl = v @ up; rl = np.linalg.norm(v - zl[:, None] * up, axis=1); return zl - (q[4] + q[5] * rl)
    q = np.array([0, -0.1, math.radians(20), 0, 0.17, -0.4]); lam = 1e-3
    for _ in range(300):  # Levenberg-Marquardt, the worst points left out (the hood behind, where the brim does not reach)
        r = res(q, P); w = np.abs(r) < max(0.02, 3 * np.median(np.abs(r)))
        J = np.stack([(res(q + e, P) - r) / 1e-6 for e in np.eye(6) * 1e-6], 1)[w]
        H = J.T @ J; dq = np.linalg.solve(H + lam * np.diag(np.diag(H) + 1e-9), -J.T @ r[w])
        if (np.minimum(res(q + dq, P) ** 2, 4e-4)).sum() < (np.minimum(r ** 2, 4e-4)).sum(): q = q + dq; lam *= 0.3
        else: lam *= 10
        if np.abs(dq).max() < 1e-9: break
    c0, up = frame(q); v = V - c0; zl = v @ up; rl = np.linalg.norm(v - zl[:, None] * up, axis=1); h = zl - (q[4] + q[5] * rl)
    on = (np.abs(h) < 0.015) & (z > 1.62); rim = np.percentile(rl[on], 97)
    kasa = (z > 1.62) & ((h > -0.015) | ((rl > rim - 0.035) & (h > -0.09)))
    print('KASA cone: leaning %.1f deg forward, %.1f sideways, slope %.1f deg, rim %.3f m, fit %.1f mm: %d vertices' % (
        math.degrees(q[2]), math.degrees(q[3]), math.degrees(math.atan(-q[5])), rim, 1000 * np.sqrt(np.median(res(q, P) ** 2)), kasa.sum()))
    return kasa


def place_head():
    """The Triverse bust (HEAD_SRC) as 'HeadHi', welded, in the scan's frame on his neck and cut below the jaw."""
    had = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=HEAD_SRC); new = [o for o in bpy.data.objects if o not in had]
    hi = next(o for o in new if o.type == 'MESH')
    for o in [o for o in new if o.type == 'EMPTY']: bpy.data.objects.remove(o)
    hi.parent = None; hi.data.transform(hi.matrix_world); hi.matrix_world = Matrix()
    hi.name = hi.data.name = 'HeadHi'
    bm = bmesh.new(); bm.from_mesh(hi.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)  # (Triverse splits every UV seam)
    (yb, zb), (yf, zf) = HEAD_CUT
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < zf + (zb - zf) * (v.co.y - yf) / (yb - yf)], context='VERTS')
    bm.to_mesh(hi.data); bm.free()
    hi.data.transform(Matrix.Translation((0, HEAD_Y, HEAD_EYE)) @ Matrix.Scale(HEAD_SCALE, 4) @ Matrix.Translation((0, -HEAD_SRC_Y, -HEAD_SRC_EYE)))
    active(hi); bpy.ops.object.shade_smooth()
    return hi


def cut_old_head(low, head):
    """Take the scan's own head out of the low body (its hood, hair, face and mask): what lies inside the new head or
    within 1 cm of it, the hood above the jaw, and the mask in front of the face. The kasa (kasa_of) stays, marked as the
    vertex group 'kasa' for the rig."""
    import numpy as np
    from mathutils.bvhtree import BVHTree
    me = low.data; V = np.array([v.co[:] for v in me.vertices]); x, y, z = V.T
    kasa = kasa_of(V)
    tree = BVHTree.FromObject(head, bpy.context.evaluated_depsgraph_get())
    near = np.zeros(len(V), bool)
    for i in np.flatnonzero(~kasa & (z > 1.58)):
        loc, nrm, _, d = tree.find_nearest(Vector(V[i]), 0.2)
        if loc is not None and (Vector(V[i]) - loc).dot(nrm) < 0.01: near[i] = True
    hood = ~kasa & (z > 1.7)   # (nothing of the body but the head and the kasa reaches above the jaw)
    mask = ~kasa & (z > 1.645) & (y < -0.13) & (np.abs(x) < 0.1)
    dead = near | hood | mask
    g = low.vertex_groups.new(name='kasa'); g.add(np.flatnonzero(kasa).tolist(), 1.0, 'REPLACE')  # (bmesh carries the group through)
    bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in np.flatnonzero(dead)], context='VERTS')
    bm.to_mesh(me); bm.free()
    active(low); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.delete_loose(use_verts=True, use_edges=True, use_faces=False); bpy.ops.object.mode_set(mode='OBJECT')
    print('OLD HEAD cut: %d vertices (%d by the new head, %d hood, %d mask); %d left' % (dead.sum(), near.sum(), (hood & ~near).sum(), (mask & ~near & ~hood).sum(), len(me.vertices)))


def make_low(hi):
    """A copy of the scan, welded along its UV seams (collapsing split seams tears them open), decimated to TRIS."""
    low = hi.copy(); low.data = hi.data.copy(); bpy.context.scene.collection.objects.link(low)
    low.name = low.data.name = 'Body'
    active(low)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=0.0002); bpy.ops.object.mode_set(mode='OBJECT')
    tris = sum(len(p.vertices) - 2 for p in low.data.polygons)
    m = low.modifiers.new('Decimate', 'DECIMATE'); m.ratio = TRIS / tris; m.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.delete_loose(use_verts=True, use_edges=True, use_faces=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.shade_smooth()
    print('LOW', tris, '->', sum(len(p.vertices) - 2 for p in low.data.polygons), 'tris,', len(low.data.vertices), 'verts')
    return low


def unwrap(low):
    """Fresh UVs for the bake: Smart UV Project, then the islands squeezed into u 0..BODY_U. Projected straight onto
    the crumpled scan it cut 2 600 islands (46k vertices once the seams are split for export, 3 texels per cm); projected
    on a smoothed copy of it and copied back (same faces, so the same loops), it cuts 1 600 (33k vertices, 4.7 texels
    per cm), a little stretched where the folds were."""
    import numpy as np
    proxy = low.copy(); proxy.data = low.data.copy(); bpy.context.scene.collection.objects.link(proxy)
    for o in (low, proxy):
        while o.data.uv_layers: o.data.uv_layers.remove(o.data.uv_layers[0])
        o.data.uv_layers.new(name='UVMap')
    active(proxy)
    m = proxy.modifiers.new('Smooth', 'SMOOTH'); m.factor = 1.0; m.iterations = 20
    bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.002, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.empty(len(proxy.data.loops) * 2, np.float32); proxy.data.uv_layers.active.data.foreach_get('uv', uv)
    uv[0::2] *= BODY_U
    low.data.uv_layers.active.data.foreach_set('uv', uv)
    bpy.data.objects.remove(proxy)


def bake_image(name, float_buffer=False, colorspace='sRGB'):
    img = bpy.data.images.new(name, TEX, TEX, alpha=True, float_buffer=float_buffer)
    img.colorspace_settings.name = colorspace
    img.generated_color = (0, 0, 0, 0)
    return img


def target(low, img, emit=None):
    """The low mesh's material: an image node to bake into (active), and optionally an emission of `emit` (a node
    builder) for its own maps."""
    m = bpy.data.materials.get('Bake') or bpy.data.materials.new('Bake')
    m.use_nodes = True; nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    if emit:
        em = nt.nodes.new('ShaderNodeEmission'); nt.links.new(emit(nt), em.inputs['Color']); nt.links.new(em.outputs[0], out.inputs[0])
    else:
        bs = nt.nodes.new('ShaderNodeBsdfPrincipled'); nt.links.new(bs.outputs[0], out.inputs[0])
    tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = img; nt.nodes.active = tex
    low.data.materials.clear(); low.data.materials.append(m)


def bake():
    hi = load_scan()
    low = make_low(hi)
    head = place_head(); cut_old_head(low, head); bpy.data.objects.remove(head)
    unwrap(low)
    active(hi); bpy.ops.object.shade_smooth()  # (the scan has no normals: smooth ones for the normal bake)
    sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = 4
    sc.render.bake.margin = 6
    def from_scan(kind, img, **kw):
        target(low, img)
        bpy.ops.object.select_all(action='DESELECT'); hi.select_set(True); low.select_set(True); bpy.context.view_layer.objects.active = low
        bpy.ops.object.bake(type=kind, use_selected_to_active=True, cage_extrusion=0.025, max_ray_distance=0.06, margin=6, **kw)
    col = bake_image('albedo'); from_scan('DIFFUSE', col, pass_filter={'COLOR'})
    col.filepath_raw = W('bake_albedo.png'); col.file_format = 'PNG'; col.save()
    nrm = bake_image('normal', colorspace='Non-Color'); from_scan('NORMAL', nrm, normal_space='TANGENT')
    nrm.filepath_raw = W('bake_normal.png'); nrm.file_format = 'PNG'; nrm.save()
    print('BAKED colour + normal')
    # the low mesh's own position per texel (object space = the scan's: feet on z = 0, front -Y), for the painting
    pos = bake_image('position', float_buffer=True, colorspace='Non-Color')
    def position(nt):
        g = nt.nodes.new('ShaderNodeNewGeometry'); mp = nt.nodes.new('ShaderNodeMapping')  # (p + 1) / 3: -1..2 m -> 0..1
        mp.inputs['Location'].default_value = (1 / 3, 1 / 3, 1 / 3); mp.inputs['Scale'].default_value = (1 / 3, 1 / 3, 1 / 3)
        nt.links.new(g.outputs['Position'], mp.inputs['Vector']); return mp.outputs[0]
    def normal(nt):  # and its surface's facing: (n + 1) / 2
        g = nt.nodes.new('ShaderNodeNewGeometry'); mp = nt.nodes.new('ShaderNodeMapping')
        mp.inputs['Location'].default_value = (0.5, 0.5, 0.5); mp.inputs['Scale'].default_value = (0.5, 0.5, 0.5)
        nt.links.new(g.outputs['Normal'], mp.inputs['Vector']); return mp.outputs[0]
    import numpy as np
    sc.cycles.samples = 1
    for name, fn, img in (('position', position, pos), ('facing', normal, bake_image('facing', float_buffer=True, colorspace='Non-Color'))):
        target(low, img, emit=fn); active(low)
        bpy.ops.object.bake(type='EMIT', use_selected_to_active=False, margin=6)
        px = np.array(img.pixels[:], dtype=np.float32).reshape(TEX, TEX, 4)[::-1]  # (Blender's rows run bottom-up)
        np.save(W(f'bake_{name}.npy'), px[..., :3])
    print('BAKED position + facing')
    bpy.data.objects.remove(hi)
    low.data.materials.clear()
    bpy.ops.wm.save_as_mainfile(filepath=W('low.blend'))
    json.dump({'tex': TEX, 'swatch': SWATCH, 'body_u': BODY_U, 'head_box': HEAD_BOX}, open(W('layout.json'), 'w'))
    print('SAVED', W('low.blend'))


# ------------------------------------------------------------------ 2. head
def head():
    """The new head: the bust decimated to HEAD_TRIS, unwrapped into HEAD_BOX, its colour and a tangent-space normal
    map of its pores, stubble, brows and hair strands baked from the full bust; the blink (_FACE). Saved as head.blend
    (object 'Head') and head_albedo.png / head_normal.png (the box only: wayfarer_paint.py lays them into the atlas)."""
    lib.reset()
    hi = place_head()
    low = hi.copy(); low.data = hi.data.copy(); bpy.context.scene.collection.objects.link(low); low.name = low.data.name = 'Head'
    active(low)
    # remeshed on a 2.5 mm grid first (its holes closed for it, the neck opened again after): decimated as it was, the
    # bust's raised hair strands folded into a thousand slivers, each its own scrap of the atlas; the strands are
    # in the normal map
    bm = bmesh.new(); bm.from_mesh(low.data); bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
    bmesh.ops.triangulate(bm, faces=bm.faces); bm.to_mesh(low.data); bm.free()
    m = low.modifiers.new('Remesh', 'REMESH'); m.mode = 'VOXEL'; m.voxel_size = 0.0025; m.adaptivity = 0.0; m.use_smooth_shade = True
    bpy.ops.object.modifier_apply(modifier=m.name)
    (yb, zb), (yf, zf) = HEAD_CUT; Bc = lambda v: bust(__import__('numpy').array([v.co[:]]))[0]
    bm = bmesh.new(); bm.from_mesh(low.data)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if (lambda b: b[2] < zf + (zb - zf) * (b[1] - yf) / (yb - yf) + 0.015)(Bc(v))], context='VERTS')
    bm.to_mesh(low.data); bm.free()
    tris = sum(len(p.vertices) - 2 for p in low.data.polygons)
    m = low.modifiers.new('Decimate', 'DECIMATE'); m.ratio = HEAD_TRIS / tris; m.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.delete_loose(use_verts=True, use_edges=True, use_faces=False); bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.shade_smooth()
    eyes_fine(low, hi)
    print('HEAD', tris, '->', sum(len(p.vertices) - 2 for p in low.data.polygons), 'tris,', len(low.data.vertices), 'verts')
    # UVs: islands of one density, squashed by the box's aspect, packed into the square and stretched back into the box
    import numpy as np
    while low.data.uv_layers: low.data.uv_layers.remove(low.data.uv_layers[0])
    low.data.uv_layers.new(name='UVMap')
    u0, v0, u1, v1 = HEAD_BOX; asp = (v1 - v0) / (u1 - u0)
    bpy.context.scene.tool_settings.use_uv_select_sync = True
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    # three islands, unfolded (a smart projection cut the round head into hundreds of scraps): the face (in front of
    # the cheeks, under the hairline) and the rest split down the middle of the back of the head
    bpy.ops.object.mode_set(mode='OBJECT')
    bm = bmesh.new(); bm.from_mesh(low.data); reg = {}
    bmesh.ops.dissolve_degenerate(bm, dist=1e-5, edges=bm.edges)  # (slivers the decimation left: the packer gave each a big square)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.calc_area() < 1e-9], context='FACES')
    for f in bm.faces:
        c = bust(np.array([f.calc_center_median()[:]]))[0]
        reg[f.index] = 0 if c[1] < -0.2 and c[2] < 0.5 else 1 if c[0] > 0 else 2
    for e in bm.edges: e.seam = len(e.link_faces) == 2 and reg[e.link_faces[0].index] != reg[e.link_faces[1].index]
    bm.to_mesh(low.data); bm.free()
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.unwrap(method='ANGLE_BASED', fill_holes=True, correct_aspect=True, margin=0.01)
    bpy.ops.object.mode_set(mode='OBJECT')
    from bpy_extras.bmesh_utils import bmesh_linked_uv_islands
    bm = bmesh.new(); bm.from_mesh(low.data); uvl = bm.loops.layers.uv.active; isls = []
    for isl in bmesh_linked_uv_islands(bm, uvl):
        L = [l for f in isl for l in f.loops]
        if sum(f.calc_area() for f in isl) < 1e-7:  # (a sliver with no area, unfolded on its own: nothing to show, no room)
            for l in L: l[uvl].uv = (u0, v0)
            continue
        c = bust(np.array([sum((f.calc_center_median() for f in isl), Vector()) / len(isl)]))[0]
        U = np.array([l[uvl].uv[:] for l in L]); k = FACE_GAIN if c[1] < -0.35 and -0.7 < c[2] < 0.5 and abs(c[0]) < 0.5 else 1.0
        T = U.reshape(-1, 3, 2); auv = np.abs(np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])).sum() / 2   # (triangles: the head was decimated with them)
        U = (U - U.min(0)) * k * math.sqrt(sum(f.calc_area() for f in isl) / max(auv, 1e-12))   # (in metres: one density for every island)
        if U[:, 0].max() > U[:, 1].max(): U = U[:, ::-1] * np.array([-1, 1]) + np.array([U[:, 1].max(), 0])  # (stood upright: the box is tall)
        isls.append((L, U))
    # shelf-packed into the box, as large as they fit (4 texels between them)
    gap = 4 / TEX; W_, H_ = u1 - u0, v1 - v0
    def place(sc):
        x = y = row = 0; out = []
        for L, U in sorted(isls, key=lambda t: -t[1][:, 1].max()):
            w, h = U[:, 0].max() * sc, U[:, 1].max() * sc
            if x + w > W_: x, y, row = 0, y + row + gap, 0
            out.append((L, U * sc + np.array([u0 + x, v0 + y]))); x += w + gap; row = max(row, h)
        return out if y + row <= H_ and all(P[:, 0].max() <= u1 + 1e-9 for _, P in out) else None
    lo, hi_ = 0.0, 10.0
    for _ in range(40):
        mid = (lo + hi_) / 2
        if place(mid): lo = mid
        else: hi_ = mid
    for L, P in place(lo):
        for l, q in zip(L, P): l[uvl].uv = q
    uva = sum(abs((f.loops[1][uvl].uv - f.loops[0][uvl].uv).cross(f.loops[2][uvl].uv - f.loops[0][uvl].uv)) / 2 for f in bm.faces)
    print('HEAD UV: %d islands, %.1f texels per cm on average (body: ~4.7)' % (len(isls), math.sqrt(uva / sum(f.calc_area() for f in bm.faces)) * TEX / 100))
    bm.to_mesh(low.data); bm.free()
    # bake from the bust
    sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = 4
    def from_bust(kind, img, **kw):
        target(low, img)
        bpy.ops.object.select_all(action='DESELECT'); hi.select_set(True); low.select_set(True); bpy.context.view_layer.objects.active = low
        bpy.ops.object.bake(type=kind, use_selected_to_active=True, cage_extrusion=0.006, max_ray_distance=0.015, margin=4, **kw)
    col = bake_image('head_albedo'); from_bust('DIFFUSE', col, pass_filter={'COLOR'})
    col.filepath_raw = W('head_albedo.png'); col.file_format = 'PNG'; col.save()
    nrm = bake_image('head_normal', colorspace='Non-Color'); from_bust('NORMAL', nrm, normal_space='TANGENT')
    nrm.filepath_raw = W('head_normal.png'); nrm.file_format = 'PNG'; nrm.save()
    print('BAKED head colour + normal')
    blink(low)
    bpy.data.objects.remove(hi); low.data.materials.clear()
    bpy.ops.wm.save_as_mainfile(filepath=W('head.blend'))
    print('SAVED', W('head.blend'))


def bust(V):
    """The scan's frame (n x 3) back to the bust's own units (place_head)."""
    import numpy as np
    return (V - np.array([0, HEAD_Y, HEAD_EYE])) / HEAD_SCALE + np.array([0, HEAD_SRC_Y, HEAD_SRC_EYE])


def eyes_fine(low, hi):
    """Finer triangles round the eyes (each edge there cut in three, the new points laid on the bust): decimated, an
    eye was a few triangles wide and its lid could not close over it, only slide down with the painted eye under it."""
    import numpy as np
    from mathutils.bvhtree import BVHTree
    bm = bmesh.new(); bm.from_mesh(low.data)
    near = set()
    for f in bm.faces:
        c = bust(np.array([f.calc_center_median()[:]]))[0]
        if c[1] < -0.3 and any(abs(c[0] - ex) < 1.7 * EYE_HALF[0] and -2.2 < (c[2] - ez) / EYE_HALF[1] < 3.6 for ex, ez in EYES): near.add(f)
    edges = list({e for f in near for e in f.edges})
    n0 = len(bm.verts)
    bmesh.ops.subdivide_edges(bm, edges=edges, cuts=2, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    tree = BVHTree.FromObject(hi, bpy.context.evaluated_depsgraph_get())
    bm.verts.ensure_lookup_table(); new = [bm.verts[i] for i in range(n0, len(bm.verts))]  # (the new points come last)
    for v in new:
        loc = tree.find_nearest(v.co, 0.01)[0]
        if loc is not None: v.co = loc
    bm.to_mesh(low.data); bm.free()
    print('EYES: %d faces round them cut finer, %d points added' % (len(near), len(new)))


def blink(low):
    """_FACE: each vertex's offset to where it is with the eyes shut (the game blends it in: render/Cloth.ts). The upper
    lid comes down to a line a little under the eye's middle, the skin above it following less and less up to the brow;
    the painted eye is squeezed under it, down to a line."""
    import numpy as np
    me = low.data; V = np.array([v.co[:] for v in me.vertices]); B = bust(V); off = np.zeros_like(V)
    ss = lambda a, b, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - a) / (b - a), 0, 1))
    for ex, ez in EYES:
        dx, dz = (B[:, 0] - ex) / EYE_HALF[0], (B[:, 2] - ez) / EYE_HALF[1]
        shut = ez - 0.8 * EYE_HALF[1]                                             # (where the lids meet: just above the lower one)
        w = ss(1.3, 0.95, np.abs(dx)) * ss(2.6, 1.0, dz) * (dz > -0.8) * (B[:, 1] < -0.3)   # (from the lid's crease down; the brow stays)
        off[:, 2] += -(B[:, 2] - shut) * w * HEAD_SCALE
    # (written in glTF's axes, y up and z forward: the exporter passes a custom attribute through as it is)
    a = me.attributes.new('_FACE', 'FLOAT_VECTOR', 'POINT'); a.data.foreach_set('vector', np.stack([off[:, 0], off[:, 2], -off[:, 1]], 1).astype(np.float32).ravel())
    print('BLINK: %d vertices move, up to %.1f mm' % ((np.abs(off[:, 2]) > 1e-5).sum(), 1000 * np.abs(off[:, 2]).max()))


# ------------------------------------------------------------------ 3. paint
def paint():
    subprocess.run(['python', os.path.join(os.path.dirname(__file__), 'wayfarer_paint.py'), WORK], check=True)


# ------------------------------------------------------------------ 4. rig
def material():
    """One material for everything (one draw call): the painted colour and the baked normal map; rough cloth."""
    m = bpy.data.materials.new('Wayfarer'); m.use_nodes = True; nt = m.node_tree
    bs = nt.nodes['Principled BSDF']; bs.inputs['Roughness'].default_value = 0.88; bs.inputs['Metallic'].default_value = 0.0
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = bpy.data.images.load(W('albedo.jpg')); nt.links.new(t.outputs[0], bs.inputs['Base Color'])
    tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = bpy.data.images.load(W('normal.jpg')); tn.image.colorspace_settings.name = 'Non-Color'
    nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(tn.outputs[0], nm.inputs['Color']); nt.links.new(nm.outputs[0], bs.inputs['Normal'])
    return m


def part_mesh(name, swatch, bone, cloth, mat):
    """The primitive just added (active) as a part: UVs fitted into its swatch, all its weight on `bone`, `cloth`
    (vertex -> (weight, outward direction)) for the wind."""
    o = bpy.context.active_object; o.name = name
    u0, v0, u1, v1 = SWATCH[swatch]
    if not o.data.uv_layers: bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.uv.cube_project(); bpy.ops.object.mode_set(mode='OBJECT')
    for d in o.data.uv_layers.active.data:
        d.uv = (u0 + (u1 - u0) * min(max(d.uv.x, 0), 1) * 0.96 + (u1 - u0) * 0.02, v0 + (v1 - v0) * min(max(d.uv.y, 0), 1) * 0.96 + (v1 - v0) * 0.02)
    o.data.materials.clear(); o.data.materials.append(mat)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.normals_make_consistent(inside=False); bpy.ops.object.mode_set(mode='OBJECT')
    o.vertex_groups.new(name=bone).add(list(range(len(o.data.vertices))), 1.0, 'REPLACE')
    w = o.data.attributes.new('_CLOTH', 'FLOAT', 'POINT'); dr = o.data.attributes.new('_CLOTHDIR', 'FLOAT_VECTOR', 'POINT')
    for v in o.data.vertices:
        cw, cd = cloth(o.matrix_world @ v.co); w.data[v.index].value = cw; dr.data[v.index].vector = cd
    bpy.ops.object.shade_smooth()
    return o


def tube(name, x, y, rings, sides):
    """A vertical tube at (x, y): rings of (z, radius) from the top down, capped, u round it and v down it."""
    bm = bmesh.new(); uv = bm.loops.layers.uv.new('UVMap'); R = []
    for z, r in rings:
        R.append([bm.verts.new((x + r * math.cos(2 * math.pi * k / sides), y + r * math.sin(2 * math.pi * k / sides), z)) for k in range(sides)])
    n = len(R) - 1
    for i in range(n):
        for k in range(sides):
            f = bm.faces.new((R[i][k], R[i][(k + 1) % sides], R[i + 1][(k + 1) % sides], R[i + 1][k]))
            for l, (uu, vv) in zip(f.loops, ((k / sides, 1 - i / n), ((k + 1) / sides, 1 - i / n), ((k + 1) / sides, 1 - (i + 1) / n), (k / sides, 1 - (i + 1) / n))):
                l[uv].uv = (uu, vv)
    for ring in (R[0], R[-1][::-1]):  # caps
        f = bm.faces.new(ring)
        for l in f.loops: l[uv].uv = (0.5, 0.5)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); active(o)
    return o


def parts(body, kasa, mat):
    """What the scan lacks: the kasa's cord and tassel (left side, swaying), the olive pouch on the right hip.
    Placed on the scan's own surfaces (its brim edge; the hip found by a ray), skinned rigidly to the head / hips.
    Returns the body's parts and the kasa's."""
    out = []
    # the kasa's cord: from under the brim's edge on the left, a little behind (as in the reference), down to a knot
    # and a tassel; free to swing from the brim down
    hat = [v.co for v in kasa.data.vertices if math.hypot(v.co.x, v.co.y + 0.1) > 0.24]
    rim = max(hat, key=lambda c: c.x * 0.87 + c.y * 0.5)
    ax = Vector((0, -0.1, rim.z)); top = rim + (ax - rim).normalized() * 0.03 - Vector((0, 0, 0.012))
    L1, L2 = 0.12, 0.085
    # (the shader moves a vertex by its weight x the drag, up to 36 cm: a 20 cm cord at 1 would stretch to twice its length)
    hang = lambda c: (0.55 * min(1.0, max(0.0, (top.z - c.z) / (L1 + L2))) ** 0.8, Vector((c.x - ax.x, c.y - ax.y, 0)).normalized())
    rings = [(top.z - L1 * i / 6, 0.0035) for i in range(7)]                                    # cord
    rings += [(top.z - L1 - 0.009 + 0.009 * math.cos(math.pi * i / 4), 0.003 + 0.009 * math.sin(math.pi * i / 4)) for i in range(1, 4)]  # knot
    rings += [(top.z - L1 - 0.016 - L2 * i / 4, 0.007 + 0.013 * (i / 4) ** 0.7) for i in range(5)]  # tassel, flaring
    tube('HatCord', top.x, top.y, rings, 8)
    cord = part_mesh('HatCord', 'cord', 'head', hang, mat)
    # the pouch: on the right hip, a little forward, hanging from the belt
    ok = False
    for deg, zz in ((-38, 1.0), (-30, 1.0), (-45, 0.98), (-30, 0.96)):  # (a ray in from outside; not one that stops on a sleeve)
        a = math.radians(deg); d = Vector((math.sin(a), -math.cos(a), 0))  # (the body's right is -x; its front -y)
        for start in (0.6, 0.3):
            ok, hit, nrm, _ = body.ray_cast(Vector((0, -0.03, zz)) + d * start, -d)
            if ok and math.hypot(hit.x, hit.y + 0.03) < 0.26: break
            ok = False
        if ok: break
    if ok:
        # facing: mostly straight out from the body's axis (a fold's own normal can point anywhere), a little its own
        n = (Vector((hit.x, hit.y + 0.03, 0)).normalized() * 0.75 + Vector((nrm.x, nrm.y, 0)).normalized() * 0.25).normalized()
        if n.dot(d) < 0.3: n = d
        yaw = math.atan2(n.x, -n.y)  # (the box's depth along n)
        stiff = lambda c: (0.06, n.copy())
        bpy.ops.mesh.primitive_cube_add(size=1, location=hit + n * 0.03, rotation=(0, 0, yaw))
        o = bpy.context.active_object; o.scale = (0.12, 0.05, 0.1)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        bv = o.modifiers.new('B', 'BEVEL'); bv.width = 0.012; bv.segments = 2; bpy.ops.object.modifier_apply(modifier='B')
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        out.append(part_mesh('Pouch', 'pouch', 'hips', stiff, mat))
        bpy.ops.mesh.primitive_cube_add(size=1, location=hit + n * 0.056 + Vector((0, 0, 0.022)), rotation=(0.12, 0, yaw))
        o = bpy.context.active_object; o.scale = (0.126, 0.012, 0.065)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        out.append(part_mesh('PouchFlap', 'flap', 'hips', stiff, mat))
        print('POUCH at', tuple(round(v, 3) for v in hit), 'facing', tuple(round(v, 2) for v in n))
    else:
        print('POUCH: no hip surface found, left out')
    print('PARTS', ', '.join(f'{o.name} {len(o.data.polygons)}' for o in out + [cord]))
    return out, [cord]


def cloth_weights(body, rig):
    """_CLOTH per vertex: 0 where the cloth lies on the body or is stiff, rising toward the free, ragged edges, and
    _CLOTHDIR: the way out from the body there. Free = far from every bone's axis (the poncho's flare, the sleeves,
    the hakama's balloon, the hem); hanging = below what it hangs from (the shoulders); none on the kasa, the head,
    hands, feet, the sash and the katana. Smoothed over the surface so the cloth bends, never tears."""
    import numpy as np
    me = body.data; n = len(me.vertices)
    V = np.empty(n * 3, np.float32); me.vertices.foreach_get('co', V); V = V.reshape(-1, 3)
    segs = [(np.array(b.head_local), np.array(b.tail_local)) for b in rig.data.bones if b.use_deform]
    best, near = np.full(n, 1e9, np.float32), np.zeros((n, 3), np.float32)
    for a, b in segs:
        ab = b - a; t = np.clip((V - a) @ ab / (ab @ ab), 0, 1); q = a + t[:, None] * ab; d = np.linalg.norm(V - q, axis=1)
        k = d < best; best[k] = d[k]; near[k] = q[k]
    x, y, z = V.T
    sm = lambda a, b, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - a) / (b - a), 0, 1))
    w = sm(0.12, 0.34, best) * sm(1.52, 1.12, z)
    rh = np.hypot(x, y + 0.1); r = np.hypot(x, y + 0.03)
    seg_d = lambda a, b: np.linalg.norm(np.array(a) + np.clip((V - a) @ (np.array(b) - a) / ((np.array(b) - a) @ (np.array(b) - a)), 0, 1)[:, None] * (np.array(b) - a) - V, axis=1)
    hands = np.minimum(seg_d((0.275, -0.12, 0.93), (0.29, -0.13, 0.78)), seg_d((-0.305, -0.12, 0.93), (-0.32, -0.13, 0.78)))
    still = (z > 1.64) & (rh > 0.16) | (z > 1.56)                               # kasa, head, neck
    still |= (x > -0.12) & (x < 0.24) & (y < -0.26) & (z > 1.1) & (z < 1.45)    # katana
    still |= (z > 1.06) & (z < 1.23) & (r < 0.235)                              # sash and belt
    w[still] = 0; w *= sm(0.07, 0.14, hands) * sm(0.1, 0.2, z)                  # hands, feet
    tas = (np.abs(x - 0.02) < 0.05) & (y < -0.16) & (z > 0.78) & (z < 1.08)     # the scan's front tassel and cords swing too
    w[tas] = np.maximum(w[tas], 0.75 * sm(1.08, 0.8, z[tas]))
    me.calc_loop_triangles()
    E = np.array([e.vertices[:] for e in me.edges], np.int64)
    for _ in range(12):  # (a few cm of blending over the surface)
        s = np.zeros(n, np.float32); c = np.zeros(n, np.float32)
        np.add.at(s, E[:, 0], w[E[:, 1]]); np.add.at(s, E[:, 1], w[E[:, 0]]); np.add.at(c, E[:, 0], 1); np.add.at(c, E[:, 1], 1)
        w = 0.5 * w + 0.5 * s / np.maximum(c, 1)
    w[still & (z > 1.56)] = 0
    out = V - near; out /= np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-6)
    a = me.attributes.new('_CLOTH', 'FLOAT', 'POINT'); a.data.foreach_set('value', np.clip(w, 0, 1).astype(np.float32))
    d = me.attributes.new('_CLOTHDIR', 'FLOAT_VECTOR', 'POINT'); d.data.foreach_set('vector', out.astype(np.float32).ravel())
    print('CLOTH weights: mean %.2f, over 0.5: %d of %d vertices' % (w.mean(), int((w > 0.5).sum()), n))


def snap(path, azim):
    """Textured Workbench snapshot (the previews: assets_src/previews/wayfarer_*.png)."""
    sc = bpy.context.scene; sc.render.engine = 'BLENDER_WORKBENCH'
    sh = sc.display.shading; sh.light = 'STUDIO'; sh.color_type = 'TEXTURE'; sh.show_shadows = False; sh.show_cavity = True
    sc.render.resolution_x, sc.render.resolution_y = 420, 560
    if not sc.world: sc.world = bpy.data.worlds.new('W')
    cam = bpy.data.objects.new('SnapCam', bpy.data.cameras.new('SnapCam')); sc.collection.objects.link(cam)
    a = math.radians(azim); cam.location = (math.sin(a) * 4.6, -math.cos(a) * 4.6, 1.2); cam.data.lens = 60
    cam.rotation_euler = (Vector((0, 0, 1.0)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.camera = cam; sc.render.filepath = path; bpy.ops.render.render(write_still=True); bpy.data.objects.remove(cam)


def join_head(body, mat):
    """The new head (stage 2) into the body, before its weights: neck and head blend like the rest. Its vertices are
    marked by the attribute 'face_src' (the mask is made from them; not a vertex group, which would join the weights)."""
    with bpy.data.libraries.load(W('head.blend')) as (src, dst): dst.objects = ['Head']
    hd = dst.objects[0]; bpy.context.scene.collection.objects.link(hd)
    hd.data.materials.clear(); hd.data.materials.append(mat)
    hd.data.attributes.new('face_src', 'BOOLEAN', 'POINT').data.foreach_set('value', [True] * len(hd.data.vertices))
    print('HEAD joined:', len(hd.data.vertices), 'verts')
    active(body); hd.select_set(True); bpy.ops.object.join()
    return bpy.context.active_object


def own_mesh(body, group, name):
    """The vertices of a group split off the body as their own mesh (they keep its UVs, attributes and groups)."""
    active(body); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='DESELECT')
    body.vertex_groups.active_index = body.vertex_groups[group].index; bpy.ops.object.vertex_group_select()
    bpy.ops.mesh.separate(type='SELECTED'); bpy.ops.object.mode_set(mode='OBJECT')
    o = next(o for o in bpy.context.selected_objects if o is not body); o.name = o.data.name = name
    return o


def tilt_kasa(kasa):
    """The kasa tilted back about the top of his head (KASA_TILT), its front brim lifted off his eyes."""
    kasa.data.transform(Matrix.Translation(KASA_PIVOT) @ Matrix.Rotation(math.radians(-KASA_TILT), 4, 'X') @ Matrix.Translation(-Vector(KASA_PIVOT)))
    zs = [v.co.z for v in kasa.data.vertices if v.co.y < -0.35]
    print('KASA tilted %.0f deg back: front brim at %.3f m (eyes at %.3f)' % (KASA_TILT, min(zs) if zs else 0, HEAD_EYE))


def make_mask(body):
    """The cloth mask over his nose and mouth (the reference's), its own mesh 'Mask': the face below the bridge of the
    nose and in front of the ears, copied with its weights, lifted 4 mm off the skin and drawn taut (smoothed with its
    edges held, never closer to the skin than that), so it spans from the nose to the chin as cloth does instead of
    following the lips. Its UVs are a front projection into the 'mask' swatch."""
    import numpy as np
    from mathutils.bvhtree import BVHTree
    me = body.data
    face = np.zeros(len(me.vertices), bool); me.attributes['face_src'].data.foreach_get('value', face)
    o = body.copy(); o.data = body.data.copy(); bpy.context.scene.collection.objects.link(o); o.name = o.data.name = 'Mask'
    for m in list(o.modifiers): o.modifiers.remove(m)
    bm = bmesh.new(); bm.from_mesh(o.data); bm.verts.ensure_lookup_table()
    skin = BVHTree.FromBMesh(bm)  # (the face it lies on, before it is cut down)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not face[v.index]], context='VERTS')
    # cut straight across the bridge of the nose and down in front of the ears (by the triangles' corners the edge was a saw)
    top = HEAD_EYE + (MASK_TOP - HEAD_SRC_EYE) * HEAD_SCALE; back = HEAD_Y + (MASK_BACK - HEAD_SRC_Y) * HEAD_SCALE
    for co, no in (((0, 0, top), (0, 0, 1)), ((0, back, 0), (0, 1, 0))):
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=co, plane_no=no, clear_outer=True)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    bm.verts.ensure_lookup_table(); bm.normal_update()
    edge = [v.is_boundary for v in bm.verts]
    P = np.array([v.co[:] for v in bm.verts]) + np.array([v.normal[:] for v in bm.verts]) * 0.004
    nb = [[e.other_vert(v).index for e in v.link_edges] for v in bm.verts]
    for _ in range(60):  # taut: each vertex toward its neighbours' middle, then out of the skin again
        Q = P.copy()
        for i, l in enumerate(nb):
            if not edge[i] and l: Q[i] = P[i] * 0.4 + P[l].mean(0) * 0.6
        for i in range(len(Q)):
            loc, nrm, _, _ = skin.find_nearest(Vector(Q[i]), 0.05)
            if loc is not None and (Vector(Q[i]) - loc).dot(nrm) < 0.004: Q[i] = np.array(loc + nrm * 0.004)
        P = Q
    for v, p in zip(bm.verts, P): v.co = p
    uvl = bm.loops.layers.uv.active
    x0, x1, z0, z1 = P[:, 0].min(), P[:, 0].max(), P[:, 2].min(), P[:, 2].max(); u0, v0, u1, v1 = SWATCH['mask']
    for f in bm.faces:
        for l in f.loops:
            c = l.vert.co; l[uvl].uv = (u0 + (u1 - u0) * (0.02 + 0.96 * (c.x - x0) / (x1 - x0)), v0 + (v1 - v0) * (0.02 + 0.96 * (c.z - z0) / (z1 - z0)))
    bm.to_mesh(o.data); bm.free()
    zero_cloth(o)
    active(o); bpy.ops.object.shade_smooth()
    print('MASK', len(o.data.vertices), 'verts', len(o.data.polygons), 'faces')
    return o


def zero_cloth(o):
    """No wind and no blink on a mesh, with the attributes the body's material reads (so it can share it)."""
    import numpy as np
    me = o.data; n = len(me.vertices)
    for nm, kind, size in (('_CLOTH', 'FLOAT', 1), ('_CLOTHDIR', 'FLOAT_VECTOR', 3), ('_FACE', 'FLOAT_VECTOR', 3)):
        a = me.attributes.get(nm) or me.attributes.new(nm, kind, 'POINT')
        a.data.foreach_set('vector' if size == 3 else 'value', np.zeros(n * size, np.float32))


def rig():
    import build_humans as H
    import rig_ronin
    bpy.ops.wm.open_mainfile(filepath=W('low.blend'))
    bpy.context.scene.render.fps = 30
    body = bpy.data.objects['Body']; mat = material()
    body.data.materials.clear(); body.data.materials.append(mat)
    body = join_head(body, mat)
    kasa = own_mesh(body, 'kasa', 'Hat_kasa'); tilt_kasa(kasa)
    for o in (body, kasa):
        o.vertex_groups.remove(o.vertex_groups['kasa'])
    for g in list(kasa.vertex_groups): kasa.vertex_groups.remove(g)
    zero_cloth(kasa); kasa.vertex_groups.new(name='head').add(list(range(len(kasa.data.vertices))), 1.0, 'REPLACE')
    arm = lib.armature(rig_ronin.BONES, 'Wanderer')
    rig_ronin.skin(body, arm, dense=True)
    rig_ronin.pin(body, arm)
    cloth_weights(body, arm)
    mask = make_mask(body)
    for o in (body, mask): o.data.attributes.remove(o.data.attributes['face_src'])
    extra, on_kasa = parts(body, kasa, mat)
    for into, more in ((body, extra), (kasa, on_kasa)):
        active(into)
        for o in more: o.select_set(True)
        bpy.ops.object.join()
    body, kasa = bpy.data.objects['Body'], bpy.data.objects['Hat_kasa']
    for o in (body, kasa, mask):
        o.parent = arm; o.modifiers.new('Armature', 'ARMATURE').object = arm
    print('TRIS body %d, kasa %d, mask %d' % tuple(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in (body, kasa, mask)))
    speeds = H.add_clips(arm, adduct=9)
    print('LOCO wayfarer', json.dumps({k.lower(): round(v, 2) for k, v in speeds.items()}))
    mask.hide_render = True  # (the previews show him as he starts: kasa on, face bare)
    for clip, f, az in (('Idle', 0, 0), ('Idle', 0, 40), ('Idle', 0, 180), ('Walk', 8, 40), ('Run', 6, 90)):
        arm.animation_data.action = bpy.data.actions[clip]; bpy.context.scene.frame_set(f)
        snap(os.path.join(PREV, f'{NAME}_{clip}_{az}.png'), az)
    mask.hide_render = False
    arm.animation_data.action = bpy.data.actions['Idle']; bpy.context.scene.frame_set(0); lib.rest(arm)
    path = os.path.join(OUT, f'{NAME}.glb')
    lib.export(path, export_attributes=True)
    subprocess.run([bpy.app.binary_path, '-b', '-P', os.path.join(os.path.dirname(__file__), 'make_lod.py'), '--', path,
                    os.path.join(OUT, f'{NAME}_lod1.glb'), '--ratio', str(LOD_RATIO), '--only', 'Body'], check=True)
    # which of his clothes each vertex is (for the other clothes he can wear: wayfarer_regions.py; the export drops it)
    subprocess.run([bpy.app.binary_path, '-b', '-P', os.path.join(os.path.dirname(__file__), 'wayfarer_regions.py')], check=True)
    print('DONE', NAME)


# ------------------------------------------------------------------ main
if __name__ == '__main__':
    if STAGE in ('all', 'bake'): bake()
    if STAGE in ('all', 'head'): head()
    if STAGE in ('all', 'paint'): paint()
    if STAGE in ('all', 'rig'): rig()
