"""
Veilspire: every weapon family's stances and swings, keyed in Blender on the shared human skeleton (Author: Claude).

  blender -b -P tools/blender/build_swings.py -- public/assets/characters

Writes swings.glb: the skeleton and its clips, no mesh, loaded once (src/player/Player.js loadSwings) and shared by every
character on that skeleton, so nothing is duplicated in each character's file.

A clip here is not angles on bones. It says what a swordsman does: where the hand is and which way the weapon points (polar
channels round the body's axis), where each foot stands in the world, how far the hips sink and lean. The solver turns that
into bones: hips and shoulders turn ahead of the arm (LEADS), the arm reaches the hand by two-bone IK with the forearm taking
part of the twist, the legs reach the feet, the head keeps looking at the target. So a tip traces the arc it is told to, and
a move's hit window (MOVES a, b in src/player/Weapons.js, read from that file) is by construction when the blade crosses the
target. Channels ease by a monotone cubic, so a wind-up settles, the cut starts from rest and runs on into its follow-through.

The game carries the character forward by a move's `lunge` during its strike (Player.update): a planted foot stays planted in
the world because the clip knows that displacement and takes it off the foot's place in the rig's frame (root_motion).

Axes: Blender's. The model faces -Y, Z up, +X his left. In the tables a place is F(forward, up, right) metres from the feet.
Azimuth: 0 ahead, + to his right. Pitch: + up, past 90 degrees over the top and back.
A hand pose is (azimuth, radius from the body's axis, height, blade azimuth, blade pitch).
"""
import math, os, re, sys
sys.path.insert(0, os.path.dirname(__file__))
import bpy
from mathutils import Matrix, Vector
import lib, mocap
import rig_ronin

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
FPS = 60
_src = open(os.path.join(ROOT, 'src', 'player', 'Weapons.js'), encoding='utf-8').read()
MOVES = {m[0]: dict(dur=float(m[1]), a=float(m[2]), b=float(m[3]), lunge=float(m[4]))
         for m in re.findall(r"^\s*(\w+): \{ dur: ([\d.]+), a: ([\d.]+), b: ([\d.]+),.*?lunge: ([\d.]+)", _src, re.M)}
for _m in re.findall(r"^\s*(\w+): \{[^\n]*?glide: \[([\d.]+), ([\d.]+)\]", _src, re.M): MOVES[_m[0]]['glide'] = (float(_m[1]), float(_m[2]))

# Where a weapon sits in the hand (the same numbers as GRIP in src/player/Player.js). In the hand bone's frame: +Y down the hand
# toward the fingers, +X his left (the right palm faces it), +Z behind him at rest. The handle crosses the closed fist slanted
# GRIP_TILT degrees (the tip end toward the forearm), the edge on the knuckles' side.
GRIP_TILT = 18
PALM = {'R': Vector((0.03, 0.098, 0.0)), 'L': Vector((-0.03, 0.098, 0.0))}
def grip_rot():
    t = math.radians(GRIP_TILT)
    d = Vector((0, -math.sin(t), -math.cos(t)))     # toward the tip
    e = (Vector((0, 1, 0)) - d * d.y).normalized()  # the edge: toward the fingers, square to the blade
    x, y = -e, -d
    return Matrix((x, y, x.cross(y))).transposed()  # (a weapon: +Y its butt end, -X its edge)
G_INV = grip_rot().inverted()

def F(f, u, r): return Vector((-r, -f, u))
def rad(a): return math.radians(a)
def yaw(a): return Matrix.Rotation(rad(-a), 3, 'Z')    # + turns to his right
def tip(a): return Matrix.Rotation(rad(a), 3, 'X')     # + leans forward
def lean_side(a): return Matrix.Rotation(rad(-a), 3, 'Y')  # + leans to his right
def sm(x, a=0.0, b=1.0):
    t = min(1.0, max(0.0, (x - a) / ((b - a) or 1e-6))); return t * t * (3 - 2 * t)
def aim(az, p): return yaw(az) @ Vector((0, -math.cos(rad(p)), math.sin(rad(p))))

def curve(keys, x):
    """Monotone cubic through [(x, value)]: never overshoots; flat at turning points."""
    if x <= keys[0][0]: return keys[0][1]
    if x >= keys[-1][0]: return keys[-1][1]
    i = next(j for j in range(len(keys) - 1) if keys[j + 1][0] >= x)
    def slope(j):
        if j <= 0 or j >= len(keys) - 1: return 0.0
        t0, v0 = keys[j - 1]; t2, v2 = keys[j + 1]; v1 = keys[j][1]
        if t2 == t0 or (v1 - v0) * (v2 - v1) <= 0: return 0.0
        return (v2 - v0) / (t2 - t0)
    t0, v0 = keys[i]; t1, v1 = keys[i + 1]; h = (t1 - t0) or 1e-6; u = (x - t0) / h
    return (2 * u ** 3 - 3 * u ** 2 + 1) * v0 + (u ** 3 - 2 * u ** 2 + u) * h * slope(i) + (-2 * u ** 3 + 3 * u ** 2) * v1 + (u ** 3 - u ** 2) * h * slope(i + 1)

# ------------------------------------------------------------------ the solver
class Solver:
    def __init__(self, rig):
        self.tg = tg = mocap.Target(rig); self.rig = rig; B = rig.data.bones
        self.arm = {s: ((B[f'forearm_{s}'].head_local - B[f'upper_arm_{s}'].head_local).length, (B[f'hand_{s}'].head_local - B[f'forearm_{s}'].head_local).length) for s in 'LR'}
        self.leg = {s: ((B[f'shin_{s}'].head_local - B[f'thigh_{s}'].head_local).length, (B[f'foot_{s}'].head_local - B[f'shin_{s}'].head_local).length) for s in 'LR'}
        self.miss = self.missL = self.slide = 0.0

    def limb(self, root, goal, lens, pole, hand_x=None, knee=False):
        """Two bones in explicit bases (+Y down the limb, +X the hinge). hand_x: the hand's X axis; the lower bone turns 60% of
        the way to it, as a forearm does. Returns (upper, lower, end reached)."""
        l1, l2 = lens
        d = goal - root; dist = d.length; u = d / (dist or 1)
        reach = max(abs(l1 - l2) + 1e-4, min(dist, (l1 + l2) * 0.997))
        a = (l1 * l1 - l2 * l2 + reach * reach) / (2 * reach); h = math.sqrt(max(0.0, l1 * l1 - a * a))
        w = pole - u * pole.dot(u)
        if w.length < 1e-4: w = Vector((0, -1, 0)) - u * (-u.y)
        w.normalize()
        mid = root + u * a + w * h; end = root + u * reach
        yu = (mid - root).normalized(); yl = (end - mid).normalized()
        x = yu.cross(yl) if knee else yl.cross(yu)  # (a knee folds the other way round from an elbow)
        if x.length < 1e-5: x = w.cross(yu) * (-1 if knee else 1)
        x.normalize()
        def basis(y, xx):
            xx = (xx - y * xx.dot(y)).normalized()
            return Matrix((xx, y, xx.cross(y))).transposed()
        xl = x
        if hand_x is not None:
            t = hand_x - yl * hand_x.dot(yl)
            if t.length > 1e-4:
                t.normalize(); ang = math.atan2(xl.cross(t).dot(yl), xl.dot(t))
                xl = Matrix.Rotation(ang * 0.6, 3, yl) @ xl
        return basis(yu, x), basis(yl, xl), end

    def frame(self, P):
        """One frame's solved channels -> {bone: 4x4 pose in armature space}."""
        tg = self.tg; rest = tg.rest
        hips = rest['hips'].translation + P['hips']
        R = {}
        Rh = P['Rh']; R['hips'] = Rh @ rest['hips'].to_3x3()
        Rs = Rh @ P['Rs']; R['spine'] = Rs @ rest['spine'].to_3x3()
        Rc = Rs @ P['Rc']; R['chest'] = Rc @ rest['chest'].to_3x3()
        for s in 'LR': R[f'shoulder_{s}'] = Rc @ P['Rsh' + s] @ rest[f'shoulder_{s}'].to_3x3()
        qc = Rc.to_quaternion(); ql = P['look'].to_quaternion()
        R['neck'] = qc.slerp(ql, 0.5).to_matrix() @ rest['neck'].to_3x3()
        R['head'] = P['look'] @ rest['head'].to_3x3()
        pose = tg.fk(R, hips)
        for s in 'LR':
            fm = yaw(P['fy' + s]) @ Matrix.Rotation(rad(P['fp' + s]), 3, 'X') @ rest[f'foot_{s}'].to_3x3()
            ankle = P['fb' + s] - fm @ tg.contact[s]['ball']
            ru, rl, _ = self.limb(pose[f'thigh_{s}'].translation, ankle, self.leg[s], P['kn' + s], knee=True)
            R[f'thigh_{s}'], R[f'shin_{s}'], R[f'foot_{s}'] = ru, rl, fm
        pose = tg.fk(R, hips)
        for s in 'LR':
            H3, at, pole, side = P['arm' + s]
            root = pose[f'upper_arm_{s}'].translation
            if H3 is None:  # a free hand: `at` is the wrist, in the chest's frame; a straight wrist with the fingers soft
                wrist = pose['chest'].translation + Rc @ at
                ru, rl, end = self.limb(root, wrist, self.arm[s], pole)
                R[f'upper_arm_{s}'], R[f'forearm_{s}'] = ru, rl; R[f'hand_{s}'] = rl
                continue
            wrist = at - H3 @ PALM[s]
            if s == 'L' and P.get('hilt') is not None:  # the shaft slides through the left hand when it can't follow (Player.js gripPose)
                far = sum(self.arm[s]) * 0.985; o, y, sec = P['hilt']
                off = lambda q: o + y * q - H3 @ PALM[s]
                if (off(sec) - root).length > far:
                    lo, hi = 0.0, sec
                    for _ in range(8):
                        m = (lo + hi) / 2
                        if (off(m) - root).length > far: hi = m
                        else: lo = m
                    wrist = off(lo)
                    self.slide = max(self.slide, abs(sec - lo))
            ru, rl, end = self.limb(root, wrist, self.arm[s], pole, H3 @ Vector((1, 0, 0)))
            if s == 'R' or P.get('hilt') is not None: 
                if s == 'R': self.miss = max(self.miss, (end - wrist).length)
                else: self.missL = max(self.missL, (end - wrist).length)
            R[f'upper_arm_{s}'], R[f'forearm_{s}'], R[f'hand_{s}'] = ru, rl, H3
        return tg.fk(R, hips)

