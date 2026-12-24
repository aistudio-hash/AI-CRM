from lib import *
q = sys.argv[-1]; random.seed(3); reset(); world((.95, .9, .87), .3); v = bpy.context.scene.view_settings; v.view_transform = 'Standard'; v.look = 'None'; v.exposure = .22
silk = mat('silk', '#ece1d6', .5, Sheen_Weight=.4)
def fold(a, b):
    x, y = -16+32*a, -4+8*b; k = max(0, min(1, (x+1)/7)); return (x, y, -.16+.05*sin(x*.5+y*.7)+k*(.13*sin(x*1.1+y*1.7+.7*sin(y*.9))+.05*sin(x*2.3-y*1.2)))
g = grid(fold, 320, 100, 'ground', silk); camera((0, 0, 34), (0, 0, 0))
light((-8, 7, 8), 4, 1050, (1, .95, .9), (4, 0, 0)); light((12, -6, 6), 3, 420, (1, .8, .68), (6, 0, 0)); light((4, 1, 12), 1.2, 220)
pearl = mat('pearl', '#f6eee6', .13, Coat_Weight=1., Coat_Roughness=.05, Subsurface_Weight=.12, Thin_Film_Thickness=430., Thin_Film_IOR=1.36); blush = mat('blushpearl', '#efd3c6', .15, Coat_Weight=1., Coat_Roughness=.05, Thin_Film_Thickness=460., Thin_Film_IOR=1.36)
gold = mat('rosegold', '#d59a7c', .13, 1.); petal = mat('petal', '#f8f0ea', .5, Subsurface_Weight=.3, Sheen_Weight=.3); petalb = mat('petalb', '#eccfc2', .5, Subsurface_Weight=.3, Sheen_Weight=.3)
dia = mat('diamond', '#ffffff', 0., Transmission_Weight=1., IOR=2.42, Emission_Color=(.86, .93, 1., 1.), Emission_Strength=.075)
s1 = sphere(1, pearl); s2 = sphere(1, blush); s1.location = s2.location = (0, 0, -30)
def gz(x, y): return fold((x+16)/32, (y+4)/8)[2]
def P(x, y, r, m=0, z=None): return inst([s1, s2][m], (x, y, r+(gz(x, y) if z is None else z)), (random.uniform(0, 6),)*3, r)
bm = bmesh.new(); ring = lambda n, r, z, o=0: [bm.verts.new((r*cos(2*pi*(i+o)/n), r*sin(2*pi*(i+o)/n), z)) for i in range(n)]
ring(8, .56, .34); ring(8, .8, .2, .5); ring(16, 1, .015); ring(16, 1, -.03); ring(8, .52, -.45, .5); bm.verts.new((0, 0, -.86)); bmesh.ops.convex_hull(bm, input=bm.verts); me = bpy.data.meshes.new('dia'); bm.to_mesh(me); me.materials.append(dia); D = bpy.data.objects.new('dia', me); bpy.context.collection.objects.link(D); D.location = (0, 0, -30)
def gem(x, y, z, r, rot=(0, 0, 0)): return inst(D, (x, y, z), rot, r)
def jewel(x, y, s, rz=0):
    """a diamond flower: six stones in rose gold claws around a pearl"""
    ks = [P(0, 0, .17, 0, .1)]
    for i in range(6):
        a = i*pi/3; ks.append(gem(.36*cos(a), .36*sin(a), .2, .2, (.1, .3, a)))
        r = tube([(.36*cos(a)+.2*cos(t*pi/6), .36*sin(a)+.2*sin(t*pi/6), .17) for t in range(12)], .022, gold, True); ks.append(r)
        for t in range(4): b = a+pi/4+t*pi/2; ks.append(inst(gb, (.36*cos(a)+.2*cos(b), .36*sin(a)+.2*sin(b), .23), (0, 0, 0), .035))
    e = join('jewel', *ks); e.location = (x, y, gz(x, y)+.03); e.rotation_euler = (0, 0, rz); e.scale = (s,)*3; return e
