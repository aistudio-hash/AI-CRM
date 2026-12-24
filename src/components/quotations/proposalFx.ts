/**
 * The moving pictures of the client's proposal (PublicProposalPage): one animated scene per industry behind the hero, the few particles that
 * drift behind the page, the celebration burst (offer reveal, acceptance) and the pill that flies to the cart. Decoration only: loaded after
 * the page (dynamic import), drawn on canvases nothing else depends on, paused when off screen or in a hidden tab, and replaced by one still
 * frame when the visitor asked for less motion. No library: WebGL for the material (proposalShaders.ts), canvas 2D for what floats over it.
 * A phone paints fewer pixels, fewer particles and half the frames; a device that cannot keep up is given less until it can.
 */
import { paint as paintMaterial } from './proposalShaders';

export interface FxOptions { preset: string; accent: string; primary: string; deep: [string, string, string]; glow: string }
type Ctx = CanvasRenderingContext2D;
interface Pointer { x: number; y: number; px: number; py: number; on: boolean; scroll: number }
type Layer = (c: Ctx, t: number, dt: number, p: Pointer) => void;
type LayerFactory = (w: number, h: number) => Layer;

const TAU = Math.PI * 2;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];
const still = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/* ---------------------------------------------------------------- shapes: drawn around the origin at size s, in the colour given */
const poly = (n: number) => (c: Ctx, s: number, col: string) => {
  c.beginPath();
  for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i * TAU) / n; c.lineTo(Math.cos(a) * s * 0.5, Math.sin(a) * s * 0.5); }
  c.closePath(); c.strokeStyle = col; c.lineWidth = Math.max(1.2, s * 0.06); c.lineJoin = 'round'; c.stroke();
};
const SHAPES: Record<string, (c: Ctx, s: number, col: string) => void> = {
  dot: (c, s, col) => { c.beginPath(); c.arc(0, 0, s, 0, TAU); c.fillStyle = col; c.fill(); },
  orb: (c, s, col) => {
    const g = c.createRadialGradient(0, 0, 0, 0, 0, s); g.addColorStop(0, col); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.beginPath(); c.arc(0, 0, s, 0, TAU); c.fill();
  },
  // a brilliant-cut stone seen from the side: crown, girdle, pavilion and their facets
  diamond: (c, s, col) => {
    const g = c.createLinearGradient(-s * 0.5, -s * 0.42, s * 0.5, s * 0.55);
    g.addColorStop(0, 'rgba(255,255,255,.36)'); g.addColorStop(0.5, 'rgba(255,255,255,.05)'); g.addColorStop(1, 'rgba(255,255,255,.22)');
    c.beginPath(); c.moveTo(-0.5 * s, -0.15 * s); c.lineTo(-0.28 * s, -0.42 * s); c.lineTo(0.28 * s, -0.42 * s); c.lineTo(0.5 * s, -0.15 * s); c.lineTo(0, 0.55 * s); c.closePath();
    c.fillStyle = g; c.fill(); c.strokeStyle = col; c.lineWidth = Math.max(1, s * 0.035); c.lineJoin = 'round'; c.stroke();
    c.beginPath(); c.moveTo(-0.5 * s, -0.15 * s); c.lineTo(0.5 * s, -0.15 * s);
    c.moveTo(-0.28 * s, -0.42 * s); c.lineTo(-0.16 * s, -0.15 * s); c.lineTo(0, -0.42 * s); c.lineTo(0.16 * s, -0.15 * s); c.lineTo(0.28 * s, -0.42 * s);
    c.moveTo(-0.16 * s, -0.15 * s); c.lineTo(0, 0.55 * s); c.lineTo(0.16 * s, -0.15 * s);
    c.globalAlpha *= 0.6; c.stroke();
  },
  // a brilliant seen from above: table, stars, kites and girdle, each facet catching the light at its own angle as the stone turns
  gem: (c, s, col) => {
    const m = c.getTransform(); const turn = Math.atan2(m.b, m.a);
    const at = (r: number, a: number): [number, number] => [Math.cos(a) * s * r, Math.sin(a) * s * r];
    const lit = (k: number, i: number) => 0.34 + 0.66 * Math.pow(Math.abs(Math.sin(k * 2.4 + turn * 5 + i)), 2);
    const face = (pts: [number, number][], l: number, tint: string) => {
      c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath();
      c.fillStyle = 'rgba(120,138,180,.6)'; c.fill(); const a = c.globalAlpha; c.globalAlpha = a * l; c.fillStyle = tint; c.fill(); c.globalAlpha = a;
    };
    for (let i = 0; i < 8; i++) {
      const a = (i * TAU) / 8, b = a + TAU / 8, h = a + TAU / 16;
      face([at(0.5, a), at(0.5, h), at(0.35, h)], lit(a, 0.4), '#fff'); face([at(0.5, h), at(0.5, b), at(0.35, h)], lit(h, 1.7), col);
      face([at(0.27, a), at(0.35, h), at(0.5, a), at(0.35, h - TAU / 8)], lit(a, 2.6), i % 2 ? '#fff' : col); face([at(0.27, a), at(0.27, b), at(0.35, h)], lit(b, 3.9), '#DDEBFF');
      face([[0, 0], at(0.27, a), at(0.27, b)], lit(h, 5.1) * 0.8, i % 2 ? '#fff' : '#E6F0FF');
    }
    c.beginPath(); for (let i = 0; i < 16; i++) c.lineTo(...at(0.5, (i * TAU) / 16)); c.closePath(); c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = Math.max(0.6, s * 0.012); c.stroke();
    // now and then a facet throws the light straight back
    const flash = Math.pow(Math.abs(Math.sin(turn * 7)), 10);
    if (s > 16 && flash > 0.05) { c.save(); c.rotate(-turn); c.translate(-s * 0.16, -s * 0.2); c.globalAlpha *= flash; SHAPES.flare(c, s * 0.62, col); c.restore(); }
  },
  // a light flare: a hot core and four long rays
  flare: (c, s, col) => {
    const g = c.createRadialGradient(0, 0, 0, 0, 0, s * 0.32); g.addColorStop(0, '#fff'); g.addColorStop(0.25, col); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.beginPath(); c.arc(0, 0, s * 0.32, 0, TAU); c.fill();
    c.fillStyle = '#fff'; for (const [rx, ry] of [[1, 0.018], [0.018, 1]]) { c.beginPath(); c.ellipse(0, 0, s * rx, Math.max(0.5, s * ry), 0, 0, TAU); c.fill(); }
  },
  // a four-point glint
  spark: (c, s, col) => {
    c.beginPath(); c.moveTo(0, -s * 0.5); c.quadraticCurveTo(0, 0, s * 0.5, 0); c.quadraticCurveTo(0, 0, 0, s * 0.5); c.quadraticCurveTo(0, 0, -s * 0.5, 0); c.quadraticCurveTo(0, 0, 0, -s * 0.5);
    c.fillStyle = col; c.fill();
  },
  star: (c, s, col) => {
    c.beginPath();
    for (let i = 0; i < 10; i++) { const r = i % 2 ? s * 0.22 : s * 0.5; const a = -Math.PI / 2 + (i * Math.PI) / 5; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    c.closePath(); c.fillStyle = col; c.fill();
  },
  // a roasted bean: an oval with its crease
  bean: (c, s, col) => {
    c.beginPath(); c.ellipse(0, 0, s * 0.5, s * 0.34, 0, 0, TAU); c.fillStyle = col; c.fill();
    c.beginPath(); c.moveTo(-s * 0.46, 0); c.bezierCurveTo(-s * 0.15, -s * 0.16, s * 0.15, s * 0.16, s * 0.46, 0); c.strokeStyle = 'rgba(20,10,5,.6)'; c.lineWidth = s * 0.06; c.stroke();
  },
  leaf: (c, s, col) => {
    c.beginPath(); c.moveTo(0, -s * 0.6); c.bezierCurveTo(s * 0.55, -s * 0.3, s * 0.45, s * 0.4, 0, s * 0.6); c.bezierCurveTo(-s * 0.45, s * 0.4, -s * 0.55, -s * 0.3, 0, -s * 0.6);
    c.fillStyle = col; c.fill();
    c.beginPath(); c.moveTo(0, -s * 0.5); c.lineTo(0, s * 0.55); c.strokeStyle = 'rgba(255,255,255,.4)'; c.lineWidth = 1; c.stroke();
  },
  citrus: (c, s, col) => {
    c.beginPath(); c.arc(0, 0, s * 0.5, 0, TAU); c.strokeStyle = col; c.lineWidth = Math.max(1.4, s * 0.08); c.stroke();
    c.beginPath();
    for (let i = 0; i < 6; i++) { const a = (i * TAU) / 6; c.moveTo(Math.cos(a) * s * 0.09, Math.sin(a) * s * 0.09); c.lineTo(Math.cos(a) * s * 0.38, Math.sin(a) * s * 0.38); }
    c.lineWidth = 1; c.stroke();
  },
  chili: (c, s, col) => {
    c.beginPath(); c.moveTo(-s * 0.5, -s * 0.08); c.quadraticCurveTo(0, -s * 0.5, s * 0.5, -s * 0.02); c.quadraticCurveTo(0, -s * 0.16, -s * 0.5, s * 0.14); c.closePath();
    c.fillStyle = col; c.fill();
  },
  petal: (c, s, col) => {
    const g = c.createLinearGradient(0, -s * 0.6, 0, s * 0.6); g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(1, col);
    c.beginPath(); c.moveTo(0, -s * 0.6); c.bezierCurveTo(s * 0.6, -s * 0.35, s * 0.42, s * 0.45, 0, s * 0.6); c.bezierCurveTo(-s * 0.42, s * 0.45, -s * 0.6, -s * 0.35, 0, -s * 0.6);
    c.fillStyle = g; c.fill();
  },
  sprinkle: (c, s, col) => { c.beginPath(); c.moveTo(-s * 0.5, 0); c.lineTo(s * 0.5, 0); c.strokeStyle = col; c.lineWidth = Math.max(2, s * 0.32); c.lineCap = 'round'; c.stroke(); },
  heart: (c, s, col) => {
    c.beginPath(); c.moveTo(0, s * 0.45); c.bezierCurveTo(-s * 0.75, -s * 0.05, -s * 0.4, -s * 0.6, 0, -s * 0.2); c.bezierCurveTo(s * 0.4, -s * 0.6, s * 0.75, -s * 0.05, 0, s * 0.45);
    c.fillStyle = col; c.fill();
  },
  donut: (c, s, col) => {
    c.beginPath(); c.arc(0, 0, s * 0.36, 0, TAU); c.strokeStyle = col; c.lineWidth = s * 0.26; c.stroke();
    c.beginPath(); c.arc(0, 0, s * 0.36, -2.7, -0.5); c.strokeStyle = 'rgba(255,255,255,.8)'; c.lineWidth = s * 0.1; c.lineCap = 'round'; c.stroke();
  },
  plus: (c, s, col) => { c.beginPath(); c.moveTo(-s * 0.5, 0); c.lineTo(s * 0.5, 0); c.moveTo(0, -s * 0.5); c.lineTo(0, s * 0.5); c.strokeStyle = col; c.lineWidth = Math.max(2, s * 0.28); c.lineCap = 'round'; c.stroke(); },
  ring: (c, s, col) => { c.beginPath(); c.arc(0, 0, s * 0.5, 0, TAU); c.strokeStyle = col; c.lineWidth = Math.max(1.2, s * 0.07); c.stroke(); },
  tri: poly(3), square: poly(4), hex: poly(6),
  tag: (c, s, col) => {
    c.beginPath(); c.moveTo(-s * 0.5, 0); c.lineTo(-s * 0.2, -s * 0.32); c.lineTo(s * 0.5, -s * 0.32); c.lineTo(s * 0.5, s * 0.32); c.lineTo(-s * 0.2, s * 0.32); c.closePath();
    c.strokeStyle = col; c.lineWidth = Math.max(1.3, s * 0.07); c.lineJoin = 'round'; c.stroke();
    c.beginPath(); c.arc(-s * 0.2, 0, s * 0.07, 0, TAU); c.stroke();
  },
  rect: (c, s, col) => { c.fillStyle = col; c.fillRect(-s * 0.5, -s * 0.28, s, s * 0.56); }
};

/* ---------------------------------------------------------------- floating things */
/** A family of floating shapes; n is for a phone hero (390 x 420) and grows gently with the area. */
interface Floater {
  shape: string; n: number; s: [number, number]; al: [number, number]; col: string[];
  vx?: [number, number]; vy?: [number, number];
  /** turns per second (either way) */ spin?: number;
  /** turns round its own upright axis, like a coin */ flip?: number;
  /** twinkles */ tw?: number;
  /** drifts sideways */ sway?: number;
  /** adds light instead of covering */ add?: boolean;
  /** solid enough to hide a word: kept to the right, away from the text column */ aside?: boolean;
  /** depth, 0 far to 1 near: how much it moves with the pointer and the scroll */ z?: [number, number];
}
interface Sprite { f: Floater; x: number; y: number; vx: number; vy: number; s: number; a: number; va: number; ph: number; al: number; col: string; z: number }

const DRIFT_X: [number, number] = [-3, 3];
const DRIFT_Y: [number, number] = [-8, -2];
const DEPTH: [number, number] = [0.2, 0.8];
function floaters(fs: Floater[], w: number, h: number): Layer {
  const scale = Math.min(2.4, Math.max(0.35, Math.sqrt((w * h) / (390 * 420))));
  // in a low band (the final-offer strip, the pop-up's header) the shapes are smaller, so they pass behind the words instead of covering them
  const small = Math.min(1, Math.max(0.55, h / 300));
  const ps: Sprite[] = [];
  for (const f of fs) {
    for (let i = 0; i < Math.round(f.n * scale); i++) {
      ps.push({ f, x: rnd(0, w), y: rnd(0, h), vx: rnd(...(f.vx ?? DRIFT_X)), vy: rnd(...(f.vy ?? DRIFT_Y)), s: rnd(...f.s) * (f.shape === 'dot' ? 1 : small), a: rnd(0, TAU),
        va: f.spin ? rnd(-f.spin, f.spin) : 0, ph: rnd(0, TAU), al: rnd(...f.al), col: pick(f.col), z: rnd(...(f.z ?? DEPTH)) });
    }
  }
  ps.sort((a, b) => a.z - b.z);
  return (c, t, dt, ptr) => {
    for (const p of ps) {
      const f = p.f;
      p.x += (p.vx + (f.sway ? Math.sin(t * 0.6 + p.ph) * f.sway : 0)) * dt; p.y += p.vy * dt; p.a += p.va * dt;
      const m = p.s * 1.6;
      if (p.y < -m) p.y = h + m; else if (p.y > h + m) p.y = -m;
      if (p.x < -m) p.x = w + m; else if (p.x > w + m) p.x = -m;
      const from = w < 700 ? 0.68 : 0.5;
      const al = (f.tw ? p.al * (0.5 + 0.5 * Math.sin(t * f.tw + p.ph * 7)) : p.al) * (f.aside ? Math.min(1, Math.max(0, (p.x / w - from) / 0.14)) : 1);
      if (al < 0.02) continue;
      c.save();
      c.translate(p.x - (ptr.x - 0.5) * p.z * 36, p.y - (ptr.y - 0.5) * p.z * 20 - ptr.scroll * p.z * 0.12);
      c.rotate(p.a);
      if (f.flip) c.scale(Math.max(0.18, Math.abs(Math.cos(t * f.flip + p.ph))), 1);
      c.globalAlpha = al;
      if (f.add) c.globalCompositeOperation = 'lighter';
      SHAPES[f.shape](c, p.s, p.col);
      c.restore();
    }
  };
}

/* ---------------------------------------------------------------- set pieces */
/** A band of light crossing the picture: the reflection on metal and glass. */
const sweep = (period: number, alpha: number): LayerFactory => (w, h) => (c, t) => {
  const k = (t % period) / period;
  if (k > 0.42) return;
  const x = -w * 0.4 + w * 1.9 * (k / 0.42);
  c.save(); c.globalCompositeOperation = 'lighter'; c.translate(x, 0); c.transform(1, 0, -0.5, 1, 0, 0);
  const g = c.createLinearGradient(-80, 0, 80, 0);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, `rgba(255,255,255,${alpha})`); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(-80, -h, 160, h * 3); c.restore();
};