# ------------------------------------------------------------------ stances: how each family stands with its weapon drawn
LEADS = (0.05, 0.03, 0.012)  # seconds the hips, the spine and the chest turn ahead of the arm
# hand: (az, r, u, blade az, blade pitch); second: where the left hand holds (data/weapons.js hold.second), None for a free hand;
# off: the free hand's wrist in the chest's frame; lead: the foot in front; low, lean: how far the hips sink, the trunk tips;
# turn: the body's turn in the stance; front, rear: where the feet stand (forward, right, foot's turn)
# STANCE table
S = {
    'sword1': dict(hand=(24, 0.40, 1.12, 8, 24), second=None, off=F(0.1, -0.42, -0.34), lead='R', low=0.075, lean=5, turn=14,
                   front=(0.22, 0.13, 6), rear=(-0.26, -0.19, -30), edge=F(0.25, -1, 0)),
    'sword2': dict(hand=(10, 0.36, 1.13, 2, 34), second=0.3, lead='R', low=0.095, lean=6, turn=10,
                   front=(0.24, 0.12, 6), rear=(-0.28, -0.2, -28), edge=F(0.2, -1, 0)),
    'spear': dict(hand=(92, 0.25, 1.03, -3, 5), second=-0.5, lead='L', low=0.11, lean=6, turn=36,
                  front=(0.3, -0.12, -8), rear=(-0.27, 0.22, 34), edge=F(0, -1, 0)),
    'naginata': dict(hand=(88, 0.24, 1.0, -4, 20), second=-0.48, lead='L', low=0.1, lean=5, turn=32,
                     front=(0.28, -0.12, -8), rear=(-0.26, 0.22, 32), edge=F(0.3, -1, 0)),  # (edge down: edge up would turn the fist over, the wrist under the shaft and out of the arm's reach)
    'axe': dict(hand=(30, 0.36, 1.02, 16, 42), second=None, off=F(0.14, -0.42, -0.34), lead='R', low=0.1, lean=7, turn=12,
                front=(0.22, 0.14, 8), rear=(-0.26, -0.2, -30), edge=F(1, 0, 0)),
    'heavy': dict(hand=(18, 0.34, 1.0, 6, -14), second=0.28, lead='R', low=0.12, lean=9, turn=12,
                  front=(0.24, 0.14, 8), rear=(-0.28, -0.22, -30), edge=F(1, 0, 0)),
    'dagger': dict(hand=(22, 0.36, 1.14, 3, 12), second=None, off=F(0.3, -0.2, -0.22), lead='R', low=0.13, lean=12, turn=16,
                   front=(0.2, 0.14, 8), rear=(-0.26, -0.19, -28), edge=F(0, -1, 0.3)),
}
# upper-body poses while moving (the legs stay the motion capture): hand poses at walk, run and sprint, and how far the arm swings
MOVING = {
    'sword1': dict(walk=(30, 0.36, 1.04, 22, 8), run=(58, 0.3, 0.98, 150, 12), sprint=(74, 0.3, 0.93, 168, 4), swing=(5, 10, 12)),
    'sword2': dict(walk=(10, 0.34, 1.08, 0, 30), run=(14, 0.32, 1.2, -62, 34), sprint=(14, 0.32, 1.16, -62, 34), swing=(2, 3, 3)),
    'spear': dict(walk=(84, 0.26, 1.0, -6, 2), run=(86, 0.27, 1.0, -8, 8), sprint=(86, 0.28, 1.02, -8, 22), swing=(2, 3, 3), turn=30),
    'naginata': dict(walk=(82, 0.26, 0.98, -7, 12), run=(84, 0.27, 1.0, -8, 20), sprint=(84, 0.28, 1.02, -8, 28), swing=(2, 3, 3), turn=30),
    'axe': dict(walk=(36, 0.34, 0.98, 30, 30), run=(58, 0.3, 0.96, 120, 40), sprint=(70, 0.3, 0.92, 150, 34), swing=(6, 12, 14)),
    'heavy': dict(walk=(2, 0.36, 1.08, 0, -8), run=(26, 0.32, 1.12, -48, 26), sprint=(26, 0.32, 1.1, -48, 26), swing=(2, 3, 3)),
    'dagger': dict(walk=(30, 0.34, 1.06, 10, 4), run=(46, 0.3, 1.04, 30, -14), sprint=(62, 0.28, 1.02, 60, -30), swing=(8, 16, 20)),
}

# the parry: the weapon up across him, ready to take a blow (hand pose)
PARRY = {'sword1': (14, 0.44, 1.42, -62, 14), 'sword2': (12, 0.42, 1.42, -66, 16), 'spear': (26, 0.34, 1.32, -72, 10), 'naginata': (26, 0.34, 1.32, -72, 14),
         'axe': (16, 0.44, 1.4, -48, 40), 'heavy': (14, 0.38, 1.36, -66, 18), 'dagger': (12, 0.42, 1.36, -40, 34)}
def parry_clip(name, st):
    C = Clip(dict(st, hand=PARRY[name], low=st['low'] + 0.03, lean=st['lean'] - 2)); C.edge_fix = F(0.5, 1, 0)
    return C

