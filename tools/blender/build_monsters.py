"""
Builds all 40 Veilspire creatures and Wardens as rigged, animated glTF models (public/assets/mobs/<id>.glb).
Eight body plans — quadruped, slime, wisp, insect, bird, golem, serpent, humanoid — each with its own
skeleton, plus per-creature features picked from the creature id (tusks, antlers, thorns, crystals,
gears, coral, lava cracks, frost spikes, crowns, masks...). Colours come from src/data/mobs.js.

Every model has the same clip names so the game can drive them uniformly:
  Idle, Walk, Attack (wind-up until ~57% of the clip, then the strike), Hit, Death
Run:  blender -b -P tools/blender/build_monsters.py -- public/assets/mobs [id or archetype ...]
Reads assets_src/mobs.json (node dump of MOBS). Models face -Y in Blender (+Z in glTF).

Root-bone offsets: lib.clip applies 'loc' in the bone's local frame, so each body plan converts
(forward, up) metres with LF (bone pointing forward) or LU (bone pointing up).
"""
import sys, os, math, json
sys.path.insert(0, os.path.dirname(__file__))
import bpy
import lib
from lib import Builder, mat

OUT = lib.out_dir('public/assets/mobs')
ROOT = os.path.join(os.path.dirname(__file__), '..', '..')
PREVIEW = os.path.join(ROOT, 'assets_src', 'previews'); os.makedirs(PREVIEW, exist_ok=True)
MOBS = json.load(open(os.path.join(ROOT, 'assets_src', 'mobs.json'), encoding='utf-8'))
UP, DOWN, FWD, BACKW, SIDE = (0, -1, 0), (0, 1, 0), (0, 0, -1), (0, 0, 1), (0, 0, 1)
def LF(fwd=0, up=0): return (0, fwd, -up)   # root bone pointing forward: local Y = forward, Z = down
def LU(fwd=0, up=0): return (0, up, fwd)    # root bone pointing up: local Y = up, Z = forward

def has(d, *words): return any(w in d['id'] for w in words)
def mats(d):
    c1, c2 = d['colors']
    glow = has(d, 'magma', 'ember', 'cinder', 'pyre', 'spark', 'lantern', 'wisp', 'moth', 'wraith', 'prism', 'stormglass')
    angry = d['behavior'] in ('territorial', 'warden')
    return {
        'main': mat('Main', c1, 0.75), 'accent': mat('Accent', c2, 0.6, emit=c2 if glow else None, emit_strength=0.8),
        'dark': mat('Dark', '#2a2420', 0.8), 'bone': mat('Bone', '#e8e0cc', 0.5), 'horn': mat('Horn', '#5a4a3a', 0.6),
        'eye': mat('Eye', '#111111', 0.2, emit='#ff4020' if angry else '#ffe080', emit_strength=3.0),
        'glow': mat('Glow', c2, 0.3, emit=c2, emit_strength=2.5), 'metal': mat('Metal', '#b08a40', 0.3, 0.9),
        'leaf': mat('Leaf', '#4a8a3a', 0.8), 'crystal': mat('Crystal', '#cfeaff', 0.1, emit='#9ad8ff', emit_strength=0.4),
        'lava': mat('Lava', '#ff6a1a', 0.4, emit='#ff4a0a', emit_strength=3.0), 'ice': mat('Ice', '#e8f6ff', 0.15, emit='#b0e8ff', emit_strength=0.3),
        'coral': mat('Coral', '#ff8a7a', 0.6), 'moss': mat('Moss', '#5a8a3a', 0.95), 'white': mat('White', '#f4f0ea', 0.3),
    }

