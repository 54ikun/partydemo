"""Blender 5.2: blender -b --factory-startup --python-exit-code 1 -P caldera.py"""
from math import pi, tau, sin, cos
from mathutils import Vector
from random import Random
from pathlib import Path
import bpy,bmesh,json

out=Path(__file__).resolve().parent
course=json.loads((out/'terraces.json').read_text())
rand=Random(235)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version=0

def material(name):
    mat=bpy.data.materials.new(name);mat.use_nodes=True
    bsdf=mat.node_tree.nodes.get('Principled BSDF')
    v=mat.node_tree.nodes.new('ShaderNodeVertexColor');v.layer_name='Paint'
    mat.node_tree.links.new(v.outputs[0],bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value=.42
    return mat

paint=material('Molded foam'); magma=material('Molten orange')

class Batch:
    def __init__(self,transform=lambda x,y,z:(x,y,z)):
        self.tr=transform;self.verts=[];self.faces=[];self.colors=[];self.smooth=[]

    def loft(self,rings,col,shade=None,smooth=False):
        n=len(rings[0]);i=len(self.verts)
        self.faces.append(tuple(range(i,i+n)))
        for k,ring in enumerate(rings):
            for point in ring:
                x,y,z=self.tr(*point);self.verts.append((x,-z,y))
            self.colors.extend([tuple(min(1,c*(shade[k] if shade else 1)/255) for c in bytes.fromhex(col))+(1,)]*n)
            if k:
                for j in range(n):
                    a=i+j;b=i+(j+1)%n
                    if smooth:self.smooth.append(len(self.faces))
                    self.faces.append((a-n,b-n,b,a))
            i+=n
        self.faces.append(tuple(reversed(range(i-n,i))))

    def cylinder(self,x,y,z,r,h,c,n=24,b=.085):
        b=min(b,h*.28,r*.2)
        self.loft([[(x+rr*cos(j*tau/n),yy,z+rr*sin(j*tau/n)) for j in range(n)]
                   for yy,rr in [(y,r-b),(y+b,r),(y+h-b,r),(y+h,r-b)]],c,[.68,.84,1,1.06],True)

    def sphere(self,x,y,z,w,h,d,c,n=20):
        rings=[]
        for i in range(13):
            a=(i/12-.5)*3.13
            rings.append([(x+w*cos(a)*cos(j*tau/n),y+h*sin(a),z+d*cos(a)*sin(j*tau/n)) for j in range(n)])
        self.loft(rings,c,smooth=True)

    def box(self,x,y,z,w,h,d,c,b=.08):
        b=min(b,w*.23,h*.23,d*.23);rings=[]
        for yy,o in [(y-h/2,b),(y-h/2+b,0),(y+h/2-b,0),(y+h/2,b)]:
            u=w/2-o;v=d/2-o;q=b*.65
            rings.append([(x+a,yy,z+t) for a,t in [(-u+q,-v),(u-q,-v),(u,-v+q),(u,v-q),(u-q,v),(-u+q,v),(-u,v-q),(-u,-v+q)]])
        self.loft(rings,c,[.75,.88,1,1.05])

    def save(self,name,mat=paint,height=0):
        me=bpy.data.meshes.new(name);me.from_pydata(self.verts,[],self.faces)
        for i in self.smooth: me.polygons[i].use_smooth=True
        bm=bmesh.new();bm.from_mesh(me);bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces));bm.to_mesh(me);bm.free()
        attr=me.color_attributes.new(name='Paint',domain='POINT',type='BYTE_COLOR')
        for v,c in zip(attr.data,self.colors):v.color_srgb=c
        me.color_attributes.active_color=attr
        obj=bpy.data.objects.new(name,me);obj.location.z=height;me.materials.append(mat)
        bpy.context.collection.objects.link(obj)