/** Flowing silk: bands between two moving waves, their thickness turning like a fold. */
const ribbons = (cols: string[], n: number): LayerFactory => (w, h) => {
  const rs = Array.from({ length: n }, (_, i) => ({ y: h * (0.22 + (0.62 * i) / Math.max(1, n - 1)) + rnd(-16, 16), a1: rnd(18, 38), a2: rnd(8, 16), k1: rnd(0.004, 0.008), k2: rnd(0.011, 0.018),
    w1: rnd(0.25, 0.5), w2: rnd(0.4, 0.8), th: rnd(28, 56), ph: rnd(0, TAU), col: cols[i % cols.length] }));
  const step = Math.max(10, w / 48);
  return (c, t) => {
    for (const r of rs) {
      const top: [number, number][] = [];
      for (let x = -step; x <= w + step; x += step) top.push([x, r.y + r.a1 * Math.sin(x * r.k1 + t * r.w1 + r.ph) + r.a2 * Math.sin(x * r.k2 - t * r.w2 + r.ph * 2)]);
      c.beginPath();
      top.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      for (let i = top.length - 1; i >= 0; i--) { const [x, y] = top[i]; c.lineTo(x, y + r.th * (0.3 + 0.7 * Math.abs(Math.sin(x * r.k1 * 0.7 + t * r.w1 * 0.6 + r.ph)))); }
      c.closePath();
      const g = c.createLinearGradient(0, r.y - r.a1, 0, r.y + r.a1 + r.th); g.addColorStop(0, r.col); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.globalAlpha = 0.5; c.fillStyle = g; c.fill();
      c.beginPath(); top.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.globalAlpha = 0.4; c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 1; c.stroke();
    }
    c.globalAlpha = 1;
  };
};

