"""blender -b --factory-startup --python-exit-code 1 -P lagoon.py"""
import json
from math import cos, sin, pi, tau, sqrt
from pathlib import Path
from random import Random

import bpy
import bmesh
from mathutils import Vector

out = Path(__file__).resolve().parent
spec = json.loads((out / 'arena.json').read_text())
sea, radius = spec['sea'], spec['radius']
rng = Random(106)
rand = rng.uniform
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
paint = bpy.data.materials.new('Marina enamel')
paint.use_nodes = True
nodes = paint.node_tree.nodes
color = nodes.new('ShaderNodeVertexColor')
color.layer_name = 'Paint'
color.location = (-480, 250)
bsdf = nodes.get('Principled BSDF')
paint.node_tree.links.new(color.outputs['Color'], bsdf.inputs['Base Color'])
bsdf.inputs['Roughness'].default_value = .55
blue, navy, cyan = '1464ac', '133356', '16c7d2'
red, dark, cream, gold = 'f32b3f', 'ae1340', 'fff6db', 'ffbc21'


class Parts:
    def __init__(self):
        self.points, self.faces, self.colors = [], [], []

    def solid(self, rings, tint):
        n = len(rings[0])
        rgb = tuple((int(tint[i:i+2], 16) / 255) ** 2.2 for i in (0, 2, 4)) + (1,)
        for j, ring in enumerate(rings):
            start = len(self.points)
            self.points.extend(ring)
            self.colors.extend([rgb] * n)
            if not j:
                self.faces.append(tuple(range(start, start+n)))
            else:
                for i in range(n):
                    a, b = start+i, start+(i+1) % n
                    self.faces.append((a-n, b-n, b, a))
        self.faces.append(tuple(reversed(range(start, start+n))))

    def lathe(self, origin, profile, tint, n=32, axis=(0, 0, 1)):
        v = Vector(axis).normalized()
        u = v.orthogonal().normalized()
        w = v.cross(u)
        circle = [u*cos(i*tau/n) + w*sin(i*tau/n) for i in range(n)]
        self.solid([[Vector(origin)+v*h+p*r for p in circle] for h, r in profile], tint)

    def band(self, z, height, r, tint, bevel=.025, n=40):
        b = min(height*.35, bevel)
        self.lathe((0, 0, z), [(0, r-b), (b, r), (height-b, r), (height, r-b)], tint, n)

    def arc(self, a, span, inner, outer, z, height, tint, n=8):
        angles = [a+span*(i/n-.5) for i in range(n+1)]
        self.solid([[(r*cos(t), r*sin(t), z+h) for r, h in
                     [(inner, 0), (inner, height), (outer, height), (outer, 0)]] for t in angles], tint)

    def finish(self, name, pos=(0, 0, 0)):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.points, [], self.faces)
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(mesh)
        bm.free()
        layer = mesh.color_attributes.new(name='Paint', type='FLOAT_COLOR', domain='POINT')
        for item, rgba in zip(layer.data, self.colors):
            item.color = rgba
        mesh.materials.append(paint)
        obj = bpy.data.objects.new(name, mesh)
        obj.location = pos
        bpy.context.collection.objects.link(obj)
        return obj


def pontoon():
    p = Parts()
    p.lathe((0, 0, 0), [(sea-.4, .88), (-.6, 1.02), (-.35, 1.27)], blue, 20)
    for z, h, r, tint in [(sea, .25, 1.04, navy), (-1.41, .24, .99, cream),
                          (-.88, .15, 1.08, cyan), (-.56, .22, 1.32, navy),
                          (-.42, .32, 1.39, blue), (-.23, .19, 1.405, cream),
                          (-.115, .1, 1.26, '874026')]:
        p.band(z, h, r, tint, .05)
    for i in range(8):
        a = i*pi/4
        p.arc(a, .39, 1.25, 1.415, -.21, .178, cyan)
        p.lathe((1.32*cos(a), 1.32*sin(a), -.046), [(0, .05), (.026, .042)], navy, 6)
    # Circular cedar deck with gaps between individually cut planks.
    for i in range(-4, 5):
        rings = []
        for j in range(9):
            y = i*.277 + (j/8-.5)*.265
            x = sqrt(1.25**2-y*y)
            rings.append([(-x, y, -.04), (-x, y, 0), (x, y, 0), (x, y, -.04)])
        p.solid(rings, ['eea851', 'f5ba69', 'ffc977'][i % 3])
        if abs(i) < 4:
            for s in (-1, 1):
                p.lathe((s*(x-.12), y-.13, 0), [(0, .024), (.006, .024)], '955237', 6)
    first = p.finish('Pier_0')
    for i in range(8):
        obj = first if i == 0 else first.copy()
        if i:
            obj.name = 'Pier_' + str(i)
            bpy.context.collection.objects.link(obj)
        a = -pi/2-i*pi/4
        obj.location = (radius*cos(a), radius*sin(a), 0)
        obj.rotation_euler.z = a + pi/2


