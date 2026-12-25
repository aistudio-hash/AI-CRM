from lib import *
q = sys.argv[-1]; random.seed(2); reset(); world((.8, .9, 1), .42); v = bpy.context.scene.view_settings; v.view_transform = 'Standard'; v.look = 'None'; v.exposure = .08
wall = mat('wall', '#8fb4cc', .8); obj('back', [(-22, 4.2, -2), (22, 4.2, -2), (22, 4.2, 12), (-22, 4.2, 12)], [(0, 1, 2, 3)], wall)
wood = mat('oak', '#d9b88c', .45, bump=.1, scale=3); nt = wood.node_tree; p = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'); tc = nt.nodes.new('ShaderNodeTexCoord'); mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (.35, 6, 1); n = nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = 2; n.inputs['Detail'].default_value = 8; r = nt.nodes.new('ShaderNodeValToRGB'); e = r.color_ramp.elements; e[0].position = .35; e[1].position = .7; e[0].color = (*hx('#c49a68'), 1); e[1].color = (*hx('#e8cda4'), 1); nt.links.new(tc.outputs['Object'], mp.inputs[0]); nt.links.new(mp.outputs[0], n.inputs[0]); nt.links.new(n.outputs[0], r.inputs[0]); nt.links.new(r.outputs[0], p.inputs['Base Color'])
fl = box(44, 9, .4, wood, .06); fl.location = (0, 0, -.2)
camera((0, -34, 5.0), (0, 0, 1.92)); light((-9, -9, 11), 5, 2100, (1, .96, .9), (4, 0, 1)); light((14, -10, 7), 6, 800, (.85, .93, 1), (5, 0, 1))
sky = mat('sky', '#7fb0d2', .4); deep = mat('deep', '#2f6796', .4); ivory = mat('ivory', '#f7f3ea', .45); frame = mat('frame', '#9cc3dd', .35); glass = mat('pane', '#6fa3c4', .1, Coat_Weight=1.)
yel = mat('yellow', '#efc04a', .42); red = mat('coral', '#d6473f', .42); blue = mat('blue', '#3f86c4', .42); green = mat('leafg', '#2f7a2c', .38, bump=.15, scale=6, col2='#4c9a3a', cscale=2); pot = mat('pot', '#f4f1ea', .3); soil = mat('soil', '#3a2a1e', .95, bump=.8, scale=20); warm = mat('warm', '#ffe9bd', .5, Emission_Color=(1, .78, .42, 1), Emission_Strength=1.6)
# the shop: a frame, a door and a window with lit shelves, a striped awning
sx, sy = 6.9, 1.6; before = set(bpy.context.scene.objects)
def at(o, x, y, z): o.location = (sx+x, sy+y, z); return o
at(box(4.7, .7, 4.1, frame, .16), 0, .35, 2.05); at(box(4.1, .1, .5, ivory, .08), 0, -.06, 3.72)
at(box(1.25, .1, 2.35, ivory, .05), -1.25, -.03, 1.2); at(box(.98, .1, 2.0, glass, .03), -1.25, -.07, 1.3); at(box(.06, .1, .5, yel, .025), -.86, -.16, 1.15)
at(box(2.3, .1, 1.95, ivory, .05), .85, -.03, 1.45); at(box(2.05, .1, 1.7, warm, .02), .85, -.06, 1.45)
for z in (.85, 1.45): at(box(2.0, .2, .05, ivory, .01), .85, -.14, z)
for i, (x, z, m) in enumerate(((.1, .88, yel), (.5, .88, deep), (.95, .88, red), (1.45, .88, ivory), (.25, 1.48, deep), (.75, 1.48, ivory), (1.3, 1.48, yel))): at(box(.26, .16, .3+.06*(i % 3), m, .03), x, -.16, z+.17)
at(box(4.9, .5, .16, ivory, .04), 0, -.15, .08)
n = 9; ww = 4.9/n
for i in range(n):
    def f(a, b, i=i):
        t = 2*b-1; x = -2.45+(i+b)*ww
        if a < .7: k = a/.7; th = k*pi/2; return (x, -.1-1.15*sin(th*.92), 3.62-.95*(1-cos(th))*.92+.02*(1-t*t))
        k = (a-.7)/.3; yy = -.1-1.15*sin(pi/2*.92); zz = 3.62-.95*.92*(1-0); return (x, yy-.012*k, zz-k*.34*(1-t*t)**.5-.02*k)
    o = grid(f, 40, 21, 'awn', [deep, ivory, sky, ivory][i % 4]); s = o.modifiers.new('t', 'SOLIDIFY'); s.thickness = .05; o.location = (sx, sy, 0)
