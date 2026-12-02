"""
Veilspire: the wayfarer's other clothes (Author: Claude).

Every piece he can wear besides his own poncho, hakama and bracers (build_wayfarer.py) is a skinned mesh of its own on
his skeleton, in public/assets/characters/outfits.glb, named <Slot>_<look>: Head_*, Body_*, Arms_*, Legs_*. The game
(src/player/Outfits.ts) binds them to each wearer's skeleton by bone name and leaves out of the drawing the regions of
his own clothes a piece replaces (wayfarer_regions.py), so nothing of the poncho shows through a coat.

Sources:
  - a whole clothed figure on the shared skeleton (a Triverse character rigged by rig_triverse_npc.py, its weights from
    the voxel-geodesic skinning): moved onto his skeleton bone by bone (each bone's rest frame onto his, stretched to his
    bone's length; the vertices follow their own weights, as the skinning in the game would move them) and cut into the
    pieces it is made of: the coat and what is under it down to the sash, the forearm guards, the hakama and the feet
  - pieces modelled here (plates, lacing, hats: outfit_kit.py, outfit_heads.py), painted by outfit_paint.py: fitted
    round his own body and head, weighted from the bones under them

Each piece gets the wind weights the body has (_CLOTH, _CLOTHDIR: the free edges of a coat swing, plates stay), a
zero _FACE (the body's material reads it: the pieces share its shader, so changing clothes compiles nothing), and its
own colour and normal maps (the colour downscaled, the normal from the colour's fine relief where the source has none).

  blender -b -P tools/blender/build_outfits.py -- [--only haori,heads,...] [--preview <dir>] [--tex 2048]
  (VEIL_PY: a system Python with numpy and OpenCV, for the maps; --only writes a file of those pieces alone: give it
  --out <glb> to try them)
"""
import math
import os
import subprocess
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

import lib
import outfit_body
import outfit_heads
import outfit_kit as K

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
opt = lambda k, d: type(d)(argv[argv.index(k) + 1]) if k in argv else d
ONLY = opt('--only', '').split(',') if '--only' in argv else None
PREVIEW, TEX = opt('--preview', ''), opt('--tex', 2048)
OUTFILE = opt('--out', '')   # (else public/assets/characters/outfits.glb)
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
CHAR = os.path.join(ROOT, 'public', 'assets', 'characters')
WORK = opt('--work', os.path.join(os.environ.get('TEMP', '/tmp'), 'veilspire_outfits'))
os.makedirs(WORK, exist_ok=True)
SYSPY = os.environ.get('VEIL_PY', 'python')   # (system Python with numpy + OpenCV: the normal maps)
DEFORM = ['hips', 'spine', 'chest', 'neck', 'head', 'shoulder_L', 'upper_arm_L', 'forearm_L', 'hand_L', 'shoulder_R', 'upper_arm_R',
          'forearm_R', 'hand_R', 'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R']


def active(o):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o


# ------------------------------------------------------------------ his body and skeleton
def wayfarer():
    """His armature (rest pose) and body, imported from his GLB (the frame his GLB's body is in: the pieces must be too)."""
    lib.reset()
    bpy.ops.import_scene.gltf(filepath=os.path.join(CHAR, 'wayfarer.glb'))
    for a in list(bpy.data.actions): bpy.data.actions.remove(a)
    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE'); arm.animation_data_clear(); arm.data.pose_position = 'REST'
    arm.name = 'Wanderer'
    for o in [o for o in bpy.data.objects if o.type == 'MESH' and o.name != 'Body']: bpy.data.objects.remove(o)
    body = bpy.data.objects['Body']; body.name = 'WayBody'; body.hide_render = True
    return arm, body


def bone_frame(arm, name):
    """A bone's rest frame from its head and tail alone (y along it, x toward a fixed reference): the same rule on any two
    skeletons, so the rolls the importers gave them cannot twist a piece."""
    b = arm.data.bones[name]; h, t = Vector(b.head_local), Vector(b.tail_local)
    y = (t - h).normalized()
    ref = Vector((1, 0, 0)) if name in ('hips', 'spine', 'chest', 'neck', 'head') else Vector((0, 0, 1)) if name.startswith('foot') else Vector((0, -1, 0))
    x = (ref - y * ref.dot(y)).normalized(); z = x.cross(y)
    M = Matrix((x, y, z)).transposed().to_4x4(); M.translation = h
    return M, (t - h).length


# ------------------------------------------------------------------ a clothed figure onto his skeleton
def load_figure(path):
    """A rigged figure's armature and body (rest pose)."""
    had = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in had]
    arm = next(o for o in new if o.type == 'ARMATURE'); arm.animation_data_clear(); arm.data.pose_position = 'REST'
    body = next(o for o in new if o.type == 'MESH' and o.vertex_groups)
    for o in new:
        if o not in (arm, body): bpy.data.objects.remove(o)
    return arm, body


def retarget(body, src, dst, girth=1.0):
    """Move a figure's mesh from its skeleton (src) onto his (dst): each vertex by its own weights, each bone's rest frame
    onto his bone's, stretched along the bone to his bone's length (girth: across it). The mesh keeps its vertex groups."""
    me = body.data; n = len(me.vertices)
    V = np.array([v.co[:] for v in me.vertices]); V4 = np.c_[V, np.ones(n)]
    out = np.zeros((n, 3)); wsum = np.zeros(n)
    gi = {g.index: g.name for g in body.vertex_groups}
    W = {nm: np.zeros(n) for nm in DEFORM}
    for v in me.vertices:
        for g in v.groups:
            nm = gi[g.group]
            if nm in W: W[nm][v.index] = g.weight
    for nm in DEFORM:
        w = W[nm]
        if not w.any(): continue
        Fs, ls = bone_frame(src, nm); Fd, ld = bone_frame(dst, nm)
        M = np.array(Fd @ Matrix.Diagonal((girth, ld / ls, girth, 1)) @ Fs.inverted())
        out += w[:, None] * (V4 @ M.T)[:, :3]; wsum += w
    keep = wsum > 1e-6
    out[keep] /= wsum[keep, None]; out[~keep] = V[~keep]
    me.vertices.foreach_set('co', out.astype(np.float32).ravel()); me.update()
    print('RETARGETED', body.name, n, 'vertices;', int((~keep).sum()), 'unweighted')


