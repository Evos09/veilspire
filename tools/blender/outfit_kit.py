"""
Veilspire: the parts kit for modelling the wayfarer's armour and hats (Author: Claude), used by build_outfits.py.

A piece is built from panels: a parametric surface fn(u, v) -> point (u along it, v down it, both 0..1), each with its own
rectangle of a texture atlas sized to the panel's real size in metres; cords swept along a path; turned (lathe) shapes.
Every panel keeps its rectangle's local UVs and the rectangle's number (face attribute _rect) until the atlas is packed:
then its UVs go to the rectangle's place, outfit_paint.py paints every rectangle at one scale (pixels per metre) and
the parts are thickened, joined, weighted and bound to his skeleton.

Blender's frame (as his GLB imports): +x his left, -y his front, z up, metres, feet at 0.
"""
import json
import math
import os
import subprocess

import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(__file__)


class Atlas:
    """The rectangles of one texture, packed in rows at one scale."""
    def __init__(self, name, size=2048, pad=6):
        self.name, self.size, self.pad, self.rects, self.ppm = name, size, pad, [], None

    def rect(self, w_m, h_m, kind, **P):
        """A rectangle for a panel w_m long and h_m high (metres) painted as `kind` (outfit_paint.py) with P."""
        r = dict(P, kind=kind, wm=max(w_m, 0.004), hm=max(h_m, 0.004), i=len(self.rects)); self.rects.append(r); return r

    def pack(self):
        """The largest scale (pixels per metre) at which every rectangle fits, shelf-packed by height."""
        S, pad = self.size, self.pad
        def fit(ppm):
            x = y = row = 0; place = {}
            for r in sorted(self.rects, key=lambda r: -r['hm']):
                w, h = math.ceil(r['wm'] * ppm), math.ceil(r['hm'] * ppm)
                if w + 2 * pad > S: return None
                if x + w + 2 * pad > S: x, y, row = 0, y + row, 0
                if y + h + 2 * pad > S: return None
                place[r['i']] = (x + pad, y + pad, w, h); x += w + 2 * pad; row = max(row, h + 2 * pad)
            return place
        lo, hi = 10.0, 20000.0
        for _ in range(40):
            mid = (lo + hi) / 2
            if fit(mid): lo = mid
            else: hi = mid
        self.ppm = lo; place = fit(lo)
        for r in self.rects: r['x'], r['y'], r['w'], r['h'] = place[r['i']]
        print('ATLAS', self.name, len(self.rects), 'panels at %.0f px/m' % lo)

    def paint(self, work, syspy, strength=1.0):
        """Paint the packed atlas (system Python): returns the colour and normal maps' paths."""
        alb, nrm, spec = (os.path.join(work, f'{self.name}_{k}') for k in ('albedo.png', 'normal.png', 'spec.json'))
        json.dump({'size': self.size, 'ppm': self.ppm, 'pad': self.pad, 'albedo': alb, 'normal': nrm, 'strength': strength,
                   'rects': [{k: v for k, v in r.items() if k not in ('wm', 'hm')} for r in self.rects]}, open(spec, 'w'))
        env = {k: v for k, v in os.environ.items() if not k.startswith('PYTHON')}
        subprocess.run([syspy, '-I', os.path.join(HERE, 'outfit_paint.py'), spec], check=True, env=env)
        return alb, nrm

    def place_uvs(self, o):
        """A part's local panel UVs to their rectangles' places in the atlas."""
        me = o.data; S = self.size; rid = me.attributes['_rect'].data; uv = me.uv_layers['UVMap'].data
        for p in me.polygons:
            r = self.rects[rid[p.index].value]
            for li in p.loop_indices:
                u, v = uv[li].uv
                uv[li].uv = ((r['x'] + u * r['w']) / S, 1 - (r['y'] + v * r['h']) / S)


# ------------------------------------------------------------------ parts
def _obj(name, bm):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); return o


def _new_bm():
    bm = bmesh.new(); return bm, bm.loops.layers.uv.new('UVMap'), bm.faces.layers.int.new('_rect')


