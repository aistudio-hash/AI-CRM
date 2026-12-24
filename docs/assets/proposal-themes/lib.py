import bpy, bmesh, numpy as np, math, random, sys, os
from mathutils import Vector, Euler, Matrix
from math import pi, sin, cos
W, H = 20.0, 4.8
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene; s.render.engine = 'CYCLES'; s.cycles.device = 'CPU'; s.cycles.use_denoising = True
    s.cycles.max_bounces = 8; s.cycles.caustics_refractive = False; s.cycles.caustics_reflective = False; s.cycles.sample_clamp_indirect = 4
    s.view_settings.view_transform = 'AgX'; s.view_settings.look = 'AgX - Medium High Contrast'
    s.view_settings.exposure = .55
    w = bpy.data.worlds.new('w'); s.world = w; w.use_nodes = True
    return s
def world(col, k):
    n = bpy.context.scene.world.node_tree.nodes; b = next((x for x in n if x.type == 'BACKGROUND'), None)
    if b is None:
        b = n.new('ShaderNodeBackground'); o = n.new('ShaderNodeOutputWorld'); bpy.context.scene.world.node_tree.links.new(b.outputs[0], o.inputs[0])
    b.inputs[0].default_value = (*col, 1); b.inputs[1].default_value = k
def hx(h):
    c = [int(h[i:i+2], 16)/255 for i in (1, 3, 5)]; return tuple(v/12.92 if v <= .04045 else ((v+.055)/1.055)**2.4 for v in c)
def mat(name, col, rough=.5, metal=0., bump=0., scale=8., col2=None, cscale=None, detail=6, **kw):
    m = bpy.data.materials.new(name); m.use_nodes = True; nt = m.node_tree; p = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    c = hx(col) if isinstance(col, str) else col
    p.inputs['Base Color'].default_value = (*c, 1); p.inputs['Roughness'].default_value = rough; p.inputs['Metallic'].default_value = metal
    for k, v in kw.items(): p.inputs[k.replace('_', ' ')].default_value = v
    tc = nt.nodes.new('ShaderNodeTexCoord'); oi = nt.nodes.new('ShaderNodeObjectInfo')
    ad = nt.nodes.new('ShaderNodeVectorMath'); ad.operation = 'ADD'; nt.links.new(tc.outputs['Object'], ad.inputs[0]); 
    sc = nt.nodes.new('ShaderNodeVectorMath'); sc.operation = 'SCALE'; sc.inputs[0].default_value = (37, 19, 53); nt.links.new(oi.outputs['Random'], sc.inputs['Scale']); nt.links.new(sc.outputs[0], ad.inputs[1])
    def noise(s, d=detail):
        n = nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = s; n.inputs['Detail'].default_value = d; nt.links.new(ad.outputs[0], n.inputs['Vector']); return n
    if bump:
        n = noise(scale); b = nt.nodes.new('ShaderNodeBump'); b.inputs['Strength'].default_value = bump; b.inputs['Distance'].default_value = .05
        nt.links.new(n.outputs[0], b.inputs['Height']); nt.links.new(b.outputs[0], p.inputs['Normal'])
    if col2:
        n = noise(cscale or scale); r = nt.nodes.new('ShaderNodeValToRGB'); r.color_ramp.elements[0].position = .35; r.color_ramp.elements[1].position = .65
        r.color_ramp.elements[0].color = (*c, 1); r.color_ramp.elements[1].color = (*(hx(col2) if isinstance(col2, str) else col2), 1)
        nt.links.new(n.outputs[0], r.inputs[0]); nt.links.new(r.outputs[0], p.inputs['Base Color'])
    return m
