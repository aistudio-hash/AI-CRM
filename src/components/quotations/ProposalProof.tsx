import React, { useEffect, useRef } from 'react';
import type { ProposalTheme } from '../../../shared/contracts';
import { Tilt, reduced } from './ProposalMotion';

/**
 * Proof on the client's proposal: the brands Amuwa works with, and customer reviews. Only real, approved material is shown.
 * The logos are the brands' own artwork as supplied by the owner (public/logos/clients/<file>.png). Never put the Amuwa group's logos here.
 * The width of each logo is set from its shape, so that wide wordmarks and tall emblems look the same size without being stretched.
 */
const CLIENT_BRANDS: { file: string; name: string; width: number; trades: string[] }[] = [
  { file: 'tanishq', name: 'Tanishq', width: 88, trades: ['jewellery'] },
  { file: 'reliance-trends', name: 'Reliance Trends', width: 112, trades: ['fashion', 'retail'] },
  { file: 'malabar-gold', name: 'Malabar Gold & Diamonds', width: 66, trades: ['jewellery'] },
  { file: 'png-jewellers', name: 'PNG Jewellers', width: 124, trades: ['jewellery'] },
  { file: 'bharati-vidyapeeth', name: 'Bharati Vidyapeeth', width: 136, trades: ['education'] },
  { file: 'lodha', name: 'Lodha', width: 124, trades: ['realestate'] },
  { file: 'jk-shah-classes', name: 'J.K. Shah Classes', width: 124, trades: ['education'] },
  { file: 'kolte-patil', name: 'Kolte-Patil Developers', width: 62, trades: ['realestate'] },
  { file: 'raymond', name: 'Raymond', width: 116, trades: ['fashion', 'retail'] }
];

export interface Testimonial { quote: string; name: string; business: string; photo?: string }
/** shortcut: no customer has approved a review or photo yet, so none are shown; add approved ones here (photos in /public/reviews/). */
export const TESTIMONIALS: Testimonial[] = [];

const edgeFade = { maskImage: 'linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent)', WebkitMaskImage: 'linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent)' };

/**
 * Moves the row of brands without a seam: it glides, eases to a halt under the mouse, and each card comes forward as it passes the middle
 * (scale and light only, so a logo is never distorted). Asleep when out of view.
 */
function useCarousel(ref: React.RefObject<HTMLUListElement>): void {
  useEffect(() => {
    const ul = ref.current; const box = ul?.parentElement;
    if (!ul || !box || reduced() || typeof IntersectionObserver === 'undefined') return;
    const cards = [...ul.children] as HTMLElement[];
    let raf = 0, last = 0, x = 0, speed = 46, hover = false, half = 0, width = 0, mids: number[] = [];
    const measure = () => { half = cards.length ? cards[cards.length / 2].offsetLeft - cards[0].offsetLeft : 0; width = box.clientWidth; mids = cards.map(c => c.offsetLeft + c.offsetWidth / 2); };
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      speed += ((hover ? 0 : 46) - speed) * Math.min(1, dt * 4); x = half ? (x + speed * dt) % half : 0;
      ul.style.transform = `translate3d(${(-x).toFixed(2)}px,0,0)`;
      cards.forEach((c, i) => {
        const d = Math.min(1, Math.abs(mids[i] - x - width / 2) / (width / 2 || 1)); const k = Math.cos(d * Math.PI * 0.5);
        c.style.transform = `translateY(${(-3 * k).toFixed(2)}px) scale(${(0.88 + 0.14 * k).toFixed(3)})`; c.style.opacity = (0.55 + 0.45 * k).toFixed(3);
      });
      raf = requestAnimationFrame(step);
    };
    const enter = () => { hover = true; }, leave = () => { hover = false; };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null; ro?.observe(box);
    const io = new IntersectionObserver(es => { cancelAnimationFrame(raf); if (es[es.length - 1].isIntersecting) { measure(); last = performance.now(); raf = requestAnimationFrame(step); } });
    io.observe(box); box.addEventListener('pointerenter', enter); box.addEventListener('pointerleave', leave);
    return () => { cancelAnimationFrame(raf); io.disconnect(); ro?.disconnect(); box.removeEventListener('pointerenter', enter); box.removeEventListener('pointerleave', leave); };
  }, [ref]);
}

/** The approved brands of the client's own industry; an industry with none has no section (never another industry's brands). */
export const brandsOf = (trade: string) => CLIENT_BRANDS.filter(b => b.trades.includes(trade));

/** One continuously moving row of the brands (resting on hover; wrapped and still with reduced motion). The copies fill the width and make the loop seamless. */
export const TrustedBrands: React.FC<{ theme: ProposalTheme; heading: React.CSSProperties; trade: string; industry: string }> = ({ theme: t, heading, trade, industry }) => {
  const rowRef = useRef<HTMLUListElement>(null);
  useCarousel(rowRef);
  const brands = brandsOf(trade);
  if (!brands.length) return null;
  const half = Array.from({ length: Math.ceil(8 / brands.length) }).flatMap((_, n) => brands.map(b => ({ b, n })));
  const row = (second: boolean) => half.map(({ b, n }) => { const dupe = second || n > 0; return (
    <li key={`${second ? 'd' : 'o'}${n}-${b.file}`} aria-hidden={dupe || undefined} data-brand={dupe ? undefined : b.file}
      className={`pp-logo mr-2.5 sm:mr-3 min-w-[8.5rem] sm:min-w-[10rem] shrink-0 rounded-xl border bg-white px-3 pt-2.5 pb-2 text-center${dupe ? ' pp-dupe' : ''}`} style={{ borderColor: `${t.accent}33` }}>
      <span className="flex h-10 items-center justify-center sm:h-12">
        <img src={`/logos/clients/${b.file}.png`} alt="" width={Math.round(b.width * 0.75)} style={{ width: Math.round(b.width * 0.75) }} className="h-auto max-h-10 object-contain sm:max-h-12" />
      </span>
      <span className="mt-1.5 block whitespace-nowrap text-xs font-medium" style={{ color: t.text }}>{b.name}</span>
    </li>); });
  return (
    <section id="brands" aria-labelledby="brands-title" className="pp-reveal py-4 sm:py-6">
      <h2 id="brands-title" className="px-4 text-center text-[19px] leading-snug sm:text-[22px]" style={{ ...heading, color: t.primary }}>Trusted by brands in {industry}</h2>
      <div className="pp-brandrow mx-auto mt-2 max-w-[70rem] overflow-hidden" style={edgeFade}>
        <ul ref={rowRef} className="pp-marquee flex w-max py-2">{row(false)}{row(true)}</ul>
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
