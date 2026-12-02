"""
Builds Veilspire's world objects in Blender as static glTF models:
  public/assets/buildings/  house, two, kura, pagoda, torii, lantern, sakura
  public/assets/flora/      umbrella, autumn, pine, snowpine, willow, deadtree, glowtree, palm, boulder,
                            reeds, crystal, obsidian, cactus, coral, gear, pillar
The game (src/world/Places.js, Flora.js) swaps these in through public/assets/manifest.json, scaling each
to the footprint / height of the object it replaces and instancing it (one draw per material).
Run:  blender -b -P tools/blender/build_props.py -- public/assets [name or category ...]
"""
import sys, os, math, random
sys.path.insert(0, os.path.dirname(__file__))
import bpy
import lib
from lib import Builder, mat

BASE = lib.out_dir('public/assets')
ROOT = os.path.join(os.path.dirname(__file__), '..', '..')
PREVIEW = os.path.join(ROOT, 'assets_src', 'previews'); os.makedirs(PREVIEW, exist_ok=True)

def M():
    return {
        'plaster': mat('Plaster', '#efe8da', 0.9), 'wood': mat('Wood', '#5a3e28', 0.75), 'woodl': mat('WoodLight', '#8a6a4a', 0.7),
        'stone': mat('Stone', '#6e6a62', 0.95), 'stoned': mat('StoneDark', '#55524c', 0.95), 'roof': mat('RoofTile', '#3a3e48', 0.45, 0.15),
        'ridge': mat('RidgeTile', '#9aa0a8', 0.5, 0.2), 'shoji': mat('Shoji', '#f6ecd4', 0.9, emit='#ffc070', emit_strength=0.25),
        'lattice': mat('Lattice', '#3a2618', 0.7), 'lacquer': mat('Lacquer', '#c8321e', 0.35), 'black': mat('BlackLacquer', '#1c1a1a', 0.35),
        'noren': mat('Noren', '#2a3a6a', 0.9), 'gold': mat('Gold', '#d8a840', 0.3, 0.9), 'namako': mat('Namako', '#2c2c32', 0.6),
        'fire': mat('LanternFire', '#ffd890', 0.6, emit='#ffb050', emit_strength=2.0),
    }

# ---------------------------------------------------------------- curved hip roof with corrugated tiles
def hip_roof(b, m, w, d, rise, over, lift, z, ridge_mat, tiles=True, nu=24, ns=10, thick=0.14):
    swap = d > w
    W, D = (d, w) if swap else (w, d)
    ew, ed = W / 2 + over, D / 2 + over; rl = max(0.01, ew - ed)
    faces = [((-ew, -ed), (ew, -ed), (-rl, 0), (rl, 0)), ((ew, ed), (-ew, ed), (rl, 0), (-rl, 0)),
             ((ew, -ed), (ew, ed), (rl, 0), (rl, 0)), ((-ew, ed), (-ew, -ed), (-rl, 0), (-rl, 0))]
    verts, polys = [], []
    for b0, b1, t0, t1 in faces:
        base = len(verts); blen = math.dist(b0, b1)
        for j in range(ns + 1):
            s = j / ns
            for i in range(nu + 1):
                u = i / nu
                bx, by = b0[0] + (b1[0] - b0[0]) * u, b0[1] + (b1[1] - b0[1]) * u
                tx, ty = t0[0] + (t1[0] - t0[0]) * u, t0[1] + (t1[1] - t0[1]) * u
                h = rise * s ** 1.6 + lift * abs(2 * u - 1) ** 4 * (1 - s) ** 2
                if tiles: h += 0.045 * abs(math.sin(u * blen / 0.28 * math.pi))  # rows of round-backed kawara tiles
                x, y = bx + (tx - bx) * s, by + (ty - by) * s
                if swap: x, y = y, x
                verts.append((x, y, z + h))
        for j in range(ns):
            for i in range(nu):
                a = base + j * (nu + 1) + i
                polys.append((a, a + 1, a + nu + 2, a + nu + 1))
    b.mesh(verts, polys, m, smooth=True, solidify=thick)
    L = rl * 2 + 0.6  # ridge cap + onigawara end ornaments
    b.box((0.4, L, 0.35) if swap else (L, 0.4, 0.35), (0, 0, z + rise + 0.12), ridge_mat, bevel=0.05)
    for sgn in (-1, 1):
        p = (0, sgn * L / 2) if swap else (sgn * L / 2, 0)
        b.box((0.45, 0.45, 0.65), (p[0], p[1], z + rise + 0.3), ridge_mat, bevel=0.08)