/** Soft shapes that change slowly, like something organic. */
const blobs = (cols: string[]): LayerFactory => (w, h) => {
  const bs = cols.map((col, i) => ({ x: w * (i % 2 ? 0.12 : 0.88), y: h * (i % 2 ? 0.92 : 0.18), r: Math.min(w, h) * rnd(0.34, 0.46), ph: rnd(0, TAU), col }));
  return (c, t) => {
    for (const b of bs) {
      c.beginPath();
      for (let i = 0; i <= 40; i++) {
        const a = (i / 40) * TAU; const r = b.r * (1 + 0.12 * Math.sin(a * 3 + t * 0.5 + b.ph) + 0.08 * Math.sin(a * 5 - t * 0.35 + b.ph));
        const x = b.x + Math.cos(a) * r + Math.sin(t * 0.2 + b.ph) * 12, y = b.y + Math.sin(a) * r;
        if (i) c.lineTo(x, y); else c.moveTo(x, y);
      }
      c.closePath(); c.fillStyle = b.col; c.fill();
    }
  };
};

/** A faint drawing grid that drifts. */
const grid = (col: string, gap: number): LayerFactory => (w, h) => (c, t) => {
  const o = (t * 5) % gap;
  c.strokeStyle = col; c.lineWidth = 1; c.beginPath();
  for (let x = -gap + o; x < w + gap; x += gap) { c.moveTo(x, 0); c.lineTo(x, h); }
  for (let y = -gap + o; y < h + gap; y += gap) { c.moveTo(0, y); c.lineTo(w, y); }
  c.stroke();
};

/** A skyline in line drawing: three depths of buildings rise floor by floor, then their windows light and the depths slide past each other. */
const skyline = (gold: string): LayerFactory => (w, h) => {
  const row = (minH: number, maxH: number, bw: [number, number], lit: boolean) => {
    const bs: { x: number; w: number; h: number; d: number; fl: number; top: number; win: { f: number; c: number; ph: number }[] }[] = [];
    let x = -30;
    while (x < w + 30) {
      const ww = rnd(bw[0], bw[1]); const fl = Math.round(rnd(4, 9));
      bs.push({ x, w: ww, h: rnd(minH, maxH), d: rnd(0, 1.6), fl, top: Math.random(), win: lit ? Array.from({ length: Math.round(rnd(1, 4)) }, () => ({ f: Math.floor(rnd(1, fl)), c: Math.random(), ph: rnd(0, TAU) })) : [] });
      x += ww + rnd(3, 14);
    }
    return bs;
  };
  const layers = [
    { bs: row(h * 0.14, h * 0.32, [24, 44], false), col: 'rgba(255,255,255,.17)', z: 0.25, lw: 1 },
    { bs: row(h * 0.18, h * 0.44, [32, 60], false), col: 'rgba(255,255,255,.3)', z: 0.55, lw: 1 },
    { bs: row(h * 0.12, h * 0.36, [42, 80], true), col: gold, z: 1, lw: 1.3 }
  ];
  const ease = (k: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, k)), 3);
  return (c, t, _dt, ptr) => {
    layers.forEach((L, li) => {
      const ox = -(ptr.x - 0.5) * 44 * L.z + Math.sin(t * 0.08) * 16 * L.z - ptr.scroll * 0.04 * L.z;
      c.strokeStyle = L.col; c.lineWidth = L.lw; c.lineJoin = 'round';
      for (const b of L.bs) {
        const p = ease((t - 0.2 - li * 0.45 - b.d) / 1.5);
        if (p <= 0) continue;
        const bh = b.h * p, x = b.x + ox, y = h - bh, fh = b.h / (b.fl + 1);
        c.globalAlpha = 1; c.beginPath(); c.moveTo(x, h); c.lineTo(x, y); c.lineTo(x + b.w, y); c.lineTo(x + b.w, h); c.stroke();
        c.globalAlpha = 0.42; c.beginPath();
        for (let f = 1; f <= b.fl; f++) { const fy = h - fh * f; if (fy < y + 2) break; c.moveTo(x + 4, fy); c.lineTo(x + b.w - 4, fy); }
        c.stroke();
        if (p < 1) continue;
        c.globalAlpha = 0.85; c.beginPath();
        if (b.top > 0.72) { c.moveTo(x + b.w / 2, y); c.lineTo(x + b.w / 2, y - b.h * 0.2); } else if (b.top < 0.2) { c.moveTo(x, y); c.lineTo(x + b.w / 2, y - b.w * 0.28); c.lineTo(x + b.w, y); }
        c.stroke();
        for (const win of b.win) {
          c.globalAlpha = 0.2 + 0.4 * (0.5 + 0.5 * Math.sin(t * 0.9 + win.ph)); c.fillStyle = gold;
          c.fillRect(x + 6 + win.c * Math.max(0, b.w - 22), h - fh * win.f - fh * 0.72, 10, fh * 0.5);
        }
      }
    });
    c.globalAlpha = 1;
  };
};

/** Points joined by lines when they are near, signals running along the lines, and the pointer or a finger pulling the points to it. */
const network = (line: string, glow: string): LayerFactory => (w, h) => {
  const n = Math.round(Math.min(58, Math.max(20, (w * h) / 8500)));
  const D = Math.min(150, Math.max(92, w * 0.22));
  const ns = Array.from({ length: n }, () => ({ x: rnd(0, w), y: rnd(0, h), vx: rnd(-12, 12), vy: rnd(-12, 12), r: rnd(1.2, 2.6) }));
  const pulses: { a: number; b: number; k: number }[] = [];
  return (c, _t, dt, ptr) => {
    for (const p of ns) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.x < 0 || p.x > w) p.vx *= -1;
      if (p.y < 0 || p.y > h) p.vy *= -1;
      if (ptr.on) { const dx = ptr.px - p.x, dy = ptr.py - p.y, d2 = dx * dx + dy * dy; if (d2 < 150 * 150 && d2 > 1) { const f = 16 / Math.sqrt(d2); p.x += dx * f * dt; p.y += dy * f * dt; } }
    }
    c.lineWidth = 1; c.strokeStyle = line;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = ns[i], b = ns[j]; const dx = a.x - b.x, dy = a.y - b.y; const d2 = dx * dx + dy * dy;
        if (d2 >= D * D) continue;
        c.globalAlpha = (1 - Math.sqrt(d2) / D) * 0.55; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
        if (dt > 0 && pulses.length < 7 && Math.random() < 0.001) pulses.push({ a: i, b: j, k: 0 });
      }
    }
    if (ptr.on) {
      c.strokeStyle = glow;
      for (const p of ns) { const d = Math.hypot(ptr.px - p.x, ptr.py - p.y); if (d < 140) { c.globalAlpha = (1 - d / 140) * 0.75; c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(ptr.px, ptr.py); c.stroke(); } }
    }
    c.globalCompositeOperation = 'lighter'; c.fillStyle = glow;
    for (let i = pulses.length - 1; i >= 0; i--) {
      const q = pulses[i]; q.k += dt * 1.3;
      if (q.k >= 1) { pulses.splice(i, 1); continue; }
      const a = ns[q.a], b = ns[q.b]; const x = a.x + (b.x - a.x) * q.k, y = a.y + (b.y - a.y) * q.k;
      c.globalAlpha = 0.95; c.beginPath(); c.arc(x, y, 2.2, 0, TAU); c.fill();
      c.globalAlpha = 0.25; c.beginPath(); c.arc(x, y, 7, 0, TAU); c.fill();
    }
    c.fillStyle = '#fff';
    for (const p of ns) { c.globalAlpha = 0.85; c.beginPath(); c.arc(p.x, p.y, p.r, 0, TAU); c.fill(); }
    c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
  };
};

/** A line of light moving down, as on a screen. */
const scan = (col: string): LayerFactory => (w, h) => (c, t) => {
  const y = ((t * 0.12) % 1.3) * h;
  const g = c.createLinearGradient(0, y - 46, 0, y); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, col);
  c.globalAlpha = 0.12; c.fillStyle = g; c.fillRect(0, y - 46, w, 46);
  c.globalAlpha = 0.3; c.fillStyle = col; c.fillRect(0, y, w, 1); c.globalAlpha = 1;
};

