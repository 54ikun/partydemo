"""blender -b --factory-startup --python-exit-code 1 -P forge.py"""
import json
from math import cos, sin, pi, radians, tau
from pathlib import Path
from random import Random

import bpy
import bmesh
from mathutils import Vector

out = Path(__file__).resolve().parent
spec = json.loads((out / 'arena.json').read_text())
rng = Random(31)
R = rng.uniform
W = spec['width'] / 2
back, front, lava = spec['edge'], spec['front'], spec['lava']
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0


def surface(name, metal=0, rough=.76, hot=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    bsdf = tree.nodes.get('Principled BSDF')
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    paint = tree.nodes.new('ShaderNodeVertexColor')
    paint.layer_name = 'Paint'
    paint.location = (-490, 290)
    tree.links.new(paint.outputs['Color'], bsdf.inputs['Base Color'])
    if hot:
        tree.links.new(paint.outputs['Color'], bsdf.inputs['Emission Color'])
        bsdf.inputs['Emission Strength'].default_value = 1.8
    return mat


stone = surface('Andesite')
metal = surface('Hammered alloy', .39, .32)
fire = surface('Incandescent', hot=True)


def rgb(value, gain=1):
    return tuple(min(1, int(value[i:i + 2], 16) * gain / 255) for i in (0, 2, 4)) + (1,)


class Batch:
    """Build local Y-up mesh islands, joined by material for mobile draw cost."""
    def __init__(self):
        self.verts, self.faces, self.colors = [], [], []

    def solid(self, rings, color, gains=None):
        n, start = len(rings[0]), len(self.verts)
        for i, ring in enumerate(rings):
            self.verts.extend((x, -z, y) for x, y, z in ring)
            self.colors.extend([rgb(color, gains[i] if gains else 1)] * n)
            if not i:
                self.faces.append(tuple(range(start, start + n)))
            else:
                for j in range(n):
                    a, b = start + j, start + (j + 1) % n
                    self.faces.append((a, b, b - n, a - n))
            start += n
        self.faces.append(tuple(reversed(range(start - n, start))))

    def slab(self, x, y, z, w, h, d, color, bevel=.04, cut=.1, turn=0):
        rings = []
        bevel = min(bevel, w * .16, d * .16, h * .4)
        for dy, offset in [(-h, 0), (-bevel, 0), (0, bevel)]:
            u, v = w / 2 - offset, d / 2 - offset
            c = min(cut, u * .84, v * .84)
            corners = [(-u+c,-v),(u-c,-v),(u,-v+c),(u,v-c),(u-c,v),(-u+c,v),(-u,v-c),(-u,-v+c)]
            rings.append([(x + a*cos(turn) - b*sin(turn), y + dy, z + a*sin(turn) + b*cos(turn)) for a,b in corners])
        self.solid(rings, color, [.48, .94, 1.06])

    def spindle(self, origin, axis, profile, color, sides=8, phase=0, gains=None):
        normal = Vector(axis).normalized()
        a = normal.orthogonal().normalized()
        b = normal.cross(a)
        circle = [a*cos(phase+i*tau/sides) + b*sin(phase+i*tau/sides) for i in range(sides)]
        self.solid([[Vector(origin) + normal*s + point*r for point in circle] for s,r in profile], color, gains)

    def column(self, x, z, profile, color, n=8, **opts):
        self.spindle((x,0,z), (0,1,0), profile, color, n, **opts)

    def ring(self, x, y, z, radius, thickness, color, sides=32):
        for i in range(sides):
            a = tau*i/sides
            self.slab(x+radius*cos(a), y, z+radius*sin(a), thickness, .016, radius*tau/sides*1.02, color, .002, .006, a)

    def mesh(self, name, material, pos=(0,0,0)):
        data = bpy.data.meshes.new(name)
        data.from_pydata(self.verts, [], self.faces)
        bm = bmesh.new()
        bm.from_mesh(data)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(data)
        bm.free()
        paint = data.color_attributes.new(name='Paint', type='BYTE_COLOR', domain='POINT')
        for v, c in zip(paint.data, self.colors):
            v.color_srgb = c
        data.color_attributes.active_color = paint
        obj = bpy.data.objects.new(name, data)
        obj.location = (pos[0], -pos[2], pos[1])
        data.materials.append(material)
        bpy.context.collection.objects.link(obj)
        return obj


def deck():
    rock, trim, light = Batch(), Batch(), Batch()
    # One continuous span: the feed end must never be visible at screen right.
    rows, dz = 24, (front-back)/8
    depth = rows*dz
    mid = back+depth/2
    rock.slab(0,-.18,mid,2*W,3,depth,'28243d',.09,.27)
    rock.slab(0,-.36,mid,2*W+.12,.18,depth+.12,'69434c',.03,.28)
    trim.slab(0,-.6,mid,2*W+.15,.08,depth+.13,'d7823e',.02,.2)
    # A paved bridge, with staggered joints, worn corners and mineral flecks.
    for i in range(rows):
        z = back + (i+.5)*dz
        steps = [-W+.58] + [j*1.95 + (.47 if i%2 else -.47) + R(-.08,.08) for j in range(-3,4)] + [W-.58]
        for l,r in zip(steps,steps[1:]):
            color = rng.choice(['74738b','76788f','7d7d93','828199','76758b','88869a'])
            rock.slab((l+r)/2,0,z,r-l-.018,.31,dz-.02,color,.046,R(.045,.115))
            for _ in range(rng.randrange(1,4)):
                rock.slab(R(l+.14,r-.14),.002,z+R(-.53,.53),R(.05,.2),.01,R(.025,.085),rng.choice(['69677f','9693a5']),.001,.03,R(-.5,.5))
    for s in (-1,1):
        for i in range(rows):
            z = back + (i+.5)*dz
            rock.slab(s*(W-.27),.062,z,.55,.47,dz-.025,'45425c',.05,.09)
            trim.slab(s*(W-.34),.07,z,.065,.03,dz-.13,'e6ac69',.006,.01)
            for t in (-1,1):
                trim.column(s*(W-.16),z+t*.45,[(.06,.08),(.105,.065)],'f4be73',6)
            for t in (-1,1):
                trim.slab(s*(W-1.34+t*.16),.012,z,.38,.024,.09,'e4ad73',.004,.018,s*t*.63)
        trim.slab(s*(W-.61),.01,mid,.055,.02,depth-.1,'f4c896',.002,.01)
        for j in range(3):
            trim.slab(s*(W-.98-j*.23),.018,back+.38,.18,.02,.18,'f5b543',.002,.02,pi/4)
    # The inlaid arrows follow the drum travel toward the lava.
    for rad,w,color in [(1.69,.038,'caa376'),(1.52,.098,'e8b364'),(1.13,.06,'514461')]:
        trim.ring(0,.014,3.5,rad,w,color)
    for i in range(12):
        a = i*pi/6
        trim.slab(1.32*cos(a),.022,3.5+1.32*sin(a),.17,.016,.17,'ffd476',.002,.02,a+pi/4)
    for s in (-1,1):
        for z in (3.28,3.72):
            trim.slab(s*.34,.025,z,.82,.025,.14,'eab36b',.01,.045,s*.58)
    rock.slab(0,.027,back+.19,2*W-1.25,.1,.37,'302338',.03,.055)
    for i in range(-16,17):
        trim.slab(i*.39,.039,back+.19,.19,.025,.37,'ff9632',.004,.012,-.48)
    light.slab(0,.037,back+.41,2*W-1.2,.03,.052,'ff6721',.004,.01)
    # Buttresses, iron bands and glowing furnace slits on the exposed side.
    for i in range(rows):
        z = back + (i+.5)*dz
        rock.slab(-W,-.53,z,.45,2.55,dz-.038,'51435e',.056,.045)
        rock.slab(-W-.15,-.66,z,.38,1.89,dz-.2,'352b43',.07,.08)
        trim.slab(-W-.17,-.6,z,.42,.13,dz-.14,'c37d3c',.015,.04)
        for j in range(-1,2):
            rock.slab(-W-.344,-.91,z+j*.234,.055,.84,.18,'221a2b',.008,.015)
            light.slab(-W-.38,-1.06,z+j*.234,.04,.67,.08,'ff6921',.008,.01)
        trim.spindle((-W-.36,-.8,z),(1,0,0),[(-.047,.075),(0,.09)],'ffca6c',6)
    for i in range(-6,7):
        rock.slab(i*1.1,-.47,back,1.075,2.65,.44,'423451',.06,.09)
        light.slab(i*1.1,-.62,back-.23,.12,1.5,.05,'ff6521',.008,.02)
    rock.mesh('Bridge',stone)
    trim.mesh('Inlays',metal)
    light.mesh('Coals',fire)


def drum(high):
    b = Batch()
    dark, band, base, rim, tip = (['643016','9a4d0c','ffac09','ffdc42','fff29a'] if high else
                                  ['202639','465677','a2b6ce','e0edff','f6ffff'])
    def shaft(x, w, r, shade, bevel=.022):
        b.spindle((x,0,0),(1,0,0),[(-w/2,r-bevel),(-w/2+bevel,r),(w/2-bevel,r),(w/2,r-bevel)],shade,16)
    shaft(0,15.82,.205,dark)
    for i in range(-4,5):
        x = i*1.68
        shaft(x,1.61,.263,base)
        for s in (-1,1):
            shaft(x+s*.715,.075,.278,rim,.012)
        for j in range(3):
            for k in range(6):
                a = k*tau/6 + (j%2)*pi/6
                axis = (0,cos(a),sin(a))
                origin = (x+(j-1)*.48,0,0)
                b.spindle(origin,axis,[(.237,.136),(.275,.124),(.294,.098)],band,6)
                b.spindle(origin,axis,[(.278,.105),(spec['radius'],.009)],tip,6,gains=[.84,1])
        shaft(x+.84,.12,.291,band)
    for s in (-1,1):
        shaft(s*7.56,.12,.29,band)
        shaft(s*7.72,.29,.35,dark,.042)
        shaft(s*7.72,.135,.372,rim)
        shaft(s*7.94,.2,.24,base)
        shaft(s*8.07,.1,.159,band)
        shaft(s*8.14,.09,.1,rim)
    b.mesh('Gold' if high else 'Silver',metal,(0,spec['gold' if high else 'silver'],7.8 if high else 2.5))


def cavern():
    cliff, streams, bronze = Batch(), Batch(), Batch()
    lake = Batch()
    lake.slab(0,lava,0,170,1,170,'fe4812')
    lake.mesh('Lake',fire)
    basalt = ['423653','30213b','291f38','50334a','392e50']
    # Keep the drop zone empty and sink the foreground beneath the deck.
    for _ in range(320):
        x,z = R(-33,22),R(-26,22)
        if -W-2<x<W+2 and z>back-3:
            continue
        near = x<W and z>-11
        r = R(.32,1.77) if not near else R(.17,.86)
        h = R(-1.8,3.1) if not near else R(lava+.06,lava+.73)
        if x < -W: h = min(-.95,h)
        cliff.column(x,z,[(-3.2,r), (h-.16*r,r*.96), (h,r*.82)],rng.choice(basalt),rng.randint(5,7),phase=R(0,6),gains=[1.65,.8,1.1])
    for i in range(-15,16):
        x,z = W+6+R(-1.1,1.1), i*2.75
        h = R(7.5,18)
        cliff.column(x+4,z,[(-3,3.7),(44,3.7)],'201b32',7)
        cliff.column(x,z,[(-3,2.31),(h-.28,2.12),(h,1.86)],rng.choice(basalt),7,gains=[1.5,.48,.74])
        if i % 6 == 3:
            # A broad lip spills over the cliff and splits into hot rivulets.
            fall = W+2.35
            for j,c in enumerate(['e74213','ff7711','ffb929']):
                streams.slab(fall-j*.08,h-.13,z,.26,h-lava,2.12-j*.55,c,.04,.07)
            for k in range(12):
                v = (k%6-2.5)*.32
                y = R(lava+1,h)
                streams.slab(fall-.31,y,z+v,.08,R(.43,2.4),R(.04,.12),'ffed85' if abs(v)<.52 else 'ffad31',.014,.02)
            for _ in range(17):
                streams.column(fall-R(.14,1.05),z+R(-1.2,1.2),[(lava-.1,.39),(lava+R(.1,.98),.04)],rng.choice(['ff9325','ffcc43','ff6b17']),5)
        else:
            h = R(.2,3.9)
            cliff.column(x-1.57,z,[(-3,1.68),(h-.24,1.58),(h,1.34)],rng.choice(basalt),7,gains=[1.8,.68,.92])
    for i in range(-14,16):
        h = R(.2,5.5)
        cliff.column(-W-1.8*i,back-11+R(-.8,.8),[(-3,1.8),(h-.24,1.55),(h,1.34)],rng.choice(basalt),6)
    for s in (-1,1):
        x, z, h = W+1.94, back-.64 if s<0 else front+.74, 1.28
        for dy,w,d,c in [(-.46,1.33,4,'3c334f'),(-.3,1.62,.24,'696078'),(-.12,1.55,.18,'28213b'),(0,1.66,.13,'857590')]:
            cliff.slab(x,h+dy,z,w,d,w,c,.065,.15)
        bronze.slab(x,h-.18,z,1.6,.071,1.6,'efa347',.012,.15)
        for f in (-1,1):
            for a in (-1,1):
                bronze.slab(x+f*.66,h-.49,z+a*.54,.11,2.8,.17,'cc8147',.012,.02)
        streams.slab(x-.68,h-.66,z,.076,1.65,.21,'ff8d16')
        bronze.column(x,z,[(h,.5),(h+.19,.43),(h+.56,.91),(h+.69,.93)],'bd6936',10)
        bronze.column(x,z,[(h+.6,.95),(h+.72,.95)],'ffd064',10)
        flame = Batch()
        for k in range(15):
            a = k*2.4
            r = R(.28,.57)
            dy = R(.62,1.37) if k else 1.96
            flame.spindle((r*cos(a),0,r*sin(a)),(-.24*cos(a),1,-.24*sin(a)),
                          [(0,.19),(.34,.24),(dy*.85,.096),(dy,.01)],rng.choice(['ff5815','ff9317','ffe868']),5,gains=[1.36,1,.9,.86])
        flame.mesh('FlameL' if s<0 else 'FlameR',fire,(x,h+.69,z))
        # Massive linked chains carry the braziers back into the cavern wall.
        for j in range(26):
            t = j/25
            p = Vector((x+t*6,1+6*t*t,z+s*6*t))
            a = Vector((6,12*t,s*6)).normalized()
            b = a.cross(Vector((0,1,0))).normalized()
            if j%2: b = a.cross(b)
            for k in range(10):
                theta = k*tau/10
                v = p + a*(.39*cos(theta)) + b*(.19*sin(theta))
                d = p + a*(.39*cos(theta+tau/10)) + b*(.19*sin(theta+tau/10))-v
                bronze.spindle(v,d,[(-.025,.061),(d.length+.025,.061)],'68526a',5)
    cliff.mesh('Caldera',stone)
    bronze.mesh('Foundry',metal)
    streams.mesh('Falls',fire)


deck()
cavern()
drum(False)
drum(True)
bpy.context.view_layer.update()
bpy.ops.export_scene.gltf(filepath=str(out/'forge.glb'),export_format='GLB',export_yup=True,export_meshopt_compression_enable=True,
                          export_vertex_color='ACTIVE',export_texcoords=False,export_animations=False)

# Save a framed source scene with editing lights; these are not part of the runtime GLB.
pitch = radians(spec['pitchDeg'])
target = Vector((0, -spec['center'], .78))
bpy.ops.object.camera_add(location=target + Vector((-cos(pitch),0,sin(pitch)))*60)
camera = bpy.context.object
camera.rotation_euler = (target-camera.location).to_track_quat('-Z','Y').to_euler()
camera.data.type = 'ORTHO'
camera.data.ortho_scale = spec['frameWidth']
bpy.context.scene.camera = camera
bpy.ops.object.light_add(type='SUN',location=(2,-6,12),rotation=(.44,-.41,.3))
bpy.context.object.data.energy = 3.4
bpy.context.scene.world = bpy.data.worlds.new('Volcanic dusk')
bpy.context.scene.world.color = (.095,.085,.16)
for area in bpy.context.screen.areas:
    if area.type == 'VIEW_3D':
        area.spaces.active.region_3d.view_perspective = 'CAMERA'
        area.spaces.active.shading.color_type = 'VERTEX'
bpy.ops.object.select_all(action='DESELECT')
bpy.ops.wm.save_as_mainfile(filepath=str(out/'forge.blend'),compress=True)
print('Forge:', [(obj.name, len(obj.data.vertices)) for obj in bpy.context.scene.objects if obj.type=='MESH'])
