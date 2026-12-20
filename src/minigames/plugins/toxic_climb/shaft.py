"""Blender 5.2: blender -b --factory-startup --python-exit-code 1 -P shaft.py"""
import json
from pathlib import Path
from math import sin, cos, tau, pi
import bpy
import bmesh
from mathutils import Vector

out = Path(__file__).resolve().parent
spec = json.loads((out/'shaft.json').read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
ink, iron, silver, gold, ivory = '182439', '374963', '93adbe', 'ffb126', 'fff6bf'
paint = bpy.data.materials.new('Powder coat')
rise, depth, stride = (spec[k] for k in ('rise','depth','stride'))
length = stride*(len(spec['rows'])-1)
paint.use_nodes = True
tree = paint.node_tree
shader = tree.nodes.get('Principled BSDF')
shader.inputs['Roughness'].default_value = .64
colors = tree.nodes.new('ShaderNodeVertexColor')
colors.layer_name = 'Enamel'
tree.links.new(colors.outputs['Color'], shader.inputs['Base Color'])


class Part:
    # Model in game space; convert to Z-up only when emitting Blender vertices.
    def __init__(self, detailed=False):
        self.detailed = detailed
        self.vertices, self.faces, self.colors = [], [], []

    def loft(self, rings, color):
        first = len(self.vertices)
        n = len(rings[0])
        self.faces.append(tuple(range(first, first+n)))
        for i, ring in enumerate(rings):
            offset = len(self.vertices)
            self.vertices.extend((x, -z, y) for x,y,z in ring)
            gain = .72 if i == 0 else 1
            self.colors.extend([tuple(v*gain/255 for v in bytes.fromhex(color))+(1,)]*n)
            if i:
                for j in range(n):
                    a, b = offset+j, offset+(j+1)%n
                    self.faces.append((a-n, b-n, b, a))
        self.faces.append(tuple(range(offset, offset+n)))

    def box(self, x,y,z,w,h,d,c, angle=0, bevel=.042):
        if not self.detailed or min(w,h,d)<.115:
            u,v = w/2,h/2
            corners = [(-u,-v),(u,-v),(u,v),(-u,v)]
            self.loft([[(x+a*cos(angle)-k*sin(angle),y+a*sin(angle)+k*cos(angle),z+dz)
                        for a,k in corners] for dz in [-d/2,d/2]],c)
            return
        b = min(bevel,w*.22,h*.22,d*.22)
        rings = []
        for dz,inset in [(-d/2,0),(d/2-b,0),(d/2,b)]:
            u, v = w/2-inset, h/2-inset
            corners = [(-u+b,-v),(u-b,-v),(u,-v+b),(u,v-b),(u-b,v),(-u+b,v),(-u,v-b),(-u,-v+b)]
            rings.append([(x+a*cos(angle)-k*sin(angle),y+a*sin(angle)+k*cos(angle),z+dz) for a,k in corners])
        self.loft(rings,c)

    def tube(self,x,y,z,r,length,c,axis='z',n=16):
        def point(a,t):
            u,v = r*cos(a),r*sin(a)
            if axis == 'y': return x+u,y+t,z+v
            if axis == 'x': return x+t,y+u,z+v
            return x+u,y+v,z+t
        self.loft([[point(i*tau/n,t) for i in range(n)] for t in [-length/2,length/2]],c)

    def atom(self,x,y,z,r):
        self.tube(x,y,z,r,.04,'ffda38',n=32)
        self.tube(x,y,z+.035,r*.16,.04,ink)
        for i in range(3):
            angles = [(i*4+j/6)*pi/6 for j in range(13)]
            arc = [(x+cos(a)*r*k,y+sin(a)*r*k) for k,seq in [(.83,angles),(.26,reversed(angles))] for a in seq]
            self.loft([[(u,v,z+dz) for u,v in arc] for dz in (.023,.046)],ink)

    def build(self,name,pos=(0,0,0)):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.vertices,[],self.faces)
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
        bm.to_mesh(mesh)
        bm.free()
        layer = mesh.color_attributes.new(name='Enamel',type='BYTE_COLOR',domain='POINT')
        for item,c in zip(layer.data,self.colors): item.color_srgb = c
        mesh.color_attributes.active_color = layer
        mesh.materials.append(paint)
        obj = bpy.data.objects.new(name,mesh)
        bpy.context.collection.objects.link(obj)
        obj.location = pos[0],-pos[2],pos[1]
        return obj


