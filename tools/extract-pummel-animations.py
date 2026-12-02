#!/usr/bin/env python3
"""Bake the local Pummel Party 1.0 Generic animation curves to the existing GLB rig.

Usage: python tools/extract-pummel-animations.py <PummelParty_Data> <project>
Requires UnityPy and NumPy. The installation files are opened read-only.
"""

from pathlib import Path
from bisect import bisect_right
import argparse
import json
import math
import struct
import numpy as np
import UnityPy

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('data', type=Path)
parser.add_argument('project', type=Path)
args = parser.parse_args()

board = {o.path_id: o for o in UnityPy.load(str(args.data / 'sharedassets0.assets')).objects}
mini = {o.path_id: o for o in UnityPy.load(str(args.data / 'resources.assets')).objects}
avatar = dict(board[281].read_typetree()['m_TOS'])
assets = args.project / 'public/assets/characters/pummel-original'


def read_glb(path):
    blob = path.read_bytes()
    return json.loads(blob[20:20+struct.unpack_from('<I', blob, 12)[0]])

def rotation(q):
    x,y,z,w = q
    return np.array([[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],
        [2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],
        [2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]])

def mul(a,b):
    x,y,z,w = a
    i,j,k,s = b
    return [w*i+x*s+y*k-z*j,w*j-x*k+y*s+z*i,w*k+x*j-y*i+z*s,w*s-x*i-y*j-z*k]

def qeuler(degrees):
    (sx,sy,sz) = np.sin(np.deg2rad(degrees)*0.5)
    (cx,cy,cz) = np.cos(np.deg2rad(degrees)*0.5)
    return mul(mul([0,sy,0,cy],[sx,0,0,cx]),[0,0,sz,cz])

def quaternion(a):
    q = np.array([math.sqrt(max(0,1+a[0,0]-a[1,1]-a[2,2]))/2,
        math.sqrt(max(0,1-a[0,0]+a[1,1]-a[2,2]))/2,
        math.sqrt(max(0,1-a[0,0]-a[1,1]+a[2,2]))/2,
        math.sqrt(max(0,1+np.trace(a)))/2])
    for i, diff in enumerate([a[2,1]-a[1,2], a[0,2]-a[2,0], a[1,0]-a[0,1]]):
        q[i] = math.copysign(q[i], diff)
    return q/np.linalg.norm(q)

nodes = read_glb(assets/'googley.glb')['nodes']
for other in ('beady','buttons','goggles'):
    assert nodes[:41] == read_glb(assets/(other+'.glb'))['nodes'][:41]
parents = {child:i for i,n in enumerate(nodes) for child in n.get('children', [])}
names = {i: n['name'] for i, n in enumerate(nodes) if n['name'].startswith('mixamorig:')}
indices = {name: i for i, name in names.items()}

def world(i):
    node = nodes[i]
    m = np.eye(4)
    m[:3,:3] = rotation(node.get('rotation', [0,0,0,1]))
    m[:3,3] = node.get('translation', [0,0,0])
    return world(parents[i]) @ m if i in parents else m

# The GLBs use a mirrored X axis and Blender-oriented joint axes. The bind pose
# of each joint recovers the change of basis without using its posed prefab Transform.
basis = {}
flip = np.diag([-1,1,1])
skin = board[1144].read_typetree()  # 41-bone renderer shared by the four variants
mesh = board[128].read_typetree()
for ptr, r in zip(skin['m_Bones'],mesh['m_BindPose']):
    tr = board[ptr['m_PathID']].read_typetree()
    name = board[tr['m_GameObject']['m_PathID']].peek_name()
    inverse = np.array([[r[f'e{i}{j}'] for j in range(4)] for i in range(4)])
    original = np.linalg.inv(inverse)
    i = indices[name]
    target = world(i)
    assert np.linalg.norm(flip @ original[:3,3] * 100 - target[:3,3]) < 0.0001, name
    change = (flip @ original[:3,:3] * 100 @ flip).T @ target[:3,:3]
    u, _, vt = np.linalg.svd(change)
    basis[i] = u @ vt

