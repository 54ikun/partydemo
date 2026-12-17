"""Author the low dodge in Blender, exporting just one local-space pose for Three.js."""
import json
import sys
from math import radians
from pathlib import Path

import bpy
from mathutils import Quaternion, Vector

out = Path(__file__).resolve().parent
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(out.parents[3] / 'public/assets/models/Character.glb'),
                          bone_heuristic='BLENDER')
rig = next(o for o in bpy.context.scene.objects if o.type == 'ARMATURE')
skin = next(o for o in rig.children if o.type == 'MESH')
bones = rig.pose.bones


def bend(name, degrees):
    # The two legs have different local axes. Fold both about the character's lateral axis.
    rest = bones[name].bone.matrix_local.to_quaternion()
    bones[name].rotation_quaternion = rest.inverted() @ Quaternion((1, 0, 0), radians(degrees)) @ rest


def bounds():
    mesh = skin.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
    heights = [v.co.z for v in mesh.vertices]
    return min(heights), max(heights)


floor, crown = bounds()
ankle = bones['Ankle.L'].head.copy()
bend('Spine', 45)
bend('Chest', 17)
bend('Neck', 3)
bend('Head', 2)
for side in ['.L', '.R']:
    bend('Thigh' + side, -72)
    bend('Knee' + side, 122)
    bend('Ankle' + side, -50)
    bend('UpperArm' + side, -61)
    bend('Elbow' + side, -44)

bpy.context.view_layer.update()
# Sit back onto the heels, leaving the ankles planted at their standing positions.
shift = ankle - bones['Ankle.L'].head
root = bones['Root']
root.location = Vector((0, shift.z, -shift.y))
root.rotation_quaternion = Quaternion((0, 1, 0), radians(-22))
bpy.context.view_layer.update()
low, high = bounds()
scale = 1.82 / (crown-floor)
arena = json.loads((out / 'arena.json').read_text())
print('Floor, crown, spike clearance:', round((low-floor)*scale, 3), round((high-floor)*scale, 3),
      round(arena['gold']-arena['radius']-(high-floor)*scale, 3))
assert abs(low-floor) < .005 and (high-floor)*scale < arena['gold']-arena['radius']

rotations = {}
for b in bones:
    if b.name == 'Jaw' or b.name.startswith('Ear.'):
        continue
    q = (b.parent.matrix.inverted() @ b.matrix).to_quaternion() if b.parent else b.rotation_quaternion
    rotations[b.name.replace('.', '')] = [round(v, 6) for v in (q.x, q.y, q.z, q.w)]
pose = {'root': [round(v, 6) for v in root.location], 'rotations': rotations}
(out / 'crouch.json').write_text(json.dumps(pose, separators=(',', ':')) + '\n', encoding='utf-8')
if '--' in sys.argv:
    bpy.ops.wm.save_as_mainfile(filepath=str(Path(sys.argv[sys.argv.index('--')+1]).resolve()), compress=True)
