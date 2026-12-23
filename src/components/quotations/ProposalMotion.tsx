import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ProposalTheme } from '../../../shared/contracts';

/**
 * The motion of the client's proposal (PublicProposalPage): the industry scene, the opening, the reveals, the tilting cards, the magnetic
 * buttons, the gift and the countdown. Every piece is decoration on top of a page that works without it: with "reduce motion" the opening
 * and the bursts are skipped, the scene is one still picture and every element is simply in its final place.
 */

type Fx = typeof import('./proposalFx');
let fxLoad: Promise<Fx> | null = null;
/** The canvas engine (scenes, confetti, the flight to the cart): its own chunk, fetched once after the page is up. */
export const loadFx = (): Promise<Fx> => (fxLoad ??= import('./proposalFx'));

export const reduced = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** The industry's animated scene, filling its (positioned) parent behind the content. */
export const Scene: React.FC<{ theme: ProposalTheme; className?: string }> = ({ theme, className = '' }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let stop: (() => void) | undefined; let gone = false;
    loadFx().then(fx => { if (!gone && ref.current) stop = fx.startScene(ref.current, { preset: theme.preset, accent: theme.accent, primary: theme.primary }); }, () => undefined);
    return () => { gone = true; stop?.(); };
  }, [theme.preset, theme.accent, theme.primary]);
  return <canvas ref={ref} aria-hidden="true" data-testid="pp-scene" className={`pp-scene pointer-events-none absolute inset-0 w-full h-full ${className}`} />;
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
/** A card that leans towards the pointer (a mouse), or towards the finger while it is pressed (touch), with a moving highlight. */
export const Tilt: React.FC<{ className?: string; style?: React.CSSProperties; max?: number; children: React.ReactNode }> = ({ className = '', style, max = 7, children }) => {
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
  return <div ref={ref} className={`pp-tilt ${className}`} style={style}>{children}</div>;
};

