"""
Veilspire beast framework: shared core (Author: Claude).

Turns a creature definition (creatures_g*.py) into one rigged, animated, vertex-coloured GLB
(public/assets/mobs/<id>.glb) plus EEVEE previews. A body plan module (quadruped.py, biped.py, winged.py,
ray.py, glider.py, serpent.py) owns the skeleton, the parametric body and the clips; this file owns everything
they share. Run it through build.py:

    blender -b -P tools/blender/beasts/build.py -- thornback_boar tanuki_bandit
    blender -b -P tools/blender/beasts/build.py -- --out <scratch dir> <id>     (trial build: no game files touched)
    blender -b -P tools/blender/beasts/build.py -- --sheet [ids]                (contact sheet of built previews)

ADDING A CREATURE (the exemplars thornback_boar (g1), tanuki_bandit (g3), prism_hawk, lantern_ray, spark_lemur and
sand_serpent (g5) are worked examples)
  1. Read its entry in assets_src/bestiary_spec.json: plan + shape pick the plan module and its SHAPES preset, colors
     become B.C['main' / 'belly' / 'accent' / 'detail'], height is the exported height, weapon (bipeds) adds the sword
     bone. Read the plan module's docstring: every definition key is listed there.
  2. In your creatures_gN.py: CREATURES['<id>'] = dict(...) holding only what differs from the plan's SHAPES preset:
     proportions (fractions of the height), head=dict(preset=<core.HEADS key>, size, pitch, eyes=dict(iris=...)),
     tail, gait / flight / swim / drift / slither, attack, colors=dict(extra named colours), mats=dict(Glow=dict(
     strength=...)), features=[fn(B, Q)] for horns / manes / spikes / crystals (horn(), strands(), crystal(), shell(),
     tube(), stud() below, placed with the plan's Rig Q and B.surface()), paint=fn(pc) for markings (PaintCtx below).
  3. Trial-build it to a scratch folder (--out), Read beast_<id>.png and beast_<id>_anim.png, iterate; then build it
     for real. The log must end with CHECK ... "problems": [] and should show no WARNING lines (loops that do not
     close, feet that slide, parts below the ground, a starved skin).
  Units: a definition's lengths are fractions of H; inside features / painters everything is authored metres (H =
  B.H = Q.H); finish() then scales the model uniformly so its rest pose is exactly the spec height.

CONVENTIONS
  Metres, Z up, the creature faces -Y (exported as +Z in glTF), feet on z=0. The creature's LEFT is +X.
  Symmetric things loop `for s in (1, -1)` with x multiplied by s; s=1 is the left side and its bones end in '_L'
  (side(s) returns 'L' / 'R').
  Bone axes: a bone roughly in the body's mid-plane (spine, neck, tail, legs) has local X = the creature's left,
  so P.rot(b, x=+) pitches it "nose down / leg back / neck forward / tail up"; P.rot(b, z=+) swings its tip to the
  creature's right. A bone pointing sideways (arms, wings) has local Z = up, so x=+ raises its tip and z=+ sweeps
  it back. P.rot2(base, x, y, z) poses base_L and mirrors onto base_R (y and z flip sign), so rot2 is symmetric.

MODELLING (numpy signed distance fields -> one continuous smooth skin, meshed by surface nets, decimated to budget)
  B = Beast(id, plan)                 build context; B.spec (spec entry), B.C (colours: main belly accent detail as
                                      linear RGB arrays, plus anything you add), B.lm (landmarks dict), B.meta
  B.bone(name, head, tail, parent, deform=True)          skeleton (<= 40 bones)
  SDF primitives, smooth-unioned in order (k = blend radius; bones = the bones they follow, several are split by
  distance, which gives smooth weights; tag = paint region):
    B.ball(c, r, bones, tag='skin', k=0.02)
    B.ellipsoid(c, (rx, ry, rz), bones, R=None, tag, k)    R: 3x3 rotation (see rot_x/rot_z/basis)
    B.limb(a, b, ra, rb, bones, tag, k, squash=(sx, sz))   tapered capsule; squash widens (sx) / deepens (sz) it
    B.chain(points, radii, bones, tag, k, squash)          consecutive limbs through points
    B.torus(c, R, r, axis, bones, tag, k)                  (eyelids, rings)
    B.slab(outline, thick, mid, zrange, bones, tag, k)     flat outlined body: manta disc, gliding membranes (Slab)
    B.box(c, half, bones, R=None, round=0.01, tag, k)
    B.carve(prim_kind, ..., k)  e.g. B.carve('ball', c, r, k=0.01)   smooth subtraction (mouth lines, sockets)
    B.detail(fn, tags=None)     sculpt-like displacement fn(P, N) -> metres outward: fur() bark() warts() scales()
                                feathers()
    B.surface(p, d, depth) / B.normal(p)   seat features on the skin built so far;  B.band(...) cloth rings
  A wide blend radius on prims that overlap many others near the ground bulges the skin through it: keep k small there.
  Accessory meshes (Part objects, merged into the one skinned mesh; material one of MATERIALS):
    B.add(part)  where part = tube(pts, radii) | ball_part(c, r) | blade(pts, widths, normal) | crystal(...) |
                 horn(base, dir, length, r0, bend_axis, bend, ...) | strands(roots, dirs, length, r0, ...) |
                 feather(...) | shell(...) (ears, leaves, petals) | sheet(...) (membranes) | stud(...) (spots) |
                 teeth_row(...) | cone_part(a, b, r0, r1) | Part(V, F);  part.rigid(bone) or part.follow(bones);
                 part.tag / .col;  grounded(part, H) lifts a claw / talon that would poke through the ground
    B.eye(c, r, look, iris, ...)       eyeball + iris / pupil / highlight + lids + socket (glow=True: glowing iris)
    make_tail(B, root, dir, length, r, kind, bones, parent, curl)   tail chain + skin ('whip': a smooth tube part)
  Heads: head(B, F, preset or dict, **overrides) builds skull, muzzle, jaw + mouth, nose / beak, eyes, brows, ears,
  cheeks, teeth from HEADS presets and returns landmarks (HEAD_BASE lists every parameter). Frame(origin, fwd, up)
  gives local coordinates (x = left, f = forward, u = up).
  Budgets: <= 40 bones, <= 6 materials, 12k triangles (40k for bosses): parts are kept whole and the skin gets the
  rest; a WARNING says when parts eat more than 45 % of it (use fewer strands / feathers / segments then).

COLOUR (per-vertex, linear RGB, exported as COLOR_0)
  B.painter(fn) with fn(pc): pc.fill(c), pc.put(c, w), pc.tag(name), pc.bone(name), pc.P, pc.N, pc.ao,
  pc.below(z0, z1) (z0 < z1: 1 under z0, 0 above z1), pc.up() / pc.down(), pc.near(c, r0, r1), pc.stripes(...),
  pc.spots(...), pc.noise(...), pc.along(pts) (0..1 along a polyline: tail rings). Parts with part.col keep it.
  The plan's base painter runs first, the definition's paint after it; AO and cavity darkening are applied last.
  B.skin_material('Glow', fn): skin triangles where fn(pc) > 0.5 use another material (glowing bands, crystal crust).
  Materials: 'Skin', 'Gloss' (claws, horns, beaks), 'Glow' / 'Crystal' (emissive: B.mats[...]['emit'] names the
  colour, 'strength' the intensity), 'Cloth', 'Metal' (metalness 0.85: real PBR in the game).

ANIMATION
  B.clip(name, seconds, fn, loop=True) with fn(P, t) posing a Poser P for normalised time t in [0, 1] (30 fps).
  Poser: P.rot(b, x, y, z), P.rot2(base, x, y, z), P.move(b, dx, dy, dz) (world metres), P.point / P.aim(b, ...),
  P.ik(upper, lower, target, pole), P.follow(chain, pts) (lay a chain along a curve), P.head(b) / P.tail(b) (posed
  world points), P.world(b) (4x4). Timing helpers: ease, ramp, pulse, wave, attack_curve, keyframes.
  Required clips: Idle, Walk, Attack (wind-up to 57 %, strike, recover to Idle), Hit (~0.4 s), Death (~1.2 s);
  optional Run. B.meta['walk_speed'] / ['walk_stride'] / ['run_speed'] are exported as scene extras
  (gltf.scene.userData.beast) and the game plays Walk / Run at the pace the mob really moves. finish() checks that
  loops close and that the feet listed in B.contacts do not slide while planted.

BUILD
  B.finish() -> meshes, skins, scales, animates, exports public/assets/mobs/<id>.glb, checks it (check_glb: triangles,
  materials, bones, clip names and lengths, COLOR_0, weapon_R) and renders assets_src/previews/beast_<id>.png (three-
  quarter, side, face close-up) and beast_<id>_anim.png (6 frames of Walk over 6 of Attack; B.cam sets the cameras).
"""
import json
import math
import os
import struct
import sys
import time

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
SPEC_PATH = os.path.join(ROOT, 'assets_src', 'bestiary_spec.json')
OUT_DIR = os.path.join(ROOT, 'public', 'assets', 'mobs')
PREVIEW_DIR = os.path.join(ROOT, 'assets_src', 'previews')
FPS = 30
MATERIALS = ('Skin', 'Gloss', 'Glow', 'Cloth', 'Metal', 'Crystal')  # the only material slots a beast may use (<= 6)
REQUIRED_CLIPS = ('Idle', 'Walk', 'Attack', 'Hit', 'Death')


def log(*a):
    print('[beast]', *a, flush=True)


def warn(*a):
    print('[beast] WARNING', *a, flush=True)


# ====================================================================== spec + colour
_SPEC = None


def spec(cid):
    """The creature's entry in assets_src/bestiary_spec.json (KeyError if it is not there)."""
    global _SPEC
    if _SPEC is None:
        with open(SPEC_PATH, encoding='utf-8') as f: _SPEC = {c['id']: c for c in json.load(f)['creatures']}
    return _SPEC[cid]


def rgb(h):
    """'#rrggbb' (sRGB) -> linear RGB numpy array. Vertex colours are stored linear, as glTF expects."""
    c = np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def mix(a, b, t):
    """Blend colour(s) a -> b by t (scalar or (N,) weights; a / b may be (3,) or (N, 3))."""
    t = np.asarray(t, float)
    if t.ndim == 1: t = t[:, None]
    return np.asarray(a) * (1 - t) + np.asarray(b) * t


def shade(c, k):
    """Darken (k < 1) or lighten (k > 1) a linear colour."""
    return np.clip(np.asarray(c) * k, 0, 1)


