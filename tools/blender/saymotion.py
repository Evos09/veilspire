"""
Retargets SayMotion (DeepMotion) text-to-motion clips onto the Veilspire human skeleton.

Drop exported GLBs in assets_src/saymotion/<Clip>.glb (Clip = a game clip name: Idle, Walk, SlashR2H, ...);
rig_ronin.py calls apply(rig) after the procedural clips are built, and every clip found here replaces the
procedural one of the same name. The prompts used are in assets_src/animation_prompts.md.

Method: SayMotion's skeleton is Mixamo-style in a T-pose, ours is an A-pose with different bone rolls. For each
mapped bone we find the rotation that turns our rest bone onto the source rest bone's direction (a "T-pose" of
our rig); every frame our bone then gets the source bone's world-space rotation change from its rest on top of
that. Hip height changes are scaled by leg length; horizontal root motion is removed for loops (the game moves
the character) and halved for attacks. Standing-still lead-in / tail frames are trimmed from one-shot clips so
the game can time-map them onto its swing window.
"""
import os, glob
import bpy
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC_DIR = os.path.join(ROOT, 'assets_src', 'saymotion')
MAP = {'hips': 'Hips', 'spine': 'Spine', 'chest': 'Spine2', 'neck': 'Neck', 'head': 'Head'}
for s, S in (('L', 'Left'), ('R', 'Right')):
    MAP.update({f'shoulder_{s}': f'{S}Shoulder', f'upper_arm_{s}': f'{S}Arm', f'forearm_{s}': f'{S}ForeArm', f'hand_{s}': f'{S}Hand',
                f'thigh_{s}': f'{S}UpLeg', f'shin_{s}': f'{S}Leg', f'foot_{s}': f'{S}Foot'})
LOOPS = {'Idle', 'Walk', 'Run', 'Guard', 'Talk'}  # whole clip, no horizontal root motion

def world_rest(arm, name): return arm.matrix_world @ arm.data.bones[name].matrix_local
def world_pose(arm, name): return arm.matrix_world @ arm.pose.bones[name].matrix

def active_range(arm, f0, f1):
    """First/last frame where the body is clearly moving (trims standing still before/after the action)."""
    names = ['Spine2', 'RightHand', 'LeftHand', 'Head', 'RightFoot', 'LeftFoot']
    prev, energy = None, []
    for f in range(f0, f1 + 1):
        bpy.context.scene.frame_set(f)
        cur = [world_pose(arm, n).translation.copy() for n in names]
        energy.append(0 if prev is None else sum((a - b).length for a, b in zip(cur, prev)))
        prev = cur
    peak = max(energy) or 1
    on = [i for i, e in enumerate(energy) if e > 0.12 * peak]
    if not on: return f0, f1
    return f0 + max(0, on[0] - 3), f0 + min(len(energy) - 1, on[-1] + 4)

# attack clips: seconds of motion kept around the fastest moment of the sword hand, and where that moment
# lands in the clip (matches the strike window of MOVES in src/player/Weapons.js)
STRIKE = {'SlashR': (0.9, 0.42), 'SlashL': (0.9, 0.42), 'Overhead': (1.0, 0.48), 'Thrust': (0.9, 0.4), 'Spin': (1.3, 0.47)}
STRIKE.update({k + '2H': (w * 1.15, a) for k, (w, a) in STRIKE.items()})

def strike_range(arm, f0, f1, clip):
    fps = bpy.context.scene.render.fps
    prev, speed = None, []
    for f in range(f0, f1 + 1):
        bpy.context.scene.frame_set(f)
        cur = world_pose(arm, 'RightHand').translation.copy()
        speed.append(0 if prev is None else (cur - prev).length); prev = cur
    sm = [sum(speed[max(0, i - 2):i + 3]) for i in range(len(speed))]  # smoothed
    peak = f0 + max(range(len(sm)), key=sm.__getitem__)
    w, at = STRIKE[clip]; n = round(w * fps)
    a0 = max(f0, min(f1 - n, peak - round(n * at)))
    return a0, min(f1, a0 + n)