/** A button that is drawn a little towards the mouse, and answers a press (mouse or finger) with a ripple from where it was touched. */
export const Magnet = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement>>(({ className = '', children, onPointerDown, ...rest }, fwd) => {
  const ref = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced() || !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return;
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect(); const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      el.style.transform = `translate(${Math.max(-8, Math.min(8, dx * 0.2)).toFixed(1)}px,${Math.max(-6, Math.min(6, dy * 0.3)).toFixed(1)}px)`;
    };
    const leave = () => { el.style.transform = ''; };
    el.addEventListener('pointermove', move); el.addEventListener('pointerleave', leave);
    return () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerleave', leave); };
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
/**
 * A title whose words rise into place one after another (and, on the metallic themes, catch the light): at the hero's entrance, or ("seen")
 * when its section scrolls into view. The text reads the same to a screen reader.
 */
export const Words: React.FC<{ text: string; shimmer?: boolean; delay?: number; seen?: boolean }> = ({ text, shimmer, delay = 0, seen }) => (
  <>{text.split(/\s+/).filter(Boolean).map((w, i) => (
    <React.Fragment key={i}>
      <span className="pp-word"><span className={seen ? 'pp-word-seen' : 'pp-word-in'} style={{ animationDelay: `${delay + i * (seen ? 55 : 90)}ms` }}>{shimmer ? <span className="pp-shimmer">{w}</span> : w}</span></span>{' '}
    </React.Fragment>
  ))}</>
);

/* ---------------------------------------------------------------- the opening */
const INTRO_MS = 2400;
/** The neutral dark the opening starts from while the proposal is still loading (no theme is known yet). */
const NIGHT = '#14161D';
const Mark: React.FC<{ ring: string; still?: boolean }> = ({ ring, still }) => (
  <>
    <span className={`${still ? '' : 'pp-intro-logo '}relative inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-white p-2 shadow-2xl`}>
      <img src="/amuwa-logo.png" alt="" width={64} height={64} className="h-full w-full object-contain" />
      <span className="pp-intro-ring" style={{ borderColor: ring }} />
    </span>
    <p className={`${still ? '' : 'pp-intro-brand '}mt-3 text-sm font-bold tracking-wide`}>Amuwa Corporation</p>
  </>
);

/** While the proposal loads (and the opening is still due): Amuwa's mark on the dark screen the opening continues from, instead of a grey placeholder. */
export const Splash: React.FC = () => (
  <div role="status" aria-label="Loading your proposal" className="fixed inset-0 z-50 text-center text-white" style={{ backgroundColor: NIGHT }}>
    <div className="absolute inset-x-0 top-[24%] flex flex-col items-center px-6"><Mark ring="#ffffff" /></div>
    <span className="sr-only">Loading your proposal…</span>
  </div>
);

/**
 * The opening: Amuwa's mark, then the client's own business name over its industry scene, then the page. About two and a half seconds, once per
 * browser tab; any tap, key or scroll lifts it at once. Decoration only (hidden from screen readers; the page is already there underneath).
 */
export const Intro: React.FC<{ theme: ProposalTheme; name: string; font: React.CSSProperties; onLift: () => void }> = ({ theme: t, name, font, onLift }) => {
  const [phase, setPhase] = useState<'in' | 'out' | 'gone'>('in');
  const lifted = useRef(false);
  const done = useRef(onLift); done.current = onLift;
  const lift = useCallback(() => {
    if (lifted.current) return;
    lifted.current = true; setPhase('out'); done.current();
    window.setTimeout(() => setPhase('gone'), 760);
  }, []);
  useEffect(() => {
    try { window.sessionStorage.setItem('pp-intro', '1'); } catch { /* no storage: it plays again next time */ }
    const id = window.setTimeout(lift, INTRO_MS);
    window.addEventListener('keydown', lift); window.addEventListener('wheel', lift, { passive: true }); window.addEventListener('touchmove', lift, { passive: true });
    return () => { window.clearTimeout(id); window.removeEventListener('keydown', lift); window.removeEventListener('wheel', lift); window.removeEventListener('touchmove', lift); };
  }, [lift]);
  if (phase === 'gone') return null;
  const words = name.split(/\s+/).filter(Boolean);
  const per = Math.min(45, 700 / Math.max(1, name.length));
  let n = 0;
  return (
    <div aria-hidden="true" data-testid="pp-intro" onClick={lift} className={`pp-intro fixed inset-0 z-50 text-center text-white${phase === 'out' ? ' pp-intro-out' : ''}`} style={{ backgroundColor: t.primary }}>
      <div className="absolute inset-0" style={{ backgroundImage: `radial-gradient(ellipse at 50% 36%, ${t.accent}44, transparent 60%), radial-gradient(ellipse at 50% 125%, rgba(0,0,0,.5), transparent 62%)` }} />
      <Scene theme={t} />
      {/* the loading screen's dark gives way to the industry's own colour */}
      <div className="pp-intro-veil absolute inset-0" style={{ backgroundColor: NIGHT }} />
      <div className="pp-intro-skirt" style={{ backgroundColor: t.primary }} />
      <div className="absolute inset-x-0 top-[24%] flex flex-col items-center px-6">
        <Mark ring={t.accent} still />
        <span className="pp-intro-rule mt-5 block h-px w-28" style={{ background: `linear-gradient(90deg, transparent, ${t.accent}, transparent)` }} />
        <p className="pp-intro-kicker mt-5 text-[11px] font-semibold uppercase">A growth plan prepared for</p>
        <p className="pp-display mt-2 max-w-[92vw] text-[clamp(34px,9.5vw,68px)] leading-[1.06]" style={{ ...font, perspective: '600px' }}>
          {words.map((w, wi) => (
            <span key={wi} className="mx-[0.12em] inline-block whitespace-nowrap">
              {[...w].map((ch, ci) => <span key={ci} className="pp-intro-ch inline-block" style={{ animationDelay: `${Math.round(450 + n++ * per)}ms` }}>{ch}</span>)}
            </span>
          ))}
        </p>
      </div>
      <span className="pp-intro-bar absolute bottom-12 left-1/2 block h-0.5 w-40 -translate-x-1/2 overflow-hidden rounded bg-white/20"><i style={{ background: t.accent }} /></span>
      <span className="absolute bottom-5 left-0 right-0 text-[11px] opacity-60">Tap to continue</span>
    </div>
  );
};

/** Whether this browser tab still has to see the opening (once per tab; never with reduced motion). The opening marks itself as seen. */
export function introPending(): boolean {
  if (typeof window === 'undefined' || reduced()) return false;
  try { return window.sessionStorage.getItem('pp-intro') !== '1'; } catch { return true; }
}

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
        <span key={label} className="min-w-[50px] rounded-xl bg-white/15 px-2 py-1.5 text-center backdrop-blur-sm">
          <span className="block overflow-hidden text-xl font-extrabold leading-tight tabular-nums"><span key={v} className="pp-tick block">{String(v).padStart(2, '0')}</span></span>
          <span className="block text-[10px] font-semibold uppercase tracking-wider opacity-80">{label}</span>
        </span>
      ))}
    </div>
  );
};