def grid(name, fn, nu, nv, rect, closed=False, flip=False, bm=None):
    """A panel: fn(u, v) -> (x, y, z) for u, v in 0..1; quads nu x nv; closed: u wraps round (a ring)."""
    own = bm is None
    if own: bm, uvl, rl = _new_bm()
    else: uvl, rl = bm.loops.layers.uv['UVMap'], bm.faces.layers.int['_rect']
    cols = nu if closed else nu + 1
    V = [[bm.verts.new(fn(i / nu, j / nv)) for i in range(cols)] for j in range(nv + 1)]
    for j in range(nv):
        for i in range(nu):
            i1 = (i + 1) % cols if closed else i + 1
            q = [V[j][i], V[j][i1], V[j + 1][i1], V[j + 1][i]]
            uvs = [(i / nu, j / nv), ((i + 1) / nu, j / nv), ((i + 1) / nu, (j + 1) / nv), (i / nu, (j + 1) / nv)]
            if flip: q, uvs = q[::-1], uvs[::-1]
            f = bm.faces.new(q); f[rl] = rect['i']
            for l, uv in zip(f.loops, uvs): l[uvl].uv = uv
    return _obj(name, bm) if own else None


def tube(name, pts, radius, rect, sides=8, closed=False, flat=1.0, up=None):
    """A cord swept along pts (a list of points): u along it, v round it; flat < 1 squashes it (a flat braid), its
    broad side facing `up` (a fixed vector) or the path's normal. radius: metres, or a function of u, or of u and v
    (a sleeve and its folds)."""
    P = [Vector(p) for p in pts]; n = len(P)
    if closed: P = P + [P[0]]
    T = [(P[min(i + 1, len(P) - 1)] - P[max(i - 1, 0)]).normalized() for i in range(len(P))]
    U = []
    for i, t in enumerate(T):
        a = Vector(up) if up is not None else (U[-1] if U else (Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))))
        a = (a - t * a.dot(t)); a = a.normalized() if a.length > 1e-6 else Vector((1, 0, 0)); U.append(a)
    two = callable(radius) and radius.__code__.co_argcount - len(radius.__defaults__ or ()) == 2
    def fn(u, v):
        k = u * (len(P) - 1); i = min(int(k), len(P) - 2); f = k - i
        c = P[i].lerp(P[i + 1], f); t = T[i].lerp(T[i + 1], f).normalized(); a = U[i].lerp(U[i + 1], f).normalized(); b = t.cross(a)
        th = v * 2 * math.pi; r = (radius(u, v) if two else radius(u)) if callable(radius) else radius
        return c + a * (math.cos(th) * r) + b * (math.sin(th) * r * flat)
    o = grid(name, fn, len(P) - 1, sides, rect)
    _weld_ring(o)
    return o


def _weld_ring(o, d=1e-6):
    """Join the seam of a swept tube (its first and last rows round it lie on one another)."""
    bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=d); bm.to_mesh(o.data); bm.free()


def lathe(name, prof, rect, nu=32, flip=False):
    """A turned shape round the local z axis: prof = [(r, z), ...] from its top down; u round, v down the profile."""
    L = [0.0]
    for i in range(1, len(prof)): L.append(L[-1] + math.dist(prof[i], prof[i - 1]))
    tot = L[-1] or 1.0
    def fn(u, v):
        s = v * tot; i = max(0, min(len(prof) - 2, next((k for k in range(len(L) - 1) if L[k + 1] >= s), len(prof) - 2)))
        f = (s - L[i]) / max(1e-9, L[i + 1] - L[i]); r = prof[i][0] + (prof[i + 1][0] - prof[i][0]) * f; z = prof[i][1] + (prof[i + 1][1] - prof[i][1]) * f
        th = u * 2 * math.pi
        return (r * math.sin(th), -r * math.cos(th), z)   # (u 0 at his front, round to his left)
    o = grid(name, fn, nu, len(prof) - 1, rect, closed=True, flip=flip)
    return o


def thicken(o, t, offset=-1.0, even=True):
    """A sheet's thickness (applied after the atlas is packed: the rim takes its edge's colour). even: the same
    thickness at a crease (not where the sheet narrows to a point: there it shoots out)."""
    m = o.modifiers.new('T', 'SOLIDIFY'); m.thickness = t; m.offset = offset; m.use_even_offset = even; m.use_rim = True
    return o


def xform(o, M):
    o.data.transform(M); o.data.update(); return o