def platform(level,x,w,kind):
    p = Part(True)
    u = w/2
    if kind == 'crate':
        p.box(0,-.81,-1.17,w-.08,1.48,2,'904020')
        for i in range(6):
            p.box((i-2.5)*(w-.28)/6,-.8,-.15,(w-.28)/6-.026,1.18,.11,['ca622e','de7c37'][i%2])
        for side in (-1,1):
            p.box(0,-.8,-.056,w-.18,.16,.12,'ffb453',side*.98/w)
            p.box(side*(u-.16),-.8,-.07,.23,1.39,.22,'ffae52')
            for yy in [-.28,-1.32]: p.tube(side*(u-.16),yy,.054,.055,.04,iron,n=8)
        p.box(0,-1.48,-.99,w,.19,2.07,'f69a47')
        p.box(0,-.8,.04,.58,.52,.07,'813919')
        for side in [-1,1]: p.box(side*.1,-.78,.09,.32,.095,.035,ivory,-side*.72)
    elif kind == 'drums':
        r = (w-.14)/4
        for side in [-1,1]:
            a = side*u/2
            p.tube(a,-.9,-r-.09,r,1.55,'f98721','y',24)
            for y in [-.23,-.54,-1.26,-1.56]: p.tube(a,y,-r-.09,r+.026,.105,ink,'y',24)
            p.atom(a,-.9,-.04,.335)
        p.box(0,-1.69,-1,w,.16,1.95,iron)
    elif kind in ('cargo','motor'):
        motor = kind == 'motor'
        body,trim = ('ae3568','fc6281') if motor else ('087888','27d2cf')
        p.box(0,-.78,-1.18,w,1.43,2.15,body,bevel=.12)
        for side in [-1,1]:
            p.box((u-.15)*side,-.79,-.08,.22,1.27,.18,trim)
            for y in [-.31,-1.27]: p.box((u-.15)*side,y,.03,.14,.09,.075,ivory)
        if motor:
            p.box(.47,-.8,-.045,1,.93,.18,ink)
            for i in range(5): p.box(.47,-.49-i*.15,.06,.82,.072,.08,silver)
            for r,z,c in [(.56,0,iron),(.42,.086,ink),(.26,.13,gold),(.12,.19,ivory)]:
                p.tube(-.57,-.79,z,r,.12,c,n=12)
        else:
            for i in range(8): p.box((i-3.5)*(w-.6)/8,-.81,-.084,(w-.6)/16,1.12,.15,'10acaf')
            p.box(.16*w,-.69,.02,.65,.44,.055,ivory)
            for i in range(6): p.box(.16*w-.21+i*.08,-.69,.06,.045 if i%2 else .024,.29,.04,ink)
        p.box(0,-1.46,-.97,w,.16,2.05,trim)
    else:
        p.box(0,-.57,-1,w,1.02,2.16,iron)
        p.box(0,-.58,.08,w-.08,.54,.085,ink)
        for i in range(-int(u/.62)+1,int(u/.62)):
            p.box(i*.62,-.58,.142,.32,.57,.055,gold if kind=='dock' else '46ffba',-.51)
        for side in [-1,1]:
            p.box(side*(u-.25),-.59,.14,.48,.86,.19,silver)
            p.tube(side*(u-.25),-.6,.25,.13,.06,ink,n=8)
        p.box(0,-1.05,-1,w-.2,.18,2.13,ink)
        if level == 0:
            for i in range(-3,4): p.box(i*2,-2,-1.5,1.58,2,2,iron)
        if kind == 'rescue':
            for side in [-1,1]:
                p.tube(side*(u-.16),1.41,-2,.075,3.13,silver,'y')
                p.box(side*(u-.68),2.53,-2,1.07,.78,.1,'16be89')
                for angle in [0,pi/2]: p.box(side*(u-.68),2.53,-1.9,.54,.16,.08,'ffffff',angle)
    p.box(0,-.178,-1.18,w,.15,2.47,ink)
    p.box(0,-.061,-1.15,w,.122,2.52,'ffc654' if kind!='rescue' else '5affcd')
    top = {'crate':'bc632e','motor':'cf426a','drums':'e6801e','cargo':'148c9c','rescue':'188673'}.get(kind,'48637c')
    count = round(w/.62)
    for i in range(count):
        p.box(((i+.5)/count-.5)*(w-.24),-.055,-1.15,(w-.24)/count-.018,.13,2.25,top)
    for side in [-1,1]:
        p.box(side*(u-.18),-.69,-1.18,.31,1.31,2.31,iron if kind!='crate' else 'ee9448')
        for z in [-2.2,-.1]: p.tube(side*(u-.18),.025,z,.067,.04,ivory,'y',8)
    for side in [-1,1]: p.box((u-.23)*side,-.071,.121,.33,.09,.06,ivory)
    # Extend each stack all the way into the tank, including the back and side faces.
    p.detailed = False
    for k in range(1,level+2):
        y = -k*rise-.85
        color = ['225e72','a84532','465772','835434'][(k+level+int(x))%4]
        p.box(0,y,-1.15,w-.12,1.71,2.37,color)
        p.box(0,y+.78,-1.15,w-.04,.14,2.47,ink)
        for s in [-1,1]:
            p.box(s*(u-.17),y,-1.15,.23,1.62,2.49,iron)
            p.box(0,y,-1.15+s*1.2,w-.6,.11,.07,iron,s*.98/w)
    obj = p.build(f'Level_{level:02}_{kind}',(x,level*rise,-level*stride))
    for v in obj.data.vertices: v.co.y = (v.co.y-1.15)*depth/2.52
    obj.data.update()


