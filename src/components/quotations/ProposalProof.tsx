import React, { useEffect, useRef, useState } from 'react';
import type { ProposalTheme, TrustedBrand } from '../../../shared/contracts';
import { Tilt, reduced } from './ProposalMotion';
import { usePhone } from './proposalPhone';

/**
 * Proof on the client's proposal: the brands of the client's industry, and customer reviews. Only real, approved material is shown.
 * The brands come with the page from the brand list (approved and switched on there; shared/brands.ts has the built-in logos used before
 * the list existed). A logo is the brand's own artwork, only ever scaled to fit its box. Never put the Amuwa group's logos here.
 */
export interface Testimonial { quote: string; name: string; business: string; photo?: string }
/** shortcut: no customer has approved a review or photo yet, so none are shown; add approved ones here (photos in /public/reviews/). */
export const TESTIMONIALS: Testimonial[] = [];

const edgeFade = { maskImage: 'linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent)', WebkitMaskImage: 'linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent)' };

/**
 * Moves the row of brands without a seam: it glides, eases to a halt under the mouse, follows a finger or a drag, and each card comes forward
 * as it passes the middle (scale and light only, so a logo is never distorted). Asleep when out of view.
 */
function useCarousel(ref: React.RefObject<HTMLUListElement>, count: number): void {
  useEffect(() => {
    const ul = ref.current; const box = ul?.parentElement;
    if (!ul || !box || count < 2 || reduced() || typeof IntersectionObserver === 'undefined') return;
    const cards = [...ul.children] as HTMLElement[];
    let raf = 0, last = 0, x = 0, speed = 46, hover = false, held = false, from = 0, half = 0, width = 0, mids: number[] = [];
    const measure = () => { half = cards.length ? cards[cards.length / 2].offsetLeft - cards[0].offsetLeft : 0; width = box.clientWidth; mids = cards.map(c => c.offsetLeft + c.offsetWidth / 2); };
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      speed += ((hover || held ? 0 : 46) - speed) * Math.min(1, dt * 4); if (!held) x = half ? (x + speed * dt) % half : 0;
      ul.style.transform = `translate3d(${(-x).toFixed(2)}px,0,0)`;
      cards.forEach((c, i) => {
        const d = Math.min(1, Math.abs(mids[i] - x - width / 2) / (width / 2 || 1)); const k = Math.cos(d * Math.PI * 0.5);
        c.style.transform = `translateY(${(-3 * k).toFixed(2)}px) scale(${(0.88 + 0.14 * k).toFixed(3)})`; c.style.opacity = (0.55 + 0.45 * k).toFixed(3);
      });
      raf = requestAnimationFrame(step);
    };
    const enter = () => { hover = true; }, leave = () => { hover = false; held = false; };
    const down = (e: PointerEvent) => { held = true; speed = 0; from = e.clientX; };
    const move = (e: PointerEvent) => { if (held && half) { x = (((x + from - e.clientX) % half) + half) % half; from = e.clientX; } };
    const up = () => { held = false; };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null; ro?.observe(box);
    const io = new IntersectionObserver(es => { cancelAnimationFrame(raf); if (es[es.length - 1].isIntersecting) { measure(); last = performance.now(); raf = requestAnimationFrame(step); } });
    io.observe(box); box.addEventListener('pointerenter', enter); box.addEventListener('pointerleave', leave);
    box.addEventListener('pointerdown', down); box.addEventListener('pointermove', move); box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);
    return () => { cancelAnimationFrame(raf); io.disconnect(); ro?.disconnect(); box.removeEventListener('pointerenter', enter); box.removeEventListener('pointerleave', leave);
      box.removeEventListener('pointerdown', down); box.removeEventListener('pointermove', move); box.removeEventListener('pointerup', up); box.removeEventListener('pointercancel', up); ul.style.transform = ''; };
  }, [ref, count]);
}