def sstep(e0, e1, x):
    t = np.clip((np.asarray(x, float) - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def side(s):
    return 'L' if s > 0 else 'R'


# ====================================================================== noise (vectorised, deterministic)
def _hash(ix, iy, iz, seed):
    h = (ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791) ^ (seed * 2654435761 + 1013904223)
    h = (h ^ (h >> 13)) * 1274126177
    h = h ^ (h >> 16)
    return (h & 0xffffff).astype(np.float64) / float(0xffffff)


def vnoise(P, freq=1.0, seed=0):
    """Smooth value noise in [-1, 1] at points P (N, 3)."""
    Q = np.asarray(P, float) * freq
    i = np.floor(Q).astype(np.int64); f = Q - i
    u = f * f * (3 - 2 * f)
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (u[:, 0] if dx else 1 - u[:, 0]) * (u[:, 1] if dy else 1 - u[:, 1]) * (u[:, 2] if dz else 1 - u[:, 2])
                out = out + w * _hash(i[:, 0] + dx, i[:, 1] + dy, i[:, 2] + dz, seed)
    return out * 2 - 1


def fbm(P, freq=1.0, octaves=4, seed=0, gain=0.5):
    """Fractal value noise, roughly in [-1, 1]."""
    out, amp, norm = 0, 1.0, 0
    for o in range(octaves):
        out = out + amp * vnoise(P, freq * 2 ** o, seed + o * 17); norm += amp; amp *= gain
    return out / norm


def voronoi(P, freq=1.0, seed=0, jitter=0.9):
    """Cellular noise: (F1, F2, cell id in [0, 1)) distances in cell units at points P (N, 3)."""
    Q = np.asarray(P, float) * freq
    i = np.floor(Q).astype(np.int64)
    f1 = np.full(len(Q), 9.0); f2 = np.full(len(Q), 9.0); cid = np.zeros(len(Q))
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                c = i + np.array([dx, dy, dz])
                fp = c + 0.5 + jitter * (np.stack([_hash(c[:, 0], c[:, 1], c[:, 2], seed + k) for k in range(3)], 1) - 0.5)
                d = np.linalg.norm(Q - fp, axis=1)
                h = _hash(c[:, 0], c[:, 1], c[:, 2], seed + 7)
                closer = d < f1
                f2 = np.where(closer, f1, np.minimum(f2, d)); cid = np.where(closer, h, cid); f1 = np.where(closer, d, f1)
    return f1, f2, cid


# ====================================================================== small vector helpers
def V(*a):
    return np.array(a[0] if len(a) == 1 else a, float)


def unit(v):
    v = np.asarray(v, float); n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.maximum(n, 1e-12)


def rot_x(deg):
    a = math.radians(deg); c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def rot_y(deg):
    a = math.radians(deg); c, s = math.cos(a), math.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def rot_z(deg):
    a = math.radians(deg); c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def rot_axis(axis, deg):
    """Rotation matrix about an arbitrary axis (right-hand rule)."""
    return np.array(Matrix.Rotation(math.radians(deg), 3, Vector(unit(axis))))


def basis(fwd, up=(0, 0, 1)):
    """3x3 whose columns are (left, fwd, up) for a frame looking along fwd: maps local (x, y, z) to world."""
    f = unit(fwd); u = np.asarray(up, float)
    u = unit(u - f * (u @ f)) if abs(u @ f) < 0.999 else unit(np.cross(f, [1, 0, 0]))
    left = np.cross(u, f)
    return np.stack([left, f, u], 1)


class Frame:
    """A local frame for placing features: F.p(x, f, u) -> world point, x = left, f = forward, u = up (metres).
    Frame(origin, fwd=(0, -1, 0), up=(0, 0, 1)); F.pitch(deg) tilts the forward axis up; F.yaw(deg) turns it left."""
    def __init__(self, origin, fwd=(0, -1, 0), up=(0, 0, 1)):
        self.o = np.asarray(origin, float); self.M = basis(fwd, up)

    @property
    def fwd(self): return self.M[:, 1]

    @property
    def up(self): return self.M[:, 2]

    @property
    def left(self): return self.M[:, 0]

    def p(self, x=0.0, f=0.0, u=0.0):
        return self.o + self.M @ np.array([x, f, u], float)

    def d(self, x=0.0, f=0.0, u=0.0):
        return unit(self.M @ np.array([x, f, u], float))

    def pitch(self, deg):
        R = rot_axis(self.left, deg); fr = Frame(self.o); fr.M = R @ self.M; return fr

    def yaw(self, deg):
        R = rot_axis(self.up, deg); fr = Frame(self.o); fr.M = R @ self.M; return fr

    def at(self, origin):
        fr = Frame(origin); fr.M = self.M.copy(); return fr


# ====================================================================== signed distance primitives
def _dot(a, b):
    return np.einsum('ij,ij->i', a, b)


def sd_round_cone(P, a, b, r1, r2):
    """Exact distance to a capsule tapering from radius r1 at a to r2 at b (Inigo Quilez)."""
    ba = b - a; l2 = ba @ ba; rr = r1 - r2; a2 = l2 - rr * rr
    if a2 <= 1e-10:  # one end swallows the other: just the bigger sphere
        return np.linalg.norm(P - (a if r1 >= r2 else b), axis=1) - max(r1, r2)
    il2 = 1.0 / l2
    pa = P - a; y = pa @ ba; z = y - l2
    xv = pa * l2 - np.outer(y, ba); x2 = _dot(xv, xv)
    y2 = y * y * l2; z2 = z * z * l2
    k = np.sign(rr) * rr * rr * x2
    d_end = np.sqrt(x2 + z2) * il2 - r2
    d_start = np.sqrt(x2 + y2) * il2 - r1
    d_mid = (np.sqrt(np.maximum(x2 * a2 * il2, 0)) + y * rr) * il2 - r1
    return np.where(np.sign(z) * a2 * z2 > k, d_end, np.where(np.sign(y) * a2 * y2 < k, d_start, d_mid))


class Prim:
    """One SDF primitive. bones: [(name)] it follows (several = split by distance to their segments);
    tag: paint region; k: smooth-union radius with everything before it; sub: carve instead of add."""
    def __init__(self, bones, tag='skin', k=0.02, sub=False):
        self.bones = [bones] if isinstance(bones, str) else list(bones or [])
        self.tag, self.k, self.sub = tag, float(k), sub

    def box(self):  # tight world AABB
        raise NotImplementedError

    def dist(self, P):
        raise NotImplementedError


class Ellipsoid(Prim):
    def __init__(self, c, radii, R=None, **kw):
        super().__init__(**kw)
        self.c = np.asarray(c, float); self.r = np.maximum(np.asarray(radii, float), 1e-4)
        self.R = np.eye(3) if R is None else np.asarray(R, float)

    def box(self):
        ext = np.sqrt(((self.R * self.r[None, :]) ** 2).sum(1))
        return self.c - ext, self.c + ext

    def dist(self, P):
        q = (P - self.c) @ self.R
        if abs(self.r.max() - self.r.min()) < 1e-6:
            return np.linalg.norm(q, axis=1) - self.r[0]
        k0 = np.linalg.norm(q / self.r, axis=1); k1 = np.linalg.norm(q / (self.r * self.r), axis=1)
        return k0 * (k0 - 1) / np.maximum(k1, 1e-9)


class Cone(Prim):
    """Tapered capsule a->b; squash=(sx, sz) scales the cross-section sideways (sx) and in the plane (sz)."""
    def __init__(self, a, b, ra, rb, squash=None, **kw):
        super().__init__(**kw)
        self.a = np.asarray(a, float); self.b = np.asarray(b, float); self.ra, self.rb = float(ra), float(rb)
        self.S = None
        if squash is not None and (abs(squash[0] - 1) > 1e-3 or abs(squash[1] - 1) > 1e-3):
            ax = unit(self.b - self.a)
            lat = np.array([1.0, 0, 0]) - ax * ax[0]
            if np.linalg.norm(lat) < 0.2: lat = np.array([0, 0, 1.0]) - ax * ax[2]
            lat = unit(lat); per = np.cross(ax, lat)
            Rf = np.stack([lat, ax, per], 1)
            self.S = (Rf, np.array([1 / squash[0], 1.0, 1 / squash[1]]), min(1.0, squash[0], squash[1]))
            self.sq = squash
        else:
            self.sq = (1, 1)

    def box(self):
        r = max(self.ra, self.rb) * max(1, *self.sq)
        return np.minimum(self.a, self.b) - r, np.maximum(self.a, self.b) + r

    def dist(self, P):
        if self.S is None: return sd_round_cone(P, self.a, self.b, self.ra, self.rb)
        Rf, sc, m = self.S
        Q = self.a + (((P - self.a) @ Rf) * sc) @ Rf.T
        return sd_round_cone(Q, self.a, self.b, self.ra, self.rb) * m


class Torus(Prim):
    def __init__(self, c, R, r, axis=(0, 0, 1), **kw):
        super().__init__(**kw)
        self.c = np.asarray(c, float); self.R, self.r = float(R), float(r); self.n = unit(axis)

    def box(self):
        e = self.R + self.r
        return self.c - e, self.c + e

    def dist(self, P):
        q = P - self.c; h = q @ self.n
        rad = np.linalg.norm(q - np.outer(h, self.n), axis=1) - self.R
        return np.sqrt(rad * rad + h * h) - self.r


class Box(Prim):
    def __init__(self, c, half, R=None, round=0.01, **kw):
        super().__init__(**kw)
        self.c = np.asarray(c, float); self.h = np.asarray(half, float); self.rd = float(round)
        self.R = np.eye(3) if R is None else np.asarray(R, float)

    def box(self):
        ext = np.abs(self.R) @ self.h
        return self.c - ext, self.c + ext

    def dist(self, P):
        q = np.abs((P - self.c) @ self.R) - (self.h - self.rd)
        return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0) - self.rd


def sd_polygon(Q, poly):
    """Signed distance (negative inside) from 2D points Q (n, 2) to a closed polygon poly (m, 2)."""
    Q = np.asarray(Q, float); v = np.asarray(poly, float)
    d = np.full(len(Q), 1e9); inside = np.zeros(len(Q), bool)
    for i in range(len(v)):
        a, b = v[i], v[(i + 1) % len(v)]
        e = b - a; w = Q - a
        t = np.clip((w @ e) / max(e @ e, 1e-12), 0, 1)
        d = np.minimum(d, np.linalg.norm(w - np.outer(t, e), axis=1))
        c1 = (Q[:, 1] >= a[1]) != (Q[:, 1] >= b[1])
        xint = a[0] + (Q[:, 1] - a[1]) * e[0] / np.where(abs(e[1]) < 1e-12, 1e-12, e[1])
        inside ^= c1 & (Q[:, 0] < xint)
    return np.where(inside, -d, d)


class Slab(Prim):
    """A flat body with an outline in the XY plane (manta disc, fins, frill hoods, wing plates): thick(P) gives the
    half thickness and mid(P) the height of the mid-surface at each point (both (n,) arrays in metres). The field is
    a rounded intersection of the outline prism with the thickness shell: exact enough near the surface for
    meshing as long as the thickness changes slowly."""
    def __init__(self, outline, thick, mid, zrange, round_=0.01, **kw):
        super().__init__(**kw)
        self.poly = np.asarray(outline, float); self.thick, self.mid = thick, mid
        self.zr = zrange; self.rd = float(round_)

    def box(self):
        mn = self.poly.min(0); mx = self.poly.max(0)
        return np.array([mn[0], mn[1], self.zr[0]]), np.array([mx[0], mx[1], self.zr[1]])

    def dist(self, P):
        d2 = sd_polygon(P[:, :2], self.poly)
        dz = np.abs(P[:, 2] - self.mid(P)) - self.thick(P)
        return smax(d2 + self.rd, dz, self.rd * 2) - self.rd


def smin(a, b, k):
    if k <= 1e-6: return np.minimum(a, b)
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


class Shape:
    """The ordered list of SDF operations that make the body skin."""
    def __init__(self):
        self.ops = []

    def add(self, prim):
        self.ops.append(prim); return prim

    def bounds(self):
        mn = np.full(3, 1e9); mx = np.full(3, -1e9)
        for p in self.ops:
            if p.sub: continue
            a, b = p.box(); mn = np.minimum(mn, a); mx = np.maximum(mx, b)
        return mn, mx

    def eval(self, P, pad=0.0):
        """Field value at points P (N, 3); primitives only touch points inside their padded boxes."""
        d = np.full(len(P), 1.0)
        for p in self.ops:
            a, b = p.box(); m = p.k + pad
            sel = np.all((P >= a - m) & (P <= b + m), axis=1)
            if not sel.any(): continue
            di = p.dist(P[sel])
            d[sel] = smax(d[sel], -di, p.k) if p.sub else smin(d[sel], di, p.k)
        return d

    def grid(self, h):
        """Evaluate on a regular grid: returns (field (nx, ny, nz) float32, origin). The grid is mirror-symmetric
        about x = 0 (samples at multiples of h), so a symmetric shape gives a symmetric mesh."""
        mn, mx = self.bounds()
        mn = mn - 4 * h; mx = mx + 4 * h
        m = int(np.ceil(max(abs(mn[0]), abs(mx[0])) / h))
        mn[0], mx[0] = -m * h, m * h
        n = np.ceil((mx - mn) / h - 1e-6).astype(int) + 1
        F = np.ones(tuple(n), np.float32)
        for p in self.ops:
            a, b = p.box(); m = p.k + 3 * h
            i0 = np.clip(np.floor((a - m - mn) / h).astype(int), 0, n - 1)
            i1 = np.clip(np.ceil((b + m - mn) / h).astype(int) + 1, 1, n)
            xs = [mn[ax] + h * np.arange(i0[ax], i1[ax]) for ax in range(3)]
            G = np.stack(np.meshgrid(*xs, indexing='ij'), -1).reshape(-1, 3)
            di = p.dist(G).reshape(tuple(i1 - i0)).astype(np.float32)
            sl = tuple(slice(i0[ax], i1[ax]) for ax in range(3))
            F[sl] = smax(F[sl], -di, p.k) if p.sub else smin(F[sl], di, p.k)
        return F, mn

    def adds(self):
        return [p for p in self.ops if not p.sub]

    def membership(self, P, h):
        """Soft ownership of each point by each additive primitive: (N, nprims), rows sum to 1.
        A point on a blend between two primitives is shared between them, which is what makes joints bend smoothly."""
        prims = self.adds()
        D = np.stack([p.dist(P) for p in prims])
        tau = np.array([max(0.35 * p.k, 0.8 * h) for p in prims])[:, None]
        W = np.exp(-(D - D.min(0)) / tau)
        return (W / W.sum(0)).T


def surface_nets(F, origin, h):
    """Naive surface nets over a field grid: (verts (V, 3), quads (Q, 4)) with outward winding."""
    ins = F < 0
    nx, ny, nz = F.shape
    cs = np.zeros((nx - 1, ny - 1, nz - 1), np.int8)
    for i in (0, 1):
        for j in (0, 1):
            for k in (0, 1):
                cs += ins[i:nx - 1 + i, j:ny - 1 + j, k:nz - 1 + k]
    act = (cs > 0) & (cs < 8)
    idx = -np.ones(act.shape, np.int64); nv = int(act.sum()); idx[act] = np.arange(nv)
    acc = np.zeros((nv, 3)); cnt = np.zeros(nv)
    quads = []
    shp = np.array(act.shape)
    for a in range(3):
        b, c = (a + 1) % 3, (a + 2) % 3
        s0 = [slice(None)] * 3; s1 = [slice(None)] * 3; s0[a] = slice(0, -1); s1[a] = slice(1, None)
        f0 = F[tuple(s0)]; f1 = F[tuple(s1)]
        I = np.nonzero((f0 < 0) != (f1 < 0))
        v0 = f0[I].astype(float); v1 = f1[I].astype(float)
        t = v0 / (v0 - v1)
        pos = np.stack(I, 1).astype(float); pos[:, a] += t
        pos = origin + pos * h
        cells = []
        for db, dc in ((-1, -1), (0, -1), (0, 0), (-1, 0)):
            ci = [None, None, None]; ci[a] = I[a]; ci[b] = I[b] + db; ci[c] = I[c] + dc
            ok = (ci[b] >= 0) & (ci[b] < shp[b]) & (ci[c] >= 0) & (ci[c] < shp[c]) & (ci[a] < shp[a])
            vi = np.full(len(t), -1, np.int64)
            vi[ok] = idx[ci[0][ok], ci[1][ok], ci[2][ok]]
            ok &= vi >= 0
            np.add.at(acc, vi[ok], pos[ok]); np.add.at(cnt, vi[ok], 1)
            cells.append((vi, ok))
        allok = cells[0][1] & cells[1][1] & cells[2][1] & cells[3][1]
        q = np.stack([cv[0] for cv in cells], 1)[allok]
        flip = v0[allok] >= 0  # lower end outside: the surface faces -a, so reverse the winding
        q[flip] = q[flip][:, ::-1]
        quads.append(q)
    verts = acc / np.maximum(cnt, 1)[:, None]
    return verts, np.concatenate(quads)


def grad(shape, P, e):
    g = np.zeros_like(P)
    for ax in range(3):
        d = np.zeros(3); d[ax] = e
        g[:, ax] = (shape.eval(P + d, pad=e) - shape.eval(P - d, pad=e)) / (2 * e)
    return g


def project(shape, P, h, iters=2):
    """Newton steps onto the zero level set. A distance field's gradient has length ~1, but it vanishes on medial
    ridges (the middle of thin slabs, carved slits): the step is limited to 1.5 grid cells there, so a vertex can never
    be flung away from the surface."""
    for _ in range(iters):
        d = shape.eval(P, pad=h); g = grad(shape, P, h * 0.5)
        step = (d / np.maximum((g * g).sum(1), 0.25))[:, None] * g
        ln = np.linalg.norm(step, axis=1)
        step *= np.minimum(1.0, 1.5 * h / np.maximum(ln, 1e-12))[:, None]
        P = P - step
    return P


def mesh_edges(faces_q):
    """Unique undirected edges of a quad / tri array (list of equal-length index rows)."""
    E = np.concatenate([np.stack([faces_q[:, i], faces_q[:, (i + 1) % faces_q.shape[1]]], 1) for i in range(faces_q.shape[1])])
    E = np.sort(E, 1)
    return np.unique(E, axis=0)


def laplacian(X, E, n, lam=0.5, iters=1):
    """Move each row toward the mean of its edge neighbours."""
    for _ in range(iters):
        acc = np.zeros_like(X); cnt = np.zeros(n)
        np.add.at(acc, E[:, 0], X[E[:, 1]]); np.add.at(acc, E[:, 1], X[E[:, 0]])
        np.add.at(cnt, E[:, 0], 1); np.add.at(cnt, E[:, 1], 1)
        avg = acc / np.maximum(cnt, 1).reshape((-1,) + (1,) * (X.ndim - 1))
        X = X + lam * (avg - X)
    return X


# ====================================================================== accessory meshes
class Part:
    """An accessory mesh (eye, horn, tusk, strands, clothing...) merged into the beast's single skinned mesh.
    V (n, 3), F list of index tuples, mat one of MATERIALS, tag = paint region (painters colour it unless col is
    given), col = fixed linear colour (3,) or (n, 3). Skinning: .rigid(bone), .follow(bones) (smooth split by
    distance to those bones' segments) or neither (nearest deform bone). vtags: optional {tag: (n,) weights}
    for parts with several paint regions (see shell())."""
    def __init__(self, V, F, mat='Skin', tag='skin', col=None, smooth=True):
        self.V = np.asarray(V, float).reshape(-1, 3); self.F = [tuple(int(i) for i in f) for f in F]
        self.mat, self.tag, self.smooth = mat, tag, smooth
        self.col = None if col is None else np.broadcast_to(np.asarray(col, float), self.V.shape).copy()
        self.bone = None; self.bones = None; self.falloff = 4.0; self.vtags = None
        self.ao = True  # False: keep the colour free of ambient occlusion (eyes, highlights)

    def rigid(self, bone):
        self.bone = bone; return self

    def follow(self, bones, falloff=4.0):
        self.bones = list(bones); self.falloff = falloff; return self

    def paint(self, col):
        self.col = np.broadcast_to(np.asarray(col, float), self.V.shape).copy(); return self

    def tris(self):
        return sum(len(f) - 2 for f in self.F)

    def _copy(self, V, F):
        # the colour only carries over when the vertex count does (merge_parts sets the merged colours itself)
        keep = self.col is not None and len(self.col) == len(np.asarray(V).reshape(-1, 3))
        p = Part(V, F, self.mat, self.tag, self.col if keep else None, self.smooth)
        p.bone, p.bones, p.falloff, p.ao = self.bone, self.bones, self.falloff, self.ao
        p.vtags = None if self.vtags is None else {k: v.copy() for k, v in self.vtags.items()}
        return p

    def mirrored(self):
        """Mirror across the mid-plane (x -> -x) with _L / _R bone names swapped."""
        def sw(n):
            if n and n[-2:] in ('_L', '_R'): return n[:-2] + ('_R' if n.endswith('_L') else '_L')
            return n
        p = self._copy(self.V * [-1, 1, 1], [f[::-1] for f in self.F])
        p.bone = sw(self.bone); p.bones = [sw(b) for b in self.bones] if self.bones else None
        return p

    def transformed(self, M, t=(0, 0, 0)):
        return self._copy(self.V @ np.asarray(M, float).T + np.asarray(t, float), self.F)


def merge_parts(parts):
    """Concatenate parts that share material / tag / skinning into one Part."""
    parts = [p for p in parts if p is not None]
    if not parts: return None
    V, F, C = [], [], []
    o = 0
    tags = {}
    for p in parts:
        V.append(p.V); F += [tuple(i + o for i in f) for f in p.F]
        C.append(p.col if p.col is not None else np.full(p.V.shape, np.nan))
        if p.vtags:
            for k, w in p.vtags.items():
                tags.setdefault(k, []).append((o, w))
        o += len(p.V)
    q = parts[0]._copy(np.concatenate(V), F)
    col = np.concatenate(C)
    q.col = None if np.isnan(col).all() else col
    if tags:
        q.vtags = {}
        for k, lst in tags.items():
            w = np.zeros(o)
            for off, ww in lst: w[off:off + len(ww)] = ww
            q.vtags[k] = w
    return q


def _frames(pts, up=None):
    """Rotation-minimising frames (T, N, B) along a polyline; N starts as close to `up` as possible."""
    pts = np.asarray(pts, float); n = len(pts)
    T = np.zeros_like(pts)
    T[1:-1] = pts[2:] - pts[:-2]; T[0] = pts[1] - pts[0]; T[-1] = pts[-1] - pts[-2]
    T = unit(T)
    u = np.array(up if up is not None else (0, 0, 1), float)
    if abs(u @ T[0]) > 0.95: u = np.array([1.0, 0, 0]) if abs(T[0][0]) < 0.9 else np.array([0, 1.0, 0])
    N = np.zeros_like(pts); N[0] = unit(u - T[0] * (u @ T[0]))
    for i in range(1, n):
        v = N[i - 1] - T[i] * (N[i - 1] @ T[i])
        N[i] = unit(v) if np.linalg.norm(v) > 1e-9 else N[i - 1]
    Bn = np.cross(T, N)
    return T, N, Bn


def tube(pts, radii, sides=8, cap0=True, cap1=True, up=None, mat='Skin', tag='skin', col=None, smooth=True, twist=0.0):
    """Sweep a (possibly elliptical) cross-section along pts. radii: (n,) or (n, 2) = (along N, along B) where
    N starts toward `up`. A zero radius at an end makes a pointed tip. twist: degrees of roll along the length."""
    pts = np.asarray(pts, float); r = np.asarray(radii, float)
    if r.ndim == 1: r = np.stack([r, r], 1)
    T, N, Bn = _frames(pts, up)
    V, F, rings = [], [], []
    for i, p in enumerate(pts):
        if r[i].max() < 1e-6:
            rings.append([len(V)]); V.append(p); continue
        ring = []
        tw = math.radians(twist) * i / max(1, len(pts) - 1)
        for k in range(sides):
            a = 2 * math.pi * k / sides + tw
            ring.append(len(V)); V.append(p + N[i] * r[i, 0] * math.cos(a) + Bn[i] * r[i, 1] * math.sin(a))
        rings.append(ring)
    for i in range(len(rings) - 1):
        A, Bb = rings[i], rings[i + 1]
        if len(A) == 1 and len(Bb) == 1: continue
        if len(A) == 1:
            F += [(A[0], Bb[(k + 1) % sides], Bb[k]) for k in range(sides)]
        elif len(Bb) == 1:
            F += [(A[k], A[(k + 1) % sides], Bb[0]) for k in range(sides)]
        else:
            F += [(A[k], A[(k + 1) % sides], Bb[(k + 1) % sides], Bb[k]) for k in range(sides)]
    if cap0 and len(rings[0]) > 1: F.append(tuple(rings[0][::-1]))
    if cap1 and len(rings[-1]) > 1: F.append(tuple(rings[-1]))
    return Part(V, F, mat, tag, col, smooth)


def ball_part(c, r, seg=12, rings=8, scale=(1, 1, 1), R=None, mat='Skin', tag='skin', col=None, smooth=True):
    """UV sphere (optionally scaled, then rotated by R) as a Part."""
    V = [(0, 0, 1)]
    for i in range(1, rings):
        th = math.pi * i / rings
        for k in range(seg):
            ph = 2 * math.pi * k / seg
            V.append((math.sin(th) * math.cos(ph), math.sin(th) * math.sin(ph), math.cos(th)))
    V.append((0, 0, -1))
    V = np.array(V) * r * np.asarray(scale, float)
    if R is not None: V = V @ np.asarray(R, float).T
    V = V + np.asarray(c, float)
    F = [(0, 1 + k, 1 + (k + 1) % seg) for k in range(seg)]
    for i in range(rings - 2):
        a, b = 1 + i * seg, 1 + (i + 1) * seg
        F += [(a + k, b + k, b + (k + 1) % seg, a + (k + 1) % seg) for k in range(seg)]
    last = len(V) - 1; a = 1 + (rings - 2) * seg
    F += [(a + (k + 1) % seg, a + k, last) for k in range(seg)]
    return Part(V, F, mat, tag, col, smooth)


def grounded(part, H, floor=0.002):
    """Lift an accessory part (a claw, a talon, a hoof tip) that would poke through the ground plane back onto it
    (floor: fraction of H it keeps above z = 0). Returns the part."""
    lo = part.V[:, 2].min()
    if lo < floor * H: part.V[:, 2] += floor * H - lo
    return part


def cone_part(a, b, r0, r1, sides=8, **kw):
    return tube([a, b], [r0, r1], sides, **kw)


def crystal(base, direction, length, r, sides=6, tip=0.35, mat='Crystal', tag='crystal', col=None):
    """A faceted crystal: a prism with a pointed tip (flat shaded)."""
    d = unit(direction); base = np.asarray(base, float)
    pts = [base - d * r * 0.3, base + d * length * (1 - tip), base + d * length]
    return tube(pts, [r * 0.8, r, 0.0], sides, mat=mat, tag=tag, col=col, smooth=False)


def curve(base, direction, length, n=8, bend_axis=None, bend=0.0, gravity=0.0, twist_axis=None, twist=0.0):
    """Points of a curving path from base along `direction`: turns `bend` degrees in total about `bend_axis`
    (plus `twist` degrees about twist_axis, for spirals) and droops toward -Z by up to `gravity` degrees."""
    p = np.asarray(base, float).copy(); d = unit(direction); pts = [p.copy()]
    seg = length / (n - 1)
    for i in range(n - 1):
        if bend and bend_axis is not None: d = rot_axis(bend_axis, bend / (n - 1)) @ d
        if twist and twist_axis is not None: d = rot_axis(twist_axis, twist / (n - 1)) @ d
        if gravity:
            ax = np.cross(d, [0, 0, -1.0])
            if np.linalg.norm(ax) > 1e-6: d = rot_axis(ax, gravity / (n - 1)) @ d
        p = p + d * seg; pts.append(p.copy())
    return np.array(pts)


def horn(base, direction, length, r0, bend_axis=None, bend=0.0, ridges=0, n=10, sides=10, tip=0.08,
         mat='Gloss', tag='horn', col=None, gravity=0.0, twist_axis=None, twist=0.0, flat=1.0):
    """Tapered curving horn / tusk / claw / antler tine / spike. ridges > 0 adds growth rings; flat < 1
    flattens the section (blade-like tusks)."""
    pts = curve(base, direction, length, n, bend_axis, bend, gravity, twist_axis, twist)
    t = np.linspace(0, 1, n)
    rad = r0 * ((1 - t) ** 0.85 * (1 - tip) + tip * (1 - t))
    if ridges: rad = rad * (1 + 0.1 * np.maximum(0, np.sin(t * ridges * 2 * math.pi)) * (1 - t))
    rad[-1] = 0.0
    up = bend_axis if bend_axis is not None else None
    return tube(pts, np.stack([rad, rad * flat], 1), sides, mat=mat, tag=tag, col=col, up=up)


def strands(roots, dirs, length, r0, n=5, sides=3, gravity=0.0, curl_axis=None, curl=0.0, mat='Skin', tag='fur',
            col=None, seed=0, jitter=0.2):
    """A tuft / mane / bristle ridge: one tapered strand per root (roots (k, 3), dirs (k, 3) or one vector),
    each randomly varied by `jitter`; returns one merged Part."""
    rng = np.random.default_rng(seed)
    roots = np.asarray(roots, float).reshape(-1, 3)
    dirs = np.broadcast_to(np.asarray(dirs, float), roots.shape)
    L = np.broadcast_to(np.asarray(length, float), (len(roots),))
    R0 = np.broadcast_to(np.asarray(r0, float), (len(roots),))
    out = []
    for i, (p, d) in enumerate(zip(roots, dirs)):
        dd = unit(np.asarray(d) + rng.normal(0, jitter * 0.5, 3))
        ln = L[i] * (1 + rng.uniform(-jitter, jitter))
        pts = curve(p, dd, ln, n, curl_axis, curl * (1 + rng.uniform(-jitter, jitter)), gravity)
        t = np.linspace(0, 1, n)
        out.append(tube(pts, R0[i] * (1 - t) ** 0.9, sides, cap0=False, mat=mat, tag=tag, col=col))
    return merge_parts(out)


def shell(base, direction, normal, length, width, cup=0.3, thick=0.25, n=7, m=5, curl=0.0, mat='Skin', tag='ear',
          inner_tag='ear_inner', pointed=1.0):
    """A closed leaf / ear / fin / petal shell: `length` along `direction`, its opening facing `normal`, cupped
    by `cup` (fraction of the half-width), `thick` (fraction of the half-width, thinner toward the tip).
    curl bends it back along its length (degrees). pointed: 1 = pointed tip, 0 = rounded (hare ear).
    The opening side is tagged inner_tag and the back `tag` (part.vtags)."""
    d = unit(direction); nrm = np.asarray(normal, float)
    nn = unit(nrm - d * (nrm @ d)); w = np.cross(nn, d)
    base = np.asarray(base, float)
    V, isfront = [], []
    pos = base.copy(); dd = d.copy(); n2 = nn.copy()
    for i in range(n):
        u = i / (n - 1)
        if i:
            a = math.radians(curl) / (n - 1)
            dd = unit(dd * math.cos(a) - n2 * math.sin(a)); n2 = unit(np.cross(dd, w))
            pos = pos + dd * length / (n - 1)
        taper = (1 - u ** (1.6 + 1.4 * pointed)) ** (0.5 + 0.4 * pointed)
        wid = width * (0.8 + 0.2 * math.sin(math.pi * u)) * taper + 1e-4
        th = width * thick * (1 - 0.75 * u) + 1e-4
        for j in range(m):
            v = -1 + 2 * j / (m - 1)
            bulge = max(0.15, (1 - v * v) ** 0.5)
            p = pos + w * v * wid - n2 * cup * wid * (1 - v * v)
            V.append(p + n2 * th * 0.5 * bulge); isfront.append(1.0)
            V.append(p - n2 * th * 0.5 * bulge); isfront.append(0.0)
    def vid(i, j, b): return (i * m + j) * 2 + b
    F = []
    for i in range(n - 1):
        for j in range(m - 1):
            F.append((vid(i, j, 0), vid(i + 1, j, 0), vid(i + 1, j + 1, 0), vid(i, j + 1, 0)))
            F.append((vid(i, j, 1), vid(i, j + 1, 1), vid(i + 1, j + 1, 1), vid(i + 1, j, 1)))
        F.append((vid(i, 0, 1), vid(i + 1, 0, 1), vid(i + 1, 0, 0), vid(i, 0, 0)))
        F.append((vid(i, m - 1, 0), vid(i + 1, m - 1, 0), vid(i + 1, m - 1, 1), vid(i, m - 1, 1)))
    F.append(tuple(vid(0, j, 0) for j in range(m)) + tuple(vid(0, j, 1) for j in range(m))[::-1])
    F.append(tuple(vid(n - 1, j, 0) for j in range(m))[::-1] + tuple(vid(n - 1, j, 1) for j in range(m)))
    p = Part(V, F, mat, tag)
    fr = np.array(isfront)
    p.vtags = {inner_tag: fr, tag: 1 - fr}
    return p


def teeth_row(pts, length, r, down=(0, 0, -1), n=None, mat='Gloss', tag='teeth', col=None, sides=5):
    """A row of small conical teeth along the polyline pts, pointing `down` (world). length / r: per tooth."""
    pts = np.asarray(pts, float)
    if n is not None and n != len(pts):
        t = np.linspace(0, 1, n); s = np.linspace(0, 1, len(pts))
        pts = np.stack([np.interp(t, s, pts[:, k]) for k in range(3)], 1)
    L = np.broadcast_to(np.asarray(length, float), (len(pts),))
    dn = unit(down)
    return merge_parts([cone_part(p - dn * r * 0.8, p + dn * L[i], r, 0.0, sides, mat=mat, tag=tag, col=col)
                        for i, p in enumerate(pts)])


def blade(pts, widths, normal, thick=0.15, sides=6, mat='Skin', tag='skin', col=None, smooth=True):
    """A flat tapered strip along the polyline pts (feathers, leaves, cloth tails, fins, frill ribs): `widths` (n,)
    full width across it, lying in the plane whose normal is `normal` (world), `thick` = thickness / width."""
    w = np.asarray(widths, float)
    return tube(pts, np.stack([w * thick * 0.5, w * 0.5], 1), sides, up=normal, mat=mat, tag=tag, col=col, smooth=smooth)


def feather(base, direction, length, width, normal, bend=0.0, n=6, tip=0.35, mat='Skin', tag='feather', col=None,
            thick=0.12, rachis=None):
    """One flight / covert / tail feather: a quill-narrow base, widest past the middle, a rounded (tip ~0.5) or
    pointed (tip ~0.15) end, bent by `bend` degrees about the normal (sweeps it back along the wing)."""
    d = unit(direction); nrm = unit(np.asarray(normal, float) - d * (np.asarray(normal, float) @ d))
    pts = curve(base, d, length, n, bend_axis=nrm, bend=bend)
    t = np.linspace(0, 1, n)
    prof = np.sin(np.pi * np.clip(t * 0.62 + 0.12, 0, 1)) ** 0.7 * (1 - (1 - tip) * t ** 3)
    prof[0] = 0.18; prof[-1] = max(prof[-1] * 0.5, 0.02)
    return blade(pts, width * prof, nrm, thick, 4, mat=mat, tag=tag, col=col)


def sheet(A, B_, rows=6, thick=0.01, sag=0.0, sag_dir=None, mat='Skin', tag='membrane', under_tag=None, col=None):
    """A thin closed surface spanning two polylines with the same number of points (A = leading edge, e.g. along the
    arm bones, B_ = trailing edge, e.g. finger tip -> ankle): `rows` rows between them, pushed along sag_dir by
    sag * sin(pi v) (billow / catenary sag), `thick` metres thick. vtags: tag on the side sag_dir points away from,
    under_tag (default tag) on the other side."""
    A = np.asarray(A, float); Bb = np.asarray(B_, float); m = len(A)
    G = []
    for i in range(rows + 1):
        v = i / rows
        row = A * (1 - v) + Bb * v
        if sag and sag_dir is not None: row = row + np.asarray(sag_dir, float) * sag * math.sin(math.pi * v)
        G.append(row)
    G = np.array(G)  # (rows + 1, m, 3)
    du = np.gradient(G, axis=1); dv = np.gradient(G, axis=0)
    Nn = unit(np.cross(du, dv))
    if sag_dir is not None and (Nn.reshape(-1, 3) @ np.asarray(sag_dir, float)).mean() > 0: Nn = -Nn
    top = G + Nn * thick * 0.5; bot = G - Nn * thick * 0.5
    n1 = (rows + 1) * m
    V = np.concatenate([top.reshape(-1, 3), bot.reshape(-1, 3)])
    def vi(layer, i, j): return layer * n1 + i * m + j
    F = []
    for i in range(rows):
        for j in range(m - 1):
            F.append((vi(0, i, j), vi(0, i, j + 1), vi(0, i + 1, j + 1), vi(0, i + 1, j)))
            F.append((vi(1, i, j), vi(1, i + 1, j), vi(1, i + 1, j + 1), vi(1, i, j + 1)))
    for i in range(rows):  # the two side edges
        F.append((vi(0, i, 0), vi(0, i + 1, 0), vi(1, i + 1, 0), vi(1, i, 0)))
        F.append((vi(0, i, m - 1), vi(1, i, m - 1), vi(1, i + 1, m - 1), vi(0, i + 1, m - 1)))
    for j in range(m - 1):  # leading and trailing edges
        F.append((vi(0, 0, j), vi(1, 0, j), vi(1, 0, j + 1), vi(0, 0, j + 1)))
        F.append((vi(0, rows, j), vi(0, rows, j + 1), vi(1, rows, j + 1), vi(1, rows, j)))
    p = Part(V, F, mat, tag, col)
    fr = np.concatenate([np.ones(n1), np.zeros(n1)])
    p.vtags = {tag: fr, (under_tag or tag): 1 - fr} if under_tag else None
    p.grid = G; p.normals = Nn
    return p


def stud(c, n, r, h=0.35, seg=10, mat='Glow', tag='spot', col=None):
    """A flat dome (glowing spot, scute, wart, rivet) of radius r sitting on a surface point c with normal n."""
    n = unit(n); f = unit(np.cross(n, [0.0, 0, 1])) if abs(n[2]) < 0.95 else np.array([0, 1.0, 0])
    return ball_part(c, r, seg, 4, scale=(1, 1, h), R=basis(f, n), mat=mat, tag=tag, col=col)


# ====================================================================== surface detail (displacement functions)
# Each returns fn(P, N) -> (n,) metres to push each vertex out along its normal. Hand them to B.detail(fn, tags).
def fur(amount=0.006, freq=30.0, seed=1, flow=None, clump=0.7):
    """Fur clumps. amount: metres of relief; freq: clumps per metre; flow: world direction the fur lies along
    (stretches the clumps that way, e.g. (0, 1, -0.4) = backward and down); clump: 0 soft noise .. 1 distinct tufts."""
    def fn(P, N):
        Q = np.asarray(P, float)
        if flow is not None:
            d = unit(flow); Q = Q - 0.65 * np.outer(Q @ d, d)
        f1, f2, _ = voronoi(Q, freq, seed)
        tuft = (1 - sstep(0.0, 0.8, f1)) * sstep(0.0, 0.15, f2 - f1)
        return amount * (clump * (tuft - 0.3) + (1 - clump) * fbm(Q, freq * 0.7, 2, seed + 3) + 0.25 * fbm(Q, freq * 2.3, 1, seed + 9))
    return fn


def bark(amount=0.01, freq=12.0, axis=(0, 0, 1), seed=2):
    """Bark / horn / hide ridges: long ridged grooves running along `axis`."""
    def fn(P, N):
        a = unit(axis); Q = np.asarray(P, float) - 0.85 * np.outer(P @ a, a)
        r = 1 - np.abs(fbm(Q, freq, 3, seed))
        return amount * (r ** 3 - 0.3)
    return fn


def warts(amount=0.006, freq=25.0, size=0.45, seed=3):
    """Round bumps (toad warts, knobbly hide)."""
    def fn(P, N):
        f1, _, cid = voronoi(P, freq, seed)
        return amount * (1 - sstep(0, size, f1)) ** 2 * (0.5 + cid)
    return fn


def scales(amount=0.004, freq=30.0, seed=4, flow=None):
    """Domed scales / plates with grooves between them; flow elongates them along a direction."""
    def fn(P, N):
        Q = np.asarray(P, float)
        if flow is not None:
            d = unit(flow); Q = Q - 0.4 * np.outer(Q @ d, d)
        f1, f2, _ = voronoi(Q, freq, seed, jitter=0.6)
        groove = sstep(0.0, 0.12, f2 - f1)
        return amount * (0.6 * (1 - sstep(0.0, 0.7, f1)) * groove - 0.4 * (1 - groove))
    return fn


def feathers(amount=0.004, freq=22.0, flow=(0, 1, 0), seed=5):
    """Rows of overlapping feathers lying along flow (a sawtooth along flow, broken into cells across it)."""
    def fn(P, N):
        d = unit(flow); P = np.asarray(P, float)
        f1, f2, cid = voronoi(P - 0.6 * np.outer(P @ d, d), freq, seed)
        u = (P @ d) * freq + cid * 0.7
        return amount * ((u - np.floor(u)) - 0.5) * sstep(0, 0.1, f2 - f1)
    return fn


# ====================================================================== painting
class PaintCtx:
    """What a painter fn(pc) sees, for every vertex of the beast (body skin and accessory parts together), in the
    authored frame (before the final uniform scale). Build a weight (n,) and blend a colour in with pc.put(c, w).

      pc.P, pc.N          positions / normals (n, 3); pc.Ps = P with |x| (use it for symmetric markings)
      pc.col              (n, 3) linear RGB, starts as C['main'];  pc.C colours, pc.lm landmarks, pc.H height
      pc.put(c, w=1)      blend colour c ((3,) or (n, 3)) in with weight w (scalar or (n,));  pc.fill(c)
      pc.tag(*names)      paint-region weight of prims / parts with these tags (soft across SDF blends)
      pc.bone(*names)     skin weight of these bones
      pc.up(lo, hi)       1 where the surface faces up (normal z from lo -> hi); pc.down(lo, hi) its opposite
      pc.below(z0, z1)    1 under height z0 fading out by z1 (dark legs / socks);  pc.above(z0, z1)
      pc.near(c, r0, r1)  1 within r0 of point c fading to 0 at r1
      pc.noise(freq, seed, octaves)                    fbm in [-1, 1] (symmetric)
      pc.stripes(dir, freq, width, soft, warp, seed)   bands across `dir` (0..1)
      pc.spots(freq, size, soft, density, seed)        round spots (0..1)
      pc.along(pts)       0..1 position along a polyline (rings on tails: np.sin(pc.along(pts) * n * 2 pi))
      pc.ao, pc.cav       ambient occlusion (1 open .. 0 enclosed) and cavity (0 .. 1 in creases)
    """
    def __init__(self, B, P, N, tags, bones, ao, cav):
        self.B, self.P, self.N = B, np.asarray(P, float), np.asarray(N, float)
        self.n = len(self.P); self.C = B.C; self.lm = B.lm; self.H = B.H
        self.col = np.tile(np.asarray(B.C['main'], float), (self.n, 1))
        self._tags, self._bones, self.ao, self.cav = tags, bones, ao, cav
        self.Ps = self.P.copy(); self.Ps[:, 0] = np.abs(self.Ps[:, 0])

    def put(self, c, w=1.0):
        c = np.broadcast_to(np.asarray(c, float), self.col.shape)
        w = np.clip(np.broadcast_to(np.asarray(w, float), (self.n,)), 0, 1)
        self.col = self.col * (1 - w[:, None]) + c * w[:, None]

    def fill(self, c):
        self.put(c, 1.0)

    def tag(self, *names):
        z = np.zeros(self.n)
        for n in names: z = z + self._tags.get(n, 0)
        return np.clip(z, 0, 1)

    def bone(self, *names):
        z = np.zeros(self.n)
        for n in names: z = z + self._bones.get(n, 0)
        return np.clip(z, 0, 1)

    def up(self, lo=-0.3, hi=0.4):
        return sstep(lo, hi, self.N[:, 2])

    def down(self, lo=-0.4, hi=0.3):
        return 1 - sstep(lo, hi, self.N[:, 2])

    def below(self, z0, z1):
        return 1 - sstep(z0, z1, self.P[:, 2])

    def above(self, z0, z1):
        return sstep(z0, z1, self.P[:, 2])

    def near(self, c, r0, r1):
        return 1 - sstep(r0, r1, np.linalg.norm(self.P - np.asarray(c, float), axis=1))

    def noise(self, freq=10.0, seed=0, octaves=3):
        return fbm(self.Ps, freq, octaves, seed)

    def stripes(self, d, freq, width=0.35, soft=0.08, warp=0.0, seed=0, origin=(0, 0, 0)):
        u = (self.Ps - np.asarray(origin, float)) @ unit(d) * freq
        if warp: u = u + warp * fbm(self.Ps, freq * 0.6, 2, seed)
        s = 0.5 + 0.5 * np.cos(2 * math.pi * u)
        return sstep(1 - width - soft, 1 - width + soft, s)

    def spots(self, freq, size=0.3, soft=0.08, density=1.0, seed=0, sym=True):
        f1, _, cid = voronoi(self.Ps if sym else self.P, freq, seed)
        return (1 - sstep(size - soft, size + soft, f1)) * (cid < density)

    def along(self, pts):
        pts = np.asarray(pts, float)
        seg = np.linalg.norm(np.diff(pts, axis=0), axis=1); acc = np.concatenate([[0], np.cumsum(seg)])
        best = np.full(self.n, 1e9); t = np.zeros(self.n)
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]; ab = b - a
            u = np.clip(((self.P - a) @ ab) / max(ab @ ab, 1e-12), 0, 1)
            d = np.linalg.norm(self.P - (a + np.outer(u, ab)), axis=1)
            m = d < best; best[m] = d[m]; t[m] = (acc[i] + u[m] * seg[i]) / acc[-1]
        return t