/** A heartbeat trace drawn from left to right, its head glowing. */
const ecg = (col: string, yk: number, speed: number, amp: number): LayerFactory => (w, h) => {
  const base = h * yk; const bw = Math.max(150, w * 0.34);
  const beat = (u: number) => {
    if (u < 0.1) return 0;
    if (u < 0.16) return -6 * Math.sin(((u - 0.1) / 0.06) * Math.PI);
    if (u < 0.22) return 0;
    if (u < 0.25) return (8 * (u - 0.22)) / 0.03;
    if (u < 0.29) return 8 - (54 * (u - 0.25)) / 0.04;
    if (u < 0.33) return -46 + (64 * (u - 0.29)) / 0.04;
    if (u < 0.36) return 18 - (18 * (u - 0.33)) / 0.03;
    if (u < 0.5) return 0;
    if (u < 0.62) return -10 * Math.sin(((u - 0.5) / 0.12) * Math.PI);
    return 0;
  };
  const at = (x: number) => base + beat((x % bw) / bw) * amp;
  return (c, t) => {
    const head = ((t * speed) % 1.3) * w; const x0 = Math.max(0, head - w * 0.6), x1 = Math.min(w, head);
    if (x1 - x0 < 4) return;
    const g = c.createLinearGradient(x0, 0, x1, 0); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, col);
    c.strokeStyle = g; c.lineWidth = 2; c.lineJoin = 'round'; c.lineCap = 'round'; c.beginPath();
    for (let x = x0; x <= x1; x += 3) { if (x === x0) c.moveTo(x, at(x)); else c.lineTo(x, at(x)); }
    c.stroke();
    if (head > w) return;
    c.globalCompositeOperation = 'lighter'; c.fillStyle = col;
    c.globalAlpha = 0.95; c.beginPath(); c.arc(head, at(head), 3, 0, TAU); c.fill();
    c.globalAlpha = 0.25; c.beginPath(); c.arc(head, at(head), 10, 0, TAU); c.fill();
    c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
  };
};

/** Rings widening from one point, like a pulse. */
const rings = (col: string, xk: number, yk: number): LayerFactory => (w, h) => (c, t) => {
  const R = Math.min(w, h) * 0.62;
  c.strokeStyle = col; c.lineWidth = 1.5;
  for (let i = 0; i < 3; i++) { const k = (t * 0.2 + i / 3) % 1; c.globalAlpha = (1 - k) * 0.36; c.beginPath(); c.arc(w * xk, h * yk, Math.max(0, R * k), 0, TAU); c.stroke(); }
  c.globalAlpha = 1;
};

/** Three orbits round a point, each with something travelling on it. */
const orbits = (col: string): LayerFactory => (w, h) => {
  const cx = w * 0.8, cy = h * 0.32, R = Math.min(w, h) * 0.3;
  return (c, t) => {
    c.strokeStyle = col; c.lineWidth = 1;
    for (let i = 0; i < 3; i++) {
      c.save(); c.translate(cx, cy); c.rotate((i * Math.PI) / 3 + t * 0.05);
      c.globalAlpha = 0.32; c.beginPath(); c.ellipse(0, 0, R, R * 0.38, 0, 0, TAU); c.stroke();
      const a = t * (0.6 + i * 0.2) + i * 2;
      c.globalAlpha = 0.95; c.fillStyle = '#fff'; c.beginPath(); c.arc(Math.cos(a) * R, Math.sin(a) * R * 0.38, 2.8, 0, TAU); c.fill();
      c.restore();
    }
    c.globalAlpha = 0.85; c.fillStyle = col; c.beginPath(); c.arc(cx, cy, 5, 0, TAU); c.fill(); c.globalAlpha = 1;
  };
};

/** A paper plane crossing on a dotted arc now and then. */
const plane = (): LayerFactory => (w, h) => {
  const at = (k: number): [number, number] => [-30 + (w + 60) * k, h * 0.66 - Math.sin(k * Math.PI) * h * 0.3];
  return (c, t) => {
    const k = (t * 0.085) % 1.5;
    if (k > 1) return;
    c.save(); c.setLineDash([4, 7]); c.strokeStyle = 'rgba(255,255,255,.4)'; c.lineWidth = 1; c.beginPath();
    for (let q = Math.max(0, k - 0.28), first = true; q <= k; q += 0.01, first = false) { const [x, y] = at(q); if (first) c.moveTo(x, y); else c.lineTo(x, y); }
    c.stroke(); c.setLineDash([]);
    const [x, y] = at(k), [x2, y2] = at(k + 0.01);
    c.translate(x, y); c.rotate(Math.atan2(y2 - y, x2 - x)); c.fillStyle = 'rgba(255,255,255,.92)';
    c.beginPath(); c.moveTo(14, 0); c.lineTo(-10, -8); c.lineTo(-5, 0); c.lineTo(-10, 8); c.closePath(); c.fill(); c.restore();
  };
};

/** Fast slanted strokes: speed. */
const streaks = (col: string): LayerFactory => (w, h) => {
  const ss = Array.from({ length: Math.round(Math.max(8, w / 55)) }, () => ({ x: rnd(-w * 0.2, w * 1.2), y: rnd(0, h), l: rnd(40, 140), v: rnd(170, 400), al: rnd(0.12, 0.4), lw: rnd(1, 2.5) }));
  return (c, _t, dt) => {
    c.lineCap = 'round';
    for (const s of ss) {
      s.x += s.v * dt; s.y -= s.v * 0.32 * dt;
      if (s.x - s.l > w + 20 || s.y < -50) { s.x = rnd(-w * 0.3, w * 0.5) - s.l; s.y = rnd(h * 0.3, h * 1.25); }
      const g = c.createLinearGradient(s.x - s.l, s.y + s.l * 0.32, s.x, s.y); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, col);
      c.strokeStyle = g; c.globalAlpha = s.al; c.lineWidth = s.lw; c.beginPath(); c.moveTo(s.x - s.l, s.y + s.l * 0.32); c.lineTo(s.x, s.y); c.stroke();
    }
    c.globalAlpha = 1;
  };
};

/** Three meshed gears turning, each at the speed its teeth give it. */
const gears = (col: string): LayerFactory => (w, h) => {
  const R = Math.min(w, h) * (w < 700 ? 0.3 : 0.4); const cx = w - R * 0.35, cy = h - R * 0.15;
  const gs = [{ x: cx, y: cy, r: R, n: 18, dir: 1, off: 0 }, { x: cx - R * 1.45, y: cy - R * 0.39, r: R * 0.62, n: 11, dir: -1, off: 0.28 }, { x: cx + R * 0.24, y: cy - R * 1.37, r: R * 0.5, n: 9, dir: -1, off: 0.1 }];
  const path = (c: Ctx, r: number, n: number) => {
    const ri = r * 0.84; c.beginPath();
    for (let i = 0; i < n; i++) {
      const a0 = (i * TAU) / n, da = TAU / n;
      c.lineTo(Math.cos(a0) * ri, Math.sin(a0) * ri); c.lineTo(Math.cos(a0 + da * 0.16) * r, Math.sin(a0 + da * 0.16) * r);
      c.lineTo(Math.cos(a0 + da * 0.5) * r, Math.sin(a0 + da * 0.5) * r); c.lineTo(Math.cos(a0 + da * 0.66) * ri, Math.sin(a0 + da * 0.66) * ri);
    }
    c.closePath(); c.moveTo(r * 0.3, 0); c.arc(0, 0, r * 0.3, 0, TAU);
  };
  return (c, t) => {
    c.strokeStyle = col; c.lineJoin = 'round';
    for (const g of gs) {
      c.save(); c.translate(g.x, g.y);
      // cast and machined: the teeth turn, the light on the metal stays where the lamp is
      if (typeof c.createConicGradient === 'function') {
        const turn = g.dir * t * 0.1 * (18 / g.n) + g.off; const k = c.createConicGradient(-0.9, 0, 0);
        for (const [at, l] of [[0, 178], [0.12, 74], [0.27, 128], [0.42, 58], [0.55, 150], [0.7, 66], [0.86, 118], [1, 178]]) k.addColorStop(at, `rgb(${l * 0.86 | 0},${l * 0.95 | 0},${l * 1.05 | 0})`);
        c.save(); c.rotate(turn); path(c, g.r, g.n); c.restore();
        c.shadowColor = 'rgba(0,0,0,.6)'; c.shadowBlur = 16; c.shadowOffsetY = 6; c.globalAlpha = 0.92; c.fillStyle = k; c.fill('evenodd');
        c.shadowColor = 'transparent'; c.globalAlpha = 0.5; c.lineWidth = 1; c.strokeStyle = 'rgba(255,255,255,.55)'; c.stroke();
        c.save(); c.rotate(turn); c.globalAlpha = 0.55; c.fillStyle = 'rgba(8,12,17,.9)';
        for (let i = 0; i < 6; i++) { const a = (i * TAU) / 6; c.beginPath(); c.arc(Math.cos(a) * g.r * 0.56, Math.sin(a) * g.r * 0.56, g.r * 0.12, 0, TAU); c.fill(); }
        c.restore(); c.restore(); continue;
      }
      c.rotate(g.dir * t * 0.1 * (18 / g.n) + g.off);
      c.globalAlpha = 0.34; c.lineWidth = 1.5; path(c, g.r, g.n); c.stroke();
      c.globalAlpha = 0.2; c.lineWidth = 1; c.beginPath();
      for (let i = 0; i < 6; i++) { const a = (i * TAU) / 6; c.moveTo(Math.cos(a) * g.r * 0.3, Math.sin(a) * g.r * 0.3); c.lineTo(Math.cos(a) * g.r * 0.8, Math.sin(a) * g.r * 0.8); }
      c.stroke(); c.restore();
    }
    c.globalAlpha = 1;
  };
};