def shoji(b, m, x, y, z, w, h, facing):  # lattice window on a wall facing -y / +y / -x / +x
    rot = {'y-': 0, 'y+': 180, 'x-': -90, 'x+': 90}[facing]
    cr, sr = math.cos(math.radians(rot)), math.sin(math.radians(rot))
    def P(lx, lz, out=0.0): return (x + lx * cr + out * sr, y + lx * sr - out * cr, z + lz)
    b.box((w, 0.03, h), P(0, 0), m['shoji'], rot=(0, 0, rot))
    for lx in (-w / 2, w / 2): b.box((0.07, 0.07, h + 0.07), P(lx, 0, 0.03), m['lattice'], rot=(0, 0, rot))
    for lz in (-h / 2, h / 2): b.box((w + 0.07, 0.07, 0.07), P(0, lz, 0.03), m['lattice'], rot=(0, 0, rot))
    for k in range(1, 4): b.box((0.025, 0.04, h), P(-w / 2 + k * w / 4, 0, 0.025), m['lattice'], rot=(0, 0, rot))
    for k in range(1, 5): b.box((w, 0.04, 0.025), P(0, -h / 2 + k * h / 5, 0.025), m['lattice'], rot=(0, 0, rot))

def house_body(b, m, w, d, h, windows=True, door=True, kura=False):
    b.box((w + 0.8, d + 0.8, 0.9), (0, 0, 0.45), m['stone'], bevel=0.06)
    b.box((w + 0.3, d + 0.3, 0.15), (0, 0, 0.95), m['woodl'], bevel=0.02)
    base = 1.0
    b.box((w, d, h), (0, 0, base + h / 2), m['plaster'])
    if kura:  # namako lower wall: dark tiles with a white diagonal grid
        b.box((w + 0.05, d + 0.05, h * 0.35), (0, 0, base + h * 0.175), m['namako'])
        for i in range(int(w / 0.5)):
            for sy in (-1, 1): b.box((0.05, 0.02, h * 0.45), (-w / 2 + 0.25 + i * 0.5, sy * (d / 2 + 0.035), base + h * 0.175), m['plaster'], rot=(0, 45, 0))
        return base
    posts = max(2, round(w / 2.2))
    for i in range(posts + 1):
        for sy in (-1, 1): b.box((0.26, 0.26, h + 0.05), (-w / 2 + i * w / posts, sy * d / 2, base + h / 2), m['wood'], bevel=0.02)
    for sx in (-1, 1): b.box((0.26, 0.26, h + 0.05), (sx * w / 2, 0, base + h / 2), m['wood'], bevel=0.02)
    for zz in (0.35, h * 0.58, h - 0.1):
        for sy in (-1, 1): b.box((w + 0.3, 0.14, 0.18), (0, sy * (d / 2 + 0.03), base + zz), m['wood'], bevel=0.015)
        for sx in (-1, 1): b.box((0.14, d + 0.3, 0.18), (sx * (w / 2 + 0.03), 0, base + zz), m['wood'], bevel=0.015)
    if windows:
        n = max(2, int(w / 2.2))
        for i in range(n):
            lx = -w / 2 + (i + 0.5) * w / n
            if door and abs(lx) < 1.0: continue
            shoji(b, m, lx, -d / 2 - 0.05, base + h * 0.42, w / n - 0.5, h * 0.36, 'y-')
        for sx, f in ((-1, 'x-'), (1, 'x+')): shoji(b, m, sx * (w / 2 + 0.05), 0, base + h * 0.42, d * 0.45, h * 0.32, f)
    if door:
        for k in (-1, 1): b.box((0.62, 0.08, 2.0), (k * 0.32, -d / 2 - 0.06, base + 1.0), m['wood'], bevel=0.01)
        for k in range(8): b.box((0.03, 0.1, 1.9), (-0.55 + k * 0.157, -d / 2 - 0.1, base + 1.0), m['lattice'])
        for k in range(4): b.box((0.36, 0.02, 0.6), (-0.57 + k * 0.38, -d / 2 - 0.35, base + 1.9), m['noren'])  # noren curtain
        b.cyl(0.02, 1.6, (0, -d / 2 - 0.35, base + 2.22), m['woodl'], rot=(0, 90, 0), verts=6)
    b.box((w + 0.3, 1.2, 0.14), (0, -d / 2 - 0.7, base - 0.05), m['woodl'], bevel=0.02)  # engawa veranda
    for i in range(4): b.box((0.18, 0.18, h), (-w / 2 + i * w / 3, -d / 2 - 1.2, base + h / 2), m['wood'], bevel=0.02)
    return base