/** The industry's brands. On a phone all of them rest, two in a line, none cut off. Wider: one row, where a single brand rests in the middle and more of them move (resting on hover; wrapped and still with reduced motion). No brands, no section. */
export const TrustedBrands: React.FC<{ theme: ProposalTheme; heading: React.CSSProperties; brands: TrustedBrand[]; industry: string }> = ({ theme: t, heading, brands, industry }) => {
  const rowRef = useRef<HTMLUListElement>(null);
  // a logo that cannot be loaded leaves the row, never a broken picture
  const [broken, setBroken] = useState<string[]>([]);
  const shown = brands.filter(b => !broken.includes(b.id));
  const phone = usePhone();
  useCarousel(rowRef, phone ? 0 : shown.length);
  if (!shown.length) return null;
  const moving = !phone && shown.length > 1;
  const half = Array.from({ length: moving ? Math.ceil(8 / shown.length) : 1 }).flatMap((_, n) => shown.map(b => ({ b, n })));
  const row = (second: boolean) => half.map(({ b, n }) => { const dupe = second || n > 0; return (
    <li key={`${second ? 'd' : 'o'}${n}-${b.id}`} aria-hidden={dupe || undefined} data-brand={dupe ? undefined : b.name}
      className={`pp-logo rounded-xl border bg-white text-center ${phone ? 'w-[calc(50%-0.25rem)] px-2 py-1.5' : 'mr-3 min-w-[10rem] shrink-0 px-3 pt-2.5 pb-2'}${dupe ? ' pp-dupe' : ''}`} style={{ borderColor: `${t.accent}33` }}>
      <span className="flex h-12 items-center justify-center">
        <img src={b.logo} alt="" draggable={false} onError={() => setBroken(x => [...x, b.id])} className="h-auto max-h-12 w-auto max-w-full object-contain sm:max-w-[7.5rem]" />
      </span>
      <span className="mt-1 block text-[11px] font-medium leading-tight sm:mt-1.5 sm:whitespace-nowrap sm:text-xs" style={{ color: t.text }}>{b.name}</span>
    </li>); });
  return (
    <section id="brands" aria-labelledby="brands-title" className="pp-reveal py-2 sm:py-6">
      <h2 id="brands-title" className="px-4 text-center text-[19px] leading-snug sm:text-[22px]" style={{ ...heading, color: t.primary }}>Trusted by brands in {industry}</h2>
      <div className="pp-brandrow mx-auto mt-2 max-w-[70rem] touch-pan-y select-none overflow-hidden" style={moving ? edgeFade : undefined}>
        <ul ref={rowRef} className={moving ? 'pp-marquee flex w-max py-2' : phone ? 'flex flex-wrap justify-center gap-2 px-4' : 'flex justify-center py-2'}>{row(false)}{moving && row(true)}</ul>
      </div>
    </section>
  );
};

/** Approved customer reviews, revealed one after another; nothing when there are none. */
export const Reviews: React.FC<{ theme: ProposalTheme }> = ({ theme: t }) => {
  if (!TESTIMONIALS.length) return null;
  return (
    <section aria-label="What our customers say" className="mt-6">
      <h3 className="text-[17px] font-semibold" style={{ color: t.primary }}>What our customers say</h3>
      <ul className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {TESTIMONIALS.map((r, i) => (
          <li key={r.name} className="pp-reveal" style={{ transitionDelay: `${i * 110}ms` }}><Tilt max={6} className="pp-card h-full rounded-2xl border p-3.5" style={{ background: t.surface, borderColor: `${t.muted}22` }}>
            <p className="text-sm leading-relaxed" style={{ color: t.text }}>“{r.quote}”</p>
            <div className="mt-2.5 flex items-center gap-2.5">
              {r.photo && <img src={r.photo} alt="" width={40} height={40} loading="lazy" className="w-10 h-10 rounded-full object-cover" />}
              <p className="text-[13px]"><b className="font-semibold" style={{ color: t.primary }}>{r.name}</b><br /><span style={{ color: t.muted }}>{r.business}</span></p>
            </div>
          </Tilt></li>
        ))}
      </ul>
    </section>
  );
};
