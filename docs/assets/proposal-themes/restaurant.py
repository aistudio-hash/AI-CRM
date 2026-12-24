from lib import *
q = sys.argv[-1]; random.seed(7); reset(); world((.6, .65, .7), .25)
top(slate('#161514', '#262422', '#55504a')); light((-7, 7, 9), 4.5, 1600, (1, .95, .88), (5, 0, 0)); light((13, -4, 7), 4, 420, (1, .8, .55), (6, 0, 0))
tom = mat('tomato', '#b01a0c', .16, Coat_Weight=.7, col2='#c4290f', cscale=1.5, Subsurface_Weight=.15); green = mat('stem', '#3f6a1e', .5, bump=.3, scale=12)
basil = mat('basil', '#2c6a1c', .36, bump=.35, scale=9, col2='#3f8428', cscale=3, Subsurface_Weight=.1); darkw = mat('wood', '#6b3f22', .5, bump=.35, scale=6, col2='#8a5630', cscale=4)
iron = mat('iron', '#17181a', .5, .4, bump=.2, scale=40); cer = mat('ceramic', '#3a3f3a', .28, bump=.12, scale=10, col2='#59605a', cscale=2.2, Coat_Weight=.4)
def tomato(x, y, r=.62, tilt=(.3, .2, 0)):
    b = grid(lambda a, c: ((lambda th, ph: (r*sin(th)*(1+.025*cos(5*ph))*cos(ph), r*sin(th)*(1+.025*cos(5*ph))*sin(ph), r*(-.86*cos(th))-(.2*r*math.exp(-(pi-th)**2*9) if th > 1.6 else 0)))(pi*min(max(a, .001), .999), 2*pi*c)), 48, 64, 'tomato', tom, True)
    ks = [b]
    for i in range(6):
        l = leaf(green, .5*r/.62, .13, .5); l.location = (0, 0, r*.72); l.rotation_euler = (0, -.1+random.uniform(-.2, .2), i*pi/3+random.uniform(-.2, .2)); ks.append(l)
    ks.append(tube([(0, 0, r*.68), (.02, 0, r*.9), (.09, .03, r*1.12)], .035, green)); t = join('tom', *ks); t.location = (x, y, r*.84); t.rotation_euler = tilt; return t
tomato(3.55, -1.55, .6, (.45, -.35, .4)); tomato(4.65, -2.0, .66, (.2, .5, 1)); tomato(2.75, -2.2, .5, (.7, .1, 2))
# a bowl of hot tomato soup with cream and basil: what the steam rises from
bowl = lathe([(0, .08), (.8, .08), (1.35, .4), (1.68, .95), (1.72, 1.08), (1.64, 1.09), (1.58, .95), (1.2, .45), (0, .3)], cer)
soup = mat('soup', '#b5380c', .2, bump=.12, scale=9, col2='#cf5a17', cscale=3, Coat_Weight=.6)
nt = soup.node_tree; sp = lathe([(0, .86), (.8, .86), (1.4, .865), (1.55, .9)], soup, 128)
cream = mat('cream', '#f7ead2', .3); sw = tube([(r*cos(a), r*sin(a), .87) for a, r in ((i*.42, .1+i*.027) for i in range(38))], .04, cream, radii=[.1+min(1, (37-i)/9)*(.5+.6*abs(sin(i*1.3))) for i in range(38)])
bl = [leaf(basil, .75, .36, .35) for _ in range(4)]
for i, l in enumerate(bl): l.location = (.05, .05, .93+.03*i); l.rotation_euler = (0, -.25, i*1.6+.4); l.scale = (1-.12*i,)*3
bw = join('bowl', bowl, sp, sw, *bl); bw.location = (6.35, .5, 0)
# red onion halves, garlic, chillies
on = mat('onion', '#e7cfdc', .3, Subsurface_Weight=.2); nt = on.node_tree; p = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'); tc = nt.nodes.new('ShaderNodeTexCoord'); wv = nt.nodes.new('ShaderNodeTexWave'); wv.wave_type = 'RINGS'; wv.rings_direction = 'Z'; wv.inputs['Scale'].default_value = 2.6; wv.inputs['Distortion'].default_value = .5; wv.inputs['Detail'].default_value = 2
rp = nt.nodes.new('ShaderNodeValToRGB'); e = rp.color_ramp.elements; e[0].color = (*hx('#7d1f55'), 1); e[1].color = (*hx('#f1dfe6'), 1); e[0].position = .02; e[1].position = .3; nt.links.new(tc.outputs['Object'], wv.inputs[0]); nt.links.new(wv.outputs[0], rp.inputs[0]); nt.links.new(rp.outputs[0], p.inputs['Base Color'])
skin = mat('skin', '#6d1a44', .25, Coat_Weight=.5)
for x, y, r, s in ((9.1, -.1, 0, .72), (8.55, 1.75, 1, .62)):
    a = lathe([(0, .5), (.5, .5), (.96, .49), (1.0, .46)], on, 96); b = lathe([(1.0, .47), (1.02, .3), (.8, 0), (0, -.1)], skin); o = join('onion', a, b); o.location = (x, y, .05); o.scale = (s, s*.94, s); o.rotation_euler = (.1, -.06, r)