def ramp(level,a,b,w):
    planks = Part(True)
    gap = stride-depth
    count = round(w/.46)
    for j in range(count):
        x = w*((j+.5)/count-.5)
        planks.box(x,-.09,-gap/2,w/count-.02,.19,gap,['dd8c42','f3ab58','d9803e'][j%3])
        for z in [-.25,.25-gap]: planks.tube(x,.023,z,.044,.032,ink,'y',8)
        for n in range(2):
            planks.box(x+(n-.5)*.13,.009,-1.12-n*1.64,.021,.015,1+.11*(j%3),'ae622f')
    for s in [-1,1]:
        planks.box(s*(w/2-.08),-.032,-gap/2,.145,.14,gap,'ffe06a')
        for z in [-.4,-gap+.4]: planks.box(s*(w/2-.08),.048,z,.15,.054,.29,iron)
    for z in [-.2,-gap+.2,-gap/2]: planks.box(0,-.235,z,w,.14,.22,'773925')
    # Two painted direction chevrons on the slope.
    for z in [-1.72,-2.25]:
        for s in [-1,1]:
            quad = [(0,z-.33),(s*.5,z),(s*.5,z+.22),(0,z-.11)]
            planks.loft([[(x,h,d) for x,d in quad] for h in [.024,.035]],'fff7cc')
    obj = planks.build(f'Ramp_{level:02}',(a,level*rise,-level*stride-depth/2))
    for v in obj.data.vertices:
        t = v.co.y/gap
        v.co.x += (b-a)*t
        v.co.z += rise*t
    obj.data.update()
    # Paint a short run-up at the foot of each board, visible before the lip.
    approach = Part()
    for s in (-1,1):
        for k in range(3): approach.box(s*(w/2-.1),.03,.25+k*.4,.1,.016,.25,'ffea80')
    approach.build(f'Guide_{level:02}',(a,level*rise,-level*stride-depth/2))


for i,row in enumerate(spec['rows']):
    for item in row['boxes']: platform(i,*item)
    for item in row['boards']: ramp(i,*item)

