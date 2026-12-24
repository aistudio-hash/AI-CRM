from lib import *
q = sys.argv[-1]; random.seed(5); reset(); world((.55, .65, .75), .22); bpy.context.scene.view_settings.exposure = .75
top(slate('#1a1b1c', '#2b2d2e', '#3f4345', .45, .7)); light((-7, 7, 8), 4, 1700, (.95, .98, 1), (5, 0, 0)); light((13, -4, 6), 3, 700, (.35, .85, 1), (6, 0, 0)); light((3, -9, 5), 3, 260, (.6, .9, 1), (6, 0, 0))
rub = mat('rubber', '#18191a', .55, bump=.35, scale=45); iron = mat('iron', '#232527', .42, .55, bump=.35, scale=38); chrome = mat('chrome', '#c4c8cc', .2, 1., bump=.02, scale=60); cy = mat('cyan', '#04a9cf', .35, Coat_Weight=.4); cyr = mat('cyanrubber', '#0898ba', .5, bump=.15, scale=40); wht = mat('white', '#e8ecee', .4)
kn = mat('knurl', '#a9adb1', .32, 1.); nt = kn.node_tree; p = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'); tc = nt.nodes.new('ShaderNodeTexCoord'); v = nt.nodes.new('ShaderNodeTexVoronoi'); v.inputs['Scale'].default_value = 22; b = nt.nodes.new('ShaderNodeBump'); b.inputs['Strength'].default_value = .7; b.inputs['Distance'].default_value = .03; nt.links.new(tc.outputs['Object'], v.inputs[0]); nt.links.new(v.outputs[0], b.inputs['Height']); nt.links.new(b.outputs[0], p.inputs['Normal'])
def along(o): o.rotation_euler = (0, pi/2, 0); return o
def hexbell(x, y, rz, s, L=1.05, r=.78, col=cy):
    ks = []
    for sgn in (-1, 1):
        n = 6; prof = [(r*.62, -.46), (r*.94, -.34), (r, -.2), (r, .2), (r*.94, .34), (r*.62, .46)]; vs = [(rr*cos(2*pi*i/n), rr*sin(2*pi*i/n), z) for rr, z in prof for i in range(n)]; fs = [(a*n+i, a*n+(i+1) % n, (a+1)*n+(i+1) % n, (a+1)*n+i) for a in range(5) for i in range(n)]+[tuple(range(n-1, -1, -1)), tuple(5*n+i for i in range(n))]
        h = obj('hex', vs, fs, rub); bv = h.modifiers.new('b', 'BEVEL'); bv.width = .045; bv.segments = 4; bv.angle_limit = .3; h.modifiers.new('w', 'WEIGHTED_NORMAL'); h.rotation_euler = (0, pi/2, 0); h.location = (sgn*(L*.5+.46), 0, 0); ks.append(h)
        c = lathe([(0, .02), (.3, .02), (.34, 0), (.36, -.03)], chrome, 48); c.rotation_euler = (0, sgn*pi/2, 0); c.location = (sgn*(L*.5+.92), 0, 0); ks.append(c)
        cl = lathe([(.22, -.05), (.22, .05), (.16, .07)], col, 48); cl.rotation_euler = (0, -sgn*pi/2, 0); cl.location = (sgn*(L*.5-.02), 0, 0); ks.append(cl)
    h = lathe([(.0, -L/2), (.12, -L/2), (.135, -L*.3), (.155, 0), (.135, L*.3), (.12, L/2), (0, L/2)], kn, 64); h.rotation_euler = (0, pi/2, 0); ks.append(h)
    e = join('bell', *ks); e.location = (x, y, r*.866*s); e.rotation_euler = (0, 0, rz); e.scale = (s,)*3; return e
def kettle(x, y, rz, s):
    b = lathe([(0, .02), (.55, .02), (.75, .1), (.98, .5), (1.02, .85), (.88, 1.28), (.55, 1.55), (.2, 1.62), (0, 1.63)], iron); h = tube([(-.5, 0, 1.3), (-.66, 0, 1.75), (-.6, 0, 2.2), (-.25, 0, 2.42), (.25, 0, 2.42), (.6, 0, 2.2), (.66, 0, 1.75), (.5, 0, 1.3)], .15, iron, radii=[1.3, 1.05, 1, 1, 1, 1, 1.05, 1.3])
    band = lathe([(1.0, .62), (1.035, .66), (1.035, .84), (1.02, .88)], cyr); e = join('kettle', b, h, band); e.rotation_euler = (-1.32, 0, rz); e.location = (x, y, 1.0*s); e.scale = (s,)*3; return e
def plate(x, y, z, r, rot=(0, 0, 0)):
    o = lathe([(.16, .02), (.16, .2), (.36, .22), (.4, .12), (.68, .12), (.74, .26), (.96, .26), (1, .2), (1, .04), (.95, 0), (.2, 0)], rub); rg = lathe([(.77, .262), (.78, .27), (.9, .27), (.91, .262)], cy); hub = lathe([(.155, .0), (.155, .24), (.24, .245), (.25, .21)], chrome); e = join('plate', o, rg, hub); e.location = (x, y, z); e.scale = (r,)*3; e.rotation_euler = rot; return e
pl = plate(9.15, 1.35, 0, 1.75); pl2 = plate(9.5, 1.0, .46, 1.15)
d1 = hexbell(6.0, .75, .5, 1.12); d2 = hexbell(7.7, -1.65, -.12, .82); k1 = kettle(3.55, -1.05, .35, .92)
rp = tube([(1.4, 2.6, .07), (2.2, 1.7, .07), (3.4, 1.9, .07), (4.0, 2.4, .07), (3.2, 2.75, .13), (2.2, 2.2, .07), (2.6, 1.2, .07), (4.0, 1.05, .07)], .055, cyr); hg = tube([(4.0, 1.05, .1), (4.35, 1.05, .12), (4.75, 1.08, .12)], .11, rub, radii=[.7, 1, 1.05])
# hand grips, a shaker bottle, chalk
bt = join('bottle', lathe([(0, 0), (.44, 0), (.5, .06), (.5, 1.5), (.46, 1.62)], cyr), lathe([(.5, 1.6), (.52, 1.64), (.52, 1.95), (.3, 2.05), (.2, 2.1), (.2, 2.3), (0, 2.32)], rub)); bt.rotation_euler = (0, pi/2, -2.2); bt.location = (6.3, -1.45, .5)
for i, (x, y, r) in enumerate(((1.6, -2.0, .3), (-8.6, -2.3, .2))): inst(lathe([(.3, 0), (.38, .06), (.38, .12), (.3, .18), (.22, .12), (.22, .06), (.3, 0)], cyr, 64), (x, y, 0), (0, 0, 0), 1.2 if i == 0 else .8)
shoot('fitness', {'bell': [d1], 'kettle': [k1]}, q)