gm = mat('garlic', '#eee3d3', .42, bump=.15, scale=7, col2='#dcc7cf', cscale=2.5, Subsurface_Weight=.2)
def garlic(x, y, s, rz):
    o = grid(lambda a, c: ((lambda th, ph: (lambda r: (r*cos(ph), r*sin(ph), -.8*cos(th)+(.55*max(0, a-.82)/.18)))((sin(th)*(1+.09*abs(cos(4.5*ph))**.6*2-.09)) if a < .9 else .13+.0*th))(pi*min(max(a, .001), .999), 2*pi*c)), 48, 90, 'garlic', gm, True, 1); o.location = (x, y, .5*s); o.scale = (s*.62,)*3; o.rotation_euler = (1.1, .3, rz)
garlic(7.5, -1.75, .95, .6); garlic(6.35, -2.05, .72, 2.4)
ch = mat('chilli', '#a81208', .14, Coat_Weight=.8)
def chilli(x, y, rz, s=1):
    b = tube([(0, 0, .13), (.4, .02, .14), (.95, .12, .13), (1.45, .34, .1), (1.7, .55, .08)], .15, ch, radii=[.75, 1, .9, .55, .08]); st = tube([(.02, 0, .13), (-.14, 0, .15), (-.42, -.08, .2)], .05, green, radii=[1.9, 1, .8]); o = join('ch', b, st); o.location = (x, y, 0); o.rotation_euler = (0, 0, rz); o.scale = (s,)*3
chilli(1.65, -1.35, -.5, .9); chilli(1.95, -1.75, -.95, .8)
# olive wood spoon with peppercorns
sp1 = lathe([(0, .1), (.4, .12), (.62, .3), (.66, .42), (.6, .43), (.5, .32), (0, .2)], darkw); sp1.scale = (1.15, .85, 1); st = tube([(.7, 0, .36), (1.3, 0, .3), (2.6, 0, .16), (3.1, 0, .14)], .1, darkw, radii=[1.2, .9, 1, 1.3]); so = join('spoon', sp1, st); so.location = (3.7, 1.55, 0); so.rotation_euler = (0, 0, .28)
# herbs
for x, y, rz, s in ((8.75, -1.2, .3, 1.1), (4.35, .95, 2.6, .8), (9.6, 1.0, 1.9, 1.1), (5.4, -1.55, -2.4, .85)):
    for k in range(6):
        l = leaf(basil, .85*s*(1-.07*k), .36, .45); l.location = (x+random.uniform(-.06, .06), y+random.uniform(-.06, .06), .12+.05*k); l.rotation_euler = (random.uniform(-.25, .25), random.uniform(-.35, 0), rz+k*1.15)
pep = mat('pepper', '#1d1510', .8, bump=.9, scale=20, col2='#3a2a1d', cscale=8); redp = mat('pink', '#8c2a1d', .6, bump=.5, scale=18); salt = mat('salt', '#f4f1ec', .3, Transmission_Weight=.35)
p0 = sphere(.075, pep, u=20, v=14); p1 = sphere(.075, redp, u=20, v=14); cr = box(.06, .05, .045, salt, .012); act = []
for i in range(60): act.append(inst(p0 if i % 4 else p1, (3.7+random.gauss(0, .3), 1.55+random.gauss(0, .2), random.uniform(.8, 2)), (0, 0, 0), random.uniform(.8, 1.15)))
for i in range(150):
    x = random.gauss(4.2, 2.6) if i % 5 else random.uniform(-9, 1); y = random.uniform(-2.3, 2.3) if i % 5 else random.choice((-1, 1))*random.uniform(1.7, 2.3)
    act.append(inst([p0, cr, p1, cr, cr][i % 5], (x, y, random.uniform(.3, 1.6)), [random.uniform(0, 6) for _ in range(3)], random.uniform(.7, 1.3)))
for o in (p0, p1, cr): o.location = (0, 0, -20)
for o in act: body(o, mass=.05)
for o in [bpy.data.objects['ground'], sp1, bowl]: body(o, 'PASSIVE', 'MESH')
settle(50); shoot('restaurant', {}, q)
if q != 'draft':
    for o in list(bpy.context.scene.objects):
        if o.type in ('MESH', 'CURVE'): o.hide_render = True
    l = leaf(basil, 1, .36, .5); camera((.45, 0, 8), (.45, 0, 0), 1.3)
    for i, r in enumerate([(.3, .2, .5), (-.6, .35, -.7)]): l.rotation_euler = r; l.location = (.1, -.15 if i == 0 else .25, 0); render(f'out/sprite-leaf{i}.png', 260, 260, 96, True)