# ======================================================================= QUADRUPED
def quadruped(d, b, M):
    big = has(d, 'aurox', 'behemoth'); lizard = has(d, 'lizard', 'lurker'); H = 0.7 if lizard else 1.0
    bones = [('root', (0, 0, H), (0, -0.3, H), None, FWD), ('neck', (0, -0.7, H + 0.15), (0, -1.0, H + 0.35), 'root', FWD),
             ('head', (0, -1.0, H + 0.35), (0, -1.4, H + 0.3), 'neck', FWD), ('tail', (0, 0.75, H + 0.1), (0, 1.3, H + 0.2), 'root', BACKW)]
    for s, x in (('L', 1), ('R', -1)):
        for fb, y in (('F', -0.55), ('B', 0.55)):
            bones += [(f'leg{fb}{s}', (0.3 * x, y, H), (0.3 * x, y, H * 0.5), 'root', DOWN), (f'shin{fb}{s}', (0.3 * x, y, H * 0.5), (0.3 * x, y, 0.02), f'leg{fb}{s}', DOWN)]
    rig = lib.armature(bones, 'Rig')
    hs = 1.3 if lizard else 1.0
    b.sphere(0.55, (0, 0, H + 0.12), M['main'], 'root', scale=(1.1 if lizard else 1.0, 1.65, 0.55 if lizard else 0.85), seg=24, rings=14)
    b.sphere(0.42, (0, -0.72, H + 0.22), M['main'], 'neck', scale=(0.9, 1.0, 0.95))
    b.sphere(0.3, (0, -1.1, H + 0.35), M['main'], 'head', scale=(0.95 * hs, 1.25, 0.6 if lizard else 0.9))
    b.sphere(0.2, (0, -1.38, H + 0.25), M['accent' if has(d, 'fox') else 'main'], 'head', scale=(0.85 * hs, 1.2, 0.45 if lizard else 0.75))
    b.sphere(0.07, (0, -1.6, H + 0.26), M['dark'], 'head', scale=(1.3, 0.6, 1))
    for sx in (1, -1):
        b.sphere(0.055, (0.17 * sx * hs, -1.26, H + 0.46), M['eye'], 'head', scale=(0.7, 0.6, 1))
        if not lizard: b.cone(0.09, 0.0, 0.2, (0.16 * sx, -0.98, H + 0.62), M['main'], 'head', rot=(-10, 20 * sx, 0), verts=8)
    thick = 1.4 if big else 1.0
    for s, sx in (('L', 1), ('R', -1)):
        for fb, y in (('F', -0.55), ('B', 0.55)):
            b.cone(0.15 * thick, 0.11 * thick, H * 0.55, (0.3 * sx, y, H * 0.75), M['main'], f'leg{fb}{s}', verts=12)
            b.cone(0.1 * thick, 0.08 * thick, H * 0.5, (0.3 * sx, y, H * 0.26), M['main'], f'shin{fb}{s}', verts=12)
            b.sphere(0.1 * thick, (0.3 * sx, y - 0.04, 0.05), M['dark'], f'shin{fb}{s}', scale=(1, 1.3, 0.6))
    b.cone(0.1, 0.02, 0.6, (0, 1.05, H + 0.2), M['accent' if has(d, 'fox') else 'main'], 'tail', rot=(-70, 0, 0), verts=10)
    if has(d, 'boar', 'behemoth', 'aurox'):
        for sx in (1, -1): b.cone(0.05, 0.0, 0.3, (0.14 * sx, -1.52, H + 0.16), M['bone'], 'head', rot=(-80, 0, -25 * sx), verts=8)
    if has(d, 'thorn', 'boar', 'aurox'):
        for i in range(7): b.cone(0.07, 0.0, 0.32, (0, -0.55 + i * 0.18, H + 0.6 - abs(i - 3) * 0.02), M['accent'], 'root', rot=(-15, 0, 0), verts=6)
    if has(d, 'stag', 'aurox', 'behemoth'):
        for sx in (1, -1):
            b.cone(0.05, 0.03, 0.55, (0.16 * sx, -1.0, H + 0.85), M['horn'], 'head', rot=(-20, 30 * sx, 0), verts=8)
            for k in range(3): b.cone(0.03, 0.0, 0.3, (0.2 * sx + 0.05 * k * sx, -0.98 - 0.05 * k, H + 0.9 + k * 0.12), M['horn'], 'head', rot=(-50, -20 * sx, 0), verts=6)
    if has(d, 'aurox'):  # the Grovekeeper: a living grove on its back
        for i, (x, y) in enumerate(((0.2, -0.3), (-0.25, 0.1), (0.1, 0.45), (-0.1, -0.1))):
            b.cyl(0.05, 0.6, (x, y, H + 0.85), M['horn'], 'root', verts=8)
            b.ico(0.32, (x, y, H + 1.25), M['leaf'], 'root', sub=1, noise=0.3, seed=i)
    if has(d, 'shard', 'lizard'):
        for i in range(6): b.cone(0.1, 0.0, 0.35, (0.1 * (-1) ** i, -0.4 + i * 0.16, H + 0.4), M['crystal'], 'root', rot=(0, 20 * (-1) ** i, 0), verts=5, smooth=False)
    if has(d, 'wolf'):
        for i in range(8): b.cone(0.08, 0.0, 0.28, (0, -0.75 + i * 0.1, H + 0.55 - i * 0.02), M['ice'], 'neck' if i < 3 else 'root', rot=(-40, 0, 0), verts=5, smooth=False)
    if has(d, 'bark'):
        for i in range(10): b.box((0.2, 0.25, 0.05), (0.35 * (-1) ** i, -0.5 + i * 0.1, H + 0.25), M['horn'], 'root', rot=(0, 70 * (-1) ** i, 0))
    if has(d, 'gear'):
        for y in (-0.3, 0.3): b.torus(0.25, 0.06, (0, y, H + 0.6), M['metal'], 'root', rot=(90, 0, 90), major=16, minor=6)
        b.torus(0.12, 0.03, (0, -1.1, H + 0.55), M['metal'], 'head', rot=(0, 90, 0))
    if has(d, 'fox'):
        for i in range(3): b.cone(0.1, 0.0, 0.3, (0, 1.2 + i * 0.1, H + 0.35 + i * 0.1), M['lava'], 'tail', rot=(-60, 0, 0), verts=6)
    if has(d, 'lurker'):
        for i in range(10): b.sphere(0.06, (0.35 * math.sin(i), -0.4 + i * 0.1, H + 0.35), M['accent'], 'root')
    def W(a): return {'legFL': (-a, 0, 0), 'legBR': (-a, 0, 0), 'legFR': (a, 0, 0), 'legBL': (a, 0, 0),
                      'shinFL': (max(0, a) * 0.8, 0, 0), 'shinBR': (max(0, a) * 0.8, 0, 0), 'shinFR': (max(0, -a) * 0.8, 0, 0), 'shinBL': (max(0, -a) * 0.8, 0, 0)}
    def C(n, f): lib.clip(rig, n, f, loc_bone='root')
    C('Idle', [(0, {'head': (8, 0, 0), 'tail': (0, 0, 10)}), (30, {'head': (14, 0, 4), 'neck': (3, 0, 0), 'tail': (0, 0, -10)}), (60, {'head': (8, 0, 0), 'tail': (0, 0, 10)})])
    C('Walk', [(0, {**W(25), 'tail': (10, 0, 15)}), (8, {**W(0), 'loc': LF(0, 0.04)}), (16, {**W(-25), 'tail': (10, 0, -15)}), (24, {**W(0), 'loc': LF(0, 0.04)}), (32, {**W(25), 'tail': (10, 0, 15)})])
    C('Attack', [(0, {}), (17, {'root': (-18, 0, 0), 'legFL': (-35, 0, 0), 'legFR': (-35, 0, 0), 'neck': (-15, 0, 0), 'head': (-20, 0, 0), 'loc': LF(-0.1, 0.15)}),
                 (21, {'root': (10, 0, 0), 'neck': (25, 0, 0), 'head': (30, 0, 0), 'legBL': (-25, 0, 0), 'legBR': (-25, 0, 0), 'loc': LF(0.4, -0.05)}), (30, {})])
    C('Hit', [(0, {}), (3, {'root': (-6, 0, 8), 'neck': (-15, 0, 0), 'head': (-15, 0, 10)}), (9, {})])
    fallen = {'root': (0, 90, 0), 'legFL': (-40, 0, 0), 'legFR': (30, 0, 0), 'neck': (25, 0, 0), 'head': (25, 0, 0), 'loc': LF(0, -0.45)}
    C('Death', [(0, {}), (8, {'root': (0, 20, 0), 'legFL': (-20, 0, 0)}), (20, {**fallen, 'root': (0, 85, 0), 'loc': LF(0, -0.35)}), (30, fallen)])
    return rig