/* ---------------------------------------------------------------- one scene per industry */
interface SceneSpec { back?: LayerFactory[]; f: Floater[]; front?: LayerFactory[] }
/** What floats over the painted material (the material itself carries the light, so there is less of it than in the drawn scenes below). */
const OVER: Record<string, (o: FxOptions) => SceneSpec> = {
  cafe: o => ({ f: [{ shape: 'bean', n: 8, s: [16, 34], aside: true, al: [0.75, 1], col: ['#7A4526', '#94582F', '#5F331B'], vy: [-9, -3], vx: [-4, 4], spin: 0.4, sway: 9, z: [0.4, 1] }, dust([o.glow, '#E9BE86'], 40)] }),
  jewellery: o => ({ f: [dust(['#FFF1C2', o.glow, '#FFD777'], 64), { shape: 'gem', n: 5, s: [22, 58], aside: true, al: [0.9, 1], col: ['#FFE9AE', '#CFE4FF'], vy: [-9, -3], vx: [-3, 3], spin: 0.22, sway: 4, z: [0.5, 1] },
    { shape: 'flare', n: 9, s: [12, 30], al: [0.7, 1], col: [o.glow], vy: [-5, -1], tw: 1.9, add: true, z: [0.3, 0.9] }] }),
  restaurant: o => ({ f: [{ shape: 'orb', n: 30, s: [2.5, 7], al: [0.5, 1], col: [o.glow, '#FF9A3C', '#FFC15E'], vy: [-34, -10], vx: [-6, 6], tw: 1.7, sway: 16, add: true, z: [0.2, 1] },
    { shape: 'leaf', n: 4, s: [12, 22], al: [0.55, 0.85], col: ['#B9C77A', '#8FA052'], vy: [-10, -4], vx: [-5, 5], spin: 0.4, flip: 0.6, sway: 9, z: [0.6, 1] }] }),
  bakery: o => ({ f: [{ shape: 'sprinkle', n: 20, s: [8, 15], al: [0.75, 1], col: ['#FFFFFF', '#FFE08A', '#BDF0DC', '#FFC2D6', '#D9CBFF'], vy: [8, 24], vx: [-6, 6], spin: 1.1, sway: 10, z: [0.3, 1] },
    { shape: 'heart', n: 5, s: [14, 26], al: [0.65, 0.95], col: ['#FFFFFF', '#FFC2D6'], vy: [-13, -5], spin: 0.2, sway: 11, z: [0.5, 1] }, { shape: 'donut', n: 6, s: [28, 48], aside: true, al: [0.85, 1], col: ['#FFB3C8', '#C98A5E', '#FFD9A0'], vy: [-9, -3], spin: 0.4, sway: 9, z: [0.6, 1] },
    { shape: 'flare', n: 5, s: [8, 16], al: [0.5, 0.9], col: [o.glow], vy: [-4, -1], tw: 1.6, add: true }] }),
  salon: o => ({ f: [{ shape: 'petal', n: 11, s: [12, 26], al: [0.75, 1], col: ['#EDBFA4', '#F6DFCF', '#D9A37F', '#FFF4EC'], vy: [9, 24], vx: [5, 17], spin: 0.8, flip: 0.9, sway: 14, z: [0.4, 1] },
    { shape: 'petal', n: 3, s: [52, 86], al: [0.14, 0.26], col: ['#F4D8C6'], vy: [14, 26], vx: [10, 20], spin: 0.4, flip: 0.5, sway: 16, z: [1, 1] }, dust([o.glow, '#F2CDB4'], 40), { shape: 'flare', n: 5, s: [10, 20], al: [0.5, 0.9], col: [o.glow], tw: 1.5, add: true }] }),
  realestate: o => ({ f: [dust([o.glow, o.accent], 34), { shape: 'flare', n: 5, s: [10, 26], al: [0.6, 1], col: [o.glow], vy: [-2, 0], vx: [-1, 1], tw: 1.2, add: true }] }),
  technology: o => ({ back: [network('#9FB0FF', o.glow)], f: [{ shape: 'orb', n: 12, s: [3, 9], al: [0.5, 1], col: [o.glow, '#9FC0FF'], vy: [-16, -5], tw: 1.6, sway: 8, add: true, z: [0.2, 1] }, { shape: 'hex', n: 4, s: [30, 64], al: [0.3, 0.55], col: [o.glow, '#B9C6DD'], vy: [-7, -2], spin: 0.16, flip: 0.35, z: [0.5, 1] }] }),
  healthcare: o => ({ f: [{ shape: 'orb', n: 9, s: [14, 46], al: [0.1, 0.24], col: ['#CFFFF4', '#FFFFFF'], vy: [-9, -3], sway: 8, add: true, z: [0.2, 0.7] }, { shape: 'plus', n: 6, s: [9, 18], al: [0.45, 0.85], col: ['#FFFFFF', o.glow], vy: [-12, -4], vx: [-3, 3], spin: 0.12, sway: 6, z: [0.5, 1] },
    dust(['#FFFFFF', o.glow], 24)] }),
  education: o => ({ f: [{ shape: 'star', n: 9, s: [7, 15], al: [0.7, 1], col: [o.glow, '#fff'], vy: [-7, -2], tw: 1.8, spin: 0.4, z: [0.2, 0.9] }, dust(['#fff', o.glow], 22)], front: [plane()] }),
  retail: o => ({ f: [{ shape: 'flare', n: 9, s: [10, 26], al: [0.6, 1], col: [o.glow, '#fff'], vy: [-6, -2], tw: 1.9, add: true, z: [0.2, 1] }, { shape: 'rect', n: 14, s: [6, 13], al: [0.55, 0.95], col: [o.glow, '#A8CEE5', '#fff'], vy: [8, 22], vx: [-7, 7], spin: 1, flip: 1.1, sway: 12, z: [0.4, 1] }, dust([o.glow], 20)] }),
  fashion: o => ({ f: [dust(['#fff', o.glow], 52), { shape: 'flare', n: 6, s: [10, 24], al: [0.5, 1], col: [o.glow], vy: [-3, -1], tw: 1.4, add: true, z: [0.2, 0.9] }] }),
  manufacturing: o => ({ back: [gears('rgba(255,255,255,.85)')], f: [{ shape: 'orb', n: 26, s: [1.8, 4.5], al: [0.6, 1], col: [o.glow, '#FF9A3C', '#FFE7B8'], vy: [-46, -14], vx: [-10, 10], tw: 2.6, sway: 12, add: true, z: [0.3, 1] }] }),
  fitness: o => ({ back: [streaks(o.glow)], f: [{ shape: 'orb', n: 24, s: [2, 6], al: [0.5, 1], col: [o.glow, '#22C3E4'], vy: [-44, -14], vx: [2, 18], tw: 2.2, sway: 10, add: true, z: [0.2, 1] }], front: [ecg('#FFFFFF', 0.86, 0.34, 1)] }),
  automobile: o => ({ f: [dust(['#FFFFFF', o.glow], 26), { shape: 'orb', n: 12, s: [1.5, 4], al: [0.4, 0.9], col: [o.glow, '#8FB2E8'], vy: [-2, 2], vx: [-70, -24], tw: 1.6, add: true, z: [0.3, 1] }, { shape: 'flare', n: 3, s: [12, 26], al: [0.5, 0.9], col: [o.glow], vy: [-1, 0], vx: [-3, -1], tw: 1.1, add: true }] }),
  hospitality: o => ({ f: [dust([o.glow, o.accent], 34), { shape: 'leaf', n: 5, s: [14, 26], al: [0.4, 0.75], col: ['#8FB08F', '#C9D9B8'], vy: [6, 14], vx: [-9, -3], spin: 0.35, flip: 0.6, sway: 12, z: [0.5, 1] }, { shape: 'flare', n: 5, s: [10, 20], al: [0.5, 0.9], col: [o.glow], vy: [-2, 0], tw: 1.3, add: true }] }),
  general: o => ({ f: [dust(['#fff', o.glow], 40), { shape: 'flare', n: 6, s: [10, 22], al: [0.5, 0.95], col: [o.glow], vy: [-4, -1], tw: 1.5, add: true, z: [0.2, 0.9] }] })
};
const dust = (col: string[], n: number): Floater => ({ shape: 'dot', n, s: [0.7, 1.9], al: [0.35, 0.95], col, vy: [-15, -4], vx: [-4, 4], tw: 1.6, sway: 6, add: true, z: [0.1, 0.6] });
const SCENES: Record<string, (o: FxOptions) => SceneSpec> = {
  // the showcase: stones turning in the light, gold dust, a reflection passing over
  jewellery: o => ({
    f: [dust(['#F6E3A1', '#E8C872', '#FFF4CF', o.accent], 56),
      { shape: 'diamond', n: 7, s: [20, 46], al: [0.6, 0.95], col: ['rgba(255,255,255,.9)', '#F1D98A'], vy: [-9, -3], vx: [-3, 3], spin: 0.1, flip: 0.5, sway: 4, z: [0.5, 1] },
      { shape: 'spark', n: 9, s: [8, 15], al: [0.6, 1], col: ['#FFF4CF'], vy: [-6, -2], tw: 2.4, add: true, z: [0.3, 0.8] }],
    front: [sweep(6, 0.13)]
  }),
  // the pass: warm lamps, leaves, citrus and chilli lifting off the board
  restaurant: o => ({
    back: [blobs([`${o.accent}42`, 'rgba(255,214,170,.10)'])],
    f: [{ shape: 'orb', n: 6, s: [28, 72], al: [0.1, 0.22], col: ['rgba(255,214,150,.9)', 'rgba(255,236,200,.9)'], vy: [-5, -1], vx: [-3, 3], tw: 0.9, add: true, z: [0.1, 0.4] },
      { shape: 'leaf', n: 5, s: [15, 27], al: [0.55, 0.88], col: ['#C9D99A', '#A9C078', '#E3EDC2'], vy: [-11, -4], vx: [-5, 5], spin: 0.35, sway: 8, z: [0.5, 1] },
      { shape: 'citrus', n: 3, s: [19, 31], al: [0.5, 0.8], col: ['#FCE7A8', '#FFD9A0'], vy: [-9, -3], vx: [-4, 4], spin: 0.25, sway: 6, z: [0.5, 1] },
      { shape: 'chili', n: 2, s: [21, 29], al: [0.55, 0.85], col: ['#FFC9A3', '#FFE2C8'], vy: [-10, -4], spin: 0.3, sway: 7, z: [0.5, 1] },
      { shape: 'dot', n: 12, s: [1, 2.2], al: [0.3, 0.7], col: ['#FFE9C9'], vy: [-12, -4], tw: 1.2, z: [0.2, 0.7] }]
  }),
  // the counter: sprinkles falling, hearts, doughnuts and stars
  bakery: o => ({
    f: [{ shape: 'sprinkle', n: 26, s: [7, 13], al: [0.6, 0.95], col: ['#FFD1DC', '#FFE4B5', '#C8F0E0', '#FFF3B0', '#E0D4FF', '#FFFFFF'], vy: [8, 24], vx: [-6, 6], spin: 1.1, sway: 10, z: [0.3, 1] },
      { shape: 'heart', n: 4, s: [13, 21], al: [0.5, 0.85], col: ['#FFD1DC', '#FFFFFF', o.accent], vy: [-12, -5], spin: 0.2, sway: 9, z: [0.5, 1] },
      { shape: 'donut', n: 3, s: [24, 36], al: [0.55, 0.85], col: [o.accent, '#FFD1DC'], vy: [-9, -3], spin: 0.3, sway: 8, z: [0.5, 1] },
      { shape: 'star', n: 5, s: [8, 14], al: [0.5, 0.9], col: ['#FFF3B0', '#FFFFFF'], vy: [-8, -3], spin: 0.5, tw: 1.6, z: [0.3, 0.8] }]
  }),
  // the treatment room: silk moving, petals falling
  salon: o => ({
    back: [ribbons([`${o.accent}cc`, 'rgba(255,235,225,.78)', `${o.accent}99`], 3)],
    f: [{ shape: 'petal', n: 9, s: [11, 21], al: [0.6, 0.95], col: ['#F6C9CE', '#F9DDD6', '#EDB7B0', '#FFE9E4'], vy: [8, 20], vx: [4, 14], spin: 0.7, flip: 0.9, sway: 12, z: [0.4, 1] },
      dust(['#FFE3C9', '#F8D2B8'], 16)],
    front: [sweep(9, 0.07)]
  }),
  // the drawing board: a skyline drawn in line, windows lighting, a reflection on glass
  realestate: o => ({
    back: [grid('rgba(255,255,255,.045)', 44), skyline(o.accent)],
    f: [dust(['#E9CE8E', o.accent], 14)],
    front: [sweep(8, 0.08)]
  }),
  // the network: nodes, connections and signals, answering the pointer
  technology: o => ({
    back: [grid('rgba(255,255,255,.04)', 40), network('#8FA2FF', '#C2ADFF')],
    f: [{ shape: 'hex', n: 4, s: [28, 56], al: [0.16, 0.32], col: [o.accent, '#7FE7FF'], vy: [-6, -2], spin: 0.12, z: [0.3, 0.8] },
      { shape: 'plus', n: 6, s: [5, 8], al: [0.35, 0.65], col: ['#7FE7FF', '#C2ADFF'], vy: [-8, -3], tw: 1.8, z: [0.2, 0.7] }],
    front: [scan('#7FE7FF')]
  }),
  // the ward: a steady heartbeat, crosses and cells drifting up
  healthcare: o => ({
    back: [rings('rgba(255,255,255,.55)', 0.84, 0.3)],
    f: [{ shape: 'plus', n: 9, s: [9, 17], al: [0.32, 0.68], col: ['#FFFFFF', '#BFE9F2', o.accent], vy: [-12, -4], vx: [-3, 3], spin: 0.1, sway: 6, z: [0.4, 1] },
      { shape: 'ring', n: 7, s: [10, 30], al: [0.2, 0.46], col: ['#FFFFFF', '#CDEFF5'], vy: [-10, -3], sway: 7, z: [0.3, 0.8] },
      { shape: 'dot', n: 12, s: [1, 2.4], al: [0.3, 0.7], col: ['#fff'], vy: [-14, -5], tw: 1.3, z: [0.2, 0.6] }],
    front: [ecg('#DDF6FA', 0.88, 0.2, 0.8)]
  }),
  // the classroom: geometry, an atom, a paper plane
  education: o => ({
    back: [grid('rgba(255,255,255,.05)', 32), orbits('#AFC3FF')],
    f: [{ shape: 'tri', n: 4, s: [15, 27], al: [0.32, 0.62], col: ['#fff', '#AFC3FF'], vy: [-8, -3], spin: 0.3, z: [0.4, 1] },
      { shape: 'square', n: 3, s: [13, 23], al: [0.3, 0.58], col: ['#fff', o.accent], vy: [-8, -3], spin: 0.25, z: [0.4, 1] },
      { shape: 'ring', n: 3, s: [12, 24], al: [0.3, 0.55], col: ['#AFC3FF'], vy: [-7, -2], z: [0.3, 0.8] },
      { shape: 'star', n: 6, s: [7, 12], al: [0.55, 0.95], col: ['#FFE08A', '#fff'], vy: [-6, -2], tw: 1.8, spin: 0.3, z: [0.2, 0.7] }],
    front: [plane()]
  }),
  // the shop window: tags, glints and a reflection on the glass
  retail: o => ({
    f: [{ shape: 'tag', n: 5, s: [22, 36], al: [0.38, 0.72], col: ['#fff', o.accent], vy: [-10, -4], spin: 0.25, sway: 8, z: [0.5, 1] },
      { shape: 'spark', n: 10, s: [7, 15], al: [0.55, 1], col: ['#fff', o.accent], vy: [-7, -2], tw: 2, add: true, z: [0.2, 0.8] },
      { shape: 'ring', n: 4, s: [10, 22], al: [0.22, 0.42], col: [o.accent], vy: [-8, -3], z: [0.3, 0.7] }],
    front: [sweep(8, 0.07)]
  }),
  // the atelier: cloth moving, glints
  fashion: o => ({
    back: [ribbons([`${o.accent}b0`, 'rgba(255,255,255,.5)'], 2)],
    f: [{ shape: 'spark', n: 12, s: [7, 15], al: [0.55, 1], col: ['#fff', o.accent], vy: [-7, -2], tw: 2, add: true, z: [0.2, 0.8] }],
    front: [sweep(9, 0.07)]
  }),
  // the floor: speed, a racing pulse
  fitness: () => ({
    back: [rings('rgba(255,255,255,.6)', 0.8, 0.32), streaks('rgba(255,255,255,.9)')],
    f: [{ shape: 'dot', n: 10, s: [1, 2.4], al: [0.4, 0.8], col: ['#fff'], vy: [-20, -8], tw: 1.6, z: [0.2, 0.6] }],
    front: [ecg('#FFFFFF', 0.86, 0.34, 1)]
  }),
  // the works: gears in mesh over a drawing grid, sparks rising
  manufacturing: () => ({
    back: [grid('rgba(255,255,255,.05)', 36), gears('rgba(255,255,255,.85)')],
    f: [{ shape: 'hex', n: 4, s: [11, 19], al: [0.26, 0.5], col: ['#fff', '#B8C4D4'], vy: [-7, -2], spin: 0.3, z: [0.3, 0.8] },
      { shape: 'dot', n: 12, s: [1, 2], al: [0.35, 0.75], col: ['#FFD28A'], vy: [-24, -9], tw: 2.2, add: true, z: [0.2, 0.6] }]
  }),
  // the road at night: speed lines and passing lamps
  automobile: o => ({
    back: [streaks(o.glow)],
    f: [dust(['#fff', o.glow], 16), { shape: 'spark', n: 6, s: [7, 14], al: [0.5, 0.95], col: ['#fff'], vy: [-3, -1], tw: 1.6, add: true, z: [0.2, 0.8] }],
    front: [sweep(6, 0.12)]
  }),
  // the garden court: leaves in warm light
  hospitality: o => ({
    back: [blobs([`${o.accent}38`, 'rgba(255,244,214,.10)'])],
    f: [{ shape: 'leaf', n: 7, s: [14, 26], al: [0.45, 0.8], col: ['#A9C7A9', '#DCE6C8'], vy: [6, 14], vx: [-8, -3], spin: 0.35, sway: 11, z: [0.5, 1] }, dust([o.glow, o.accent], 18)],
    front: [sweep(9, 0.07)]
  }),
  general: o => ({
    f: [{ shape: 'orb', n: 5, s: [30, 80], al: [0.08, 0.18], col: [o.accent, 'rgba(255,255,255,.9)'], vy: [-5, -1], tw: 0.7, add: true, z: [0.1, 0.4] },
      { shape: 'spark', n: 8, s: [6, 13], al: [0.5, 0.95], col: ['#fff', o.accent], vy: [-7, -2], tw: 1.9, add: true, z: [0.2, 0.8] },
      { shape: 'ring', n: 4, s: [12, 26], al: [0.2, 0.4], col: ['#fff'], vy: [-8, -3], z: [0.3, 0.7] }],
    front: [sweep(9, 0.06)]
  })
};

