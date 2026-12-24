from lib import *
q = sys.argv[-1]; random.seed(9); reset(); world((.8, .72, .66), .3); bpy.context.scene.view_settings.exposure = .72
top(slate('#191818', '#242223', '#343031', .3, .72)); light((-7, 8, 8), 4, 1700, (1, .95, .9), (5, 0, 0)); light((13, -3, 6), 3, 620, (1, .8, .64), (6, 0, 0)); light((4, 3, 11), 5, 520, (1, .96, .92), (5, 0, 0))
gold = mat('gold', '#f2c98c', .33, 1.); rose = mat('rosegold', '#ecbfa4', .32, 1., bump=.02, scale=50); blk = mat('black', '#121112', .32, Coat_Weight=.5, Coat_Roughness=.15); mb = mat('matte', '#161515', .55, bump=.08, scale=60)
hole = mat('hole', '#070606', .9); br1 = mat('bristle', '#3a2114', .5); cream = mat('champagne', '#e6cfb8', .3, .35, Coat_Weight=.4); steel = mat('steel', '#cfd2d4', .16, 1.); wood = mat('wood', '#b9804a', .4, col2='#8d5a30', cscale=3, Coat_Weight=.3)
def lay(*o, x=0, y=0, z=0, rz=0, s=1, name='e'):
    e = join(name, *o); e.location = (x, y, z); e.rotation_euler = (0, 0, rz); e.scale = (s,)*3; return e
def onx(o, x=0): o.rotation_euler = (0, pi/2, 0); o.location = (x, 0, 0); return o
def prisms(ps, m, name):
    """many thin square sticks (bristles, comb teeth) in one mesh: from, to, half width"""
    v, f = [], []
    for a, b, w in ps:
        a, b = Vector(a), Vector(b); d = (b-a).normalized(); u = d.cross(Vector((0, 0, 1)) if abs(d.z) < .9 else Vector((1, 0, 0))).normalized(); t = d.cross(u); k = len(v)
        for p, r in ((a, w), (b, w*.55)): v += [p+u*r+t*r, p-u*r+t*r, p-u*r-t*r, p+u*r-t*r]
        f += [(k+i, k+(i+1) % 4, k+4+(i+1) % 4, k+4+i) for i in range(4)]+[(k+4, k+5, k+6, k+7)]
    return obj(name, v, f, m, False)
def rbrush(x, y, rz, s, r=.62, L=2.3, bl=.42):
    """a round brush: a rose gold barrel with vent holes, rings of bristles, a black handle"""
    ba = onx(lathe([(0, -L/2-.03), (r*.8, -L/2-.03), (r*.97, -L/2), (r, -L/2+.06), (r, L/2-.06), (r*.97, L/2), (r*.6, L/2+.1), (.2, L/2+.16)], rose)); hd = onx(lathe([(.2, L/2+.12), (.2, L/2+.3), (.16, L/2+.45), (.2, L/2+1.1), (.25, L/2+1.9), (.2, L/2+2.5), (0, L/2+2.58)], blk)); cap = onx(lathe([(r*.98, -L/2+.0), (r*1.03, -L/2+.03), (r*1.03, -L/2+.13), (r*.99, -L/2+.16)], gold))
    ps, hs, n = [], [], 18
    for i in range(12):
        px = -L/2+.28+i*(L-.5)/11
        for j in range(n):
            a = 2*pi*(j+(i % 2)*.5)/n; d = Vector((0, cos(a), sin(a)))
            if i % 2: 
                for k in range(14): e = Vector((random.gauss(0, .1), 0, 0))+d*1+Vector((0, random.gauss(0, .09), random.gauss(0, .09))); e.normalize(); ps.append((Vector((px, 0, 0))+d*r*.98, Vector((px, 0, 0))+d*r*.98+e*bl*random.uniform(.86, 1.06), .0085))
            elif sin(a) > -.3: hs.append((px, a))
    v, f = [], []
    for px, a in hs:
        k = len(v); v += [(px+.075*cos(t), (r+.004)*cos(a+.085/r*sin(t)), (r+.004)*sin(a+.085/r*sin(t))) for t in [2*pi*i/16 for i in range(16)]]; f.append(tuple(range(k, k+16)))
    return lay(ba, hd, cap, prisms(ps, br1, 'bristles'), obj('holes', v, f, hole, False), x=x, y=y, z=(r+bl*.8)*s, rz=rz, s=s, name='rbrush')
def half(sgn, m):
    """one half of the scissors: blade forward (+x), shank and finger ring back"""
    n = 26; up, lo = [], []
    for i in range(n): t = i/(n-1); xx = -.25+t*2.75; up.append((xx, sgn*(-.03+.25*(1-t)**.75*min(1, t*9+.55)))); lo.append((xx, sgn*(-.045)*(1-t)))
    pl = up+lo[::-1]; k = len(pl); v = [(a, b, 0) for a, b in pl]+[(a, b*.8, .055) for a, b in pl]; f = [tuple(range(k-1, -1, -1)), tuple(range(k, 2*k))]+[(i, (i+1) % k, k+(i+1) % k, k+i) for i in range(k)]
    bl = obj('blade', v, f, m, False); b = bl.modifiers.new('b', 'BEVEL'); b.width = .012; b.segments = 2
    sh = tube([(-.1, sgn*.1, .03), (-.5, -sgn*.02, .03), (-1.1, -sgn*.16, .03), (-1.65, -sgn*.27, .03)], .085, m, radii=[1.25, 1.1, .9, .85]); rg = lathe([(.36, -.0), (.42, .06), (.36, .12), (.29, .06), (.36, 0)], m, 72); rg.scale = (1.2, .95, 1); rg.location = (-2.02, -sgn*.36, -.03)
    ks = [bl, sh, rg]
    if sgn < 0: ks.append(tube([(-2.38, sgn*-.5, .03), (-2.6, .66, .03), (-2.78, .68, .03)], .05, m, radii=[1, .8, .5]))
    return ks
