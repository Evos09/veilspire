"""
Veilspire: the wayfarer's clothes as regions, for the outfits he can change into (Author: Claude).

The wayfarer (build_wayfarer.py) is one scanned surface: poncho, kimono, sash, hakama, shin wraps and sandals in one
mesh, with nothing under any of it. To put other clothes on him, the part of that surface a new piece replaces is left
out of the drawing (src/player/Outfits.ts: the triangles of the hidden regions are dropped from the index buffer of his
own copy of the body), never pushed inside the new piece, where it would show through at every fold. This script marks
each vertex of the body (and of its far body, wayfarer_lod1.glb) with the region it belongs to, as a vertex attribute
_REGION written straight into the two GLB files (nothing else in them changes):

  0  always drawn: the head, the hands
  1  the forearms' leather bracers           (hidden by an arms piece)
  2  the upper clothes: poncho with its tails, scarf, kimono, sash and rope belt, pouch, the sword's fold
                                              (hidden by a body piece: build_outfits.py gives every one a dark cloth
                                              wound round his neck instead of the scarf, as his head ends under the jaw)
  3  the hakama, the shin wraps and the sandals (hidden by a legs piece)
  4  the back of the hakama where the scan fused the poncho's cape into it: hidden with the upper clothes (it stands out
     as far as the cape); a legs piece leaves it, under the poncho

Below the sash a vertex is the poncho if, looking from it toward the nearest leg's axis, there is another surface more
than 2 cm in (the hakama under it); else it is the hakama. The labels are then smoothed over the surface so a piece
never leaves specks of the other behind. The far body takes each vertex's label from the nearest vertex of the body.

  blender -b -P tools/blender/wayfarer_regions.py [-- --debug <png prefix>]

Run after build_wayfarer.py (its rig stage calls this): the exporter writes the GLBs anew without the attribute.
"""
import json
import math
import os
import struct
import sys

import bpy
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
CHAR = os.path.join(ROOT, 'public', 'assets', 'characters')
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
DEBUG = argv[argv.index('--debug') + 1] if '--debug' in argv else None
WAIST = 1.08          # m: the sash's lower edge (the rope belt): above it everything but the head, hands and bracers is the upper clothes
# the scan's joints (rig_ronin.BONES), Blender's frame: +x his left, -y his front, z up, feet at 0
HAND = {'L': ((0.275, -0.12, 0.93), (0.29, -0.13, 0.78)), 'R': ((-0.305, -0.12, 0.93), (-0.32, -0.13, 0.78))}
FORE = {'L': ((0.27, -0.1, 1.19), (0.275, -0.12, 0.93)), 'R': ((-0.3, -0.1, 1.19), (-0.305, -0.12, 0.93))}
LEGS = (((0.1, -0.03, 0.95), (0.22, -0.07, 0.47)), ((0.22, -0.07, 0.47), (0.29, -0.03, 0.1)),
        ((-0.1, -0.03, 0.95), (-0.22, -0.07, 0.47)), ((-0.22, -0.07, 0.47), (-0.29, -0.03, 0.1)))


def seg(V, a, b):
    """Distance of each point to the segment a-b, how far along it (0..1), and the nearest point on it."""
    a, b = np.array(a), np.array(b); ab = b - a; t = np.clip((V - a) @ ab / (ab @ ab), 0, 1); q = a + t[:, None] * ab
    return np.linalg.norm(V - q, axis=1), t, q