def dominant(body):
    """Each vertex's strongest bone (name) and that weight."""
    gi = {g.index: g.name for g in body.vertex_groups}; n = len(body.data.vertices)
    name = np.array([''] * n, dtype=object); best = np.zeros(n)
    for v in body.data.vertices:
        for g in v.groups:
            if g.weight > best[v.index]: best[v.index] = g.weight; name[v.index] = gi[g.group]
    return name, best


def seg(V, a, b):
    a, b = np.array(a), np.array(b); ab = b - a; t = np.clip((V - a) @ ab / (ab @ ab), 0, 1); q = a + t[:, None] * ab
    return np.linalg.norm(V - q, axis=1), t, q


def leg_axes(arm):
    return [(arm.data.bones[f'{p}_{s}'].head_local[:], arm.data.bones[f'{p}_{s}'].tail_local[:]) for s in 'LR' for p in ('thigh', 'shin')]


def inner_layer(body, arm, mask):
    """Of the vertices in mask, those with nothing between them and the nearest leg's axis (the hakama under a coat's
    skirt): wayfarer_regions.py's test."""
    me = body.data; V = np.array([v.co[:] for v in me.vertices]); n = len(V)
    D = [seg(V, a, b) for a, b in leg_axes(arm)]; k = np.argmin(np.stack([d[0] for d in D], 1), 1)
    Q = np.stack([d[2] for d in D], 1)[np.arange(n), k]
    bm = bmesh.new(); bm.from_mesh(me); tree = BVHTree.FromBMesh(bm); bm.free()
    inner = mask.copy()
    for i in np.flatnonzero(mask):
        p = Vector(V[i]); d = Vector((Q[i][0] - p.x, Q[i][1] - p.y, 0)); L = d.length
        if L < 0.03: continue
        d /= L; o = p + d * 0.012
        while (o - p).length < L:
            hit = tree.ray_cast(o, d, L - (o - p).length)[0]
            if hit is None: break
            if (hit - p).length > 0.02: inner[i] = False; break
            o = hit + d * 0.002
    return inner


def split(body, parts):
    """Cut a mesh into named pieces by vertex labels (parts: name -> bool mask; a face goes where all its corners do,
    faces between pieces go to the first piece that has a corner there). Returns the objects."""
    me = body.data; out = {}
    for nm, mask in parts.items():
        o = body.copy(); o.data = me.copy(); bpy.context.scene.collection.objects.link(o); o.name = o.data.name = nm
        bm = bmesh.new(); bm.from_mesh(o.data); bm.verts.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if not any(mask[v.index] for v in f.verts) or sum(mask[v.index] for v in f.verts) < 2], context='FACES')
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
        bm.to_mesh(o.data); bm.free(); out[nm] = o
        print('PIECE', nm, len(o.data.vertices), 'verts', sum(len(p.vertices) - 2 for p in o.data.polygons), 'tris')
    return out


# ------------------------------------------------------------------ finishing a piece
def decimate(o, tris):
    active(o)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.remove_doubles(threshold=0.0002); bpy.ops.object.mode_set(mode='OBJECT')
    have = sum(len(p.vertices) - 2 for p in o.data.polygons)
    if have > tris:
        m = o.modifiers.new('D', 'DECIMATE'); m.ratio = tris / have; m.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier='D')
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.delete_loose(use_verts=True, use_edges=True, use_faces=False); bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.shade_smooth()


def cloth_weights(o, arm, stiff=0.0):
    """_CLOTH (0 on the body, up to 1 at free edges: far from every bone's axis and below the shoulders) and _CLOTHDIR
    (out from the nearest bone; glTF's axes, y up and z forward, as _FACE), zero _FACE. stiff: 1 for plates (no wind)."""
    me = o.data; V = np.array([v.co[:] for v in me.vertices]); n = len(V)
    best, near = np.full(n, 1e9), np.zeros((n, 3))
    for nm in DEFORM:
        b = arm.data.bones[nm]; d, _, q = seg(V, b.head_local[:], b.tail_local[:])
        k = d < best; best[k] = d[k]; near[k] = q[k]
    sm = lambda a, b, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - a) / (b - a), 0, 1))
    w = sm(0.1, 0.3, best) * sm(1.5, 1.1, V[:, 2]) * (1 - stiff)
    E = np.array([e.vertices[:] for e in me.edges], np.int64).reshape(-1, 2)
    for _ in range(10):
        s = np.zeros(n); c = np.zeros(n)
        np.add.at(s, E[:, 0], w[E[:, 1]]); np.add.at(s, E[:, 1], w[E[:, 0]]); np.add.at(c, E[:, 0], 1); np.add.at(c, E[:, 1], 1)
        w = 0.5 * w + 0.5 * s / np.maximum(c, 1)
    out = V - near; out /= np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-6)
    for nm, kind, val in (('_CLOTH', 'FLOAT', np.clip(w, 0, 1)), ('_CLOTHDIR', 'FLOAT_VECTOR', np.stack([out[:, 0], out[:, 2], -out[:, 1]], 1)),
                          ('_FACE', 'FLOAT_VECTOR', np.zeros((n, 3)))):
        a = me.attributes.get(nm) or me.attributes.new(nm, kind, 'POINT')
        a.data.foreach_set('vector' if kind == 'FLOAT_VECTOR' else 'value', val.astype(np.float32).ravel())


def limit_weights(o):
    active(o)
    for g in list(o.vertex_groups):
        if g.name not in DEFORM: o.vertex_groups.remove(g)
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)