class Clip:
    """Channels over k = 0..1. A channel is [(k, value)]; what is left out holds the stance."""
    def __init__(self, st, dur=1.0, lunge=0.0, a=0.0, b=0.0):
        self.S = st; self.ch = {}; self.dur = dur; self.a, self.b = a, b
        H = st['hand']
        for i, n in enumerate(('az', 'r', 'u', 'by', 'bp')): self.ch[n] = [(0.0, H[i]), (1.0, H[i])]
        self.ch['yaw'] = [(0.0, st['turn']), (1.0, st['turn'])]
        self.ch['lean'] = [(0.0, st['lean']), (1.0, st['lean'])]
        self.ch['low'] = [(0.0, st['low']), (1.0, st['low'])]
        self.ch['fwd'] = [(0.0, 0.0), (1.0, 0.0)]
        self.ch['side'] = [(0.0, 0.0), (1.0, 0.0)]
        self.ch['spin'] = [(0.0, 0.0), (1.0, 0.0)]
        self.ch['heelF'] = [(0.0, 0.0), (1.0, 0.0)]
        self.ch['heelR'] = [(0.0, 0.0), (1.0, 0.0)]
        self.edge0 = st['edge']; self.edge_at = None; self.edge_fix = None
        off = st.get('off') or F(0.1, -0.42, -0.34)
        for i, n in enumerate(('ox', 'oy', 'oz')): self.ch[n] = [(0.0, off[i]), (1.0, off[i])]
        self.front = [(0.0, 0.0, st['front'])]; self.rear = [(0.0, 0.0, st['rear'])]
        self.second = st['second']; self.look = (0.0, 4.0); self.roots = None
        self.free_left = st['second'] is None
        if lunge: self.roots = root_motion(dur, a, b, lunge)
        self.hop = 0.0

    def set(self, name, *keys):
        self.ch[name] = sorted(keys)

    def root(self, k):
        if not self.roots: return 0.0
        i = k * (len(self.roots) - 1); j = min(int(i), len(self.roots) - 2)
        return self.roots[j] + (self.roots[j + 1] - self.roots[j]) * (i - j)

def root_motion(dur, a, b, lunge):
    """How far the game has carried him at each moment of a swing (Player.update: a lunge eased at 20 /s)."""
    n = max(4, round(dur * FPS)); dt = dur / n; v = x = 0.0; out = [0.0]
    for i in range(n):
        k = i / n; want = lunge / (dur * (b - a * 0.6)) if a * 0.6 < k < b else 0.0
        v += (want - v) * min(1.0, 20 * dt); x += v * dt; out.append(x)
    return out

def foot_at(track, k):
    """A foot's plants [(k0, k1, (f, r, turn))]: moving between k0 and k1 toward that place, standing otherwise. -> f, r, turn, lift 0..1, u"""
    f, r, t = track[0][2]; lift = 0.0; u = 1.0
    for k0, k1, (f1, r1, t1), in track[1:]:
        if k >= k1: f, r, t = f1, r1, t1; continue
        if k > k0:
            u = (k - k0) / (k1 - k0); e = sm(u)
            f, r, t = f + (f1 - f) * e, r + (r1 - r) * e, t + (t1 - t) * e; lift = math.sin(u * math.pi) * min(1.0, math.hypot(f1 - f, r1 - r) * 4 + 0.15)
        break
    return f, r, t, lift

def channels(C, k, sv):
    """Evaluate a clip's channels at k into what Solver.frame wants."""
    v = {n: curve(ks, k) for n, ks in C.ch.items()}
    d = C.dur; spin = v['spin']; lean = v['lean']; P = {}
    # the turn is shared down the trunk, and starts at the bottom: the hips lead, the chest follows, the arm comes last
    Yb = lambda lead: curve(C.ch['yaw'], k + lead / d)
    yh, ys, yc = (Yb(l) for l in LEADS)
    P['Rh'] = yaw(yh * 0.45 + curve(C.ch['spin'], k + 0.008 / d)) @ tip(lean * 0.25)  # (a spin can't lead: the arm would be left behind by a third of a turn)\n         @ lean_side(v['side'] * 40)
    P['Rs'] = yaw(ys * 0.28) @ tip(lean * 0.4)
    P['Rc'] = yaw(yc * 0.27) @ tip(lean * 0.35)
    if getattr(C, 'trunk', 0): P['Rs'] = yaw(C.trunk / 2); P['Rc'] = yaw(C.trunk / 2)
    P['hips'] = F(v['fwd'], -v['low'], v['side'])
    # weapon
    az = v['az'] + spin; D = aim(v['by'] + spin, v['bp'])
    hand = F(v['r'] * math.cos(rad(az)), v['u'], v['r'] * math.sin(rad(az)))
    E = edge_of(C, k, D)
    x = (-E - D * (-E).dot(D)).normalized(); y = -D
    W = Matrix((x, y, x.cross(y))).transposed()
    H3 = W @ G_INV
    high = sm(v['u'], 1.35, 1.85)
    pr = F(-0.3 + 0.8 * high, -0.85 + 0.75 * high, 0.75)
    P['armR'] = (H3, hand, pr, 'R')
    raiseR = 14 * high; fwdR = 12 * sm(v['r'], 0.3, 0.7)
    P['RshR'] = Matrix.Rotation(rad(raiseR), 3, 'Y') @ Matrix.Rotation(rad(fwdR), 3, 'Z')
    if C.second is None:
        off = Vector((v['ox'], v['oy'], v['oz']))
        P['armL'] = (None, off, F(-0.3, -0.7, -0.7), 'L')
        P['RshL'] = Matrix.Identity(3)
    else:
        L = hand + (-D) * C.second; P['hilt'] = (hand, -D, C.second)
        highL = sm(L.z, 1.35, 1.85)
        P['armL'] = (H3, L, F(-0.3 + 0.8 * highL, -0.85 + 0.75 * highL, -0.7), 'L')
        P['RshL'] = Matrix.Rotation(rad(-14 * highL), 3, 'Y') @ Matrix.Rotation(rad(-12 * sm((L.y * -1), 0.3, 0.7)), 3, 'Z')
    # head: keeps its eyes on the target
    P['look'] = yaw(C.look[0] + spin + yc * 0.15) @ tip(C.look[1] + lean * 0.15)
    # feet, in the world: he has been carried root(k) forward
    rt = C.root(k)
    fl = C.S['lead'];
    for s in 'LR':
        front = s == fl; f, r, t, lift = foot_at(C.front if front else C.rear, k)
        heel = v['heelF'] if front else v['heelR']
        if spin:
            a_ = rad(spin); f, r = f * math.cos(a_) - r * math.sin(a_), f * math.sin(a_) + r * math.cos(a_); t += spin
        h0, h1 = getattr(C, 'hopwin', None) or (C.a, C.b)  # (a leap tucks the feet over its own flight, not the hit window)
        P['fb' + s] = F(f - rt, 0.0 + lift * 0.09 + C.hop * math.sin(math.pi * sm(k, h0, h1)), r)
        P['fy' + s] = t
        P['fp' + s] = heel + lift * 18
        out = 1 if s == 'R' else -1
        P['kn' + s] = yaw(t * 0.8) @ F(1, 0, out * 0.25)
    return P