# ======================================================================= SLIME
def slime(d, b, M):
    rig = lib.armature([('base', (0, 0, 0), (0, 0, 0.4), None, UP), ('body', (0, 0, 0.4), (0, 0, 1.2), 'base', UP)], 'Rig')
    jelly = mat('Jelly', d['colors'][0], 0.08, emit=d['colors'][0] if has(d, 'magma') else None, emit_strength=1.2)
    b.sphere(0.85, (0, 0, 0.72), jelly, 'body', scale=(1, 1, 0.82), seg=32, rings=20)
    b.sphere(0.5, (0, 0, 0.22), jelly, 'base', scale=(1.5, 1.5, 0.45), seg=24, rings=10)
    b.ico(0.28, (0, 0.05, 0.7), M['glow'] if has(d, 'magma') else M['accent'], 'body', sub=1)
    if has(d, 'dew'): b.cone(0.12, 0.0, 0.25, (0.05, 0.1, 0.7), M['leaf'], 'body', rot=(30, 0, 40), verts=6)
    if has(d, 'magma'):
        for i in range(6): b.ico(0.12, (math.cos(i) * 0.6, math.sin(i) * 0.6, 0.95 + (i % 2) * 0.1), M['dark'], 'body', sub=0, noise=0.4, seed=i)
    for sx in (1, -1):
        b.sphere(0.1, (0.24 * sx, -0.72, 0.9), M['white'], 'body', scale=(1, 0.5, 1.2))
        b.sphere(0.055, (0.24 * sx, -0.78, 0.88), M['dark'], 'body', scale=(1, 0.5, 1.2))
    b.torus(0.07, 0.015, (0, -0.78, 0.7), M['dark'], 'body', rot=(90, 0, 0), half=True)
    def C(n, f): lib.clip(rig, n, f, loc_bone='base')
    C('Idle', [(0, {}), (30, {'body': (4, 0, 0), 'loc': LU(0, 0.04)}), (60, {})])
    C('Walk', [(0, {}), (8, {'body': (-10, 0, 0), 'loc': LU(0, 0.35)}), (16, {'body': (8, 0, 0)}), (24, {})])
    C('Attack', [(0, {}), (17, {'body': (-25, 0, 0), 'loc': LU(-0.1, 0)}), (21, {'body': (30, 0, 0), 'loc': LU(0.8, 0.4)}), (30, {})])
    C('Hit', [(0, {}), (3, {'body': (-15, 0, 10), 'loc': LU(-0.1, 0)}), (9, {})])
    C('Death', [(0, {}), (15, {'loc': LU(0, -0.4)}), (30, {'loc': LU(0, -0.6)})])
    return rig

# ======================================================================= WISP (spirits, jellies, wraiths)
def wisp(d, b, M):
    bones = [('core', (0, 0, 1.4), (0, 0, 1.8), None, UP)] + [(f't{i}', (0, 0, 1.2 - i * 0.3), (0, 0, 0.9 - i * 0.3), 'core' if i == 0 else f't{i-1}', DOWN) for i in range(3)]
    rig = lib.armature(bones, 'Rig')
    if has(d, 'jelly'):
        bell = b.sphere(0.75, (0, 0, 1.55), mat('Jelly', d['colors'][0], 0.1, emit=d['colors'][1], emit_strength=0.6), 'core', seg=28, rings=16)
        lib.trim(bell, lambda c: c.z < 1.5)
        for i in range(10):
            a = i / 10 * math.tau
            for k in range(3): b.cyl(0.025, 0.32, (math.cos(a) * 0.45, math.sin(a) * 0.45, 1.35 - k * 0.32), M['glow'], f't{k}', verts=5)
    elif has(d, 'wraith'):
        shroud = mat('Shroud', d['colors'][0], 0.4, emit=d['colors'][1], emit_strength=0.3)
        b.sphere(0.32, (0, 0, 1.75), M['white'], 'core', scale=(0.9, 1, 1.1))
        b.cone(0.62, 0.3, 0.9, (0, 0.05, 1.3), shroud, 'core', verts=20, cap=False)
        for k in range(3): b.cone(0.5 - k * 0.12, 0.35 - k * 0.1, 0.35, (0, 0.05, 0.95 - k * 0.3), shroud, f't{k}', verts=18, cap=False)
        for sx in (1, -1):
            b.sphere(0.05, (0.1 * sx, -0.28, 1.78), M['eye'], 'core')
            b.cone(0.07, 0.0, 0.7, (0.5 * sx, -0.1, 1.3), shroud, 'core', rot=(0, 140 * sx, 0), verts=8)
    else:
        b.ico(0.42, (0, 0, 1.55), M['glow'], 'core', sub=2, smooth=True)
        b.sphere(0.62, (0, 0, 1.55), mat('Halo', d['colors'][1], 0.2, emit=d['colors'][1], emit_strength=0.6), 'core', seg=20, rings=12)
        for k in range(3): b.cone(0.3 - k * 0.08, 0.2 - k * 0.07, 0.35, (0, 0.05 * k, 1.1 - k * 0.3), M['glow'], f't{k}', verts=12)
        for i in range(5): b.ico(0.07, (math.cos(i * 1.3) * 0.85, math.sin(i * 1.3) * 0.85, 1.55 + math.sin(i) * 0.3), M['accent'], 'core', sub=0)
        if has(d, 'spark'):
            for i in range(6): b.cone(0.04, 0.0, 0.5, (math.cos(i) * 0.45, math.sin(i) * 0.45, 1.55), M['glow'], 'core', rot=(90, 0, math.degrees(i) + 90), verts=4)
        if has(d, 'gale'):
            for i in range(3): b.torus(0.7 + i * 0.1, 0.02, (0, 0, 1.3 + i * 0.2), M['accent'], 'core', rot=(10 * i, 0, 0))
        for sx in (1, -1): b.sphere(0.06, (0.14 * sx, -0.38, 1.6), M['dark'], 'core', scale=(1, 0.5, 1.3))
    def sway(a): return {'t0': (a, 0, a / 2), 't1': (a * 1.3, 0, -a / 2), 't2': (a * 1.6, 0, a)}
    def C(n, f): lib.clip(rig, n, f, loc_bone='core')
    C('Idle', [(0, sway(8)), (30, {**sway(-8), 'loc': LU(0, 0.12)}), (60, sway(8))])
    C('Walk', [(0, {**sway(20), 'core': (15, 0, 0)}), (15, {**sway(30), 'core': (15, 0, 0), 'loc': LU(0, 0.1)}), (30, {**sway(20), 'core': (15, 0, 0)})])
    C('Attack', [(0, {}), (17, {'core': (-20, 0, 0), **sway(-20), 'loc': LU(-0.3, 0.2)}), (21, {'core': (30, 0, 0), **sway(40), 'loc': LU(0.9, -0.1)}), (30, {})])
    C('Hit', [(0, {}), (3, {'core': (-15, 20, 0), **sway(-25)}), (9, {})])
    C('Death', [(0, {}), (30, {'core': (60, 0, 0), **sway(50), 'loc': LU(0, -1.1)})])
    return rig

