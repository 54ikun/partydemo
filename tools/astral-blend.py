"""Run in Blender with the original AstralIsles.blend open after export-astral.mjs."""
import bpy
import json
import math
from pathlib import Path

base = Path(bpy.data.filepath).parent
assert (base / 'before-special-tiles' / 'AstralIsles.blend').exists()
board = json.loads((base / 'board.json').read_text(encoding='utf8'))
basic = (base / 'before-basic-icons' / 'AstralIsles.blend').exists()
name = 'Astral basic icons' if basic else 'Astral badges'
assert not bpy.data.collections.get(name)
collection = bpy.data.collections.new(name)
bpy.context.scene.collection.children.link(collection)
surfaces = {}
for n in board:
    if n['marker'] not in (('gem', 'minus', 'plus') if basic else ('item', 'warp', 'spring')):
        continue
    key = n.get('itemId', n['marker'])
    if key not in surfaces:
        image = bpy.data.images.load(str(base.parent / 'AstralItems' / (key + '.tile.png')))
        image.pack()
        mat = bpy.data.materials.new('Badge_' + key)
        mat.use_nodes = True
        nodes = mat.node_tree.nodes
        tex = nodes.new('ShaderNodeTexImage')
        tex.image = image
        mat.node_tree.links.new(tex.outputs['Color'], nodes.get('Principled BSDF').inputs['Base Color'])
        verts = [(.64*math.cos(i*math.pi/20), .64*math.sin(i*math.pi/20), .061) for i in range(40)]
        mesh = bpy.data.meshes.new(key)
        mesh.from_pydata(verts, [], [list(range(40))])
        uv = mesh.uv_layers.new()
        for loop in mesh.loops:
            x, y, _ = verts[loop.vertex_index]
            uv.data[loop.index].uv = (.5 + x*.49/.64, .5 + y*.49/.64)
        mesh.materials.append(mat)
        surfaces[key] = mesh
    tile = bpy.data.objects[n['name']]
    tile['marker'] = n['marker']
    tile['boardType'] = n['type']
    if 'itemId' in n:
        tile['itemId'] = key
    obj = bpy.data.objects.new('Face_' + str(n['nodeIndex']) + '_' + key, surfaces[key])
    collection.objects.link(obj)
    obj.parent = tile
    obj.matrix_parent_inverse = tile.matrix_world.inverted()
    obj.location = tile.location
assert (len(collection.objects),len(surfaces)) == ((122,3) if basic else (33,13))
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=bpy.data.filepath, compress=True)