const RAYS = Array.from({ length: 10 }, (_, i) => { const a = (i / 10) * Math.PI * 2; return { x1: 70 + Math.cos(a) * 46, y1: 62 + Math.sin(a) * 46, x2: 70 + Math.cos(a) * 66, y2: 62 + Math.sin(a) * 66 }; });
/** The wrapped offer: it bobs and its lid peeks; opened, the lid flies off and light comes out. */
export const GiftBox: React.FC<{ accent: string; open: boolean }> = ({ accent, open }) => (
  <span className={`pp-gift${open ? ' pp-gift-open' : ''}`} aria-hidden="true">
    <span className="pp-gift-halo" style={{ background: `radial-gradient(circle, ${accent}70, transparent 62%)` }} />
    <svg viewBox="0 0 140 140" width="150" height="150" className="relative">
      <ellipse cx="70" cy="127" rx="38" ry="5" fill="#000" opacity=".28" />
      <g className="pp-gift-rays" stroke="#fff" strokeWidth="2.5" strokeLinecap="round">{RAYS.map((r, i) => <line key={i} {...r} />)}</g>
      <g className="pp-gift-box">
        <rect x="30" y="62" width="80" height="60" rx="7" fill="#fff" />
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
.pp-root :focus-visible{outline:3px solid var(--pp-ring);outline-offset:2px}
.pp-root .pp-card{border-radius:var(--pp-r,18px)}
.pp-root :is(button,a).rounded-xl,.pp-root .pp-glass.rounded-xl{border-radius:var(--pp-br,12px)}
.pp-root .pp-card :is(.rounded-xl,.rounded-2xl):not(button,a){border-radius:var(--pp-ri,12px)}
.pp-root[data-skin=luxe] .pp-card{outline:1px solid var(--pp-line);outline-offset:-6px}
.pp-root[data-skin=luxe]{--pp-ease:cubic-bezier(.16,1,.3,1);--pp-dur:.9s;--pp-dur2:1.15s}
.pp-root[data-skin=soft] .pp-card{box-shadow:0 1px 2px rgba(0,0,0,.03),0 20px 42px -24px var(--pp-accent)}
.pp-root[data-skin=sweet] .pp-card{border-style:dashed;border-width:1.5px;border-color:var(--pp-line)!important}
.pp-root[data-skin=soft],.pp-root[data-skin=sweet]{--pp-ease:cubic-bezier(.34,1.5,.64,1);--pp-dur:.55s;--pp-dur2:.8s}
.pp-root[data-skin=tech] .pp-card{box-shadow:0 0 0 1px var(--pp-line),0 20px 38px -22px var(--pp-accent)}
.pp-root[data-skin=tech] .pp-kicker{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.14em}
.pp-root[data-skin=tech]{--pp-ease:cubic-bezier(.7,0,.2,1);--pp-dur:.4s;--pp-dur2:.5s}
.pp-root[data-skin=plate] .pp-card{border-width:1.5px;box-shadow:4px 4px 0 0 var(--pp-line)}
.pp-hero-h{min-height:58vh;min-height:58svh}
@media (min-width:768px){.pp-hero-h{min-height:460px}}
.pp-sheet-h{max-height:92vh;max-height:92dvh}
.pp-word{display:inline-block;overflow:hidden;vertical-align:top;max-width:100%;padding:0 .04em .14em;margin:0 -.04em -.14em}
.pp-word-in,.pp-word-seen{display:inline-block;max-width:100%;overflow-wrap:anywhere}
.pp-word,.pp-word *,.pp-display,.pp-display *{font-family:var(--font-heading)}
.pp-tilt{position:relative}
.pp-magnet{position:relative;overflow:hidden}
.pp-glass{background:rgba(255,255,255,.13);border:1px solid rgba(255,255,255,.24);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px)}
.pp-strike{position:absolute;left:-2px;right:-2px;top:52%;height:2px;border-radius:2px;background:currentColor;transform-origin:0 50%}
.pp-gift{position:relative;display:inline-flex;align-items:center;justify-content:center;width:170px;height:160px}
.pp-gift svg{overflow:visible}
.pp-gift-halo{position:absolute;inset:-14%;border-radius:50%}
.pp-gift-rays{opacity:0;transform-origin:70px 62px}
.pp-draw{stroke-dasharray:1;stroke-dashoffset:0}
.pp-intro-veil{opacity:0}
.pp-hero{text-shadow:0 1px 14px rgba(0,0,0,.28)}
.pp-hero a,.pp-hero .pp-shimmer{text-shadow:none}
@media (prefers-reduced-motion: no-preference){
  .pp-scene{opacity:0;animation:pp-fade 1.4s .15s ease-out forwards}
  .pp-depth{transform:translate3d(0,calc(var(--pp-sy,0) * .2px),0);opacity:calc(1 - var(--pp-sy,0) / 560)}
  .pp-reveal{opacity:0;transform:translateY(18px);transition:opacity var(--pp-dur,.6s) ease,transform var(--pp-dur2,.75s) var(--pp-ease,cubic-bezier(.2,.8,.2,1))}
  .pp-reveal.pp-in{opacity:1;transform:none}
  .pp-rv{opacity:0;transition:opacity var(--pp-dur,.6s) ease,transform var(--pp-dur2,.75s) var(--pp-ease,cubic-bezier(.2,.8,.2,1))}
  .pp-rv-up{transform:translateY(24px)}.pp-rv-left{transform:translateX(-30px)}.pp-rv-right{transform:translateX(30px)}.pp-rv-zoom{transform:scale(.88)}
  .pp-rv-flip{transform:perspective(800px) rotateX(20deg) translateY(26px);transform-origin:50% 100%}
  .pp-rv.pp-in{opacity:1;transform:none}
  .pp-rv .pp-pt{opacity:0;transform:translateX(-12px);transition:opacity .45s ease,transform .5s cubic-bezier(.2,.8,.2,1)}
  .pp-rv.pp-in .pp-pt{opacity:1;transform:none}
  .pp-rv.pp-in .pp-tile{animation:pp-pop-in .55s .25s cubic-bezier(.2,.9,.3,1.4) both}
  .pp-stage{animation:pp-fade .45s ease-out}
  .pp-reveal.pp-in .pp-rule,.pp-in>.pp-rule{transform:none}
  .pp-rule{transform:scaleX(0);transform-origin:0 50%;transition:transform .8s .25s cubic-bezier(.2,.8,.2,1)}
  .pp-lift{transition:transform .25s cubic-bezier(.2,.8,.2,1),box-shadow .25s ease}
  .pp-lift:hover{transform:translateY(-4px);box-shadow:0 2px 4px rgba(0,0,0,.04),0 22px 40px -18px rgba(0,0,0,.28)}
  .pp-tilt{transition:transform .3s cubic-bezier(.2,.8,.2,1),box-shadow .3s ease;transform-style:preserve-3d;will-change:transform}
  .pp-tilt::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;opacity:0;transition:opacity .25s ease;background:radial-gradient(circle at var(--gx,50%) var(--gy,50%),rgba(255,255,255,.55),transparent 44%);mix-blend-mode:soft-light}
  .pp-tilt.pp-tilting{box-shadow:0 2px 4px rgba(0,0,0,.05),0 26px 46px -20px rgba(0,0,0,.34)}
  .pp-tilt.pp-tilting::after{opacity:1}
  .pp-magnet{transition:transform .22s cubic-bezier(.2,.8,.2,1),background-color .2s ease,color .2s ease,box-shadow .2s ease}
  .pp-magnet:active{transform:scale(.96)}
  .pp-ripple{position:absolute;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:currentColor;opacity:.28;pointer-events:none;animation:pp-ripple .6s ease-out forwards}
  .pp-backdrop{animation:pp-fade .25s ease-out}
  .pp-sheet{animation:pp-sheet .5s cubic-bezier(.2,.9,.25,1)}
  .pp-pop{animation:pp-pop .42s cubic-bezier(.2,.9,.3,1.4)}
  .pp-bump{animation:pp-pop .4s ease-out}
  .pp-go .pp-hero>*{animation:pp-up .7s cubic-bezier(.2,.8,.2,1) both}
  .pp-go .pp-hero>*:nth-child(1){animation-name:pp-track-in}
  .pp-go .pp-hero>*:nth-child(3){animation-delay:.42s}.pp-go .pp-hero>*:nth-child(4){animation-delay:.52s}.pp-go .pp-hero>*:nth-child(5){animation-delay:.62s}
  .pp-go .pp-hero>h1{animation:none}
  .pp-go .pp-word-in,.pp-reveal.pp-in .pp-word-seen{animation:pp-rise .9s cubic-bezier(.2,.8,.2,1) both}
  .pp-wiggle{transform-origin:50% 60%;animation:pp-wiggle 3.2s ease-in-out infinite}
  .pp-go .pp-chip{animation:pp-pop-in .5s cubic-bezier(.2,.9,.3,1.4) both}
  .pp-go .pp-glance{animation:pp-glance .9s .5s cubic-bezier(.2,.8,.2,1) both}
  .pp-topbar>*{animation:pp-down .6s cubic-bezier(.2,.8,.2,1) both}
  .pp-float{animation:pp-float 6s ease-in-out infinite}
  .pp-aurora{animation:pp-drift 18s ease-in-out infinite alternate}
  .pp-shimmer{background:linear-gradient(110deg,#fff 38%,var(--pp-shine) 47%,var(--pp-shine2,var(--pp-shine)) 54%,#fff 63%);background-size:260% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;animation:pp-shine 6s ease-in-out infinite}
  .pp-marquee{animation:pp-scroll 32s linear infinite}
  .pp-marquee:hover{animation-play-state:paused}
  .pp-logo{transition:transform .25s ease,box-shadow .25s ease}
  .pp-logo:hover{transform:translateY(-3px);box-shadow:0 10px 20px -14px rgba(0,0,0,.35)}
  .pp-row{animation:pp-up .55s cubic-bezier(.2,.8,.2,1) both}
  .pp-cta{position:relative;overflow:hidden}
  .pp-cta::after{content:"";position:absolute;inset:0;background:linear-gradient(110deg,transparent 35%,rgba(255,255,255,.4) 50%,transparent 65%);transform:translateX(-100%);animation:pp-sweep 3s ease-in-out infinite;pointer-events:none}
  .pp-halo{animation:pp-halo 2.2s ease-out infinite}
  .pp-save{animation:pp-save 2.2s ease-in-out infinite}
  .pp-flow{animation:pp-flow 1.1s linear infinite}
  .pp-runner{animation:pp-run 1.8s cubic-bezier(.5,0,.3,1) infinite}
  .pp-head{animation:pp-nudge 1.8s ease-in-out infinite}
  .pp-tick{animation:pp-tick .35s cubic-bezier(.2,.8,.2,1)}
  .pp-strike{transform:scaleX(0);animation:pp-grow .5s .35s cubic-bezier(.2,.8,.2,1) forwards}
  .pp-toast{animation:pp-toast 2.6s cubic-bezier(.2,.8,.2,1) both}
  .pp-badge{animation:pp-pop .45s cubic-bezier(.2,.9,.3,1.4)}
  .pp-draw{stroke-dashoffset:1;animation:pp-draw .7s .15s cubic-bezier(.6,0,.3,1) forwards}
  .pp-draw-2{animation-delay:.7s;animation-duration:.45s}
  .pp-accepted{animation:pp-sheet .6s cubic-bezier(.2,.9,.25,1)}
  .pp-progress{transition:transform .1s linear}
  .pp-intro{transition:transform .72s cubic-bezier(.76,0,.24,1);will-change:transform}
  .pp-intro-out{transform:translateY(-114%)}
  .pp-intro-skirt{position:absolute;left:-10%;right:-10%;top:calc(100% - 1px);height:12vh;border-radius:0 0 50% 50%/0 0 100% 100%}
  .pp-intro-logo{animation:pp-zoom .7s cubic-bezier(.2,.9,.25,1.25) both}
  .pp-intro-ring{position:absolute;inset:-6px;border:2px solid;border-radius:22px;opacity:0;animation:pp-ringout 1.6s .4s ease-out infinite}
  .pp-intro-brand{animation:pp-up .5s .25s both}
  .pp-intro-veil{animation:pp-fade .6s ease-out reverse both}
  .pp-intro-rule{animation:pp-grow-c .7s .15s cubic-bezier(.2,.8,.2,1) both}
  .pp-intro-kicker{letter-spacing:.26em;animation:pp-track .8s .25s cubic-bezier(.2,.8,.2,1) both}
  .pp-intro-ch{transform-origin:50% 100%;animation:pp-char .65s cubic-bezier(.2,.9,.25,1) both}
  .pp-intro-bar i{display:block;height:100%;transform-origin:0 50%;animation:pp-grow ${INTRO_MS}ms linear both}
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
@media (prefers-reduced-motion: reduce){.pp-marquee{flex-wrap:wrap;justify-content:center;width:100%!important}.pp-logo{margin-bottom:.75rem}.pp-dupe{display:none}.pp-runner{display:none}}
@keyframes pp-drift{0%{transform:translate3d(-4%,-3%,0) scale(1)}100%{transform:translate3d(4%,3%,0) scale(1.12)}}
@keyframes pp-shine{0%,100%{background-position:100% 0}50%{background-position:0 0}}
@keyframes pp-scroll{from{transform:translateX(0)}to{transform:translateX(-50%)}}
@keyframes pp-sweep{0%,55%{transform:translateX(-100%)}100%{transform:translateX(100%)}}
@keyframes pp-halo{0%{box-shadow:0 0 0 0 var(--pp-glow,rgba(255,255,255,.55))}75%,100%{box-shadow:0 0 0 11px rgba(255,255,255,0)}}
@keyframes pp-save{0%,100%{box-shadow:0 0 0 0 rgba(255,255,255,0)}50%{box-shadow:0 0 0 6px var(--pp-glow,rgba(0,0,0,.14))}}
@keyframes pp-fade{from{opacity:0}to{opacity:1}}
@keyframes pp-up{from{opacity:0;transform:translateY(28px) scale(.98)}to{opacity:1;transform:none}}
@keyframes pp-down{from{opacity:0;transform:translateY(-14px)}to{opacity:1;transform:none}}
@keyframes pp-sheet{from{opacity:0;transform:translateY(46px) scale(.94)}to{opacity:1;transform:none}}
@keyframes pp-pop{0%{transform:scale(1)}40%{transform:scale(1.14)}100%{transform:scale(1)}}
@keyframes pp-pop-in{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
@keyframes pp-nudge{0%,100%{transform:translateX(0)}50%{transform:translateX(3px)}}
@keyframes pp-rise{from{transform:translateY(118%) rotate(5deg)}to{transform:none}}
@keyframes pp-track-in{from{opacity:0;letter-spacing:.5em}to{opacity:.85;letter-spacing:.24em}}
@keyframes pp-glance{from{opacity:0;transform:perspective(900px) rotateY(-24deg) translateX(40px)}to{opacity:1;transform:none}}
@keyframes pp-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}
@keyframes pp-ripple{to{transform:scale(24);opacity:0}}
@keyframes pp-flow{to{stroke-dashoffset:-14}}
@keyframes pp-wiggle{0%,72%,100%{transform:rotate(0)}76%{transform:rotate(-16deg) scale(1.12)}82%{transform:rotate(13deg) scale(1.12)}88%{transform:rotate(-9deg)}94%{transform:rotate(5deg)}}
@keyframes pp-run{0%{transform:translateX(0);opacity:0}15%{opacity:1}80%{opacity:1}100%{transform:translateX(var(--pp-run,34px));opacity:0}}
@keyframes pp-tick{from{transform:translateY(-60%);opacity:0}to{transform:none;opacity:1}}
@keyframes pp-grow{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@keyframes pp-grow-c{from{transform:scaleX(0);opacity:0}to{transform:scaleX(1);opacity:1}}
@keyframes pp-toast{0%{opacity:0;transform:translateY(16px) scale(.94)}12%,82%{opacity:1;transform:none}100%{opacity:0;transform:translateY(-8px)}}
@keyframes pp-draw{to{stroke-dashoffset:0}}
@keyframes pp-zoom{from{opacity:0;transform:scale(.4)}to{opacity:1;transform:none}}
@keyframes pp-ringout{0%{opacity:.75;transform:scale(1)}100%{opacity:0;transform:scale(1.55)}}
@keyframes pp-track{from{opacity:0;letter-spacing:.62em}to{opacity:.9;letter-spacing:.26em}}
@keyframes pp-char{from{opacity:0;transform:translateY(60%) rotateX(-85deg)}to{opacity:1;transform:none}}
@keyframes pp-breathe{0%,100%{opacity:.55;transform:scale(.92)}50%{opacity:1;transform:scale(1.06)}}
@keyframes pp-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-7px)}}
@keyframes pp-peek{0%,68%,100%{transform:translateY(0) rotate(0)}78%{transform:translateY(-7px) rotate(-4deg)}88%{transform:translateY(-2px) rotate(2deg)}}
@keyframes pp-twinkle{0%,100%{opacity:.2;transform:scale(.6)}50%{opacity:1;transform:scale(1.15)}}
@keyframes pp-lidoff{to{transform:translate(38px,-96px) rotate(40deg);opacity:0}}
@keyframes pp-boxpop{0%{transform:scale(1)}40%{transform:scale(1.1,.9)}100%{transform:scale(1)}}
@keyframes pp-rays{0%{opacity:0;transform:scale(.4)}40%{opacity:.95}100%{opacity:0;transform:scale(1.6)}}
@keyframes pp-flash{0%{opacity:.7;transform:scale(1)}50%{opacity:1;transform:scale(1.5)}100%{opacity:0;transform:scale(1.9)}}`;
