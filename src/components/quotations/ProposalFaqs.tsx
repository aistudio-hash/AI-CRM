import React, { useId, useState } from 'react';
import { Plus } from 'lucide-react';
import type { Dress } from './proposalPalette';
import type { Faq } from './proposalStory';

/** The questions for what is in the quotation: they follow the cart. One answer open at a time. */
export const Faqs: React.FC<{ theme: Dress; items: Faq[]; card: React.CSSProperties }> = ({ theme: t, items, card }) => {
  const uid = useId();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="pp-card overflow-hidden rounded-[14px] border" style={card} data-testid="faqs">
      {items.map((f, i) => { const on = open === f.id; return (
        <div key={f.id} className="ppx-new" style={i ? { borderTop: `1px solid ${t.muted}26` } : undefined}>
          <h3>
            <button type="button" aria-expanded={on} aria-controls={`${uid}-${f.id}`} onClick={() => setOpen(on ? null : f.id)} className="flex min-h-[48px] w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-[15px] font-semibold leading-snug sm:px-4" style={{ color: t.primary }}>
              {f.q}<Plus className="ppx-faqmark h-[18px] w-[18px] shrink-0" strokeWidth={1.8} aria-hidden="true" style={{ color: t.accent, transform: on ? 'rotate(135deg)' : undefined }} />
            </button>
          </h3>
          <div id={`${uid}-${f.id}`} className="ppx-faq grid" style={{ gridTemplateRows: on ? '1fr' : '0fr', visibility: on ? 'visible' : 'hidden' }}>
            <p className="overflow-hidden px-3.5 text-sm leading-relaxed sm:px-4" style={{ color: t.text }}><span className="block max-w-[65ch] pb-3.5">{f.a}</span></p>
          </div>
        </div>); })}
    </div>
  );
};
// measuring CI: a screen-only change (throw-away)