# ======================================================================= INSECT
def insect(d, b, M):
    flyer = d['behavior'] == 'flyer'; crab = has(d, 'crab'); scorp = has(d, 'scorpion'); mantis = has(d, 'mantis'); scarab = has(d, 'scarab')
    winged = flyer or scarab
    H = 0.75
    bones = [('root', (0, 0, H), (0, -0.3, H), None, FWD), ('head', (0, -0.45, H + 0.1), (0, -0.75, H + 0.1), 'root', FWD),
             ('abdomen', (0, 0.3, H), (0, 0.8, H), 'root', BACKW)]
    for s, x in (('L', 1), ('R', -1)):
        for i, y in enumerate((-0.25, 0.05, 0.35)): bones.append((f'leg{i}{s}', (0.22 * x, y, H), (0.6 * x, y, 0.02), 'root', DOWN))
        bones.append((f'arm{s}', (0.2 * x, -0.4, H + 0.1), (0.45 * x, -0.8, H + 0.1), 'root', FWD))
        if winged: bones.append((f'wing{s}', (0.12 * x, 0.1, H + 0.35), (0.9 * x, 0.35, H + 0.4), 'root', SIDE))
    if scorp: bones += [(f'tail{i}', (0, 0.9 + i * 0.25, H + i * 0.28), (0, 1.1 + i * 0.25, H + 0.28 + i * 0.28), 'abdomen' if i == 0 else f'tail{i-1}', BACKW) for i in range(4)]
    rig = lib.armature(bones, 'Rig')
    shell = mat('Shell', d['colors'][0], 0.35, 0.3)
    b.sphere(0.36, (0, -0.05, H + 0.05), shell, 'root', scale=(1, 1.2, 0.8))
    b.sphere(0.4, (0, 0.1 if crab else 0.55, H + 0.02), M['accent'] if has(d, 'wasp') else shell, 'root' if crab else 'abdomen',
             scale=(1.6, 1.0, 0.55) if crab else (1.4, 1.8, 0.8), seg=24, rings=14)
    if has(d, 'wasp'):
        for i in range(3): b.torus(0.36 - i * 0.05, 0.035, (0, 0.45 + i * 0.25, H + 0.02), M['dark'], 'abdomen', rot=(90, 0, 0))
        b.cone(0.07, 0.0, 0.35, (0, 1.2, H - 0.05), M['dark'], 'abdomen', rot=(-100, 0, 0), verts=8)
    b.sphere(0.24, (0, -0.55, H + 0.12), shell, 'head', scale=(1.1, 1, 0.9))
    for sx in (1, -1):
        b.sphere(0.09, (0.14 * sx, -0.68, H + 0.2), M['eye'], 'head', scale=(0.8, 0.7, 1))
        b.cone(0.03, 0.0, 0.2, (0.08 * sx, -0.78, H + 0.05), M['dark'], 'head', rot=(80, 0, -30 * sx), verts=6)
        b.cyl(0.01, 0.45, (0.1 * sx, -0.8, H + 0.45), M['dark'], 'head', rot=(-40, 25 * sx, 0), verts=4)
    for s, sx in (('L', 1), ('R', -1)):
        for i, y in enumerate((-0.25, 0.05, 0.35)):
            b.cone(0.05, 0.03, 0.5, (0.35 * sx, y, H - 0.05), M['dark'], f'leg{i}{s}', rot=(0, -70 * sx, 0), verts=8)
            b.cone(0.035, 0.01, 0.6, (0.55 * sx, y, 0.35), M['dark'], f'leg{i}{s}', rot=(0, 15 * sx, 0), verts=8)
        if crab or scorp:
            claw = M['accent'] if crab else shell
            b.cone(0.07, 0.06, 0.45, (0.35 * sx, -0.6, H + 0.1), shell, f'arm{s}', rot=(80, 0, 20 * sx), verts=10)
            b.sphere(0.16, (0.45 * sx, -0.9, H + 0.12), claw, f'arm{s}', scale=(0.8, 1.4, 0.7))
            b.cone(0.07, 0.0, 0.3, (0.52 * sx, -1.1, H + 0.12), claw, f'arm{s}', rot=(90, 0, 0), verts=8)
        if mantis:
            b.cone(0.05, 0.04, 0.5, (0.25 * sx, -0.55, H + 0.4), shell, f'arm{s}', rot=(-20, 0, 0), verts=8)
            b.cone(0.05, 0.0, 0.8, (0.3 * sx, -0.85, H + 0.45), M['accent'], f'arm{s}', rot=(-120, 0, 0), verts=4, smooth=False)
        if winged:
            b.sphere(0.45, (0.55 * sx, 0.25, H + 0.4), mat('Wing', d['colors'][1] if scarab else '#e8f0ff', 0.1, 0.3), f'wing{s}', scale=(1.1, 0.4, 0.03))
    if scorp:
        for i in range(4): b.sphere(0.16 - i * 0.02, (0, 1.0 + i * 0.25, H + 0.15 + i * 0.28), shell, f'tail{i}')
        b.cone(0.07, 0.0, 0.35, (0, 1.65, H + 1.2), M['glow'], 'tail3', rot=(-140, 0, 0), verts=8)
    if has(d, 'sultan'):  # turban, gold crown, jewelled carapace
        b.sphere(0.3, (0, -0.55, H + 0.4), M['white'], 'head', scale=(1.1, 1.1, 0.8))
        b.cone(0.15, 0.0, 0.35, (0, -0.55, H + 0.7), M['metal'], 'head', verts=8)
        for i in range(5): b.ico(0.07, (0.3 * math.sin(i), 0.4 + i * 0.1, H + 0.35), M['crystal'], 'abdomen', sub=0)
    if scarab: b.sphere(0.42, (0, 0.2, H + 0.25), mat('Carapace', d['colors'][1], 0.1, 0.5), 'root', scale=(1.1, 1.5, 0.55))
    def L(a): return {f'leg{i}{s}': ((a if (i + (s == 'L')) % 2 else -a), 0, 0) for i in range(3) for s in 'LR'}
    def flap(a): return {'wingL': (a, 0, 0), 'wingR': (a, 0, 0)} if winged else {}  # sideways bones (roll Z up): +X lifts both wings
    def C(n, f): lib.clip(rig, n, f, loc_bone='root')
    C('Idle', [(0, {**flap(20), 'head': (5, 0, 0)}), (4, flap(-20)), (8, flap(20)), (30, {**flap(20), 'head': (-5, 0, 8)}), (34, flap(-20)), (38, flap(20)), (60, {**flap(20), 'head': (5, 0, 0)})])
    C('Walk', [(0, {**L(25), **flap(25)}), (4, flap(-25)), (8, {**L(-25), **flap(25), 'loc': LF(0, 0.03)}), (12, flap(-25)), (16, {**L(25), **flap(25)})])
    atk = {'armL': (-40, 0, 0), 'armR': (-40, 0, 0)}
    if scorp: atk.update({'tail0': (30, 0, 0), 'tail1': (30, 0, 0), 'tail2': (25, 0, 0), 'tail3': (30, 0, 0)})
    C('Attack', [(0, {}), (17, {'root': (-15, 0, 0), 'armL': (-60, 0, -30), 'armR': (-60, 0, 30), 'head': (-20, 0, 0), 'loc': LF(-0.1, 0.1)}),
                 (21, {'root': (10, 0, 0), **atk, 'head': (20, 0, 0), 'loc': LF(0.35, -0.05)}), (30, {})])
    C('Hit', [(0, {}), (3, {'root': (-10, 0, 10), 'head': (-20, 0, 0)}), (9, {})])
    C('Death', [(0, {}), (15, {'root': (0, 120, 0), 'loc': LF(0, 0.2)}), (30, {'root': (0, 180, 0), **L(40), 'loc': LF(0, -0.2)})])
    return rig