def house(b, m):
    w, d, h = 9, 7, 3.8
    base = house_body(b, m, w, d, h)
    hip_roof(b, m['roof'], w, d, min(w, d) * 0.42, 1.2, 0.45, base + h, m['ridge'])

def two(b, m):
    w, d, h = 9, 7, 3.6
    base = house_body(b, m, w, d, h)
    hip_roof(b, m['roof'], w, d, 0.8, 1.3, 0.35, base + h, m['ridge'])
    w2, d2, h2 = w * 0.62, d * 0.62, 2.6
    b.box((w2, d2, h2 + 0.6), (0, 0, base + h + h2 / 2 + 0.2), m['plaster'])
    for sx in (-1, 1):
        for sy in (-1, 1): b.box((0.22, 0.22, h2 + 0.6), (sx * w2 / 2, sy * d2 / 2, base + h + h2 / 2 + 0.2), m['wood'], bevel=0.02)
    shoji(b, m, 0, -d2 / 2 - 0.05, base + h + h2 * 0.55, w2 * 0.6, h2 * 0.4, 'y-')
    for k in range(9): b.box((0.05, 0.1, 0.5), (-w2 * 0.35 + k * w2 * 0.0875, -d2 / 2 - 0.25, base + h + 0.9), m['wood'])
    b.box((w2 * 0.8, 0.1, 0.06), (0, -d2 / 2 - 0.25, base + h + 1.15), m['wood'])
    hip_roof(b, m['roof'], w2, d2, min(w2, d2) * 0.45, 1.2, 0.45, base + h + h2 + 0.5, m['ridge'])

def kura(b, m):
    w, d, h = 7, 6, 4.4
    base = house_body(b, m, w, d, h, windows=False, door=False, kura=True)
    b.box((1.4, 0.25, 2.1), (0, -d / 2 - 0.1, base + 1.05), m['black'], bevel=0.04)
    for k in (-1, 1): b.box((0.65, 0.3, 2.0), (k * 1.1, -d / 2 - 0.12, base + 1.05), m['plaster'], rot=(0, 0, k * 25), bevel=0.04)
    b.box((0.9, 0.2, 0.8), (0, -d / 2 - 0.05, base + h * 0.78), m['black'], bevel=0.03)
    hip_roof(b, m['roof'], w, d, min(w, d) * 0.35, 0.6, 0.15, base + h, m['ridge'])

