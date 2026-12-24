import React, { useEffect, useRef, useState } from 'react';
import { mix } from './proposalPalette';
import type { Dress } from './proposalPalette';

/**
 * The motion of the client's proposal (PublicProposalPage): the industry scene, the living background, the title, the reveals, the tilting
 * cards, the magnetic buttons, the rolling amounts, the gift and the countdown. Every piece is decoration on top of a page that works without
 * it, and nothing ever stands in front of the quotation: there is no opening screen. With "reduce motion" the bursts are skipped, each scene
 * is one still picture and every element is simply in its final place.
 */

type Fx = typeof import('./proposalFx');
let fxLoad: Promise<Fx> | null = null;
/** The canvas engine (scenes, confetti, the flight to the cart): its own chunk, fetched once after the page is up. */
export const loadFx = (): Promise<Fx> => (fxLoad ??= import('./proposalFx'));

export const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const paintOf = (t: Dress) => ({ preset: t.preset, accent: t.accent, primary: t.primary, deep: t.deep, glow: t.glow });
/** The scene's own colours as a still gradient: what is there before the scene is painted, and wherever it cannot be. */
export const deepWash = (t: Dress) => `radial-gradient(ellipse at 88% 12%, ${t.deep[2]}a6, transparent 52%), linear-gradient(115deg, ${t.deep[0]}, ${t.deep[1]} 78%)`;
/** A filled button (white text): its gradient, wide enough to slide. */
export const fill = (t: Dress): React.CSSProperties => ({ backgroundColor: t.btn[0], backgroundImage: `linear-gradient(115deg, ${t.btn[0]}, ${t.btn[1]} 45%, ${t.btn[0]} 90%)`, backgroundSize: '220% 100%' });

/**
 * The industry's animated scene, filling its (positioned) parent behind the content, with the shade that keeps the white text over it
 * readable: from the left for a text column, over the middle for centred text.
 */
export const Scene: React.FC<{ theme: Dress; shade: 'side' | 'middle' | 'even' }> = ({ theme: t, shade }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = [t.preset, t.accent, t.primary, ...t.deep, t.glow].join();
  const now = useRef(t); now.current = t;
  useEffect(() => {
    let stop: (() => void) | undefined; let gone = false;
    loadFx().then(fx => { if (!gone && ref.current) stop = fx.startScene(ref.current, paintOf(now.current)); }, () => undefined);
    return () => { gone = true; stop?.(); };
  }, [key]);
  return (<>
    <canvas ref={ref} aria-hidden="true" data-testid="pp-scene" className="pp-scene pointer-events-none absolute inset-0 w-full h-full" />
    <div aria-hidden="true" className={`pp-shade-${shade} pointer-events-none absolute inset-0`} style={{ ['--pp-dark' as string]: t.deep[0] }} />
  </>);
};

/** One soft wash of colour: painted once, 128 pixels wide, and stretched by the graphics card (as a gradient it would cost a phone tens of megabytes). */
const Wash: React.FC<{ color: string; className: string }> = ({ color, className }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current?.getContext('2d');
    if (!c) return;
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, color); g.addColorStop(0.38, `${color}b0`); g.addColorStop(1, `${color}00`);
    c.clearRect(0, 0, 128, 128); c.fillStyle = g; c.fillRect(0, 0, 128, 128);
  }, [color]);
  return <canvas ref={ref} width={128} height={128} className={className} />;
};

/**
 * The page's living background: three washes of the industry's tints drifting past each other, its motif sliding slowly, and a few particles.
 * On the client's page it stays with the screen while the page moves over it; in the Business Associate's preview it simply fills the page.
 */
export const Ambient: React.FC<{ theme: Dress; motif: string; preview?: boolean }> = ({ theme: t, motif, preview }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const now = useRef(t); now.current = t;
  useEffect(() => {
    if (preview || reduced()) return;
    let stop: (() => void) | undefined; let gone = false;
    loadFx().then(fx => { if (!gone && ref.current) stop = fx.startDrift(ref.current, paintOf(now.current)); }, () => undefined);
    return () => { gone = true; stop?.(); };
  }, [preview, t.preset]);
  return (
    <div aria-hidden="true" className={`pp-ambient pointer-events-none ${preview ? 'absolute' : 'fixed'} inset-0 overflow-hidden`} data-testid="pp-ambient">
      {t.tints.map((c, i) => <Wash key={i} color={c} className={`pp-wash pp-wash-${i}`} />)}
      <span className="pp-motif" style={{ backgroundImage: motif }} />
      {!preview && <canvas ref={ref} className="absolute inset-0 h-full w-full" />}
    </div>
  );
};

/** A number that counts to each new value (ease-out), the first time from `start` when one is given. Instant with reduced motion. */
export function useCountTo(value: number, ms = 600, start?: number): number {
  const first = start !== undefined && !reduced() ? start : value;
  const [shown, setShown] = useState(first);
  const cur = useRef(first);
  useEffect(() => {
    const from = cur.current;
    if (from === value || reduced()) { cur.current = value; setShown(value); return; }
    let raf = 0; const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / ms); const v = k < 1 ? from + (value - from) * (1 - Math.pow(1 - k, 3)) : value;
      cur.current = v; setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

/* ---------------------------------------------------------------- reveal on scroll */
const waiting = new WeakMap<Element, () => void>();
let observer: IntersectionObserver | null = null;
function whenSeen(el: Element, cb: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') { cb(); return () => undefined; }
  observer ??= new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    waiting.get(e.target)?.(); waiting.delete(e.target); observer?.unobserve(e.target);
  }), { rootMargin: '0px 0px -6% 0px' });
  waiting.set(el, cb); observer.observe(el);
  return () => { waiting.delete(el); observer?.unobserve(el); };
}

/** Its content arrives when it scrolls into view: from below, from a side, growing, or tipping up like a card. */
export const Reveal: React.FC<{ tag?: 'div' | 'li'; fx?: 'up' | 'left' | 'right' | 'zoom' | 'flip'; delay?: number; className?: string; style?: React.CSSProperties; children: React.ReactNode }> = ({ tag = 'div', fx = 'up', delay = 0, className = '', style, children }) => {
  const ref = useRef<HTMLElement | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => (ref.current ? whenSeen(ref.current, () => setSeen(true)) : undefined), []);
  return React.createElement(tag, { ref, className: `pp-rv pp-rv-${fx}${seen ? ' pp-in' : ''} ${className}`, style: delay ? { ...style, transitionDelay: `${delay}ms` } : style }, children);
};

