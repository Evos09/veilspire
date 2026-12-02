"""
Motion-captured locomotion for the Veilspire human skeleton (build_humans.BONES): Walk, Run and Sprint loops.

Author: Claude

Source: the CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu - "free for use in research and commercial
projects worldwide"), in B. Hahne's MotionBuilder-friendly BVH conversion, where frame 1 of every take is a T-pose.
The takes used are in assets_src/mocap/ (README.md there has their URLs); CLIPS below says what each becomes.
build_humans.add_clips() calls apply(rig) after the procedural clips are built, so every character gets these.

Method, per clip:
  1. Gait events come from the take's own world data (120 fps): a foot is planted while it is low and barely moving.
  2. Retarget: each mapped segment's world rotation since the T-pose is applied to our bone laid onto the source's
     T-pose (limbs aimed along the source segment, torso and head upright in both, feet flat in both), so the rigs'
     rest poses and proportions (the Ronin's A-pose and wide stance) don't matter.
  3. Loops are one stride, right heel strike to right heel strike (so the game can blend Walk / Run / Sprint in step),
     turned to travel along -Y and resampled to 30 fps. The average travel is removed (the game moves the character)
     but the surge and sway within the stride are kept, and the small mismatch between the first and last pose is
     spread over the stride so the loop is seamless.
  4. Feet: in each stance the foot's contact point (heel, then ball of the foot) is pinned by two-bone IK to a track
     moving backwards at exactly the clip's ground speed. The game plays each clip at speed / ground speed, so a
     planted foot never slides, whatever the rig's leg proportions. Between stances the foot clears the ground by at
     least CLEAR, so a heel that the new proportions bring down early hovers instead of skidding.

Sprint: no take in the CMU set is a flat-out sprint (the capture volume is a few metres long), so it is the Run take
reshaped the way sprinting differs from running - shorter ground contact and longer flight, higher knee drive and
heel recovery, a bigger arm pump with the elbows locked near 90 degrees, more forward lean - then re-pinned.
"""
import os, math
import bpy
from mathutils import Matrix, Vector, Quaternion

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC_DIR = os.path.join(ROOT, 'assets_src', 'mocap')
SRC_FPS, FPS = 120, 30
CLEAR = 0.012  # m: lowest a swinging foot's heel or ball passes over the ground (a real walk clears it by 1-2 cm)

# our bone -> CMU (MotionBuilder naming) segment whose world rotation drives it
MAP = {'hips': 'Hips', 'spine': 'LowerBack', 'chest': 'Spine', 'neck': 'Neck1', 'head': 'Head'}
AIM = {}  # limb bone -> the source joint its segment points at (to lay our rest bone onto the T-pose)
for s, S in (('L', 'Left'), ('R', 'Right')):
    MAP.update({f'shoulder_{s}': f'{S}Shoulder', f'upper_arm_{s}': f'{S}Arm', f'forearm_{s}': f'{S}ForeArm', f'hand_{s}': f'{S}Hand',
                f'thigh_{s}': f'{S}UpLeg', f'shin_{s}': f'{S}Leg', f'foot_{s}': f'{S}Foot'})
    AIM.update({f'shoulder_{s}': f'{S}Arm', f'upper_arm_{s}': f'{S}ForeArm', f'forearm_{s}': f'{S}Hand', f'hand_{s}': f'{S}HandIndex1',
                f'thigh_{s}': f'{S}Leg', f'shin_{s}': f'{S}Foot'})
TORSO = ('hips', 'spine', 'chest', 'neck', 'head')  # upright in the T-pose and in our rest pose: no re-aiming

# game clip: (take, options). 'stride' picks which right-foot stride of the take (default: the middle one).
CLIPS = {'Walk': ('35_01.bvh', {}),
         'Run': ('09_01.bvh', {'contact': 0.8, 'flight': 1.15}),  # the take is a 3.5 m/s run; the game runs at 5
         'Sprint': ('09_01.bvh', {'contact': 0.5, 'flight': 1.3, 'style': 'SPRINT'})}