# ======================================================================= BIRD
def bird(d, b, M):
    drake, moth, roc = has(d, 'drake'), has(d, 'moth'), has(d, 'roc')
    H = 0.6
    bones = [('root', (0, 0, H), (0, -0.4, H), None, FWD), ('head', (0, -0.55, H + 0.25), (0, -0.95, H + 0.3), 'root', FWD),
             ('tail', (0, 0.5, H), (0, 1.1, H + 0.05), 'root', BACKW)]
    for s, x in (('L', 1), ('R', -1)):
        bones += [(f'wing{s}', (0.2 * x, -0.05, H + 0.15), (1.0 * x, 0.05, H + 0.15), 'root', SIDE),
                  (f'tip{s}', (1.0 * x, 0.05, H + 0.15), (1.9 * x, 0.25, H + 0.15), f'wing{s}', SIDE),
                  (f'leg{s}', (0.15 * x, 0.1, H - 0.2), (0.15 * x, 0.1, 0.02), 'root', DOWN)]
    rig = lib.armature(bones, 'Rig')
    feather = mat('Feather', d['colors'][0], 0.8)
    wingm = mat('WingM', d['colors'][1], 0.3, emit=d['colors'][1] if (moth or roc) else None, emit_strength=0.5)
    b.sphere(0.36, (0, 0.05, H), feather, 'root', scale=(0.95, 1.55, 0.85), seg=24, rings=14)
    b.sphere(0.24, (0, -0.62, H + 0.3), feather, 'head')
    if not moth: b.cone(0.09, 0.0, 0.3, (0, -0.92, H + 0.25), M['horn'] if drake else M['metal'], 'head', rot=(95, 0, 0), verts=8)
    for sx in (1, -1):
        b.sphere(0.05, (0.13 * sx, -0.78, H + 0.36), M['eye'], 'head')
        if drake: b.cone(0.04, 0.0, 0.3, (0.1 * sx, -0.55, H + 0.5), M['horn'], 'head', rot=(-50, 0, 0), verts=6)
        if moth: b.cyl(0.012, 0.5, (0.08 * sx, -0.75, H + 0.6), M['dark'], 'head', rot=(-35, 20 * sx, 0), verts=4)
    for s, sx in (('L', 1), ('R', -1)):
        if moth:
            b.sphere(0.6, (0.85 * sx, 0.0, H + 0.15), wingm, f'wing{s}', scale=(0.9, 0.8, 0.03))
            b.sphere(0.45, (1.5 * sx, 0.25, H + 0.15), wingm, f'tip{s}', scale=(0.9, 0.7, 0.03))
            b.sphere(0.12, (0.9 * sx, 0.0, H + 0.17), M['glow'], f'wing{s}', scale=(1, 1, 0.2))
        else:
            b.box((0.85, 0.5, 0.05), (0.6 * sx, 0.05, H + 0.15), wingm if drake else feather, f'wing{s}', bevel=0.02)
            for k in range(5): b.box((0.18, 0.55, 0.03), (1.15 * sx + k * 0.16 * sx, 0.18 + k * 0.03, H + 0.15), wingm, f'tip{s}', rot=(0, 0, -8 * k * sx))
        b.cyl(0.03, 0.4, (0.15 * sx, 0.1, H - 0.4), M['horn'], f'leg{s}', verts=6)
        for k in (-1, 0, 1): b.cone(0.02, 0.0, 0.12, (0.15 * sx + 0.04 * k, 0.03, 0.03), M['dark'], f'leg{s}', rot=(80, 0, 20 * k), verts=5)
    for k in range(5): b.box((0.12, 0.6, 0.02), (0.06 * (k - 2), 0.8, H + 0.02), wingm, 'tail', rot=(0, 0, 8 * (k - 2)))
    if roc:
        for i in range(6): b.cone(0.07, 0.0, 0.35, (0.2 * math.sin(i * 2), -0.2 + i * 0.12, H + 0.35), M['crystal'], 'root', rot=(-20, 0, 0), verts=5, smooth=False)
    def flap(a): return {'wingL': (a, 0, 0), 'wingR': (a, 0, 0), 'tipL': (a * 0.6, 0, 0), 'tipR': (a * 0.6, 0, 0)}  # +X lifts both wings
    tuck = {'legL': (-65, 0, 0), 'legR': (-65, 0, 0)}
    def C(n, f): lib.clip(rig, n, f, loc_bone='root')
    C('Idle', [(0, {**flap(35), **tuck}), (8, {**flap(-30), **tuck, 'loc': LF(0, 0.1)}), (16, {**flap(35), **tuck})])
    C('Walk', [(0, {**flap(40), 'root': (8, 0, 0), **tuck}), (6, {**flap(-35), 'root': (8, 0, 0), **tuck}), (12, {**flap(40), 'root': (8, 0, 0), **tuck})])
    C('Attack', [(0, flap(20)), (17, {**flap(60), 'root': (-30, 0, 0), 'head': (-20, 0, 0), 'legL': (-80, 0, 0), 'legR': (-80, 0, 0), 'loc': LF(-0.2, 0.3)}),
                 (21, {**flap(-20), 'root': (25, 0, 0), 'head': (30, 0, 0), 'legL': (-10, 0, 0), 'legR': (-10, 0, 0), 'loc': LF(0.7, -0.2)}), (30, flap(20))])
    C('Hit', [(0, {}), (3, {**flap(50), 'root': (-15, 20, 0)}), (9, {})])
    C('Death', [(0, {}), (15, {**flap(70), 'root': (40, 60, 0), 'loc': LF(0, -0.3)}), (30, {**flap(80), 'root': (80, 90, 0), 'loc': LF(0, -0.55)})])
    return rig

