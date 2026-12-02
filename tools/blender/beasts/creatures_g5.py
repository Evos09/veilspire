"""
Beast definitions, group 5 (Author: Claude): the flyers, floaters and the wyrm exemplars.

Each entry of CREATURES is the definition handed to the creature's body plan (the plan comes from its spec entry in
assets_src/bestiary_spec.json; see the plan module's docstring for every key). Build with
    blender -b -P tools/blender/beasts/build.py -- prism_hawk lantern_ray spark_lemur sand_serpent
"""
import math

import numpy as np

from core import V, crystal, horn, mix, rgb, shade, shell, sstep, strands, stud, tube, unit

CREATURES = {}


# ---------------------------------------------------------------------------------------------------- prism_hawk
def _hawk_paint(pc):
    C, H = pc.C, pc.H
    lm = pc.lm['head']; F, s = lm['frame'], lm['size']
    # pale chest with slate bars, a white throat, a dark malar stripe under each eye, a dark cap
    chest = pc.tag('body', 'neck', 'thigh') * np.clip(-(pc.N[:, 1]) * 1.2 + 0.1, 0, 1)
    bars = pc.stripes((0, 0, 1), 1 / (0.045 * H), width=0.3, soft=0.1, warp=0.35, seed=3)
    pc.put(C['belly'], chest * 0.95)
    pc.put(shade(C['main'], 0.85), chest * bars * sstep(0.35 * H, 0.55 * H, 0.95 * H - pc.P[:, 2]) * 0.8)
    headish = pc.tag('head', 'brow', 'cere', 'lid', 'crest')
    q = pc.P - F.o; u = q @ F.up; f = q @ F.fwd; x = q @ F.left
    pc.put(C['belly'], headish * sstep(-0.1 * s, -0.5 * s, u) * sstep(0.1 * s, 0.5 * s, f))       # throat
    pc.put(shade(C['main'], 0.55), headish * sstep(0.35 * s, 0.8 * s, u))                         # cap
    for sd in (1, -1):
        e = lm['eye_' + ('L' if sd > 0 else 'R')]['c']
        d = pc.P - e
        mal = (1 - sstep(0.12 * s, 0.22 * s, np.abs(d @ F.fwd + 0.05 * s))) * sstep(-0.05 * s, -0.25 * s, d @ F.up) * \
            sstep(-0.95 * s, -0.7 * s, d @ F.up) * (1 - sstep(0.0, 0.2 * s, -(d @ F.left) * sd))
        pc.put(shade(C['main'], 0.4), headish * mal)
    pc.put(C['detail'], pc.tag('cere', 'shank'))
    # beak: yellow at the base, a slate-black hooked tip
    pc.put(np.array([0.03, 0.035, 0.05]), pc.tag('beak') * pc.near(lm['beak_tip'], 0.12 * s, 0.45 * s))
    # wings: slate feathers, darker primaries toward the tips with pale edges, crystal glow at the ends
    wing = pc.tag('primary', 'secondary', 'tertial', 'covert', 'tailfeather')
    pc.put(shade(C['main'], 0.9), wing)
    pc.put(shade(C['main'], 0.55), pc.tag('primary') * 0.7)
    pc.put(mix(C['main'], C['accent'], 0.35), pc.tag('covert') * 0.5)
    tb = pc.stripes((0, 1, 0), 1 / (0.07 * H), width=0.25, soft=0.08)
    pc.put(shade(C['main'], 0.5), pc.tag('tailfeather') * tb * 0.7)
    pc.put(mix(C['accent'], np.array([0.1, 0.6, 1.0]), 0.45), pc.tag('tip'))