/** The particles that drift behind the page's own (light) background: few, faint, in the industry's colours. */
const DRIFT: Record<string, [string, number, [number, number], number?][]> = {
  jewellery: [['diamond', 4, [16, 30], 0.35], ['spark', 9, [8, 16]]], fashion: [['spark', 8, [8, 16]], ['ring', 4, [20, 50]]], restaurant: [['leaf', 5, [14, 26], 0.4], ['orb', 7, [8, 22]]], cafe: [['bean', 7, [14, 26]]],
  bakery: [['sprinkle', 12, [8, 14]], ['heart', 5, [12, 22]], ['donut', 3, [22, 38]]], salon: [['petal', 10, [12, 24], 0.8]], realestate: [['square', 6, [18, 46]], ['spark', 6, [7, 13]]],
  healthcare: [['plus', 7, [9, 18]], ['ring', 5, [16, 40]]], education: [['tri', 5, [16, 34]], ['square', 4, [14, 28]], ['star', 6, [8, 14]]], retail: [['tag', 4, [20, 34]], ['spark', 8, [8, 16]]],
  technology: [['hex', 6, [18, 46], 0.3], ['plus', 8, [6, 10]]], manufacturing: [['hex', 7, [16, 40]], ['dot', 9, [1.5, 3]]], fitness: [['dot', 12, [2, 4]], ['ring', 4, [20, 54]]], automobile: [['ring', 5, [16, 44]], ['dot', 8, [1.5, 3]]], hospitality: [['leaf', 6, [14, 26], 0.4], ['spark', 5, [7, 13]]], general: [['spark', 8, [8, 15]], ['ring', 5, [16, 40]]]
};
export function startDrift(canvas: HTMLCanvasElement, o: FxOptions): () => void {
  const f: Floater[] = (DRIFT[o.preset] ?? DRIFT.general).map(([shape, n, s, flip]) => ({ shape, n: n * 0.6, s, al: [0.12, 0.3], col: [o.accent, o.primary, o.deep[2]], vy: [-12, -4], vx: [-5, 5], spin: 0.25, flip, sway: 8, z: [0.3, 1] }));
  return run(canvas, o, { f }, null);
}