def pagoda(b, m):
    b.box((9, 9, 1.2), (0, 0, 0.6), m['stone'], bevel=0.08)
    for i in range(3): b.box((2.4, 1.2 - i * 0.3, 0.3), (0, -5.1 + i * 0.35, 0.15 + i * 0.3), m['stoned'])
    z, w = 1.2, 6.4
    for tier in range(3):
        h = 3.6 if tier == 0 else 2.6
        b.box((w, w, h), (0, 0, z + h / 2), m['woodl'])
        for sx in (-1, 1):
            for sy in (-1, 1): b.cyl(0.18, h, (sx * w / 2, sy * w / 2, z + h / 2), m['lacquer'], verts=10)
        for f, (x, y) in zip(('y-', 'y+', 'x-', 'x+'), ((0, -w / 2 - 0.05), (0, w / 2 + 0.05), (-w / 2 - 0.05, 0), (w / 2 + 0.05, 0))):
            shoji(b, m, x, y, z + h * 0.5, w * 0.5, h * 0.45, f)
        b.box((w + 1.2, w + 1.2, 0.15), (0, 0, z + 0.25), m['wood'])  # balcony
        for f in range(4):
            a = f * math.pi / 2
            for k in range(12):
                lx = -w / 2 - 0.5 + k * (w + 1) / 11
                b.box((0.06, 0.06, 0.5), (math.cos(a) * lx - math.sin(a) * (w / 2 + 0.55), math.sin(a) * lx + math.cos(a) * (w / 2 + 0.55), z + 0.55), m['lacquer'])
        hip_roof(b, m['roof'], w, w, w * 0.22, 1.8, 0.75, z + h, m['ridge'], ns=8)
        z += h + w * 0.22 - 0.3; w *= 0.8
    b.cyl(0.2, 5.5, (0, 0, z + 2.6), m['gold'], verts=12)  # sōrin finial with nine rings
    for k in range(9): b.torus(0.42 - k * 0.025, 0.05, (0, 0, z + 0.9 + k * 0.45), m['gold'], major=20, minor=6)
    b.sphere(0.3, (0, 0, z + 5.5), m['gold'])

def torii(b, m):
    for sx in (-1, 1):
        b.cone(0.38, 0.32, 7.0, (sx * 2.6, 0, 3.5), m['lacquer'], verts=20)
        b.cyl(0.55, 0.5, (sx * 2.6, 0, 0.25), m['black'], verts=16, bevel=0.03)
        b.box((0.2, 0.9, 0.2), (sx * 2.6, 0, 5.1), m['black'])
    b.box((6.4, 0.4, 0.42), (0, 0, 5.4), m['lacquer'], bevel=0.03)       # nuki
    b.box((0.4, 0.3, 1.2), (0, 0, 6.15), m['lacquer'])                   # gakuzuka
    b.box((0.9, 0.12, 0.7), (0, -0.2, 6.15), m['black'], bevel=0.02)     # name tablet
    nu = 24; verts, polys = [], []                                       # kasagi sweeping up at the ends
    for i in range(nu + 1):
        t = i / nu; x = -4.4 + 8.8 * t; up = 0.55 * (2 * t - 1) ** 4
        for yy, zz in ((-0.42, 0), (0.42, 0), (0.42, 0.55), (-0.42, 0.55)): verts.append((x, yy, 6.7 + zz + up))
    for i in range(nu):
        a = i * 4
        for k in range(4): polys.append((a + k, a + (k + 1) % 4, a + 4 + (k + 1) % 4, a + 4 + k))
    polys += [(0, 3, 2, 1), (nu * 4, nu * 4 + 1, nu * 4 + 2, nu * 4 + 3)]
    b.mesh(verts, polys, m['lacquer'], smooth=False)
    b.mesh([(v[0], v[1] * 1.1, v[2] + 0.5) for v in verts], polys, m['black'], smooth=False)  # black top cap