/* ---------------------------------------------------------------- cards and buttons that answer the hand */
/** A card that leans towards the pointer (a mouse), or towards the finger while it is pressed (touch), with a moving highlight and a light that travels round its border. */
export const Tilt: React.FC<{ className?: string; style?: React.CSSProperties; max?: number; children: React.ReactNode }> = ({ className = '', style, max = 10, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced()) return;
    let raf = 0;
    const lean = (e: PointerEvent, press: boolean) => {
      const r = el.getBoundingClientRect(); const px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        el.style.transform = `perspective(900px) rotateX(${(-py * max).toFixed(2)}deg) rotateY(${(px * max).toFixed(2)}deg)${press ? ' scale(.985)' : ''}`;
        el.style.setProperty('--gx', `${((px + 0.5) * 100).toFixed(1)}%`); el.style.setProperty('--gy', `${((py + 0.5) * 100).toFixed(1)}%`);
        el.classList.add('pp-tilting');
      });
    };
    const move = (e: PointerEvent) => { if (e.pointerType === 'mouse') lean(e, false); };
    const down = (e: PointerEvent) => { if (e.pointerType !== 'mouse') lean(e, true); };
    const rest = () => { cancelAnimationFrame(raf); el.style.transform = ''; el.classList.remove('pp-tilting'); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerdown', down);
    for (const ev of ['pointerleave', 'pointerup', 'pointercancel'] as const) el.addEventListener(ev, rest);
    return () => {
      cancelAnimationFrame(raf); el.removeEventListener('pointermove', move); el.removeEventListener('pointerdown', down);
      for (const ev of ['pointerleave', 'pointerup', 'pointercancel'] as const) el.removeEventListener(ev, rest);
    };
  }, [max]);
  return <div ref={ref} className={`pp-tilt pp-edge ${className}`} style={style}>{children}</div>;
};

/** A button that is drawn towards the mouse before it is reached, and answers a press (mouse or finger) with a ripple from where it was touched. */
export const Magnet = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement>>(({ className = '', children, onPointerDown, ...rest }, fwd) => {
  const ref = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced() || !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return;
    let raf = 0, dx = 0, dy = 0;
    const move = (e: PointerEvent) => {
      const { clientX, clientY } = e;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        // its resting place: where it is now, less the pull it is already under
        const r = el.getBoundingClientRect(); const x = clientX - (r.left - dx + r.width / 2), y = clientY - (r.top - dy + r.height / 2);
        const far = Math.hypot(Math.max(0, Math.abs(x) - r.width / 2), Math.max(0, Math.abs(y) - r.height / 2)); const k = Math.max(0, 1 - far / 70);
        dx = Math.max(-14, Math.min(14, x * 0.22)) * k; dy = Math.max(-9, Math.min(9, y * 0.34)) * k;
        el.style.transform = k > 0 ? `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px)` : '';
      });
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => { cancelAnimationFrame(raf); window.removeEventListener('pointermove', move); };
  }, []);
  const press = (e: React.PointerEvent<HTMLButtonElement>) => {
    onPointerDown?.(e);
    const el = ref.current;
    if (!el || reduced()) return;
    const r = el.getBoundingClientRect(); const s = document.createElement('span');
    s.className = 'pp-ripple'; s.style.left = `${e.clientX - r.left}px`; s.style.top = `${e.clientY - r.top}px`;
    el.appendChild(s); window.setTimeout(() => s.remove(), 650);
  };
  return <button ref={n => { ref.current = n; if (typeof fwd === 'function') fwd(n); else if (fwd) fwd.current = n; }} className={`pp-magnet ${className}`} onPointerDown={press} {...rest}>{children}</button>;
});
Magnet.displayName = 'Magnet';

/* ---------------------------------------------------------------- words */
/** A title whose words rise into place one after another when its section scrolls into view. The text reads the same to a screen reader. */
export const Words: React.FC<{ text: string; delay?: number }> = ({ text, delay = 0 }) => (
  <>{text.split(/\s+/).filter(Boolean).map((w, i) => (
    <React.Fragment key={i}><span className="pp-word"><span className="pp-word-seen" style={{ animationDelay: `${delay + i * 70}ms` }}>{w}</span></span>{' '}</React.Fragment>
  ))}</>
);

/**
 * The business name, arriving as in a film title: letter by letter out of depth and blur into focus, a flare of light crossing it, and then a
 * glint that keeps travelling through the metal. A script whose letters join (Devanagari and others) arrives word by word, never cut apart.
 * A screen reader reads the plain name.
 */
export const CineTitle: React.FC<{ text: string; delay?: number }> = ({ text, delay = 0 }) => {
  const words = text.split(/\s+/).filter(Boolean);
  const letters = /^[\u0020-\u024F\u2010-\u203A]*$/.test(text);
  const per = Math.min(34, 620 / Math.max(1, text.length));
  let n = 0;
  return (<>
    <span className="sr-only">{text}</span>
    <span aria-hidden="true" className="pp-cine">
      {words.map((w, wi) => (
        <React.Fragment key={wi}><span className="pp-cine-w">{(letters ? [...w] : [w]).map((ch, i) => {
          const at = Math.round(delay + n++ * per);
          return <span key={i} className="pp-cine-ch" style={{ animationDelay: `${at}ms` }}><span className="pp-shimmer" style={{ animationDelay: `${at + 900}ms` }}>{ch}</span></span>;
        })}</span>{' '}</React.Fragment>
      ))}
      <i className="pp-flare" />
    </span>
  </>);
};

/**
 * An amount that rolls to its new value digit by digit, like a counter in a till: only the digits that changed move. The text is always the
 * real amount (the digit rolling away is drawn by the stylesheet).
 */
export const Roll: React.FC<{ text: string }> = ({ text }) => {
  const last = useRef<{ text: string; cells: { ch: string; old: string; v: number }[] }>({ text, cells: [...text].reverse().map(ch => ({ ch, old: '', v: 0 })) });
  if (last.current.text !== text) {
    const was = last.current.cells;
    last.current = { text, cells: [...text].reverse().map((ch, i) => (was[i]?.ch === ch ? was[i] : { ch, old: was[i]?.ch ?? ' ', v: (was[i]?.v ?? 0) + 1 })) };
  }
  const cells = last.current.cells;
  return <span className="pp-roll">{cells.map((c, i) => <span key={`${i}-${c.v}`} className="pp-dg"><span className={c.v ? 'pp-dg-in' : undefined} data-old={c.old} style={c.v ? { animationDelay: `${i * 34}ms` } : undefined}>{c.ch}</span></span>).reverse()}</span>;
};