/** Starts the industry's scene on the canvas (sized by CSS). Returns the function that stops it. */
export function startScene(canvas: HTMLCanvasElement, o: FxOptions): () => void {
  return run(canvas, o, (SCENES[o.preset] ?? SCENES.general)(o), (OVER[o.preset] ?? OVER.general)(o));
}

function run(canvas: HTMLCanvasElement, o: FxOptions, drawn: SceneSpec, over: SceneSpec | null): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => undefined;
  const frozen = still();
  const ptr: Pointer = { x: 0.5, y: 0.5, px: 0, py: 0, on: false, scroll: 0 };
  const aim = { x: 0.5, y: 0.5 };
  let w = 0, h = 0, dpr = 1, raf = 0, last = 0, t = 0, seen = true, running = false, small = false;
  // the material: still compiling, painting, or not available here (then the drawn set pieces are the scene)
  let material: 'wait' | 'on' | 'off' = over ? 'wait' : 'off';
  let quality = 1, slow = 0, frames = 0, waited = 0, stopped = false;
  let layers: Layer[] = [];
  const build = () => { const s = material === 'on' && over ? over : material === 'off' ? drawn : null; layers = s ? [...(s.back ?? []).map(f => f(w, h)), floaters(s.f, w, h), ...(s.front ?? []).map(f => f(w, h))] : []; };
  const size = () => {
    const r = canvas.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    // a phone's address bar changes the height a little: keep the picture, only refit the canvas
    const rebuild = !layers.length || Math.abs(r.width - w) > 2 || Math.abs(r.height - h) > 120;
    small = window.innerWidth < 700;
    dpr = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2);
    w = r.width; h = r.height; canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    if (rebuild) build();
    if (frozen || !running) paint(0);
  };
  const base = () => {
    if (material === 'off' || !over) return;
    // soft pictures: painted small and stretched (a phone's hero is about 80,000 pixels, a wide screen's about 400,000)
    const k = Math.min(1, Math.sqrt((small ? 80000 : 400000) * quality / (w * h)));
    const gw = Math.max(16, Math.round(w * k)), gh = Math.max(16, Math.round(h * k));
    const pic = paintMaterial({ preset: o.preset, deep: o.deep, glow: o.glow }, gw, gh, (frozen ? 6 : t) + 8, ptr.x, ptr.y);
    if (pic === 'wait') return;
    if (pic === 'no') { material = 'off'; build(); return; }
    if (material === 'wait') { material = 'on'; build(); }
    ctx.imageSmoothingQuality = 'high'; ctx.drawImage(pic, 0, pic.height - gh, gw, gh, 0, 0, w, h);
  };
  const paint = (dt: number) => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    base();
    for (const l of layers) { ctx.save(); l(ctx, frozen ? 6 : t, dt, ptr); ctx.restore(); }
    // less motion: one picture, painted when the material is ready
    if (frozen && material === 'wait' && waited++ < 100 && !stopped) window.setTimeout(() => { if (!stopped) paint(0); }, 60);
  };
  const frame = (now: number) => {
    raf = running ? requestAnimationFrame(frame) : 0;
    const gap = now - last;
    // a phone, and the particles behind the page, move at half the frames: they drift, and the battery matters more
    if (gap < (small || !over ? 30 : 12)) return;
    last = now; const dt = Math.max(0, Math.min(0.05, gap / 1000)); t += dt;
    // a device that cannot keep up: fewer pixels, then fewer still
    if (++frames > 20 && gap < 400) { slow = slow * 0.95 + gap * 0.05; if (slow > 48 && quality > 0.2) { quality *= 0.6; slow = 30; frames = 0; } }
    ptr.scroll = over ? Math.max(0, -canvas.getBoundingClientRect().top) : window.scrollY * 0.5;
    ptr.x += (aim.x - ptr.x) * Math.min(1, dt * 5); ptr.y += (aim.y - ptr.y) * Math.min(1, dt * 5);
    paint(dt);
  };
  const play = () => {
    const want = seen && !document.hidden && !frozen;
    if (want && !running) { running = true; last = performance.now(); frames = 0; slow = 0; raf = requestAnimationFrame(frame); } else if (!want && running) { running = false; cancelAnimationFrame(raf); }
  };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(size) : null;
  ro?.observe(canvas);
  const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(es => { seen = es[es.length - 1].isIntersecting; play(); }) : null;
  io?.observe(canvas);
  const host = canvas.parentElement;
  const move = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); ptr.px = e.clientX - r.left; ptr.py = e.clientY - r.top; aim.x = ptr.px / r.width; aim.y = ptr.py / r.height; ptr.on = true; };
  const leave = () => { ptr.on = false; aim.x = 0.5; aim.y = 0.5; };
  host?.addEventListener('pointermove', move, { passive: true });
  host?.addEventListener('pointerleave', leave);
  host?.addEventListener('pointercancel', leave);
  document.addEventListener('visibilitychange', play);
  size(); play();
  return () => {
    stopped = true; running = false; cancelAnimationFrame(raf); ro?.disconnect(); io?.disconnect(); document.removeEventListener('visibilitychange', play);
    host?.removeEventListener('pointermove', move); host?.removeEventListener('pointerleave', leave); host?.removeEventListener('pointercancel', leave);
  };
}

