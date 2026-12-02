"""
Beast definitions, group 3 (Author: Claude).

Each entry of CREATURES is the definition handed to the creature's body plan (the plan comes from its spec entry in
assets_src/bestiary_spec.json; see the plan module's docstring for every key). Build with
    blender -b -P tools/blender/beasts/build.py -- tanuki_bandit
"""
import math

import numpy as np

from core import V, crystal, horn, mix, rgb, shade, shell, sstep, strands, stud, tube, unit

CREATURES = {}


# ---------------------------------------------------------------------------------------------------- tanuki_bandit
def _tanuki_ruff(B, Q):
    """Fluffy cheek ruffs: tufts sweeping back and down from the jowls, the raccoon-dog's round face outline."""
    lm, F = Q.lm['head'], Q.frame
    s = lm['size']
    for sd in (1, -1):
        roots, dirs = [], []
        for k in range(9):
            a = math.radians(-60 + k * 14)
            p = F.p(sd * s * 0.78, s * 0.05 + 0.25 * s * math.cos(a), -s * 0.2 + 0.4 * s * math.sin(a))
            roots.append(B.surface(p, F.left * sd, depth=0.02 * s, span=s))
            dirs.append(unit(F.left * sd * 0.8 - F.fwd * 0.45 - F.up * 0.4))
        B.add(strands(roots, dirs, s * 0.26, s * 0.1, n=4, sides=5, gravity=12, tag='cheek', seed=21 + sd, jitter=0.3).rigid('head'))


def _tanuki_paint(pc):
    C, lm, H = pc.C, pc.lm['head'], pc.H
    F, s = lm['frame'], lm['size']
    headish = pc.tag('head', 'muzzle', 'brow', 'lid', 'cheek', 'jaw')
    # pale face: cream muzzle and cheeks, a light forehead blaze
    q = pc.P - F.o; x, f, u = q @ F.left, q @ F.fwd, q @ F.up
    pc.put(C['belly'], headish * sstep(0.2 * s, 0.6 * s, f) * 0.9)
    pc.put(mix(C['belly'], np.array([0.95, 0.93, 0.88]), 0.4), pc.tag('cheek') * 0.9)
    pc.put(mix(C['main'], C['belly'], 0.45), headish * sstep(0.35 * s, 0.85 * s, u) * (1 - sstep(0.1 * s, 0.4 * s, np.abs(x))))
    # the bandit mask: a dark band across both eyes that sweeps down the cheeks
    for sd in (1, -1):
        e = lm['eye_' + ('L' if sd > 0 else 'R')]
        q = pc.P - e['c']
        dx, df, du = q @ F.left, q @ F.fwd, q @ F.up
        d = np.sqrt((dx / 1.7) ** 2 + (df / 1.3) ** 2 + ((du + np.abs(dx) * 0.35) / 0.95) ** 2)
        pc.put(C['accent'], headish * (1 - sstep(e['r'] * 1.35, e['r'] * 1.9, d)))
    pc.put(shade(C['accent'], 1.0), pc.tag('nose'))
    pc.put(shade(C['accent'], 1.2), pc.tag('ear') * 0.9)
    # dark "stockings": tanuki legs and forearms are near-black, the shoulders a dark band
    pc.put(C['accent'], pc.tag('leg', 'foot', 'hand') * 0.92)
    pc.put(C['accent'], pc.tag('arm') * sstep(0.62 * H, 0.45 * H, pc.P[:, 2]) * 0.85)
    pc.put(shade(C['main'], 0.55), pc.tag('shoulder', 'chest') * pc.up(0.2, 0.9) * 0.4)
    # ringed tail: brown and black bands, a dark tip
    if 'tail_pts' in pc.lm:
        t = pc.along(pc.lm['tail_pts'])
        band = sstep(0.55, 0.75, np.cos(t * 2 * math.pi * 3.2 + 0.6)) + sstep(0.82, 0.92, t)
        pc.put(C['accent'], pc.tag('tail') * np.clip(band, 0, 1) * 0.92)
    # the grizzled coat: lighter guard-hair tips over the back
    pc.put(mix(C['main'], C['belly'], 0.5), pc.tag('chest', 'belly', 'pelvis') * np.clip(pc.noise(60 / H, 9, 1), 0, 1) * 0.3)