def material(name, albedo, rough=0.85, metal=0.0, size=None):
    """A piece's material: its colour map (at most size, or --tex, pixels) and a normal map made from the colour's fine
    relief (OpenCV, system Python)."""
    png = os.path.join(WORK, f'{name}_albedo.png'); nrm = os.path.join(WORK, f'{name}_normal.png')
    sz = size or TEX; img = albedo.copy(); img.scale(sz, sz) if img.size[0] > sz else None
    img.filepath_raw = png; img.file_format = 'PNG'; img.save()
    code = (f"import cv2, numpy as np\nim = cv2.imread(r'{png}').astype(np.float32) / 255\nl = cv2.GaussianBlur(im.mean(2), (0, 0), 1.2)\n"
            f"gx = cv2.Sobel(l, cv2.CV_32F, 1, 0, ksize=3); gy = cv2.Sobel(l, cv2.CV_32F, 0, 1, ksize=3)\n"
            f"n = np.dstack([np.ones_like(l), -gy * 2.5, -gx * 2.5]); n /= np.linalg.norm(n, axis=2, keepdims=True)\n"
            f"cv2.imwrite(r'{nrm}', np.clip((n * 0.5 + 0.5) * 255, 0, 255).astype(np.uint8))\n")   # (BGR: z, y (green: up), x)
    env = {k: v for k, v in os.environ.items() if not k.startswith('PYTHON')}
    subprocess.run([SYSPY, '-I', '-c', code], check=True, env=env)
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree
    bs = nt.nodes['Principled BSDF']; bs.inputs['Roughness'].default_value = rough; bs.inputs['Metallic'].default_value = metal
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = bpy.data.images.load(png); nt.links.new(t.outputs[0], bs.inputs['Base Color'])
    tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = bpy.data.images.load(nrm); tn.image.colorspace_settings.name = 'Non-Color'
    nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(tn.outputs[0], nm.inputs['Color']); nt.links.new(nm.outputs[0], bs.inputs['Normal'])
    return m


def albedo_of(o):
    """The image a mesh's material takes its colour from."""
    return next(n.image for n in o.active_material.node_tree.nodes if n.type == 'TEX_IMAGE' and any(l.to_socket.name == 'Base Color' for l in n.outputs[0].links))


def finish(o, arm, mat, tris, stiff=0.0):
    decimate(o, tris); limit_weights(o); cloth_weights(o, arm, stiff)
    o.data.materials.clear(); o.data.materials.append(mat)
    o.parent = arm; o.matrix_parent_inverse = Matrix()
    for m in list(o.modifiers): o.modifiers.remove(m)
    o.modifiers.new('Armature', 'ARMATURE').object = arm
    print('FINISHED', o.name, sum(len(p.vertices) - 2 for p in o.data.polygons), 'tris')


# ------------------------------------------------------------------ cutting a figure into pieces
def vertex_colour(o):
    """Each vertex's colour in its material's colour map (the mean over its corners' UVs), linear 0..1."""
    img = albedo_of(o); W, H = img.size; px = np.array(img.pixels[:], np.float32).reshape(H, W, 4)
    me = o.data; n = len(me.vertices); uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers.active.data.foreach_get('uv', uv)
    vi = np.empty(len(me.loops), np.int64); me.loops.foreach_get('vertex_index', vi); uv = uv.reshape(-1, 2)
    c = px[np.clip((uv[:, 1] * H).astype(int), 0, H - 1), np.clip((uv[:, 0] * W).astype(int), 0, W - 1), :3]
    acc = np.zeros((n, 3)); np.add.at(acc, vi, c); cnt = np.bincount(vi, minlength=n)
    return acc / np.maximum(cnt, 1)[:, None]


def edges_of(o):
    """The mesh's edges with the copies of a vertex split along UV seams joined (for smoothing labels over it)."""
    me = o.data; V = np.array([v.co[:] for v in me.vertices]); E = np.array([e.vertices[:] for e in me.edges], np.int64).reshape(-1, 2)
    _, inv = np.unique(np.round(V, 5), axis=0, return_inverse=True); inv = inv.ravel(); order = np.argsort(inv, kind='stable')
    same = [(order[i - 1], order[i]) for i in range(1, len(order)) if inv[order[i]] == inv[order[i - 1]]]
    return np.concatenate([E, np.array(same, np.int64).reshape(-1, 2)])


def majority(E, mask, among, rounds=3):
    """A label smoothed over the surface: each vertex of `among` takes its neighbourhood's majority, a few times."""
    lab = mask.astype(np.float32); n = len(lab)
    for _ in range(rounds):
        s = np.zeros(n); c = np.zeros(n)
        np.add.at(s, E[:, 0], lab[E[:, 1]]); np.add.at(s, E[:, 1], lab[E[:, 0]]); np.add.at(c, E[:, 0], 1); np.add.at(c, E[:, 1], 1)
        lab = np.where(among & (c > 0), ((lab + s) / (1 + c) > 0.5).astype(np.float32), lab)
    return lab > 0.5


def hakama_under(legs, coat, arm, sink=0.025):
    """What a long coat hides of a figure's hakama: the figure is one surface, the coat's skirt where the hakama would
    be. The coat's skirt is copied, sunk into the body (sink at the waist, nothing at the hem, where it meets the hakama
    below), each column of it given the colour of the hakama just under the hem at its angle round him (the hakama's
    pleats run down: they carry on up) and joined to the legs piece, so the hakama is whole worn under any coat."""
    sk = coat
    me = sk.data; V = np.array([v.co[:] for v in me.vertices])
    ax = np.array(arm.data.bones['hips'].head_local[:2])
    ang = lambda P: np.arctan2(P[:, 0] - ax[0], -(P[:, 1] - ax[1]))
    bins = 48; bi = ((ang(V) + np.pi) / (2 * np.pi) * bins).astype(int) % bins
    hem = np.full(bins, 9.0)
    for k in range(bins):
        s = bi == k
        if s.any(): hem[k] = V[s, 2].min()
    waist = arm.data.bones['spine'].head_local.z
    t = np.clip((V[:, 2] - hem[bi]) / np.maximum(waist - hem[bi], 0.05), 0, 1); t = t * t * (3 - 2 * t)
    N = np.array([v.normal[:] for v in me.vertices])
    me.vertices.foreach_set('co', (V - N * (sink * t)[:, None]).astype(np.float32).ravel()); me.update()
    # colours: the UV of the legs piece's vertex nearest under the hem at the same angle
    LV = np.array([v.co[:] for v in legs.data.vertices]); luv = np.zeros((len(LV), 2))
    for l in legs.data.loops: luv[l.vertex_index] = legs.data.uv_layers.active.data[l.index].uv
    la = ang(LV); uvs = me.uv_layers.active.data
    for l in me.loops:
        v = V[l.vertex_index]; a0 = math.atan2(v[0] - ax[0], -(v[1] - ax[1])); h = hem[bi[l.vertex_index]]
        cand = np.flatnonzero((LV[:, 2] < h - 0.01) & (LV[:, 2] > h - 0.12))
        if not len(cand): continue
        d = np.abs(np.angle(np.exp(1j * (la[cand] - a0)))) + np.abs(LV[cand, 2] - (h - 0.04)) * 2
        uvs[l.index].uv = luv[cand[np.argmin(d)]]
    active(legs); sk.select_set(True); bpy.ops.object.join()
    print('HAKAMA under the coat:', len(V), 'vertices added to', legs.name)
    return legs