def retarget(rig, path, clip):
    before, acts_before = set(bpy.data.objects), set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    src = next(o for o in new if o.type == 'ARMATURE')
    act = src.animation_data.action
    f0, f1 = (int(round(v)) for v in act.frame_range)
    sc = bpy.context.scene
    # rest directions of both skeletons, and the rotation that lays each of our bones onto the source's
    R = rig.matrix_world; Ri = R.inverted().to_3x3()
    s_rest = {t: world_rest(src, s) for t, s in MAP.items()}
    # standing hip height from the clip's first frame (the rest pose floats with the feet below the origin)
    sc.frame_set(f0)
    stand = world_pose(src, 'Hips').translation.z
    toes = min(world_pose(src, n).translation.z for n in ('LeftToeBase', 'RightToeBase'))
    scale = rig.data.bones['hips'].head_local.z / max(stand - toes, 1e-3)
    align = {}
    for n, s in MAP.items():
        b, sb = rig.data.bones[n], src.data.bones[s]
        dt = (R.to_3x3() @ (b.tail_local - b.head_local)).normalized()
        ds = (src.matrix_world.to_3x3() @ (sb.tail_local - sb.head_local)).normalized()
        align[n] = dt.rotation_difference(ds).to_matrix() @ (R @ b.matrix_local).to_3x3()
    one_shot = clip not in LOOPS
    a0, a1 = strike_range(src, f0, f1, clip) if clip in STRIKE else active_range(src, f0, f1) if one_shot else (f0, f1)
    if clip == 'Death': a1 = f1  # keep lying still at the end
    sc.frame_set(a0); base = world_pose(src, 'Hips').translation.copy()
    base.z = stand  # vertical offsets are measured from standing height

    out = bpy.data.actions.get(clip)
    if out: bpy.data.actions.remove(out)
    out = bpy.data.actions.new(clip); out.use_fake_user = True
    rig.animation_data.action = out
    order = [b.name for b in rig.data.bones]  # Blender lists parents before children
    for i, f in enumerate(range(a0, a1 + 1)):
        sc.frame_set(f)
        pose = {}
        for n in order:
            bone, pb = rig.data.bones[n], rig.pose.bones[n]
            rel = bone.parent.matrix_local.inverted() @ bone.matrix_local if bone.parent else None
            default = pose[bone.parent.name] @ rel if bone.parent else bone.matrix_local.copy()
            if n in MAP:
                wr = world_pose(src, MAP[n]).to_3x3() @ s_rest[n].to_3x3().inverted() @ align[n]
                m = (Ri @ wr).to_4x4(); m.translation = default.translation
                if n == 'hips':
                    d = (world_pose(src, 'Hips').translation - base) * scale
                    d.x, d.y = ((d.x * 0.5, d.y * 0.5) if one_shot and clip != 'Death' else (0, 0))
                    m.translation = bone.matrix_local.translation + Ri @ d
                pose[n] = m
            else:
                pose[n] = default
            pb.matrix_basis = (rel.inverted() @ pose[bone.parent.name].inverted() @ pose[n]) if bone.parent else bone.matrix_local.inverted() @ pose[n]
            pb.keyframe_insert('rotation_quaternion' if pb.rotation_mode == 'QUATERNION' else 'rotation_euler', frame=i)
            pb.keyframe_insert('location', frame=i)
    src.animation_data.action = None
    for a in set(bpy.data.actions) - acts_before - {out}: bpy.data.actions.remove(a)
    for o in new: bpy.data.objects.remove(o, do_unlink=True)
    print(f'SAYMOTION {clip}: frames {a0}-{a1} of {f0}-{f1} ({a1 - a0 + 1} frames), hip height {stand - toes:.2f} -> scale {scale:.2f}')

def apply(rig):
    names = []
    for p in sorted(glob.glob(os.path.join(SRC_DIR, '*.glb'))):
        clip = os.path.splitext(os.path.basename(p))[0]; retarget(rig, p, clip); names.append(clip)
    return names