# ====================================================================== the build context
MAT_DEFAULTS = {  # glTF materials (base colour always comes from the vertex colours)
    'Skin': dict(rough=0.85, metal=0.0),
    'Gloss': dict(rough=0.28, metal=0.0),
    'Glow': dict(rough=0.5, metal=0.0, emit='accent', strength=3.0),
    'Cloth': dict(rough=0.95, metal=0.0),
    'Metal': dict(rough=0.35, metal=0.85),
    'Crystal': dict(rough=0.12, metal=0.0, emit='accent', strength=1.2),
}


def merge(a, b):
    """Deep-merge dict b over dict a (a None value in b replaces, so it can switch a feature off); returns a new dict."""
    out = dict(a or {})
    for k, v in (b or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict): out[k] = merge(out[k], v)
        else: out[k] = v
    return out


class _BeastModel:
    """The modelling half of Beast (skeleton, SDF skin, parts, eyes, painters, clips). Use Beast."""
    def __init__(self, cid, plan=None):
        self.id = cid
        self.spec = spec(cid)
        self.plan = plan or self.spec.get('plan')
        self.shape_name = self.spec.get('shape')
        self.H = float(self.spec['height'])
        self.boss = bool(self.spec.get('boss'))
        cols = dict(main='#7a6a5a', belly='#c8b8a0', accent='#e0a040', detail='#2a2420')
        cols.update(self.spec.get('colors', {}))
        self.C = {k: rgb(v) for k, v in cols.items()}
        self.bones, self.order = {}, []
        self.S = Shape(); self.parts = []; self.painters = []; self.details = []; self.clips = []; self.skin_mats = []
        self.lm = {}; self.meta = {}
        self.mats = {k: dict(v) for k, v in MAT_DEFAULTS.items()}
        self.tri_budget = 40000 if self.boss else 12000
        self.res = None            # SDF grid step (metres); default H / 110
        self.ao_strength = 0.5     # how much ambient occlusion darkens the vertex colours
        self.cav_strength = 0.3    # how much creases darken
        self.weight_smooth = 3     # Laplacian passes over the skin weights (softer joints)
        self.scale = 1.0           # set by finish(): exported size / authored size
        self.preview_props = []    # callables fn(B, rig) -> [objects] for preview-only props (the sword); never exported
        self.contacts = []         # [(bone, 'head' | 'tail')] points that touch the ground in Walk / Run (foot-slide check)
        self.cam = dict(azim=-38, elev=12, zoom=1.0, target=None, anim_azim=90, anim_elev=8)  # preview cameras (degrees)
        # the last pass over every clip (finish(): see _final_clips)
        self.ground_chains = []    # [(bone chain parent first, floor in exported metres)] swung up off the ground in every
                                   # clip, besides every tail chain (bones named tail*): toes, a trunk, a dangling lure
        self.death_chains = []     # more chains for Death only (every subtree hanging off the torso is one already)
        self.torso = None          # bones whose skin a dead body rests on (default: hips / spine / chest / body that exist)
        self.tail_floor = 0.008    # how high (exported metres) tail skin stays off the ground
        self.bite = False          # the Attack is a bite / peck: the build log then insists on a gape >= 25 % of the head
        self.auto_mouth = True     # False: the definition makes its own mouth (see mouth_parts)
        self.mouth_cells = 2.2     # the mouth slit is widened to at least this many skin-grid cells
        self.mouth_close = 0.85    # how far the bind pose presses the lips together over the widened slit
        self.probe = None          # the finished skin while finish() bakes the clips (skinned / lift_chain / lift_root)
        self.airborne = None       # flies / floats in the game (no ground in its clips); None: as its def in src/data/mobs.js
        self.checks = {}           # build-log checks (ground, gape, playback rates), also in the CHECK line

    # ---------------------------------------------------------------- skeleton
    def bone(self, name, head, tail, parent=None, deform=True, roll=None):
        """Add a bone. roll: None = automatic (see CONVENTIONS), else a world vector the bone's local Z points to."""
        assert name not in self.bones, name
        assert parent is None or parent in self.bones, (name, parent)
        self.bones[name] = dict(head=np.asarray(head, float), tail=np.asarray(tail, float), parent=parent, deform=deform, roll=roll)
        self.order.append(name)
        return name

    def bhead(self, name):
        return self.bones[name]['head'].copy()

    def btail(self, name):
        return self.bones[name]['tail'].copy()

    def roots(self):
        """The bones without a parent (every plan has one, 'root', on the ground)."""
        return [n for n in self.order if self.bones[n]['parent'] is None]

    def est_scale(self):
        """The export scale finish() will apply (spec height / authored height), estimated before meshing from the SDF
        primitives' and the parts' extents: a plan authors its clip speeds in exported metres per second with it."""
        zs = [p.box()[1][2] for p in self.S.adds()] + [float(p.V[:, 2].max()) for p in self.parts if p is not None and len(p.V)]
        return self.H / max(max(zs), 1e-6)

    def hanging_chains(self, torso):
        """Every bone subtree hanging off the torso bones (neck + head + jaw + ears, each leg, arm, wing, tail, cape),
        parent first: what a dead body lays on the ground around itself."""
        out = []
        for n in self.order:
            par = self.bones[n]['parent']
            if n in torso or par is None or (par not in torso and self.bones[par]['parent'] is not None): continue
            ch, stack = [], [n]
            while stack:
                b = stack.pop(0); ch.append(b)
                stack = [k for k in self.order if self.bones[k]['parent'] == b] + stack
            out.append(ch)
        return out

    def tail_chains(self):
        """Every tail as a bone chain, parent first: the bones named tail* hanging from a non-tail bone, with their tail*
        descendants (a branching tail - a fan, the fox's three - lists each branch after its parent)."""
        tails = [n for n in self.order if n.startswith('tail')]
        out = []
        for n in tails:
            par = self.bones[n]['parent']
            if par is not None and par.startswith('tail'): continue
            ch, stack = [], [n]
            while stack:
                b = stack.pop(0); ch.append(b)
                stack = [k for k in tails if self.bones[k]['parent'] == b] + stack
            out.append(ch)
        return out

    # ---------------------------------------------------------------- SDF skin
    def ball(self, c, r, bones, tag='skin', k=0.02):
        return self.S.add(Ellipsoid(c, (r, r, r), bones=bones, tag=tag, k=k))

    def ellipsoid(self, c, radii, bones, R=None, tag='skin', k=0.02):
        return self.S.add(Ellipsoid(c, radii, R=R, bones=bones, tag=tag, k=k))

    def limb(self, a, b, ra, rb, bones, tag='skin', k=0.02, squash=None):
        return self.S.add(Cone(a, b, ra, rb, squash=squash, bones=bones, tag=tag, k=k))

    def chain(self, points, radii, bones, tag='skin', k=0.02, squash=None, joint_k=None):
        """Consecutive limbs through points; bones: one name (or list) for all, or a list with one name per segment.
        k blends the first segment into what is already there, joint_k (default k) the joints between segments."""
        per = isinstance(bones, (list, tuple)) and len(bones) == len(points) - 1 and all(isinstance(b, str) for b in bones)
        out = []
        for i in range(len(points) - 1):
            kk = k if (i == 0 or joint_k is None) else joint_k
            out.append(self.limb(points[i], points[i + 1], radii[i], radii[i + 1], bones[i] if per else bones, tag, kk, squash))
        return out

    def torus(self, c, R, r, axis, bones, tag='skin', k=0.01):
        return self.S.add(Torus(c, R, r, axis, bones=bones, tag=tag, k=k))

    def slab(self, outline, thick, mid, zrange, bones, tag='skin', k=0.02, round_=0.01):
        """Flat outlined body (see Slab): outline (n, 2) polygon in XY, thick(P) / mid(P) callables -> (n,) metres,
        zrange (zmin, zmax) bounding its height."""
        return self.S.add(Slab(outline, thick, mid, zrange, round_, bones=bones, tag=tag, k=k))

    def box(self, c, half, bones, R=None, round=0.01, tag='skin', k=0.02):
        return self.S.add(Box(c, half, R=R, round=round, bones=bones, tag=tag, k=k))

    def carve(self, kind, *a, k=0.01, **kw):
        """Smoothly subtract a primitive: carve('ball', c, r), carve('ellipsoid', c, radii, R=...),
        carve('limb', a, b, ra, rb), carve('box', c, half, R=...)."""
        if kind == 'ball': p = Ellipsoid(a[0], (a[1],) * 3, bones=None, k=k, sub=True)
        elif kind == 'ellipsoid': p = Ellipsoid(*a, R=kw.get('R'), bones=None, k=k, sub=True)
        elif kind == 'limb': p = Cone(*a, squash=kw.get('squash'), bones=None, k=k, sub=True)
        elif kind == 'box': p = Box(*a, R=kw.get('R'), round=kw.get('round', 0.01), bones=None, k=k, sub=True)
        else: raise ValueError(kind)
        return self.S.add(p)

    def detail(self, fn, tags=None, where=None):
        """Sculpt-like displacement on the SDF skin: fn(P, N) -> metres (see fur / bark / warts / scales / feathers),
        limited to prims with these tags and / or a mask where(P, N) -> (n,) 0..1."""
        self.details.append((fn, tags, where))

    def surface(self, p, d, depth=0.0, span=None, tags=None):
        """From p, look along direction d (both ways, `span` metres, default H / 3) for the current SDF skin and return
        the outermost surface point, pushed `depth` metres inside (negative = outside). Seats eyes, ears and horns.
        tags: only consider primitives with these tags (a sash around the torso that must ignore the arms)."""
        p = np.asarray(p, float); d = unit(d); span = span or self.H / 3
        ts = np.linspace(-span, span, 321)
        S = self.S
        if tags is not None:
            S = Shape(); S.ops = [o for o in self.S.ops if o.sub or o.tag in tags]
        f = S.eval(p + np.outer(ts, d))
        cross = np.nonzero((f[:-1] < 0) & (f[1:] >= 0))[0]
        if not len(cross): return p - d * depth
        i = cross[-1]; t = ts[i] + (ts[i + 1] - ts[i]) * f[i] / (f[i] - f[i + 1])
        return p + d * (t - depth)

    def normal(self, p, e=None):
        """Outward normal of the current SDF skin at (or near) point p."""
        p = np.asarray(p, float).reshape(1, 3); e = e or self.H * 0.004
        return unit(grad(self.S, p, e)[0])

    def band(self, c, axis, width, thick, bones, n=28, gap=0.004, tags=None, mat='Cloth', tag='band', scale=None,
             lean=None, span=None):
        """A cloth band (sash, belt, headband, wrist wrap, collar) hugging the skin around the point c: rays go out
        from c in the plane across `axis`, find the outer skin (only prims with `tags`, if given), and a flat ring
        `width` tall and `thick` thick is laid `gap` outside it. scale=(sx, sy) stretches the ring afterwards (baggy
        cloth), lean tilts the band's plane (degrees about the creature's left axis). Returns the Part (follow(bones))."""
        c = np.asarray(c, float); ax = unit(axis)
        if lean: ax = rot_axis((1, 0, 0), lean) @ ax
        e1 = unit(np.cross(ax, [0, 1.0, 0]) if abs(ax[1]) < 0.9 else np.cross(ax, [1.0, 0, 0])); e2 = np.cross(ax, e1)
        ring = []
        for k in range(n):
            a = 2 * math.pi * k / n; d = e1 * math.cos(a) + e2 * math.sin(a)
            q = self.surface(c, d, depth=-gap, span=span or self.H * 0.5, tags=tags)
            if scale is not None: q = c + (q - c) * (1 + (scale[0] - 1) * abs(math.cos(a)) + (scale[1] - 1) * abs(math.sin(a)))
            ring.append(q)
        ring = np.array(ring)
        V, F = [], []
        for q in ring:
            out = unit((q - c) - ax * ((q - c) @ ax))
            for du, dr in ((width / 2, 0), (width / 2, thick), (-width / 2, thick), (-width / 2, 0)):
                V.append(q + ax * du + out * dr)
        for k in range(n):
            a, b = k * 4, ((k + 1) % n) * 4
            for j in range(4):
                F.append((a + j, b + j, b + (j + 1) % 4, a + (j + 1) % 4))
        p = Part(V, F, mat, tag).follow(bones)
        p.ring = ring
        return p

    # ---------------------------------------------------------------- parts, eyes, paint, clips
    def add(self, part):
        if part is not None: self.parts.append(part)
        return part

    def painter(self, fn):
        self.painters.append(fn); return fn

    def skin_material(self, mat, fn):
        """Give part of the body skin another material (one of MATERIALS): fn(pc) -> (n,) weight per vertex, run after
        the painters; skin triangles whose corners average over 0.5 get `mat`. Glowing bands on a tail
        (B.skin_material('Glow', lambda pc: pc.tag('tail') * bands)), a crystal-crusted back, glossy lips."""
        assert mat in MATERIALS, mat
        self.skin_mats.append((mat, fn)); return fn

    def clip(self, name, seconds, fn, loop=True):
        """Record an animation clip: fn(P, t) poses Poser P for t in [0, 1]; sampled at 30 fps. A loop's fn must give
        the same pose at t = 0 and t = 1."""
        self.clips.append((name, max(2, int(round(seconds * FPS))), fn, loop))

    def eye(self, c, r, look, iris, bone='head', pupil='round', sclera=None, iris_deg=42, pupil_frac=0.45, lid=0.25,
            low=0.1, tilt=0.0, side_sign=1, glow=False, socket=True, lid_tag='lid', liner=0.0):
        """Eyeball with a crisp iris and pupil (mesh rings sit exactly on their edges), a highlight bead and upper /
        lower eyelid shells. c centre, r radius, look direction, iris colour (3,), pupil 'round' | 'slit' | 'wide'
        (goat) | None; iris_deg: angular radius of the iris; lid 0..1 how far the upper lid comes down, low the lower
        lid; tilt degrees (+ = fierce: inner corner down); side_sign +1 for the left eye, -1 the right; glow: the
        iris band uses the Glow material (glowing eyes; the pupil stays dark). Carves a socket in the SDF skin so the
        eye sits in it."""
        c = np.asarray(c, float); L = unit(look)
        U = unit(np.array([0, 0, 1.0]) - L * L[2]); S = np.cross(L, U)
        iris = np.asarray(iris, float)
        sclera = np.asarray(sclera if sclera is not None else shade(iris, 0.15) + 0.015, float)
        ti = math.radians(iris_deg); tp = ti * pupil_frac
        ths = sorted(set(round(t, 5) for t in [0, tp * 0.5, tp, tp + 0.03, (tp + ti) * 0.5, ti - 0.03, ti, ti + 0.12,
                                                 math.radians(85), math.radians(140), math.pi]))
        seg = 14; black = np.array([0.008, 0.008, 0.01])
        V, C, F, rings = [], [], [], []
        for th in ths:
            if th == 0 or th == round(math.pi, 5):
                rings.append([len(V)]); V.append(c + r * L * (1 if th == 0 else -1))
                C.append(black if (th == 0 and pupil) else (shade(iris, 1.3) if th == 0 else sclera)); continue
            ring = []
            for k in range(seg):
                ph = 2 * math.pi * k / seg
                t = th
                if pupil in ('slit', 'wide') and th <= tp + 0.031:  # squash the pupil disc into a slit
                    w = 0.2 if pupil == 'slit' else 0.4
                    ax = abs(math.cos(ph)) if pupil == 'slit' else abs(math.sin(ph))
                    t = th * (1 - (1 - w) * ax ** 0.7)
                dvec = math.cos(t) * L + math.sin(t) * (math.cos(ph) * S + math.sin(ph) * U)
                ring.append(len(V)); V.append(c + r * dvec)
                if pupil and th <= tp + 1e-4: col = black
                elif th < ti - 0.001:
                    f = (th - tp) / max(ti - tp, 1e-3)
                    col = mix(shade(iris, 1.4), shade(iris, 0.8), f) * (1.0 + 0.25 * (math.sin(ph) > 0.3) * (1 - f))
                elif th <= ti + 0.001: col = shade(iris, 0.3)
                else: col = sclera
                C.append(np.clip(col, 0, 1))
            rings.append(ring)
        iris_f = []  # faces of the iris band (between the pupil edge and the limbal ring): they glow on glowing eyes
        for i in range(len(rings) - 1):
            A, Bb = rings[i], rings[i + 1]
            n0 = len(F)
            if len(A) == 1: F += [(A[0], Bb[(k + 1) % seg], Bb[k]) for k in range(seg)]
            elif len(Bb) == 1: F += [(A[k], A[(k + 1) % seg], Bb[0]) for k in range(seg)]
            else: F += [(A[k], A[(k + 1) % seg], Bb[(k + 1) % seg], Bb[k]) for k in range(seg)]
            if (tp - 1e-4 if pupil else -1) <= ths[i] and ths[i + 1] <= ti + 1e-4: iris_f += range(n0, len(F))
        Vn, Cn = np.array(V, float), np.array(C, float)
        # winding check: faces must point away from the centre
        f0 = F[len(F) // 2]; nrm = np.cross(Vn[f0[1]] - Vn[f0[0]], Vn[f0[2]] - Vn[f0[0]])
        if nrm @ (Vn[f0[0]] - c) < 0: F = [f[::-1] for f in F]
        # a glowing eye keeps a dark pupil: only the iris band uses the Glow material (emission is per material)
        irs = set(iris_f)
        groups = [([f for i, f in enumerate(F) if i not in irs], 'Gloss'), ([F[i] for i in iris_f], 'Glow')] if glow else [(F, 'Gloss')]
        for FF, mname in groups:
            if not FF: continue
            used = sorted({i for f in FF for i in f}); remap = {o: n for n, o in enumerate(used)}
            ball = Part(Vn[used], [tuple(remap[i] for i in f) for f in FF], mname, 'eye', Cn[used]).rigid(bone)
            ball.ao = False
            self.add(ball)
        # highlight: a small white bead on the cornea, up and toward the viewer's left on both eyes
        hd = unit(np.array([0.45, -0.3, 0.85]))
        hp = c + r * unit(L + 0.62 * unit(hd - L * (hd @ L)))
        hl = ball_part(hp, r * 0.16, 8, 5, scale=(1, 1, 0.45), R=basis(hp - c)[:, [0, 2, 1]], mat='Gloss', tag='eye', col=(1.0, 1.0, 1.0))
        hl.ao = False
        self.add(hl.rigid(bone))
        # lids: thin spherical-cap shells hugging the eyeball
        tl = math.radians(tilt) * side_sign
        for cover, sgn in ((lid, 1), (low, -1)):
            if cover <= 0: continue
            A = unit(U * math.cos(tl) + S * math.sin(tl)) if sgn > 0 else unit(-U * math.cos(tl * 0.4) + S * math.sin(tl * 0.4))
            th1 = math.acos(float(np.clip(1 - 2 * cover, -1, 1)) * 1.0) + math.radians(8)
            self.add(cap_shell(c, r * 1.05, r * 0.14, A, min(th1, math.radians(172)), tag=lid_tag).rigid(bone))
        if socket: self.carve('ball', c, r * 1.03, k=r * 0.3)
        if liner: self.lm.setdefault('_liners', []).append((c, r, liner))
        return dict(c=c, r=r, look=L)


def cap_shell(c, r, thick, axis, th1, seg=14, rings=3, mat='Skin', tag='lid'):
    """A closed spherical-cap shell (an eyelid): radius r around c, from the pole `axis` down to angle th1 (radians),
    `thick` metres thick with a rounded rim."""
    A = unit(axis); tmp = np.array([1.0, 0, 0]) if abs(A[0]) < 0.9 else np.array([0, 1.0, 0])
    X = unit(np.cross(A, tmp)); Y = np.cross(A, X)
    V, F = [], []
    for rad in (r + thick * 0.5, r - thick * 0.25):
        V.append(c + A * rad)
        for i in range(1, rings + 1):
            th = th1 * i / rings
            for k in range(seg):
                ph = 2 * math.pi * k / seg
                V.append(c + rad * (math.cos(th) * A + math.sin(th) * (math.cos(ph) * X + math.sin(ph) * Y)))
    n1 = 1 + rings * seg
    def vi(layer, i, k): return layer * n1 + (0 if i == 0 else 1 + (i - 1) * seg + k % seg)
    for layer in (0, 1):
        for k in range(seg):
            f = (vi(layer, 0, 0), vi(layer, 1, k), vi(layer, 1, k + 1))
            F.append(f if layer == 0 else f[::-1])
        for i in range(1, rings):
            for k in range(seg):
                f = (vi(layer, i, k), vi(layer, i + 1, k), vi(layer, i + 1, k + 1), vi(layer, i, k + 1))
                F.append(f if layer == 0 else f[::-1])
    for k in range(seg):  # the rim joining the outer and inner layers
        F.append((vi(0, rings, k), vi(1, rings, k), vi(1, rings, k + 1), vi(0, rings, k + 1)))
    p = Part(V, F, mat, tag)
    # make sure the outer layer faces outward
    f0 = F[seg + 2]; n0 = np.cross(p.V[f0[1]] - p.V[f0[0]], p.V[f0[2]] - p.V[f0[0]])
    if n0 @ (p.V[f0[0]] - c) < 0: p.F = [f[::-1] for f in p.F]
    return p


# ====================================================================== tails
def make_tail(B, root, direction, length, r, kind='long', bones=3, parent='hips', curl=0.0, curl_axis=(1, 0, 0),
              name='tail', tuft=None, k0=None):
    """A tail chain from `root` along `direction`: bones name1..nameN (children of `parent`) and its skin.
    kind: 'tuft' (thin, a strand tuft at the tip), 'bushy' (fat fluffy, fur relief), 'long' (gently tapering),
    'thick' (reptile: heavy base, pointed tip), 'whip' (thin whip, ray / rat), 'stub' (a pompom). curl: degrees it
    bends about curl_axis over its length (+ = the tip curls up, for a tail pointing backward and the default axis).
    Returns (bone names, points along it); tag 'tail' on the skin, 'tuft' on the tip strands."""
    d = unit(direction); L = float(length); nb = max(1, int(bones))
    pts = curve(np.asarray(root, float), d, L, nb * 2 + 1, bend_axis=curl_axis, bend=curl)
    names = []
    for i in range(nb):
        names.append(B.bone(f'{name}{i + 1}', pts[i * 2], pts[i * 2 + 2], parent if i == 0 else names[-1]))
    tt = np.linspace(0, 1, len(pts))
    k0 = r * 1.5 if k0 is None else k0
    if kind == 'stub':
        B.ball(pts[1], r, names[0], tag='tail', k=r * 0.5)
        return names, pts
    if kind == 'tuft': rad = r * (1 - 0.5 * tt)
    elif kind == 'bushy': rad = r * (0.45 + 1.1 * np.sin(np.pi * np.clip(tt * 0.9 + 0.1, 0, 1)) ** 0.8) * (1 - 0.35 * tt)
    elif kind == 'long': rad = r * (1 - 0.6 * tt)
    elif kind == 'whip': rad = r * (1 - 0.94 * tt ** 0.7)
    else: rad = r * (1 - 0.88 * tt ** 1.1) + r * 0.05
    if kind == 'whip':
        # a whip is thinner than the skin grid toward its tip: only its root is skin, the rest a smooth tube that
        # bends with the tail bones
        for i in range(2):
            B.limb(pts[i], pts[i + 1], rad[i], rad[i + 1], names[min(i // 2, nb - 1)], tag='tail', k=k0 if i == 0 else r * 0.6)
        tt2 = np.linspace(0, 1, 4 * len(pts))
        dense = np.stack([np.interp(tt2, tt, pts[:, k]) for k in range(3)], 1)
        rr = np.interp(tt2, tt, rad); rr[-1] = 0.0
        B.add(tube(dense[2:], rr[2:] * 0.97, 8, cap0=False, tag='tail').follow(names, falloff=6))
        return names, pts
    for i in range(len(pts) - 1):
        B.limb(pts[i], pts[i + 1], rad[i], rad[i + 1], names[min(i // 2, nb - 1)], tag='tail', k=k0 if i == 0 else r * 0.6)
    if kind == 'bushy':
        B.detail(fur(r * 0.12, 3.0 / r, flow=d), tags=['tail'])
    if kind == 'tuft' or tuft:
        rng = np.random.default_rng(3)
        n = 9 if tuft is None else tuft
        B.add(strands(np.tile(pts[-1], (n, 1)) + rng.normal(0, r * 0.3, (n, 3)), unit(pts[-1] - pts[-2]),
                      L * 0.35, r * 0.7, n=4, sides=4, gravity=25, tag='tuft', seed=4, jitter=0.35).rigid(names[-1]))
    return names, pts


# ====================================================================== heads
# head(B, F, preset_or_dict, **overrides) builds a skull, muzzle, jaw (+ a real mouth opening), nose, eyes with lids and
# brows, ears and cheeks in the frame F (origin = cranium centre, F.fwd = where the face points, F.up = crown).
# Every length is in units of `size` (the cranium radius, metres). A preset is a partial dict merged over HEAD_BASE;
# pass overrides the same way (nested dicts merge, None switches a feature off):
#   head(B, F, 'boar', size=0.16, eyes=dict(iris='#3a2412'))
HEAD_BASE = dict(
    size=0.1,
    skull=(0.95, 1.0, 0.9),      # cranium radii (left, forward, up)
    neck_k=0.5,                  # blend radius of the cranium into whatever is already there (the neck)
    crown=None,                  # dict(f, u, r=(x, f, u), k): an extra dome (forehead / occiput)
    muzzle=dict(start=0.35, len=0.9, base=0.62, tip=0.42, u0=-0.15, u1=-0.3, squash=(1.0, 0.85), k=0.4),
    jaw=dict(start=0.05, len=0.85, base=0.45, tip=0.3, u0=-0.5, u1=-0.55, squash=(0.9, 0.7), k=0.25, hinge=(-0.2, -0.3)),
    mouth=dict(kind='slit', t=0.08, w=1.3, f0=0.25, u=None, corner_u=None),   # kind 'slit' (opens with the jaw) | None
    nose=dict(kind='button', r=0.2, x=1.1, u=0.55, col=None),                 # kind 'button' | 'disc' | 'pad' | 'beak' | None
    beak=None,                   # dict(len, depth, width, hook, lower) for nose kind 'beak'
    eyes=dict(r=0.2, x=0.55, f=0.55, u=0.3, yaw=30, pitch=-4, protrude=0.4, lid=0.25, low=0.1, tilt=8, iris='#8a5a2a',
              pupil='round', sclera=None, iris_deg=42, pupil_frac=0.45, glow=False, liner=0.0,
              brow=dict(r=0.26, lift=0.8, fwd=0.05, len=1.25, tilt=10, k=0.25)),
    ears=dict(kind='pointed', len=0.9, w=0.5, x=0.55, f=-0.2, u=0.7, out=30, back=15, cup=0.35, curl=0.0, thick=0.25,
              open=35, bone=True),
    cheeks=None,                 # dict(r=(x, f, u), x, f, u, k): cheek ruffs / jowls (tag 'cheek')
    teeth=None,                  # dict(upper=n, lower=n, len, r, fangs=(len, r), col) along the mouth slit
)

HEADS = {
    # stocky pig head: long wedge snout with a flat nose disc, small deep-set eyes under heavy brows, pointed ears
    'boar': dict(skull=(0.9, 1.05, 0.9), muzzle=dict(start=0.4, len=1.35, base=0.72, tip=0.5, u0=-0.1, u1=-0.45, squash=(1.0, 0.9), k=0.5),
                 jaw=dict(start=0.1, len=1.25, base=0.5, tip=0.36, u0=-0.62, u1=-0.78, squash=(0.95, 0.72), k=0.3),
                 mouth=dict(t=0.09, w=1.4, f0=0.35), nose=dict(kind='disc', r=0.46, depth=0.16),
                 eyes=dict(r=0.15, x=0.58, f=0.52, u=0.3, yaw=38, lid=0.38, low=0.15, tilt=18, iris='#4a2a14', pupil='round',
                           brow=dict(r=0.26, lift=0.75, len=1.5, tilt=22)),
                 ears=dict(kind='pointed', len=0.95, w=0.6, x=0.62, f=-0.35, u=0.62, out=48, back=25, cup=0.4, open=45)),
    # dog / fox / wolf / jackal: long tapering muzzle, forehead stop, button nose, big upright ears
    'canine': dict(skull=(0.85, 0.95, 0.8), crown=dict(f=0.25, u=0.25, r=(0.7, 0.6, 0.6), k=0.3),
                   muzzle=dict(start=0.45, len=1.15, base=0.5, tip=0.3, u0=-0.12, u1=-0.28, squash=(1.0, 0.95), k=0.35),
                   jaw=dict(start=0.2, len=1.05, base=0.36, tip=0.22, u0=-0.45, u1=-0.5, squash=(0.9, 0.7), k=0.22),
                   mouth=dict(t=0.07, w=1.3, f0=0.3), nose=dict(kind='button', r=0.2),
                   eyes=dict(r=0.17, x=0.5, f=0.62, u=0.28, yaw=24, lid=0.22, low=0.08, tilt=14, iris='#d89a30'),
                   ears=dict(kind='pointed', len=1.25, w=0.7, x=0.5, f=-0.1, u=0.72, out=18, back=12, cup=0.45, open=25),
                   teeth=dict(upper=0, lower=0, fangs=(0.32, 0.07))),
    # cat / panther / lion: short muzzle, big eyes, rounded skull, cheek ruffs, rounded triangle ears
    'feline': dict(skull=(0.95, 0.9, 0.85), muzzle=dict(start=0.45, len=0.55, base=0.52, tip=0.4, u0=-0.2, u1=-0.32, k=0.35),
                   jaw=dict(start=0.25, len=0.6, base=0.36, tip=0.28, u0=-0.5, u1=-0.55, k=0.2),
                   mouth=dict(t=0.06, w=1.1, f0=0.35), nose=dict(kind='pad', r=0.16),
                   eyes=dict(r=0.22, x=0.45, f=0.6, u=0.2, yaw=18, lid=0.25, low=0.12, tilt=12, iris='#e8c040', pupil='slit'),
                   ears=dict(kind='pointed', len=0.75, w=0.7, x=0.6, f=-0.1, u=0.65, out=28, back=10, cup=0.5, open=30),
                   cheeks=dict(r=(0.35, 0.35, 0.35), x=0.62, f=0.3, u=-0.25, k=0.25),
                   teeth=dict(fangs=(0.35, 0.07))),
    # raccoon-dog: round head, short pointy muzzle, round ears, fluffy cheeks
    'tanuki': dict(skull=(1.0, 0.92, 0.9), muzzle=dict(start=0.5, len=0.7, base=0.45, tip=0.26, u0=-0.22, u1=-0.3, squash=(1.0, 0.9), k=0.35),
                   jaw=dict(start=0.3, len=0.62, base=0.3, tip=0.2, u0=-0.5, u1=-0.48, k=0.2),
                   mouth=dict(t=0.06, w=1.1, f0=0.45), nose=dict(kind='button', r=0.2),
                   eyes=dict(r=0.2, x=0.47, f=0.66, u=0.18, yaw=20, lid=0.2, low=0.12, tilt=-6, iris='#6a3a18', pupil='round',
                             brow=dict(r=0.2, lift=0.8, len=1.1, tilt=-5)),
                   ears=dict(kind='round', len=0.55, w=0.62, x=0.6, f=-0.15, u=0.72, out=35, back=10, cup=0.45, open=20),
                   cheeks=dict(r=(0.42, 0.4, 0.34), x=0.62, f=0.25, u=-0.28, k=0.25)),
    # lemur / loris: round head, huge forward eyes, short pointed muzzle, small pointed ears
    'lemur': dict(skull=(0.95, 0.9, 0.9), muzzle=dict(start=0.45, len=0.75, base=0.4, tip=0.22, u0=-0.22, u1=-0.32, k=0.35),
                  jaw=dict(start=0.3, len=0.65, base=0.28, tip=0.18, u0=-0.48, u1=-0.46, k=0.2),
                  mouth=dict(t=0.06, w=1.1, f0=0.45), nose=dict(kind='button', r=0.16),
                  eyes=dict(r=0.3, x=0.42, f=0.58, u=0.18, yaw=12, protrude=0.45, lid=0.12, low=0.06, tilt=0, iris='#3a8aff',
                            pupil='round', pupil_frac=0.32, iris_deg=55, glow=True, brow=dict(r=0.18, lift=0.85, len=1.2, tilt=0)),
                  ears=dict(kind='pointed', len=0.6, w=0.5, x=0.62, f=-0.25, u=0.62, out=42, back=15, cup=0.45, open=35)),
    # bear: broad skull, blunt medium muzzle, small eyes, small round ears
    'bear': dict(skull=(1.0, 0.95, 0.88), muzzle=dict(start=0.5, len=0.8, base=0.55, tip=0.4, u0=-0.2, u1=-0.35, k=0.4),
                 jaw=dict(start=0.25, len=0.75, base=0.4, tip=0.3, u0=-0.52, u1=-0.58, k=0.25),
                 mouth=dict(t=0.07, w=1.2, f0=0.35), nose=dict(kind='button', r=0.22),
                 eyes=dict(r=0.13, x=0.52, f=0.62, u=0.22, yaw=22, lid=0.3, low=0.12, tilt=14, iris='#3a2412'),
                 ears=dict(kind='round', len=0.5, w=0.55, x=0.68, f=-0.25, u=0.66, out=40, back=10, cup=0.4, open=25),
                 teeth=dict(fangs=(0.25, 0.07))),
    # ape / baboon: big brow ridge, flat face, protruding muzzle (baboon: longer), small ears low on the sides
    'ape': dict(skull=(0.9, 0.85, 0.95), crown=dict(f=-0.1, u=0.3, r=(0.75, 0.75, 0.6), k=0.3),
                muzzle=dict(start=0.5, len=0.6, base=0.55, tip=0.45, u0=-0.35, u1=-0.45, squash=(1.1, 0.9), k=0.35),
                jaw=dict(start=0.3, len=0.62, base=0.45, tip=0.38, u0=-0.7, u1=-0.72, k=0.25),
                mouth=dict(t=0.07, w=1.3, f0=0.4), nose=dict(kind='pad', r=0.14),
                eyes=dict(r=0.15, x=0.38, f=0.72, u=0.08, yaw=10, lid=0.3, low=0.15, tilt=10, iris='#6a3a18',
                          brow=dict(r=0.3, lift=0.75, len=1.6, tilt=6, k=0.3)),
                ears=dict(kind='round', len=0.42, w=0.45, x=0.85, f=-0.2, u=0.05, out=85, back=5, cup=0.5, open=60),
                teeth=dict(fangs=(0.3, 0.07))),
    # stag / oryx / ox: long narrow face, nose pad, eyes on the sides, long leaf ears (horns / antlers are features)
    'deer': dict(skull=(0.75, 0.95, 0.8), muzzle=dict(start=0.45, len=1.35, base=0.48, tip=0.36, u0=-0.1, u1=-0.42, squash=(0.95, 1.0), k=0.45),
                 jaw=dict(start=0.2, len=1.25, base=0.36, tip=0.26, u0=-0.5, u1=-0.7, k=0.25),
                 mouth=dict(t=0.07, w=1.2, f0=0.4), nose=dict(kind='pad', r=0.2),
                 eyes=dict(r=0.17, x=0.62, f=0.38, u=0.28, yaw=55, lid=0.22, low=0.1, tilt=4, iris='#2a1a10', pupil='wide'),
                 ears=dict(kind='pointed', len=1.1, w=0.55, x=0.62, f=-0.3, u=0.55, out=62, back=20, cup=0.5, open=40)),
    # hare: rounded skull, short muzzle, big side eyes, very long ears
    'hare': dict(skull=(0.85, 0.95, 0.85), muzzle=dict(start=0.45, len=0.6, base=0.5, tip=0.36, u0=-0.2, u1=-0.3, k=0.4),
                 jaw=dict(start=0.35, len=0.45, base=0.3, tip=0.22, u0=-0.5, u1=-0.5, k=0.2),
                 mouth=None, nose=dict(kind='pad', r=0.15),
                 eyes=dict(r=0.24, x=0.6, f=0.4, u=0.22, yaw=55, lid=0.15, low=0.08, tilt=0, iris='#2a1a10'),
                 ears=dict(kind='long', len=2.6, w=0.7, x=0.4, f=-0.2, u=0.75, out=14, back=18, cup=0.5, open=30, curl=-10)),
    # otter / weasel: flat broad skull, short blunt muzzle, whisker pads, tiny ears
    'otter': dict(skull=(0.95, 1.0, 0.72), muzzle=dict(start=0.5, len=0.55, base=0.55, tip=0.45, u0=-0.2, u1=-0.28, squash=(1.2, 0.8), k=0.4),
                  jaw=dict(start=0.3, len=0.55, base=0.35, tip=0.28, u0=-0.45, u1=-0.46, k=0.2),
                  mouth=dict(t=0.06, w=1.1, f0=0.4), nose=dict(kind='button', r=0.2),
                  cheeks=dict(r=(0.35, 0.3, 0.28), x=0.45, f=0.9, u=-0.25, k=0.2),
                  eyes=dict(r=0.15, x=0.52, f=0.62, u=0.22, yaw=25, lid=0.15, low=0.08, tilt=0, iris='#1a1210'),
                  ears=dict(kind='round', len=0.3, w=0.35, x=0.78, f=-0.2, u=0.35, out=70, back=10, cup=0.4, open=50)),
    # lizard / salamander: flat wedge head, wide mouth, eyes on top, no ears
    'lizard': dict(skull=(0.85, 1.0, 0.62), muzzle=dict(start=0.4, len=0.95, base=0.62, tip=0.4, u0=-0.1, u1=-0.2, squash=(1.2, 0.72), k=0.4),
                   jaw=dict(start=0.0, len=1.3, base=0.55, tip=0.36, u0=-0.36, u1=-0.38, squash=(1.2, 0.55), k=0.25),
                   mouth=dict(t=0.07, w=1.5, f0=-0.05), nose=None,
                   eyes=dict(r=0.2, x=0.55, f=0.35, u=0.38, yaw=40, lid=0.2, low=0.2, tilt=10, iris='#e0a020', pupil='slit',
                             brow=dict(r=0.2, lift=0.75, len=1.2, tilt=14)),
                   ears=None),
    # snake / wyrm: long wedge head, heavy brow scales, slit pupils, long fangs
    'serpent': dict(skull=(0.8, 1.05, 0.6), muzzle=dict(start=0.4, len=0.9, base=0.6, tip=0.36, u0=-0.08, u1=-0.18, squash=(1.15, 0.72), k=0.4),
                    jaw=dict(start=-0.1, len=1.35, base=0.5, tip=0.3, u0=-0.36, u1=-0.36, squash=(1.1, 0.5), k=0.25, hinge=(-0.45, -0.25)),
                    mouth=dict(t=0.08, w=1.5, f0=-0.15), nose=None,
                    eyes=dict(r=0.17, x=0.56, f=0.5, u=0.25, yaw=42, lid=0.3, low=0.18, tilt=24, iris='#e8c030', pupil='slit',
                              brow=dict(r=0.22, lift=0.7, len=1.4, tilt=26)),
                    ears=None, teeth=dict(fangs=(0.45, 0.07))),
    # hawk / eagle: rounded head, hooked beak, fierce brow shelf, eyes on the sides
    'hawk': dict(skull=(0.85, 0.95, 0.85), muzzle=None, jaw=None, mouth=None, nose=dict(kind='beak'),
                 beak=dict(start=0.55, len=1.05, depth=0.55, width=0.36, hook=75, lower=0.6, u=-0.12),
                 eyes=dict(r=0.22, x=0.55, f=0.42, u=0.18, yaw=38, lid=0.3, low=0.05, tilt=22, iris='#e8b020', pupil='round',
                           pupil_frac=0.5, brow=dict(r=0.22, lift=0.8, fwd=0.2, len=1.5, tilt=24, k=0.2)),
                 ears=None),
    # owl: flat facial disc, forward eyes, tiny hooked beak, ear tufts
    'owl': dict(skull=(1.0, 0.8, 0.95), muzzle=None, jaw=None, mouth=None, nose=dict(kind='beak'),
                beak=dict(start=0.6, len=0.45, depth=0.35, width=0.22, hook=90, lower=0.5, u=-0.15),
                eyes=dict(r=0.3, x=0.42, f=0.62, u=0.12, yaw=8, lid=0.2, low=0.05, tilt=10, iris='#f0a020', pupil_frac=0.55,
                          brow=dict(r=0.18, lift=0.85, fwd=0.1, len=1.3, tilt=16)),
                ears=dict(kind='pointed', len=0.7, w=0.35, x=0.55, f=-0.05, u=0.72, out=25, back=8, cup=0.2, open=10)),
    # bat: short upturned snout (leaf nose), huge ears, tiny eyes, fangs
    'bat': dict(skull=(0.9, 0.85, 0.85), muzzle=dict(start=0.45, len=0.5, base=0.45, tip=0.36, u0=-0.2, u1=-0.22, k=0.35, upturn=0.1),
                jaw=dict(start=0.3, len=0.5, base=0.3, tip=0.24, u0=-0.48, u1=-0.5, k=0.2),
                mouth=dict(t=0.06, w=1.1, f0=0.4), nose=dict(kind='pad', r=0.18),
                eyes=dict(r=0.13, x=0.45, f=0.66, u=0.22, yaw=22, lid=0.2, low=0.08, tilt=12, iris='#e04020', glow=False),
                ears=dict(kind='pointed', len=1.6, w=1.0, x=0.55, f=-0.1, u=0.7, out=30, back=5, cup=0.55, open=15),
                teeth=dict(fangs=(0.3, 0.06))),
    # shark-kin: long pointed snout, wide low mouth with rows of teeth, small black eyes, no ears
    'shark': dict(skull=(0.85, 1.1, 0.8), muzzle=dict(start=0.35, len=1.2, base=0.6, tip=0.25, u0=0.0, u1=-0.1, squash=(1.0, 0.8), k=0.5),
                  jaw=dict(start=0.0, len=1.0, base=0.55, tip=0.3, u0=-0.5, u1=-0.45, squash=(1.1, 0.6), k=0.3),
                  mouth=dict(t=0.1, w=1.5, f0=0.0), nose=None,
                  eyes=dict(r=0.14, x=0.62, f=0.55, u=0.1, yaw=50, lid=0.1, low=0.05, tilt=10, iris='#101012', pupil=None),
                  ears=None, teeth=dict(upper=9, lower=8, len=0.14, r=0.045)),
    # crow-headed tengu: round head, big black beak
    'crow': dict(skull=(0.9, 0.95, 0.9), muzzle=None, jaw=None, mouth=None, nose=dict(kind='beak'),
                 beak=dict(start=0.5, len=1.4, depth=0.55, width=0.38, hook=35, lower=0.8, u=-0.1),
                 eyes=dict(r=0.18, x=0.55, f=0.45, u=0.2, yaw=35, lid=0.3, low=0.08, tilt=22, iris='#e8b020',
                           brow=dict(r=0.2, lift=0.8, fwd=0.15, len=1.4, tilt=22)),
                 ears=None),
    # oni: broad heavy face, jutting jaw with tusks, heavy brows (horns are features)
    'oni': dict(skull=(0.95, 0.85, 0.95), crown=dict(f=0.2, u=0.2, r=(0.8, 0.6, 0.65), k=0.3),
                muzzle=dict(start=0.5, len=0.45, base=0.6, tip=0.52, u0=-0.28, u1=-0.35, squash=(1.1, 0.8), k=0.4),
                jaw=dict(start=0.3, len=0.62, base=0.62, tip=0.52, u0=-0.72, u1=-0.75, squash=(1.1, 0.7), k=0.3),
                mouth=dict(t=0.08, w=1.35, f0=0.4), nose=dict(kind='pad', r=0.22),
                eyes=dict(r=0.16, x=0.4, f=0.7, u=0.1, yaw=14, lid=0.35, low=0.15, tilt=24, iris='#f0c030',
                          brow=dict(r=0.28, lift=0.72, len=1.6, tilt=26, k=0.3)),
                ears=dict(kind='pointed', len=0.55, w=0.4, x=0.9, f=-0.1, u=0.1, out=80, back=10, cup=0.35, open=60),
                teeth=dict(upper=6, lower=0, len=0.1, r=0.05)),
    # kappa: beaked turtle-frog face with a flat skull (the water dish is a feature)
    'kappa': dict(skull=(0.95, 0.9, 0.82), muzzle=None, jaw=None, mouth=None, nose=dict(kind='beak'),
                  beak=dict(start=0.45, len=0.7, depth=0.55, width=0.55, hook=40, lower=0.9, u=-0.3),
                  eyes=dict(r=0.24, x=0.5, f=0.55, u=0.22, yaw=28, lid=0.3, low=0.12, tilt=12, iris='#e8d040', pupil='wide',
                            brow=dict(r=0.18, lift=0.8, len=1.1, tilt=10)),
                  ears=None),
}


def head(B, F, preset, bone='head', jaw_bone='jaw', **over):
    """Build a head (see HEAD_BASE / HEADS) in frame F. Creates bones jaw (if the head has a jaw or a lower beak) and
    ear_L / ear_R (if ears.bone). Returns landmarks: eye_L / eye_R (dicts c, r, look), nose, mouth_L / mouth_R,
    chin, crown, back, ear_L / ear_R, snout_top, beak_tip, jaw_tip. Also stored in B.lm['head']."""
    p = merge(HEAD_BASE, HEADS[preset] if isinstance(preset, str) else preset)
    p = merge(p, over)
    s = p['size']; lm = {}
    sk = np.asarray(p['skull'], float) * s
    B.ellipsoid(F.p(0, 0, 0), sk, bone, R=F.M, tag='head', k=p['neck_k'] * s)
    lm['crown'] = F.p(0, 0, sk[2]); lm['back'] = F.p(0, -sk[1], 0)
    if p.get('crown'):
        c = p['crown']
        B.ellipsoid(F.p(0, c['f'] * s, c['u'] * s), np.asarray(c['r']) * s, bone, R=F.M, tag='head', k=c.get('k', 0.3) * s)
    m, j = p.get('muzzle'), p.get('jaw')
    tipf = 0.0
    if m:
        a = F.p(0, m['start'] * s, m['u0'] * s); b = F.p(0, (m['start'] + m['len']) * s, m['u1'] * s + m.get('upturn', 0) * s)
        B.limb(a, b, m['base'] * s, m['tip'] * s, bone, tag='muzzle', k=m['k'] * s, squash=m.get('squash'))
        tipf = m['start'] + m['len'] + m['tip']
        lm['snout_top'] = b + F.up * m['tip'] * s * (m.get('squash') or (1, 1))[1]
        lm['nose'] = b + F.fwd * m['tip'] * s
    if j:
        a = F.p(0, j['start'] * s, j['u0'] * s); b = F.p(0, (j['start'] + j['len']) * s, j['u1'] * s)
        B.limb(a, b, j['base'] * s, j['tip'] * s, jaw_bone or bone, tag='jaw', k=j['k'] * s, squash=j.get('squash'))
        lm['jaw_tip'] = b + F.fwd * j['tip'] * s * 0.8
        lm['chin'] = b - F.up * j['tip'] * s * (j.get('squash') or (1, 1))[1]
        if jaw_bone and jaw_bone not in B.bones:
            hf, hu = j.get('hinge', (-0.2, -0.3))
            B.bone(jaw_bone, F.p(0, hf * s, hu * s), b, bone)
    mo = p.get('mouth')
    if mo and mo.get('kind', 'slit') == 'slit' and m and j:
        # a real opening between the muzzle and the jaw: the jaw bone opens it
        top = m['u1'] - m['tip'] * (m.get('squash') or (1, 1))[1]
        bot = j['u1'] + j['tip'] * (j.get('squash') or (1, 1))[1]
        u1 = mo['u'] if mo.get('u') is not None else 0.5 * (top + bot)
        u0 = mo['corner_u'] if mo.get('corner_u') is not None else 0.5 * (m['u0'] + j['u0'])
        f0, f1 = mo['f0'], tipf + 0.4
        c0, c1 = F.p(0, f0 * s, u0 * s), F.p(0, f1 * s, u1 * s)
        R = basis(c1 - c0, F.up)
        half = np.array([mo['w'] * (m['base'] + j['base']) * 0.5 * s, np.linalg.norm(c1 - c0) * 0.5, mo['t'] * s * 0.5])
        prim = B.carve('box', (c0 + c1) * 0.5, half, R=R, round=mo['t'] * s * 0.49, k=mo['t'] * s * 0.3)
        lm['mouth'] = (c0 + c1) * 0.5
        for sd in (1, -1): lm['mouth_' + side(sd)] = c0 + F.left * sd * (m['base'] * s * 0.7)
        # the slit's geometry (head units): finish() widens it to the skin grid, splits the skin weights along it, closes
        # the lips in the bind pose and lines it with teeth, a tongue and a dark pocket (see mouth_parts)
        hf, hu = j.get('hinge', (-0.2, -0.3))
        lm['slot'] = dict(F=F, s=s, f0=f0, u0=u0, f1=tipf, f2=f1, u2=u1, t=mo['t'], w=half[0] / s, hinge=(hf, hu), m=m, j=j,
                          prim=prim, teeth=p.get('teeth'), bone=bone, jaw=jaw_bone or bone, t_eff=mo['t'], close=0.0)
    # nose
    n = p.get('nose')
    if n and n.get('kind'):
        k = n['kind']
        if k == 'disc' and m:
            tip = F.p(0, (m['start'] + m['len']) * s, m['u1'] * s)
            r = n['r'] * s; dp = n.get('depth', 0.15) * s
            c0 = tip + F.fwd * (m['tip'] * s - dp * 0.6)
            disc = tube([c0, c0 + F.fwd * dp * 0.7, c0 + F.fwd * dp], [(r * 1.0, r * 0.82), (r * 0.98, r * 0.8), (r * 0.9, r * 0.72)],
                        sides=16, up=F.left, tag='nose')
            B.add(disc.rigid(bone))
            for sd in (1, -1):
                B.add(ball_part(c0 + F.fwd * dp * 1.0 + F.left * sd * r * 0.35 - F.up * r * 0.05, r * 0.2, 8, 6,
                                scale=(0.8, 0.45, 1.1), R=F.M, tag='nostril', col=shade(B.C['detail'], 0.25)).rigid(bone))
            lm['nose'] = c0 + F.fwd * dp
        elif k in ('button', 'pad') and m:
            tip = F.p(0, (m['start'] + m['len']) * s, m['u1'] * s)
            r = n['r'] * s
            if k == 'button':
                c = tip + F.fwd * m['tip'] * s * 0.72 + F.up * m['tip'] * s * n.get('u', 0.55) * 0.6
                sh = (1.25, 0.9, 0.8)
            else:
                c = tip + F.fwd * m['tip'] * s * 0.8 + F.up * m['tip'] * s * 0.25
                sh = (1.1, 0.55, 0.75)
            B.add(ball_part(c, r, 12, 8, scale=sh, R=F.M, mat='Gloss', tag='nose').rigid(bone))
            for sd in (1, -1):
                B.add(ball_part(c + F.fwd * r * sh[1] * 0.75 + F.left * sd * r * 0.45 - F.up * r * 0.1, r * 0.22, 6, 4,
                                scale=(1.0, 0.5, 0.7), R=F.M, tag='nostril', col=(0.01, 0.01, 0.01)).rigid(bone))
            lm['nose'] = c + F.fwd * r * sh[1]
        elif k == 'beak':
            bk = merge(dict(start=0.5, len=1.0, depth=0.5, width=0.35, hook=60, lower=0.65, u=-0.1), p.get('beak'))
            base = F.p(0, bk['start'] * s, bk['u'] * s)
            L = bk['len'] * s
            pts = curve(base, F.fwd, L, 9, bend_axis=F.left, bend=bk['hook'])
            t = np.linspace(0, 1, 9)
            w = bk['width'] * s * (1 - t) ** 0.8 + 0.02 * s; hgt = bk['depth'] * s * (1 - t) ** 0.9 + 0.02 * s
            w[-1] = hgt[-1] = 0.0
            B.add(tube(pts, np.stack([w, hgt * 0.62], 1), 10, up=F.left, mat='Gloss', tag='beak').rigid(bone))
            B.ellipsoid(base + F.up * 0.05 * s, (bk['width'] * s * 1.05, bk['depth'] * s * 0.5, bk['depth'] * s * 0.62), bone, R=F.M, tag='cere', k=0.12 * s)
            lb = base - F.up * bk['depth'] * s * 0.42
            lp = curve(lb, F.fwd - F.up * 0.08, L * bk['lower'], 6, bend_axis=F.left, bend=-8)
            t = np.linspace(0, 1, 6)
            lw = bk['width'] * s * 0.9 * (1 - t) ** 0.8 + 0.01 * s; lh = bk['depth'] * s * 0.35 * (1 - t) + 0.01 * s
            lw[-1] = lh[-1] = 0.0
            if jaw_bone and jaw_bone not in B.bones:
                B.bone(jaw_bone, F.p(0, (bk['start'] - 0.3) * s, (bk['u'] - bk['depth'] * 0.4) * s), lp[-1], bone)
            B.add(tube(lp, np.stack([lw, lh], 1), 8, up=F.left, mat='Gloss', tag='beak').rigid(jaw_bone or bone))
            lm['beak_tip'] = pts[-1]; lm['nose'] = pts[len(pts) // 2]; lm['jaw_tip'] = lp[-1]; lm['chin'] = lp[-1]
    # eyes (seated on the skin built so far), brows first so the socket carve shapes them too
    e = p.get('eyes')
    if e:
        br = e.get('brow')
        for sd in (1, -1):
            look = F.yaw(e['yaw'] * sd).pitch(e.get('pitch', 0)).fwd
            guess = F.p(sd * e['x'] * s, e['f'] * s, e['u'] * s)
            r = e['r'] * s
            c = B.surface(guess, look, depth=r * (1 - e.get('protrude', 0.4)), span=s * 1.5)
            if br:
                U = unit(F.up - look * (F.up @ look)); Sd = np.cross(look, U)
                tl = math.radians(br.get('tilt', 10)) * sd
                bc = c + U * r * br.get('lift', 0.8) + look * r * br.get('fwd', 0.05) + Sd * 0.0
                Rb = np.stack([unit(Sd * math.cos(tl) - U * math.sin(tl)), look, unit(U * math.cos(tl) + Sd * math.sin(tl))], 1)
                B.ellipsoid(bc, (r * br.get('len', 1.25) * 0.8, r * 0.6, br['r'] * s), bone, R=Rb, tag='brow', k=br.get('k', 0.25) * s)
            eye = B.eye(c, r, look, rgb(e['iris']) if isinstance(e['iris'], str) else e['iris'], bone=bone, pupil=e.get('pupil', 'round'),
                        sclera=rgb(e['sclera']) if isinstance(e.get('sclera'), str) else e.get('sclera'), iris_deg=e.get('iris_deg', 42),
                        pupil_frac=e.get('pupil_frac', 0.45), lid=e.get('lid', 0.25), low=e.get('low', 0.1), tilt=e.get('tilt', 0),
                        side_sign=sd, glow=e.get('glow', False), liner=e.get('liner', 0.0))
            lm['eye_' + side(sd)] = eye
    # ears
    ea = p.get('ears')
    if ea and ea.get('kind'):
        pointed = dict(pointed=1.0, round=0.0, long=0.35, fin=0.6).get(ea['kind'], 1.0)
        for sd in (1, -1):
            lat = F.left * sd
            guess = F.p(sd * ea['x'] * s, ea['f'] * s, ea['u'] * s)
            out = unit(lat * ea['x'] + F.up * ea['u'])
            L = ea['len'] * s
            base = B.surface(guess, out, depth=L * 0.14, span=s * 1.5)
            oa, ba = math.radians(ea['out']), math.radians(ea['back'])
            d = unit(F.up * math.cos(oa) + lat * math.sin(oa))
            d = unit(d * math.cos(ba) - F.fwd * math.sin(ba))
            op = math.radians(ea.get('open', 30))
            nrm = unit(F.fwd * math.cos(op) + lat * math.sin(op))
            ear = shell(base, d, nrm, L, ea['w'] * s * 0.5, cup=ea.get('cup', 0.35), thick=ea.get('thick', 0.25),
                        curl=ea.get('curl', 0.0), pointed=pointed, tag='ear', inner_tag='ear_inner')
            eb = bone
            if ea.get('bone', True):
                eb = B.bone('ear_' + side(sd), base, base + d * L * 0.6, bone)
            B.add(ear.rigid(eb))
            lm['ear_' + side(sd)] = base
    ch = p.get('cheeks')
    if ch:
        for sd in (1, -1):
            B.ellipsoid(F.p(sd * ch['x'] * s, ch['f'] * s, ch['u'] * s), np.asarray(ch['r']) * s, bone, R=F.M, tag='cheek', k=ch.get('k', 0.25) * s)
    lm['frame'] = F; lm['size'] = s
    B.lm['head'] = lm
    return lm


# ====================================================================== mouths
# A slit mouth (head() mouth kind 'slit') becomes a real split at finish(): the slit is widened to ~2 skin-grid cells
# (a thinner one is fused shut by the mesher, so the lips could only stretch), the skin under its mid-line follows
# 'jaw' fully from the mouth corners forward (blending to the head round the corners and under the throat only), the
# lips are pressed together in the bind pose (so jaw rotation 0 = closed, x > 0 opens), and the slit is lined with a
# dark pocket, gums and lips, teeth on both jaws and a tongue. A definition that installs its own jaw weighting
# (replaces B._body_weights) or sets B.auto_mouth = False owns its mouth: then only the head's declared teeth are built.
def slot_u(sl, f):
    """Height (head units) of the mouth slit's mid-line at f (head units forward of the cranium centre)."""
    return sl['u0'] + (np.asarray(f, float) - sl['f0']) * (sl['u2'] - sl['u0']) / (sl['f2'] - sl['f0'])


def slot_half_width(c, f):
    """Half-width (head units) of a muzzle / jaw limb (head()'s muzzle / jaw dict) at f."""
    u = np.clip((np.asarray(f, float) - c['start']) / max(c['len'], 1e-6), 0, 1)
    return (c['base'] + (c['tip'] - c['base']) * u) * (c.get('squash') or (1, 1))[0]


TEETH_COL = np.array([0.85, 0.8, 0.68])
MOUTH_COLS = dict(pocket='#3a1014', gums='#8a3440', tongue='#c0505c', lips=None)   # lips None: the detail colour, darkened


def mouth_parts(B, sl, auto=True):
    """Teeth and tongue inside the slit sl (B.lm['head']['slot'], after finish() widened it): the head's declared teeth
    (HEAD_BASE teeth: upper / lower row counts, len, r, fangs=(len, r)), default rows on both jaws when neither the head
    nor a feature made any (parts tagged 'teeth'), and a tongue lying on the jaw when no part is tagged 'tongue'.
    auto=False (the definition owns the mouth): only the declared teeth. Every piece has a fixed colour."""
    F, s, t = sl['F'], sl['s'], sl['t_eff']; m, j = sl['m'], sl['j']
    decl = dict(sl.get('teeth') or {})
    col = decl.get('col', TEETH_COL)
    col = rgb(col) if isinstance(col, str) else np.asarray(col, float)
    f_a, f_b = sl['f0'] + 0.1, sl['f1'] - 0.2 * m['tip'] - 0.12
    if f_b <= f_a + 0.05: f_b = f_a + 0.05

    def row(n, c, lower):
        pts = []
        for q in np.linspace(0.12, 1.0, max(1, (n + 1) // 2)):
            f = f_a + q * (f_b - f_a)
            u = slot_u(sl, f) + (-0.5 if lower else 0.5) * t
            for sd in (1, -1): pts.append(F.p(sd * slot_half_width(c, f) * 0.7 * s, f * s, u * s))
        return pts
    had = any(p is not None and p.tag == 'teeth' for p in B.parts)
    up_n, lo_n = decl.get('upper') or 0, decl.get('lower') or 0
    if auto and not had:  # every mouth gets both rows; long fangs are the head preset's or a feature's business
        up_n, lo_n = up_n or 10, lo_n or 8
    ln, r = decl.get('len', 0.085), decl.get('r', 0.03)
    if up_n: B.add(teeth_row(row(up_n, m, False), ln * s, r * s, down=-F.up, col=col).rigid(sl['bone']))
    if lo_n: B.add(teeth_row(row(lo_n, j, True), ln * 0.85 * s, r * s, down=F.up, col=col).rigid(sl['jaw']))
    if decl.get('fangs'):
        fl, fr = decl['fangs']
        f = f_b - 0.08
        for sd in (1, -1):
            u = slot_u(sl, f)
            B.add(horn(F.p(sd * slot_half_width(m, f) * 0.66 * s, f * s, (u + 0.5 * t) * s), -F.up + F.fwd * 0.12, fl * s, fr * s,
                       bend_axis=F.left, bend=-10, n=5, sides=6, tag='teeth', col=col).rigid(sl['bone']))
    if auto and not any(p is not None and p.tag == 'tongue' for p in B.parts):
        fs = np.linspace(sl['f0'] + 0.08, max(sl['f0'] + 0.2, f_b - 0.1), 7)
        pts = [F.p(0, f * s, (slot_u(sl, f) - 0.5 * t - 0.025) * s) for f in fs]
        wr = np.array([slot_half_width(j, f) for f in fs]) * 0.55 * s; wr[-1] *= 0.55
        tg = tube(pts, np.stack([np.full(7, 0.06 * s), wr], 1), 10, up=F.up, tag='tongue', col=rgb(MOUTH_COLS['tongue']))
        B.add(tg.rigid(sl['jaw']))


def mouth_painter(B, sl):
    """Dark pocket inside the slit (gums toward the front), a dark lip line round it."""
    F, s, prim = sl['F'], sl['s'], sl['prim']
    T = sl['t_eff'] * s
    cols = {k: rgb(v) for k, v in MOUTH_COLS.items() if v}
    lips = cols.get('lips', shade(B.C['detail'], 0.45))

    def fn(pc):
        face = pc.tag('head', 'muzzle', 'jaw', 'cheek', 'brow')
        d = prim.dist(pc.P) / T
        f = ((pc.P - F.o) @ F.fwd) / s
        inside = face * (1 - sstep(0.1, 0.4, d))
        pc.put(mix(cols['gums'], cols['pocket'], sstep(sl['f1'] - 0.5, sl['f0'] + 0.2, f)), inside)
        pc.put(lips, face * sstep(0.1, 0.4, d) * (1 - sstep(0.6, 1.3, d)) * 0.85)
    return fn


def jaw_split(B, V, W, names):
    """Skin weights of the body skin V split along the mouth slit: everything under the slit's mid-line follows the
    jaw fully from the mouth corner forward, fading back to the head toward the hinge (the throat); returns W."""
    sl = (B.lm.get('head') or {}).get('slot')
    if not sl or sl['jaw'] == sl['bone'] or sl['jaw'] not in names or sl['bone'] not in names: return W
    F, s, t = sl['F'], sl['s'], sl['t_eff']
    ih, ij = names.index(sl['bone']), names.index(sl['jaw'])
    q = (np.asarray(V, float) - F.o) / s; f, u = q @ F.fwd, q @ F.up
    jw = sstep(0.3 * t, -0.3 * t, u - slot_u(sl, f)) * sstep(sl['hinge'][0], sl['f0'], f)
    tot = W[:, ih] + W[:, ij]
    W[:, ij] = tot * jw; W[:, ih] = tot * (1 - jw)
    return W


def _bone_x(b):
    """World direction of a bone's local X as Beast._armature sets it (automatic roll)."""
    d = unit(b['tail'] - b['head'])
    if b['roll'] is not None: return unit(np.cross(d, np.asarray(b['roll'], float)))
    if abs(d[0]) < 0.75: return unit(np.array([1.0, 0, 0]) - d * d[0])
    return unit(np.cross(d, [0, 0, 1.0]))


# ====================================================================== posing
class Poser:
    """Poses the rig for one frame of a clip. Everything is in the authored frame (the same units the plan built the
    body in); the final uniform scale is applied internally. Operations accumulate on top of the rest pose:

      P.rot(b, x, y, z)            rotate bone b about its own local axes (degrees, XYZ order; see CONVENTIONS)
      P.rot2(base, x, y, z)        symmetric pair: base_L gets (x, y, z), base_R gets (x, -y, -z)
      P.move(b, dx, dy, dz)        translate b (and its children) by a world offset
      P.point(b, d)                swing b so it points along world direction d (no twist)
      P.aim(b, target)             point b at a world point
      P.ik(upper, lower, target, pole)  two-bone IK: lower's tail reaches target, the middle joint bends toward pole
      P.orient(b, R) / P.keep(b)   give b a world rotation (3x3) / keep its rest world rotation (feet flat on the ground)
      P.rot_world(b, axis, deg)    rotate b about a world axis through its head
      P.follow(chain, pts)         lay a bone chain along a world polyline (serpent bodies, tails driven by a path)
      P.head(b), P.tail(b), P.world(b)   posed world head / tail points and 4x4 matrix
      P.rest_head(b), P.rest_tail(b), P.len(b), P.rest_rot(b), P.rot_of(b)
      P.carry(b, p_rest) / P.carry_rot(b, R_rest)   a rest-pose point / rotation carried along by b's current pose
    """
    def __init__(self, B, rig):
        self.B = B; self.s = B.scale
        self.names = list(B.order)
        self.parent = {n: B.bones[n]['parent'] for n in self.names}
        bones = rig.data.bones
        self.rest = {n: bones[n].matrix_local.copy() for n in self.names}
        self.rest_inv = {n: m.inverted() for n, m in self.rest.items()}
        self.blen = {n: bones[n].length / self.s for n in self.names}
        kids = {n: [] for n in self.names}
        for n in self.names:
            if self.parent[n]: kids[self.parent[n]].append(n)
        self.desc = {}
        for n in reversed(self.names):
            self.desc[n] = [n] + [d for k in kids[n] for d in self.desc[k]]
        self.reset()

    def reset(self):
        self.q = {n: Quaternion() for n in self.names}
        self.l = {n: Vector() for n in self.names}
        self._w = {}

    def _dirty(self, b):
        for n in self.desc[b]: self._w.pop(n, None)

    def _base(self, b):
        p = self.parent[b]
        if p is None: return self.rest[b]
        return self.world_m(p) @ self.rest_inv[p] @ self.rest[b]

    def world_m(self, b):
        m = self._w.get(b)
        if m is None:
            m = self._base(b) @ Matrix.Translation(self.l[b]) @ self.q[b].to_matrix().to_4x4()
            self._w[b] = m
        return m

    def world(self, b):
        m = np.array(self.world_m(b)); m[:3, 3] /= self.s
        return m

    def head(self, b):
        return np.array(self.world_m(b).translation) / self.s

    def tail(self, b):
        return np.array(self.world_m(b) @ Vector((0, self.blen[b] * self.s, 0))) / self.s

    def rest_head(self, b):
        return self.B.bhead(b)

    def rest_tail(self, b):
        return self.B.btail(b)

    def len(self, b):
        return self.blen[b]

    def rot(self, b, x=0.0, y=0.0, z=0.0):
        if b not in self.q: return
        self.q[b] = self.q[b] @ Euler((math.radians(x), math.radians(y), math.radians(z)), 'XYZ').to_quaternion()
        self._dirty(b)

    def rot2(self, base, x=0.0, y=0.0, z=0.0):
        self.rot(base + '_L', x, y, z); self.rot(base + '_R', x, -y, -z)

    def move(self, b, dx=0.0, dy=0.0, dz=0.0):
        if b not in self.q: return
        R = self._base(b).to_3x3()
        self.l[b] = self.l[b] + R.inverted() @ (Vector((dx, dy, dz)) * self.s)
        self._dirty(b)

    def point(self, b, d):
        R = self._base(b).to_3x3()
        loc = R.inverted() @ Vector(tuple(float(x) for x in d))
        if loc.length < 1e-9: return
        self.q[b] = Vector((0, 1, 0)).rotation_difference(loc.normalized())
        self._dirty(b)

    def aim(self, b, target):
        self.point(b, np.asarray(target, float) - self.head(b))

    def ik(self, upper, lower, target, pole):
        """Two-bone IK; returns the middle joint's position."""
        a = self.head(upper); t = np.asarray(target, float)
        L1, L2 = self.blen[upper], self.blen[lower]
        d = t - a; D = float(np.linalg.norm(d)); dn = d / max(D, 1e-9)
        D = min(max(D, abs(L1 - L2) * 1.01 + 1e-5), (L1 + L2) * 0.9995)
        ca = (L1 * L1 + D * D - L2 * L2) / (2 * L1 * D); A = math.acos(max(-1.0, min(1.0, ca)))
        pl = np.asarray(pole, float); pl = pl - dn * (pl @ dn)
        if np.linalg.norm(pl) < 1e-6: pl = np.cross(dn, [1.0, 0, 0])
        pl = unit(pl)
        knee = a + L1 * (math.cos(A) * dn + math.sin(A) * pl)
        self.point(upper, knee - a)
        self.point(lower, (a + dn * D) - self.head(lower))
        return knee

    def orient(self, b, R):
        base = self._base(b).to_3x3()
        self.q[b] = (base.inverted() @ Matrix([list(r) for r in np.asarray(R, float)])).to_quaternion()
        self._dirty(b)

    def keep(self, b):
        self.orient(b, np.array(self.rest[b].to_3x3()))

    def rot_world(self, b, axis, deg):
        Rc = self.world_m(b).to_3x3()
        self.orient(b, np.array(Matrix.Rotation(math.radians(deg), 3, Vector(tuple(unit(axis))))) @ np.array(Rc))

    def carry(self, b, p_rest):
        """Where the rest-pose world point p_rest is now, carried rigidly by bone b's current pose."""
        loc = self.rest_inv[b] @ Vector(tuple(float(x) * self.s for x in p_rest))
        return np.array(self.world_m(b) @ loc) / self.s

    def carry_rot(self, b, R_rest):
        """A rest-pose world rotation (3x3) carried by bone b's current pose (e.g. a sword's rest orientation)."""
        Rc = np.array(self.world_m(b).to_3x3()); R0 = np.array(self.rest[b].to_3x3())
        return Rc @ R0.T @ np.asarray(R_rest, float)

    def follow(self, chain, pts, move=True, roll=None):
        """Lay the bone chain (parent first) along the polyline pts (world points, dense enough to be smooth): the
        first bone's head is moved onto pts[0] (move=False keeps it where its parent puts it), then each bone is aimed
        at the point of the polyline that lies exactly one bone length from its head, walking forward along the line,
        so the bones stay on the curve however it bends. Serpent bodies, tails and whips driven by a path function.
        roll: optional degrees per bone, twisted about the bone's own axis after aiming it (children inherit the twist,
        so roll the first bone to turn the whole chain over)."""
        pts = np.asarray(pts, float)
        if move:
            d = pts[0] - self.head(chain[0]); self.move(chain[0], *d)
        j = 0
        for b in chain:
            h = self.head(b); L = self.blen[b]
            k = j
            while k < len(pts) - 1 and np.linalg.norm(pts[k + 1] - h) < L: k += 1
            if k >= len(pts) - 1:  # ran off the end: keep the last direction
                self.point(b, pts[-1] - pts[-2])
                if roll is not None and roll[chain.index(b)]: self.rot(b, y=roll[chain.index(b)])
                continue
            # the crossing lies on the segment pts[k] -> pts[k + 1]: solve |a + u (b - a) - h| = L for u
            a, c = pts[k], pts[k + 1]; e = c - a; w = a - h
            A = e @ e; Bq = 2 * (w @ e); Cq = w @ w - L * L
            disc = max(Bq * Bq - 4 * A * Cq, 0.0)
            u = min(1.0, max(0.0, (-Bq + math.sqrt(disc)) / (2 * A))) if A > 1e-12 else 0.0
            self.aim(b, a + e * u)
            if roll is not None and roll[chain.index(b)]: self.rot(b, y=roll[chain.index(b)])
            j = k

    def rest_rot(self, b):
        """Bone b's rest world rotation (3x3: columns = its local x, y, z axes)."""
        return np.array(self.rest[b].to_3x3())

    def rot_of(self, b):
        """Bone b's current world rotation (3x3)."""
        return np.array(self.world_m(b).to_3x3())


# small timing helpers for clips
def ease(x):
    """Smooth 0..1 ramp (cubic ease in-out), clamped."""
    x = min(1.0, max(0.0, x)); return x * x * (3 - 2 * x)


def ramp(t, a, b):
    """0 before a, 1 after b, eased in between."""
    return ease((t - a) / max(b - a, 1e-6))


def pulse(t, a, b, c):
    """0 at a, rises to 1 at b, back to 0 at c (eased)."""
    return ramp(t, a, b) if t < b else 1 - ramp(t, b, c)


def wave(t, phase=0.0, cycles=1.0):
    """sin(2 pi (cycles t + phase)): loops cleanly for integer cycles."""
    return math.sin(2 * math.pi * (cycles * t + phase))


def attack_curve(t, wind=0.57, strike=0.7):
    """(anticipation, strike) weights for an Attack clip: anticipation eases in until `wind` (the wind-up), then the
    strike snaps in by `strike` while anticipation releases; both ease back to 0 (the Idle pose) by t = 1."""
    if t <= wind: return ease(t / wind), 0.0
    if t <= strike:
        u = (t - wind) / (strike - wind)
        return 1 - ease(u), ease(u * 1.4)
    return 0.0, 1 - ease((t - strike) / (1 - strike))


def keyframes(t, keys, easing=None):
    """Blend between key poses: keys = [(time, {name: value}), ...] sorted by time (0..1). Values may be floats,
    numpy vectors or 3x3 rotation matrices (np arrays of shape (3, 3), blended by quaternion slerp). Returns the dict
    at t, eased (cubic in-out by default) between the two keys around it. A missing name keeps the previous key's value.
    Attack clips: keys like [(0, idle), (0.57, windup), (0.66, strike), (0.75, follow), (1, idle)]."""
    easing = easing or ease
    if t <= keys[0][0]: return dict(keys[0][1])
    for i in range(len(keys) - 1):
        t0, a = keys[i]; t1, b = keys[i + 1]
        if t <= t1:
            u = easing((t - t0) / max(t1 - t0, 1e-9))
            out = dict(a)
            for k, vb in b.items():
                va = a.get(k, vb)
                if isinstance(vb, np.ndarray) and vb.shape == (3, 3):
                    qa = Matrix(va.tolist()).to_quaternion(); qb = Matrix(vb.tolist()).to_quaternion()
                    out[k] = np.array(qa.slerp(qb, u).to_matrix())
                else:
                    out[k] = np.asarray(va) * (1 - u) + np.asarray(vb) * u if isinstance(vb, np.ndarray) else va * (1 - u) + vb * u
            return out
    return dict(keys[-1][1])


def look_rot(fwd, up=(0, 0, 1)):
    """3x3 world rotation of a bone whose +Y points along fwd and whose +Z leans toward up (for Poser.orient)."""
    y = unit(fwd); z = np.asarray(up, float); z = unit(z - y * (z @ y)) if abs(z @ y) < 0.999 else unit(np.cross(y, [1.0, 0, 0]))
    x = np.cross(y, z)
    return np.stack([x, y, z], 1)


# ====================================================================== ground contact on the posed skin
# finish() keeps the finished skin as B.probe (every vertex with its top-4 bone weights) while it bakes the clips, so a
# clip function can see where its posed skin is, not only its bones: tails and dying bodies used to sink into the
# ground unnoticed. These work on that probe (authored metres, like everything the Poser does).
def skinned(P, pr, sel=None):
    """Posed positions (authored metres) of the probed skin vertices sel (index array; None = all): linear blend
    skinning with the Poser's current bone matrices, as Blender's armature modifier and three.js deform the mesh."""
    M = np.stack([np.array(P.world_m(n) @ P.rest_inv[n])[:3] for n in pr['names']])
    V_, o, W = (pr['V'], pr['order'], pr['W']) if sel is None else (pr['V'][sel], pr['order'][sel], pr['W'][sel])
    return np.einsum('nk,nkij,nj->ni', W, M[o], V_) / P.s


def carried(pr, bones, thresh=0.5):
    """Indices of the probed vertices carried (summed skin weight > thresh) by `bones` (cached per bone set)."""
    key = (tuple(sorted(bones)), thresh)
    if key not in pr['masks']:
        idx = [i for i, n in enumerate(pr['names']) if n in set(bones)]
        pr['masks'][key] = np.nonzero((pr['W'] * np.isin(pr['order'], idx)).sum(1) > thresh)[0]
    return pr['masks'][key]


def lift_chain(P, B, chain, floor):
    """Swing each bone of chain (parent first) up about the level axis across it, just enough that the lowest skin it
    carries (with everything hanging from it) stays at `floor` (authored metres) or above: a tail dragging through the
    ground, a toe curled into it, a dead head. A bone already clear is left alone, so this only ever corrects; a chain
    lying on the ground ends up following it: each bone answers for its own skin only (a head lifted for its own
    sake, not for an ear lying further down), parent first. Returns True if it moved anything."""
    pr = B.probe; moved = False
    for b in chain:
        if b not in P.q: continue
        sel = carried(pr, [b])
        if not len(sel): continue
        for _ in range(3):
            p = skinned(P, pr, sel); i = int(np.argmin(p[:, 2])); dz = floor - p[i, 2]
            if dz <= 1e-5: break
            lev = p[i] - P.head(b); lh = math.hypot(lev[0], lev[1])
            if lh < 1e-4: break
            P.rot_world(b, unit(np.cross(lev, V(0, 0, 1))), math.degrees(math.asin(min(1.0, dz / lh))) * 1.02)
            moved = True
    return moved


def lift_root(P, B, bones=None, floor=0.0):
    """Raise the whole creature (its root bones) until the skin carried by `bones` (None = all of it) is at `floor`
    (authored metres) or above. Returns the lift."""
    sel = carried(B.probe, bones) if bones else None
    dz = floor - float(skinned(P, B.probe, sel)[:, 2].min())
    if dz > 0:
        for r in B.roots(): P.move(r, 0, 0, dz)
    return max(dz, 0.0)


def rest_on_ground(P, B, bones, floor=0.0, w=1.0):
    """Move the creature up or down (by w of the way) until the lowest skin carried by `bones` touches `floor`: a dead
    body lying ON the ground, neither in it nor above it. Returns the move."""
    dz = (floor - float(skinned(P, B.probe, carried(B.probe, bones))[:, 2].min())) * w
    for r in B.roots(): P.move(r, 0, 0, dz)
    return dz


def _smooth_env(raw, loop, k=2):
    """A smooth envelope over a per-frame lift (frames 0..n): dilated by k frames, Gaussian-blurred, never below raw.
    Loops wrap round (the last frame repeats the first)."""
    raw = np.asarray(raw, float)
    if not raw.any(): return raw
    if loop:
        r = raw[:-1]; n = len(r)
        dil = np.max([np.roll(r, j) for j in range(-k, k + 1)], 0)
        g = np.exp(-0.5 * (np.arange(-2 * k, 2 * k + 1) / max(k, 1)) ** 2); g /= g.sum()
        env = sum(w * np.roll(dil, j) for j, w in zip(range(-2 * k, 2 * k + 1), g))
        env = np.maximum(env, r)
        return np.r_[env, env[0]]
    pad = np.pad(raw, 3 * k, mode='edge')
    dil = np.max([np.roll(pad, j) for j in range(-k, k + 1)], 0)
    g = np.exp(-0.5 * (np.arange(-2 * k, 2 * k + 1) / max(k, 1)) ** 2); g /= g.sum()
    env = sum(w * np.roll(dil, j) for j, w in zip(range(-2 * k, 2 * k + 1), g))[3 * k:-3 * k]
    return np.maximum(env, raw)


# ====================================================================== the game's speeds (playback-rate check)
_GAME = None


def game_speeds(cid):
    """How fast the game moves this beast (src/world/Mobs.js SPEED by behavior, x sqrt(scale); chasing x 1.9, wardens
    x 1.6 more) with its def in src/data/mobs.js: dict(behavior, scale, boss, airborne, walk, run) - walk / run in m/s
    at the def's scale - or None when there is no def. The Walk / Run clips play at game speed / (stamped speed x
    scale) (Mobs.js clipRate, clamped to 0.5..2): author Walk for walk / scale and Run for run / scale m/s at scale 1
    to play them at 1.0. Flyers and floaters ignore the stamp."""
    global _GAME
    if _GAME is None:
        import re
        _GAME = {}
        try:
            with open(os.path.join(ROOT, 'src', 'world', 'Mobs.js'), encoding='utf-8') as f: js = f.read()
            sp = re.search(r'const SPEED = \{([^}]*)\}', js).group(1)
            speed = {k: float(v) for k, v in re.findall(r'(\w+)\s*:\s*([\d.]+)', sp)}
            with open(os.path.join(ROOT, 'src', 'data', 'mobs.js'), encoding='utf-8') as f: ds = f.read()
            heads = list(re.finditer(r'\n  (\w+): \{', ds))
            for i, h in enumerate(heads):
                body = ds[h.end():heads[i + 1].start() if i + 1 < len(heads) else len(ds)]
                bm = re.search(r"behavior:\s*'(\w+)'", body); sm = re.search(r'\bscale:\s*([\d.]+)', body)
                if not bm: continue
                b, sc = bm.group(1), float(sm.group(1)) if sm else 1.0
                v = speed.get(b, 2.5) * math.sqrt(sc); boss = b == 'warden'
                _GAME[h.group(1)] = dict(behavior=b, scale=sc, boss=boss, airborne=b in ('flyer', 'floater'),
                                         walk=v, run=v * 1.9 * (1.6 if boss else 1.0))
        except Exception as e:  # the game files moved: the check just says so
            warn(f'game speeds unavailable ({type(e).__name__}: {e})')
    return _GAME.get(cid)


# ====================================================================== build pipeline
def seg_dist(P, a, b):
    ab = b - a; u = np.clip(((P - a) @ ab) / max(ab @ ab, 1e-12), 0, 1)
    return np.linalg.norm(P - (a + np.outer(u, ab)), axis=1)


def vertex_normals(V, T):
    fn = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
    N = np.zeros_like(V)
    for k in range(3): np.add.at(N, T[:, k], fn)
    return unit(N)


def triangulate(faces):
    out = []
    for f in faces:
        for i in range(1, len(f) - 1): out.append((f[0], f[i], f[i + 1]))
    return np.array(out, np.int64)


def _reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS


def decimate(V, T, target):
    """Blender's collapse decimation (X-symmetric) of a triangle mesh down to about `target` triangles."""
    if len(T) <= target: return V, T
    me = bpy.data.meshes.new('_dec'); me.from_pydata(V.tolist(), [], T.tolist()); me.update()
    ob = bpy.data.objects.new('_dec', me); bpy.context.scene.collection.objects.link(ob)
    mod = ob.modifiers.new('d', 'DECIMATE'); mod.ratio = float(target) / len(T)
    mod.use_symmetry = True; mod.symmetry_axis = 'X'
    dg = bpy.context.evaluated_depsgraph_get(); ev = ob.evaluated_get(dg); m2 = ev.to_mesh()
    m2.calc_loop_triangles()
    V2 = np.empty(len(m2.vertices) * 3); m2.vertices.foreach_get('co', V2)
    T2 = np.empty(len(m2.loop_triangles) * 3, np.int64); m2.loop_triangles.foreach_get('vertices', T2)
    ev.to_mesh_clear(); bpy.data.objects.remove(ob); bpy.data.meshes.remove(me)
    return V2.reshape(-1, 3), T2.reshape(-1, 3)


_FIB = None


def vertex_ao(V, T, N, dist, rays=24, skip=None):
    """Hemisphere ambient occlusion per vertex (1 open .. 0 enclosed) by ray casting against the whole mesh."""
    global _FIB
    if _FIB is None or len(_FIB) != rays * 2:
        n = rays * 2; i = np.arange(n) + 0.5
        phi = np.arccos(1 - 2 * i / n); th = math.pi * (1 + 5 ** 0.5) * i
        _FIB = np.stack([np.cos(th) * np.sin(phi), np.sin(th) * np.sin(phi), np.cos(phi)], 1)
    bvh = BVHTree.FromPolygons(V.tolist(), T.tolist(), all_triangles=True)
    ao = np.ones(len(V))
    eps = dist * 0.004
    for i in range(len(V)):
        if skip is not None and skip[i]: continue
        n = N[i]; cs = _FIB @ n; sel = cs > 0.08
        o = Vector(V[i] + n * eps); occ = 0.0; tot = 0.0
        for d, c in zip(_FIB[sel], cs[sel]):
            hit = bvh.ray_cast(o, Vector(d), dist)
            tot += c
            if hit[0] is not None: occ += c * (1 - hit[3] / dist) ** 0.5
        ao[i] = 1 - occ / max(tot, 1e-9)
    return ao


def cavity(V, T, N):
    """0..1 crease measure: how far a vertex sits below the average of its neighbours, relative to edge length."""
    E = mesh_edges(T); n = len(V)
    acc = np.zeros_like(V); cnt = np.zeros(n)
    np.add.at(acc, E[:, 0], V[E[:, 1]]); np.add.at(acc, E[:, 1], V[E[:, 0]])
    np.add.at(cnt, E[:, 0], 1); np.add.at(cnt, E[:, 1], 1)
    lap = acc / np.maximum(cnt, 1)[:, None] - V
    el = np.linalg.norm(V[E[:, 0]] - V[E[:, 1]], axis=1); le = np.zeros(n); np.add.at(le, E[:, 0], el); np.add.at(le, E[:, 1], el)
    le = le / np.maximum(cnt, 1)
    c = _dot(lap, N) / np.maximum(le, 1e-6)
    return sstep(0.04, 0.35, c)


class Beast(_BeastModel):
    """Build context for one creature (modelling API in _BeastModel, build pipeline here). See the module docstring."""
    def _tag_weights(self, M):
        tags = {}
        for j, p in enumerate(self.S.adds()):
            tags[p.tag] = tags.get(p.tag, 0) + M[:, j]
        return tags

    def _skin(self, h):
        t0 = time.time()
        Fg, org = self.S.grid(h)
        V, Q = surface_nets(Fg, org, h)
        d02 = np.linalg.norm(V[Q[:, 0]] - V[Q[:, 2]], axis=1); d13 = np.linalg.norm(V[Q[:, 1]] - V[Q[:, 3]], axis=1)
        a = d02 <= d13
        T = np.concatenate([Q[a][:, [0, 1, 2]], Q[a][:, [0, 2, 3]], Q[~a][:, [0, 1, 3]], Q[~a][:, [1, 2, 3]]])
        V = project(self.S, V, h, 2)
        E = mesh_edges(T)
        V = laplacian(V, E, len(V), 0.5, 2); V = project(self.S, V, h, 1)
        N = unit(grad(self.S, V, h * 0.5))
        if self.details:
            M = self.S.membership(V, h); tags = self._tag_weights(M)
            disp = np.zeros(len(V))
            for fn, tg, where in self.details:
                w = np.ones(len(V)) if tg is None else np.clip(sum(tags.get(t, 0) for t in tg), 0, 1)
                if where is not None: w = w * where(V, N)
                disp += fn(V, N) * w
            V = V + N * disp[:, None]
        log(f'skin: grid {Fg.shape} h={h * 1000:.1f}mm -> {len(V)} verts {len(T)} tris ({time.time() - t0:.1f}s)')
        return V, T

    def _deform_bones(self):
        return [n for n in self.order if self.bones[n]['deform']]

    def _nearest_bone(self, P, names):
        D = np.stack([seg_dist(P, self.bones[n]['head'], self.bones[n]['tail']) for n in names], 1)
        return D.argmin(1)

    def _split(self, P, names):
        """Soft split of points between bones by distance to their segments (rows sum to 1)."""
        D = np.stack([seg_dist(P, self.bones[n]['head'], self.bones[n]['tail']) for n in names], 1)
        sig = 0.3 * np.mean([np.linalg.norm(self.bones[n]['tail'] - self.bones[n]['head']) for n in names]) + 1e-6
        w = np.exp(-(D - D.min(1, keepdims=True)) / sig)
        return w / w.sum(1, keepdims=True)

    def _body_weights(self, V, T, M):
        names = self._deform_bones(); idx = {n: i for i, n in enumerate(names)}
        W = np.zeros((len(V), len(names)))
        for j, p in enumerate(self.S.adds()):
            bl = [b for b in p.bones if b in idx]
            if not bl: continue
            if len(bl) == 1: W[:, idx[bl[0]]] += M[:, j]; continue
            w = self._split(V, bl)
            for k, b in enumerate(bl): W[:, idx[b]] += M[:, j] * w[:, k]
        empty = W.sum(1) < 1e-6
        if empty.any():
            nb = self._nearest_bone(V[empty], names); W[np.nonzero(empty)[0], nb] = 1
        if self.weight_smooth:
            W = laplacian(W, mesh_edges(T), len(V), 0.5, self.weight_smooth)
        return jaw_split(self, V, W, names)   # after the smoothing: the lips part along the slit, not across a blur

    def _part_weights(self, part):
        names = self._deform_bones(); idx = {n: i for i, n in enumerate(names)}
        W = np.zeros((len(part.V), len(names)))
        if part.bone:
            b = part.bone
            while b and b not in idx: b = self.bones[b]['parent']  # a non-deform bone: its nearest deforming ancestor
            if b is None: raise ValueError(f'part bone {part.bone} has no deforming ancestor')
            W[:, idx[b]] = 1
        elif part.bones:
            bl = [b for b in part.bones if b in idx]
            w = self._split(part.V, bl)
            if part.falloff != 4.0: w = w ** (part.falloff / 4.0); w /= w.sum(1, keepdims=True)
            for k, b in enumerate(bl): W[:, idx[b]] = w[:, k]
        else:
            c = part.V.mean(0, keepdims=True)
            W[:, self._nearest_bone(c, names)[0]] = 1
        return W

    def finish(self, preview=True):
        """Mesh, weight, paint, scale, rig, animate, export and check the beast; render its previews."""
        t0 = time.time()
        assert len(self.order) <= 40, f'{len(self.order)} bones (max 40)'
        names = self._deform_bones()
        _reset_scene()
        h = self.res or self.H / 110
        self._prepare_mouth(h)
        # ---- skin mesh, decimated to what the parts leave of the triangle budget
        Vb, Tb = self._skin(h)
        parts = [p for p in self.parts if p is not None and len(p.V)]
        ptris = sum(p.tris() for p in parts)
        target = max(2000, self.tri_budget - ptris - 150)
        Vb, Tb = decimate(Vb, Tb, target)
        by = {}
        for p in parts: by[p.tag] = by.get(p.tag, 0) + p.tris()
        log(f'skin decimated to {len(Tb)} tris; parts {ptris} tris: ' + ', '.join(f'{k} {v}' for k, v in sorted(by.items(), key=lambda kv: -kv[1])))
        if ptris > 0.45 * self.tri_budget: warn(f'accessory parts use {ptris} of {self.tri_budget} tris: the body skin gets coarse')
        Nb = vertex_normals(Vb, Tb)
        M = self.S.membership(Vb, h)
        tags_b = self._tag_weights(M)
        Wb = self._body_weights(Vb, Tb, M)
        # ---- merge the parts
        V = [Vb]; faces = [tuple(f) for f in Tb.tolist()]; fmat = ['Skin'] * len(Tb); fsmooth = [True] * len(Tb)
        Ws = [Wb]; fixed = [np.full((len(Vb), 3), np.nan)]; aoskip = [np.zeros(len(Vb), bool)]
        tag_list, sizes, part_faces = [tags_b], [len(Vb)], []
        o = nb = len(Vb)
        for p in parts:
            n = len(p.V)
            V.append(p.V); Ws.append(self._part_weights(p))
            part_faces += list(range(len(faces), len(faces) + len(p.F)))
            faces += [tuple(i + o for i in f) for f in p.F]
            fmat += [p.mat] * len(p.F); fsmooth += [p.smooth] * len(p.F)
            fixed.append(p.col if p.col is not None else np.full((n, 3), np.nan))
            aoskip.append(np.full(n, not getattr(p, 'ao', True)))
            tag_list.append(p.vtags or {p.tag: np.ones(n)}); sizes.append(n)
            o += n
        V = np.concatenate(V); W = np.concatenate(Ws); fixed = np.concatenate(fixed); aoskip = np.concatenate(aoskip)
        keys = set().union(*[set(d) for d in tag_list])
        tags = {k: np.concatenate([np.broadcast_to(d.get(k, 0.0), (sz,)) for d, sz in zip(tag_list, sizes)]) for k in keys}
        T = triangulate(faces)
        N = vertex_normals(V, T)
        N[:nb] = Nb
        # ---- colour: painters, fixed part colours, eye liners, then AO and creases
        ta = time.time()
        ao = vertex_ao(V, T, N, self.H * 0.22, skip=aoskip)
        cav = np.zeros(len(V)); cav[:nb] = cavity(Vb, Tb, Nb)
        bw = {n: W[:, i] for i, n in enumerate(names)}
        pc = PaintCtx(self, V, N, tags, bw, ao, cav)
        for fn in self.painters: fn(pc)
        for c, r, amt in self.lm.get('_liners', []):
            pc.put(shade(self.C['detail'], 0.4), pc.near(c, r * 1.0, r * 1.6) * amt)
        for mname, fn in self.skin_mats:  # skin regions with a material of their own (glowing bands...)
            w = np.clip(np.broadcast_to(np.asarray(fn(pc), float), (len(V),)), 0, 1)[:nb]
            sel = np.nonzero(w[Tb].mean(1) > 0.5)[0]
            for i in sel: fmat[i] = mname
            log(f'skin material {mname}: {len(sel)} tris')
        col = pc.col
        hasfix = ~np.isnan(fixed[:, 0]); col[hasfix] = fixed[hasfix]
        shadef = (1 - self.ao_strength * (1 - ao)) * (1 - self.cav_strength * cav)
        col = np.where(aoskip[:, None], col, col * shadef[:, None])
        log(f'paint + AO {time.time() - ta:.1f}s')
        # ---- skin weights: top 4 influences
        order = np.argsort(-W, 1)[:, :4]
        Wt = np.take_along_axis(W, order, 1); Wt[Wt < 0.01] = 0
        Wt = Wt / np.maximum(Wt.sum(1, keepdims=True), 1e-9)
        V = self._close_mouth(V, Wt, order, names, nb)
        # ---- scale to the spec height
        zmin, zmax = V[:, 2].min(), V[:, 2].max()
        self.scale = s = self.H / zmax
        if zmin < -0.02 * self.H: warn(f'the model reaches {zmin:.3f} below the ground plane (feet belong on z = 0)')
        log(f'authored height {zmax:.3f} (min z {zmin:.3f}) -> scale {s:.3f}')
        Vs = V * s
        # ---- Blender objects
        rig = self._armature(s)
        ob = self._mesh_object(Vs, faces, fmat, fsmooth, col, names, order, Wt, part_faces, rig)
        self.probe = dict(V=np.c_[np.asarray(Vs, float), np.ones(len(Vs))], order=np.asarray(order), W=np.asarray(Wt, float),
                          names=list(names), masks={}, nb=nb)
        self.meta.update(id=self.id, plan=self.plan, shape=self.shape_name, height=self.H)
        for k in ('walk_speed', 'walk_stride', 'run_speed', 'run_stride'):
            if k in self.meta: self.meta[k] = round(float(self.meta[k]) * s, 3)
        # ---- clips: the plan's (and the definition's), then the shared last pass (one-shots start and end on Idle's
        # first pose, chains and the body kept above the ground, the dead resting on it)
        ta = time.time()
        P = Poser(self, rig)
        final = self._final_clips(P)
        for name, frames, fn, loop in final:
            self._bake(rig, P, name, frames, fn)
            if loop: self._loop_check(P, name, fn)
            if name in ('Walk', 'Run') and self.contacts: self._slide_check(P, name, frames, fn)
        self._gape_check(P, final)
        self._rate_check()
        rig.animation_data.action = None
        for pb in rig.pose.bones: pb.rotation_quaternion = (1, 0, 0, 0); pb.location = (0, 0, 0)
        log(f'clips baked {time.time() - ta:.1f}s: ' + ', '.join(f'{c[0]}({c[1]})' for c in self.clips))
        # ---- export + check
        os.makedirs(OUT_DIR, exist_ok=True)
        path = os.path.join(OUT_DIR, self.id + '.glb')
        bpy.context.scene['beast'] = {k: v for k, v in self.meta.items() if isinstance(v, (int, float, str))}
        export_glb(path, [rig, ob])
        info = self._report(check_glb(path, self.tri_budget))
        self.rig, self.obj, self.glb = rig, ob, path
        log(f'{self.id}: built in {time.time() - t0:.1f}s')
        if preview:
            render_previews(self)
        return info

    # ---------------------------------------------------------------- mouth (see mouth_parts)
    def _prepare_mouth(self, h):
        """Before meshing: widen a slit mouth to the skin grid, work out how far the bind pose closes it, add the teeth /
        tongue / pocket paint (unless the definition owns its mouth)."""
        sl = (self.lm.get('head') or {}).get('slot')
        if not sl: return
        own = '_body_weights' in self.__dict__ or not self.auto_mouth
        sl['own'] = own
        if not own:
            s = sl['s']; t_eff = max(sl['t'], self.mouth_cells * h / s)
            if t_eff > sl['t'] + 1e-6:
                pr = sl['prim']; pr.h = pr.h.copy(); pr.h[2] = t_eff * s * 0.5; pr.rd = t_eff * s * 0.49; pr.k = t_eff * s * 0.3
            sl['t_eff'] = t_eff
            if sl['jaw'] != sl['bone']:
                j = sl['j']; hf, hu = sl['hinge']
                fj = j['start'] + j['len'] + j['tip']                      # the front of the lower lip
                L = math.hypot(fj - hf, float(slot_u(sl, fj)) - hu)
                sl['close'] = math.degrees(t_eff / max(L, 1e-3)) * self.mouth_close
            self.painter(mouth_painter(self, sl))
        mouth_parts(self, sl, auto=not own)

    def _close_mouth(self, V, Wt, order, names, nb):
        """Press the lips together in the bind pose: the skin (and parts) following the jaw turn up about its hinge by
        the slot's close angle, so jaw rotation 0 is a closed mouth and x > 0 opens it."""
        sl = (self.lm.get('head') or {}).get('slot')
        if not sl or not sl.get('close') or sl['jaw'] not in names: return V
        jb = sl['jaw']
        fam = [n for n in names if n == jb or self._under(n, jb)]
        w = (Wt * np.isin(order, [names.index(n) for n in fam])).sum(1)
        b = self.bones[jb]
        R = rot_axis(_bone_x(b), -sl['close']); piv = b['head']
        sel = w > 1e-4
        V = V.copy()
        V[sel] += w[sel, None] * ((V[sel] - piv) @ R.T + piv - V[sel])
        n = int(((Wt * np.isin(order, [names.index(jb)])).sum(1)[:nb] > 0.5).sum())
        log(f"mouth: slit {sl['t_eff'] * sl['s'] * 1000:.1f} mm ({sl['t_eff']:.3f} head units) pressed shut by "
            f"{sl['close']:.1f} deg in the bind pose; {n} skin vertices follow the jaw")
        return V

    def _under(self, n, anc):
        p = self.bones[n]['parent']
        while p is not None:
            if p == anc: return True
            p = self.bones[p]['parent']
        return False

    # ---------------------------------------------------------------- the last pass over every clip
    def _final_clips(self, P):
        """Wrap every clip (after the plan's and the definition's own wrappers) in the shared last pass:
          1. one-shots (Attack, Hit, Death...) start on Idle's first pose and every one but Death also ends on it
             exactly (an additive correction fading in over the recovery), so the game's blends never snap;
          2. Death: the torso (B.torso) comes to rest ON the ground (moved up or down by the end of the fall);
          3. tail chains (bones tail*), B.ground_chains (and in Death B.death_chains) swing up so their skin stays
             above the ground (lift_chain);
          4. whatever skin is still under the ground lifts the whole creature (its root), per frame, smoothed over a
             few frames (a loop wraps round; one-shots end on Idle's own lift).
        Logs per clip the lowest skin point before and after, and how much each step did."""
        s = self.scale
        # the ground is where the bind pose stands: the game sets the model's lowest bind-pose point on the terrain
        # (Mobs.js useGLB), and a sole a few millimetres under z = 0 (meshing) must not lift every frame
        floor = min(0.0, float(self.probe['V'][:, 2].min()) / s)
        every = [(c, self.tail_floor) for c in self.tail_chains()] + [(list(c), f) for c, f in self.ground_chains]
        torso = [b for b in (self.torso or ('hips', 'spine', 'chest', 'body')) if b in self.bones]
        dying = every + [(list(c), 0.002) for c in list(self.death_chains) + self.hanging_chains(torso)]
        roots = self.roots()
        byname = {c[0]: c for c in self.clips}
        air = self.airborne if self.airborne is not None else bool((game_speeds(self.id) or {}).get('airborne'))
        if air:  # it hovers in the game (Mobs.js keeps flyers and floaters in the air, dead ones too): no ground here
            every, dying, torso = [], [], []

        def pose():
            return {n: (P.q[n].copy(), P.l[n].copy()) for n in self.order}

        def delta(a, b):
            d = {}
            for n in self.order:
                dq = b[n][0] @ a[n][0].inverted()
                if dq.w < 0: dq.negate()
                dl = b[n][1] - a[n][1]
                if abs(dq.w) < 1 - 1e-9 or dl.length > 1e-9: d[n] = (dq, dl)
            return d

        def apply(d, w):
            if w <= 1e-6 or not d: return
            I = Quaternion()
            for n, (dq, dl) in d.items():
                P.q[n] = I.slerp(dq, w) @ P.q[n]; P.l[n] = P.l[n] + dl * w
            P._w = {}

        idle0 = None
        if 'Idle' in byname:
            P.reset(); byname['Idle'][2](P, 0.0); idle0 = pose()

        def stages(name, fn, loop):
            corr = None
            if not loop and idle0 is not None:
                P.reset(); fn(P, 0.0); a = pose()
                P.reset(); fn(P, 1.0); b = pose()
                ws = 0.25 if name == 'Hit' else 0.18
                we = None if name == 'Death' else ((0.5, 1.0) if name == 'Hit' else (0.72, 1.0))
                corr = (delta(a, idle0), ws, delta(b, idle0) if we else None, we)

            def first(P, t):  # the creature's own pose, starting / ending on Idle's
                fn(P, t)
                if corr:
                    apply(corr[0], 1 - ramp(t, 0.0, corr[1]))
                    if corr[2] is not None: apply(corr[2], ramp(t, *corr[3]))

            def second(P, t):  # the ground: a dead body rests on it, chains swing off it
                moved = False
                if name == 'Death' and torso:
                    rest_on_ground(P, self, torso, floor + 0.002 / s, ramp(t, 0.5, 0.92))
                for ch, fl in (dying if name == 'Death' else every):
                    moved = lift_chain(P, self, ch, floor + fl / s) or moved
                return moved
            return first, second

        envs, stats = {}, {}
        for name, frames, fn, loop in sorted(self.clips, key=lambda c: c[0] != 'Idle'):  # Idle first: the others end on it
            first, second = stages(name, fn, loop)
            raw, z0s, z1s, nmoved, who = [], [], [], 0, []
            for i in range(frames + 1):
                P.reset(); first(P, i / frames)
                zz = skinned(P, self.probe)[:, 2]; k = int(np.argmin(zz))
                z0s.append(float(zz[k]) - floor); who.append(self.probe['names'][self.probe['order'][k, 0]])
                nmoved += second(P, i / frames)
                zz = skinned(P, self.probe)[:, 2]; z1 = float(zz.min()) - floor; z1s.append(z1)
                if os.environ.get('BEAST_DEBUG') and z1 * s < -0.01:
                    k = int(np.argmin(zz)); log(f'  {name} t={i / frames:.2f}: after the chains {z1 * s * 1000:+.0f} mm at vertex {k} '
                                                f"({self.probe['names'][self.probe['order'][k, 0]]} {self.probe['W'][k].round(2)})")
                raw.append(0.0 if air else max(0.0, -z1))
            env = _smooth_env(raw, loop)
            if not loop and 'Idle' in envs:  # one-shots start (and but for Death end) on Idle's first lift
                e0 = envs['Idle'][0]; m = max(2, frames // 5)
                for i in range(m + 1):
                    w = 1 - i / m
                    env[i] = env[i] * (1 - w) + e0 * w
                    if name != 'Death': env[frames - i] = env[frames - i] * (1 - w) + e0 * w
                env = np.maximum(env, raw)
            envs[name] = env
            i0 = int(np.argmin(z0s)); after = min(z + e for z, e in zip(z1s, env))
            stats[name] = dict(before_mm=round(z0s[i0] * s * 1000), at=round(i0 / frames, 2), bone=who[i0], after_mm=round(after * s * 1000),
                               chains=f'{nmoved}/{frames + 1}', lift_mm=round(float(env.max()) * s * 1000))
            msg = (f"ground {name}: lowest skin {z0s[i0] * s * 1000:+.0f} mm before the clamps (t = {i0 / frames:.2f}, {who[i0]}) -> "
                   f"{after * s * 1000:+.0f} mm; chains lifted in {nmoved} of {frames + 1} frames; body lifted up to "
                   f"{env.max() * s * 1000:.0f} mm")
            if air:
                stats[name].update(after_mm=None, airborne=True)
                msg = f"ground {name}: lowest skin {z0s[i0] * s * 1000:+.0f} mm (t = {i0 / frames:.2f}, {who[i0]}); airborne, not clamped"
            if loop and env.max() * s > 0.004:
                warn(msg + ' (a loop: the planted feet float by that much - fix the pose: belly, toes or tail under the ground)')
            else: log(msg)
        self.checks['ground'] = stats
        out = []
        for name, frames, fn, loop in self.clips:
            first, second = stages(name, fn, loop)
            env = envs[name]

            def run(P, t, first=first, second=second, env=env, frames=frames):
                first(P, t); second(P, t)
                dz = float(env[min(frames, max(0, int(round(t * frames))))])
                if dz > 0:
                    for r in roots: P.move(r, 0, 0, dz)
            out.append((name, frames, run, loop))
        # one-shots must end exactly where Idle begins
        if 'Idle' in byname:
            idle_run = next(c[2] for c in out if c[0] == 'Idle')
            P.reset(); idle_run(P, 0.0); a = {n: P.head(n) for n in self.order}
            for name, frames, run, loop in out:
                if loop or name in ('Idle', 'Death'): continue
                P.reset(); run(P, 1.0)
                gap = max(np.linalg.norm(P.head(n) - a[n]) for n in self.order) * s
                (log if gap < 0.002 else warn)(f'{name} ends on Idle\'s first pose: gap {gap * 1000:.1f} mm')
        return out

    # ---------------------------------------------------------------- checks for the build log
    def _gape_check(self, P, final):
        """How far the mouth opens at the strike (57 % of Attack: where the game lands the hit) as a fraction of the head
        length: the lower lip (the frontmost skin following the jaw, near the mid-plane) against the nearest upper lip
        point. A bite (B.bite) needs >= 25 %."""
        hd = self.lm.get('head') or {}
        jb = (hd.get('slot') or {}).get('jaw', 'jaw')
        clip = next((c for c in final if c[0] == 'Attack'), None)
        if jb not in self.bones or 'head' not in self.bones or clip is None or 'frame' not in hd: return
        pr = self.probe; F = hd['frame']; nb = pr['nb']
        Va = pr['V'][:, :3] / self.scale
        fam = [n for n in self.order if n == jb or self._under(n, jb)]
        J = carried(pr, fam); Hd = carried(pr, ['head'])
        if not len(J) or not len(Hd): return
        Js = J[J < nb] if (J < nb).any() else J
        Hs = Hd[Hd < nb] if (Hd < nb).any() else Hd
        q = Va - F.o; f = q @ F.fwd; x = q @ F.left
        band = Js[np.abs(x[Js]) < 0.3 * hd['size']]
        band = band if len(band) else Js
        lo = int(band[np.argmax(f[band])])
        up = int(Hs[np.argmin(np.linalg.norm(Va[Hs] - Va[lo], axis=1))])
        front = hd.get('beak_tip', hd.get('nose'))
        L = float(np.linalg.norm(np.asarray(front) - hd['back'])) if front is not None else 2.5 * hd['size']
        name, frames, fn, loop = clip
        gaps = []
        for i in range(frames + 1):  # signed: the upper lip above the lower one, along the posed head's up axis (a jaw
            P.reset(); fn(P, i / frames)  # turned the wrong way pushes the lower lip up through the muzzle: negative)
            p = skinned(P, pr, np.array([lo, up])); upv = P.carry_rot('head', F.M)[:, 2]
            gaps.append(float((p[1] - p[0]) @ upv))
        k = int(round(0.57 * frames)); im = int(np.argmax(gaps))
        nj = int((((pr['W'] * np.isin(pr['order'], [pr['names'].index(n) for n in fam if n in pr['names']])).sum(1))[:nb] > 0.5).sum())
        g = dict(strike=round(gaps[k] / L, 3), max=round(gaps[im] / L, 3), max_at=round(im / frames, 2), jaw_verts=nj,
                 head_mm=round(L * self.scale * 1000))
        self.checks['gape'] = g
        msg = (f"jaw: {nj} skin vertices follow it; gape at the strike (57 % of Attack) {g['strike'] * 100:.0f} % of the head "
               f"length ({g['head_mm']} mm), widest {g['max'] * 100:.0f} % at t = {g['max_at']:.2f}")
        (warn if self.bite and g['strike'] < 0.25 else log)(msg + (' (a bite needs >= 25 %)' if self.bite else ''))

    def _rate_check(self):
        """Playback rates of Walk / Run in the game (src/world/Mobs.js clipRate) against the stamped speeds."""
        g = game_speeds(self.id)
        if not g:
            log('rates: no def in src/data/mobs.js'); return
        if g['airborne'] or self.meta.get('flying'):
            self.checks['rates'] = dict(behavior=g['behavior'], note='airborne: the game plays Walk at its own pace')
            log(f"rates: {g['behavior']}: the game plays Walk at its own pace (the stamped speed is not used)"); return
        sc = g['scale']; ws, rs = self.meta.get('walk_speed'), self.meta.get('run_speed')
        r = {}
        if ws: r['Walk'] = g['walk'] / (ws * sc)
        if rs: r['Run'] = g['run'] / (rs * sc)
        elif ws: r['Walk chasing'] = g['run'] / (ws * sc)
        self.checks['rates'] = dict(behavior=g['behavior'], scale=sc, **{k: round(v, 2) for k, v in r.items()},
                                    ideal_walk=round(g['walk'] / sc, 2), ideal_run=round(g['run'] / sc, 2))
        bad = {k: v for k, v in r.items() if not 0.7 <= v <= 1.6}
        msg = (f"rates: {g['behavior']} at scale {sc:g} moves {g['walk']:.2f} m/s wandering, {g['run']:.2f} chasing; "
               + ', '.join(f'{k} plays at {v:.2f}x' for k, v in r.items())
               + f" (authored for {g['walk'] / sc:.2f} / {g['run'] / sc:.2f} m/s at scale 1 they would play at 1.0)")
        (warn if bad else log)(msg + (' - outside 0.7..1.6: the feet slide or the legs blur in game' if bad else ''))

    def _report(self, info):
        """Merge the build-log checks into check_glb's info: problems for skin left under the ground and a bite whose
        mouth does not open."""
        for name, st in self.checks.get('ground', {}).items():
            if st['after_mm'] is not None and st['after_mm'] < -2: info['problems'].append(f'{name}: skin {st["after_mm"]} mm under the ground')
        g = self.checks.get('gape')
        if self.bite and g and g['strike'] < 0.25: info['problems'].append(f"gape at the strike {g['strike'] * 100:.0f} % of the head (< 25 %)")
        info['checks'] = self.checks
        log('CHECKS ' + json.dumps(self.checks))
        return info

    # ---------------------------------------------------------------- Blender objects
    def _armature(self, s):
        data = bpy.data.armatures.new(self.id + '_rig'); rig = bpy.data.objects.new('Rig', data)
        bpy.context.scene.collection.objects.link(rig); bpy.context.view_layer.objects.active = rig
        bpy.ops.object.mode_set(mode='EDIT')
        for n in self.order:
            b = self.bones[n]
            eb = data.edit_bones.new(n)
            h, t = b['head'] * s, b['tail'] * s
            eb.head, eb.tail = Vector(h), Vector(t)
            d = unit(t - h)
            if b['roll'] is not None: z = np.asarray(b['roll'], float)
            elif abs(d[0]) < 0.75:
                x = unit(np.array([1.0, 0, 0]) - d * d[0]); z = np.cross(x, d)
            else:
                z = np.array([0, 0, 1.0])
            eb.align_roll(Vector(z))
            eb.use_deform = b['deform']
            if b['parent']: eb.parent = data.edit_bones[b['parent']]; eb.use_connect = False
        bpy.ops.object.mode_set(mode='OBJECT')
        rig.animation_data_create()
        for pb in rig.pose.bones: pb.rotation_mode = 'QUATERNION'
        return rig

    def _material(self, name):
        cfg = self.mats[name]
        m = bpy.data.materials.new(name)
        if not m.node_tree: m.use_nodes = True
        nt = m.node_tree; bsdf = nt.nodes.get('Principled BSDF')
        ca = nt.nodes.new('ShaderNodeVertexColor'); ca.layer_name = 'Col'
        nt.links.new(ca.outputs['Color'], bsdf.inputs['Base Color'])
        bsdf.inputs['Roughness'].default_value = cfg.get('rough', 0.8)
        bsdf.inputs['Metallic'].default_value = cfg.get('metal', 0.0)
        if cfg.get('emit') is not None:
            e = cfg['emit']; e = self.C[e] if isinstance(e, str) and e in self.C else (rgb(e) if isinstance(e, str) else np.asarray(e))
            bsdf.inputs['Emission Color'].default_value = (*e, 1)
            bsdf.inputs['Emission Strength'].default_value = cfg.get('strength', 1.0)
        return m

    def _mesh_object(self, V, faces, fmat, fsmooth, col, names, order, Wt, part_faces, rig):
        me = bpy.data.meshes.new(self.id)
        me.from_pydata(V.tolist(), [], faces); me.update()
        used = [m for m in MATERIALS if m in set(fmat)] + sorted(set(fmat) - set(MATERIALS))
        assert len(used) <= 6, used
        for mname in used: me.materials.append(self._material(mname))
        mi = {m: i for i, m in enumerate(used)}
        me.polygons.foreach_set('material_index', [mi[m] for m in fmat])
        me.polygons.foreach_set('use_smooth', fsmooth)
        if part_faces:  # accessory parts: consistent outward winding
            bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
            bmesh.ops.recalc_face_normals(bm, faces=[bm.faces[i] for i in part_faces])
            bm.to_mesh(me); bm.free()
        attr = me.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
        rgba = np.concatenate([np.clip(col, 0, 1), np.ones((len(col), 1))], 1).astype(np.float32)
        attr.data.foreach_set('color', rgba.ravel())
        try:
            me.color_attributes.active_color = attr; me.color_attributes.render_color_index = 0
        except Exception: pass
        ob = bpy.data.objects.new(self.id, me); bpy.context.scene.collection.objects.link(ob)
        vgs = [ob.vertex_groups.new(name=n) for n in names]
        for i in range(len(V)):
            for k in range(4):
                w = float(Wt[i, k])
                if w > 0: vgs[order[i, k]].add([i], w, 'REPLACE')
        ob.parent = rig
        ob.modifiers.new('Armature', 'ARMATURE').object = rig
        if me.validate(verbose=True):  # degenerate part geometry (a zero-width strand, a collapsed ring): cleaned up
            warn('mesh had invalid geometry: fixed by Mesh.validate (see the lines above)')
        return ob

    def _loop_check(self, P, name, fn):
        """A loop must end on the pose it starts with: report the largest bone-head gap between t = 0 and t = 1."""
        P.reset(); fn(P, 0.0); a = {n: P.head(n) for n in self.order}; at = {n: P.tail(n) for n in self.order}
        P.reset(); fn(P, 1.0)
        gap = max(max(np.linalg.norm(P.head(n) - a[n]), np.linalg.norm(P.tail(n) - at[n])) for n in self.order) * self.scale
        (log if gap < 0.005 else warn)(f'loop {name}: start / end gap {gap * 1000:.1f} mm')

    def _slide_check(self, P, name, frames, fn):
        """Feet must not slide: while a contact point is on the ground it has to move backward (+Y) at the clip's speed
        (the game moves the creature forward at that speed, so the foot stays put in the world). Logs the worst error."""
        spd = self.meta.get('walk_speed' if name == 'Walk' else 'run_speed')
        if not spd: return
        spd = spd / self.scale  # meta speeds are already scaled to metres; the poser works in authored units
        dt = 1.0 / FPS
        track = {c: [] for c in self.contacts}
        for i in range(frames + 1):
            P.reset(); fn(P, i / frames)
            for b, end in self.contacts: track[(b, end)].append(P.head(b) if end == 'head' else P.tail(b))
        worst, stance, where = 0.0, 0, ''
        for c, pts in track.items():
            pts = np.array(pts); z0 = pts[:, 2].min()
            for i in range(frames):
                if pts[i, 2] - z0 < 0.004 * self.H and pts[i + 1, 2] - z0 < 0.004 * self.H:
                    v = (pts[i + 1] - pts[i]) / dt; stance += 1
                    e = max(abs(v[1] - spd) / spd, abs(v[0]) / spd)
                    if e > worst: worst, where = e, f' ({c[0]}, frame {i} -> {i + 1})'
        (log if worst < 0.15 else warn)(f'feet {name}: {stance} stance samples, worst slide {worst * 100:.0f}% of '
                                        f'{spd * self.scale:.2f} m/s{where if worst >= 0.15 else ""}')

    def _bake(self, rig, P, name, frames, fn):
        act = bpy.data.actions.new(name); act.use_fake_user = True
        rig.animation_data.action = act
        prev = {}
        pbs = {n: rig.pose.bones[n] for n in self.order}
        for i in range(frames + 1):
            P.reset(); fn(P, i / frames)
            for n, pb in pbs.items():
                q = P.q[n].copy(); q.normalize()
                if n in prev and prev[n].dot(q) < 0: q.negate()
                prev[n] = q
                pb.rotation_quaternion = q; pb.location = P.l[n]
                pb.keyframe_insert('rotation_quaternion', frame=i, group=n)
                pb.keyframe_insert('location', frame=i, group=n)
        act.use_frame_range = True; act.frame_start = 0; act.frame_end = frames
        return act


# ====================================================================== export + checks
def export_glb(path, objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    kw = dict(filepath=path, export_format='GLB', use_selection=True, export_animations=True, export_animation_mode='ACTIONS',
              export_force_sampling=True, export_skins=True, export_yup=True, export_apply=False, export_def_bones=False,
              export_extras=True, export_vertex_color='MATERIAL', export_all_influences=False)
    while True:
        try:
            bpy.ops.export_scene.gltf(**kw); break
        except TypeError as e:  # an option this exporter version does not know: drop it and retry
            bad = [k for k in list(kw) if k in str(e) and k not in ('filepath', 'export_format')]
            if not bad: raise
            log('export: dropping option', bad[0]); kw.pop(bad[0])
    log('EXPORTED', path)


def check_glb(path, budget=12000):
    """Read the exported GLB back and report triangles, materials, bones, clips (name, seconds), COLOR_0, weapon_R."""
    with open(path, 'rb') as f: data = f.read()
    clen = struct.unpack('<I', data[12:16])[0]
    js = json.loads(data[20:20 + clen])
    acc = js['accessors']
    tris = sum(acc[p['indices']]['count'] // 3 for m in js.get('meshes', []) for p in m['primitives'])
    color = all('COLOR_0' in p['attributes'] for m in js.get('meshes', []) for p in m['primitives'])
    joints = max([len(s['joints']) for s in js.get('skins', [])] or [0])
    clips = {}
    for a in js.get('animations', []):
        clips[a['name']] = round(max(acc[s['input']]['max'][0] for s in a['samplers']), 3)
    names = [n.get('name') for n in js.get('nodes', [])]
    mats = [m.get('name') for m in js.get('materials', [])]
    extras = (js.get('scenes') or [{}])[0].get('extras')
    info = dict(file=os.path.basename(path), kb=len(data) // 1024, tris=tris, materials=mats, bones=joints, clips=clips,
                color0=color, weapon_R='weapon_R' in names, extras=extras)
    problems = []
    if tris > budget: problems.append(f'{tris} tris > {budget}')
    if joints > 40: problems.append(f'{joints} bones > 40')
    if len(mats) > 6: problems.append(f'{len(mats)} materials > 6')
    if not color: problems.append('no COLOR_0')
    for c in REQUIRED_CLIPS:
        if c not in clips: problems.append('missing clip ' + c)
    for c in clips:
        if c not in REQUIRED_CLIPS + ('Run',): problems.append('unexpected clip ' + c)
    info['problems'] = problems
    log('CHECK ' + json.dumps(info))
    return info


# ====================================================================== previews (EEVEE)
def _engine():
    items = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items]
    for e in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'):
        if e in items: return e
    return 'CYCLES'


def _stage():
    """Neutral studio: grey-blue world fill, a warm key sun with soft shadows and a cool rim sun (both re-aimed for
    every shot by _light), a ground plane at z = 0."""
    sc = bpy.context.scene
    sc.render.engine = _engine()
    try: sc.eevee.taa_render_samples = 32
    except Exception: pass
    try: sc.cycles.samples = 48
    except Exception: pass
    sc.view_settings.view_transform = 'Standard'
    w = bpy.data.worlds.new('W'); sc.world = w
    if not w.node_tree: w.use_nodes = True
    bg = w.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (0.24, 0.26, 0.3, 1); bg.inputs['Strength'].default_value = 1.0
    for nm, energy, colr, ang in (('Key', 3.4, (1.0, 0.95, 0.88), 10), ('Rim', 2.6, (0.8, 0.9, 1.0), 4)):
        ld = bpy.data.lights.new(nm, 'SUN'); ld.energy = energy; ld.color = colr; ld.angle = math.radians(ang)
        lo = bpy.data.objects.new(nm, ld); sc.collection.objects.link(lo)
    gm = bpy.data.meshes.new('Ground'); r = 60
    gm.from_pydata([(-r, -r, 0), (r, -r, 0), (r, r, 0), (-r, r, 0)], [], [(0, 1, 2, 3)])
    g = bpy.data.objects.new('Ground', gm); sc.collection.objects.link(g)
    mt = bpy.data.materials.new('GroundMat')
    if not mt.node_tree: mt.use_nodes = True
    b = mt.node_tree.nodes.get('Principled BSDF'); b.inputs['Base Color'].default_value = (0.3, 0.29, 0.27, 1); b.inputs['Roughness'].default_value = 1.0
    gm.materials.append(mt)
    return g


def _light(azim):
    """Key light from above the camera's left shoulder, rim light from behind the subject on the other side."""
    sc = bpy.context.scene
    for nm, az, el in (('Key', azim + 40, 50), ('Rim', azim + 165, 25)):
        lo = sc.objects.get(nm)
        if lo is None: continue
        a, e = math.radians(az), math.radians(el)
        src = Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))
        lo.rotation_euler = (-src).to_track_quat('-Z', 'Y').to_euler()


def _bounds(objs):
    dg = bpy.context.evaluated_depsgraph_get()
    pts = []
    for o in objs:
        ev = o.evaluated_get(dg); m = ev.to_mesh()
        a = np.empty(len(m.vertices) * 3); m.vertices.foreach_get('co', a)
        a = a.reshape(-1, 3); Mw = np.array(o.matrix_world)
        pts.append(a @ Mw[:3, :3].T + Mw[:3, 3]); ev.to_mesh_clear()
    P = np.concatenate(pts)
    return P.min(0), P.max(0)


def _camera(mn, mx, azim, elev, zoom=1.0, lens=50):
    sc = bpy.context.scene
    cam = sc.camera
    if cam is None:
        cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam')); sc.collection.objects.link(cam); sc.camera = cam
    cam.data.lens = lens
    ctr = (mn + mx) / 2; rad = np.linalg.norm(mx - mn) / 2
    fov = 2 * math.atan(18 / lens)
    d = rad / math.sin(fov / 2) * 1.0 / zoom
    a, e = math.radians(azim), math.radians(elev)
    loc = ctr + np.array([math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)]) * d
    cam.location = Vector(loc)
    cam.rotation_euler = (Vector(ctr) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    cam.data.clip_end = d * 4 + 10
    _light(azim)


def _render(path, res):
    sc = bpy.context.scene
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)


def _load_px(path):
    img = bpy.data.images.load(path)
    w, h = img.size; a = np.empty(w * h * 4, np.float32); img.pixels.foreach_get(a)
    bpy.data.images.remove(img)
    return a.reshape(h, w, 4)


def _save_px(arr, path):
    h, w = arr.shape[:2]
    img = bpy.data.images.new('_out', w, h, alpha=True)
    img.pixels.foreach_set(np.ascontiguousarray(arr, np.float32).ravel())
    img.filepath_raw = path; img.file_format = 'PNG'; img.save()
    bpy.data.images.remove(img)


def _tile(paths, cols, bg=0.12):
    """Tile images (cells as big as the largest; a smaller one sits in its cell's top-left corner)."""
    ims = [_load_px(p) for p in paths]
    h = max(im.shape[0] for im in ims); w = max(im.shape[1] for im in ims); rows = (len(ims) + cols - 1) // cols
    out = np.full((rows * h, cols * w, 4), bg, np.float32); out[..., 3] = 1
    for i, im in enumerate(ims):
        r, c = divmod(i, cols)
        ih, iw = im.shape[:2]
        y0 = (rows - 1 - r) * h + (h - ih)  # image rows run bottom-up
        out[y0:y0 + ih, c * w:c * w + iw] = im
    return out


def render_previews(B):
    """assets_src/previews/beast_<id>.png (rest pose: three-quarter front, side, and a close-up of the face) and
    beast_<id>_anim.png (6 frames of Walk over 6 of Attack, side view)."""
    import tempfile
    t0 = time.time()
    rig, ob = B.rig, B.obj
    _stage()
    props = []
    for fn in B.preview_props: props += list(fn(B, rig) or [])
    objs = [ob] + props
    tmp = tempfile.mkdtemp(prefix='beast_')
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    rig.animation_data.action = None
    bpy.context.view_layer.update()
    mn, mx = _bounds(objs)
    shots = []
    for i, (az, el) in enumerate(((B.cam['azim'], B.cam['elev']), (90, 6))):
        _camera(mn, mx, az, el, B.cam['zoom'] * (1.05 if i == 0 else 1.1)); p = os.path.join(tmp, f'v{i}.png'); _render(p, (560, 560)); shots.append(p)
    hd = B.lm.get('head')
    acts = {a.name: a for a in bpy.data.actions}
    if hd and 'frame' in hd:  # face close-up, looking at it from front-left; then the same at the strike of the Attack
        F, sz = hd['frame'], hd['size'] * B.scale
        c = F.o * B.scale + F.fwd * sz * 0.6
        az = math.degrees(math.atan2(-F.fwd[0], F.fwd[1])) + 180 - 28  # camera in front of the face, a little to its left
        _camera(c - sz * 1.9, c + sz * 1.9, az, 10, 1.0); p = os.path.join(tmp, 'v2.png'); _render(p, (560, 560)); shots.append(p)
        a = acts.get('Attack')
        if a:
            rig.animation_data.action = a; bpy.context.scene.frame_set(round(a.frame_range[1] * 0.57))
            hb = rig.matrix_world @ rig.pose.bones['head'].matrix if 'head' in rig.pose.bones else None
            if hb is not None:  # follow the head: its posed matrix carries the rest face frame
                R0 = np.array(rig.data.bones['head'].matrix_local.to_3x3()); R1 = np.array(hb.to_3x3())
                o0 = np.array(rig.data.bones['head'].matrix_local.translation); o1 = np.array(hb.translation)
                Rr = R1 @ R0.T
                c2 = Rr @ (c - o0) + o1; fw = Rr @ F.fwd
                az2 = math.degrees(math.atan2(-fw[0], fw[1])) + 180 - 28
                _camera(c2 - sz * 1.9, c2 + sz * 1.9, az2, 10, 1.0); p = os.path.join(tmp, 'v3.png'); _render(p, (560, 560)); shots.append(p)
            rig.animation_data.action = None; bpy.context.scene.frame_set(0)
    _save_px(_tile(shots, len(shots)), os.path.join(PREVIEW_DIR, f'beast_{B.id}.png'))
    # animation strip: a row of 6 frames per clip
    frames = []
    for cn in ('Walk', 'Run', 'Attack', 'Death'):
        a = acts.get(cn)
        if not a: continue
        n = int(a.frame_range[1])
        frames += [(a, round(n * k / 6)) for k in range(6)]
    if frames:
        lo, hi = np.full(3, 1e9), np.full(3, -1e9)
        for a, f in frames:
            rig.animation_data.action = a; bpy.context.scene.frame_set(f)
            m0, m1 = _bounds(objs); lo = np.minimum(lo, m0); hi = np.maximum(hi, m1)
        lo[2] = min(lo[2], 0)
        shots = []
        for i, (a, f) in enumerate(frames):
            rig.animation_data.action = a; bpy.context.scene.frame_set(f)
            _camera(lo, hi, B.cam.get('anim_azim', 90), B.cam.get('anim_elev', 8), 1.15)
            p = os.path.join(tmp, f'a{i:02d}.png'); _render(p, (360, 360)); shots.append(p)
        _save_px(_tile(shots, 6), os.path.join(PREVIEW_DIR, f'beast_{B.id}_anim.png'))
    rig.animation_data.action = None
    bpy.context.scene.frame_set(0)
    log(f'previews {time.time() - t0:.1f}s')


def contact_sheet(ids=None, cols=4, path=None):
    """Tile every assets_src/previews/beast_<id>.png (or just ids) into assets_src/previews/beasts_sheet.png."""
    _reset_scene()
    fs = sorted(f for f in os.listdir(PREVIEW_DIR) if f.startswith('beast_') and f.endswith('.png') and not f.endswith('_anim.png'))
    if ids: fs = [f for f in fs if f[6:-4] in ids]
    if not fs: return
    import tempfile
    tmp = tempfile.mkdtemp(prefix='sheet_'); small = []
    for f in fs:
        img = bpy.data.images.load(os.path.join(PREVIEW_DIR, f)); w, h = img.size; img.scale(max(1, round(320 * w / h)), 320)
        p = os.path.join(tmp, f); img.filepath_raw = p; img.file_format = 'PNG'; img.save(); bpy.data.images.remove(img)
        small.append(p)
    out = path or os.path.join(PREVIEW_DIR, 'beasts_sheet.png')
    _save_px(_tile(small, cols), out)
    log('SHEET', out, len(fs))
