"""
Veilspire beast builder CLI (Author: Claude).

    blender -b -P tools/blender/beasts/build.py -- thornback_boar tanuki_bandit     build these ids
    blender -b -P tools/blender/beasts/build.py -- --group g5                        every creature in creatures_g5.py
    blender -b -P tools/blender/beasts/build.py -- --all                             every defined creature
    blender -b -P tools/blender/beasts/build.py -- --sheet [ids...]                  contact sheet of the built previews
    options: --no-preview (GLB only), --list (print the defined ids and their group),
             --out DIR (write the GLBs and previews to DIR instead: trial builds that must not touch the game's files)

Each id is looked up in the group files creatures_g1.py ... creatures_g5.py (their CREATURES dicts), its spec entry in
assets_src/bestiary_spec.json picks the body plan (the definition may override it with plan=...), and the plan module's
build(cid, definition) returns a core.Beast whose finish() writes public/assets/mobs/<id>.glb, checks it and renders
assets_src/previews/beast_<id>.png and beast_<id>_anim.png. A failing creature does not stop the others; the summary at
the end lists every result (grep the log for 'SUMMARY').
"""
import importlib
import json
import os
import sys
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path: sys.path.insert(0, HERE)

import core  # noqa: E402

GROUPS = ('creatures_g1', 'creatures_g2', 'creatures_g3', 'creatures_g4', 'creatures_g5')
PLANS = ('quadruped', 'biped', 'winged', 'ray', 'glider', 'serpent')


def definitions():
    """{id: (group module name, definition dict)} over every group file."""
    out = {}
    for g in GROUPS:
        try:
            mod = importlib.import_module(g)
        except ModuleNotFoundError as e:
            if e.name == g: continue  # that group file does not exist yet
            raise
        for cid, d in getattr(mod, 'CREATURES', {}).items():
            if cid in out: raise ValueError(f'{cid} is defined in both {out[cid][0]} and {g}')
            out[cid] = (g, d)
    return out


def build_one(cid, d, preview=True):
    sp = core.spec(cid)
    plan = d.get('plan') or sp['plan']
    if plan not in PLANS: raise ValueError(f'{cid}: unknown plan {plan}')
    mod = importlib.import_module(plan)
    B = mod.build(cid, {k: v for k, v in d.items() if k != 'plan'})
    return B.finish(preview=preview)


def main(argv):
    preview = '--no-preview' not in argv
    args = [a for a in argv if a != '--no-preview']
    if '--out' in args:
        i = args.index('--out'); core.OUT_DIR = core.PREVIEW_DIR = os.path.abspath(args[i + 1]); del args[i:i + 2]
    defs = definitions()
    if '--list' in args:
        for cid, (g, _) in sorted(defs.items(), key=lambda kv: (kv[1][0], kv[0])): print(f'{g}  {cid}')
        return
    if '--sheet' in args:
        ids = [a for a in args if not a.startswith('--')]
        core.contact_sheet(ids or None)
        return
    ids, skip = [], set()
    if '--all' in args: ids = sorted(defs)
    if '--group' in args:
        i = args.index('--group'); skip.add(i + 1)
        g = args[i + 1] if i + 1 < len(args) else ''
        g = g if g.startswith('creatures_') else 'creatures_' + g
        ids += sorted(c for c, (gg, _) in defs.items() if gg == g)
    ids += [a for i, a in enumerate(args) if not a.startswith('--') and i not in skip]
    ids = list(dict.fromkeys(ids))
    results = {}
    for cid in ids:
        if cid not in defs:
            results[cid] = dict(error='not defined in any creatures_g*.py'); core.log(f'{cid}: not defined'); continue
        t0 = time.time()
        try:
            info = build_one(cid, defs[cid][1], preview)
            results[cid] = dict(tris=info['tris'], bones=info['bones'], mats=len(info['materials']), clips=info['clips'],
                                weapon_R=info['weapon_R'], problems=info['problems'], secs=round(time.time() - t0, 1))
        except Exception as e:
            traceback.print_exc()
            results[cid] = dict(error=f'{type(e).__name__}: {e}')
    for cid, r in results.items(): print('SUMMARY', cid, json.dumps(r), flush=True)


if __name__ == '__main__':
    main(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