def edge_of(C, k, D):
    """Which way the edge faces: leading the cut through the strike, the stance's way before and after it. A thrust keeps it as told."""
    if getattr(C, 'edge_keys', None):
        e0, e1 = C.edge_keys; w = sm(k, GRASP, 1.0); ready = e0 * (1 - w) + e1 * w
    elif C.edge_fix is not None:
        ready = C.edge_fix
    elif C.b > C.a:
        def along(kk):
            e = 0.012
            def tp(q):
                az = curve(C.ch['az'], q) + curve(C.ch['spin'], q); by = curve(C.ch['by'], q) + curve(C.ch['spin'], q); bp = curve(C.ch['bp'], q); r = curve(C.ch['r'], q); u = curve(C.ch['u'], q)
                return F(r * math.cos(rad(az)), u, r * math.sin(rad(az))) + aim(by, bp) * 1.0
            return tp(kk + e) - tp(kk - e)
        m = (C.a + C.b) / 2
        q = min(C.b, max(C.a, k))
        t = along(q)
        t = t - D * t.dot(D)
        if t.length < 1e-3: t = along(m); t = t - D * t.dot(D)
        ready = t.normalized() if t.length > 1e-6 else C.edge0
        w = sm(k, 0.0, C.a * 0.9) * (1 - sm(k, C.b + (1 - C.b) * 0.25, 1.0))
        e0 = C.edge0 - D * C.edge0.dot(D)
        ready = (e0.normalized() * (1 - w) + ready * w)
    else:
        ready = C.edge0
    ready = ready - D * ready.dot(D)
    return ready.normalized() if ready.length > 1e-4 else Vector((0, 0, -1)).cross(D).normalized()

def bake(sv, name, C, n=None, loop=False):
    """Key the clip into an action, frames 0..n (n+1 keys at FPS: its length is read as k by the game)."""
    n = n or max(4, round(C.dur * FPS))
    poses = []
    for i in range(n + 1):
        k = i / n
        poses.append(sv.frame(channels(C, k, sv)))
    key_fast(sv, name, poses)
    return poses

def key_fast(sv, name, poses):
    """Mocap.Target.key, by the F-curve (a hundred clips key in seconds, not minutes): rotations of every bone, the hips' place."""
    tg = sv.tg; rig = sv.rig
    old = bpy.data.actions.get(name)
    if old: bpy.data.actions.remove(old)
    act = bpy.data.actions.new(name); act.use_fake_user = True
    rig.animation_data.action = act
    n = len(poses); bones = [b for b in tg.order if b not in ('back', 'weapon_R')]
    vals = {b: [] for b in bones}; loc = []
    prev = {}
    for pose in poses:
        for b in bones:
            p = tg.parent[b]
            basis = (tg.rel[b].inverted() @ pose[p].inverted() @ pose[b]) if p else tg.rest[b].inverted() @ pose[b]
            l, q, _ = basis.decompose()
            e = q.to_euler('XYZ', prev[b]) if b in prev else q.to_euler('XYZ')
            prev[b] = e.copy(); vals[b].append(tuple(e))
            if b == 'hips': loc.append(tuple(l))
    def curve_of(path, i, seq):
        fc = act.fcurve_ensure_for_datablock(rig, path, index=i)
        fc.keyframe_points.add(n)
        co = [0.0] * (2 * n)
        for j in range(n): co[2 * j] = float(j); co[2 * j + 1] = seq[j][i]
        fc.keyframe_points.foreach_set('co', co)
        for kp in fc.keyframe_points: kp.interpolation = 'LINEAR'
        fc.update()
    for b in bones:
        for i in range(3): curve_of(f'pose.bones["{b}"].rotation_euler', i, vals[b])
    for i in range(3): curve_of('pose.bones["hips"].location', i, loc)
    return act

# ------------------------------------------------------------------ swings
def phases(M):
    a, b = M['a'], M['b']
    return dict(pa=a * 0.62, a=a, m=(a + b) / 2, b=b, fo=b + (1 - b) * 0.32, se=b + (1 - b) * 0.68)

def swing(name, st, w, m, e, fo, *, lean=(-3, 11, 15, 12), low=(0.04, 0.03, 0.07, 0.05), fwd=(-0.07, 0.06, 0.12, 0.09), turn=None, yk=0.8, step=0.2, heel=26,
          off=None, edge=None, spin=None, hop=0.0, second=None, side=0.0, look=None, hurry=1.0, settle=None):
    """A cut: wind-up pose w (reached by pa, held to a), through m at the middle of the strike to e at b, on to the follow-through fo, back to the stance.
    lean: forward tip at w, m, e, fo; low: how much lower than the stance; fwd: the hips' forward shift; turn: the body's turn at w, m, e, fo (default from the hand's azimuth x yk);
    step: how far past the lunge the front foot lands; heel: the rear heel's lift at the strike. spin: degrees the whole body turns through the strike."""
    M = MOVES[name.split('_')[0]]; P = phases(M); a, b = P['a'], P['b']
    C = Clip(st, M['dur'], M['lunge'], a, b); H = st['hand']; C.name = name
    quick = min(P['pa'] * 0.6, 0.09 / M['dur'])  # (the wind-up answers the click at once, whatever it then takes to finish)
    for i, n in enumerate(('az', 'r', 'u', 'by', 'bp')):
        C.set(n, (0.0, H[i]), (quick, H[i] + (w[i] - H[i]) * 0.42), (P['pa'], H[i] + (w[i] - H[i]) * 0.86), (a, w[i]), (P['m'], m[i]), (b, e[i]), (P['fo'], fo[i]),
              (P['se'], fo[i] + (H[i] - fo[i]) * 0.72), (1.0, H[i]))
    t0 = st['turn']
    tk = turn or tuple(max(-62, min(62, p[0] * yk)) for p in (w, m, e, fo))
    C.set('yaw', (0.0, t0), (quick, t0 + (tk[0] - t0) * 0.35), (P['pa'], t0 + (tk[0] - t0) * 0.85), (a, tk[0]), (P['m'], tk[1]), (b, tk[2]), (P['fo'], tk[3]), (P['se'], tk[3] + (t0 - tk[3]) * 0.7), (1.0, t0))
    L0 = st['lean']
    C.set('lean', (0.0, L0), (a, L0 + lean[0]), (P['m'], L0 + lean[1]), (b, L0 + lean[2]), (P['fo'], L0 + lean[3]), (1.0, L0))
    Lw = st['low']
    C.set('low', (0.0, Lw), (a, Lw + low[0]), (P['m'], Lw + low[1]), (b, Lw + low[2]), (P['fo'], Lw + low[3]), (1.0, Lw))
    C.set('fwd', (0.0, 0.0), (a, fwd[0]), (P['m'], fwd[1]), (b, fwd[2]), (P['fo'], fwd[3]), (1.0, 0.0))
    if side: C.set('side', (0.0, 0.0), (a, -side), (b, side), (1.0, 0.0))
    if edge is not None: C.edge_fix = edge
    C.hop = hop
    # ---- feet
    Lb = C.root(b); L1 = C.root(1.0)
    fF, fR, fT = st['front']; rF, rR, rT = st['rear']
    def first(pred, default):
        n = len(C.roots or [0]) - 1
        for i in range(n + 1):
            q = i / max(1, n)
            if pred(q): return q
        return default
    # the front foot goes out as the strike starts, and lands when the body has nearly caught up with where it is going
    k_land = max(P['m'], first(lambda q: Lb - C.root(q) < 0.25, b)) if C.roots else P['m']
    k_land = min(k_land, b)
    C.front = [(0.0, 0.0, st['front']), (a * 0.65, k_land, (fF + Lb + step, fR, fT))]
    # the rear foot pushes off once the body has gone past what its leg can reach
    k_push = first(lambda q: C.root(q) > 0.45, None) if C.roots else None
    rear = [(0.0, 0.0, st['rear'])]
    rr = 1 - b
    if k_push is not None and k_push < b + rr * 0.2:
        k_arr = min(b + rr * 0.45, k_push + 0.26)
        rear.append((k_push, k_arr, (rF + Lb - min(0.3, Lb * 0.1), rR, rT)))  # (never farther behind than a leg reaches, however long the rush)
        heel_keys = [(0.0, 0.0), (a, 8), (k_push, heel), (k_arr, 0.0), (1.0, 0.0)]
    else:
        k_arr = b
        heel_keys = [(0.0, 0.0), (a, 4), (b, heel), (P['fo'], heel * 0.7), (1.0, 0.0)]
    C.set('heelR', *sorted(dict(heel_keys).items()))
    # the recovery brings the feet back under him: the back one a little ahead of the front one
    rec0 = max(k_arr, b + rr * 0.3)
    rear.append((rec0, min(0.97, rec0 + rr * 0.42), (rF + L1, rR, rT)))
    C.rear = rear
    C.front.append((b + rr * 0.42, 0.985, (fF + L1, fR, fT)))
    if spin is not None:
        C.set('spin', (0.0, 0.0), (a, 0.0), (b, spin), (1.0, spin))
    if off is not None:
        ow, oe = off
        for i, n in enumerate(('ox', 'oy', 'oz')):
            o0 = (st.get('off') or F(0.1, -0.42, -0.34))[i]
            C.set(n, (0.0, o0), (a, ow[i]), (b, oe[i]), (P['se'], oe[i] + (o0 - oe[i]) * 0.5), (1.0, o0))
    if second is not None: C.second = second
    if look is not None: C.look = look
    return C