def prop(index,item):
    kind,x,z,top,w,d,angle,c,*extra=item
    a=angle*pi/180; u=w/2;v=d/2; rise=extra[0] if extra else 0
    def pose(X,Y,Z):return (x+X*cos(a)-Z*sin(a),top+Y-rise*(Z+v)/d,z+X*sin(a)+Z*cos(a))
    m=Batch(pose); cream='fff2cf';metal='bddeee';ink='273555';brown='915436'
    def box(X,Y,Z,W,H,D,C,B=.055):m.box(X,Y,Z,W,H,D,C,B)
    def disk(y,r,h,C,n=32,b=.05):m.cylinder(0,y,0,r,h,C,n,b)
    def button(X,Y,Z,r,t,C):
        m.loft([[(X+cos(j*tau/24)*r*f,Y+sin(j*tau/24)*r*f,Z+dz) for j in range(24)]
                for dz,f in [(0,.95),(t*.6,1),(t,.94)]],C,[.65,.84,1],True)
    def diagonal(x1,y1,x2,y2,Z,thick,C):
        length=((x1-x2)**2+(y1-y2)**2)**.5;A=(y2-y1)/length*thick/2;B=(x1-x2)/length*thick/2
        m.loft([[(x1-A,y1-B,q),(x2-A,y2-B,q),(x2+A,y2+B,q),(x1+A,y1+B,q)] for q in [Z-.09,Z]],C,[.6,1])
    # Buried support is also built as separate boxes, so even side views read as a heap.
    h={'drum':3.48,'spool':2.87,'brick':2.33,'tire':2.05,'trunk':2.42,'case':1.96,'gold':2.04,
       'books':2.05,'speaker':4.48,'pallet':.76,'crate':3.1,'board':.22}[kind]
    if kind not in ('board','pallet'):
        bottom=-h; j=0
        support={35:9.96,36:7.8,37:10.4,38:13.35,39:14.8}.get(index,-.85)
        while bottom+top>support:
            b=rand.uniform(1.68,2.9);color=rand.choice(['cd7441','338c99','98605c','8860a7','bd8c62','436da8','c8604b'])
            if kind in ('drum','spool','tire'):
                disk(bottom-b,u*.88,b,color);disk(bottom-.22,u*.93,.18,ink)
            else:
                dx=rand.uniform(-.09,.09);dz=rand.uniform(-.12,.12)
                box(dx,bottom-b/2,dz,w-.21,b,d-.24,color,.11)
                box(dx,bottom-.17,dz,w-.14,.25,d-.18,'664855')
                box(dx,bottom-b/2,dz,.36,b-.06,d-.195,'dfb978')
                box(dx+w*.22,bottom-.62,dz+v-.112,.73,.46,.04,cream)
                for k in range(4):box(dx+w*.22-.22+k*.11,bottom-.62,dz+v-.08,.04,.25,.028,ink)
            bottom-=b;j+=1
    if kind in ('pallet','board'):
        box(0,-.22,0,w-.1,.34,d-.09,brown if not rise else '1949a8')
        n=15 if not rise else 4
        for j in range(n):
            X=(j+.5-n/2)*w/n
            box(X,-.082,0,w/n-.022,.164,d,c if j%3 else ('4689f7' if rise else 'e39b53'))
            for f in (-1,1):m.cylinder(X,0,(v-.2)*f,.05,.018,ink,10)
        if not rise:
            for X in [-u+.4,0,u-.4]:box(X,-.55,0,.76,.62,d-.11,brown)
            box(0,-.87,0,w,.2,d,'cd8642')
    elif kind=='crate':
        box(0,-h/2,0,w-.18,h-.18,d-.18,brown)
        for j in range(6):
            box((j-2.5)*w/6,-h/2,0,w/6-.025,h-.12,d-.11,c if j%2 else 'dc9952')
            box((j-2.5)*w/6,-.084,0,w/6-.025,.15,d-.14,'e5ab69')
        for f in (-1,1):
            box(f*(u-.16),-h/2,0,.32,h,d,'f7c788')
            box(0,-h/2+f*(h/2-.15),0,w,.3,d,'fac17b')
            diagonal(-u+.33,-h/2+f*(h/2-.33),u-.33,-h/2-f*(h/2-.33),v+.08,.24,'ffd08c')
            for t in (-1,1):button(f*(u-.16),-h/2+t*(h/2-.16),v,.064,.03,brown)
    elif kind=='books':
        for j,col in enumerate([c,'11a6a2','f1a537',c]):
            y=-h+j*h/4; t=h/4; off=rand.uniform(-.13,.13) if j<3 else 0
            box(off,y+t/2,0,w-.22,t-.115,d-.18,'fff0cc')
            for yy in [y+.04,y+t-.04]:box(off,yy,0,w,.08,d,col,.025)
            box(off-u+.11,y+t/2,0,.25,t,d,col)
            for f in (-1,1):box(off+f*w*.23,y+t/2,v-.084,w*.38,.018,.024,'d49e65')
            if j==3:
                box(.07,-.003,0,w*.62,.028,d*.52,'e8ae46');box(.07,.013,0,w*.59,.013,d*.48,col)
                box(0,.025,0,w*.24,.019,.13,cream)
        box(u*.56,-.3,v,.24,.44,.052,'ef3e54')
    elif kind in ('case','gold','trunk'):
        trim='ffcf48' if kind!='case' else 'd9ffff'
        box(0,-h/2,0,w,h,d,c,.18)
        box(0,-h*.43,0,w+.014,.13,d+.024,ink)
        for f in (-1,1):
            X=f*w*.325
            box(X,-h/2,0,.23,h+.054,d+.059,brown if kind=='gold' else ink,.04)
            box(X,-h*.43,v+.054,.42,.41,.15,trim);box(X,-h*.43,v+.14,.24,.2,.048,ink)
            for corner in (-1,1):box(f*(u-.23),-.24,corner*(v-.23),.5,.48,.51,trim,.085)
            box(f*.49,-h*.56,v+.148,.14,.34,.263,metal)
        box(0,-h*.6,v+.28,1.11,.16,.14,ink)
        if kind=='gold':
            box(0,-h*.36,v+.093,.69,.67,.15,'ffe083');button(0,-h*.34,v+.173,.137,.044,ink)
            box(0,-h*.395,v+.2,.127,.21,.09,ink)
            for k in range(3):box(0,.019,-.55+k*.55,1.56,.036,.07,cream)
        elif kind=='case':
            box(-u*.57,-h*.62,v+.063,.69,.46,.042,'fff6dc');button(-u*.57,-h*.62,v+.1,.167,.03,'ef6346')
    elif kind=='brick':
        box(0,-h/2,0,w,h,d,c,.14)
        for f in (-1,1):
            for k in (-1,1):m.cylinder(f*w*.24,-.05,k*d*.24,min(w,d)*.145,.19,c)
        box(0,-h+.12,0,w,.09,d,'602a52')
    elif kind=='drum':
        disk(-h,u-.095,h-.12,c,36,.12)
        for Y in [-h,-h*.67,-h*.32,-.14]:disk(Y,u,.12,ink if Y in (-h,-.14) else metal)
        disk(-.09,u*.9,.09,c);m.cylinder(.42*u,.005,.31*v,.22,.067,metal)
        m.cylinder(.42*u,.07,.31*v,.12,.025,ink)
        box(0,-h*.49,u-.071,.96,.77,.08,cream)
        for k in range(3):box(-.28+.27*k,-h*.49,u-.027,.134,.42,.03,'ec7042')
    elif kind=='spool':
        disk(-h,u,.26,'efbf7b');disk(-.24,u,.24,'ffd08c');disk(-h+.2,u*.77,h-.4,c)
        for j in range(14):disk(-h+.29+j*.163,u*.79,.128,c if j%2 else 'd96428')
        disk(-.03,.49,.052,brown);disk(.016,.24,.018,ink)
        for j in range(8):m.cylinder(u*.8*cos(j*pi/4),0,u*.8*sin(j*pi/4),.062,.019,brown,10)
    elif kind=='tire':
        for j in range(2):
            y=-h+j*h/2;disk(y,u*.96,h/2,c,32,.18)
            for k in range(28):
                A=k*tau/28; m.cylinder(u*.928*cos(A),y+.16,u*.928*sin(A),.14,.7,'1f2a42',7)
        disk(-.04,u*.72,.044,'162239');disk(-.01,u*.55,.04,'728398');disk(.022,u*.4,.016,ink)
        for j in range(6):m.cylinder(u*.315*cos(j*pi/3),.04,u*.315*sin(j*pi/3),.07,.017,metal,10)
    elif kind=='speaker':
        box(0,-h/2,0,w,h,d,c,.16);box(0,-h/2,v-.025,w-.28,h-.33,.087,ink)
        for Y,r in [(-h*.26,.57),(-h*.68,1.14)]:
            for k,(f,col) in enumerate([(1,'141d31'),(.91,'ff9750'),(.82,'334261'),(.64,'16203a'),(.39,'4c5f7b')]):
                button(0,Y,v+.05*k,r*f,.083,col)
        for f in (-1,1):box(f*u*.83,-.38,v+.07,.115,.115,.06,'79ffe0')
    m.save('Prop_%02d_%s'%(index,kind))