def clear_of(piece, body, regions, margin=0.012, zmax=9.0):
    """Push a piece's vertices out of his own clothes it is worn over (the regions of his body still drawn with it), so
    they cannot show through: each vertex below zmax that lies inside them or within margin of them is moved out along
    the way from his axis, the push spread over the piece so the cloth bends instead of denting."""
    me = body.data; R = np.zeros(len(me.vertices), np.float32); me.attributes['_REGION'].data.foreach_get('value', R)
    bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table()
    keep = np.isin(np.round(R).astype(int), regions)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if not all(keep[v.index] for v in f.verts)], context='FACES')
    tree = BVHTree.FromBMesh(bm); bm.free()
    clear_tree(piece, tree, margin, zmax, f'of regions {regions}')


def clear_tree(piece, tree, margin=0.012, zmax=9.0, what=''):
    """clear_of, out of any surface (a BVH tree): a kimono's skirt out of the trousers under it."""
    pm = piece.data; P = np.array([v.co[:] for v in pm.vertices]); n = len(P); push = np.zeros(n)
    ax = np.array([0.0, -0.03])
    for i in np.flatnonzero(P[:, 2] < zmax):
        p = Vector(P[i]); d = Vector((p.x - ax[0], p.y - ax[1], 0)); L = d.length
        if L < 0.02: continue
        d /= L; c0 = Vector((ax[0], ax[1], p.z)); o = c0.copy(); far = 0.0
        while (o - c0).length < 0.6:   # (the outermost of his surfaces along this way)
            hit = tree.ray_cast(o, d, 0.6 - (o - c0).length)[0]
            if hit is None: break
            far = (hit - c0).length; o = hit + d * 0.002
        if far + margin > L: push[i] = min(0.06, far + margin - L)   # (no further: a fold of his that far out is under the coat's hem anyway)
    E = np.array([e.vertices[:] for e in pm.edges], np.int64).reshape(-1, 2)
    for _ in range(6):   # (a neighbour of a pushed vertex goes a little way too)
        s = np.zeros(n); c = np.zeros(n)
        np.add.at(s, E[:, 0], push[E[:, 1]]); np.add.at(s, E[:, 1], push[E[:, 0]]); np.add.at(c, E[:, 0], 1); np.add.at(c, E[:, 1], 1)
        push = np.maximum(push, 0.8 * s / np.maximum(c, 1))
    D = P[:, :2] - ax; D /= np.maximum(np.linalg.norm(D, axis=1, keepdims=True), 1e-6)
    P[:, :2] += D * push[:, None]
    pm.vertices.foreach_set('co', P.astype(np.float32).ravel()); pm.update()
    print('CLEAR', piece.name, what, ': %d vertices pushed, up to %.1f cm' % ((push > 1e-4).sum(), push.max() * 100))


def over_hakama(piece, body, waist):
    """<piece>_hakama: a body piece as it is worn over his own hakama (no legs piece: Outfits.ts takes it then), its skirt
    pushed out of the hakama's balloon (clear_of). Worn over a legs piece the piece itself hangs as it was made."""
    o = piece.copy(); o.data = piece.data.copy(); bpy.context.scene.collection.objects.link(o); o.name = o.data.name = piece.name + '_hakama'
    clear_of(o, body, (3,), zmax=waist + 0.05)
    return o


# ------------------------------------------------------------------ the pieces
def figure_haori(arm, body):
    """The travelling haori set, from the samurai figure that came before the wayfarer (hero.glb: Triverse, the gallery's
    only): his black crested haori over an indigo kimono and a wine-red obi (body), the lacquered guards at his wrists
    (arms), the grey striped hakama with white tabi and straw zori (legs). His head and hands are left: the wayfarer's own.
    The figure is one surface: below the obi the haori is told from the hakama by its colour (black against grey)."""
    src, fig = load_figure(os.path.join(CHAR, 'hero.glb'))
    retarget(fig, src, arm)
    V = np.array([v.co[:] for v in fig.data.vertices]); x, y, z = V.T
    C = vertex_colour(fig); lum = C @ np.array([0.2126, 0.7152, 0.0722]); E = edges_of(fig)
    dom, _ = dominant(fig)
    head = np.isin(dom, ['head', 'neck']) & (z > 1.5)
    hands = np.isin(dom, ['hand_L', 'hand_R'])
    guard = np.zeros(len(V), bool)
    for s in 'LR':
        b = arm.data.bones[f'forearm_{s}']; d, t, _ = seg(V, b.head_local[:], b.tail_local[:])
        guard |= (d < 0.058) & (t > 0.45)
    guard &= ~hands
    waist = arm.data.bones['spine'].head_local.z - 0.02
    low = (z < waist) & ~hands & ~guard
    coat = majority(E, low & (lum < 0.03) & (z > 0.45), low, 4)
    legs = low & ~coat
    body_ = ~head & ~hands & ~guard & ~legs
    P = split(fig, {'Body_haori': body_, 'Arms_haori': guard, 'Legs_haori': legs, '_coat': coat})
    hakama_under(P['Legs_haori'], P.pop('_coat'), arm)
    P['Body_haori_hakama'] = over_hakama(P['Body_haori'], body, waist)
    mat = material('haori', albedo_of(fig), rough=0.82)
    for nm, tris in (('Body_haori', 16000), ('Body_haori_hakama', 16000), ('Arms_haori', 1200), ('Legs_haori', 11000)):
        finish(P[nm], arm, mat, tris)
    bpy.data.objects.remove(fig); bpy.data.objects.remove(src)
    return list(P.values())