CREATURES['tanuki_bandit'] = dict(
    shape='upright',
    body=dict(hip=0.29, shoulder=0.61, lean=6, pelvis=(0.13, 0.1, 0.085), belly=(0.165, 0.155, 0.155), belly_z=0.43,
              belly_f=0.045, chest=(0.13, 0.095, 0.1), shoulder_w=0.12, k=0.06),
    legs=dict(x=0.075, r=(0.072, 0.05, 0.036), foot='paw', foot_len=0.1, claws=0.012, calf=1.1),
    arms=dict(len=0.29, r=(0.043, 0.035, 0.03), hand=0.042, hang=18, claws=0.0),
    neck=dict(len=0.03, r=(0.085, 0.08), angle=82),
    head=dict(preset='tanuki', size=0.135, pitch=-2, eyes=dict(r=0.19, iris='#5a3212', lid=0.28, tilt=4),
              ears=dict(len=0.5, u=0.5, x=0.72, out=62, back=18)),
    tail=dict(kind='bushy', len=0.42, r=0.078, droop=28, curl=30, bones=4),
    fur=dict(amount=0.007, freq=26, flow=(0, 0.3, -1)),
    gear=[dict(kind='kasa', r=2.05, h=0.72, tilt=(12, 10), ragged=0.5),
          dict(kind='sash', z=0.425, width=0.055, tails=0.2),
          dict(kind='cape', len=0.27, width=1.15, ragged=0.45, flare=0.3),
          dict(kind='wraps', where=('wrist',), width=0.02)],
    gait=dict(speed=2.2, stride=1.15, duty=0.46, lift=0.15, bob=0.018, run_speed=4.0, sway=0.016),
    weapon=dict(tilt=14),
    colors=dict(cloth='#8a4a2a', cloth2='#5a4030', paws='#2a2420', straw='#dcc080'),
    features=[_tanuki_ruff],
    paint=_tanuki_paint,
)


# ---------------------------------------------------------------------------------------------------- the other beast-folk
# (compact definitions: the upright plan's defaults with each spec's head, gear and gait)
CREATURES['kappa_reaver'] = dict(
    shape='upright', head=dict(preset='kappa'),
    gear=[dict(kind='sash', z=0.44, width=0.05, tails=0.16), dict(kind='wraps', where=('wrist',), width=0.02)],
    gait=dict(speed=2.0, run_speed=4.2), weapon=dict(tilt=12))
CREATURES['gale_tengu'] = dict(
    shape='upright', head=dict(preset='crow'),
    gear=[dict(kind='skirt', len=0.3, flare=0.35), dict(kind='pauldron', side='L'),
          dict(kind='cape', len=0.4, width=1.2, ragged=0.3, flare=0.25), dict(kind='wraps', where=('wrist',), width=0.02)],
    gait=dict(speed=2.4, run_speed=5.0), weapon=dict(tilt=10))
CREATURES['jackal_raider'] = dict(
    shape='upright', head=dict(preset='canine', ears=dict(len=0.9)),
    gear=[dict(kind='headband', tails=0.18), dict(kind='sash', z=0.46, width=0.05, tails=0.22), dict(kind='skirt', len=0.22, flare=0.2),
          dict(kind='wraps', where=('wrist', 'ankle'), width=0.02)],
    gait=dict(speed=2.4, run_speed=5.5), weapon=dict(tilt=16))
CREATURES['reef_sharkkin'] = dict(
    shape='upright', head=dict(preset='shark'),
    gear=[dict(kind='pauldron', side='L'), dict(kind='sash', z=0.45, width=0.06, tails=0.1)],
    gait=dict(speed=2.2, run_speed=4.6), weapon=dict(tilt=8))
CREATURES['thorn_knight'] = dict(
    shape='upright', head=dict(preset='deer'),
    gear=[dict(kind='pauldron', side='L'), dict(kind='pauldron', side='R'), dict(kind='skirt', len=0.3, flare=0.3),
          dict(kind='cape', len=0.5, width=1.25, ragged=0.5, flare=0.3)],
    gait=dict(speed=2.2, run_speed=4.8), weapon=dict(tilt=10))