for index,item in enumerate(course['items']):prop(index,item)

# A toy skyline around the entire course, including the view behind the starting line.
blocks=Batch()
for ring,rad,n in [(0,36,29),(1,47,28),(2,59,25)]:
    for i in range(n):
        a=i*tau/n+ring*.45;x=cos(a)*rad;z=-sin(a)*rad
        h=rand.uniform(2,10)+ring*3+max(0,a-1.35)*4
        if .45<a<1.48: h*=.49
        r=rand.uniform(2.85,4.6);c=rand.choice(['51dfac','3cc1a2','69de7d','58b8eb','92d955','4bcecd'])
        blocks.cylinder(x,-6,z,r,h+6,c,28,.32)
        blocks.cylinder(x,h-1.6,z,r+.3,1.8,c,28,.27)
        blocks.cylinder(x,h-1.86,z,r+.08,.32,'288ea2',28,.08)
        blocks.cylinder(x,h-.39,z,r+.31,.17,'a9edc9',28,.04)
        blocks.cylinder(x,h+.12,z,r*.73,.53,'a4ef88',28,.18)
        if i%3==0:
            blocks.cylinder(x,h+.55,z,.32,3,'975181');blocks.sphere(x,h+3.32,z,1.65,2.6,1.65,'63e495')
blocks.save('Foam_forest')