gb = sphere(1, gold, u=16, v=12); gb.location = (0, 0, -30)
def flower(x, y, s, m, rz=0, tilt=(0, 0)):
    ks = []
    for L, n, up, r0 in ((1.0, 6, .12, 0), (.78, 6, .5, .5), (.55, 5, .9, .2), (.34, 4, 1.2, .7)):
        for i in range(n):
            def f(a, b, L=L):
                t = 2*b-1; w = .46*L*(sin(pi*min(1, a*.86+.05))**.7); return (a*L*(1-.05*t*t), t*w, .1*L*sin(pi*a)*(1-t*t)*-.6+.2*L*a*a-.12*L*max(0, a-.75)*4*abs(t)+.09*L*t*t+.012*sin(9*t+4*a)*a)
            p = grid(f, 20, 17, 'pet', m); so = p.modifiers.new('t', 'SOLIDIFY'); so.thickness = .018; p.rotation_euler = (random.uniform(-.06, .06), -up*.8, 2*pi*(i+r0)/n+random.uniform(-.06, .06)); p.location = (0, 0, .1+.03*up); ks.append(p)
    for i in range(7): a = i*2*pi/6; ks.append(P(.075*cos(a)*(i < 6), .075*sin(a)*(i < 6), .05, 0, .3+(i == 6)*.04))
    e = join('flower', *ks); e.location = (x, y, 0); e.scale = (s,)*3; e.rotation_euler = (*tilt, rz); return e
flower(8.9, 1.35, 1.75, petal, .3, (-.1, -.12)); flower(4.9, -2.05, 1.35, petal, 1, (.12, 0)); flower(9.6, -1.75, 1.3, petalb, .6, (.05, -.15)); flower(5.75, 2.25, 1.1, petalb, .2, (-.15, 0)); flower(-9.9, -2.3, .95, petalb, .2, (.1, .1))
# a strand of pearls, graduated, and loose ones
pts = [Vector((2.6+.0*t, 2.75, 0)) for t in (0,)]
def strand(f, n, r): 
    for i in range(n): t = i/(n-1); x, y = f(t); P(x, y, r*(1-.45*abs(2*t-1)))
strand(lambda t: (2.9+4.9*t, 2.5-3.0*sin(pi*t)**.9), 24, .185); strand(lambda t: (6.1+4.2*t, -2.6+1.6*sin(pi*t)), 17, .16)
P(7.35, .95, .62); P(8.1, -.55, .5, 1); P(3.45, -1.75, .42); P(6.75, 1.65, .36, 1); P(9.7, .0, .44); P(7.3, -2.1, .4)
for i in range(46):
    x = random.gauss(6.2, 2.4); y = random.uniform(-2.3, 2.3); P(x, y, random.choice((.06, .08, .1, .13)), i % 3 == 0)
for x, y in ((-7.8, 2.2), (-6.9, -2.2), (-8.7, -1.9), (-3, -2.25), (1.2, -2.1), (.4, 2.2)): P(x, y, random.choice((.09, .12, .16)))
jewel(6.2, .2, 1.15, .3); jewel(3.95, 1.0, .85, .8); jewel(8.55, -2.0, .85, .1); jewel(2.4, -.95, .6, .5)
# a solitaire ring lying at an angle
rg = tube([(.52*cos(i*pi/8), .52*sin(i*pi/8), 0) for i in range(16)], .055, gold, True); st = gem(0, .72, 0, .26, (-pi/2, 0, 0)); cl = [tube([(.17*cos(a), .55, .17*sin(a)), (.22*cos(a), .74, .22*sin(a))], .025, gold) for a in (pi/4, 3*pi/4, 5*pi/4, 7*pi/4)]
R = join('ring', rg, st, *cl); R.location = (4.55, -.55, gz(4.55, -.55)+.3); R.rotation_euler = (.5, .1, .5); R.scale = (1.15,)*3
shoot('jewellery', {}, q)