# ======================================================================= GOLEM
def golem(d, b, M):
    bones = [('hips', (0, 0, 1.0), (0, 0, 1.4), None, UP), ('chest', (0, 0, 1.4), (0, 0, 2.3), 'hips', UP), ('head', (0, -0.1, 2.3), (0, -0.1, 2.7), 'chest', UP)]
    for s, x in (('L', 1), ('R', -1)):
        bones += [(f'arm{s}', (0.85 * x, 0, 2.1), (0.95 * x, 0, 1.3), 'chest', DOWN), (f'fore{s}', (0.95 * x, 0, 1.3), (1.0 * x, -0.1, 0.55), f'arm{s}', DOWN),
                  (f'leg{s}', (0.35 * x, 0, 1.0), (0.38 * x, 0, 0.05), 'hips', DOWN)]
    rig = lib.armature(bones, 'Rig')
    rock, seed = M['main'], sum(map(ord, d['id']))
    b.ico(0.75, (0, 0, 1.9), rock, 'chest', scale=(1.25, 0.95, 1.0), sub=1, noise=0.25, seed=seed)
    b.ico(0.5, (0, 0.05, 1.25), rock, 'hips', scale=(1.1, 0.9, 0.8), sub=1, noise=0.3, seed=seed + 1)
    b.ico(0.32, (0, -0.15, 2.55), rock, 'head', scale=(1.1, 1, 0.9), sub=1, noise=0.2, seed=seed + 2)
    for sx in (1, -1): b.box((0.1, 0.04, 0.05), (0.12 * sx, -0.45, 2.58), M['eye'], 'head')
    core = M['lava'] if has(d, 'ashen', 'pyre') else M['ice'] if has(d, 'hoar') else M['glow']
    b.ico(0.22, (0, -0.62, 1.95), core, 'chest', sub=1)
    for s, sx in (('L', 1), ('R', -1)):
        b.ico(0.38, (0.85 * sx, 0, 2.1), rock, 'chest', sub=1, noise=0.3, seed=seed + 3)
        b.ico(0.3, (0.92 * sx, 0, 1.7), rock, f'arm{s}', scale=(0.9, 0.9, 1.4), sub=1, noise=0.25, seed=seed + 4)
        b.ico(0.42, (1.0 * sx, -0.08, 0.85), rock, f'fore{s}', scale=(1, 1, 1.3), sub=1, noise=0.3, seed=seed + 5)
        b.ico(0.32, (0.37 * sx, 0, 0.55), rock, f'leg{s}', scale=(1, 1, 1.5), sub=1, noise=0.25, seed=seed + 6)
    if has(d, 'moss'):
        for i in range(8): b.ico(0.22, (math.sin(i) * 0.6, math.cos(i) * 0.4, 2.3 + (i % 3) * 0.1), M['moss'], 'chest', sub=1, noise=0.4, seed=i)
    if has(d, 'ashen', 'pyre'):
        for i in range(10): b.box((0.03, 0.02, 0.4), (math.sin(i * 1.7) * 0.7, -0.65 + abs(math.cos(i)) * 0.2, 1.6 + (i % 4) * 0.15), M['lava'], 'chest', rot=(0, 30 * math.sin(i), 20 * i))
    if has(d, 'pyre'):
        for i in range(7): b.cone(0.1, 0.0, 0.6, (math.cos(i) * 0.25, math.sin(i) * 0.25 - 0.1, 2.9), M['lava'], 'head', rot=(math.cos(i) * 20, math.sin(i) * 20, 0), verts=6)
    if has(d, 'hoar'):
        for i in range(9): b.cone(0.12, 0.0, 0.7, (math.sin(i * 2) * 0.6, 0.3 + math.cos(i) * 0.2, 2.2 + (i % 3) * 0.2), M['ice'], 'chest', rot=(-30, 30 * math.sin(i), 0), verts=5, smooth=False)
    if has(d, 'coral'):
        for i in range(8): b.cone(0.08, 0.03, 0.7, (math.sin(i * 2.1) * 0.6, math.cos(i) * 0.3, 2.3), M['coral'], 'chest', rot=(math.sin(i) * 35, math.cos(i) * 35, 0), verts=6)
    def arms(a, f): return {'armL': (a, 0, -10), 'armR': (a, 0, 10), 'foreL': (f, 0, 0), 'foreR': (f, 0, 0)}
    step = lambda s: {**arms(15 * s, -10), 'legL': (-20 * s, 0, 0), 'legR': (20 * s, 0, 0), 'chest': (0, 8 * s, 0)}
    def C(n, fr): lib.clip(rig, n, fr, loc_bone='hips')
    C('Idle', [(0, arms(0, -10)), (30, {**arms(3, -14), 'chest': (3, 0, 0)}), (60, arms(0, -10))])
    C('Walk', [(0, step(1)), (12, {**arms(0, -10), 'loc': LU(0, 0.08)}), (24, step(-1)), (36, {**arms(0, -10), 'loc': LU(0, 0.08)}), (48, step(1))])
    C('Attack', [(0, arms(0, -10)), (17, {**arms(-170, -20), 'chest': (-15, 0, 0)}), (21, {**arms(-70, 0), 'chest': (25, 0, 0), 'loc': LU(0.1, -0.2)}), (30, arms(0, -10))])
    C('Hit', [(0, {}), (3, {'chest': (-12, 10, 0), 'head': (-15, 0, 0)}), (9, {})])
    C('Death', [(0, {}), (12, {'chest': (25, 0, 0), 'legL': (-40, 0, 0), 'legR': (-40, 0, 0), 'loc': LU(0, -0.4)}), (30, {'hips': (80, 0, 0), **arms(-160, 0), 'loc': LU(0, -0.9)})])
    return rig