/* ---------------------------------------------------------------- the offer */
/** The time left until the offer ends, counted every second from its real deadline. Calls onEnd once when it is over. */
export const Countdown: React.FC<{ until: string; onEnd?: () => void }> = ({ until, onEnd }) => {
  const end = new Date(until).getTime();
  const [now, setNow] = useState(() => Date.now());
  // each tick is set for just after the next whole second of the time left: a plain one-second interval drifts by a few milliseconds, and the
  // clock would then show the same second twice and skip the next
  useEffect(() => {
    let id = 0;
    const wait = () => { const left = end - Date.now(); return left > 0 ? (left % 1000) + 25 : -1; };
    const tick = () => { setNow(Date.now()); const w = wait(); if (w >= 0) id = window.setTimeout(tick, w); };
    const w = wait();
    if (w >= 0) id = window.setTimeout(tick, w);
    return () => window.clearTimeout(id);
  }, [end]);
  const left = Math.max(0, end - now); const over = left === 0;
  const done = useRef(false);
  useEffect(() => { if (over && !done.current) { done.current = true; onEnd?.(); } }, [over, onEnd]);
  const d = Math.floor(left / 86400000), h = Math.floor((left % 86400000) / 3600000), m = Math.floor((left % 3600000) / 60000), s = Math.floor((left % 60000) / 1000);
  return (
    <div role="timer" aria-label={`${d} days ${h} hours ${m} minutes left`} className="flex gap-1.5" data-testid="offer-countdown">
      {([[d, 'days'], [h, 'hrs'], [m, 'min'], [s, 'sec']] as const).map(([v, label]) => (
        <span key={label} className="min-w-[46px] rounded-lg bg-white/15 px-1.5 py-1 text-center backdrop-blur-sm">
          <span className="block overflow-hidden text-[17px] font-semibold leading-tight tabular-nums"><span key={v} className="pp-tick block">{String(v).padStart(2, '0')}</span></span>
          <span className="block text-[11px] leading-tight opacity-80">{label}</span>
        </span>
      ))}
    </div>
  );
};

const RAYS = Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * Math.PI * 2; return { x1: 70 + Math.cos(a) * 46, y1: 62 + Math.sin(a) * 46, x2: 70 + Math.cos(a) * 66, y2: 62 + Math.sin(a) * 66 }; });
/** The wrapped offer: it bobs and its lid peeks; opened, the lid flies off and light comes out. */
export const GiftBox: React.FC<{ theme: Dress; open: boolean }> = ({ theme: { accent, glow }, open }) => (
  <span className={`pp-gift${open ? ' pp-gift-open' : ''}`} aria-hidden="true">
    <span className="pp-god" style={{ backgroundImage: `repeating-conic-gradient(from 0deg, ${glow}66 0deg 7deg, ${glow}00 13deg 24deg, ${accent}55 30deg 33deg, ${accent}00 40deg 45deg)` }} />
    <span className="pp-gift-halo" style={{ background: `radial-gradient(circle, ${glow}80, ${accent}40 38%, transparent 64%)` }} />
    {open && <><span className="pp-shock" style={{ borderColor: glow }} /><span className="pp-shock pp-shock-2" style={{ borderColor: accent }} /></>}
    <svg viewBox="0 0 140 140" width="150" height="150" className="relative">
      <ellipse cx="70" cy="127" rx="38" ry="5" fill="#000" opacity=".28" />
      <g className="pp-gift-rays" stroke="#fff" strokeWidth="2.5" strokeLinecap="round">{RAYS.map((r, i) => <line key={i} {...r} />)}</g>
      <g className="pp-gift-box">
        <rect x="30" y="62" width="80" height="60" rx="7" fill="#fff" />
        <path d="M78 62h25a7 7 0 0 1 7 7v46a7 7 0 0 1-7 7H78z" fill={mix(accent, '#FFFFFF', 0.62)} opacity=".55" />
        <rect x="30" y="62" width="80" height="11" fill="#000" opacity=".1" />
        <rect x="62" y="62" width="16" height="60" fill={accent} />
      </g>
      <g className="pp-gift-lid">
        <rect x="24" y="46" width="92" height="20" rx="6" fill="#fff" />
        <rect x="62" y="46" width="16" height="20" fill={accent} />
        <path d="M70 47 C56 22 33 30 46 47 Z" fill={accent} /><path d="M70 47 C84 22 107 30 94 47 Z" fill={accent} />
        <circle cx="70" cy="45" r="6.5" fill={accent} /><circle cx="70" cy="45" r="6.5" fill="#000" opacity=".16" />
      </g>
      <path className="pp-gift-s1" d="M18 34q5 0 5-5q0 5 5 5q-5 0-5 5q0-5-5-5z" fill="#fff" />
      <path className="pp-gift-s2" d="M112 22q6 0 6-6q0 6 6 6q-6 0-6 6q0-6-6-6z" fill="#fff" />
      <path className="pp-gift-s3" d="M118 84q4 0 4-4q0 4 4 4q-4 0-4 4q0-4-4-4z" fill="#fff" />
    </svg>
  </span>
);

/** A tick drawn in a circle: the proposal is accepted. */
export const DrawnCheck: React.FC<{ color: string }> = ({ color }) => (
  <svg viewBox="0 0 64 64" className="mx-auto h-16 w-16" aria-hidden="true">
    <circle cx="32" cy="32" r="28" fill="none" stroke={color} strokeWidth="3" pathLength={1} className="pp-draw" />
    <path d="M20 33l9 9l16-19" fill="none" stroke={color} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" pathLength={1} className="pp-draw pp-draw-2" />
  </svg>
);