def lantern(b, m):
    b.cyl(0.55, 0.3, (0, 0, 0.15), m['stone'], verts=6, bevel=0.03)
    b.cone(0.2, 0.16, 1.2, (0, 0, 0.9), m['stone'], verts=12)
    b.cyl(0.42, 0.18, (0, 0, 1.57), m['stone'], verts=6, bevel=0.03)
    b.cyl(0.3, 0.45, (0, 0, 1.88), m['stoned'], verts=6)
    for k in range(3):
        a = k * math.tau / 3
        b.box((0.24, 0.1, 0.28), (math.cos(a) * 0.27, math.sin(a) * 0.27, 1.9), m['fire'], rot=(0, 0, math.degrees(a) + 90))
    b.cone(0.72, 0.1, 0.45, (0, 0, 2.33), m['stone'], verts=6, bevel=0.03)
    for k in range(6):  # warabite: curled roof corners
        a = k * math.tau / 6
        b.sphere(0.08, (math.cos(a) * 0.68, math.sin(a) * 0.68, 2.16), m['stone'], scale=(1, 1, 0.8), seg=8, rings=6)
    b.sphere(0.14, (0, 0, 2.66), m['stone'])
    b.cone(0.08, 0.0, 0.2, (0, 0, 2.84), m['stone'], verts=8)

def sakura(b, m):
    bark, rnd = mat('Bark', '#4a3228', 0.9), random.Random(7)
    b.cone(0.32, 0.18, 3.2, (0, 0, 1.6), bark, verts=10)
    for i in range(5):
        a = i * math.tau / 5 + 0.3
        b.cone(0.14, 0.05, 2.4, (math.cos(a) * 0.8, math.sin(a) * 0.8, 3.6), bark, rot=(math.sin(a) * 40, -math.cos(a) * 40, 0), verts=8)
    for i in range(14):
        a = rnd.random() * math.tau; r = 1.2 + rnd.random() * 1.6
        col = mat('Blossom', '#f4b8cc', 0.9) if i % 3 else mat('BlossomLight', '#fbe0ea', 0.9)
        b.ico(0.9 + rnd.random() * 0.6, (math.cos(a) * r, math.sin(a) * r, 4.2 + rnd.random() * 1.4), col, sub=2, noise=0.25, seed=i, scale=(1, 1, 0.75))

# ======================================================================= flora
def trunk(b, h, r=0.3, col='#4a3424', bend=0.0):
    return b.cone(r, r * 0.55, h, (bend * 0.5, 0, h / 2), mat('Bark', col, 0.9), rot=(0, bend * 12, 0), verts=10)

def umbrella(b):
    trunk(b, 4.2, 0.28)
    for i in range(3):
        a = i * math.tau / 3
        b.cone(0.14, 0.08, 2.2, (math.cos(a) * 0.6, math.sin(a) * 0.6, 4.6), mat('Bark', '#4a3424'), rot=(math.sin(a) * 35, -math.cos(a) * 35, 0), verts=8)
    for i in range(5):
        a = i * math.tau / 5
        b.ico(1.8, (math.cos(a) * 1.4, math.sin(a) * 1.4, 5.6 + (i % 2) * 0.3), mat('Leaf', '#6a8a3a', 0.8), sub=2, noise=0.3, seed=i, scale=(1.2, 1.2, 0.35))

def autumn(b):
    trunk(b, 5.5, 0.35)
    for i, c in enumerate(('#e8802a', '#d8502a', '#e8a83a', '#c8402a', '#e8902a', '#f0b040')):
        a = i * 1.1
        b.ico(1.5, (math.cos(a) * 1.3, math.sin(a) * 1.3, 5.5 + (i % 3) * 0.8), mat(f'Maple{i}', c, 0.8), sub=2, noise=0.35, seed=i)

def pine(b, snow=False):
    trunk(b, 3.5, 0.28, '#4a3a2a')
    for k in range(5):
        r = 2.2 - k * 0.38
        b.cone(r, 0.1, 1.8, (0, 0, 2.8 + k * 1.15), mat('Needle', '#2a5a3a', 0.9), verts=12)
        if snow: b.cone(r * 0.8, 0.05, 0.6, (0, 0, 3.35 + k * 1.15), mat('Snow', '#f4f8ff', 0.6), verts=12)