FIGURES = {'haori': figure_haori}


# ------------------------------------------------------------------ the modelled sets (outfit_body.py)
def farmer_legs(arm):
    """The trousers, leggings and straw sandals of the farmer's figure (Triverse, rig_triverse_npc.py) on his skeleton:
    all of it below the rope belt but the arms, the basket and the rope. The kimono's skirt over the trousers' top is
    sunk to the hips and given the trousers' colour, so they are whole under any cuirass or coat."""
    src, fig = load_figure(os.path.join(CHAR, 'farmer.glb'))
    retarget(fig, src, arm)
    V = np.array([v.co[:] for v in fig.data.vertices]); x, y, z = V.T
    C = vertex_colour(fig); E = edges_of(fig); dom, _ = dominant(fig)
    hands = np.isin(dom, ['hand_L', 'hand_R', 'forearm_L', 'forearm_R', 'upper_arm_L', 'upper_arm_R'])   # (his arms hang beside the hips)
    blue = (C[:, 2] - C[:, 0]) > 0.035                    # (the kimono is indigo; the trousers near black, the leggings grey)
    rope = (C[:, 0] - C[:, 2] > 0.07) & (C[:, 0] > 0.22) & (z > 0.97)
    low = (z < 1.075) & ~hands & ~((y > 0.16) & (z > 0.9))
    skirt = majority(E, low & blue & (z > 0.74), low, 4)
    legs = low & ~skirt & ~blue & (z < 0.9)               # (nothing of the kimono's hem or the rope: the fill is the waist)
    P = split(fig, {'Legs_base': legs, '_skirt': skirt})
    # (the trousers' top under the kimono: its skirt sunk to the hips, all of it the colour of the trousers' thigh)
    L = P['Legs_base']; LV = np.array([v.co[:] for v in L.data.vertices]); k = int(np.argmin(np.linalg.norm(LV - (0.12, -0.16, 0.74), axis=1)))
    uv = next(L.data.uv_layers.active.data[l.index].uv.copy() for l in L.data.loops if l.vertex_index == k)
    sk = P.pop('_skirt'); me = sk.data; V = np.array([v.co[:] for v in me.vertices]); N = np.array([v.normal[:] for v in me.vertices])
    t = np.clip((V[:, 2] - 0.8) / 0.27, 0, 1); me.vertices.foreach_set('co', (V - N * (0.03 * t * t * (3 - 2 * t))[:, None]).astype(np.float32).ravel())
    for d in me.uv_layers.active.data: d.uv = uv
    for l in L.data.loops:                                # (and the kimono's hem left on the trousers' top)
        if LV[l.vertex_index, 2] > 0.845: L.data.uv_layers.active.data[l.index].uv = uv
    active(L); sk.select_set(True); bpy.ops.object.join()
    mat = material('legs_base', albedo_of(fig), rough=0.88, size=1024)
    finish(P['Legs_base'], arm, mat, 11000, stiff=0.5)
    bpy.data.objects.remove(fig); bpy.data.objects.remove(src)
    return P['Legs_base']


def piece(parts, name, arm, mat, stiff):
    """Parts joined into a piece: weights tidied, wind weights (stiff 1: none), its material, bound to his skeleton."""
    o = K.join(parts, name); limit_weights(o); cloth_weights(o, arm, stiff)
    o.data.materials.clear(); o.data.materials.append(mat)
    o.parent = arm; o.matrix_parent_inverse = Matrix()
    for m in list(o.modifiers): o.modifiers.remove(m)
    o.modifiers.new('Armature', 'ARMATURE').object = arm
    print('PIECE', name, K.tris(o), 'tris'); return o


def variant(o, body, name, zmax=1.1):
    """A copy of a piece pushed out of his own hakama (clear_of): worn over it, when no legs piece is."""
    c = o.copy(); c.data = o.data.copy(); bpy.context.scene.collection.objects.link(c); c.name = c.data.name = name
    clear_of(c, body, (3,), zmax=zmax); return c


