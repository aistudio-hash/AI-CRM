from lib import *
q = sys.argv[-1]; random.seed(4); reset(); world((.5, .6, .7), .22)
top(slate('#1b1a1a', '#2c2a29', '#4a4540')); light((-7, 7, 9), 5, 1500, (1, .93, .84), (4, 0, 0)); light((12, -5, 7), 4, 380, (1, .75, .5), (5, 0, 0))
brown = mat('bean', '#3a1c0d', .36, bump=.25, scale=14, col2='#5b2f16', cscale=2.2, Coat_Weight=.25, Coat_Roughness=.3)
porc = mat('porcelain', '#efe9e0', .12, Coat_Weight=.5); steel = mat('steel', '#c9c7c4', .24, 1., bump=.03, scale=60); brass = mat('brass', '#c79a4b', .25, 1.)
wood = mat('walnut', '#3b2114', .45, bump=.2, scale=5, col2='#54301c', cscale=3); black = mat('grip', '#141312', .42)
# espresso cup on its saucer
sauc = lathe([(0, .05), (.6, .05), (1.0, .08), (1.35, .2), (1.38, .23), (1.33, .23), (.95, .13), (.55, .1), (0, .1)], porc)
cup = lathe([(0, .12), (.45, .12), (.5, .2), (.72, .5), (.86, .9), (.9, 1.12), (.87, 1.15), (.83, 1.1), (.79, .9), (.6, .45), (0, .4)], porc)
crema = mat('crema', '#8a4d1f', .18, bump=.04, scale=12, col2='#c98d4e', cscale=3.2, Coat_Weight=.6)
cof = lathe([(0, .93), (.5, .93), (.74, .935), (.8, .96)], crema); hd = tube([(.8, 0, .95), (1.1, 0, 1.0), (1.32, 0, .8), (1.15, 0, .5), (.65, 0, .42)], .085, porc)
c = join('cup', sauc, cup, cof, hd); c.location = (5.0, .55, 0); c.rotation_euler = (0, 0, -.7)
# portafilter with ground coffee
gr = mat('ground', '#2a1409', .95, bump=1, scale=30, col2='#4a2712', cscale=26)
pf = lathe([(0, .1), (.7, .1), (.86, .2), (.9, .55), (1.0, .57), (1.0, .66), (.88, .67), (.84, .6), (.82, .4), (0, .4)], steel)
random.seed(1); ph = [(random.uniform(3, 14), random.uniform(3, 14), random.uniform(0, 6)) for _ in range(9)]
mound = grid(lambda a, b: (a*.83*cos(2*pi*b), a*.83*sin(2*pi*b), .56+.24*(1-a*a)+sum(.012*sin(k*a*cos(2*pi*b)+l*a*sin(2*pi*b)+p) for k, l, p in ph)), 60, 120, 'mound', gr, True)
neck = tube([(.85, 0, .42), (1.4, 0, .45)], .13, steel); gripo = tube([(1.35, 0, .46), (1.7, 0, .47), (2.4, 0, .5), (3.0, 0, .5), (3.2, 0, .5)], .2, black, radii=[.8, 1, 1.15, 1.1, .8])
p = join('porta', pf, mound, neck, gripo); p.location = (7.4, -1.15, 0); p.rotation_euler = (0, 0, -.35)
# milk pitcher
milk = mat('milk', '#f6f0e6', .2, Subsurface_Weight=.3)
jug = lathe([(0, .05), (.8, .05), (.9, .2), (.82, .9), (.75, 1.3), (.8, 1.5), (.77, 1.5), (.72, 1.3), (.78, .9), (.8, .3), (0, .2)], steel); mk = lathe([(0, 1.15), (.5, 1.15), (.74, 1.16)], milk)
jh = tube([(.75, 0, 1.35), (1.2, 0, 1.4), (1.3, 0, .9), (.85, 0, .4)], .09, steel); j = join('jug', jug, mk, jh); j.location = (8.8, 1.35, 0); j.rotation_euler = (0, 0, .9)
# brass scoop
sc = lathe([(0, .05), (.3, .08), (.46, .25), (.5, .42), (.47, .42), (.43, .26), (.28, .13), (0, .1)], brass); sh = tube([(.46, 0, .4), (1.0, 0, .36), (1.9, 0, .16), (2.1, 0, .14)], .06, brass, radii=[1, .8, 1.1, 1.3])
sg = inst(mound, (0, 0, -.02), (0, 0, 1), (.52, .52, .55)); s = join('scoop', sc, sh, sg); s.location = (3.55, -1.65, 0); s.rotation_euler = (0, 0, 2.7)
full = bean(brown); lo = bean(brown, 'lo', 9, 12); full.location = (0, 0, -20); b0 = lo; b0.location = (0, 0, -20); bs = []
def drop(n, cx, cy, sx, sy, z0=1.2, z1=3):
    for i in range(n):
        o = inst(b0, (random.gauss(cx, sx), random.gauss(cy, sy), random.uniform(z0, z1)), [random.uniform(0, 6.3) for _ in range(3)], random.uniform(.36, .44)); bs.append(o)
drop(150, 6.6, 1.5, .75, .45); drop(70, 5.2, -1.3, .8, .4); drop(50, 9.3, -.4, .5, .5); drop(34, 3.2, 1.2, 1.1, .7); drop(14, 1.2, -1.2, 1.6, .7); drop(6, -4, 1.9, 3, .3); drop(4, -5, -2.0, 3, .2)
for o in bs: body(o, mass=.1)
for o in (bpy.data.objects['ground'], sauc, cup, pf, jug, sc): body(o, 'PASSIVE', 'MESH')
settle(60); b0 = full
for o in bs:
    o.data = full.data; x, y, z = o.matrix_world.translation
    if any((x-a)**2+(y-b)**2 < r*r for a, b, r in ((5.0, .55, .98), (7.4, -1.15, 1.02), (8.8, 1.35, .95), (3.55, -1.65, .5))) or z < -.2: o.hide_render = True
shoot('cafe', {}, q)
if q != 'draft':
    for o in list(bpy.context.scene.objects):
        if o.type in ('MESH', 'CURVE'): o.hide_render = True
    b0.hide_render = False; b0.location = (0, 0, 0); b0.scale = (1,)*3; camera((0, 0, 8), (0, 0, 0), 1.25)
    for i, r in enumerate([(.35, .3, .5), (2.7, .4, -.6), (1.2, .2, 1.4)]): b0.rotation_euler = r; render(f'out/sprite-bean{i}.png', 220, 220, 96, True)