wall, works, lights = Part(), Part(), Part()
wall.box(0,22,-10,140,118,1,'142335')
for j in range(7):
    h = j*7.05
    for i in range(-3,4):
        x = i*6.4
        wall.box(x,h,-8.7,6.29,6.96,.64,'31465d' if (i+j)%2 else '2c4257',bevel=.23)
        wall.box(x,h,-8.36,5.88,6.41,.22,'203349',bevel=.17)
        for k in range(6): wall.box(x,h+2.55-k,-8.25,5.6,.91,.11,'293e52')
    wall.box(0,h-3.4,-7.8,48,.38,.52,ink)
    for side in [-1,1]:
        x = side*6.35
        for r,z,c in [(2.75,-7.9,ink),(2.51,-7.7,'52667b'),(2.32,-7.5,ink),(2.16,-7.4,'0e1e30')]:
            wall.tube(x,h,z,r,.32,c,n=40)
        fan = Part()
        for k in range(8):
            a = k*tau/8
            fan.box(1.21*cos(a),1.21*sin(a),0,1.68,.63,.11,'354f64',a+.27,.12)
        fan.tube(0,0,.14,.54,.38,'1f3342')
        fan.tube(0,0,.37,.32,.09,'566879')
        fan.build('Turbine',(x,h,-7.1-length-4))
        for k in range(6):
            a = k*tau/6
            lights.box(x+2.42*cos(a),h+2.42*sin(a),-7.44,.12,.48,.09,'59d8ee',a)
        for dx,c,r in [(9.5,'386782',.6),(10.8,'ba5427',.42),(11.8,'556578',.25),(13.6,'3a5466',.95)]:
            works.tube(side*dx,h,-4.9,r,7.06,c,'y')
            for y in [h-3,h+2]: works.tube(side*dx,y,-4.9,r+.115,.24,iron,'y')
        works.box(side*8.95,h,-2.9,.67,7.06,1.2,ink)
        works.box(side*8.95,h,-2.22,.46,7.06,.21,'536075')
        for y in [h-2,h+1]:
            works.box(side*8.95,y,-2,.55,1.65,.36,ink)
            lights.box(side*8.95,y,-1.8,.19,1.34,.1,'ffb445')
        works.box(side*12.7,h,-2,1.15,7.06,1.5,ink)
        for i in range(5): works.box(side*12.7,h+i*.71-1.45,-1.23,.87,.31,.1,'c27825',side*.43)
    wall.tube(0,h,-7.55,1.41,.34,ink,n=32)
    wall.atom(0,h,-7.33,1.16)
    for side in [-1,1]:
        wall.box(side*2.8,h,-6.9,.51,7.06,.65,'152537')
        wall.box(side*2.8,h,-6.48,.24,7.06,.28,'40556a')
        for k in range(2):
            x = side*(1.5+k*2.86)
            y = h-3.18
            wall.box(x,y,-5,2.8,1.7,1.85,'354357')
            for sign in (-1,1): wall.box(x,y,-4.02,2.9,.16,.15,'536074',sign*.48)
            wall.box(x,y+.88,-4.94,2.85,.17,2,'485161')
wall.build('Reactor',(0,0,-length-4))
works.build('ServicePipes',(0,0,-length-4))
lights.build('Worklights',(0,0,-length-4))