def modelled_sets(arm, body, base):
    """Each set of outfit_body.SETS on one atlas of its own: Body_<look> (the kimono) and Body_<look>__plates (cuirass,
    tassets, straps, shoulder guards), with the cut worn over his own hakama (<piece>_hakama); Arms_<look> and its
    plates; Legs_<look>__plates over the farmer's trousers (Legs_base, one mesh worn with every set's legs: its extras
    outfit_for names their looks, player/Outfits.ts). The tassets are a part of their own (__tassets): only they need
    the cut worn over his hakama."""
    mq = outfit_body.mannequin(arm)
    leg_tree = K.surface_tree(base)
    out = []
    for look, S in outfit_body.SETS.items():
        if ONLY and look not in ONLY and 'sets' not in ONLY: continue
        A = K.Atlas(look, 2048)
        cloth = outfit_body.kimono(A, arm, S, skirt=S.get('skirt', False))
        do = kusa = straps = sode = []
        if 'do_bands' in S:
            do = outfit_body.cuirass(A, S); kusa = outfit_body.kusazuri(A, S); straps = outfit_body.straps(A, S)
            if S.get('front'):   # (a stencilled hide panel over the front lames)
                off = S.get('do_off', 0.03) + 0.008 * len(S['do_bands'])
                do.append(outfit_body.band('do_front', A.rect(0.36, 0.26, **S['front']), 1.31, 1.07, off, -0.62, 0.62, nu=20, flare=0.0))
            if S.get('sode'): sode = outfit_body.sode(A, arm, S)
        kc, kp = outfit_body.kote(A, arm, S)
        sune = outfit_body.suneate(A, arm, S, leg_tree) if S.get('sune') else []
        hai = outfit_body.haidate(A, arm, S, leg_tree) if S.get('haidate') else []
        A.pack(); alb, nrm = A.paint(WORK, SYSPY)
        m_cloth = K.material(f'{look}_cloth', alb, nrm, 0.88); m_hard = K.material(f'{look}_hard', alb, nrm, *S['hard'])
        K.bake_parts(cloth + do + kusa + straps + sode + kc + kp + sune + hai, A)
        for o in cloth + do + straps + kc + [p for p in kp if '_tk' not in p.name]: K.weigh_from(o, mq)
        for o in kusa: K.weigh(o, outfit_body.kusa_weights, DEFORM)
        for o in sode: K.weigh(o, outfit_body.sode_weights(o.name[3]), DEFORM)
        for o in kp:
            if '_tk' in o.name: K.weigh(o, lambda co, s=o.name[-1]: {f'hand_{s}': 1.0}, DEFORM)
        for o in sune: K.weigh_from(o, base)
        for o in hai: K.weigh(o, outfit_body.thigh_weights('L' if '_L' in o.name or o.name.endswith('L') else 'R'), DEFORM)
        if S.get('skirt'):   # (the kimono's skirt goes with the hips and thighs as the tassets do)
            for o in cloth:
                for v in o.data.vertices:
                    if v.co.z < 1.0:
                        w = outfit_body.kusa_weights(v.co); t = min(1.0, (1.0 - v.co.z) / 0.08)
                        for g in list(v.groups): o.vertex_groups[g.group].add([v.index], g.weight * (1 - t), 'REPLACE')
                        for b, x in w.items(): (o.vertex_groups.get(b) or o.vertex_groups.new(name=b)).add([v.index], x * t, 'ADD')
        b = piece(cloth, f'Body_{look}', arm, m_cloth, 0.0 if S.get('skirt') else 0.85); out.append(b)
        if S.get('skirt'): clear_tree(b, leg_tree, 0.01, 1.06, 'of the trousers')
        if S.get('skirt'):
            Z = np.array([v.co.z for v in b.data.vertices]); w = np.zeros(len(Z), np.float32); b.data.attributes['_CLOTH'].data.foreach_get('value', w)
            b.data.attributes['_CLOTH'].data.foreach_set('value', (w * np.clip((1.06 - Z) / 0.2, 0.15, 1)).astype(np.float32))
            out.append(variant(b, body, f'Body_{look}_hakama'))
        if do:
            out.append(piece(do + straps + sode, f'Body_{look}__plates', arm, m_hard, 1.0))
            ts = piece(kusa, f'Body_{look}__tassets', arm, m_hard, 1.0)
            Z = np.array([v.co.z for v in ts.data.vertices])   # (the tassets sway a little)
            ts.data.attributes['_CLOTH'].data.foreach_set('value', (np.clip((1.04 - Z) / 0.3, 0, 1) * 0.12).astype(np.float32))
            out += [ts, variant(ts, body, f'Body_{look}__tassets_hakama')]
        out.append(piece(kc, f'Arms_{look}', arm, m_cloth, 1.0))
        if kp: out.append(piece(kp, f'Arms_{look}__plates', arm, m_hard, 1.0))
        if sune or hai: out.append(piece(sune + hai, f'Legs_{look}__plates', arm, m_hard, 1.0))
        base['outfit_for'] = ','.join(filter(None, (base.get('outfit_for'), look)))
    bpy.data.objects.remove(mq)
    return out

# where his head (a bust: build_wayfarer.py) ends under the jaw: its cut slopes from z 1.614 at the throat (y -0.11) to
# 1.67 at the nape (y 0.025), round a neck 7 cm across from the middle (y -0.043) - measured on the mesh
NECK_CUT, NECK_MID, NECK_R = (1.614, 1.67), -0.043, (0.072, 0.068)
SWATCH_MASK = (0.786, 0.28, 0.9, 0.39)   # build_wayfarer.SWATCH['mask']: his atlas's charcoal cloth, the mask's and the scarf's