def slate(a, b, spot, bump=.35, rough=.75):
    """a worn stone or concrete top: large clouds, fine grain, pale wear"""
    m = mat('slate', a, rough); nt = m.node_tree; p = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'); tc = nt.nodes.new('ShaderNodeTexCoord')
    def N(s, d, dist=0, sx=1):
        mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (sx, 1, 1); nt.links.new(tc.outputs['Object'], mp.inputs[0])
        n = nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = s; n.inputs['Detail'].default_value = d; n.inputs['Distortion'].default_value = dist; n.inputs['Roughness'].default_value = .65; nt.links.new(mp.outputs[0], n.inputs['Vector']); return n
    def ramp(n, x, y, c0, c1):
        r = nt.nodes.new('ShaderNodeValToRGB'); e = r.color_ramp.elements; e[0].position = x; e[1].position = y; e[0].color = (*c0, 1); e[1].color = (*c1, 1); nt.links.new(n.outputs[0], r.inputs[0]); return r
    big = ramp(N(.7, 12, .4), .35, .68, hx(a), hx(b)); wear = ramp(N(2.6, 14, 1.2), .6, .78, (0, 0, 0), (1, 1, 1)); grain = N(38, 6)
    mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; ci = [i for i in mx.inputs if i.type == 'RGBA']; co = [o for o in mx.outputs if o.type == 'RGBA'][0]
    ml = nt.nodes.new('ShaderNodeMath'); ml.operation = 'MULTIPLY'; ml.inputs[1].default_value = .55; nt.links.new(wear.outputs[0], ml.inputs[0]); nt.links.new(ml.outputs[0], mx.inputs[0])
    nt.links.new(big.outputs[0], ci[0]); ci[1].default_value = (*hx(spot), 1); nt.links.new(co, p.inputs['Base Color'])
    b1 = nt.nodes.new('ShaderNodeBump'); b1.inputs['Strength'].default_value = bump; b1.inputs['Distance'].default_value = .04; nt.links.new(grain.outputs[0], b1.inputs['Height'])
    b2 = nt.nodes.new('ShaderNodeBump'); b2.inputs['Strength'].default_value = bump; b2.inputs['Distance'].default_value = .12; nt.links.new(N(2.6, 14, 1.2).outputs[0], b2.inputs['Height']); nt.links.new(b1.outputs[0], b2.inputs['Normal']); nt.links.new(b2.outputs[0], p.inputs['Normal'])
    return m
def obj(name, v, f, m=None, smooth=True, sub=0):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(x) for x in v], [], [tuple(x) for x in f]); me.update()
    if smooth: me.polygons.foreach_set('use_smooth', [True]*len(me.polygons))
    o = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(o)
    if m: me.materials.append(m)
    if sub: s = o.modifiers.new('s', 'SUBSURF'); s.levels = s.render_levels = sub
    return o
def inst(o, loc=(0, 0, 0), rot=(0, 0, 0), sc=1, m=None):
    n = o.copy(); n.location = loc; n.rotation_euler = rot; n.scale = (sc,)*3 if not hasattr(sc, '__len__') else sc; bpy.context.collection.objects.link(n)
    if m: n.data = o.data.copy(); n.data.materials.clear(); n.data.materials.append(m)
    return n
def grid(fn, nu, nv, name='g', m=None, wrap=False, sub=0, smooth=True):
    v = [fn(i/(nu-1), j/(nv if wrap else nv-1)) for i in range(nu) for j in range(nv)]; f = []
    for i in range(nu-1):
        for j in range(nv if wrap else nv-1):
            k = (j+1) % nv; f.append((i*nv+j, i*nv+k, (i+1)*nv+k, (i+1)*nv+j))
    return obj(name, v, f, m, smooth, sub)
def lathe(prof, m, seg=96, name='lathe', sub=1):
    n = len(prof); return grid(lambda a, b: (prof[round(a*(n-1))][0]*cos(2*pi*b), prof[round(a*(n-1))][0]*sin(2*pi*b), prof[round(a*(n-1))][1]), n, seg, name, m, True, sub)
def tube(pts, r, m, cyc=False, name='tube', res=6, radii=None):
    c = bpy.data.curves.new(name, 'CURVE'); c.dimensions = '3D'; c.bevel_depth = r; c.bevel_resolution = res; c.use_fill_caps = True; c.resolution_u = 12
    s = c.splines.new('NURBS'); s.points.add(len(pts)-1)
    for i, p in enumerate(pts): s.points[i].co = (*p, 1); s.points[i].radius = radii[i] if radii else 1
    s.use_cyclic_u = cyc; s.use_endpoint_u = not cyc; s.order_u = 4
    o = bpy.data.objects.new(name, c); bpy.context.collection.objects.link(o); c.materials.append(m); return o
def box(sx, sy, sz, m, bev=.05, name='box'):
    x, y, z = sx/2, sy/2, sz/2; o = obj(name, [(a*x, b*y, c*z) for a in (-1, 1) for b in (-1, 1) for c in (-1, 1)], [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)], m, False)
    if bev: b = o.modifiers.new('b', 'BEVEL'); b.width = bev; b.segments = 4; w = o.modifiers.new('w', 'WEIGHTED_NORMAL'); o.data.polygons.foreach_set('use_smooth', [True]*6)
    return o
def sphere(r, m, name='sph', u=48, v=32):
    return grid(lambda a, b: (r*sin(pi*min(max(a, .001), .999))*cos(2*pi*b), r*sin(pi*min(max(a, .001), .999))*sin(2*pi*b), -r*cos(pi*a)), v, u, name, m, True)
def join(name, *os):
    e = bpy.data.objects.new(name, None); bpy.context.collection.objects.link(e)
    for o in os: o.parent = e
    return e
def light(loc, size, power, col=(1, 1, 1), at=(0, 0, 0), sy=None):
    l = bpy.data.lights.new('a', 'AREA'); l.energy = power; l.color = col; l.size = size
    if sy: l.shape = 'RECTANGLE'; l.size_y = sy
    o = bpy.data.objects.new('a', l); o.location = loc; o.rotation_euler = (Vector(at)-Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); bpy.context.collection.objects.link(o); return o