def robot(i,a,rad,y,yaw):
    def pose(x,h,z):
        return rad*cos(a)+x*cos(yaw)+z*sin(yaw),h+y,-rad*sin(a)-x*sin(yaw)+z*cos(yaw)
    m=Batch(pose); yellow='ffbb29'; ink='182859'; mint='67ffef'
    m.cylinder(0,-y-6,0,2.6,y+6,'2084b3');m.cylinder(0,-.7,0,3.15,.85,'ff754d')
    m.sphere(0,1.5,0,2.76,2.95,2.48,yellow)
    m.sphere(0,1.46,2.12,1.88,1.92,.4,'fff2d2')
    m.sphere(0,1.57,2.46,.91,.91,.14,'ff6641')
    m.cylinder(0,3.42,0,2.56,.65,ink)
    m.sphere(0,6.08,0,3.55,3,3.05,yellow,36)
    m.sphere(0,6.02,1.78,3.06,2.19,1.45,'fff8df',36)
    m.sphere(0,6.1,1.96,2.85,2,1.43,ink,36)
    for f in (-1,1):
        m.sphere(1.17*f,6.3,3.22,.39,.75,.25,mint)
        m.sphere(3.3*f,6,0,.62,1.22,1.24,'ff713e')
        m.sphere(3.68*f,6,0,.35,.86,.87,'fff6bd')
        m.sphere(2.93*f,2.23,.36,.89,1.2,.88,ink)
        m.sphere(3.34*f,1.8,1.65,1.25,1.23,1.52,yellow)
        m.sphere(3.27*f,2.47,2.66,.78,.74,.71,'ffdf63')
    m.cylinder(0,8.72,0,.14,1.2,ink);m.sphere(0,10,0,.61,.61,.61,'ff4a56')
    m.save('Cheerbot_%d'%i)

for i in range(4):
    a=.99+i*pi/2
    robot(i,a,28,2+i*2.7,a-pi/2)
cloud=Batch()
for i in range(34):
    a=i*2.4;h=rand.uniform(16,57)
    for j in range(4):cloud.sphere(76*cos(a)+j*3,h+rand.uniform(-1,1),76*sin(a),5,rand.uniform(2,4.6),4,'fffafa',12)
cloud.save('Clouds')
lake=Batch();lake.box(0,-4,0,185,8,185,'ff4d13');lake.save('Lava',magma,course['start'])
bpy.context.view_layer.update()
bpy.ops.export_scene.gltf(filepath=str(out/'caldera.glb'),export_format='GLB',export_yup=True,
    export_meshopt_compression_enable=True,export_vertex_color='ACTIVE',export_texcoords=False,export_animations=False)
scene=bpy.context.scene
bpy.ops.object.camera_add(location=(25,-37,22));cam=bpy.context.object
cam.rotation_euler=(Vector((0,1,7))-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.lens=34;scene.camera=cam
bpy.ops.object.light_add(type='SUN',rotation=(.59,-.43,.62));bpy.context.object.data.energy=3.15
scene.world=bpy.data.worlds.new('Lagoon');scene.world.color=(.25,.59,.89)
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        area.spaces.active.region_3d.view_perspective='CAMERA';area.spaces.active.shading.color_type='VERTEX'
bpy.ops.object.select_all(action='DESELECT')
bpy.ops.wm.save_as_mainfile(filepath=str(out/'caldera.blend'),compress=True)
print('Toy heap:',len(scene.objects),'objects')