# ------------------------------------------------------------------ source take
class Source:
    """A BVH take: world matrices of every joint at any (fractional) frame, and when each foot is planted."""
    def __init__(self, path):
        before = set(bpy.data.objects)
        bpy.ops.import_anim.bvh(filepath=path, frame_start=1, use_fps_scale=False, update_scene_fps=False, update_scene_duration=False)
        self.arm = next(o for o in bpy.data.objects if o not in before and o.type == 'ARMATURE')
        f0, f1 = (int(v) for v in self.arm.animation_data.action.frame_range)
        sc, W = bpy.context.scene, self.arm.matrix_world
        self.frames = []
        for f in range(f0, f1 + 1):
            sc.frame_set(f)
            self.frames.append({b.name: (W @ b.matrix).copy() for b in self.arm.pose.bones})
        self.T = self.frames[0]  # the T-pose; motion is frames 1..
        self.leg = sum((self.T[f'{S}UpLeg'].translation - self.T[f'{S}Foot'].translation).length for S in ('Left', 'Right')) / 2
        self.planted = {s: self._planted(S) for s, S in (('L', 'Left'), ('R', 'Right'))}

    def remove(self):
        act = self.arm.animation_data.action
        bpy.data.objects.remove(self.arm, do_unlink=True)
        if act and not act.users: bpy.data.actions.remove(act)

    def at(self, f):
        """World matrices at fractional frame f (positions lerped, rotations slerped between captured frames)."""
        i = min(max(1, int(math.floor(f))), len(self.frames) - 2); t = f - i
        a, b = self.frames[i], self.frames[i + 1]
        out = {}
        for n, m in a.items():
            q = m.to_quaternion().slerp(b[n].to_quaternion(), t)
            o = q.to_matrix().to_4x4(); o.translation = m.translation.lerp(b[n].translation, t); out[n] = o
        return out

    def _planted(self, S):
        """Per frame: the foot is on the ground (ankle or ball low and slower than a quarter of the body's speed)."""
        F = self.frames
        hips = [f['Hips'].translation for f in F[1:]]
        body = (hips[-1] - hips[0]).xy.length / max(1, len(hips) - 1) * SRC_FPS
        slow = max(0.25 * body, 0.15 * self.leg)
        def down(joint):
            P = [f[S + joint].translation for f in F]
            floor = sorted(p.z for p in P[1:])[len(P) // 20]
            return [False] + [(P[max(1, i - 1)] - P[min(len(P) - 1, i + 1)]).xy.length * SRC_FPS / 2 < slow and P[i].z < floor + 0.06 * self.leg
                              for i in range(1, len(P))]
        out = [a or b for a, b in zip(down('Foot'), down('ToeBase'))]  # heel down, or rolled onto the ball
        for i in range(2, len(out) - 1):  # close one-frame gaps
            if out[i - 1] and out[i + 1]: out[i] = True
        return out

    def strides(self):
        """(start, end) frames of each full stride: right heel strike to the next right heel strike."""
        p = self.planted['R']
        hs = [i for i in range(2, len(p)) if p[i] and not p[i - 1] and not any(p[max(1, i - 6):i])]
        return list(zip(hs, hs[1:]))

# ------------------------------------------------------------------ target rig
class Target:
    """Rest data of one of our rigs, and forward kinematics from per-bone armature-space rotations."""
    def __init__(self, rig):
        self.rig = rig
        B = rig.data.bones
        self.order = [b.name for b in B]  # Blender lists parents before children
        self.parent = {b.name: b.parent.name if b.parent else None for b in B}
        self.rest = {b.name: b.matrix_local.copy() for b in B}
        self.rel = {n: self.rest[p].inverted() @ self.rest[n] for n, p in self.parent.items() if p}
        self.leg = sum((B[f'thigh_{s}'].head_local - B[f'foot_{s}'].head_local).length for s in 'LR') / 2
        # contact points of each foot in the foot bone's frame: heel under the ankle, ball 3/4 of the way to the toe
        self.contact = {}
        for s in 'LR':
            f = B[f'foot_{s}']; h, t = f.head_local, f.tail_local
            inv = f.matrix_local.inverted()
            self.contact[s] = {'heel': inv @ Vector((h.x, h.y + 0.04, 0.0)), 'ball': inv @ Vector((h.x + (t.x - h.x) * 0.75, h.y + (t.y - h.y) * 0.75, 0.0))}

    def fk(self, rot, hips):
        """rot: {bone: 3x3 armature-space rotation}, hips: root position -> {bone: 4x4 armature-space pose matrix}."""
        pose = {}
        for n in self.order:
            p = self.parent[n]
            m = pose[p] @ self.rel[n] if p else self.rest[n].copy()
            if n in rot:
                t = hips if p is None else m.translation
                m = rot[n].to_4x4(); m.translation = t
            pose[n] = m
        return pose

    def local(self, rot):
        """World rotations -> each mapped bone's rotation relative to its parent's (the pose-bone basis)."""
        out = {}
        for n in self.order:
            if n not in rot: continue
            p = self.parent[n]
            out[n] = (self.rel[n].to_3x3().inverted() @ rot[p].inverted() @ rot[n]) if p else self.rest[n].to_3x3().inverted() @ rot[n]
        return out

    def world(self, loc):
        out = {}
        for n in self.order:
            if n not in loc: continue
            p = self.parent[n]
            out[n] = (out[p] @ self.rel[n].to_3x3() @ loc[n]) if p else self.rest[n].to_3x3() @ loc[n]
        return out

    def points(self, pose, s):
        m = pose[f'foot_{s}']
        return {k: m @ v for k, v in self.contact[s].items()}

    def key(self, name, poses):
        """Keys every bone on every frame (0..len-1) into a new action called name (replacing any old one)."""
        old = bpy.data.actions.get(name)
        if old: bpy.data.actions.remove(old)
        act = bpy.data.actions.new(name); act.use_fake_user = True
        self.rig.animation_data.action = act
        prev = {}
        for i, pose in enumerate(poses):
            for n in self.order:
                pb, p = self.rig.pose.bones[n], self.parent[n]
                basis = (self.rel[n].inverted() @ pose[p].inverted() @ pose[n]) if p else self.rest[n].inverted() @ pose[n]
                loc, q, _ = basis.decompose()
                pb.location = loc
                pb.rotation_euler = q.to_euler('XYZ', prev[n]) if n in prev else q.to_euler('XYZ')  # no 360-degree flips between keys
                prev[n] = pb.rotation_euler.copy()
                pb.keyframe_insert('rotation_euler', frame=i); pb.keyframe_insert('location', frame=i)
        return act

# ------------------------------------------------------------------ retarget
def _align(tg, src, splay):
    """Our rest bone laid onto the source T-pose, per mapped bone (armature space)."""
    align = {}
    for n, s in MAP.items():
        rest = tg.rest[n].to_3x3()
        b = tg.rig.data.bones[n]
        q = Quaternion()
        if n.startswith('foot'):  # feet: flat in both; only turn to the source's toe-out
            dt = (b.tail_local - b.head_local); ds = src.T[f"{s[:-4]}ToeBase"].translation - src.T[s].translation
            dt.z = ds.z = 0; q = dt.rotation_difference(ds)
        elif n not in TORSO:
            dt = (b.tail_local - b.head_local).normalized(); ds = (src.T[AIM[n]].translation - src.T[s].translation).normalized()
            if n.startswith('thigh') and splay:  # keep some of a wide-legged rig's own stance
                ds = Matrix.Rotation(math.radians(-splay if n.endswith('L') else splay), 3, 'Y') @ ds
            q = dt.rotation_difference(ds)
        align[n] = src.T[s].to_3x3().inverted() @ q.to_matrix() @ rest
    return align

def _heading(v):
    """Rotation about Z turning horizontal direction v onto -Y (our characters face -Y)."""
    return Matrix.Rotation(-math.atan2(v.x, -v.y), 3, 'Z')

def _rotations(src, f, align, H):
    S = src.at(f)
    return {n: H @ S[s].to_3x3() @ align[n] for n, s in MAP.items()}, S['Hips'].translation.copy()

def _slerp_m(m, t):
    return Quaternion().slerp(m.to_quaternion(), t).to_matrix()

def _ik(tg, rot, pose, s, target):
    """Two-bone IK: turn thigh and shin so the ankle reaches target, the knee staying in its current plane (or
    bending forwards, where the knee faces, when the leg is straight). The foot keeps its own rotation."""
    th, sh, ft = pose[f'thigh_{s}'].translation, pose[f'shin_{s}'].translation, pose[f'foot_{s}'].translation
    l1, l2 = (sh - th).length, (ft - sh).length
    d = target - th; dist = min(max(d.length, abs(l1 - l2) + 1e-4), (l1 + l2) * 0.9995); u = d.normalized()
    a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist); h = math.sqrt(max(0.0, l1 * l1 - a * a))
    w = (sh - th) - u * (sh - th).dot(u)
    fwd = rot[f'thigh_{s}'] @ Vector((0, 0, -1)); fwd -= u * fwd.dot(u)  # the way the knee faces (thigh's -Z)
    if w.length < 0.02 or w.dot(fwd) <= 0: w = fwd  # knee (nearly) straight or pointing backwards: bend it forwards
    if w.length < 1e-6: w = Vector((0, -1, 0))
    knee = th + u * a + w.normalized() * h; ankle = th + u * dist
    rot[f'thigh_{s}'] = (sh - th).rotation_difference(knee - th).to_matrix() @ rot[f'thigh_{s}']
    rot[f'shin_{s}'] = (ft - sh).rotation_difference(ankle - knee).to_matrix() @ rot[f'shin_{s}']