def motor():
    p = Parts()
    for z, h, r, tint in [(sea-.35, 1.86, 1.14, red), (sea, .3, 1.3, navy),
                          (-1.32, .43, 1.16, cream), (-.55, .42, 1.39, dark),
                          (-.35, .32, 1.48, red), (-.14, .16, 1.49, cream),
                          (0, .15, 1.13, navy), (.12, .21, .93, gold),
                          (.29, .57, .73, navy), (.78, .16, .86, gold),
                          (.9, .26, .74, red), (1.12, .1, .59, dark)]:
        p.band(z, h, r, tint, .055)
    for i in range(12):
        a = i*tau/12
        p.arc(a, .26, 1.14, 1.47, -.017, .045, red)
        p.lathe((.82*cos(a), .82*sin(a), .32), [(0, .065), (.06, .062)], navy, 6)
    star = [(.49 if i%2 == 0 else .23, pi/2+i*pi/5) for i in range(10)]
    p.solid([[(r*cos(a), r*sin(a), z) for r, a in star] for z in (1.21, 1.25)], cream)
    p.finish('Capstan')

    arm = Parts()
    y, r, d = spec['headHeight'], spec['headRadius'], spec['headHalfLength']
    def shaft(x1, x2, width, tint):
        arm.lathe((0, 0, y), [(x1, width-.025), (x1+.025, width),
                              (x2-.025, width), (x2, width-.025)], tint, 16, (1, 0, 0))
    shaft(.55, radius, .196, gold)
    for i in range(6):
        a = 1.38+i*.53
        shaft(a, a+.235, .203, navy)
    for x in (.68, radius-1.05):
        shaft(x, x+.51, .28, red)
        shaft(x+.17, x+.29, .289, cream)
    base = (radius, 0, y)
    arm.lathe(base, [(-d, r*.78), (-d+.12, r*.95), (d-.12, r*.95), (d, r*.78)], red, 32, (0, 1, 0))
    for s in (-1, 1):
        def cap(profile, tint):
            arm.lathe(base, profile, tint, 32, (0, s, 0))
        cap([(.24, r*.96), (.36, r*.96)], cream)
        cap([(.43, r*.96), (.47, r), (d-.08, r), (d, r-.06)], dark)
        cap([(.47, r+.003), (.53, r+.003)], gold)
        cap([(d-.01, r-.15), (d+.008, r-.18)], red)
    arm.finish('Hammer')


pontoon()
motor()


def palm(p, x, y, size, lean):
    def trunk(t):
        return Vector((x+size*lean*t*t, y+.38*size*t, sea+.36+size*2.9*t))
    for i in range(10):
        a, b = trunk(i/10), trunk((i+1)/10)
        r = size*(.172-.007*i)
        p.lathe(a, [(-.04, r), ((b-a).length, r*1.18)], ['9c542d', 'bb6a37'][i%2], 8, b-a)
    for i in range(11):
        a = i*2.4
        u, w = Vector((cos(a), sin(a), 0)), Vector((-sin(a), cos(a), 0))
        length = rand(1.5, 2.05) if i < 7 else rand(1, 1.32)
        rings = []
        for j in range(8):
            t = j/7
            c = trunk(1)+size*(u*t*length+Vector((0, 0, t*(1.9-length*t*1.45))))
            width = size*(.33*sin(pi*t)**.7+.012)
            rings.append([c+w*width, c+Vector((0, 0, width*.52)), c-w*width, c-Vector((0, 0, .035))])
        p.solid(rings, ['169e65', '6ac537', '38bc51', '9ed834'][i%4])
    for i in range(3):
        a = i*tau/3
        p.lathe(trunk(1)+Vector((.17*cos(a), .17*sin(a), -.13)), [(-.2, .1), (0, .18), (.13, .11)], '763d27', 7)