# ======================================================================= SERPENT
def serpent(d, b, M):
    N = 10
    bones = [('head', (0, -0.1, 0.5), (0, -0.55, 0.5), None, FWD)] + [(f's{i}', (0, 0.4 * i, 0.45), (0, 0.4 * (i + 1), 0.45), 'head' if i == 0 else f's{i-1}', BACKW) for i in range(N)]
    rig = lib.armature(bones, 'Rig')
    scales = mat('Scales', d['colors'][0], 0.45, 0.1)
    for i in range(N):
        r = 0.36 * (1 - i / (N + 3))
        b.sphere(r, (0, 0.4 * i + 0.2, 0.45), scales, f's{i}', scale=(1, 1.4, 0.9), seg=18, rings=10)
        b.sphere(r * 0.9, (0, 0.4 * i + 0.2, 0.36), M['accent'], f's{i}', scale=(0.9, 1.35, 0.6), seg=14, rings=8)
        if has(d, 'thorn') and i % 2 == 0: b.cone(0.07, 0.0, 0.35, (0, 0.4 * i + 0.2, 0.45 + r), M['horn'], f's{i}', verts=6)
        if has(d, 'moray') and i % 2: b.sphere(0.07, (r * 0.9, 0.4 * i + 0.2, 0.5), M['glow'], f's{i}')
        if has(d, 'sand') and i % 3 == 0: b.box((0.02, 0.2, 0.3), (0, 0.4 * i + 0.2, 0.45 + r * 0.8), M['horn'], f's{i}')
    b.sphere(0.32, (0, -0.35, 0.55), scales, 'head', scale=(1.2, 1.6, 0.9), seg=22, rings=12)
    b.sphere(0.25, (0, -0.45, 0.4), M['accent'], 'head', scale=(1.1, 1.5, 0.5))
    for sx in (1, -1):
        b.sphere(0.06, (0.2 * sx, -0.55, 0.7), M['eye'], 'head')
        b.cone(0.03, 0.0, 0.14, (0.12 * sx, -0.75, 0.38), M['bone'], 'head', rot=(180, 0, 0), verts=6)
        if has(d, 'moray', 'matriarch'): b.box((0.02, 0.3, 0.3), (0.3 * sx, -0.25, 0.6), M['accent'], 'head', rot=(0, 25 * sx, 0))
    if has(d, 'matriarch'):
        for i in range(6): b.sphere(0.15, (math.cos(i) * 0.22, -0.3 + math.sin(i) * 0.2, 0.9), M['leaf'], 'head', scale=(1, 1, 0.2))
        b.sphere(0.1, (0, -0.3, 1.0), mat('Lotus', '#f8c8e0'), 'head')
    if has(d, 'thorn'):
        for sx in (1, -1): b.cone(0.06, 0.0, 0.5, (0.18 * sx, -0.2, 0.85), M['horn'], 'head', rot=(-30, 20 * sx, 0), verts=8)
    def wave(a, ph=0): return {f's{i}': (0, 0, a * math.sin(i * 0.8 + ph)) for i in range(N)}
    def C(n, fr): lib.clip(rig, n, fr, loc_bone='head')
    C('Idle', [(0, {**wave(8), 'head': (-10, 0, 0)}), (30, {**wave(8, 1.6), 'head': (-14, 0, 6)}), (60, {**wave(8), 'head': (-10, 0, 0)})])
    C('Walk', [(k * 5, {**wave(22, k * math.pi / 3), 'head': (0, 0, 10 * math.sin(k * math.pi / 3))}) for k in range(7)])
    C('Attack', [(0, wave(8)), (17, {'head': (-50, 0, 0), 's0': (-30, 0, 0), 's1': (-20, 0, 0), 'loc': LF(-0.3, 0.9)}),
                 (21, {'head': (40, 0, 0), 's0': (10, 0, 0), 'loc': LF(0.6, -0.2)}), (30, wave(8))])
    C('Hit', [(0, {}), (3, {**wave(20, 1), 'head': (-25, 0, 20)}), (9, {})])
    C('Death', [(0, {}), (30, {**wave(30, 0.5), 'head': (0, 90, 0), 'loc': LF(0, -0.2)})])
    return rig

