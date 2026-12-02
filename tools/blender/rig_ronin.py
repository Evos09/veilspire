"""
Rigs the high-detail Ronin scan (assets_src/ronin.glb, 1.15M verts, 4K albedo + metal/rough) as the player
character, without touching its mesh or textures:

  1. the shared human skeleton (build_humans.BONES) is refitted to the Ronin's proportions — same bone
     names and axes, so every shared clip (build_humans.add_clips: motion-captured walk / run / sprint retargeted
     to these proportions, dodges, swings, death...) drives it unchanged;
  2. skin weights come from voxel-geodesic distance to each bone (ronin_weights.py) — Blender's bone-heat
     solver fails on the scan's thin tattered cloth;
  3. the hat and the sheathed katana are pinned rigidly to the head / hips so they never bend.

Run:  blender -b -P tools/blender/rig_ronin.py -- public/assets/characters
"""
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
import bpy
from mathutils import Matrix
import lib
import build_humans as H
import mocap

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC = os.path.join(ROOT, 'assets_src', 'ronin.glb')
UP, DOWN, FWD = H.UP, H.DOWN, H.FWD

# joints measured from orthographic front/side renders of the scan (feet at z=0, front = -Y)
BONES = [('hips', (0, -0.03, 0.95), (0, -0.03, 1.07), None, UP), ('spine', (0, -0.03, 1.07), (0, -0.04, 1.27), 'hips', UP),
         ('chest', (0, -0.04, 1.27), (0, -0.06, 1.47), 'spine', UP), ('neck', (0, -0.06, 1.47), (0, -0.09, 1.58), 'chest', UP),
         ('head', (0, -0.09, 1.58), (0, -0.1, 1.86), 'neck', UP), ('back', (0.04, 0.12, 1.44), (-0.2, 0.16, 1.14), 'chest', UP)]
for s, x in (('L', 1), ('R', -1)):
    ex = 0.27 if s == 'L' else 0.3  # the scan's right arm hangs a little wider
    BONES += [(f'shoulder_{s}', (0.05 * x, -0.06, 1.45), (0.18 * x, -0.06, 1.45), 'chest', UP),
              (f'upper_arm_{s}', (0.2 * x, -0.07, 1.45), (ex * x, -0.1, 1.19), f'shoulder_{s}', DOWN),
              (f'forearm_{s}', (ex * x, -0.1, 1.19), ((ex + 0.005) * x, -0.12, 0.93), f'upper_arm_{s}', DOWN),
              (f'hand_{s}', ((ex + 0.005) * x, -0.12, 0.93), ((ex + 0.02) * x, -0.13, 0.78), f'forearm_{s}', DOWN),
              (f'thigh_{s}', (0.1 * x, -0.03, 0.95), (0.22 * x, -0.07, 0.47), 'hips', DOWN),
              (f'shin_{s}', (0.22 * x, -0.07, 0.47), (0.29 * x, -0.03, 0.1), f'thigh_{s}', DOWN),
              (f'foot_{s}', (0.29 * x, -0.03, 0.1), (0.3 * x, -0.17, 0.03), f'shin_{s}', FWD)]
BONES.append(('weapon_R', (-0.31, -0.13, 0.86), (-0.31, -0.37, 0.86), 'hand_R', FWD))
assert sorted(b[0] for b in BONES) == sorted(b[0] for b in H.BONES)

def load():
    lib.reset()
    bpy.ops.import_scene.gltf(filepath=SRC)
    body = next(o for o in bpy.data.objects if o.type == 'MESH')
    bpy.ops.object.select_all(action='DESELECT'); body.select_set(True); bpy.context.view_layer.objects.active = body
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    for o in [o for o in bpy.data.objects if o.type == 'EMPTY']: bpy.data.objects.remove(o)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    body.data.transform(Matrix.Translation((0, 0, -min(v.co.z for v in body.data.vertices))))  # feet on the ground
    body.name = body.data.name = 'Body'
    return body