def neck_wrap(arm, body):
    """Neck_wrap: a dark cloth wound round his neck from just over the head's cut down into a coat's collar, worn with
    every body piece instead of the poncho's scarf (which goes with the poncho; without it his neck would end in the
    air). Drawn with his own material (the charcoal of the mask's swatch in his atlas: nothing more to load), the
    windings a spiral swell in its radius; its top follows his head as the head's own skin there does."""
    rows, cols, zb = 44, 48, 1.43
    bm = bmesh.new(); uvl = bm.loops.layers.uv.new('UVMap'); R = []
    u0, v0, u1, v1 = SWATCH_MASK
    for i in range(rows + 1):
        t = i / rows; ring = []
        for j in range(cols + 1):
            th = 2 * math.pi * j / cols                   # 0 at his front, round to his left
            top = (NECK_CUT[0] + NECK_CUT[1]) / 2 - (NECK_CUT[1] - NECK_CUT[0]) / 2 * math.cos(th) + 0.016
            z = top + (zb - top) * t
            cy = NECK_MID + (-0.064 - NECK_MID) * t
            # three turns of cloth, each laid over the one below: from its upper edge (tucked under the turn above) it swells
            # and folds out over the next; the turns run up round him to his left, unevenly; small creases across them
            w = (t * 3.2 + 0.18 * math.sin(th + 0.7) + 0.06 * math.sin(3 * th)) % 1.0
            turn = 0.013 * (math.sin(math.pi * w ** 0.7)) ** 0.8 - 0.004 * (1 - w) ** 6
            crease = 0.0025 * math.sin(9 * th + t * 23) * math.sin(math.pi * w)
            rim = 0.006 * max(0.0, 1 - t * 9)              # (the top edge rolled over)
            flare = 0.03 * max(0.0, (t - 0.62) / 0.38) ** 1.5   # (the bottom settled on the collar)
            r0 = (turn + crease) * min(1.0, t * 6 + 0.3) + rim + flare + 0.009 + 0.012 * t
            rx, ry = NECK_R[0] + r0, NECK_R[1] + r0 * 0.95
            ring.append(bm.verts.new((rx * math.sin(th), cy - ry * math.cos(th), z)))
        R.append(ring)
    for i in range(rows):
        for j in range(cols):
            f = bm.faces.new((R[i][j], R[i + 1][j], R[i + 1][j + 1], R[i][j + 1]))
            for l, (a, b) in zip(f.loops, ((j, i), (j, i + 1), (j + 1, i + 1), (j + 1, i))):
                l[uvl].uv = (u0 + (u1 - u0) * (0.03 + 0.94 * a / cols), v1 - (v1 - v0) * (0.03 + 0.94 * b / rows))
    bmesh.ops.remove_doubles(bm, verts=[r[0] for r in R] + [r[-1] for r in R], dist=1e-6)  # (the column at the UV seam keeps its own UVs per face)
    me = bpy.data.meshes.new('Neck_wrap'); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new('Neck_wrap', me); bpy.context.scene.collection.objects.link(o)
    active(o); bpy.ops.object.shade_smooth(); me.flip_normals() if False else None
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.normals_make_consistent(inside=False); bpy.ops.object.mode_set(mode='OBJECT')
    # weights: at the top the nearest vertex of his head's (so the cloth turns with the neck it sits on), lower down the
    # neck and then the chest by height
    from mathutils.kdtree import KDTree
    BV = body.data.vertices; Rg = np.zeros(len(BV), np.float32); body.data.attributes['_REGION'].data.foreach_get('value', Rg)
    heads = [v.index for v in BV if Rg[v.index] == 0 and v.co.z > 1.55]
    kd = KDTree(len(heads))
    for i, vi in enumerate(heads): kd.insert(BV[vi].co, i)
    kd.balance()
    gname = {g.index: g.name for g in body.vertex_groups}
    groups = {nm: o.vertex_groups.new(name=nm) for nm in DEFORM}
    sm = lambda a, b, v: (lambda q: q * q * (3 - 2 * q))(min(1, max(0, (v - a) / (b - a))))
    for v in me.vertices:
        z = v.co.z; t = (top_of(v.co) - z) / max(1e-3, top_of(v.co) - zb)
        hw = {nm: 0.0 for nm in DEFORM}
        hd, ch = sm(1.56, 1.62, z), sm(1.5, 1.44, z)
        hw['head'] += hd; hw['chest'] += ch; hw['neck'] += max(0.0, 1 - hd - ch)
        a = sm(0.35, 0.0, t)
        if a > 0:
            near = BV[heads[kd.find(v.co)[1]]]
            for g in near.groups: hw[gname[g.group]] = hw.get(gname[g.group], 0) * (1 - a) + g.weight * a if gname[g.group] in hw else 0
            for nm in hw:
                if not any(gname[g.group] == nm for g in near.groups): hw[nm] *= (1 - a)
        tot = sum(hw.values())
        for nm, w in hw.items():
            if w / tot > 1e-3: groups[nm].add([v.index], w / tot, 'REPLACE')
    limit_weights(o); cloth_weights(o, arm, stiff=1.0)
    o.data.materials.clear(); o.data.materials.append(body.active_material)   # (his own: swapped for a stand-in at export, own_material())
    o.parent = arm; o.modifiers.new('Armature', 'ARMATURE').object = arm
    print('NECK wrap', len(me.vertices), 'verts', sum(len(p.vertices) - 2 for p in me.polygons), 'tris')
    return o


def own_material(o):
    """A piece drawn with his own material (the game swaps it in by this name: Outfits.ts OWN): a bare stand-in, so his
    atlas is not in the file twice."""
    m = bpy.data.materials.new('WayfarerOwn'); m.use_nodes = True
    o.data.materials.clear(); o.data.materials.append(m)


def top_of(co):
    th = math.atan2(co.x, -(co.y - NECK_MID))
    return (NECK_CUT[0] + NECK_CUT[1]) / 2 - (NECK_CUT[1] - NECK_CUT[0]) / 2 * math.cos(th) + 0.017


def preview(arm, pieces, out, body=None, hide=()):
    """Textured Workbench renders of the pieces on him (front, three-quarter, side, back): with body, on what is left of
    his own clothes once the regions in hide are (wayfarer_regions.py) as the game leaves them out."""
    shown = list(pieces)
    if body is not None:
        b = body.copy(); b.data = body.data.copy(); bpy.context.scene.collection.objects.link(b); shown.append(b)
        R = np.zeros(len(b.data.vertices), np.float32); b.data.attributes['_REGION'].data.foreach_get('value', R)
        gone = np.isin(np.round(R).astype(int), list(hide)) | ((np.round(R) == 4) & (2 in hide))
        bm = bmesh.new(); bm.from_mesh(b.data); bm.verts.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if any(gone[v.index] for v in f.verts)], context='FACES'); bm.to_mesh(b.data); bm.free()
    sc = bpy.context.scene; sc.render.engine = 'BLENDER_WORKBENCH'; sh = sc.display.shading
    sh.light = 'STUDIO'; sh.color_type = 'TEXTURE'; sh.show_cavity = True
    sc.render.resolution_x, sc.render.resolution_y = 500, 640
    if not sc.world: sc.world = bpy.data.worlds.new('W')
    for o in bpy.data.objects:
        if o.type == 'MESH': o.hide_render = o not in shown
    for name, az in (('front', 0), ('q', 35), ('side', 90), ('back', 180)):
        cam = bpy.data.objects.new(name, bpy.data.cameras.new(name)); sc.collection.objects.link(cam)
        t = math.radians(az); cam.location = (math.sin(t) * 4.6, -math.cos(t) * 4.6, 1.1); cam.data.lens = 60
        cam.rotation_euler = (Vector((0, 0, 0.98)) - cam.location).to_track_quat('-Z', 'Y').to_euler(); sc.camera = cam
        sc.render.filepath = f'{out}_{name}.png'; bpy.ops.render.render(write_still=True); bpy.data.objects.remove(cam)
    if body is not None: bpy.data.objects.remove(shown[-1])


def head_weights(co):
    """A hat moves with his head; what comes down to his collar (the hood's sides) with the neck and chest there."""
    if co.z >= 1.7: return {'head': 1.0}
    t = min(1.0, (1.7 - co.z) / 0.08)
    return {'head': 1 - t, 'neck': 0.8 * t, 'chest': 0.2 * t}