/* ---------------------------------------------------------------- the stylesheet */
/** Page-wide styles the utility classes cannot express. Everything that moves is inside "no-preference": with reduced motion nothing here animates. */
export const STYLE = `
.pp-root{position:relative;isolation:isolate}
@property --pp-a{syntax:"<angle>";inherits:false;initial-value:0deg}
.pp-ambient{z-index:-1}
.pp-wash{position:absolute;max-width:none;width:120vmax;height:120vmax}
.pp-wash-0{left:-50vmax;top:-46vmax}.pp-wash-1{right:-52vmax;top:-12vmax}.pp-wash-2{left:-18vmax;bottom:-74vmax}
.pp-motif{position:absolute;inset:-32px;-webkit-mask-image:radial-gradient(ellipse at 50% 50%,transparent 20%,#000 100%);mask-image:radial-gradient(ellipse at 50% 50%,transparent 20%,#000 100%)}
.pp-shade-side{background:linear-gradient(180deg,var(--pp-dark) 86%,transparent);opacity:.75}
.pp-shade-middle{background:radial-gradient(ellipse at 50% 46%,var(--pp-dark) 34%,transparent 96%);opacity:.66}
.pp-shade-even{background:var(--pp-dark);opacity:.6}
@media (min-width:768px){.pp-shade-side{background:linear-gradient(90deg,var(--pp-dark) 26%,transparent 74%),linear-gradient(180deg,var(--pp-dark) 7%,transparent 26%);opacity:.83}.pp-shade-even{background:linear-gradient(100deg,var(--pp-dark) 46%,transparent 100%);opacity:.76}}
.pp-bd{container-type:size}
.pp-bd-in{position:absolute;top:50%;--pp-w:max(100cqw,416.67cqh);width:var(--pp-w);aspect-ratio:25/6;left:calc((100cqw - var(--pp-w))*var(--pp-bx,.72));transform:translateY(-50%)}
.pp-bd-l,.pp-bd-drift,.pp-bd-steam,.pp-bd-glint{position:absolute;max-width:none}
.pp-bd-drift{width:auto;aspect-ratio:1}
.pp-bd-steam{width:9%;height:76%;transform:translate(-50%,-78%);opacity:0}
.pp-bd-glint{width:2.6%;aspect-ratio:1;translate:-50% -50%;opacity:0;filter:drop-shadow(0 0 3px #FFE9C4)}
.pp-bd-sweep{position:absolute;inset:0;opacity:0;mix-blend-mode:soft-light}
.pp-bd-wash{background:linear-gradient(90deg,var(--pp-wash) 24%,transparent 72%);opacity:.86}
.pp-bd[data-trade=retail] .pp-bd-in{top:auto;bottom:0;transform:none}
.pp-pic[data-light] .pp-bd-wash{background:linear-gradient(90deg,var(--pp-wash) 42%,transparent 82%);opacity:.92}
@media (min-width:768px){.pp-bd-in{--pp-bx:1}.pp-bd-wash,.pp-pic[data-light] .pp-bd-wash{background:linear-gradient(90deg,var(--pp-wash) 12%,transparent 54%);opacity:.72}}
@media (min-width:1440px){.pp-bd-in{--pp-w:max(1400px,416.67cqh);-webkit-mask-image:linear-gradient(90deg,transparent,#000 36%);mask-image:linear-gradient(90deg,transparent,#000 36%)}}
.pp-ref{border-radius:999px;padding:.3rem .65rem;background:rgba(10,10,10,.62)}
.pp-pic[data-light] .pp-ref{background:rgba(255,255,255,.84)}
.pp-pic[data-light] .pp-hero{text-shadow:none}
.pp-edge{position:relative}
.pp-edge::before,.pp-halo::before{content:"";position:absolute;inset:-1.5px;border-radius:inherit;padding:2px;pointer-events:none;opacity:0;background:conic-gradient(from var(--pp-a),transparent 0 48%,var(--pp-accent) 70%,var(--pp-light) 82%,var(--pp-accent) 88%,transparent 97%);-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)}
.pp-halo::before{inset:0}
.pp-cine{position:relative;display:block;perspective:900px}
.pp-cine-w{display:inline-block;max-width:100%}
.pp-cine-ch{display:inline-block;max-width:100%;overflow-wrap:anywhere}
.pp-cine,.pp-cine *{font-family:var(--font-heading)}
.pp-flare{position:absolute;left:0;top:50%;width:46%;height:2px;opacity:0;pointer-events:none;border-radius:50%;background:linear-gradient(90deg,transparent,var(--pp-light),#fff,var(--pp-light),transparent);box-shadow:0 0 24px 5px var(--pp-accent)}
.pp-roll{white-space:nowrap}
.pp-dg{display:inline-block;position:relative;overflow:hidden;overflow:clip;vertical-align:top}
.pp-dg>span{display:inline-block;position:relative}
.pp-num{padding:0 .1em;margin:0 -.1em;background:linear-gradient(transparent 58%,var(--pp-mark) 58%) no-repeat;background-size:100% 100%}
.pp-ringhit{position:absolute;inset:-1px;border-radius:inherit;pointer-events:none;opacity:0;box-shadow:0 0 0 2px var(--pp-accent),0 0 26px 3px var(--pp-accent)}
.pp-beam{opacity:0}
.pp-drop{position:absolute;left:14px;bottom:-14px;z-index:1;display:grid;place-items:center;width:28px;height:28px;border:1.5px solid;border-radius:50%;overflow:hidden}
.pp-god{position:absolute;inset:-75%;border-radius:50%;-webkit-mask-image:radial-gradient(closest-side,#000 20%,transparent 92%);mask-image:radial-gradient(closest-side,#000 20%,transparent 92%);opacity:.75}
.pp-shock{position:absolute;inset:18%;border:3px solid;border-radius:50%;opacity:0}
.pp-flashout{position:absolute;inset:0;z-index:20;pointer-events:none;opacity:0;background:radial-gradient(circle at 50% 30%,#fff,var(--pp-light) 45%,var(--pp-accent))}
.pp-root :focus-visible{outline:3px solid var(--pp-ring);outline-offset:2px}
.pp-root .pp-card{border-radius:var(--pp-r,18px)}
.pp-root .pp-card :is(h3,h4),.pp-root .pp-card :is(h3,h4) *{font-family:var(--font-body)!important}
.pp-root :is(h1,h2){text-wrap:balance}
.pp-emblem{border-radius:50%;background:radial-gradient(closest-side,var(--pp-deep) 30%,transparent);background:radial-gradient(closest-side,color-mix(in srgb,var(--pp-deep) 58%,transparent) 20%,transparent)}
.pp-root :is(button,a).rounded-xl,.pp-root .pp-glass.rounded-xl{border-radius:var(--pp-br,12px)}
.pp-root .pp-card :is(.rounded-xl,.rounded-2xl):not(button,a){border-radius:var(--pp-ri,12px)}
.pp-root .pp-card{box-shadow:0 1px 2px rgba(0,0,0,.03),0 12px 26px -22px rgba(0,0,0,.28)}
.pp-root[data-skin=luxe] .pp-card{border-color:var(--pp-mark)!important}
.pp-root[data-skin=luxe]{--pp-ease:cubic-bezier(.16,1,.3,1);--pp-dur:.9s;--pp-dur2:1.15s}
.pp-root[data-skin=soft] .pp-card{box-shadow:0 14px 30px -22px var(--pp-accent)}
.pp-root[data-skin=sweet] .pp-card{border-color:var(--pp-mark)!important;box-shadow:0 14px 30px -22px var(--pp-accent)}
.pp-root[data-skin=soft],.pp-root[data-skin=sweet]{--pp-ease:cubic-bezier(.34,1.5,.64,1);--pp-dur:.55s;--pp-dur2:.8s}
.pp-root[data-skin=tech] .pp-card{border-color:var(--pp-mark)!important;box-shadow:0 14px 30px -20px var(--pp-accent)}
.pp-root[data-skin=tech]{--pp-ease:cubic-bezier(.7,0,.2,1);--pp-dur:.4s;--pp-dur2:.5s}
.pp-root[data-skin=plate] .pp-card{box-shadow:2px 2px 0 0 var(--pp-mark)}
.pp-sheet-h{max-height:92vh;max-height:92dvh}
.pp-word{display:inline-block;overflow:hidden;vertical-align:top;max-width:100%;padding:0 .04em .14em;margin:0 -.04em -.14em}
.pp-word-seen{display:inline-block;max-width:100%;overflow-wrap:anywhere}
.pp-word,.pp-word *,.pp-display,.pp-display *{font-family:var(--font-heading)}
.pp-tilt{position:relative}
.pp-magnet{position:relative;overflow:hidden}
.pp-glass{background:rgba(255,255,255,.13);border:1px solid rgba(255,255,255,.24);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}
.pp-strike{position:absolute;left:-2px;right:-2px;top:52%;height:2px;border-radius:2px;background:currentColor;transform-origin:0 50%}
.pp-gift{position:relative;display:inline-flex;align-items:center;justify-content:center;width:136px;height:128px}
.pp-gift svg{overflow:visible}
.pp-gift-halo{position:absolute;inset:-14%;border-radius:50%}
.pp-gift-rays{opacity:0;transform-origin:70px 62px}
.pp-draw{stroke-dasharray:1;stroke-dashoffset:0}
.pp-hero{text-shadow:0 1px 14px rgba(0,0,0,.28)}
.pp-hero a,.pp-hero .pp-shimmer,.pp-stage .pp-shimmer{text-shadow:none}
@media (prefers-reduced-motion: no-preference){
  .pp-scene{opacity:0;animation:pp-fade 1.4s .15s ease-out forwards}
  .pp-bd{animation:pp-fade .9s ease-out both}
  .pp-bd-drift{animation:pp-bd-drift 15s ease-in-out infinite}
  .pp-bd-steam{animation:pp-bd-steam 8.1s linear infinite}
  .pp-bd-glint{animation:pp-bd-glint 4.2s ease-in-out infinite}
  .pp-bd-sweep{opacity:1;background-size:260% 100%;animation:pp-bd-sweep 7.5s cubic-bezier(.45,0,.4,1) 1s infinite both}
  .pp-bd-chalk{-webkit-mask-image:linear-gradient(105deg,#000 40%,transparent 60%);mask-image:linear-gradient(105deg,#000 40%,transparent 60%);-webkit-mask-size:320% 100%;mask-size:320% 100%;animation:pp-bd-chalk 1.5s var(--pp-at) ease-in-out both,pp-bd-float 7s calc(var(--pp-at) + 1.5s) ease-in-out infinite}
  .pp-bd-shop{animation:pp-bd-shop 1s .1s cubic-bezier(.2,.9,.25,1.15) both}
  .pp-bd-bag{animation:pp-bd-drop .8s var(--pp-at) cubic-bezier(.25,.9,.3,1.25) both,pp-bd-sway 5.2s calc(var(--pp-at) + .8s) ease-in-out infinite}
  .pp-bd-snip{--pp-dir:1;animation:pp-bd-snip 5.5s 1.2s ease-in-out infinite}
  .pp-bd-snipb{--pp-dir:-1}
  .pp-bd-rock{animation:pp-bd-rock 6.5s var(--pp-at) ease-in-out infinite}
  .pp-depth{transform:translate3d(0,calc(var(--pp-sy,0) * .2px),0);opacity:calc(1 - var(--pp-sy,0) / 560)}
  .pp-reveal{opacity:0;transform:translateY(18px);transition:opacity var(--pp-dur,.6s) ease,transform var(--pp-dur2,.75s) var(--pp-ease,cubic-bezier(.2,.8,.2,1))}
  .pp-reveal.pp-in{opacity:1;transform:none}
  .pp-rv{opacity:0;transition:opacity var(--pp-dur,.6s) ease,transform var(--pp-dur2,.75s) var(--pp-ease,cubic-bezier(.2,.8,.2,1))}
  .pp-rv-up{transform:translateY(24px)}.pp-rv-left{transform:perspective(900px) translateX(-46px) rotateY(24deg)}.pp-rv-right{transform:translateX(46px)}.pp-rv-zoom{transform:scale(.88)}
  .pp-rv-flip{transform:perspective(900px) rotateX(38deg) translateY(44px) scale(.94);transform-origin:50% 100%}
  .pp-rv.pp-in{opacity:1;transform:none}
  .pp-rv .pp-pt{opacity:0;transform:translateY(14px);clip-path:inset(0 100% 0 0);transition:opacity .4s ease,transform .7s cubic-bezier(.16,1,.3,1),clip-path .95s cubic-bezier(.16,1,.3,1)}
  .pp-rv.pp-in .pp-pt{opacity:1;transform:none;clip-path:inset(0 0 0 0)}
  .pp-rv .pp-num{background-size:0 100%}
  .pp-rv.pp-in .pp-num{background-size:100% 100%;transition:background-size .7s 1s cubic-bezier(.16,1,.3,1)}
  .pp-tile svg *{stroke-dasharray:80;stroke-dashoffset:80}
  .pp-in .pp-tile svg *{stroke-dashoffset:0;transition:stroke-dashoffset 1.3s .45s cubic-bezier(.5,0,.2,1)}
  .pp-tilt .pp-tile,.pp-tilt h3,.pp-tilt h4{transition:transform .35s cubic-bezier(.2,.8,.2,1)}
  .pp-tilt.pp-tilting .pp-tile{transform:translateZ(46px) scale(1.06)}.pp-tilt.pp-tilting :is(h3,h4){transform:translateZ(30px)}.pp-tilt.pp-tilting .pp-magnet{translate:0 0 24px}
  .pp-in .pp-edge::before,.pp-in.pp-edge::before{opacity:1;animation:pp-orbit 4s linear 2,pp-rest 1s 7s linear forwards}
  .pp-in .pp-edge.pp-tilting::before{opacity:1;animation:pp-orbit 2s linear infinite}
  .pp-rv.pp-in .pp-tile{animation:pp-pop-in .55s .25s cubic-bezier(.2,.9,.3,1.4) both}
  .pp-stage{animation:pp-fade .45s ease-out}
  .pp-lift{transition:transform .25s cubic-bezier(.2,.8,.2,1),box-shadow .25s ease}
  .pp-lift:hover{transform:translateY(-4px);box-shadow:0 2px 4px rgba(0,0,0,.04),0 22px 40px -18px rgba(0,0,0,.28)}
  .pp-tilt{transition:transform .3s cubic-bezier(.2,.8,.2,1),box-shadow .3s ease;transform-style:preserve-3d;will-change:transform}
  .pp-tilt::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;opacity:0;transition:opacity .25s ease;background:radial-gradient(circle at var(--gx,50%) var(--gy,50%),rgba(255,255,255,.55),transparent 44%);mix-blend-mode:soft-light}
  .pp-tilt.pp-tilting{box-shadow:0 2px 4px rgba(0,0,0,.05),0 26px 46px -20px rgba(0,0,0,.34)}
  .pp-tilt.pp-tilting::after{opacity:1}
  .pp-magnet{transition:transform .22s cubic-bezier(.2,.8,.2,1),background-color .2s ease,color .2s ease,box-shadow .2s ease}
  .pp-landed{animation:pp-land .6s .3s cubic-bezier(.16,1,.3,1) both}
  .pp-em-l{stroke-dasharray:1;stroke-dashoffset:1;animation:pp-draw 1.1s cubic-bezier(.6,0,.2,1) forwards}
  .pp-em-turn{animation:pp-turn 14s linear infinite}.pp-em-turnback{animation:pp-turn 9.6s linear infinite reverse}
  .pp-em-sway{animation:pp-em-sway 5s ease-in-out infinite alternate}
  .pp-em-rise{animation:pp-em-rise 3.4s ease-in-out infinite both}
  .pp-em-glint{animation:pp-twinkle 2.8s 1.2s ease-in-out infinite both}
  .pp-em-lamp{animation:pp-em-lamp 3.6s ease-in-out infinite alternate}
  .pp-em-ripple{animation:pp-em-ripple 3.4s ease-in-out infinite both}
  .pp-em-beat{animation:pp-em-beat 1.8s ease-in-out infinite}
  .pp-em-lift{animation:pp-em-lift 3.2s cubic-bezier(.5,0,.3,1) infinite}
  .pp-em-speed{animation:pp-em-speed 1.5s linear infinite}
  .pp-em-seek{animation:pp-em-seek 7s cubic-bezier(.4,0,.2,1) infinite}
  .pp-emblem{transform:translate3d(0,calc(var(--pp-sy,0) * -.08px),0)}
  .pp-magnet:active{transform:scale(.96)}
  .pp-ripple{position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:currentColor;opacity:.28;pointer-events:none;animation:pp-ripple .6s ease-out forwards}
  .pp-backdrop{animation:pp-fade .25s ease-out}
  .pp-sheet{animation:pp-sheet .5s cubic-bezier(.2,.9,.25,1)}
  .pp-pop{animation:pp-pop .42s cubic-bezier(.2,.9,.3,1.4)}
  .pp-bump{animation:pp-pop .4s ease-out}
  .pp-go .pp-hero>*{animation:pp-up .7s cubic-bezier(.2,.8,.2,1) both}
  .pp-go .pp-hero>*:nth-child(3){animation-delay:.42s}.pp-go .pp-hero>*:nth-child(4){animation-delay:.52s}.pp-go .pp-hero>*:nth-child(5){animation-delay:.62s}
  .pp-go .pp-hero>h1{animation:none}
  .pp-word-seen{opacity:0}
  .pp-reveal.pp-in .pp-word-seen{animation:pp-rise .95s cubic-bezier(.16,1,.3,1) both}
  .pp-wiggle{transform-origin:50% 60%;animation:pp-wiggle 3.2s ease-in-out infinite}
  .pp-topbar>*{animation:pp-down .6s cubic-bezier(.2,.8,.2,1) both}
  .pp-wash{will-change:transform}
  .pp-wash-0{animation:pp-wash-a 21s ease-in-out infinite alternate}.pp-wash-1{animation:pp-wash-b 26s ease-in-out infinite alternate}.pp-wash-2{animation:pp-wash-c 31s ease-in-out infinite alternate}
  .pp-motif{animation:pp-slide 9s linear infinite}
  .pp-panel,.pp-fill{animation:pp-flowbg 7s ease-in-out infinite alternate}
  .pp-dg-in{animation:pp-dg .72s cubic-bezier(.2,1,.3,1) both}
  .pp-dg-in::before{content:attr(data-old);content:attr(data-old) / "";position:absolute;left:0;right:0;bottom:100%;text-align:center}
  .pp-drop svg{animation:pp-drop 2.6s cubic-bezier(.5,0,.25,1) infinite both}
  .pp-beam{stroke-dasharray:.34 1;opacity:1;animation:pp-beam 3.2s cubic-bezier(.5,0,.25,1) infinite both}
  .pp-ringhit{animation:pp-ringhit .95s .62s cubic-bezier(.16,1,.3,1) both}
  .pp-added{position:relative;overflow:hidden}
  .pp-added::after{content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(105deg,transparent 30%,var(--pp-mark) 46%,var(--pp-light) 50%,var(--pp-mark) 54%,transparent 70%);transform:translateX(-100%);animation:pp-pass 1.1s .3s cubic-bezier(.4,0,.2,1) both}
  .pp-god{animation:pp-turn 16s linear infinite}
  .pp-gift-open .pp-god{animation:pp-godopen .75s ease-in forwards}
  .pp-shock{animation:pp-shock .75s cubic-bezier(.1,.7,.3,1) forwards}.pp-shock-2{animation-delay:.12s}
  .pp-flashout{animation:pp-flashout .65s ease-out both}
  .pp-slam{transform-origin:0 60%;animation:pp-slam .85s .15s cubic-bezier(.16,1,.3,1) both}
  .pp-ink{background-size:240% 100%;-webkit-background-clip:text;background-clip:text;color:transparent!important;animation:pp-flowbg 3.2s ease-in-out infinite alternate}
  .pp-shimmer{background:linear-gradient(110deg,var(--pp-name,#fff) 36%,var(--pp-shine) 46%,var(--pp-shine2,var(--pp-shine)) 54%,var(--pp-name,#fff) 64%);background-size:320% 100%;background-position:100% 0;-webkit-background-clip:text;background-clip:text;color:transparent;animation:pp-shine 5.5s cubic-bezier(.4,0,.3,1) infinite}
  .pp-cine-ch{transform-origin:50% 100%;animation:pp-cine .85s cubic-bezier(.16,1,.3,1) both}
  .pp-flare{animation:pp-flare 1.5s .35s cubic-bezier(.4,0,.2,1) both}
  .pp-marquee{will-change:transform}
  .pp-logo{transition:transform .25s ease,box-shadow .25s ease}
  .pp-logo:hover{transform:translateY(-3px);box-shadow:0 10px 20px -14px rgba(0,0,0,.35)}
  .pp-row{animation:pp-up .55s cubic-bezier(.2,.8,.2,1) both}
  .pp-cta{position:relative;overflow:hidden}
  .pp-cta::after{content:"";position:absolute;inset:0;background:linear-gradient(110deg,transparent 35%,rgba(255,255,255,.4) 50%,transparent 65%);transform:translateX(-100%);animation:pp-sweep 3s ease-in-out infinite;pointer-events:none}
  .pp-halo{animation:pp-glow 2.6s ease-in-out infinite}
  .pp-halo::before{opacity:1;animation:pp-orbit 2.8s linear infinite}
  .pp-save{animation:pp-save 2.2s ease-in-out infinite}
  .pp-head{animation:pp-nudge 2.4s ease-in-out infinite}
  .pp-tick{animation:pp-tick .35s cubic-bezier(.2,.8,.2,1)}
  .pp-strike{transform:scaleX(0);animation:pp-grow .5s .35s cubic-bezier(.2,.8,.2,1) forwards}
  .pp-toast{animation:pp-toast 2.6s cubic-bezier(.2,.8,.2,1) both}
  .pp-badge{animation:pp-pop .45s cubic-bezier(.2,.9,.3,1.4)}
  .pp-draw{stroke-dashoffset:1;animation:pp-draw .7s .15s cubic-bezier(.6,0,.3,1) forwards}
  .pp-draw-2{animation-delay:.7s;animation-duration:.45s}
  .pp-accepted{animation:pp-sheet .6s cubic-bezier(.2,.9,.25,1)}
  .pp-progress{transition:transform .1s linear}
  .pp-gift-halo{animation:pp-breathe 2.6s ease-in-out infinite}
  .pp-gift svg{animation:pp-bob 2.6s ease-in-out infinite}
  .pp-gift-lid{transform-box:fill-box;transform-origin:50% 100%;animation:pp-peek 2.6s ease-in-out infinite}
  .pp-gift-s1,.pp-gift-s2,.pp-gift-s3{transform-box:fill-box;transform-origin:center;animation:pp-twinkle 1.8s ease-in-out infinite}
  .pp-gift-s2{animation-delay:.5s}.pp-gift-s3{animation-delay:1s}
  .pp-gift-open svg{animation:none}
  .pp-gift-open .pp-gift-lid{animation:pp-lidoff .7s cubic-bezier(.3,.7,.2,1) forwards}
  .pp-gift-open .pp-gift-box{transform-box:fill-box;transform-origin:50% 100%;animation:pp-boxpop .6s cubic-bezier(.2,.9,.3,1.3)}
  .pp-gift-open .pp-gift-rays{animation:pp-rays .75s ease-out forwards}
  .pp-gift-open .pp-gift-halo{animation:pp-flash .75s ease-out forwards}
}
/* a phone: no blur, no depth to work out */
@media (max-width:767px) and (prefers-reduced-motion: no-preference){
  .pp-cine-ch{animation-name:pp-cine-s}
  .pp-wash{width:150vmax;height:150vmax}
}
@media (prefers-reduced-motion: reduce){.pp-marquee{flex-wrap:wrap;justify-content:center;width:100%!important}.pp-logo{margin-bottom:.75rem}.pp-dupe{display:none}}
/* a phone keeps the brands in one row the client swipes, not a nine-card wall */
@media (prefers-reduced-motion: reduce) and (max-width: 639px){.pp-brandrow{overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}.pp-brandrow::-webkit-scrollbar{display:none}.pp-marquee{flex-wrap:nowrap;justify-content:flex-start;width:max-content!important}.pp-logo{margin-bottom:0}}
@keyframes pp-bd-drift{0%,100%{transform:translate(0,0) rotate(-6deg)}33%{transform:translate(26%,-46%) rotate(16deg)}66%{transform:translate(-22%,-16%) rotate(-20deg)}}
@keyframes pp-bd-steam{0%{opacity:0;transform:translate(-50%,-62%) scale(.7,.62)}22%{opacity:.62}60%{opacity:.36}100%{opacity:0;transform:translate(-38%,-104%) scale(1.25,1.12)}}
@keyframes pp-bd-glint{0%,58%,100%{opacity:0;transform:scale(.2) rotate(0)}78%{opacity:1;transform:scale(1) rotate(42deg)}}
@keyframes pp-bd-sweep{0%{background-position:130% 0}46%,100%{background-position:-30% 0}}
@keyframes pp-bd-chalk{from{-webkit-mask-position:100% 0;mask-position:100% 0}to{-webkit-mask-position:0 0;mask-position:0 0}}
@keyframes pp-bd-float{0%,100%{transform:none}50%{transform:translateY(-3%) rotate(1.4deg)}}
@keyframes pp-bd-shop{from{opacity:0;transform:translateY(7%) scale(.93)}60%{opacity:1}to{opacity:1;transform:none}}
@keyframes pp-bd-drop{from{opacity:0;transform:translateY(-34%)}55%{opacity:1}to{opacity:1;transform:none}}
@keyframes pp-bd-sway{0%,100%{transform:rotate(0)}30%{transform:rotate(1.5deg)}70%{transform:rotate(-1.5deg)}}
@keyframes pp-bd-rock{0%,100%{transform:none}50%{transform:translate(.7%,-1.6%) rotate(1.8deg)}}
@keyframes pp-bd-snip{0%,62%,78%,100%{transform:none}70%,86%{transform:rotate(calc(var(--pp-dir)*6deg))}}
@keyframes pp-shine{0%{background-position:100% 0}38%,100%{background-position:0 0}}
@keyframes pp-rise{from{opacity:0;transform:translateY(115%) rotate(6deg)}30%{opacity:1}to{opacity:1;transform:none}}
@keyframes pp-cine{from{opacity:0;filter:blur(14px);transform:translateY(.55em) rotateX(-82deg) scale(1.5)}55%{opacity:1}to{opacity:1;filter:none;transform:none}}
@keyframes pp-cine-s{from{opacity:0;transform:translateY(.6em) rotateX(-82deg) scale(1.3)}55%{opacity:1}to{opacity:1;transform:none}}
@keyframes pp-flare{0%{opacity:0;transform:translateX(-60%) scaleX(.3)}25%{opacity:1}75%{opacity:.9}100%{opacity:0;transform:translateX(190%) scaleX(1.2)}}
@keyframes pp-wash-a{from{transform:translate3d(-6vmax,-4vmax,0)}to{transform:translate3d(34vmax,22vmax,0) scale(1.12)}}
@keyframes pp-wash-b{from{transform:translate3d(8vmax,10vmax,0) scale(1.08)}to{transform:translate3d(-32vmax,-14vmax,0)}}
@keyframes pp-wash-c{from{transform:translate3d(-14vmax,6vmax,0)}to{transform:translate3d(26vmax,-22vmax,0) scale(1.15)}}
@keyframes pp-slide{to{transform:translate3d(32px,32px,0)}}
@keyframes pp-flowbg{from{background-position:0 0}to{background-position:100% 0}}
@keyframes pp-orbit{to{--pp-a:360deg}}
@keyframes pp-rest{to{opacity:0}}
@keyframes pp-dg{from{transform:translateY(100%)}to{transform:none}}
@keyframes pp-drop{0%,72%{transform:none}84%{transform:translateY(26px)}84.1%{transform:translateY(-26px)}96%,100%{transform:none}}
@keyframes pp-beam{0%{stroke-dashoffset:.34}62%,100%{stroke-dashoffset:-1}}
@keyframes pp-ringhit{0%{opacity:0;transform:scale(.97)}25%{opacity:1}100%{opacity:0;transform:scale(1.07)}}
@keyframes pp-pass{to{transform:translateX(100%)}}
@keyframes pp-land{from{opacity:0;transform:translateY(-14px)}to{opacity:1;transform:none}}
@keyframes pp-em-sway{from{transform:rotate(-4deg)}to{transform:rotate(5deg)}}
@keyframes pp-em-rise{0%{opacity:0;transform:translateY(8px)}40%{opacity:1}100%{opacity:0;transform:translateY(-10px)}}
@keyframes pp-em-lamp{0%,30%{opacity:.25}60%,100%{opacity:1}}
@keyframes pp-em-ripple{0%,100%{opacity:.25;transform:translateY(-1px)}50%{opacity:1;transform:translateY(2px)}}
@keyframes pp-em-beat{0%,40%,100%{transform:scale(1)}12%{transform:scale(1.06)}24%{transform:scale(1)}32%{transform:scale(1.035)}}
@keyframes pp-em-lift{0%,100%{transform:translateY(0)}45%,55%{transform:translateY(-9px)}}
@keyframes pp-em-speed{0%{opacity:0;transform:translateX(14px)}35%{opacity:.9}100%{opacity:0;transform:translateX(-12px)}}
@keyframes pp-em-seek{0%,100%{transform:rotate(24deg)}30%{transform:rotate(-18deg)}45%{transform:rotate(42deg)}70%{transform:rotate(8deg)}}
@keyframes pp-turn{to{transform:rotate(360deg)}}
@keyframes pp-godopen{to{transform:rotate(60deg) scale(2.2);opacity:0}}
@keyframes pp-shock{0%{opacity:1;transform:scale(.3)}100%{opacity:0;transform:scale(3.4)}}
@keyframes pp-flashout{0%{opacity:1}100%{opacity:0}}
@keyframes pp-slam{0%{opacity:0;transform:scale(1.7);filter:blur(8px)}60%{opacity:1;filter:none}100%{opacity:1;transform:none;filter:none}}
@keyframes pp-glow{0%,100%{box-shadow:0 6px 18px -8px var(--pp-accent),0 0 0 0 var(--pp-glow)}50%{box-shadow:0 10px 34px -4px var(--pp-accent),0 0 0 5px var(--pp-glow)}}
@keyframes pp-sweep{0%,55%{transform:translateX(-100%)}100%{transform:translateX(100%)}}
@keyframes pp-save{0%,100%{box-shadow:0 0 0 0 rgba(255,255,255,0)}50%{box-shadow:0 0 0 6px var(--pp-glow,rgba(0,0,0,.14))}}
@keyframes pp-fade{from{opacity:0}to{opacity:1}}
@keyframes pp-up{from{opacity:0;transform:translateY(28px) scale(.98)}to{opacity:1;transform:none}}
@keyframes pp-down{from{opacity:0;transform:translateY(-14px)}to{opacity:1;transform:none}}
@keyframes pp-sheet{from{opacity:0;transform:translateY(46px) scale(.94)}to{opacity:1;transform:none}}
@keyframes pp-pop{0%{transform:scale(1)}40%{transform:scale(1.14)}100%{transform:scale(1)}}
@keyframes pp-pop-in{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
@keyframes pp-nudge{0%,100%{transform:translateX(0)}50%{transform:translateX(3px)}}
@keyframes pp-ripple{to{transform:scale(24);opacity:0}}
@keyframes pp-wiggle{0%,72%,100%{transform:rotate(0)}76%{transform:rotate(-16deg) scale(1.12)}82%{transform:rotate(13deg) scale(1.12)}88%{transform:rotate(-9deg)}94%{transform:rotate(5deg)}}
@keyframes pp-tick{from{transform:translateY(-60%);opacity:0}to{transform:none;opacity:1}}
@keyframes pp-grow{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@keyframes pp-toast{0%{opacity:0;transform:translateY(16px) scale(.94)}12%,82%{opacity:1;transform:none}100%{opacity:0;transform:translateY(-8px)}}
@keyframes pp-draw{to{stroke-dashoffset:0}}
@keyframes pp-breathe{0%,100%{opacity:.55;transform:scale(.92)}50%{opacity:1;transform:scale(1.06)}}
@keyframes pp-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-7px)}}
@keyframes pp-peek{0%,68%,100%{transform:translateY(0) rotate(0)}78%{transform:translateY(-7px) rotate(-4deg)}88%{transform:translateY(-2px) rotate(2deg)}}
@keyframes pp-twinkle{0%,100%{opacity:.2;transform:scale(.6)}50%{opacity:1;transform:scale(1.15)}}
@keyframes pp-lidoff{to{transform:translate(38px,-96px) rotate(40deg);opacity:0}}
@keyframes pp-boxpop{0%{transform:scale(1)}40%{transform:scale(1.1,.9)}100%{transform:scale(1)}}
@keyframes pp-rays{0%{opacity:0;transform:scale(.4)}40%{opacity:.95}100%{opacity:0;transform:scale(1.6)}}
@keyframes pp-flash{0%{opacity:.7;transform:scale(1)}50%{opacity:1;transform:scale(1.5)}100%{opacity:0;transform:scale(1.9)}}`;