def streamed_data(clip):
    raw = struct.pack('<%dI' % len(clip['data']), *clip['data'])
    offset = 0
    curve_times = [[] for _ in range(clip['curveCount'])]
    curve_keys = [[] for _ in curve_times]
    while offset < len(raw):
        time, number = struct.unpack_from('<fi',raw,offset)
        offset += 8
        for index in range(number):
            key,*coeffs = struct.unpack_from('<i4f',raw,offset+index*20)
            if time >= 0 and math.isfinite(time):
                curve_times[key].append(time)
                curve_keys[key].append(coeffs)
        offset += number*20
    return list(zip(curve_times,curve_keys))

def converted(obj, mode, exact_positions=False):
    clip = obj.read_typetree()
    muscle = clip['m_MuscleClip']
    src = muscle['m_Clip']['data']
    streamed = streamed_data(src['m_StreamedClip'])
    dense = src['m_DenseClip']
    constants = src['m_ConstantClip']['data']
    start, end = muscle['m_StartTime'],muscle['m_StopTime']
    duration = end-start
    frames = round(duration * 60)
    times = [duration * idx / frames for idx in range(frames+1)]

    def value(i, t):
        if i >= len(streamed):
            j = i-len(streamed)
            assert dense['m_CurveCount'] == 0, 'These clips use only streamed and constant curves'
            return constants[j]
        stamps,keys = streamed[i]
        cursor = max(0,bisect_right(stamps,t+1e-6)-1)
        x = max(0,t-stamps[cursor])
        # Unity stores a cubic from this key to the next sparse key.
        c3, c2, c1, c0 = keys[cursor]
        return ((c3*x+c2)*x+c1)*x+c0

    chosen = {}
    cursor = 0
    for binding in clip['m_ClipBindingConstant']['genericBindings']:
        attr = binding['attribute']
        width = 4 if attr==2 else 3
        name = avatar.get(binding['path'],'').split('/')[-1]
        if name in indices:
            i = indices[name]
            chosen[(i,attr)] = [tuple(value(cursor+j,start+t) for j in range(width)) for t in times]
        cursor += width
    assert cursor == len(streamed) + len(constants)
    tracks = []
    animated_bones = set()
    precision = 7 if exact_positions else 5
    for i, name in names.items():
        parent_basis = basis.get(parents.get(i, -1), np.eye(3))
        change = basis[i]
        series = chosen.get((i, 4), chosen.get((i, 2)))
        if series:
            values = []
            for angles in series:
                q = qeuler(angles) if len(angles) == 3 else angles
                converted = parent_basis.T @ flip @ rotation(q) @ flip @ change
                key = quaternion(converted)
                if values and np.dot(key, values[-1]) < 0:
                    key = -key
                values.append(key)
            animated_bones.add(i)
            tracks.append(pack_track(name, 'quaternion', values, precision))

        positions = chosen.get((i, 1))
        if positions:
            pos = np.asarray(positions) @ flip @ parent_basis
            rest = np.asarray(nodes[i].get('translation', [0, 0, 0]))
            if name.endswith(':Hips') and mode == 'locomotion':
                # Keep the vertical motion and side-to-side sway from the clip.
                # The game controller already owns forward travel along the board.
                pos[:, (0, 2)] -= np.outer(np.linspace(0, 1, len(pos)), pos[-1, (0, 2)] - pos[0, (0, 2)])
            if exact_positions or np.max(np.abs(pos - rest)) > 0.0005:
                tracks.append(pack_track(name, 'position', pos, precision))
    assert len(animated_bones) >= 35
    return {
        'name': clip['m_Name'],
        'duration': round(duration, 7),
        'frames': frames,
        'tracks': tracks,
        'events': [[event['functionName'], round(event['time'] - start, 6)] for event in clip['m_Events']],
    }


def pack_track(name, property_name, values, precision):
    keys = np.round(values, decimals=precision)
    if np.all(keys == keys[0]):
        keys = keys[:1]
    return [name.replace(':', '') + '.' + property_name, keys.flatten().tolist()]


clips = {
    'walk': converted(board[201], 'locomotion'),
    'diceJump': converted(board[213], 'jump', exact_positions=True),
    'run': converted(mini[759], 'locomotion'),
    'minigameJump': converted(mini[775], 'jump'),
    'fall': converted(board[226], 'idle'),
    'victory': converted(board[205], 'idle'),
    'hold': converted(board[210], 'hold'),
    'fire': converted(board[208], 'use'),
}
path = assets / 'motions.json'
path.write_text(json.dumps(clips, separators=(',', ':')) + '\n', encoding='utf-8')
print(f'Exported {len(clips)} clips to {path} ({path.stat().st_size:,} bytes)')