# Enclosed waste transfer hall, with alternating bays and a travelling overhead crane.
hall, neon, pipe = Part(), Part(), Part()
hall.box(0,22,14,46,58,1,'243650')
hall.box(0,43,-length/2,44,1,length+34,'233149')
for j in range(-1,14):
    z = -j*stride
    hall.box(0,40,z,41,1,.9,iron)
    neon.box(0,39.41,z,22,.14,.55,'e2fcff')
    for s in [-1,1]:
        hall.box(s*18,20,z,1,53,stride,'25364e' if j%2 else '2b4357')
        hall.box(s*16.8,20,z+4,1.4,51,1,ink)
        hall.box(s*16,20,z+4,.42,51,.62,'526782')
        for h in [3,12,21,30,39]:
            hall.box(s*17,h,z,.78,7.25,7.45,'14283c')
            for k in range(6): hall.box(s*16.53,h-2.6+k,z,.26,.86,6.9,'344b61')
            hall.box(s*15.75,h,z+4,.49,4.28,.85,ink)
            neon.box(s*15.45,h,z+4,.13,3.88,.37,'6cfff9' if j%3 else 'ffad2f')
            pipe.tube(s*15.3,h-3.68,z,.46,stride,'aa4923' if h%2 else '376886')
            for dz in [-3.2,3.2]: pipe.tube(s*15.3,h-3.68,z+dz,.55,.22,iron)
        if j%2==0:
            pipe.tube(s*14.2,19,z,.75,47,'385a71','y')
            for k in range(9): pipe.tube(s*14.2,k*5,z,.86,.29,iron,'y')
        for k in range(max(1,j//2+1)):
            hall.box(s*14.9,1.08+k*2.22,z-2,3.5,2.2,3.6,['97462c','355b68','364663'][(k+j)%3])
            for dz in [-1.55,1.55]: hall.box(s*14.9,1.08+k*2.22,z-2+dz,3.65,2.22,.22,iron)
    if j in [3,8,12]:
        h = 13+1.8*j
        hall.box(0,h,z,33,1.24,1.54,'ce651a')
        for dy in [-.64,.64]: hall.box(0,h+dy,z,34,.22,1.7,gold)
        for k in range(-7,8): hall.box(k*2,h,z+.83,.65,1.29,.15,ink,-.44)
        hall.box(0,h-.82,z,3.1,1.48,2.4,iron)
        hall.atom(0,h-.86,z+1.23,.62)
        for s in [-1,1]: neon.box(s*6,h-.86,z,4,.15,.42,'ffefac')
hall.build('Warehouse')
neon.build('WorklightsHall')
pipe.build('Manifold')

for side in [-1,1]:
    hose = Part()
    hose.tube(side*11.85,1.46,-.91,.68,4.3,'547185','x',24)
    hose.tube(side*10,1.09,-.91,.78,1.76,'526581','y',24)
    for h,c in [(.22,ink),(.42,gold),(1.87,iron)]: hose.tube(side*10,h,-.91,.9,.21,c,'y',24)
    for x in [10.9,11.27,12.8]: hose.tube(side*x,1.46,-.91,.76,.17,ink,'x')
    hose.atom(side*10,1.16,-.073,.46)
    jet = Part()
    jet.tube(0,1.26,0,.65,2.52,'a1fc24','y',24)
    for j in [1,4,7,10,12]:
        h = j*rise+3.3
        hose.build('Outfall',(0,h,-j*stride))
        pipeEnd = jet.build('Discharge',(side*10,spec['startWater'],-j*stride-.91))
        pipeEnd.scale.z = (h+.32-spec['startWater'])/2.52

pool = Part()
pool.box(0,-.1,0,44,.2,length+36,'7aee19')
pool.build('Effluent',(0,spec['startWater'],-length/2))
bpy.context.view_layer.update()
bpy.ops.export_scene.gltf(filepath=str(out/'shaft.glb'),export_format='GLB',export_yup=True,
    export_meshopt_compression_enable=True,export_vertex_color='ACTIVE',export_texcoords=False,export_animations=False)
bpy.ops.object.camera_add(location=(2,-8,5))
camera = bpy.context.object
camera.rotation_euler = (Vector((0,6,1.5))-camera.location).to_track_quat('-Z','Y').to_euler()
camera.data.lens = 26
bpy.context.scene.camera = camera
bpy.ops.object.light_add(type='SUN',rotation=(.65,-.5,.3))
bpy.context.object.data.energy = 3.2
for area in bpy.context.screen.areas:
    if area.type == 'VIEW_3D':
        area.spaces.active.region_3d.view_perspective = 'CAMERA'
        area.spaces.active.shading.color_type = 'VERTEX'
bpy.ops.object.select_all(action='DESELECT')
bpy.ops.wm.save_as_mainfile(filepath=str(out/'shaft.blend'),compress=True)