def islands():
    p = Parts()
    for x, y, size in [(-11.7, 5.7, 1.13), (12.1, -5.1, 1.25), (14, 7.7, .95),
                       (-15, -7, 1.1), (-5, 15.2, 1.3), (3, -15, .85)]:
        for z, r, tint in [(-.14, 3, '75ead5'), (-.08, 2.69, 'fff2b2'), (.13, 2.25, 'ffd782')]:
            p.lathe((x, y, sea+z), [(-.35, size*r), (.16, size*(r-.32)), (.34, size*(r-1.13))], tint, 13)
        palm(p, x-.48, y+.35, size, -.77)
        palm(p, x+.59, y-.47, size*.69, .98)
        for i in range(12):
            a, r = rand(0, tau), rand(1.6, 3.48)*size
            h = rand(.17, .72)
            p.lathe((x+r*cos(a), y+r*sin(a), sea), [(-.22, h), (h*.69, h*.79), (h, h*.34)],
                    rng.choice(['537497', '37577b', '7397b0']), 6, (rand(-.3, .3), .13, 1))
    p.finish('Cays')
    for i in range(10):
        a = tau*(i+.5)/10
        q = Parts()
        q.lathe((0, 0, 0), [(-.25, .25), (.09, .38), (.19, .32), (.7, .135)], red, 12)
        q.lathe((0, 0, 0), [(.26, .305), (.44, .237)], cream, 12)
        q.band(.69, .11, .15, gold, n=12)
        q.finish(f'Buoy_{i}', (9.25*cos(a), 9.25*sin(a), sea))


islands()
water = Parts()
water.solid([[(x, y, z) for x, y in [(-230, -230), (230, -230), (230, 230), (-230, 230)]]
             for z in (sea-.15, sea)], '11c3d5')
water.finish('Ocean')
sky = Parts()
sky.lathe((0, 0, 0), [(-40, 180), (100, 180), (170, 110)], '58bbff', 64)
sky.finish('Sky')
clouds = Parts()
for i in range(33):
    a = i*2.4
    dist = rand(58, 105)
    z = rand(2, 13)
    for j in range(-3, 4):
        r = rand(2.8, 5.4) * (1 - abs(j)*.19)
        x, y = dist*cos(a)-j*2.4*sin(a), dist*sin(a)+j*2.4*cos(a)
        clouds.lathe((x, y, z), [(-.4, r*.68), (0, r), (r*.57, r*.85), (r*.87, r*.48),
                                 (r*.96, r*.18)], 'fffdf8', 9)
clouds.finish('Clouds')
bpy.context.view_layer.update()
bpy.ops.export_scene.gltf(filepath=str(out/'lagoon.glb'), export_format='GLB', export_yup=True,
                          export_vertex_color='ACTIVE', export_texcoords=False, export_animations=False,
                          export_meshopt_compression_enable=True)

bpy.ops.object.camera_add(location=(3.06, -11.48, 2.94))
camera = bpy.context.object
camera.rotation_euler = (Vector((1.42, -radius, 1.12))-camera.location).to_track_quat('-Z', 'Y').to_euler()
camera.data.lens = 24
camera.data.clip_end = 450
bpy.context.scene.camera = camera
bpy.ops.object.light_add(type='SUN', rotation=(.45, -.5, -.35))
bpy.context.object.data.energy = 3.2
bpy.context.scene.world = bpy.data.worlds.new('Tropical daylight')
bpy.context.scene.world.color = (.55, .73, .91)
for area in bpy.context.screen.areas:
    if area.type == 'VIEW_3D':
        area.spaces.active.region_3d.view_perspective = 'CAMERA'
        area.spaces.active.shading.color_type = 'VERTEX'
bpy.ops.object.select_all(action='DESELECT')
bpy.ops.wm.save_as_mainfile(filepath=str(out/'lagoon.blend'), compress=True)
print('Lagoon:', [(o.name, len(o.data.vertices)) for o in bpy.context.scene.objects if o.type == 'MESH'])
