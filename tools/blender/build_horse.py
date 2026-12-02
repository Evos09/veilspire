"""
Veilspire: the rideable horse (Author: Claude).

Builds public/assets/mounts/horse.glb: a rigged, animated horse at real proportions (about 1.55 m at the withers)
with a chestnut coat, dark mane and tail, white socks, saddle, blanket, stirrups and bridle.
Textures (tools/make_horse_textures.py -> assets_src/textures/horse/*.jpg): coat, mane / tail and saddle leather
come from ChatGPT-generated images, and the seigaiha blanket is procedural. A missing texture leaves that material's
flat colour. The textures are embedded in the GLB, and their tiling is exported as KHR_texture_transform.
  bones   root (body), neck, head, tail, leg/shin/hoof x 4 (FL FR BL BR), saddle (the rider sits on its head)
  clips   Idle, Walk (4-beat, 36 frames, ~1.8 m/s), Gallop (transverse gallop, 18 frames, ~13 m/s), Jump (30 frames)
Faces -Y in Blender (+Z in glTF), like every other Veilspire model.

  blender -b -P tools/blender/build_horse.py -- public/assets
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
import lib  # noqa: E402
from lib import Builder, mat  # noqa: E402

BASE = lib.out_dir('public/assets')
OUT = os.path.abspath(os.path.join(BASE, 'mounts')); os.makedirs(OUT, exist_ok=True)
PREVIEW = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'assets_src', 'previews')); os.makedirs(PREVIEW, exist_ok=True)
UP, DOWN, FWD, BACKW = (0, -1, 0), (0, 1, 0), (0, 0, -1), (0, 0, 1)
def LF(fwd=0, up=0): return (0, fwd, -up)  # offsets for the forward-pointing root bone

H = 1.35  # body centre height
LEGS = {'F': -0.62, 'B': 0.72}  # y of the front / back legs
X = 0.2

TEX = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'assets_src', 'textures', 'horse'))


def textured(m, name, scale):
    """Give material `m` the texture assets_src/textures/horse/<name>.jpg as base colour, tiled `scale` times over the UVs."""
    path = os.path.join(TEX, name + '.jpg')
    if not os.path.exists(path):
        print('no texture', name, '(keeping the flat colour)'); return m
    nt = m.node_tree; bsdf = nt.nodes['Principled BSDF']
    img = nt.nodes.new('ShaderNodeTexImage'); img.image = bpy.data.images.load(path)
    uv = nt.nodes.new('ShaderNodeTexCoord'); mp = nt.nodes.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (scale[0], scale[1], 1)
    nt.links.new(uv.outputs['UV'], mp.inputs['Vector']); nt.links.new(mp.outputs['Vector'], img.inputs['Vector'])
    nt.links.new(img.outputs['Color'], bsdf.inputs['Base Color'])
    print('texture', name, 'on', m.name)
    return m


lib.reset()
b = Builder()
M = {
    'coat': mat('Coat', '#7a4526', 0.7), 'dark': mat('ManeTail', '#231710', 0.85), 'sock': mat('Socks', '#e8e2d6', 0.8),
    'hoof': mat('Hoof', '#2a2622', 0.5), 'muzzle': mat('Muzzle', '#3a2a22', 0.75), 'eye': mat('HorseEye', '#0c0a08', 0.15),
    'leather': mat('Leather', '#4a2e1c', 0.55), 'blanket': mat('Blanket', '#8a2a2a', 0.9), 'gold': mat('Trim', '#d8a840', 0.35, 0.8),
    'metal': mat('Iron', '#8a8a90', 0.35, 0.9), 'white': mat('Blaze', '#f0ece4', 0.7),
}
textured(M['coat'], 'coat_chestnut', (4, 2))
textured(M['dark'], 'mane_tail', (1, 3))
textured(M['leather'], 'saddle_leather', (2, 2))
textured(M['blanket'], 'blanket', (2, 1.5))

bones = [('root', (0, 0, H), (0, -0.3, H), None, FWD),
         ('neck', (0, -0.85, H + 0.3), (0, -1.22, H + 0.85), 'root', FWD),
         ('head', (0, -1.22, H + 0.85), (0, -1.72, H + 0.6), 'neck', FWD),
         ('tail', (0, 1.02, H + 0.27), (0, 1.3, H - 0.25), 'root', BACKW),
         ('saddle', (0, -0.1, H + 0.5), (0, -0.1, H + 0.7), 'root', FWD)]
for s, x in (('L', X), ('R', -X)):
    for fb, y in LEGS.items():
        bones += [(f'leg{fb}{s}', (x, y, H - 0.05), (x, y, 0.72), 'root', DOWN),
                  (f'shin{fb}{s}', (x, y, 0.72), (x, y, 0.14), f'leg{fb}{s}', DOWN),
                  (f'hoof{fb}{s}', (x, y, 0.14), (x, y, 0.0), f'shin{fb}{s}', DOWN)]
rig = lib.armature(bones, 'HorseRig')

# ---- body
b.sphere(0.46, (0, 0.02, H + 0.05), M['coat'], 'root', scale=(0.86, 2.15, 0.98), seg=32, rings=18)
b.sphere(0.4, (0, -0.72, H + 0.12), M['coat'], 'root', scale=(0.92, 1.05, 1.08), seg=24, rings=14)  # chest / shoulders
b.sphere(0.43, (0, 0.72, H + 0.12), M['coat'], 'root', scale=(1.0, 1.05, 1.0), seg=24, rings=14)   # hindquarters
# ---- neck, head
b.sphere(0.31, (0, -0.88, H + 0.36), M['coat'], 'neck', scale=(0.95, 1.1, 1.15))                     # neck base into the chest
b.cone(0.3, 0.19, 0.85, (0, -1.06, H + 0.6), M['coat'], 'neck', rot=(34, 0, 0), verts=22)
b.sphere(0.2, (0, -1.3, H + 0.86), M['coat'], 'head', scale=(0.78, 1.05, 1.0))                     # poll / skull
b.cone(0.15, 0.1, 0.5, (0, -1.54, H + 0.72), M['coat'], 'head', rot=(118, 0, 0), verts=18)          # face
b.sphere(0.11, (0, -1.76, H + 0.58), M['muzzle'], 'head', scale=(0.95, 1.1, 0.95))                   # muzzle
b.box((0.035, 0.34, 0.03), (0, -1.5, H + 0.82), M['white'], 'head', rot=(-28, 0, 0))                # blaze
for sx in (1, -1):
    b.sphere(0.035, (0.13 * sx, -1.4, H + 0.86), M['eye'], 'head')
    b.cone(0.05, 0.0, 0.16, (0.08 * sx, -1.24, H + 1.06), M['coat'], 'head', rot=(-10, 12 * sx, 0), verts=8)  # ears
    b.sphere(0.02, (0.06 * sx, -1.83, H + 0.58), M['eye'], 'head')                                     # nostrils
# ---- mane and tail
for i in range(9):
    t = i / 8
    b.box((0.06, 0.12, 0.22 - 0.06 * t), (0, -0.84 - 0.42 * t, H + 0.52 + 0.56 * t), M['dark'], 'neck', rot=(34, 0, 0))
b.box((0.05, 0.14, 0.2), (0, -1.36, H + 1.02), M['dark'], 'head', rot=(-30, 0, 0))                  # forelock
b.cone(0.1, 0.05, 0.35, (0, 1.12, H + 0.18), M['dark'], 'tail', rot=(-146, 0, 0), verts=12)
b.cone(0.12, 0.02, 0.6, (0, 1.28, H - 0.2), M['dark'], 'tail', rot=(-170, 0, 0), verts=12)
# ---- legs
for s, sx in (('L', 1), ('R', -1)):
    for fb, y in LEGS.items():
        x = X * sx
        b.cone(0.13 if fb == 'B' else 0.11, 0.08, 0.6, (x, y, H - 0.33), M['coat'], f'leg{fb}{s}', verts=14)
        b.sphere(0.075, (x, y, 0.72), M['coat'], f'shin{fb}{s}')                                        # knee / hock
        b.cone(0.058, 0.05, 0.56, (x, y, 0.43), M['coat'], f'shin{fb}{s}', verts=12)
        sock = (fb == 'B' and s == 'L') or (fb == 'F' and s == 'R')
        b.cone(0.065, 0.06, 0.12, (x, y, 0.2), M['sock' if sock else 'coat'], f'shin{fb}{s}', verts=12)  # fetlock
        b.cone(0.075, 0.085, 0.13, (x, y - 0.01, 0.065), M['hoof'], f'hoof{fb}{s}', verts=14)
# ---- tack: blanket, saddle, stirrups, bridle
b.box((0.95, 0.72, 0.03), (0, -0.1, H + 0.43), M['blanket'], 'root')
for sx in (1, -1): b.box((0.03, 0.72, 0.36), (0.47 * sx, -0.1, H + 0.27), M['blanket'], 'root')
for sx in (1, -1): b.box((0.035, 0.74, 0.03), (0.48 * sx, -0.1, H + 0.1), M['gold'], 'root')
b.sphere(0.26, (0, -0.1, H + 0.5), M['leather'], 'root', scale=(1.25, 1.55, 0.36))
b.box((0.12, 0.1, 0.16), (0, -0.4, H + 0.6), M['leather'], 'root', rot=(-20, 0, 0), bevel=0.03)        # pommel
b.box((0.44, 0.08, 0.14), (0, 0.22, H + 0.6), M['leather'], 'root', rot=(18, 0, 0), bevel=0.03)        # cantle
for sx in (1, -1):
    b.box((0.02, 0.04, 0.5), (0.42 * sx, -0.08, H + 0.22), M['leather'], 'root')                        # stirrup leather
    b.torus(0.07, 0.012, (0.42 * sx, -0.08, H - 0.07), M['metal'], 'root', rot=(0, 90, 0), major=16, minor=6)
    b.box((0.02, 0.8, 0.02), (0.1 * sx, -1.2, H + 0.72), M['leather'], 'neck', rot=(-38, 0, 0))          # reins
b.torus(0.12, 0.015, (0, -1.66, H + 0.63), M['leather'], 'head', rot=(62, 0, 0), major=20, minor=6)     # noseband
b.torus(0.17, 0.015, (0, -1.32, H + 0.86), M['leather'], 'head', rot=(0, 90, 0), major=20, minor=6)     # headstall

# ---- animation
LEG_NAMES = [f'{fb}{s}' for fb in 'FB' for s in 'LR']


def gait(t, phases, amp, knee):
    """Leg rotations at cycle time t (0..1): negative X swings a leg forward; the knee folds while it swings forward."""
    k = {}
    for n in LEG_NAMES:
        a = 2 * math.pi * (t + phases[n])
        fwd, swing = math.sin(a), math.cos(a)  # fwd > 0: leg ahead; swing > 0: moving forward (in the air)
        k[f'leg{n}'] = (-amp * fwd, 0, 0)
        bend = knee * max(0.0, swing) * (1.0 if n[0] == 'F' else 0.8)
        k[f'shin{n}'] = (bend, 0, 0)  # +X folds the lower leg so the hoof tucks back and up (measured on this rig)
        k[f'hoof{n}'] = (bend * 0.4, 0, 0)
    return k


def C(name, frames): lib.clip(rig, name, frames, loc_bone='root')


WALK = {'BL': 0.0, 'FL': 0.25, 'BR': 0.5, 'FR': 0.75}
GALLOP = {'BL': 0.0, 'BR': 0.1, 'FL': 0.45, 'FR': 0.55}
C('Idle', [(0, {'neck': (4, 0, 0), 'tail': (0, 0, 8)}), (30, {'neck': (8, 0, 2), 'head': (4, 0, 3), 'tail': (5, 0, -10), 'loc': LF(0, 0.012)}),
           (60, {'neck': (4, 0, 0), 'tail': (0, 0, 8)})])
C('Walk', [(k * 4.5, {**gait(k / 8, WALK, 20, 45), 'neck': (3 * math.sin(4 * math.pi * k / 8), 0, 0), 'head': (4 * math.sin(4 * math.pi * k / 8 + 1), 0, 0),
                      'tail': (0, 0, 8 * math.sin(2 * math.pi * k / 8)), 'loc': LF(0, 0.025 * math.sin(4 * math.pi * k / 8))}) for k in range(9)])
C('Gallop', [(k * 2.25, {**gait(k / 8, GALLOP, 34, 70), 'root': (6 * math.sin(2 * math.pi * k / 8), 0, 0),
                         'neck': (-12 * math.sin(2 * math.pi * k / 8 + 0.8), 0, 0), 'head': (8 * math.sin(2 * math.pi * k / 8), 0, 0),
                         'tail': (-25, 0, 6 * math.sin(2 * math.pi * k / 8)), 'loc': LF(0, 0.12 * max(0.0, math.sin(2 * math.pi * k / 8 + 0.4)))}) for k in range(9)])
tuck = {f'leg{n}': ((-55 if n[0] == 'F' else 40), 0, 0) for n in LEG_NAMES}
tuck.update({f'shin{n}': ((95 if n[0] == 'F' else 70), 0, 0) for n in LEG_NAMES})
C('Jump', [(0, {}), (6, {'root': (10, 0, 0), 'legBL': (-20, 0, 0), 'legBR': (-20, 0, 0), 'shinBL': (40, 0, 0), 'shinBR': (40, 0, 0), 'loc': LF(0, -0.12)}),
           (12, {**tuck, 'root': (-14, 0, 0), 'neck': (-10, 0, 0), 'tail': (-30, 0, 0)}),
           (20, {**tuck, 'root': (8, 0, 0), 'legFL': (-35, 0, 0), 'legFR': (-35, 0, 0), 'shinFL': (10, 0, 0), 'shinFR': (10, 0, 0), 'neck': (10, 0, 0)}),
           (26, {'root': (4, 0, 0), 'shinBL': (30, 0, 0), 'shinBR': (30, 0, 0), 'loc': LF(0, -0.08)}), (30, {})])

b.join(rig)
rig.animation_data.action = bpy.data.actions['Idle']; lib.rest(rig)
lib.preview(os.path.join(PREVIEW, 'mount_horse.png'), res=(420, 420), elev=12, azim=55)
for o in [o for o in bpy.data.objects if o.type in ('CAMERA', 'LIGHT')]: bpy.data.objects.remove(o)
rig.animation_data.action = bpy.data.actions['Gallop']; bpy.context.scene.frame_set(5)
lib.preview(os.path.join(PREVIEW, 'mount_horse_gallop.png'), res=(420, 420), elev=8, azim=90)
for o in [o for o in bpy.data.objects if o.type in ('CAMERA', 'LIGHT')]: bpy.data.objects.remove(o)
bpy.context.scene.frame_set(0); rig.animation_data.action = bpy.data.actions['Idle']; lib.rest(rig)
lib.export(os.path.join(OUT, 'horse.glb'))
print('DONE horse')