def willow(b):
    trunk(b, 5.5, 0.45, '#4a4030', bend=0.6)
    b.ico(2.6, (0.4, 0, 7.0), mat('Willow', '#5a7a3a', 0.85), sub=2, noise=0.25, scale=(1.2, 1.2, 0.7))
    rnd = random.Random(3)
    for i in range(40):
        a = rnd.random() * math.tau; r = 1.8 + rnd.random() * 1.2
        b.cyl(0.05, 3.2, (0.4 + math.cos(a) * r, math.sin(a) * r, 5.2), mat('WillowStrand', '#6a8a3a', 0.85), verts=4)

def deadtree(b):
    trunk(b, 6.0, 0.4, '#4a4038', bend=0.3)
    rnd = random.Random(11)
    for i in range(7):
        a = rnd.random() * math.tau; z = 3 + rnd.random() * 3
        b.cone(0.12, 0.02, 2.4, (math.cos(a) * 0.9, math.sin(a) * 0.9, z + 0.8), mat('Bark', '#4a4038'), rot=(math.sin(a) * 55, -math.cos(a) * 55, 0), verts=6)

def glowtree(b):
    trunk(b, 5.0, 0.3, '#2a2438')
    for i in range(6):
        a = i * 1.05
        b.ico(1.3, (math.cos(a) * 1.2, math.sin(a) * 1.2, 5.2 + (i % 3) * 0.7), mat('GlowLeaf', '#b080e8', 0.5, emit='#a060ff', emit_strength=1.2), sub=2, noise=0.3, seed=i)

def palm(b):
    for k in range(6): b.cone(0.3 - k * 0.025, 0.28 - k * 0.025, 1.2, (k * 0.12, 0, 0.6 + k * 1.15), mat('PalmBark', '#8a7050', 0.9), rot=(0, 6 + k * 2, 0), verts=10)
    for i in range(8):
        a = i * math.tau / 8
        b.sphere(1.6, (0.7 + math.cos(a) * 1.4, math.sin(a) * 1.4, 6.6), mat('Frond', '#4a8a3a', 0.8), scale=(0.9, 0.25, 0.06), rot=(0, 25, math.degrees(a)))
    for i in range(3): b.sphere(0.2, (0.7 + math.cos(i * 2) * 0.25, math.sin(i * 2) * 0.25, 6.6), mat('Coconut', '#5a4020'))

def boulder(b):
    b.ico(1.6, (0, 0, 0.9), mat('Rock', '#8a857c', 0.95), sub=3, noise=0.35, seed=5, scale=(1.3, 1.0, 0.8))
    b.ico(0.7, (1.1, 0.5, 0.3), mat('Moss', '#5a7a3a', 0.95), sub=2, noise=0.4, seed=6, scale=(1, 1, 0.3))

def reeds(b):
    rnd = random.Random(2)
    for i in range(9):
        x, y, h = rnd.uniform(-0.6, 0.6), rnd.uniform(-0.6, 0.6), rnd.uniform(1.8, 3.0)
        b.cyl(0.035, h, (x, y, h / 2), mat('Reed', '#7a8a4a', 0.9), rot=(rnd.uniform(-8, 8), rnd.uniform(-8, 8), 0), verts=5)
        if i % 3 == 0: b.cyl(0.07, 0.35, (x, y, h + 0.1), mat('Cattail', '#6a4a2a', 0.9), verts=8)

def crystal(b):
    for i in range(6):
        a = i * 1.1; h = 5.5 if i == 0 else 2 + (i % 3)
        b.cone(0.5, 0.05, h, (math.cos(a) * (i > 0), math.sin(a) * (i > 0), h / 2), mat('Crystal', '#bfe8ff', 0.1, emit='#8ad0ff', emit_strength=0.5),
               rot=(math.sin(a) * 25 * (i > 0), math.cos(a) * 25 * (i > 0), 0), verts=6, smooth=False)

def obsidian(b):
    for i in range(4):
        a = i * 1.6
        b.cone(0.6, 0.02, 3.4 - i * 0.4, (math.cos(a) * 0.6 * (i > 0), math.sin(a) * 0.6 * (i > 0), 1.6), mat('Obsidian', '#1a1418', 0.15, 0.3), rot=(math.sin(a) * 20, math.cos(a) * 20, 0), verts=5, smooth=False)

