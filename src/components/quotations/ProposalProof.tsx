import React, { useState } from 'react';
import type { ProposalTheme } from '../../../shared/contracts';

/**
 * Proof on the client's proposal: the brands Amuwa works with, the Amuwa group's own brands, and customer reviews.
 * Only real, approved material is shown. Client logos are read from /public/logos/clients/<file>.png, which the owner adds once each brand has
 * approved its use; a logo whose file is missing is simply not shown (nothing is drawn in its place), and the section hides when none exist.
 */
const CLIENT_BRANDS: [string, string][] = [
  ['tanishq', 'Tanishq'], ['reliance-trends', 'Reliance Trends'], ['malabar-gold', 'Malabar Gold & Diamonds'], ['png-jewellers', 'PNG Jewellers'],
  ['bharati-vidyapeeth', 'Bharati Vidyapeeth'], ['lodha', 'Lodha'], ['jk-shah-classes', 'J.K. Shah Classes'], ['kolte-patil', 'Kolte-Patil Developers']
];
/** The Amuwa group's own brands (the logos the CRM already ships in /public/logos). */
const GROUP_BRANDS: [string, string][] = [['amuwa', 'Amuwa Corporation'], ['wabastore', 'Wabastore'], ['wabastar', 'Wabastar'], ['whatsbox', 'WhatsBox'], ['dtalk', 'DTalk'], ['digitree', 'Digitree'], ['mpillar', 'MPillar'], ['designstudio', 'Design Studio']];

export interface Testimonial { quote: string; name: string; business: string; photo?: string }
/** shortcut: no customer has approved a review or photo yet, so none are shown; add approved ones here (photos in /public/reviews/). */
export const TESTIMONIALS: Testimonial[] = [];

const edgeFade = { maskImage: 'linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent)', WebkitMaskImage: 'linear-gradient(90deg, transparent, #000 8%, #000 92%, transparent)' };

/** A continuously moving row of logos (paused on hover, wrapped and still with reduced motion); a logo that fails to load leaves the row. */
const Marquee: React.FC<{ items: [string, string][]; dir: string; size: string; onCount?: (n: number) => void }> = ({ items, dir, size, onCount }) => {
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const shown = items.filter(([f]) => !failed.has(f));
  const fail = (f: string) => setFailed(prev => { const n = new Set(prev).add(f); onCount?.(items.length - n.size); return n; });
  const row = (dupe: boolean) => shown.map(([f, n]) => (
    <li key={`${dupe ? 'd' : ''}${f}`} className={`pp-logo shrink-0 flex items-center justify-center rounded-xl bg-white px-4 ${size}${dupe ? ' pp-dupe' : ''}`} aria-hidden={dupe || undefined}>
      <img src={`/logos/${dir}${f}.png`} alt={dupe ? '' : n} className="max-h-full w-auto max-w-[9rem] object-contain" onError={() => fail(f)} />
    </li>
  ));
  if (!shown.length) return null;
  return (
    <div className="overflow-hidden" style={edgeFade}>
      <ul className="pp-marquee flex w-max gap-3 py-1">{row(false)}{row(true)}</ul>
    </div>
  );
};

export const TrustedBrands: React.FC<{ theme: ProposalTheme }> = ({ theme: t }) => {
  const [clients, setClients] = useState(CLIENT_BRANDS.length);
  return (
    <section id="brands" aria-label="Trusted by leading brands" className="pp-reveal mt-6 space-y-4">
      {clients > 0 && <div>
        <h3 className="text-center text-xs font-bold uppercase tracking-[0.22em]" style={{ color: t.muted }}>Trusted by Leading Brands</h3>
        <div className="mt-3"><Marquee items={CLIENT_BRANDS} dir="clients/" size="h-14 sm:h-16" onCount={setClients} /></div>
      </div>}
      <div>
        <h3 className="text-center text-[11px] font-bold uppercase tracking-[0.22em]" style={{ color: t.muted }}>Part of the Amuwa group</h3>
        <div className="mt-2"><Marquee items={GROUP_BRANDS} dir="" size="h-12 sm:h-14" /></div>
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