def orient(o, inside):
    """Faces turned to face away from inside(point) (a point inside the body under them)."""
    bm = bmesh.new(); bm.from_mesh(o.data)
    for f in bm.faces:
        c = f.calc_center_median()
        if f.normal.dot(c - Vector(inside(c))) < 0: f.normal_flip()
    bm.to_mesh(o.data); bm.free()


def smooth_normals(o, angle=None):
    """Smooth shading (a hard edge kept above angle, degrees: a plate's rim)."""
    for p in o.data.polygons: p.use_smooth = True
    if angle is not None:
        bpy.context.view_layer.objects.active = o; o.select_set(True)
        try: bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle))
        except Exception: pass
        o.select_set(False)


# ------------------------------------------------------------------ fitting to him
def surface_tree(body, keep=None, extra=()):
    """A BVH of his body (only the vertices keep marks, if given) and of extra objects, in his frame."""
    bm = bmesh.new(); bm.from_mesh(body.data); bm.verts.ensure_lookup_table()
    if keep is not None: bmesh.ops.delete(bm, geom=[f for f in bm.faces if not all(keep[v.index] for v in f.verts)], context='FACES')
    for e in extra:
        b2 = bmesh.new(); b2.from_mesh(e.data); b2.transform(e.matrix_world); me = bpy.data.meshes.new('_t'); b2.to_mesh(me); b2.free(); bm.from_mesh(me); bpy.data.meshes.remove(me)
    t = BVHTree.FromBMesh(bm); bm.free(); return t


def radius_at(tree, c, d, far=0.5):
    """How far from c along d the outermost surface of tree is (0 if none)."""
    o = Vector(c) + Vector(d).normalized() * far; h = tree.ray_cast(o, -Vector(d).normalized(), far)
    return far - h[3] if h[0] is not None else 0.0


# ------------------------------------------------------------------ finishing
def material(name, alb, nrm, rough, metal=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree
    bs = nt.nodes['Principled BSDF']; bs.inputs['Roughness'].default_value = rough; bs.inputs['Metallic'].default_value = metal
    def img(p, data):
        im = next((i for i in bpy.data.images if i.filepath == p), None) or bpy.data.images.load(p)
        if data: im.colorspace_settings.name = 'Non-Color'
        return im
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = img(alb, False); nt.links.new(t.outputs[0], bs.inputs['Base Color'])
    tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = img(nrm, True)
    nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(tn.outputs[0], nm.inputs['Color']); nt.links.new(nm.outputs[0], bs.inputs['Normal'])
    return m


def bake_parts(parts, atlas):
    """UVs to the atlas, modifiers applied, the _rect attribute dropped."""
    for o in parts:
        atlas.place_uvs(o)
        bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
        for m in list(o.modifiers): bpy.ops.object.modifier_apply(modifier=m.name)
        if '_rect' in o.data.attributes: o.data.attributes.remove(o.data.attributes['_rect'])
        for p in o.data.polygons: p.use_smooth = True   # (a flat face is four vertices of its own in the file)


def join(parts, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts: o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]; bpy.ops.object.join()
    o = parts[0]; o.name = o.data.name = name; return o


def weigh(o, fn, bones):
    """Vertex groups from fn(co) -> {bone: weight} (normalised here)."""
    G = {b: o.vertex_groups.get(b) or o.vertex_groups.new(name=b) for b in bones}
    for v in o.data.vertices:
        w = fn(v.co); tot = sum(w.values()) or 1.0
        for b, x in w.items():
            if x / tot > 1e-3: G[b].add([v.index], x / tot, 'REPLACE')


def weigh_from(o, src):
    """Vertex groups copied from the nearest surface of src (a weighted mesh): a data transfer."""
    for g in src.vertex_groups:
        if g.name not in o.vertex_groups: o.vertex_groups.new(name=g.name)
    m = o.modifiers.new('W', 'DATA_TRANSFER'); m.object = src; m.use_vert_data = True; m.data_types_verts = {'VGROUP_WEIGHTS'}
    m.vert_mapping = 'POLYINTERP_NEAREST'; m.layers_vgroup_select_src = 'ALL'; m.layers_vgroup_select_dst = 'NAME'
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.modifier_apply(modifier='W')


def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)