def camera(loc, at, width=W, dist=None, up='Y'):
    c = bpy.data.cameras.new('c'); o = bpy.data.objects.new('c', c); bpy.context.collection.objects.link(o); o.location = loc
    d = Vector(at)-Vector(loc); o.rotation_euler = d.to_track_quat('-Z', up).to_euler(); c.sensor_width = 36; c.lens = 36*d.length/width; c.clip_end = 500; bpy.context.scene.camera = o; return o
def top(m, tilt=0):
    p = obj('ground', [(-16, -9, 0), (16, -9, 0), (16, 9, 0), (-16, 9, 0)], [(0, 1, 2, 3)], m); camera((0, -tilt, 34), (0, 0, 0)); return p
def body(o, kind='ACTIVE', shape='CONVEX_HULL', mass=1, fr=.7):
    s = bpy.context.scene
    if not s.rigidbody_world: bpy.ops.rigidbody.world_add()
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.rigidbody.object_add(type=kind); r = o.rigid_body; r.collision_shape = shape; r.friction = fr; r.mass = mass; r.restitution = .1; r.use_margin = True; r.collision_margin = .004; r.linear_damping = .3; r.angular_damping = .5
def settle(frames=70):
    s = bpy.context.scene; s.frame_end = frames; s.rigidbody_world.point_cache.frame_end = frames; s.rigidbody_world.substeps_per_frame = 6
    for f in range(1, frames+1): s.frame_set(f)
    dg = bpy.context.evaluated_depsgraph_get(); live = [o for o in s.objects if o.rigid_body and o.rigid_body.type == 'ACTIVE']; mx = {o.name: o.evaluated_get(dg).matrix_world.copy() for o in live}
    bpy.ops.rigidbody.world_remove()
    for o in live: o.matrix_world = mx[o.name]
def bean(m, name='bean', nu=49, nv=72):
    def f(a, b):
        th, ph = pi*min(max(a, .001), .999), 2*pi*b; x = .5*-cos(th); r = sin(th); y = .36*r*cos(ph); z = .27*r*sin(ph)
        if z > 0: z *= .62
        c = .035*sin(x*7); d = max(0, 1-abs(y-c)/.055); 
        if z > 0: z -= .13*d**1.4*min(1, r*1.6); z -= .0
        return (x, y, z)
    return grid(f, nu, nv, name, m, True)
def leaf(m, L=1, wd=.5, curl=.25, ser=0, name='leaf', bulge=.05):
    def f(a, b):
        t = 2*b-1; w = wd*L*(sin(pi*a**.75)**.8 if 0 < a < 1 else 0)*(1+ser*.12*sin(a*60)*abs(t)); x = a*L; y = t*w
        z = curl*L*(a*a*-.7+a*.4)+.28*w*abs(t)**1.3+bulge*L*sin(pi*a)*abs(sin((a*7+abs(t)*2)*pi))*(1-abs(t))*.5-.02*L*(1-min(1, abs(t)*9))
        return (x, y, z)
    o = grid(f, 48, 25, name, m); s = o.modifiers.new('t', 'SOLIDIFY'); s.thickness = .012*L; return o
def render(path, w=2400, h=576, spp=96, transparent=False):
    s = bpy.context.scene; s.render.resolution_x = w; s.render.resolution_y = h; s.render.resolution_percentage = 100; s.cycles.samples = spp; s.cycles.use_adaptive_sampling = True; s.cycles.adaptive_threshold = .02
    s.render.film_transparent = transparent; s.render.image_settings.file_format = 'PNG'; s.render.image_settings.color_mode = 'RGBA' if transparent else 'RGB'; s.render.filepath = path; bpy.ops.render.render(write_still=True)
def kids(o): return [o]+[k for c in o.children for k in kids(c)]
def shoot(name, layers, q):
    """the plate without the moving things (their shadows stay), then each moving thing cut out alone from the same camera"""
    w, h, spp = (1200, 288, 24) if q == 'draft' else (2400, 576, 96)
    ls = {k: set(x for o in v for x in kids(o)) for k, v in layers.items()}; every = [o for o in bpy.context.scene.objects if o.type in ('MESH', 'CURVE')]
    if q == 'draft': render(f'out/{name}.png', w, h, spp); return
    for s in ls.values():
        for o in s: o.visible_camera = False
    render(f'out/{name}.png', w, h, spp)
    for k, s in ls.items():
        for o in every: o.visible_camera = True; o.is_holdout = o not in s
        for k2, s2 in ls.items():
            if k2 != k:
                for o in s2: o.is_holdout = False; o.visible_camera = False
        render(f'out/{name}-{k}.png', w, h, spp, True)
        for o in every: o.is_holdout = False