def two(p, kaz=0.75, kr=0.9):
    """A hand pose for two hands: the hands stay nearer the body's middle (the blade's own direction does not change)."""
    return (p[0] * kaz, p[1] * kr, p[2], p[3], p[4])

OFF_CUT = (F(0.06, -0.4, -0.36), F(-0.14, -0.42, -0.36))     # the free hand: to the scabbard's mouth in the wind-up, thrown back for balance as the blade goes out
OFF_BACKHAND = (F(0.22, -0.32, -0.08), F(-0.12, -0.44, -0.34))

def cuts_sword(st, sfx, kaz=1.0, kr=1.0, heavy=False):
    """Every sword move, for one hand or (through kaz, kr) two."""
    H = (lambda p: two(p, kaz, kr)) if sfx else (lambda p: p)
    o = {} if sfx else {'off': OFF_CUT}; ob = {} if sfx else {'off': OFF_BACKHAND}
    n = lambda s: s + sfx
    # high on the right, down through the target to low on the left: the kesa cut
    out = [swing(n('slashR'), st, H((70, 0.34, 1.58, 126, 58)), H((10, 0.6, 1.26, -8, 6)), H((-38, 0.5, 1.0, -74, -12)), H((-54, 0.44, 0.97, -108, -20)), **o),
           # backhand: from low on the left, up and out to the right
           swing(n('slashL'), st, H((-62, 0.34, 1.0, -135, 4)), H((6, 0.58, 1.2, 10, 8)), H((58, 0.62, 1.38, 78, 22)), H((82, 0.56, 1.44, 112, 30)), step=0.22, **ob),
           # both up, straight down the middle, the trunk folding over it
           swing(n('overhead'), st, H((16, 0.42, 1.82, 6, 126)), H((6, 0.58, 1.5, 2, 40)), H((3, 0.62, 1.02, 0, -18)), H((2, 0.56, 0.93, 0, -34)),
                 lean=(-7, 12, 26, 22), low=(-0.01, 0.04, 0.11, 0.08), fwd=(-0.09, 0.08, 0.14, 0.11), yk=0.5, **o),
           # the shoulder drives the point out on a line
           swing(n('thrust'), st, H((50, 0.22, 1.22, 4, 6)), H((24, 0.48, 1.25, 2, 3)), H((6, 0.74, 1.27, 0, 2)), H((6, 0.72, 1.25, 0, 0)),
                 lean=(-2, 10, 18, 16), low=(0.05, 0.06, 0.1, 0.08), fwd=(-0.08, 0.08, 0.16, 0.14), turn=(38, 8, -30, -26), step=0.28, edge=F(0, 0, 1), heel=34, **ob),
           # high on the left, down and across to low on the right
           swing(n('crossCut'), st, H((-40, 0.42, 1.6, -116, 58)), H((2, 0.6, 1.22, 8, 4)), H((52, 0.62, 0.98, 72, -12)), H((76, 0.55, 0.93, 105, -18)), yk=0.6, **ob),
           # from behind the right leg up to over his head
           swing(n('rising'), st, H((48, 0.4, 0.88, 112, -38)), H((16, 0.56, 1.2, 10, 36)), H((6, 0.46, 1.62, 2, 92)), H((4, 0.4, 1.68, 0, 112)),
                 lean=(14, 6, -8, -10), low=(0.1, 0.03, -0.02, -0.02), fwd=(-0.04, 0.05, 0.05, 0.03), yk=0.6, heel=38, **o),
           # the whole body goes round on the spot, blade straight out
           swing(n('spin'), st, H((50, 0.42, 1.16, 85, 2)), H((16, 0.5, 1.14, 20, 2)), H((-16, 0.5, 1.14, -24, 2)), H((-46, 0.44, 1.14, -80, 0)),
                 turn=(36, 12, -10, -30), spin=-360, hop=0.09, lean=(2, 6, 8, 8), low=(0.08, 0.09, 0.08, 0.07), fwd=(0, 0, 0, 0), step=0.05, **o),
           # the draw cut: crouched and coiled to the left, out across the body at full stretch
           swing(n('iai'), st, H((-56, 0.3, 1.0, -150, -4)), H((6, 0.62, 1.18, 8, 4)), H((66, 0.66, 1.22, 86, 8)), H((92, 0.6, 1.26, 120, 10)),
                 lean=(14, 16, 20, 14), low=(0.12, 0.1, 0.12, 0.08), fwd=(-0.03, 0.1, 0.16, 0.1), step=0.3, heel=36, **ob),
           # the charged rush: blade trailing low on the right, through the target, out to the left
           swing(n('dash'), st, H((50, 0.32, 0.96, 150, 8)), H((2, 0.62, 1.14, -6, 2)), H((-44, 0.52, 1.1, -86, -4)), H((-60, 0.44, 1.1, -120, -6)),
                 lean=(26, 24, 18, 12), low=(0.14, 0.12, 0.12, 0.08), fwd=(0.02, 0.12, 0.14, 0.08), step=0.3, heel=40, **o),
           swing(n('runSlash'), st, H((-50, 0.34, 1.02, -130, 2)), H((4, 0.6, 1.14, 6, 2)), H((62, 0.62, 1.12, 86, 0)), H((86, 0.55, 1.14, 118, 0)),
                 lean=(20, 20, 16, 10), low=(0.1, 0.09, 0.1, 0.06), fwd=(0.03, 0.1, 0.12, 0.07), step=0.3, heel=38, **ob),
           # a parry turned into a stab, quick and short
           swing(n('counter'), st, H((46, 0.24, 1.24, 4, 8)), H((22, 0.5, 1.27, 2, 4)), H((6, 0.76, 1.3, 0, 3)), H((6, 0.72, 1.28, 0, 2)),
                 lean=(0, 12, 20, 16), low=(0.05, 0.06, 0.1, 0.08), fwd=(-0.04, 0.1, 0.16, 0.12), turn=(36, 6, -32, -26), step=0.3, edge=F(0, 0, 1), heel=36, **ob),
           # from the air: both hands high, point down, driven in as he lands
           swing(n('plunge'), st, H((8, 0.5, 1.72, 2, -68)), H((6, 0.56, 1.4, 1, -70)), H((6, 0.64, 0.8, 0, -66)), H((6, 0.6, 0.8, 0, -62)),
                 lean=(-4, 14, 34, 28), low=(-0.02, 0.1, 0.34, 0.3), fwd=(0, 0.04, 0.1, 0.08), yk=0.3, step=0.06, heel=8, look=(0, 16)),
           ]
    if not sfx:  # (one-handed, only from the saddle: Combat.mountedSwing)
        out += [swing('sweepR', st, (72, 0.32, 1.28, 130, 16), (6, 0.6, 1.2, -4, 2), (-44, 0.5, 1.1, -82, -6), (-60, 0.44, 1.08, -118, -10), step=0.1),
                swing('sweepL', st, (-70, 0.34, 1.16, -135, 10), (4, 0.58, 1.2, 8, 2), (60, 0.6, 1.2, 84, -4), (86, 0.52, 1.2, 120, -8), step=0.1)]
    if sfx:  # (only two-handed blades have these)
        # as wide as he can turn, the weight going across
        out += [swing(n('sweepR'), st, (72, 0.28, 1.2, 140, 22), (4, 0.52, 1.14, -4, 2), (-44, 0.46, 1.05, -84, -8), (-60, 0.4, 1.02, -122, -12), step=0.14, lean=(-2, 12, 14, 10), low=(0.05, 0.05, 0.08, 0.06)),
                swing(n('sweepL'), st, (-74, 0.3, 1.12, -140, 18), (2, 0.52, 1.14, 6, 2), (58, 0.5, 1.08, 86, -6), (84, 0.44, 1.05, 124, -10), step=0.14, lean=(-2, 12, 14, 10), low=(0.05, 0.05, 0.08, 0.06)),
                # the whole body falls behind it, and it hits the ground
                swing(n('slam'), st, (6, 0.4, 1.82, 0, 138), (2, 0.5, 1.56, 0, 42), (0, 0.62, 0.72, 0, -32), (0, 0.6, 0.68, 0, -36),
                      lean=(-10, 12, 34, 30), low=(-0.04, 0.04, 0.24, 0.2), fwd=(-0.12, 0.08, 0.18, 0.14), yk=0.4, step=0.2, heel=30, look=(0, 12))]
    return out