def _pin(tg, frames, stance, speed, ramp=3):
    """frames: [(rot, hips)] of a loop (cyclic). In each stance the lowest contact point of the foot (heel, then
    ball) follows a ground track moving +Y (backwards) at speed; the correction eases in and out over ramp frames."""
    n = len(frames)
    poses = [tg.fk(r, h) for r, h in frames]
    for s in 'LR':
        st = stance[s]
        if all(st) or not any(st): continue
        start = next(i for i in range(n) if st[i] and not st[i - 1])
        # walk the loop from a stance start, collecting stances as runs of unwrapped frame indices
        runs, cur = [], None
        for k in range(n):
            i = (start + k) % n
            if st[i]:
                if cur is None: cur = []; runs.append(cur)
                cur.append(start + k)
            else: cur = None
        corr = {}
        for run in runs:
            pts = [tg.points(poses[j % n], s) for j in run]
            flat = min(range(len(run)), key=lambda k: abs(pts[k]['heel'].z - pts[k]['ball'].z) + 0.3 * (pts[k]['heel'].z + pts[k]['ball'].z))
            anchor = {c: pts[flat][c] - Vector((0, speed * run[flat] / FPS, 0)) for c in ('heel', 'ball')}
            for k, j in enumerate(run):
                c = 'heel' if pts[k]['heel'].z <= pts[k]['ball'].z else 'ball'
                want = anchor[c] + Vector((0, speed * j / FPS, 0)); want.z = 0.0
                corr[j % n] = want - pts[k][c]
            for j0, step in ((run[0], -1), (run[-1], 1)):  # ease in before the strike, out after the lift
                for k in range(1, ramp + 1):
                    j = (j0 + step * k) % n
                    if st[j] or j in corr: break
                    corr[j] = corr[j0 % n] * (1 - k / (ramp + 1))
        for i, c in corr.items():
            rot, hips = frames[i]
            _ik(tg, rot, poses[i], s, poses[i][f'foot_{s}'].translation + c)
            poses[i] = tg.fk(rot, hips)
    # A swinging foot clears the ground. On a rig whose legs are long for its hip height the retargeted heel reaches the
    # ground a few frames before the take's heel strike, still swinging forward: pressed flat onto the ground it would skid
    # there, so it hovers at CLEAR instead (half that on the frames next to a stance, so strike and toe-off stay smooth).
    for s in 'LR':
        st = stance[s]
        if not any(st): continue
        for i, (rot, hips) in enumerate(frames):
            gap = 0 if st[i] else min(k for k in range(1, n) if st[(i + k) % n] or st[(i - k) % n])
            floor = CLEAR * min(1.0, gap / 2)
            low = min(p.z for p in tg.points(poses[i], s).values())
            if low < floor:
                _ik(tg, rot, poses[i], s, poses[i][f'foot_{s}'].translation + Vector((0, 0, floor - low)))
                poses[i] = tg.fk(rot, hips)
    return poses