def skin(body, rig, dense=False):
    """Voxel-geodesic weights from ronin_weights.py (system Python with scipy), written as vertex groups. dense: a
    decimated mesh (build_wayfarer.py), whose triangles span several voxels and are sampled across."""
    import numpy as np, subprocess, tempfile
    me = body.data; me.calc_loop_triangles()
    V = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', V)
    T = np.empty(len(me.loop_triangles) * 3, np.int32); me.loop_triangles.foreach_get('vertices', T)
    bones = [b for b in rig.data.bones if b.name not in ('back', 'weapon_R')]
    tmp = tempfile.mkdtemp(); dump, out = os.path.join(tmp, 'dump.npz'), os.path.join(tmp, 'w.npz')
    np.savez(dump, verts=V.reshape(-1, 3), tris=T.reshape(-1, 3), bone_names=np.array([b.name for b in bones]),
             heads=np.array([b.head_local[:] for b in bones]), tails=np.array([b.tail_local[:] for b in bones]), **({'dense': np.array(1)} if dense else {}))
    subprocess.run(['python', os.path.join(os.path.dirname(__file__), 'ronin_weights.py'), dump, out], check=True)
    R = np.load(out); J, W = R['joints'], np.round(R['weights'] * 200).astype(np.int32)
    groups = [body.vertex_groups.new(name=b.name) for b in bones]
    for bi, g in enumerate(groups):  # batch by (bone, quantized weight): a few thousand calls instead of millions
        rows, slot = np.nonzero(J == bi); q = W[rows, slot]; keep = q > 0; rows, q = rows[keep], q[keep]
        order = np.argsort(q); rows, q = rows[order], q[order]
        cuts = np.flatnonzero(np.diff(q)) + 1
        for r, qq in zip(np.split(rows, cuts), q[np.r_[0, cuts]] if len(q) else []):
            g.add(r.tolist(), qq / 200, 'REPLACE')
    for n in ('back', 'weapon_R'): rig.data.bones[n].use_deform = False

def pin(body, rig):
    """Rigid parts: the kasa (everything above the brim line, plus the brim around the head) and the katana."""
    hat, sword = [], []
    for v in body.data.vertices:
        c = v.co; r = (c.x ** 2 + (c.y + 0.1) ** 2) ** 0.5
        if c.z > 1.78 or (c.z > 1.64 and r > 0.16): hat.append(v.index)
        elif -0.12 < c.x < 0.24 and c.y < -0.26 and 1.1 < c.z < 1.45: sword.append(v.index)
    for g in body.vertex_groups: g.remove(hat); g.remove(sword)
    body.vertex_groups['head'].add(hat, 1.0, 'REPLACE'); body.vertex_groups['hips'].add(sword, 1.0, 'REPLACE')
    print('PINNED hat', len(hat), 'sword', len(sword))
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
    missing = [v for v in body.data.vertices if not v.groups]
    print('BODY unweighted verts', len(missing))
    rest = {b.name: (b.head_local, b.tail_local) for b in rig.data.bones if b.use_deform}
    def seg(p, a, b):
        ab = b - a; t = max(0, min(1, (p - a).dot(ab) / ab.length_squared)); return (a + ab * t - p).length
    for v in missing:  # anything the proxy missed follows its nearest bone
        body.vertex_groups[min(rest, key=lambda n: seg(v.co, *rest[n]))].add([v.index], 1.0, 'REPLACE')

def main():
    OUT = os.path.abspath(lib.out_dir(os.path.join(ROOT, 'public', 'assets', 'characters')))
    body = load()
    rig = lib.armature(BONES, 'Wanderer')
    skin(body, rig)
    pin(body, rig)
    body.parent = rig; body.modifiers.new('Armature', 'ARMATURE').object = rig
    # the scan stands wide-legged (thighs splayed ~14 degrees): moving, the feet come in 9 degrees under the body
    speeds = H.add_clips(rig, adduct=9)
    print('GROUND SPEED ronin: %s m/s' % ', '.join(f'{k} {v:.2f}' for k, v in speeds.items()))
    PREV = os.path.join(ROOT, 'assets_src', 'previews')
    mocap.strip(rig, ['Walk', 'Run', 'Sprint', 'Roll', 'Backflip'], os.path.join(PREV, 'ronin_moves.png'), clay=True)
    mocap.strip(rig, ['SidestepL', 'SidestepR'], os.path.join(PREV, 'ronin_sidesteps.png'), view='front', clay=True)
    for clip, f in (('Idle', 15), ('Walk', 0), ('Run', 0), ('Jump', 0), ('Hurt', 3), ('Death', 40), ('Guard', 0), ('Talk', 12),
                    ('SlashL', 7), ('SlashL', 16), ('Overhead', 10), ('Overhead', 18), ('Thrust', 15), ('Dash', 19), ('SlashR2H', 16), ('Spin2H', 20)):
        rig.animation_data.action = bpy.data.actions[clip]; bpy.context.scene.frame_set(f)
        lib.preview(os.path.join(PREV, f'ronin_{clip}_{f}.png'), res=(360, 360), elev=10, azim=30)
    rig.animation_data.action = bpy.data.actions['Idle']; bpy.context.scene.frame_set(0); lib.rest(rig)
    lib.export(os.path.join(OUT, 'ronin.glb'), export_normals=False)  # the scan has no normals; keep it vertex-for-vertex
    print('DONE ronin')

if __name__ == '__main__':
    main()
