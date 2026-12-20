"""Blender 5: blender -b --factory-startup --python-exit-code 1 -P wheel.py"""
import json
from pathlib import Path
from math import sin, cos, tau, pi
import bpy
import bmesh
from mathutils import Vector, Euler

out = Path(__file__).resolve().parent
spec = json.loads((out / 'arena.json').read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
gold, brass, pale, black = 'ffbf39', 'ae4e19', 'fff1aa', '17152e'
red, berry, cream, steel = 'f12646', '82103c', 'fff5d7', '394568'
paint = bpy.data.materials.new('Satin enamel')
paint.use_nodes = True
nodes = paint.node_tree.nodes
attr = nodes.new('ShaderNodeVertexColor')
attr.layer_name = 'Enamel'
attr.location = (-530, 320)
shader = nodes.get('Principled BSDF')
paint.node_tree.links.new(attr.outputs[0], shader.inputs['Base Color'])
shader.inputs['Roughness'].default_value = .47


def xy(r, a, z):
    return (r*cos(a), r*sin(a), z)


class Model:
    def __init__(self):
        self.v, self.f, self.c = [], [], []

    def sweep(self, rows, color):
        rgba = tuple((int(color[k:k+2], 16)/255)**2.2 for k in (0, 2, 4)) + (1,)
        n = len(rows[0])
        for j, row in enumerate(rows):
            i = len(self.v)
            self.v.extend(row)
            self.c.extend([rgba]*n)
            if not j:
                self.f.append(list(range(i, i+n)))
            else:
                for k in range(n):
                    a, b = i+k, i+(k+1)%n
                    self.f.append((a-n, b-n, b, a))
        self.f.append(list(reversed(range(i, i+n))))

    def disc(self, r, z, h, color, x=0, y=0, n=64, axis='Z', bevel=.035):
        v = Vector({'Z':(0,0,1), 'Y':(0,1,0), 'X':(1,0,0)}[axis])
        u = v.orthogonal().normalized()
        w = v.cross(u)
        pts = [cos(i*tau/n)*u + sin(i*tau/n)*w for i in range(n)]
        b = min(r*.25, h*.33, bevel)
        rows = [(0,r-b), (b,r), (h-b,r), (h,r-b)] if b else [(0,r),(h,r)]
        self.sweep([[Vector((x,y,z))+v*t+q*s for q in pts] for t,s in rows], color)

    def box(self, pos, size, color, angle=0, b=.025, tilt=0):
        x,y,z = (d/2 for d in size)
        rot = Euler((0, tilt, angle)).to_matrix()
        if z < .021 or b == 0:
            self.sweep([[Vector(pos)+rot@Vector((i,j,h)) for i,j in
                        [(x,y),(-x,y),(-x,-y),(x,-y)]] for h in (-z,z)],color)
            return
        b = min(b, x*.48, y*.48, z*.48)
        rows = []
        for h,t in [(-z,b*.7), (-z+b,0), (z-b,0), (z,b*.7)]:
            a,c = x-t,y-t
            rows.append([Vector(pos)+rot@Vector((i,j,h)) for i,j in [
                (x-b,c),(-x+b,c),(-a,y-b),(-a,-y+b),(-x+b,-c),(x-b,-c),(a,-y+b),(a,y-b)]])
        self.sweep(rows, color)

    def arc(self, r, width, z, h, color, a=0, span=tau, n=96):
        self.sweep([[xy(r+d, a+span*(i/n-.5), z+v) for d,v in
                    [(0,0),(width,0),(width,h),(0,h)]] for i in range(n+1)], color)

    def save(self, name, pos=(0,0,0)):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.v, [], self.f)
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(mesh)
        bm.free()
        layer = mesh.color_attributes.new(name='Enamel', type='FLOAT_COLOR', domain='POINT')
        for item, c in zip(layer.data, self.c):
            item.color = c
        mesh.materials.append(paint)
        obj = bpy.data.objects.new(name, mesh)
        obj.location = pos
        bpy.context.collection.objects.link(obj)
        return obj


table = Model()
for r,z,h,c in [(8.62,-1.14,.58,black),(8.66,-.92,.14,gold),(8.65,-.7,.46,berry),
                (8.68,-.36,.19,brass),(7.15,-.16,.15,'087160')]:
    table.disc(r,z,h,c,n=112,bevel=0)
for r,w,z,h,c in [(8.46,.16,-.2,.25,gold),(8.18,.31,-.18,.26,black),(7.24,.98,-.18,.29,gold),
                  (7.18,.16,-.15,.29,gold),(7.12,.09,-.16,.27,brass)]:
    table.arc(r,w,z,h,c,n=144)