def load(path):
    """A GLB's 'Body' mesh in Blender, in its rest pose."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    for o in bpy.data.objects:
        if o.type == 'ARMATURE': o.data.pose_position = 'REST'
    return bpy.data.objects['Body']


def neighbours(me, V):
    """Edges of the mesh, with the copies of a vertex that glTF split along UV seams joined."""
    E = np.array([e.vertices[:] for e in me.edges], np.int64)
    _, inv = np.unique(np.round(V, 5), axis=0, return_inverse=True)
    first = np.full(inv.max() + 1, -1); same = []
    for i, k in enumerate(inv.ravel()):
        if first[k] < 0: first[k] = i
        else: same.append((first[k], i))
    return np.concatenate([E, np.array(same, np.int64).reshape(-1, 2)]), inv.ravel()


def classify(body):
    me = body.data; V = np.array([v.co[:] for v in me.vertices]); n = len(V); x, y, z = V.T
    E, weld = neighbours(me, V)
    # parts by connection: the head (a bust of its own, joined), the pouch and small scraps
    par = np.arange(n)
    def find(a):
        while par[a] != a: par[a] = par[par[a]]; a = par[a]
        return a
    for a, b in E:
        ra, rb = find(a), find(b)
        if ra != rb: par[ra] = rb
    root = np.array([find(i) for i in range(n)]); _, inv, cnt = np.unique(root, return_inverse=True, return_counts=True); csize = cnt[inv]
    head = (csize > 3000) & (csize < 12000) & (z > 1.55)
    hands = np.zeros(n, bool); fore = np.zeros(n, bool)
    for s in 'LR':
        hands |= (seg(V, *HAND[s])[0] < 0.07) & (z < 0.955)
        d, t, _ = seg(V, *FORE[s]); fore |= (d < 0.068) & (t > 0.3)
    hands &= ~head; fore &= ~hands & ~head
    below = (z < WAIST) & ~head & ~hands & ~fore & (csize > 1000)
    D = [seg(V, a, b) for a, b in LEGS]; k = np.argmin(np.stack([d[0] for d in D], 1), 1)
    Q = np.stack([d[2] for d in D], 1)[np.arange(n), k]
    bm = bmesh.new(); bm.from_mesh(me); tree = BVHTree.FromBMesh(bm); bm.free()
    outer = np.zeros(n, bool)
    for i in np.flatnonzero(below):
        p = Vector(V[i]); d = Vector((Q[i][0] - p.x, Q[i][1] - p.y, 0)); L = d.length
        if L < 0.03: continue
        d /= L; o = p + d * 0.015
        while (o - p).length < L:
            hit = tree.ray_cast(o, d, L - (o - p).length)[0]
            if hit is None: break
            if (hit - p).length > 0.02: outer[i] = True; break
            o = hit + d * 0.002
    shin = np.zeros(n, bool)
    for a, b in (LEGS[1], LEGS[3]): shin |= (seg(V, a, b)[0] < 0.13) & (z < 0.42)
    shin |= z < 0.14  # (the sandals: nothing of the poncho reaches so low)
    lower = below & (~outer | shin)
    # smoothed over the surface: a few rounds of the neighbours' majority, below the sash only
    lab = lower.astype(np.float32)
    for _ in range(3):
        s = np.zeros(n, np.float32); c = np.zeros(n, np.float32)
        np.add.at(s, E[:, 0], lab[E[:, 1]]); np.add.at(s, E[:, 1], lab[E[:, 0]]); np.add.at(c, E[:, 0], 1); np.add.at(c, E[:, 1], 1)
        lab = np.where(below & (c > 0), (lab + s) / (1 + c), lab)
        lab = (lab > 0.5).astype(np.float32)
    lower = below & (lab > 0.5)
    shared = lower & (y > 0.12) & (z > 0.62)
    R = np.full(n, 2, np.float32)
    R[lower] = 3; R[shared] = 4; R[fore] = 1; R[hands | head] = 0
    # (the copies of one vertex split along a UV seam must agree, or a crack opens along the seam when a region goes)
    best = {}
    for i, w in enumerate(weld): best.setdefault(w, R[i])
    R = np.array([best[w] for w in weld], np.float32)
    print('REGIONS body:', {nm: int((R == i).sum()) for i, nm in enumerate(('always', 'forearms', 'upper', 'lower', 'shared'))})
    return V, R


def debug(body, R, out):
    cols = np.array([(0.9, 0.7, 0.6), (1, 0.4, 0.1), (0.3, 0.5, 1), (0.2, 0.9, 0.3), (0.9, 0.2, 0.8)])
    me = body.data; ca = me.color_attributes.new('reg', 'FLOAT_COLOR', 'POINT')
    ca.data.foreach_set('color', np.concatenate([cols[R.astype(int)], np.ones((len(R), 1))], 1).ravel())
    me.color_attributes.active_color = ca
    for o in bpy.data.objects:
        if o.type == 'MESH' and o is not body: o.hide_render = True
    sc = bpy.context.scene; sc.render.engine = 'BLENDER_WORKBENCH'; sh = sc.display.shading
    sh.light = 'STUDIO'; sh.color_type = 'VERTEX'; sc.render.resolution_x = sc.render.resolution_y = 600
    if not sc.world: sc.world = bpy.data.worlds.new('W')
    for name, az in (('front', 0), ('side', 90), ('back', 180), ('bq', 220)):
        cam = bpy.data.objects.new(name, bpy.data.cameras.new(name)); sc.collection.objects.link(cam)
        t = math.radians(az); cam.location = (math.sin(t) * 4.5, -math.cos(t) * 4.5, 1.1); cam.data.lens = 55
        cam.rotation_euler = (Vector((0, 0, 0.95)) - cam.location).to_track_quat('-Z', 'Y').to_euler(); sc.camera = cam
        sc.render.filepath = f'{out}_{name}.png'; bpy.ops.render.render(write_still=True); bpy.data.objects.remove(cam)


def patch(path, mesh, values, V=None):
    """Add (or replace) the float attribute _REGION on a mesh's primitive in a GLB, in place. V: the vertices as Blender
    read them, checked against the file's own positions (the attribute is written in the file's vertex order)."""
    b = open(path, 'rb').read()
    jl = struct.unpack('<I', b[12:16])[0]; J = json.loads(b[20:20 + jl]); off = 20 + jl
    bl = struct.unpack('<I', b[off:off + 4])[0]; BIN = bytearray(b[off + 8:off + 8 + bl])
    prim = next(m for m in J['meshes'] if m['name'] == mesh)['primitives'][0]
    acc = J['accessors'][prim['attributes']['POSITION']]; bv = J['bufferViews'][acc['bufferView']]
    if V is not None:
        o = bv.get('byteOffset', 0) + acc.get('byteOffset', 0); st = bv.get('byteStride', 12)
        P = np.array([struct.unpack_from('<3f', BIN, o + i * st) for i in range(acc['count'])])
        err = np.abs(P - np.stack([V[:, 0], V[:, 2], -V[:, 1]], 1)).max()
        assert len(P) == len(values) and err < 1e-4, f'{path} {mesh}: the vertices are not in the file\'s order ({err})'
    while len(BIN) % 4: BIN.append(0)
    data = np.asarray(values, '<f4').tobytes()
    J['bufferViews'].append({'buffer': 0, 'byteOffset': len(BIN), 'byteLength': len(data), 'target': 34962})
    J['accessors'].append({'bufferView': len(J['bufferViews']) - 1, 'componentType': 5126, 'count': len(values), 'type': 'SCALAR',
                           'min': [float(np.min(values))], 'max': [float(np.max(values))]})
    BIN += data; J['buffers'][0]['byteLength'] = len(BIN)
    prim['attributes']['_REGION'] = len(J['accessors']) - 1
    js = json.dumps(J, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4)
    while len(BIN) % 4: BIN.append(0)
    out = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(BIN)) + struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(BIN), 0x004E4942) + bytes(BIN)
    open(path, 'wb').write(out)
    print('PATCHED', os.path.basename(path), mesh, len(values), 'vertices')


def strip(path):
    """Take an earlier _REGION out of a GLB (its old bytes stay in the buffer: harmless, and gone at the next export)."""
    b = open(path, 'rb').read(); jl = struct.unpack('<I', b[12:16])[0]; J = json.loads(b[20:20 + jl])
    return any('_REGION' in p['attributes'] for m in J['meshes'] for p in m['primitives'])


if __name__ == '__main__':
    full, lod = os.path.join(CHAR, 'wayfarer.glb'), os.path.join(CHAR, 'wayfarer_lod1.glb')
    assert not strip(full) and not strip(lod), 'already has _REGION: rebuild the wayfarer first (build_wayfarer.py) or leave it'
    body = load(full); V, R = classify(body)
    if DEBUG: debug(body, R, DEBUG)
    patch(full, 'Body', R, V)
    lb = load(lod); VL = np.array([v.co[:] for v in lb.data.vertices])
    from mathutils.kdtree import KDTree
    kd = KDTree(len(V))
    for i, p in enumerate(V): kd.insert(p, i)
    kd.balance()
    RL = np.array([R[kd.find(p)[1]] for p in VL], np.float32)
    print('REGIONS far body:', {i: int((RL == i).sum()) for i in range(5)})
    patch(lod, 'Body', RL, VL)
