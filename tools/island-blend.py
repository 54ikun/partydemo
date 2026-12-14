import bpy
import sys
from pathlib import Path

base = Path(sys.argv[-1])
assert (base/'before-nine-islands'/'AstralIsles.blend').exists()
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(base/'scene.glb'))
assert sum('spaceId' in obj for obj in bpy.context.scene.objects) == 154
for image in bpy.data.images:
    if not image.packed_file and image.has_data:
        image.pack()
bpy.ops.object.select_all(action='DESELECT')
for area in bpy.context.screen.areas:
    if area.type == 'VIEW_3D':
        area.spaces.active.region_3d.view_distance = 170
        area.spaces.active.shading.type = 'MATERIAL'
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(base/'AstralIsles.blend'),compress=True)
