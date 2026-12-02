"""
Beast definitions, group 4 (Author: Claude).

Each entry of CREATURES is the definition handed to the creature's body plan (the plan comes from its spec entry in
assets_src/bestiary_spec.json; see the plan module's docstring for every key, and creatures_g1.py / g3 / g5 for worked
examples). Build with  blender -b -P tools/blender/beasts/build.py -- <id>
"""
import math

import numpy as np

from core import V, crystal, horn, mix, rgb, shade, shell, strands, stud, tube, unit

CREATURES = {}


# ---------------------------------------------------------------------------------------------------- brutes and knuckle-walkers
# (compact definitions: the brute plan's defaults with each spec's head, gear and gait; the knuckle-walking ape preset
# read as a stilt-armed rat, so the apes stand as brutes until they get their own tuning)
CREATURES['akaguma_ronin'] = dict(
    shape='brute', head=dict(preset='bear'),
    gear=[dict(kind='cape', len=0.42, width=1.3, ragged=0.5, flare=0.3), dict(kind='pauldron', side='L'), dict(kind='sash', z=0.42, width=0.06, tails=0.2)],
    gait=dict(speed=1.9, run_speed=4.2), weapon=dict(tilt=6))
CREATURES['ash_oni'] = dict(
    shape='brute', head=dict(preset='oni'),
    gear=[dict(kind='skirt', len=0.2, flare=0.25), dict(kind='wraps', where=('wrist',), width=0.04)],
    gait=dict(speed=1.8, run_speed=4.0), weapon=dict(tilt=4))
CREATURES['rime_ape'] = dict(shape='brute', head=dict(preset='oni'), gear=[dict(kind='wraps', where=('wrist',), width=0.035)],
                             gait=dict(speed=1.8, run_speed=4.2))
CREATURES['brassmane_baboon'] = dict(
    shape='brute', head=dict(preset='canine'),
    gear=[dict(kind='pauldron', side='L'), dict(kind='wraps', where=('wrist',), width=0.03)],
    gait=dict(speed=2.0, run_speed=4.6), weapon=dict(tilt=10))
CREATURES['hoarfrost_colossus'] = dict(
    shape='brute', head=dict(preset='oni'), gear=[dict(kind='pauldron', side='L'), dict(kind='pauldron', side='R')],
    gait=dict(speed=1.6, run_speed=3.6))