def cuts_spear(st):
    # thrusts run down a line, the left hand letting the shaft slide through (Player.js gripPose keeps it on the shaft)
    return [swing('yariThrust', st, (84, 0.3, 1.08, -1, 4), (58, 0.22, 1.12, -1, 4), (24, 0.5, 1.18, 0, 3), (26, 0.48, 1.16, 0, 2), turn=(42, 26, -2, 2),
                  lean=(0, 8, 14, 12), low=(0.03, 0.04, 0.07, 0.06), fwd=(-0.08, 0.06, 0.14, 0.12), step=0.22, edge=F(0, -1, 0), heel=30),
            swing('yariThrust2', st, (88, 0.32, 1.22, -2, -2), (58, 0.24, 1.26, -1, -1), (20, 0.54, 1.34, 0, -1), (22, 0.5, 1.3, 0, -1), turn=(46, 22, -8, -4),
                  lean=(-2, 10, 18, 14), low=(0.02, 0.04, 0.08, 0.06), fwd=(-0.1, 0.08, 0.16, 0.13), step=0.26, edge=F(0, -1, 0), heel=34),
            # the shaft swings round with the hands as its pivot: the butt goes the other way
            swing('yariSweep', st, (60, 0.38, 1.16, 105, 8), (8, 0.42, 1.1, -4, 2), (-26, 0.42, 1.04, -70, -2), (-34, 0.38, 1.02, -100, -4), turn=(40, 10, -24, -30), step=0.12, lean=(0, 8, 10, 8), heel=20),
            swing('yariLunge', st, (92, 0.34, 1.06, -2, 6), (60, 0.24, 1.12, -1, 4), (16, 0.6, 1.18, 0, 2), (20, 0.56, 1.14, 0, 1), turn=(50, 22, -14, -8),
                  lean=(4, 14, 24, 18), low=(0.06, 0.08, 0.14, 0.1), fwd=(-0.1, 0.1, 0.2, 0.15), step=0.34, edge=F(0, -1, 0), heel=42),
            swing('dashThrust', st, (88, 0.32, 1.0, -3, 4), (54, 0.26, 1.08, -1, 3), (14, 0.6, 1.16, 0, 2), (18, 0.56, 1.12, 0, 1), turn=(48, 24, -14, -8),
                  lean=(24, 22, 22, 14), low=(0.12, 0.1, 0.12, 0.08), fwd=(0.02, 0.12, 0.16, 0.1), step=0.34, edge=F(0, -1, 0), heel=42)]

def cuts_naginata(st):
    # the long blade goes round in big arcs; the hands pass the shaft across the body and the butt answers the blade
    return [swing('naginataR', st, (52, 0.36, 1.3, 112, 42), (10, 0.42, 1.12, -4, 4), (-24, 0.42, 1.0, -70, -12), (-32, 0.38, 0.98, -104, -18), turn=(42, 10, -26, -32), step=0.14, lean=(-2, 10, 14, 10)),
            swing('naginataL', st, (-36, 0.34, 1.24, -112, 34), (8, 0.42, 1.12, 6, 4), (34, 0.42, 1.02, 74, -10), (42, 0.38, 1.0, 106, -16), turn=(-32, 8, 34, 42), step=0.14, lean=(-2, 10, 14, 10)),
            swing('naginataRise', st, (40, 0.34, 0.92, -8, -36), (22, 0.38, 1.14, -2, 26), (12, 0.36, 1.42, 0, 68), (10, 0.32, 1.48, 0, 80), turn=(30, 16, 2, -2), lean=(14, 6, -6, -8), low=(0.1, 0.03, -0.02, -0.02), heel=34),
            swing('naginataSpin', st, (30, 0.36, 1.18, 90, 6), (14, 0.4, 1.1, 8, 2), (-8, 0.4, 1.1, -30, 2), (-20, 0.36, 1.08, -80, 0), turn=(40, 14, -8, -24), spin=-360, hop=0.08, lean=(2, 6, 8, 8), low=(0.06, 0.07, 0.07, 0.06), fwd=(0, 0, 0, 0), step=0.05)]

def cuts_axe(st, sfx=''):
    H = (lambda p: two(p, 0.75, 0.92)) if sfx else (lambda p: p)
    o = {} if sfx else {'off': OFF_CUT}; ob = {} if sfx else {'off': OFF_BACKHAND}
    n = lambda s: s + sfx
    # a long wind-up, the head dropping behind him, then it all goes in at once and stops short: weight, not speed
    return [swing(n('axeR'), st, H((76, 0.42, 1.66, 132, 74)), H((12, 0.58, 1.24, -6, 2)), H((-24, 0.54, 0.98, -48, -24)), H((-36, 0.48, 0.92, -68, -38)), lean=(-6, 12, 22, 20), low=(0.0, 0.04, 0.1, 0.08), step=0.16, **o),
            swing(n('axeL'), st, H((-56, 0.34, 1.32, -122, 56)), H((4, 0.6, 1.16, 8, 0)), H((40, 0.6, 0.94, 58, -20)), H((56, 0.55, 0.88, 78, -34)), lean=(-4, 12, 20, 18), low=(0.0, 0.04, 0.1, 0.08), step=0.16, **ob),
            swing(n('axeDown'), st, H((14, 0.42, 1.84, 4, 130)), H((8, 0.58, 1.5, 2, 40)), H((4, 0.64, 0.92, 0, -30)), H((2, 0.6, 0.84, 0, -42)), lean=(-9, 12, 32, 28), low=(-0.03, 0.04, 0.16, 0.14), fwd=(-0.12, 0.08, 0.16, 0.13), yk=0.4, step=0.18, heel=30, **o)]

def cuts_club(st):
    # the same, heavier still: the whole body has to start it, and the follow-through carries him round
    return [swing('clubR', st, (76, 0.26, 1.3, 150, 40), (10, 0.56, 1.12, -6, -4), (-42, 0.56, 0.95, -64, -22), (-62, 0.5, 0.9, -92, -30), lean=(-6, 12, 20, 18), low=(0.02, 0.04, 0.1, 0.08), step=0.14),
            swing('clubL', st, (-70, 0.28, 1.25, -140, 32), (6, 0.56, 1.1, 8, -4), (46, 0.56, 0.95, 68, -22), (66, 0.5, 0.9, 96, -30), lean=(-6, 12, 20, 18), low=(0.02, 0.04, 0.1, 0.08), step=0.14),
            swing('clubDown', st, (6, 0.4, 1.8, 2, 132), (2, 0.5, 1.46, 0, 36), (0, 0.6, 0.85, 0, -30), (0, 0.56, 0.78, 0, -38), lean=(-10, 12, 34, 30), low=(-0.03, 0.04, 0.2, 0.17), fwd=(-0.12, 0.08, 0.16, 0.13), yk=0.4, step=0.18, heel=30),
            swing('clubSlam', st, (4, 0.42, 1.84, 0, 140), (2, 0.5, 1.6, 0, 52), (0, 0.66, 0.66, 0, -40), (0, 0.62, 0.62, 0, -44), lean=(-12, 12, 38, 34), low=(-0.05, 0.04, 0.26, 0.22), fwd=(-0.14, 0.08, 0.2, 0.15), yk=0.4, step=0.22, heel=34, look=(0, 14))]