def heads(arm, body, worn):
    """The hats and helmets (outfit_heads.py), on one atlas: fitted to his head (and clear of what he wears at the neck:
    his scarf, the neck cloth, the coats), bound to the head bone. The headband's tails hang loose in the wind."""
    R = np.zeros(len(body.data.vertices), np.float32); body.data.attributes['_REGION'].data.foreach_get('value', R)
    Z = np.array([v.co.z for v in body.data.vertices])
    head = K.surface_tree(body, (np.round(R) == 0) & (Z > 1.6))
    wear = K.surface_tree(body, (Z > 1.35) & (np.round(R) != 1), extra=worn)
    collars = K.surface_tree(worn[0], None, extra=worn[1:])   # (the hood rests on what a body piece puts round his neck; over his own scarf, the scarf covers its foot)
    A = K.Atlas('heads', 1024)
    P = {}
    for fn in (outfit_heads.jingasa, outfit_heads.kabuto): P.update(fn(A, head))
    P.update(outfit_heads.hood(A, head, collars)); P.update(outfit_heads.hachimaki(A, head, wear))
    A.pack(); alb, nrm = A.paint(WORK, SYSPY)
    mats = {'lacquer': K.material('heads_lacquer', alb, nrm, 0.42, 0.08), 'gilt': K.material('heads_gilt', alb, nrm, 0.3, 0.85),
            'cloth': K.material('heads_cloth', alb, nrm, 0.9, 0.0)}
    out = []
    for name, (parts, kind) in P.items():
        K.bake_parts(parts, A); o = K.join(parts, name)
        o.data.materials.clear(); o.data.materials.append(mats[kind])
        K.weigh(o, head_weights, DEFORM); limit_weights(o); cloth_weights(o, arm, stiff=1.0)
        if name == 'Head_hachimaki':   # (the tails: free from the knot down)
            V = np.array([v.co[:] for v in o.data.vertices]); w = np.clip((1.78 - V[:, 2]) / 0.2, 0, 1) * 0.6 * (V[:, 1] > 0.0)
            o.data.attributes['_CLOTH'].data.foreach_set('value', w.astype(np.float32))
        o.parent = arm; o.matrix_parent_inverse = Matrix(); o.modifiers.new('Armature', 'ARMATURE').object = arm
        print('HEAD', name, K.tris(o), 'tris'); out.append(o)
    return out


def head_preview(pieces, out, body):
    """Textured Workbench renders of each hat on his head: front, three-quarter, side, back, from above."""
    sc = bpy.context.scene; sc.render.engine = 'BLENDER_WORKBENCH'; sh = sc.display.shading
    sh.light = 'STUDIO'; sh.color_type = 'TEXTURE'; sc.render.resolution_x = sc.render.resolution_y = 420
    groups = {}
    for o in pieces: groups.setdefault(o.name.split('__')[0], []).append(o)
    for g, mem in groups.items():
        for o in bpy.data.objects:
            if o.type == 'MESH': o.hide_render = o not in mem and o is not body
        for nm, az, el in (('front', 0, 5), ('q', 40, 10), ('side', 90, 5), ('back', 180, 15), ('top', 30, 45)):
            cam = bpy.data.objects.new(nm, bpy.data.cameras.new(nm)); sc.collection.objects.link(cam)
            t, e = math.radians(az), math.radians(el)
            cam.location = (math.sin(t) * math.cos(e) * 1.25, -math.cos(t) * math.cos(e) * 1.25, 1.76 + math.sin(e) * 1.25); cam.data.lens = 50
            cam.rotation_euler = (Vector((0, -0.07, 1.76)) - cam.location).to_track_quat('-Z', 'Y').to_euler(); sc.camera = cam
            sc.render.filepath = f'{out}{g}_{nm}.png'; bpy.ops.render.render(write_still=True); bpy.data.objects.remove(cam)


def main():
    arm, body = wayfarer()
    neck = neck_wrap(arm, body); pieces = [neck]
    for k, fn in FIGURES.items():
        if ONLY and k not in ONLY: continue
        P = fn(arm, body); pieces += P
        if PREVIEW:
            preview(arm, P + [neck], os.path.join(PREVIEW, k), body, (1, 2, 3))
            preview(arm, [p for p in P if p.name.startswith('Body_')] + [neck], os.path.join(PREVIEW, k + '_bodyonly'), body, (2,))
            preview(arm, [p for p in P if p.name.startswith('Legs_')], os.path.join(PREVIEW, k + '_legsonly'), body, (3,))
            for p in P: preview(arm, [p], os.path.join(PREVIEW, p.name))
    if not ONLY or 'sets' in ONLY or any(k in ONLY for k in outfit_body.SETS):
        base = farmer_legs(arm); M = modelled_sets(arm, body, base); pieces += M + [base]
        if PREVIEW:
            for look in outfit_body.SETS:
                mine = [p for p in M if p.name.split('__')[0] in (f'Body_{look}', f'Arms_{look}', f'Legs_{look}') and not p.name.endswith('_hakama')] + [base]
                if not mine: continue
                over = [next((q for q in M if q.name == p.name + '_hakama'), p) for p in M if p.name.split('__')[0] == f'Body_{look}' and not p.name.endswith('_hakama')]
                preview(arm, mine + [neck], os.path.join(PREVIEW, look), body, (1, 2, 3))
                preview(arm, over + [neck], os.path.join(PREVIEW, look + '_bodyonly'), body, (2,))
    if not ONLY or 'heads' in ONLY:
        H = heads(arm, body, [neck] + [p for p in pieces if p.name.startswith('Body_') and '__' not in p.name]); pieces += H
        if PREVIEW: head_preview(H, os.path.join(PREVIEW, ''), body)
    own_material(neck)
    bpy.data.objects.remove(body)
    for o in [o for o in bpy.data.objects if o.type == 'MESH' and o not in pieces]: bpy.data.objects.remove(o)
    lib.export(OUTFILE or os.path.join(CHAR, 'outfits.glb'), animations=False, export_attributes=True, export_image_format='JPEG', export_extras=True)


if __name__ == '__main__':
    main()
