import React, { useEffect, useRef } from 'react';
import type { ProposalTheme } from '../../../shared/contracts';
import { Tilt, reduced } from './ProposalMotion';

/**
 * Proof on the client's proposal: the brands Amuwa works with, and customer reviews. Only real, approved material is shown.
 * The logos are the brands' own artwork as supplied by the owner (public/logos/clients/<file>.png). Never put the Amuwa group's logos here.
 * The width of each logo is set from its shape, so that wide wordmarks and tall emblems look the same size without being stretched.
 */
const CLIENT_BRANDS: { file: string; name: string; width: number }[] = [
  { file: 'tanishq', name: 'Tanishq', width: 88 },
  { file: 'reliance-trends', name: 'Reliance Trends', width: 112 },
  { file: 'malabar-gold', name: 'Malabar Gold & Diamonds', width: 66 },
  { file: 'png-jewellers', name: 'PNG Jewellers', width: 124 },
  { file: 'bharati-vidyapeeth', name: 'Bharati Vidyapeeth', width: 136 },
  { file: 'lodha', name: 'Lodha', width: 124 },
  { file: 'jk-shah-classes', name: 'J.K. Shah Classes', width: 124 },
  { file: 'kolte-patil', name: 'Kolte-Patil Developers', width: 62 },
  { file: 'raymond', name: 'Raymond', width: 116 }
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

/** One continuously moving row of the brands (resting on hover; wrapped and still with reduced motion). The second copy makes the loop seamless. */
export const TrustedBrands: React.FC<{ theme: ProposalTheme; heading: React.CSSProperties }> = ({ theme: t, heading }) => {
  const rowRef = useRef<HTMLUListElement>(null);
  useCarousel(rowRef);
  const row = (dupe: boolean) => CLIENT_BRANDS.map(b => (
    <li key={`${dupe ? 'd-' : ''}${b.file}`} aria-hidden={dupe || undefined} data-brand={dupe ? undefined : b.file}
      className={`pp-logo mr-3 sm:mr-4 min-w-[11rem] shrink-0 rounded-2xl border bg-white px-3 pt-3 pb-2.5 text-center${dupe ? ' pp-dupe' : ''}`} style={{ borderColor: `${t.accent}40` }}>
      <span className="flex h-16 items-center justify-center">
        <img src={`/logos/clients/${b.file}.png`} alt="" width={b.width} style={{ width: b.width }} className="h-auto max-h-16 object-contain" />
      </span>
      <span className="mt-2 block whitespace-nowrap text-xs font-semibold" style={{ color: t.text }}>{b.name}</span>
    </li>
  ));
  return (
    <section id="brands" aria-labelledby="brands-title" className="pp-reveal mt-8">
      <h3 id="brands-title" className="text-center text-xl sm:text-2xl" style={{ ...heading, color: t.primary }}>Trusted by Leading Brands</h3>
      <span aria-hidden="true" className="mx-auto mt-2 block h-0.5 w-12 rounded-full" style={{ background: t.accent }} />
      <p className="mx-auto mt-2 max-w-2xl text-center text-sm" style={{ color: t.muted }}>Building trust. Empowering businesses. Transforming growth through intelligent automation.</p>
      <div className="mt-4 overflow-hidden" style={edgeFade}>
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
      <h3 className="text-xs font-bold uppercase tracking-[0.22em]" style={{ color: t.muted }}>What our customers say</h3>
      <ul className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {TESTIMONIALS.map((r, i) => (
          <li key={r.name} className="pp-reveal" style={{ transitionDelay: `${i * 110}ms` }}><Tilt max={6} className="h-full rounded-2xl border p-4" style={{ background: t.surface, borderColor: `${t.muted}22` }}>
            <p className="text-[15px] leading-relaxed" style={{ color: t.text }}>“{r.quote}”</p>
            <div className="mt-3 flex items-center gap-3">
              {r.photo && <img src={r.photo} alt="" width={40} height={40} loading="lazy" className="w-10 h-10 rounded-full object-cover" />}
              <p className="text-sm"><b style={{ color: t.primary }}>{r.name}</b><br /><span style={{ color: t.muted }}>{r.business}</span></p>
            </div>
          </Tilt></li>
        ))}
      </ul>
    </section>
  );
};