def cuts_dagger(st):
    # small and close: the hand does the work and the body stays low behind it
    OF = (F(0.26, -0.24, -0.2), F(-0.1, -0.4, -0.3))
    return [swing('tantoStab', st, (46, 0.3, 1.18, 8, 6), (24, 0.46, 1.22, 2, 4), (8, 0.66, 1.26, 0, 4), (8, 0.62, 1.24, 0, 2), turn=(34, 8, -24, -20), step=0.14, lean=(0, 8, 14, 12), low=(0.02, 0.03, 0.06, 0.05), fwd=(-0.04, 0.06, 0.12, 0.1), edge=F(0, -1, 0), heel=24, off=OF),
            swing('tantoFlick', st, (-42, 0.28, 1.2, -110, 10), (0, 0.5, 1.25, 2, 6), (46, 0.55, 1.3, 70, 14), (62, 0.5, 1.3, 95, 18), step=0.12, lean=(2, 8, 10, 8), low=(0.02, 0.03, 0.04, 0.03), heel=20, off=OF),
            swing('tantoRush', st, (50, 0.3, 1.02, 6, 2), (28, 0.46, 1.12, 2, 6), (8, 0.72, 1.24, 0, 8), (8, 0.68, 1.22, 0, 6), turn=(40, 10, -28, -24), lean=(18, 18, 22, 16), low=(0.1, 0.08, 0.1, 0.08), fwd=(0, 0.1, 0.16, 0.12), step=0.3, edge=F(0, -1, 0), heel=40, off=OF)]