CREATURES['prism_hawk'] = dict(
    shape='bird',
    body=dict(len=0.44, r=(0.14, 0.16, 0.19), pitch=55, hips=(0.1, 0.11, 0.11)),
    legs=dict(len=0.3, x=0.065, r=(0.07, 0.05, 0.02), toe=0.075, talon=0.04),
    neck=dict(len=0.09, r=(0.1, 0.085), angle=72),
    head=dict(preset='hawk', size=0.115, pitch=-6, skull=(0.85, 1.0, 0.76),
              beak=dict(len=1.25, hook=95, depth=0.62, width=0.36),
              eyes=dict(iris='#f0b020', r=0.23, tilt=26, brow=dict(r=0.26, lift=0.72, fwd=0.25, len=1.6, tilt=26, k=0.2))),
    wings=dict(span=1.0, chord=0.4, primaries=9, secondaries=10, feather=0.38, coverts=2, tips=dict(len=0.1, r=0.02)),
    tail=dict(kind='fan', len=0.36, width=0.075, feathers=11, spread=30, droop=33),
    crest=dict(n=7, len=1.05, r=0.24, rise=0.12),
    flight=dict(speed=3.2, flap_hz=1.5),
    colors=dict(feet='#e8c040', beak='#e8c040', tipglow='#46c8ff'),
    mats=dict(Crystal=dict(emit='tipglow', strength=1.3)),
    paint=_hawk_paint,
)


# ---------------------------------------------------------------------------------------------------- lantern_ray
def _ray_paint(pc):
    C = pc.C
    # the lure stalk darkens toward the bulb; the spots' halo tints the skin around each of them
    pc.put(mix(C['main'], C['accent'], 0.2), pc.tag('disc') * pc.up(0.2, 0.8) * np.clip(pc.noise(9 / pc.H, 5, 2), 0, 1) * 0.3)


CREATURES['lantern_ray'] = dict(
    body=dict(span=4.3, len=1.75, thick=0.42, edge=0.03, droop=0.1, head=0.13, sweep=0.2),
    cephalic=dict(len=0.42, r=0.075, curl=70),
    eyes=dict(r=0.05, iris='#c08a20'),
    tail=dict(kind='whip', len=2.0, r=0.04, bones=4),
    lure=dict(len=1.2, bulb=0.09, bend=160, stalk=0.017),
    spots=dict(rows=4, per_row=7, r=0.03, margin=0.1),
    colors=dict(lure_col='#9a50ff', spot='#6affe0'),
    mats=dict(Glow=dict(strength=2.0), Crystal=dict(emit='lure_col', strength=1.4)),
    paint=_ray_paint,
)


# ---------------------------------------------------------------------------------------------------- spark_lemur
def _lemur_paint(pc):
    C, lm = pc.C, pc.lm['head']
    F, s = lm['frame'], lm['size']
    headish = pc.tag('head', 'muzzle', 'brow', 'cheek', 'jaw')
    q = pc.P - F.o; x, f, u = q @ F.left, q @ F.fwd, q @ F.up
    # pale cheeks (below the mask) and throat, a darker crown stripe running back between the ears
    pc.put(C['belly'], headish * sstep(-0.1 * s, -0.55 * s, u) * sstep(-0.2 * s, 0.3 * s, f) * 0.9)
    pc.put(mix(C['main'], C['belly'], 0.55), headish * sstep(0.45 * s, 0.75 * s, np.abs(x)) * sstep(-0.25 * s, -0.5 * s, u) * 0.7)
    pc.put(shade(C['main'], 0.6), headish * sstep(0.5 * s, 0.9 * s, u) * (1 - sstep(0.1 * s, 0.3 * s, np.abs(x))) * 0.8)


CREATURES['spark_lemur'] = dict(
    head=dict(preset='lemur', size=0.125, pitch=-4, eyes=dict(iris='#3a8aff', glow=True)),
    tail=dict(len=1.3, r=0.036, rings=7, glow=1, curl=255, rise=24),
    sparks=dict(n=7, len=0.1, r=0.0045),
    mask=1.0,
    colors=dict(band='#e8f4ff', spark='#cfe6ff', paws='#1a1a2a'),
    mats=dict(Glow=dict(strength=2.5)),
    attack='spark',
    paint=_lemur_paint,
)


# ---------------------------------------------------------------------------------------------------- sand_serpent
CREATURES['sand_serpent'] = dict(
    head=dict(eyes=dict(iris='#e8c030', pupil='slit')),
    colors=dict(frill='#b0501e', horn='#e8dcc0'),
)


# ---------------------------------------------------------------------------------------------------- the other flyers
# (compact definitions: the winged plan's defaults for each spec's sub-shape and head)
CREATURES['mire_bat'] = dict(shape='bat', head=dict(preset='bat'))
CREATURES['cinder_drake'] = dict(shape='drake', head=dict(preset='lizard'))
CREATURES['dusk_owl'] = dict(shape='bird', head=dict(preset='owl'))