for i in range(36):
    a = tau*i/36
    table.arc(7.32,.82,.11,.04,red if i%2 else black,a,tau/36-.007,5)
    table.box(xy(7.73,a,.158),(.255,.255,.02),cream if i%2 else gold,a+pi/4)
    for j in [0,1]:
        x,y,z = xy(8.36,a+j*tau/72,.072)
        table.disc(.079,z,.1,pale,x,y,8,bevel=0)
    table.arc(1.5,5.64,-.01,.01,'00745f' if i%2 else '07846c',a,tau/36,5)
for r,w,c in [(7,.038,'a1d996'),(6.88,.016,'a1d996'),(4.01,.032,'6ab688'),
              (3.9,.022,'6ab688'),(2.21,.05,gold),(2.08,.018,cream)]:
    table.arc(r,w,0,.009,c)
for i in range(24):
    a = tau*i/24
    table.box(xy(1.87,a,.019),(.27,.14,.025),gold,a)
table.save('JadeWheel')

stand = Model()
stand.disc(1.81,.009,.005,'064d47',.07,-.065,bevel=0)
lift = spec['pivot'] - 1.52
for r,z,h,c in [(1.51,0,.2,black),(1.4,.19,.18,gold),(1.18,.36,lift-.36,berry),
                (1.24,.51,.12,brass),(1.24,lift-.24,.18,gold)]:
    stand.disc(r,z,h,c,n=40)
for i in range(12):
    a = tau*i/12
    stand.box(xy(1.16,a,lift/2+.18),(.12,.105,lift-.61),gold,a)
for r,z,h,c in [(1.65,0,.19,black),(1.6,.15,.12,gold),(1.49,.24,.22,berry),
                (1.46,.42,.09,red),(1.41,.51,.08,gold),(1.28,.58,.1,black),
                (1.03,.65,.12,brass),(.92,.75,.1,gold),(.68,.82,.37,steel)]:
    stand.disc(r,z+lift,h,c)
for i in range(12):
    a = tau*i/12
    stand.arc(1.43,.08,lift+.29,.13,cream,a,.22,4)
    stand.disc(.067,lift+.67,.047,pale,*xy(1.15,a,0)[:2],10)
stand.save('Swivel')

gun = Model()
# Local +X runs from the chamber to the exit plane. Pivot at the bore centre.
gun.box((-.88,0,-.57),(.57,.59,1.4),brass,b=.11,tilt=.44)
gun.box((-.9,0,-.61),(.48,.62,1.23),berry,b=.1,tilt=.44)
gun.box((-.38,0,.04),(1.47,.84,.94),gold,b=.13)
gun.box((-.97,0,.48),(.4,.38,.48),steel,b=.07,tilt=-.57)
gun.box((1.11,0,0),(1.93,.56,.64),red,b=.12)
gun.box((1.14,0,.32),(1.74,.26,.105),cream)
gun.box((1.79,0,.45),(.22,.13,.18),black)
for x,r,length,c in [(-.84,.62,.98,black),(-.78,.636,.1,gold),(.04,.637,.12,gold),
                     (.27,.455,.17,brass),(.46,.41,.12,gold),(1.71,.414,.13,gold),
                     (1.87,.474,.33,black),(2.08,.48,.13,gold),(2.21,.345,.03,steel),
                     (spec['muzzle']-.005,.259,.012,black)]:
    gun.disc(r,0,length,c,x,0,32,'X')
for i in range(6):
    a = tau*i/6
    gun.disc(.169,.49*cos(a),.63,steel,-.61,.49*sin(a),12,'X')
for side in [-1,1]:
    gun.box((1.11,.28*side,0),(.88,.045,.092),pale)
    gun.disc(.126,-.72,.035,gold,-.94,side*.32,16,'Y')
    gun.disc(.19,0,.04,gold,-.34,side*.65,16,'Y')
gun.save('Revolver',(0,0,spec['pivot']))

pad = Model()
h,r = spec['height'],spec['pad']
pad.disc(1.58,.011,.006,'084d47',.12,-.22,n=32,bevel=0)
# Full-height fluted column, brass plinth and a separate overhanging landing deck.
for radius,z,thickness,c in [(1.38,.02,.27,black),(1.28,.25,.17,brass),(1.21,.39,.12,gold),
                             (1.04,.47,h-1.21,'263462'),(1.09,.62,.11,steel),
                             (1.12,h-1.03,.1,gold),(1.19,h-.92,.22,brass),(1.42,h-.72,.17,black),
                             (r-.06,h-.59,.13,gold),(r,h-.48,.39,red),(r,h-.12,.105,gold),
                             (r-.16,h-.04,.04,'232244')]:
    pad.disc(radius,z,thickness,c,n=40)