def _slip(tg, poses, stance, speed):
    """Mean speed (m/s) at which planted contact points drift off their ground track - 0 is perfectly planted."""
    n, err, cnt = len(poses), 0.0, 0
    for s in 'LR':
        for i in range(n):
            j = (i + 1) % n
            if not (stance[s][i] and stance[s][j]): continue
            a, b = tg.points(poses[i], s), tg.points(poses[j], s)
            c = 'heel' if a['heel'].z <= a['ball'].z else 'ball'
            v = (b[c] - a[c]) * FPS - Vector((0, speed, 0)); v.z = 0
            err += v.length; cnt += 1
    return err / max(1, cnt)

def _ground_speed(tg, poses, stance):
    """How fast the retargeted legs sweep a planted foot backwards (m/s): the speed the loop is pinned to."""
    n, vs = len(poses), []
    for s in 'LR':
        for i in range(n):
            j = (i + 1) % n
            if stance[s][i] and stance[s][j]:
                a, b = tg.points(poses[i], s), tg.points(poses[j], s)
                c = 'heel' if a['heel'].z <= a['ball'].z else 'ball'
                vs.append((b[c].y - a[c].y) * FPS)
    vs.sort()
    return vs[len(vs) // 2] if vs else 0.0

def loop(rig, path, name, splay=0.0, stride=None, contact=1.0, flight=1.0, style=None):
    """Retargets one stride of a take as a seamless in-place loop called name; returns its ground speed (m/s).
    contact / flight scale the time spent with a foot on the ground / in the air (see _warp); style reshapes the
    motion (see SPRINT)."""
    tg, src = Target(rig), Source(path)
    try:
        strides = src.strides()
        a, b = strides[len(strides) // 2 if stride is None else stride]
        align = _align(tg, src, splay)
        travel = (src.frames[b]['Hips'].translation - src.frames[a]['Hips'].translation)
        H = _heading(travel.xy.to_3d())
        scale = tg.leg / src.leg
        warp = _warp(src, a, b, contact, flight)
        n = len(warp) - 1
        samples = [_rotations(src, f, align, H) for f in warp]
        # seamless: spread the difference between the last and the first pose over the stride
        r0, rn = samples[0][0], samples[-1][0]
        fix = {k: rn[k] @ r0[k].inverted() for k in r0}
        hips_rest = tg.rest['hips'].translation
        z0, zn = samples[0][1].z, samples[-1][1].z
        frames = []
        for i, (rot, p) in enumerate(samples[:-1]):
            t, u = i / n, (warp[i] - a) / (b - a)  # (u: how far through the take's stride this frame is)
            rot = {k: _slerp_m(fix[k], t).inverted() @ m for k, m in rot.items()}
            d = H @ (p - samples[0][1]) - H @ travel * u  # within-stride surge and sway, average travel removed
            d.z = p.z - z0 - (zn - z0) * u
            frames.append((rot, hips_rest + d * scale))
        stance = {s: [src.planted[s][min(len(src.planted[s]) - 1, round(f))] for f in warp[:-1]] for s in 'LR'}
        if style: frames = _style(tg, frames, stance, globals()[style])
        # hips height: the lowest planted contact point sits on the ground (z = 0) on average
        poses = [tg.fk(r, h) for r, h in frames]
        lows = [min(p.z for s in 'LR' for p in tg.points(pose, s).values()) for pose, i in zip(poses, range(n)) if stance['L'][i] or stance['R'][i]]
        lift = -sum(lows) / max(1, len(lows))
        frames = [(r, h + Vector((0, 0, lift))) for r, h in frames]
        poses = [tg.fk(r, h) for r, h in frames]
        speed = _ground_speed(tg, poses, stance)
        before = _slip(tg, poses, stance, speed)
        poses = _pin(tg, frames, stance, speed)
        after = _slip(tg, poses, stance, speed)
        tg.key(name, poses + [poses[0]])
        print(f'MOCAP {name}: {os.path.basename(path)} frames {a}-{b} -> {n} @30fps, ground speed {speed:.2f} m/s '
              f'(take {travel.xy.length * scale / ((b - a) / SRC_FPS):.2f}), foot slip {before:.3f} -> {after:.3f} m/s, stance L {sum(stance["L"])} R {sum(stance["R"])}')
        return speed
    finally:
        src.remove()

def _warp(src, a, b, contact, flight):
    """Source frame for each 30 fps output frame of the stride a..b. Faster running shortens ground contact and
    lengthens flight at nearly the same leg sweep, so time with a foot planted is scaled by contact and airborne
    time by flight: the same sweep then covers ground faster (ground speed ~ sweep / contact time)."""
    w = [contact if (src.planted['L'][i] or src.planted['R'][i]) else flight for i in range(a, b)]  # output time per source frame
    cum = [0.0]
    for x in w: cum.append(cum[-1] + x)
    n = max(8, round(cum[-1] * FPS / SRC_FPS))
    out, j = [], 0
    for i in range(n + 1):
        t = cum[-1] * i / n
        while j < len(w) - 1 and cum[j + 1] < t: j += 1
        out.append(a + j + min(1.0, max(0.0, (t - cum[j]) / w[j])))
    return out

# ------------------------------------------------------------------ sprint
# Sprinting vs running: the trunk leans further forward (the head stays level), the swing leg's knee drives higher
# and its heel recovers tight under the buttock, the arms pump harder with the elbows held near 90 degrees.
# Legs change only while they swing, so the ground contacts - and the feet pinned to them - stay the take's own.
# (the game also pitches the whole body forward a little with speed - Player.finishUpdate - so the lean here is modest)
SPRINT = {'lean': {'hips': 4, 'spine': 6, 'chest': 2, 'neck': -5, 'head': -7},  # degrees forward (+X) per bone
          'knee_drive': 24, 'heel_kick': 34,  # extra thigh flexion / knee flexion at their peaks in the swing, degrees
          'arm_pump': 1.6, 'elbow': -28, 'elbow_swing': 0.6}  # upper-arm swing x, elbow bend added, elbow swing x

def _swing(stance):
    """Per frame: how far through its swing the foot is (0..1), or None while planted (the loop is cyclic)."""
    n, out = len(stance), [None] * len(stance)
    if all(stance) or not any(stance): return out
    for i in range(n):
        if stance[i]: continue
        j0 = i
        while not stance[(j0 - 1) % n]: j0 -= 1
        j1 = i
        while not stance[(j1 + 1) % n]: j1 += 1
        out[i] = (i - j0 + 1) / (j1 - j0 + 2)
    return out

def _style(tg, frames, stance, S):
    locs = [tg.local(r) for r, _ in frames]
    def X(m, deg): e = m.to_euler('XYZ'); e.x += math.radians(deg); return e.to_matrix()
    for loc in locs:
        for bone, deg in S['lean'].items(): loc[bone] = X(loc[bone], deg)
    for arm, fore in (('upper_arm_L', 'forearm_L'), ('upper_arm_R', 'forearm_R')):
        for bone, amp, bias in ((arm, S['arm_pump'], 0), (fore, S['elbow_swing'], S['elbow'])):
            eul = [loc[bone].to_euler('XYZ') for loc in locs]; mx = sum(e.x for e in eul) / len(eul)
            for loc, e in zip(locs, eul): e.x = mx + (e.x - mx) * amp + math.radians(bias); loc[bone] = e.to_matrix()
    swing = {s: _swing(stance[s]) for s in 'LR'}
    out = []
    for i, (loc, (rot, h)) in enumerate(zip(locs, frames)):
        w = tg.world(loc)
        for s in 'LR':  # legs keep their world rotations (the lean must not swing them), plus the swing-phase drive
            for b in ('thigh', 'shin', 'foot'): w[f'{b}_{s}'] = rot[f'{b}_{s}']
            u = swing[s][i]
            if u is None: continue
            drive = -S['knee_drive'] * math.sin(math.pi * u ** 1.9)   # thigh forward, peaking late in the swing
            kick = S['heel_kick'] * math.sin(math.pi * u ** 0.75)     # knee folds, peaking early in the swing
            Rt, Rk = Matrix.Rotation(math.radians(drive), 3, 'X'), Matrix.Rotation(math.radians(drive + kick), 3, 'X')
            w[f'thigh_{s}'] = Rt @ rot[f'thigh_{s}']; w[f'shin_{s}'] = Rk @ rot[f'shin_{s}']; w[f'foot_{s}'] = Rk @ rot[f'foot_{s}']
        out.append((w, h))
    return out

# ------------------------------------------------------------------ entry points
def apply(rig, splay=0.0):
    """Adds every mocap clip in CLIPS to rig (replacing procedural clips of the same name). Returns {clip: ground speed}."""
    out = {}
    for name, (take, opt) in CLIPS.items():
        path = os.path.join(SRC_DIR, take)
        if not os.path.exists(path): print(f'MOCAP {name}: {take} missing, keeping the procedural clip'); continue
        out[name] = loop(rig, path, name, splay=splay, **opt)
    return out

def strip(rig, clips, path, frames=8, res=300, view='side', cols=8, clay=False):
    """Verification sheet: `frames` evenly spaced poses per clip (rows of `cols`), orthographic side (or front)
    view, workbench-shaded (material colours, or plain clay so dark clothes read), with the ground plane."""
    sc = bpy.context.scene
    cam = bpy.data.objects.new('StripCam', bpy.data.cameras.new('StripCam')); sc.collection.objects.link(cam)
    cam.data.type = 'ORTHO'; cam.data.ortho_scale = 2.6
    side = view == 'side'
    el = math.radians(8)  # a little from above, so the ground plane and the feet on it read
    cam.location = (6 * math.cos(el), -0.1, 0.9 + 6 * math.sin(el)) if side else (0, -6 * math.cos(el), 0.9 + 6 * math.sin(el))
    cam.rotation_euler = (math.radians(90) - el, 0, math.radians(90 if side else 0))
    bpy.ops.mesh.primitive_plane_add(size=6, location=(0, 0, -0.002)); ground = bpy.context.active_object
    gm = bpy.data.materials.new('StripGround'); gm.diffuse_color = (0.35, 0.33, 0.3, 1); ground.data.materials.append(gm)
    sc.camera = cam; sc.render.engine = 'BLENDER_WORKBENCH'
    sh = sc.display.shading; sh.light = 'STUDIO'; sh.color_type = 'SINGLE' if clay else 'MATERIAL'; sh.show_shadows = False; sh.show_cavity = True
    sh.single_color = (0.8, 0.78, 0.74)
    sc.render.resolution_x = sc.render.resolution_y = res; sc.render.film_transparent = False
    if not sc.world: sc.world = bpy.data.worlds.new('W')
    import numpy as np
    tmp = os.path.join(os.path.dirname(path), '_strip_tmp.png')
    rows = []
    for clip in clips:
        act = bpy.data.actions.get(clip)
        if not act: continue
        rig.animation_data.action = act
        f0, f1 = act.frame_range
        row = []
        for k in range(frames):
            f = f0 + (f1 - f0) * k / frames if clip in ('Walk', 'Run', 'Sprint', 'Idle') else f0 + (f1 - f0) * k / (frames - 1)
            sc.frame_set(int(f), subframe=f - int(f))
            sc.render.filepath = tmp; bpy.ops.render.render(write_still=True)
            img = bpy.data.images.load(tmp); px = np.array(img.pixels[:]).reshape(res, res, 4); bpy.data.images.remove(img)
            row.append(px)
        while len(row) % cols: row.append(np.zeros_like(row[0]))
        rows += [np.concatenate(row[i:i + cols], axis=1) for i in range(0, len(row), cols)]
    sheet = np.concatenate(rows[::-1], axis=0)  # (image rows are stored bottom-up)
    out = bpy.data.images.new('strip', sheet.shape[1], sheet.shape[0]); out.pixels.foreach_set(sheet.ravel().astype(np.float32))
    out.filepath_raw = path; out.file_format = 'PNG'; out.save(); bpy.data.images.remove(out)
    os.remove(tmp)
    bpy.data.objects.remove(cam); bpy.data.objects.remove(ground)
    print('STRIP', path)
