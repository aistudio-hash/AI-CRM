import React from 'react';
import type { ProposalTheme } from '../../../shared/contracts';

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

/** One continuously moving row of the brands (paused on hover; wrapped and still with reduced motion). The second copy makes the loop seamless. */
export const TrustedBrands: React.FC<{ theme: ProposalTheme; heading: React.CSSProperties }> = ({ theme: t, heading }) => {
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
        <ul className="pp-marquee flex w-max py-2">{row(false)}{row(true)}</ul>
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
          <li key={r.name} className="pp-reveal pp-lift rounded-2xl border p-4" style={{ background: t.surface, borderColor: `${t.muted}22`, transitionDelay: `${i * 80}ms` }}>
            <p className="text-[15px] leading-relaxed" style={{ color: t.text }}>“{r.quote}”</p>
            <div className="mt-3 flex items-center gap-3">
              {r.photo && <img src={r.photo} alt="" width={40} height={40} loading="lazy" className="w-10 h-10 rounded-full object-cover" />}
              <p className="text-sm"><b style={{ color: t.primary }}>{r.name}</b><br /><span style={{ color: t.muted }}>{r.business}</span></p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
};