# ======================================================================= HUMANOID (armoured constructs + the Gardener)
def humanoid(d, b, M):
    k = 1.25
    bones = [('hips', (0, 0, 1.0 * k), (0, 0, 1.2 * k), None, UP), ('chest', (0, 0, 1.2 * k), (0, 0, 1.55 * k), 'hips', UP), ('head', (0, 0, 1.6 * k), (0, 0, 1.9 * k), 'chest', UP)]
    for s, x in (('L', 1), ('R', -1)):
        bones += [(f'arm{s}', (0.3 * x * k, 0, 1.5 * k), (0.33 * x * k, 0, 1.15 * k), 'chest', DOWN), (f'fore{s}', (0.33 * x * k, 0, 1.15 * k), (0.35 * x * k, 0, 0.85 * k), f'arm{s}', DOWN),
                  (f'leg{s}', (0.13 * x * k, 0, 1.0 * k), (0.14 * x * k, 0, 0.05), 'hips', DOWN)]
    rig = lib.armature(bones, 'Rig')
    plate = mat('Plate', d['colors'][0], 0.35, 0.6 if has(d, 'brass', 'automaton') else 0.1)
    if has(d, 'gardener'):  # faceless mask, wide hat, long robe, giant shears
        robe = mat('Robe', '#e8e0d0', 0.8)
        b.cone(0.5, 0.25, 1.3 * k, (0, 0, 0.75 * k), robe, 'hips', verts=24)
        b.cone(0.28, 0.2, 0.45 * k, (0, 0, 1.38 * k), robe, 'chest', verts=20)
        b.sphere(0.2 * k, (0, 0, 1.75 * k), M['white'], 'head', scale=(0.9, 1, 1.15))
        b.cone(0.75 * k, 0.05, 0.25, (0, 0, 2.05 * k), mat('Hat', '#d8c890', 0.9), 'head', verts=36)
        for s, sx in (('L', 1), ('R', -1)):
            b.cone(0.1, 0.16, 0.5 * k, (0.33 * sx * k, 0, 1.3 * k), robe, f'arm{s}', verts=14)
            b.sphere(0.07 * k, (0.35 * sx * k, 0, 0.95 * k), mat('Glove', '#2a2420'), f'fore{s}')
        for sx in (1, -1): b.box((0.05, 0.1, 1.6), (-0.42 * k + sx * 0.05, -0.05, 0.9 * k), M['metal'], 'foreR', rot=(0, sx * 8, 0))
    else:
        b.box((0.55 * k, 0.35 * k, 0.5 * k), (0, 0, 1.38 * k), plate, 'chest', bevel=0.04)
        b.box((0.45 * k, 0.3 * k, 0.25 * k), (0, 0, 1.08 * k), plate, 'hips', bevel=0.03)
        b.box((0.3 * k, 0.3 * k, 0.32 * k), (0, 0, 1.75 * k), plate, 'head', bevel=0.04)
        b.box((0.22 * k, 0.05, 0.05), (0, -0.16 * k, 1.76 * k), M['eye'], 'head')
        for s, sx in (('L', 1), ('R', -1)):
            b.sphere(0.13 * k, (0.33 * sx * k, 0, 1.52 * k), plate, 'chest')
            b.box((0.14 * k, 0.14 * k, 0.35 * k), (0.33 * sx * k, 0, 1.32 * k), plate, f'arm{s}', bevel=0.02)
            b.box((0.13 * k, 0.13 * k, 0.32 * k), (0.345 * sx * k, 0, 1.0 * k), plate, f'fore{s}', bevel=0.02)
            b.box((0.16 * k, 0.18 * k, 0.9 * k), (0.135 * sx * k, 0, 0.5 * k), plate, f'leg{s}', bevel=0.02)
        b.box((0.06, 0.12, 1.4), (-0.36 * k, -0.12, 0.6 * k), M['metal'], 'foreR')
        if has(d, 'sentinel'): b.cyl(0.4, 0.06, (0.4 * k, -0.2, 1.1 * k), plate, 'foreL', rot=(90, 0, 0), verts=20)
        if has(d, 'automaton'):
            b.torus(0.25, 0.05, (0, 0.35 * k, 1.45 * k), M['metal'], 'chest', rot=(90, 0, 0))
            b.cyl(0.04, 0.3, (0, 0.25 * k, 1.45 * k), M['metal'], 'chest', rot=(90, 0, 0))
            for i in range(4): b.torus(0.12, 0.03, (0.2 * math.sin(i), -0.23 * k, 1.3 * k + i * 0.12), M['metal'], 'chest', rot=(90, 0, 0), major=12, minor=5)
        if has(d, 'thorn'):
            for i in range(12): b.cone(0.05, 0.0, 0.3, (0.3 * math.sin(i), 0.25 * math.cos(i), 1.2 * k + (i % 4) * 0.2), M['accent'], 'chest', rot=(math.sin(i) * 60, math.cos(i) * 60, 0), verts=5)
    def arms(a, f): return {'armL': (a, 0, -8), 'armR': (a, 0, 8), 'foreL': (f, 0, 0), 'foreR': (f, 0, 0)}
    step = lambda s: {**arms(0, -15), 'armL': (20 * s, 0, -8), 'armR': (-20 * s, 0, 8), 'legL': (-25 * s, 0, 0), 'legR': (25 * s, 0, 0)}
    def C(n, fr): lib.clip(rig, n, fr, loc_bone='hips')
    C('Idle', [(0, arms(0, -15)), (30, {**arms(3, -18), 'chest': (2, 0, 0)}), (60, arms(0, -15))])
    C('Walk', [(0, step(1)), (10, {**arms(0, -15), 'loc': LU(0, 0.04)}), (20, step(-1)), (30, {**arms(0, -15), 'loc': LU(0, 0.04)}), (40, step(1))])
    C('Attack', [(0, arms(0, -15)), (17, {'armR': (-165, 0, 8), 'foreR': (-30, 0, 0), 'chest': (-8, -20, 0)}), (21, {'armR': (-55, 0, 8), 'chest': (15, 25, 0), 'loc': LU(0.15, -0.05)}), (30, arms(0, -15))])
    C('Hit', [(0, {}), (3, {'chest': (-15, 10, 0), 'head': (-15, 0, 0)}), (9, {})])
    C('Death', [(0, {}), (12, {'chest': (20, 0, 0), 'legL': (-80, 0, 0), 'legR': (-80, 0, 0), 'loc': LU(0, -0.5)}), (30, {'hips': (85, 0, 0), **arms(-160, 0), 'loc': LU(0, -1.0)})])
    return rig

BUILD = dict(quadruped=quadruped, slime=slime, wisp=wisp, insect=insect, bird=bird, golem=golem, serpent=serpent, humanoid=humanoid)
only = sys.argv[sys.argv.index('--') + 2:] if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 2 else None
for d in MOBS:
    if only and d['id'] not in only and d['archetype'] not in only: continue
    lib.reset()
    b = Builder(); M = mats(d)
    rig = BUILD[d['archetype']](d, b, M)
    b.join(rig)
    rig.animation_data.action = bpy.data.actions['Idle']; lib.rest(rig)
    lib.preview(os.path.join(PREVIEW, f"mob_{d['id']}.png"), res=(360, 360))
    lib.export(os.path.join(OUT, f"{d['id']}.glb"))
print('DONE monsters')
