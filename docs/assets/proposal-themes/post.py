import numpy as np, glob, os, json, sys
from PIL import Image, ImageFilter
rng = np.random.default_rng(3)
def noise(h, w, cy, cx, oct=5, seed=0):
    r = np.random.default_rng(seed); out = np.zeros((h, w)); amp = 1
    for o in range(oct):
        g = r.random((max(2, int(cy*2**o)+1), max(2, int(cx*2**o)+1))).astype('f4'); out += amp*np.asarray(Image.fromarray(g).resize((w, h), Image.BICUBIC)); amp *= .5
    out -= out.min(); return out/out.max()
D = sys.argv[1]; os.makedirs(D, exist_ok=True)
# the chalkboard: green slate, wiped in long arcs, with chalk dust left in it
h, w = 576, 2400; yy, xx = np.mgrid[0:h, 0:w]; base = np.array([20, 82, 66.])
wipe = noise(h, w, 2, 5, 6, 1); sm = noise(h, w, 14, 3, 4, 2); gr = rng.normal(0, 1, (h, w)); tilt = np.asarray(Image.fromarray((sm*255).astype('u1')).rotate(-7, Image.BICUBIC, expand=False, fillcolor=128))/255
v = .80+.26*wipe; dust = np.clip((tilt-.45)*1.5, 0, 1)*np.clip((wipe-.3)*1.6, 0, 1)*.17; vig = 1-.28*np.clip(np.hypot((xx/w-.5)*1.1, (yy/h-.5)*1.0)*1.25-.3, 0, 1)
im = base[None, None]*(v*vig)[..., None]; im = im+(np.array([226, 238, 230.])-im)*dust[..., None]+gr[..., None]*1.6
Image.fromarray(np.clip(im, 0, 255).astype('u1')).save('out/education.png')
# steam: folded, soft, fading at every edge
h, w = 512, 256; yy, xx = np.mgrid[0:h, 0:w]; n1 = noise(h, w, 3, 2, 4, 5); n2 = noise(h, w, 4, 2, 4, 6); sx = np.clip(xx+(n1-.5)*150*(1-yy/h*.6), 0, w-1).astype(int); sy = np.clip(yy+(n2-.5)*130, 0, h-1).astype(int)
f = noise(h, w, 2.5, 5, 4, 7)[sy, sx]; rid = 1-np.abs(f-.5)*4.2; c = np.exp(-((xx-w/2-(n1-.5)*60)/(w*(.13+.13*(1-yy/h))))**2); e = np.clip(yy/h*3, 0, 1)*np.clip((h-yy)/h*4, 0, 1)*np.clip(np.minimum(xx, w-xx)/40, 0, 1)
a = np.clip(rid, 0, 1)*c*e*1.25; a = np.asarray(Image.fromarray((np.clip(a, 0, 1)*255).astype('u1')).filter(ImageFilter.GaussianBlur(8)))
Image.fromarray(np.dstack([np.full((h, w, 3), 255, 'u1'), a])).save('out/steam.png'); Image.open('out/steam.png').save(f'{D}/steam.webp', quality=60, alpha_quality=70, method=6)
def cyan(i):
    """the gym's blue bands become electric cyan, everything grey stays as it is"""
    a = i.getchannel('A') if i.mode == 'RGBA' else None; h, s, v = (np.asarray(c).astype('f4') for c in i.convert('RGB').convert('HSV').split()); k = np.clip((s-70)/60, 0, 1)
    o = Image.merge('HSV', [Image.fromarray(np.clip(x, 0, 255).astype('u1')) for x in (h*(1-k)+133*k, s*(1+.55*k), v*(1+.06*k))]).convert('RGB')
    if a: o.putalpha(a)
    return o
def pastel(i):
    """the shop, lifted to pastel"""
    a = i.getchannel('A') if i.mode == 'RGBA' else None; o = Image.fromarray((255*(1-(1-np.asarray(i.convert('RGB'))/255.)**1.35)).astype('u1'))
    if a: o.putalpha(a)
    return o
def unslot(i):
    """where a cut-out touches the table the plate is black: bridge it from the wood above and below, so nothing shows while it arrives"""
    p = np.asarray(i).astype('f4').copy(); y0 = int(.76*p.shape[0]); bad = np.asarray(Image.fromarray(((p.max(2) < 62)*255).astype('u1')).filter(ImageFilter.MaxFilter(9))) > 0; bad[:y0] = False; W, H = p.shape[1], p.shape[0]; bad[:, int(.915*W):] = False; bad[:int(.92*H), :int(.71*W)] = False; bad[:, :int(.688*W)] = False
    for x in np.flatnonzero(bad.any(0)):
        y = np.arange(p.shape[0]); g = ~bad[:, x]; g[:y0] = False
        for c in range(3): p[bad[:, x], x, c] = np.interp(y[bad[:, x]], y[g], p[g, x, c])
    m = Image.fromarray((bad*255).astype('u1')).filter(ImageFilter.GaussianBlur(5)); f = Image.fromarray(p.astype('u1')); return Image.composite(f.filter(ImageFilter.GaussianBlur(3)), f, m)
pos = {}
for t in ('salon', 'cafe', 'restaurant', 'jewellery', 'fitness', 'retail', 'education'):
    p = f'out/{t}.png'; i = Image.open(p).convert('RGB'); tone = {'fitness': cyan, 'retail': pastel}.get(t, lambda x: x); i = tone(unslot(i) if t == 'retail' else i)
    if i.size[0] == 2400: i.save(f'{D}/{t}.webp', quality=80, method=6)
    for f in sorted(glob.glob(f'out/{t}-*.png')):
        i = tone(Image.open(f)); k = os.path.basename(f)[:-4]; bb = i.getchannel('A').point(lambda x: 255 if x > 6 else 0).getbbox(); bb = (max(0, bb[0]-4), max(0, bb[1]-4), min(i.width, bb[2]+4), min(i.height, bb[3]+4))
        i.crop(bb).save(f'{D}/{k}.webp', quality=82, method=6, alpha_quality=90); pos[k] = [round(bb[0]/24, 2), round(bb[1]/5.76, 2), round((bb[2]-bb[0])/24, 2), round((bb[3]-bb[1])/5.76, 2)]
for f in glob.glob('out/sprite-*.png'): Image.open(f).resize((120, 120), Image.LANCZOS).save(f'{D}/{os.path.basename(f)[7:-4]}.webp', quality=84, method=6)
print(json.dumps(pos)); print({f: os.path.getsize(f'{D}/{f}')//1024 for f in sorted(os.listdir(D))})