def flurry(st, sfx=''):
    """The Flurry Rush: eight cuts, each from where the last one ended. A fast rhythm of the wrists and shoulders, no steps."""
    M = MOVES['flurry']; C = Clip(st, M['dur'], 0.0, 0.02, 0.98); C.name = 'flurry' + sfx
    n = 8; keys = {c: [(0.0, st['hand'][i])] for i, c in enumerate(('az', 'r', 'u', 'by', 'bp'))}; yk = [(0.0, st['turn'])]
    for i in range(n):
        k1 = (i + 1) / n; R = i % 2 == 0; hi = (i // 2) % 2 == 0
        e = (-40, 0.5, 1.02 if hi else 1.3, -70, -10 if hi else 8) if R else (46, 0.5, 1.3 if hi else 1.02, 72, 8 if hi else -10)
        for j, c in enumerate(('az', 'r', 'u', 'by', 'bp')): keys[c].append((k1, e[j] * (1 if c != 'r' else 1)))
        yk.append((k1, (e[0]) * 0.55))
    for c, v in keys.items(): C.ch[c] = v
    C.ch['yaw'] = yk
    C.set('lean', (0.0, st['lean']), (0.12, st['lean'] + 12), (0.88, st['lean'] + 12), (1.0, st['lean']))
    C.set('low', (0.0, st['low']), (0.12, st['low'] + 0.06), (0.88, st['low'] + 0.06), (1.0, st['low']))
    return C

# ------------------------------------------------------------------ the strike after a backflip
def root_glide(dur, k0, k1, lunge):
    """How far the game has carried him at each moment of a move that glides over k0..k1 (Player.update, eased at 20 /s)."""
    n = max(4, round(dur * FPS)); dt = dur / n; v = x = 0.0; out = [0.0]
    for i in range(n):
        k = i / n; want = lunge / (dur * (k1 - k0)) if k0 < k < k1 else 0.0
        v += (want - v) * min(1.0, 20 * dt); x += v * dt; out.append(x)
    return out

def flip_strike(name, st, w, m, e, fo, *, carry=4.0, **kw):
    """A leap back in after a backflip (Combat.js flip): a crouch, both feet off together as the glide starts, the blade raised
    over the flight and brought down through the foe as he lands at its end, the knees taking the landing. The game makes the
    leap (Combat.update) and its length (to the foe, `carry` here): the feet go with the body over the glide, tucked up in the air."""
    M = MOVES[name.split('_')[0]]; k0, k1 = M['glide']
    C = swing(name, st, w, m, e, fo, **kw)
    C.roots = root_glide(M['dur'], k0, k1, carry); L1 = C.root(1.0)
    (fF, fR, fT), (rF, rR, rT) = st['front'], st['rear']
    C.front = [(0.0, 0.0, st['front']), (k0, k1, (fF + L1, fR, fT))]
    C.rear = [(0.0, 0.0, st['rear']), (k0 + 0.02, k1 + 0.02, (rF + L1 + 0.12, rR, rT))]
    C.hop, C.hopwin = 0.34, (k0, k1)
    Lw, L0 = st['low'], st['lean']
    C.set('low', (0.0, Lw), (k0 * 0.8, Lw + 0.14), (k0 + 0.06, Lw - 0.02), (k1 - 0.1, Lw), (k1 + 0.04, Lw + 0.2), (k1 + 0.16, Lw + 0.1), (1.0, Lw))
    C.set('lean', (0.0, L0), (k0 * 0.8, L0 + 14), (k0 + 0.1, L0 + 4), (M['a'], L0 - 2), (k1, L0 + 22), (k1 + 0.12, L0 + 14), (1.0, L0))
    C.set('heelR', (0.0, 0.0), (k0 * 0.8, 20), (k0 + 0.04, 40), (k1, 0.0), (1.0, 0.0))
    C.set('heelF', (0.0, 0.0), (k0 * 0.8, 10), (k0 + 0.04, 30), (k1, 0.0), (1.0, 0.0))
    return C

def flip_clips():
    """One-handed blades (and axes, daggers: any free-handed weapon), two-handed ones, and the spear's thrust."""
    S1, S2, SP = S['sword1'], S['sword2'], S['spear']; H2 = lambda p: two(p, 0.72, 0.9)
    # high over the right shoulder in the air, down across him to low on the left as he lands
    w, m, e, fo = (46, 0.38, 1.84, 70, 112), (10, 0.6, 1.42, 6, 30), (-30, 0.58, 0.96, -46, -22), (-44, 0.5, 0.9, -76, -30)
    return [flip_strike('flipStrike', S1, w, m, e, fo, off=OFF_CUT, yk=0.6),
            flip_strike('flipStrike_2H', S2, H2(w), H2(m), H2(e), H2(fo), yk=0.5),
            # the shaft drawn back as he rises, driven down the line as he lands
            flip_strike('flipThrust', SP, (90, 0.32, 1.2, -2, 10), (60, 0.26, 1.18, -1, 4), (16, 0.6, 1.14, 0, -4), (20, 0.56, 1.1, 0, -6),
                        turn=(48, 22, -14, -8), edge=F(0, -1, 0))]

# ------------------------------------------------------------------ what plays in stance and on the move
def stance_clip(st):
    """Two seconds of breathing and a small shift of weight, as 12 keys (the game plays it at its own pace)."""
    C = Clip(st, 2.4); C.look = (0.0, 4.0)
    H = st['hand']
    C.set('low', *[(i / 12, st['low'] + 0.008 * (1 - math.cos(i / 12 * 2 * math.pi)) / 2) for i in range(13)])
    C.set('u', *[(i / 12, H[2] + 0.012 * (1 - math.cos(i / 12 * 2 * math.pi)) / 2) for i in range(13)])
    C.set('lean', *[(i / 12, st['lean'] + 0.8 * (1 - math.cos(i / 12 * 2 * math.pi)) / 2) for i in range(13)])
    C.set('bp', *[(i / 12, H[4] + 1.2 * math.sin(i / 12 * 2 * math.pi)) for i in range(13)])
    return C

def moving_clip(st, name, gait, swing_deg):
    """One stride of the arms (right heel strike to the next, as the motion capture): the hand pose, swinging with the stride."""
    H = MOVING[name][gait]; C = Clip(dict(st, hand=H, turn=8 if st['lead'] == 'R' else 18, lean=0, low=0.0)); C.look = (0.0, 2.0)
    s = swing_deg; K = lambda v, a: [(i / 12, v + a * math.cos(i / 12 * 2 * math.pi)) for i in range(13)]
    # (right foot forward at 0: the right arm is back then, and forward half a stride later)
    C.ch['az'] = K(H[0], s * 0.8); C.ch['by'] = K(H[3], s); C.ch['r'] = K(H[1], -0.03 * min(1, s / 6)); C.ch['u'] = K(H[2], 0.012 * min(2, s / 4))
    C.ch['yaw'] = [(0.0, 0.0), (1.0, 0.0)]
    C.trunk = MOVING[name].get('turn', 0)  # (a polearm is carried with the left shoulder forward: Player.js TRUNK_TURN turns the same trunk over the legs)
    C.edge_fix = st['edge']
    C.second = st['second']
    return C

CARRY = {  # data as in src/player/Player.js CARRY (model frame: +X forward, +Y up, +Z right), and the grasp's place along the haft
    'hip': dict(at=(0.1, 1.05, -0.2), to=(-0.86, -0.48, -0.14), edge=(0.35, 1, 0), st='sword1', yawk=-10, lean=4),
    'back': dict(at=(-0.27, 1.75, 0.3), to=(-0.03, -0.84, -0.54), edge=(-1, 0, 0), st='sword2', yawk=16, lean=-3),
    'pole': dict(at=(-0.16, 1.3, 0.27), to=(-0.25, 0.85, 0.47), edge=(-1, 0, 0), st='spear', yawk=26, lean=2),
    'belt': dict(at=(0.04, 0.9, 0.3), to=(0.02, 1, 0.07), edge=(1, 0, 0), st='axe', yawk=8, lean=14),
    'small': dict(at=(0.21, 1.12, -0.13), to=(-0.3, -0.2, 0.93), edge=(0, 1, 0), st='dagger', yawk=-4, lean=6),
}
GRASP = 0.4  # the share of a draw at which the hand closes on the weapon (Player.js DRAW)
def polar(C):
    f, u, r = C['at']; az = math.degrees(math.atan2(r, f)); rr = math.hypot(f, r)
    v = Vector((C['to'][0], C['to'][1], C['to'][2])).normalized()
    by = math.degrees(math.atan2(v.z, v.x)); bp = math.degrees(math.asin(max(-1, min(1, v.y))))
    return (az, rr, u, by, bp)

def draw_clip(name, sv):
    """The hand goes to the weapon where it rides, closes on it, and brings it out to the stance. Played backwards it is the sheathe."""
    K = CARRY[name]; st = S[K['st']]; H = st['hand']; g = polar(K)
    C = Clip(dict(st, turn=st['turn'] * 0.5, lean=K['lean']), 0.6, 0.0)
    C.free = True
    # start where the arm hangs (the game fades in from whatever it was doing)
    h0 = (20, 0.3, 0.92, g[3], g[4])
    for i, n in enumerate(('az', 'r', 'u', 'by', 'bp')):
        C.set(n, (0.0, h0[i]), (GRASP, g[i]), ((GRASP + 1) / 2, g[i] + (H[i] - g[i]) * 0.55), (1.0, H[i]))
    C.set('yaw', (0.0, 0.0), (GRASP, K['yawk']), (1.0, st['turn']))
    C.set('lean', (0.0, 2.0), (GRASP, K['lean']), (1.0, st['lean']))
    C.set('low', (0.0, 0.03), (GRASP, 0.05), (1.0, st['low']))
    e_c = F(K['edge'][0], K['edge'][1], K['edge'][2])
    C.edge_fix = None; C.edge0 = st['edge']; C.b = C.a = 0.0; C.edge_keys = (e_c, st['edge'])
    C.second = None
    return C

# ------------------------------------------------------------------ main
LENGTHS = {'yari': (1.42, 0.87), 'dash': (1.1, 0.2), 'naginata': (1.4, 0.77), 'club': (1.04, 0.34), 'tanto': (0.39, 0.04), 'axe': (0.74, 0.06)}
def clearance(sv, poses, name):
    """How close the blade comes to his trunk and head in a baked clip (m, from the skeleton's axis): a clip that cuts himself shows here."""
    best = 9.0
    G = G_INV.inverted()
    fam = next((v for k, v in LENGTHS.items() if name.lower().startswith(k)), None)
    if name == 'dashThrust': fam = LENGTHS['yari']
    front, rear = fam or ((1.55, 0.4) if name.endswith('_2H') else (1.1, 0.2))
    for p in poses:
        h = p['hand_R']; W = h.to_3x3() @ G; o = h @ PALM['R']; D = W @ Vector((0, -1, 0))
        pts = [o + D * (-rear + (front + rear) * i / 10) for i in range(11)]
        for n, r in (('hips', 0.2), ('spine', 0.2), ('chest', 0.22), ('neck', 0.09), ('head', 0.13)):
            a = p[n].translation; b = p[n] @ Vector((0, 0.2 if n != 'head' else 0.28, 0))
            ab = b - a
            for q in pts:
                t = max(0.0, min(1.0, (q - a).dot(ab) / ab.length_squared)); best = min(best, (a + ab * t - q).length - r)
    return best

def main():
    OUT = lib.out_dir(os.path.join(ROOT, 'public', 'assets', 'characters'))
    lib.reset(); bpy.context.scene.render.fps = FPS
    rig = lib.armature(rig_ronin.BONES, 'Wanderer')
    sv = Solver(rig)
    swings = cuts_sword(S['sword1'], '') + cuts_sword(S['sword2'], '_2H', 0.72, 0.9) + cuts_spear(S['spear']) + cuts_naginata(S['naginata']) + cuts_axe(S['axe'])         + cuts_axe(S['heavy'], '_2H') + cuts_club(S['heavy']) + cuts_dagger(S['dagger']) + [flurry(S['sword1']), flurry(S['sword2'], '_2H')] + flip_clips()
    for C in swings:
        sv.miss = sv.missL = sv.slide = 0.0
        poses = bake(sv, C.name, C)
        print(f'SWING {C.name:15s} {len(poses):3d} keys, right hand short by {sv.miss:.3f}, left {sv.missL:.3f} (slid {sv.slide:.2f}), blade to body {clearance(sv, poses, C.name):.2f} m')
    for name, st in S.items():
        bake(sv, 'Stance_' + name, stance_clip(st), n=12)
        bake(sv, 'Parry_' + name, parry_clip(name, st), n=2)
        for gait, sw in zip(('walk', 'run', 'sprint'), MOVING[name]['swing']):
            bake(sv, f'{gait.capitalize()}_{name}', moving_clip(st, name, gait, sw), n=12)
    for name in CARRY:
        bake(sv, 'Draw_' + name, draw_clip(name, sv), n=24)
    bpy.context.scene.frame_start, bpy.context.scene.frame_end = 0, 100
    rig.animation_data.action = bpy.data.actions['Stance_sword1']; lib.rest(rig)
    path = os.path.join(OUT, 'swings.glb')
    lib.export(path, export_optimize_animation_size=True)
    print('CLIPS', len(bpy.data.actions), 'SIZE', os.path.getsize(path) // 1024, 'KB')

if __name__ == '__main__':
    main()