/* ---------------------------------------------------------------- the celebration */
const CONFETTI: Record<string, { shapes: string[]; col: string[] }> = {
  jewellery: { shapes: ['diamond', 'spark', 'dot', 'rect'], col: ['#F3CDB8', '#E2B095', '#FFF6EE'] },
  restaurant: { shapes: ['leaf', 'citrus', 'rect', 'dot'], col: ['#C9D99A', '#FCE7A8', '#FFC9A3'] },
  cafe: { shapes: ['bean', 'rect', 'bean', 'dot'], col: ['#A8693C', '#F3DDBE', '#D9A66C'] },
  bakery: { shapes: ['sprinkle', 'heart', 'star', 'sprinkle'], col: ['#FFD1DC', '#FFE4B5', '#C8F0E0', '#FFF3B0', '#E0D4FF'] },
  salon: { shapes: ['petal', 'petal', 'spark', 'dot'], col: ['#EDBFA4', '#F6DFCF', '#FFF4EC', '#D9A37F'] },
  realestate: { shapes: ['rect', 'square', 'spark', 'rect'], col: ['#E9CE8E', '#F4E3B8', '#FFFFFF'] },
  technology: { shapes: ['square', 'plus', 'hex', 'rect'], col: ['#7FE7FF', '#C2ADFF', '#8FA2FF'] },
  healthcare: { shapes: ['plus', 'ring', 'rect', 'dot'], col: ['#BFE9F2', '#DDF6FA', '#FFFFFF'] },
  education: { shapes: ['star', 'tri', 'rect', 'ring'], col: ['#F2D27C', '#A9D8C2', '#FFFFFF'] },
  retail: { shapes: ['tag', 'spark', 'rect', 'rect'], col: ['#FFFFFF', '#F2CD6B', '#A8CEE5'] },
  fashion: { shapes: ['spark', 'rect', 'ring', 'rect'], col: ['#FFFFFF', '#E8D5C2', '#B0465C'] },
  fitness: { shapes: ['rect', 'star', 'rect', 'dot'], col: ['#FFFFFF', '#9BEBFB', '#22C3E4'] },
  manufacturing: { shapes: ['hex', 'rect', 'rect', 'dot'], col: ['#B8C4D4', '#FFD28A', '#FFFFFF'] },
  automobile: { shapes: ['rect', 'spark', 'rect', 'dot'], col: ['#FFFFFF', '#C9D5E3', '#7DA3DB'] },
  hospitality: { shapes: ['leaf', 'spark', 'leaf', 'dot'], col: ['#E9D3A0', '#A9C7A9', '#FFF6DF'] },
  general: { shapes: ['rect', 'dot', 'star', 'rect'], col: ['#FFFFFF', '#FFE08A'] }
};

export interface BurstOptions extends FxOptions {
  /** where it starts, as a share of the canvas (default: the middle, a little above the centre) */ x?: number; y?: number;
  /** the direction in radians (default: up) and how wide the cone is */ angle?: number; spread?: number;
  n?: number; power?: number;
}

/** Throws the industry's own confetti from a point on the canvas; the pieces fall, fade and the canvas is left clear. Nothing when less motion is asked for. */
export function burst(canvas: HTMLCanvasElement, o: BurstOptions): void {
  if (still()) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const r = canvas.getBoundingClientRect(); const w = r.width, h = r.height;
  if (w < 2 || h < 2) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const kit = CONFETTI[o.preset] ?? CONFETTI.general; const cols = [...kit.col, o.accent, '#FFFFFF'];
  const n = o.n ?? (w < 500 ? 70 : 120); const power = o.power ?? Math.min(1050, Math.max(620, h * 0.95));
  const ox = (o.x ?? 0.5) * w, oy = (o.y ?? 0.4) * h;
  const ps = Array.from({ length: n }, () => {
    const a = (o.angle ?? -Math.PI / 2) + rnd(-1, 1) * (o.spread ?? 1.1); const v = power * rnd(0.3, 1);
    return { x: ox, y: oy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, s: rnd(7, 15), a: rnd(0, TAU), va: rnd(-6, 6), ph: rnd(0, TAU), life: rnd(1.7, 3), age: 0, shape: pick(kit.shapes), col: pick(cols) };
  });
  // several bursts may share one canvas: each clears only what it drew last, so they never wipe each other
  const state = canvas as HTMLCanvasElement & { __ppBursts?: number; __ppFrame?: number };
  state.__ppBursts = (state.__ppBursts ?? 0) + 1;
  let last = performance.now();
  const step = (now: number) => {
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); last = now;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (state.__ppFrame !== now) { ctx.clearRect(0, 0, w, h); state.__ppFrame = now; }
    let alive = 0;
    for (const p of ps) {
      p.age += dt;
      if (p.age > p.life || p.y > h + 40) continue;
      alive++;
      // thrown up fast, then fluttering down slowly
      p.vy += 720 * dt; p.vx *= 1 - 1.3 * dt; p.vy *= 1 - (p.vy < 0 ? 1.2 : 2.8) * dt;
      p.x += p.vx * dt + Math.sin(p.age * 5 + p.ph) * 22 * dt; p.y += p.vy * dt; p.a += p.va * dt;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.scale(Math.max(0.2, Math.abs(Math.cos(p.age * 7 + p.ph))), 1);
      ctx.globalAlpha = Math.min(1, (p.life - p.age) / 0.6);
      SHAPES[p.shape](ctx, p.shape === 'dot' ? p.s * 0.3 : p.s, p.col); ctx.restore();
    }
    if (alive) { requestAnimationFrame(step); return; }
    state.__ppBursts = (state.__ppBursts ?? 1) - 1;
    if (!state.__ppBursts) ctx.clearRect(0, 0, w, h);
  };
  requestAnimationFrame(step);
}

/* ---------------------------------------------------------------- the pill that flies to the cart */
/** A small pill travels on an arc from one place on the screen to another (the added service going to the cart), then is removed. */
export function flyTo(from: DOMRect, to: DOMRect, o: { label: string; bg: string; fg: string; host?: Element | null; glow?: string; /** when it reaches the other end */ onLand?: () => void }): void {
  if (still() || typeof document === 'undefined') return;
  const el = document.createElement('div');
  el.textContent = o.label; el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, { position: 'fixed', left: '0', top: '0', zIndex: '70', pointerEvents: 'none', padding: '9px 14px', borderRadius: '999px', background: o.bg, color: o.fg,
    fontWeight: '700', fontSize: '13px', lineHeight: '1', whiteSpace: 'nowrap', maxWidth: '70vw', overflow: 'hidden', textOverflow: 'ellipsis', boxShadow: `0 12px 30px -8px rgba(0,0,0,.5)${o.glow ? `, 0 0 26px 3px ${o.glow}` : ''}`, willChange: 'transform, opacity' });
  (o.host ?? document.body).appendChild(el);
  if (typeof el.animate !== 'function') { el.remove(); return; }
  const w = el.offsetWidth, hh = el.offsetHeight;
  const x0 = from.left + from.width / 2 - w / 2, y0 = from.top + from.height / 2 - hh / 2;
  const x1 = to.left + to.width / 2 - w / 2, y1 = to.top + to.height / 2 - hh / 2;
  // the top of the arc: above both ends, never off the screen
  const cx = (x0 + x1) / 2, cy = Math.max(8, Math.min(y0, y1) - Math.min(140, 60 + Math.abs(y1 - y0) * 0.25));
  const frames: Keyframe[] = [];
  for (let i = 0; i <= 14; i++) {
    const k = i / 14; const x = (1 - k) * (1 - k) * x0 + 2 * (1 - k) * k * cx + k * k * x1, y = (1 - k) * (1 - k) * y0 + 2 * (1 - k) * k * cy + k * k * y1;
    frames.push({ transform: `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${(k < 0.15 ? 0.7 + k * 2.4 : 1.06 - (k - 0.15) * 0.5).toFixed(3)})`, opacity: k < 0.1 ? k * 10 : k > 0.85 ? 1 - (k - 0.85) * 4 : 1 });
  }
  const anim = el.animate(frames, { duration: 760, easing: 'cubic-bezier(.45,.05,.3,1)' });
  anim.onfinish = () => { el.remove(); o.onLand?.(); }; anim.oncancel = () => el.remove();
}