shop = [o for o in bpy.context.scene.objects if o not in before]
def bag(x, y, w, h, m, rz=0, tag=None):
    d = w*.42
    def f(a, b):
        z = a*h; c = b*4; k = int(c) % 4; t = c-int(c); co = [(-1, -1), (1, -1), (1, 1), (-1, 1)]; p, q2 = co[k], co[(k+1) % 4]; X, Y = p[0]+(q2[0]-p[0])*t, p[1]+(q2[1]-p[1])*t; tp = 1+.05*a; pin = 1-.12*a*(abs(X) > .98)*(1-abs(Y)); return (X*w/2*tp*pin, Y*d/2*tp, z)
    o = grid(f, 14, 64, 'bag', m, True, 0, False); s = o.modifiers.new('t', 'SOLIDIFY'); s.thickness = .03; bv = o.modifiers.new('b', 'BEVEL'); bv.width = .02; bv.segments = 3; bv.angle_limit = .7
    bt = box(w*.98, d*.98, .05, m, .02); bt.location = (0, 0, .03); ks = [o, bt]
    for sg in (-1, 1):
        yy = sg*d*.53; ks.append(tube([(-w*.24, yy, h*.86), (-w*.24, yy, h*1.08), (-w*.2, yy, h*1.27), (0, yy, h*1.34), (w*.2, yy, h*1.27), (w*.24, yy, h*1.08), (w*.24, yy, h*.86)], .032, ivory))
        if sg < 0:
            for u in (-1, 1): c = lathe([(0, .02), (.045, .02), (.05, 0)], ivory, 24); c.rotation_euler = (pi/2, 0, 0); c.location = (u*w*.24, yy-.02, h*.88); ks.append(c)
    if tag:
        t = lathe([(0, .03), (w*.2, .03), (w*.215, .015), (w*.215, 0)], tag, 64); t.rotation_euler = (pi/2, 0, 0); t.location = (0, -d*.525, h*.46); ks.append(t)
        for i in range(5): l = sphere(1, ivory if tag != ivory else m, u=20, v=14); l.scale = (w*.045, w*.02, w*.085); a = i*2*pi/5; l.location = (w*.085*sin(a), -d*.525-.035, h*.46+w*.085*cos(a)); l.rotation_euler = (0, a, 0); ks.append(l)
    e = join('bag', *ks); e.location = (x, y, 0); e.rotation_euler = (0, 0, rz); return e
b1 = bag(5.55, -1.1, 1.35, 1.75, red, .14, ivory); b2 = bag(4.2, -1.75, 1.05, 1.25, blue, -.2, ivory); b3 = bag(7.15, -1.55, 1.15, 1.35, yel, .1, ivory)
gx = join('gift', *[o for o in (box(.95, .95, .72, yel, .04), box(1.03, 1.03, .22, yel, .04), box(.2, 1.06, .97, ivory, .02), box(1.06, .2, .97, ivory, .02))]); gc = gx.children; gc[0].location = (0, 0, .36); gc[1].location = (0, 0, .8); gc[2].location = (0, 0, .46); gc[3].location = (0, 0, .46)
for sg in (-1, 1): w = tube([(0, 0, .95), (sg*.18, -.05, 1.15), (sg*.42, -.03, 1.2), (sg*.4, .05, 1.0), (0, 0, .95)], .06, ivory); w.parent = gx
gx.location = (8.55, -1.7, 0); gx.rotation_euler = (0, 0, .3)
def plant(x, y, s, kind):
    ks = [lathe([(0, 0), (.4, 0), (.5, .06), (.6, .8), (.62, .86), (.56, .86), (.52, .78), (0, .74)], pot), lathe([(0, .76), (.54, .76)], soil)]
    for i in range(26 if kind else 14):
        L = random.uniform(1.0, 1.5) if kind else random.uniform(1.1, 1.75); l = leaf(green, L, .09 if kind else .3, random.uniform(.3, .7)); l.location = (random.uniform(-.12, .12), random.uniform(-.12, .12), .76); l.rotation_euler = (0, -random.uniform(.55, 1.4), i*2.4); ks.append(l)
    e = join('plant', *ks); e.location = (x, y, 0); e.scale = (s,)*3; return e
plant(3.35, .5, 1.05, 0); plant(9.95, .3, 1.2, 0); plant(2.5, -.6, .6, 1)
shoot('retail', {'shop': shop, 'red': [b1], 'blue': [b2], 'yellow': [b3]}, q)