def cactus(b):
    g = mat('Cactus', '#4a7a3a', 0.8)
    b.cyl(0.6, 6, (0, 0, 3), g, verts=10, smooth=False); b.sphere(0.6, (0, 0, 6), g, seg=10, rings=6, smooth=False)
    for sx, z in ((1, 2.6), (-1, 3.4)):
        b.cyl(0.35, 1.3, (sx * 0.9, 0, z), g, rot=(0, 90, 0), verts=8, smooth=False)
        b.cyl(0.35, 2.0, (sx * 1.5, 0, z + 1.0), g, verts=8, smooth=False)
        b.sphere(0.35, (sx * 1.5, 0, z + 2.0), g, seg=8, rings=5, smooth=False)

def coral(b):
    rnd = random.Random(9)
    for i in range(9):
        a = rnd.random() * math.tau; h = rnd.uniform(1.4, 2.6)
        b.cone(0.22, 0.08, h, (math.cos(a) * 0.5, math.sin(a) * 0.5, h / 2), mat(f'Coral{i % 3}', ('#ff8a7a', '#ff6a8a', '#ffb07a')[i % 3], 0.6),
               rot=(math.sin(a) * 30, math.cos(a) * 30, 0), verts=7)

def gear(b):
    mt = mat('Brass', '#8a6a3a', 0.4, 0.8)
    b.torus(5, 1.0, (0, 0, 3), mt, rot=(20, 0, 0), major=40, minor=10)
    for i in range(20):
        a = i * math.tau / 20; c20, s20 = math.cos(math.radians(20)), math.sin(math.radians(20))
        b.box((0.9, 1.6, 1.4), (math.cos(a) * 6.1, math.sin(a) * 6.1 * c20, 3 + math.sin(a) * 6.1 * s20), mt, rot=(20, 0, math.degrees(a)))
    b.cyl(1.2, 1.4, (0, 0, 3), mt, rot=(20, 0, 0), verts=20)

def pillar(b):
    st = mat('Marble', '#b8b0a0', 0.8)
    b.box((3, 3, 1), (0, 0, 0.5), st, bevel=0.08)
    b.cyl(1.0, 7.5, (0, 0, 4.75), st, verts=20, smooth=False)
    for i in range(16):
        a = i * math.tau / 16
        b.box((0.12, 0.12, 7.2), (math.cos(a), math.sin(a), 4.7), mat('MarbleDark', '#9a9284', 0.8))
    b.ico(1.1, (0, 0, 8.4), st, sub=1, noise=0.6, seed=4, scale=(1, 1, 0.5))

BUILD = {'buildings': dict(house=house, two=two, kura=kura, pagoda=pagoda, torii=torii, lantern=lantern, sakura=sakura),
         'flora': dict(umbrella=umbrella, autumn=autumn, pine=pine, snowpine=lambda b: pine(b, True), willow=willow, deadtree=deadtree, glowtree=glowtree,
                       palm=palm, boulder=boulder, reeds=reeds, crystal=crystal, obsidian=obsidian, cactus=cactus, coral=coral, gear=gear, pillar=pillar)}
if __name__ == '__main__':  # (tools/blender/build_parts.py imports the helpers above without building everything)
    only = sys.argv[sys.argv.index('--') + 2:] if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 2 else None
    for cat, fns in BUILD.items():
        os.makedirs(os.path.join(BASE, cat), exist_ok=True)
        for name, fn in fns.items():
            if only and name not in only and cat not in only: continue
            lib.reset(); b = Builder()
            if cat == 'buildings': fn(b, M())
            else: fn(b)
            objs = b.join()
            if cat == 'buildings':
                for o in objs.values(): lib.world_uvs(o)  # real-world-scale UVs for the building textures
            lib.preview(os.path.join(PREVIEW, f'{cat}_{name}.png'), res=(360, 360), elev=20)
            lib.export(os.path.join(BASE, cat, f'{name}.glb'), animations=False)
    print('DONE props')