def scissors(x, y, rz, s, op, m, z=.06):
    a = lay(*half(1, m), x=x, y=y, z=z, rz=rz+op, s=s, name='sa'); sc = lathe([(0, .17), (.05, .17), (.1, .15), (.12, .1), (.12, .0)], steel if m is gold else gold, 40); b = lay(*half(-1, m), sc, x=x, y=y, z=z+.07*s, rz=rz-op, s=s, name='sb'); return a, b
def comb(x, y, rz, s, m, L=2.9, tail=False):
    sp = box(L, .22, .1, m, .045); sp.location = (0, .3, .06); ps = [((-L/2+.1+i*.062, .24, .06), (-L/2+.1+i*.062, -.42, .06), .02) for i in range(int((L-.2)/.062)+1)]; ends = [box(.09, .78, .1, m, .03) for _ in range(2)]; ends[0].location = (-L/2+.045, -.02, .06); ends[1].location = (L/2-.045, -.02, .06)
    ks = [sp, prisms(ps, m, 'teeth'), *ends]
    if tail: ks.append(tube([(L/2-.1, .3, .06), (L/2+.8, .3, .06), (L/2+2, .28, .06)], .07, m, radii=[1.4, .9, .35]))
    return lay(*ks, x=x, y=y, z=.03, rz=rz, s=s, name='comb')
def dryer(x, y, rz, s):
    """lying on its side: the barrel along x with the nozzle to -x, the handle down (-y)"""
    b = onx(lathe([(0, 1.5), (.35, 1.5), (.62, 1.42), (.74, 1.2), (.78, .6), (.74, -.1), (.62, -.8), (.52, -1.25), (.5, -1.3)], blk)); g = onx(lathe([(.765, .95), (.8, .98), (.8, 1.08), (.76, 1.11)], gold)); g2 = onx(lathe([(.5, -1.36), (.56, -1.33), (.56, -1.2), (.52, -1.17)], gold))
    nz = grid(lambda a, t: (-1.3-a*1.05, (.5+.38*a)*cos(2*pi*t), (.5-.36*a)*sin(2*pi*t)), 14, 64, 'nozzle', blk, True); so = nz.modifiers.new('s', 'SOLIDIFY'); so.thickness = .05
    h = tube([(.5, -.45, 0), (.52, -1.1, 0), (.68, -1.9, 0), (.86, -2.75, 0)], .3, mb, radii=[1.15, 1, .95, 1.05]); bt = box(.13, .42, .12, gold, .04); bt.location = (.56, -1.25, .28); bt.rotation_euler = (0, 0, .12)
    return lay(b, g, g2, nz, h, bt, x=x, y=y, z=.8*s, rz=rz, s=s, name='dryer')
def jar(x, y, s):
    return lay(lathe([(0, 0), (.95, 0), (1, .05), (1, .5), (.97, .53)], blk), lathe([(1.03, .5), (1.05, .54), (1.05, .86), (1., .93), (.9, .95), (.86, .925), (0, .92)], cream), lathe([(.865, .93), (.885, .957), (.905, .952)], gold), x=x, y=y, s=s, name='jar')
def bottle(x, y, rz, s):
    return lay(onx(lathe([(0, 0), (.44, 0), (.5, .06), (.5, 1.7), (.42, 1.95), (.24, 2.06)], cream)), onx(lathe([(.505, .3), (.508, .32), (.508, 1.45), (.505, 1.47)], rose)), onx(lathe([(.25, 2.04), (.27, 2.07), (.27, 2.4), (.12, 2.44), (.1, 2.7), (.3, 2.72), (.32, 2.76), (.32, 3.0), (0, 3.04)], gold)), x=x, y=y, z=.5*s, rz=rz, s=s, name='bottle')
def pin(x, y, rz): return lay(tube([(-.5, .06, .02), (.1, .075, .02), (.42, .06, .02), (.5, 0, .02), (.42, -.06, .02), (.1, -.03, .02), (0, -.075, .02), (-.12, -.03, .02), (-.24, -.075, .02), (-.5, -.05, .02)], .022, gold), x=x, y=y, z=.01, rz=rz, name='pin')
dr = dryer(8.0, 1.15, .32, .98); rbrush(5.15, 1.75, 2.62, .8); rbrush(8.55, -1.75, 2.95, .8, r=.6)
sa, sb = scissors(4.1, -.72, 2.72, .82, .17, gold); comb(3.0, 1.35, -.62, .72, mb); comb(6.45, -2.2, .1, .6, wood); jar(2.75, -1.95, .6); bottle(.55, -1.75, .3, .5)
for x, y, r in ((.35, 1.5, .5), (1.0, .2, -.7), (-8.9, -1.9, .4), (-6.6, 1.95, -.25), (-3.0, -2.05, 1.2)): pin(x, y, r)
shoot('salon', {'sa': [sa], 'sb': [sb], 'dryer': [dr]}, q)