for i in range(12):
    a = i*tau/12
    pad.box(xy(1.035,a,(h-.3)/2),(.12,.15,h-1.69),'5574a1',a)
    pad.arc(r-.19,.2,h-.46,.34,cream,a,.22,4)
    pad.disc(.052,h,.019,pale,*xy(r-.29,a,0)[:2],8,bevel=0)
pad.arc(r-.43,.04,h,.015,gold,n=48)
pad.disc(.6,h-1.65,.15,brass,0,-1.16,24,'Y')
pad.disc(.52,h-1.65,.06,black,0,-1.19,24,'Y')
pad.save('Podium',xy(spec['radius'],-pi/2-pi/8,0))

room = Model()
room.disc(85,-1.65,.39,'291644')
for i in range(-11,12):
    for j in range(-9,10):
        x,y = i*1.84,j*1.84
        if x*x+y*y < 55: continue
        room.box((x,y,-1.25),(1.23,1.23,.018),'402059',pi/4)
        room.box((x,y,-1.235),(.21,.21,.018),'6c3769',pi/4)
room.save('Velvet')


def chip(x,y,count,c):
    for k in range(count):
        z = k*.196
        props.disc(.91,z,.194,c,x,y,28,bevel=0)
        for j in range(8):
            a = tau*j/8+k*.14
            props.box((x+.8*cos(a),y+.8*sin(a),z+.1),(.23,.27,.2),cream,a,b=0)
    props.disc(.63,z+.189,.022,cream,x,y,36)
    props.disc(.56,z+.207,.021,c,x,y,36)
    props.box((x,y,z+.23),(.42,.42,.02),cream,pi/4)


for i in range(8):
    a = tau*i/8+.33
    props = Model()
    for x,y,r in [(0,0,1.1),(.62,1.84,1.05),(-.3,-1.87,1.19)]:
        props.disc(r,-.008,.006,'160d2c',x,y,20,bevel=0)
    chip(0,0,6+i%4,[red,'176dda','169388',berry][i%4])
    chip(.62,1.84,3+i%3,black if i%2 else red)
    props.box((-.3,-1.87,.81),(1.58,1.58,1.58),cream,b=.19)
    for x,y in [(-.42,-.42),(.42,.42),(0,0),(-.42,.42),(.42,-.42)][:3+2*(i%2)]:
        props.disc(.143,1.594,.021,red if not x else black,x-.3,y-1.87,16)
    for d in [-.36,.36]:
        props.disc(.144,.81+d,.034,black,-1.114,-1.87+d,16,'X')
        props.disc(.144,.81+d,.034,black,-.3+d,-2.68,16,'Y')
    props.save('Dice_%02d'%i,xy(10.37,a,-1.24)).rotation_euler.z = a+.14

bpy.context.view_layer.update()
bpy.ops.export_scene.gltf(filepath=str(out/'wheel.glb'),export_format='GLB',export_yup=True,
                          export_animations=False,export_vertex_color='ACTIVE',export_texcoords=False,
                          export_meshopt_compression_enable=True)
# Linked podiums give the source file a complete eight-seat layout.
for i in range(1,8):
    copy = bpy.data.objects['Podium'].copy()
    copy.location = xy(spec['radius'], i*tau/8-pi/2-pi/8,0)
    bpy.context.collection.objects.link(copy)
bpy.ops.object.camera_add(location=(0,-19,20))
cam = bpy.context.object
cam.rotation_euler = (Vector((0,0,2.7))-cam.location).to_track_quat('-Z','Y').to_euler()
cam.data.type = 'ORTHO'
cam.data.ortho_scale = 32
bpy.context.scene.camera = cam
bpy.ops.object.light_add(type='SUN',rotation=(.4,-.55,-.3))
bpy.context.object.data.energy = 2.7
bpy.context.scene.world = bpy.data.worlds.new('Studio')
bpy.context.scene.world.color = (.42,.48,.61)
for area in bpy.context.screen.areas:
    if area.type == 'VIEW_3D':
        area.spaces.active.region_3d.view_perspective = 'CAMERA'
        area.spaces.active.shading.color_type = 'VERTEX'
bpy.ops.object.select_all(action='DESELECT')
bpy.ops.wm.save_as_mainfile(filepath=str(out/'wheel.blend'),compress=True)
