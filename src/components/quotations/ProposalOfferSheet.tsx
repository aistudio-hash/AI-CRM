import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, Clock3, Gift, Handshake, X } from 'lucide-react';
import { CineTitle, Countdown, GiftBox, Magnet, Scene, deepWash, fill, reduced, useCountTo } from './ProposalMotion';
import type { Dress } from './proposalPalette';

/**
 * "View Your Offer": the pop-up of the client's proposal. With a live offer it opens wrapped (a gift to open); opening it throws the
 * industry's confetti, floods the sheet with its light and shows the real figures: the quotation crossed out, the discount, the amount to pay
 * counting down to its new value, the saving bursting up, and the time left counted from the offer's real deadline. Without a live offer it is the plain summary: nothing is
 * invented, and after the deadline the page shows no offer (the database applies none either).
 */
export interface OfferSheetProps {
  theme: Dress;
  font: React.CSSProperties;
  money: (n: number) => string;
  quotationNo: string;
  /** remembers, for this browser tab, that this offer was opened already */
  storeKey: string;
  lines: { name: string; plan: string | null; quantity: number; net: number }[];
  added: { key: number; service: string; plan: string | null; price: number }[];
  subtotal: number; discountTotal: number; addNet: number;
  /** the GST amount as text, or "Not applicable" */
  gstText: string; gst: boolean;
  total: number; saving: number; payable: number;
  offer: { pct: number; until: string } | null;
  /** the saving is a price agreed in a negotiation, not the percentage offer */
  agreed?: boolean;
  untilText: string; validText: string;
  ba: string; answered: boolean; canAnswer: boolean;
  onClose: () => void; onAccept: () => void; onNegotiate: () => void; onExpire: () => void;
  /** throws the confetti from a point of the screen (shares of its width and height) */
  boom: (x: number, y: number, more?: { n?: number; power?: number; spread?: number }) => void;
}

const primaryBtn = 'inline-flex items-center justify-center gap-2 min-h-[52px] px-6 rounded-xl font-bold text-white shadow-sm disabled:opacity-60';
const ghostBtn = 'inline-flex items-center justify-center gap-2 min-h-[48px] px-6 rounded-xl font-bold border-2 transition-colors disabled:opacity-60';

const Details: React.FC<OfferSheetProps & { live: boolean; fresh: boolean; closeRef: React.RefObject<HTMLButtonElement> }> = p => {
  const { theme: t, money, live, fresh } = p;
  // the first time the offer is opened the amount runs from the quotation down to what is payable, and the saving up from nothing
  const payable = useCountTo(p.payable, fresh ? 1300 : 600, fresh ? p.total : undefined);
  const saving = useCountTo(p.saving, fresh ? 1200 : 600, fresh ? 0 : undefined);
  const saveRef = useRef<HTMLParagraphElement>(null);
  const { boom } = p;
  // the saving arrives last, with its own sparks
  useEffect(() => {
    if (!fresh || reduced()) return;
    const id = window.setTimeout(() => { const r = saveRef.current?.getBoundingClientRect(); if (r) boom((r.left + r.width / 2) / window.innerWidth, r.top / window.innerHeight, { n: 44, power: 560, spread: 1.2 }); }, 1250);
    return () => window.clearTimeout(id);
  }, [fresh, boom]);
  const count = p.lines.length + p.added.length;
  const breakdown = (
    <details className="group rounded-xl border px-3 py-2 text-[15px]" open={!live} style={{ borderColor: `${t.muted}33` }}>
      <summary className="flex min-h-[32px] cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold" style={{ color: t.primary }}>
        Price breakdown · {count} service{count === 1 ? '' : 's'} <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      {live && <p className="mt-1 text-xs" style={{ color: t.muted }}>Quotation {p.quotationNo}</p>}
      <ul className="mt-2 space-y-1.5">
        {p.lines.map((l, i) => <li key={`l${i}`} className="flex justify-between gap-3"><span className="min-w-0">{l.name}{l.plan ? <span style={{ color: t.muted }}> · {l.plan}</span> : null}{l.quantity > 1 ? ` × ${l.quantity}` : ''}</span><span className="whitespace-nowrap font-semibold tabular-nums">{money(l.net)}</span></li>)}
        {p.added.map(o => <li key={`a${o.key}`} className="flex justify-between gap-3"><span className="min-w-0">{o.service}{o.plan ? <span style={{ color: t.muted }}> · {o.plan}</span> : null} <em className="text-xs font-semibold not-italic" style={{ color: t.primary }}>added</em></span><span className="whitespace-nowrap font-semibold tabular-nums">{money(o.price)}</span></li>)}
      </ul>
      <dl className="mt-3 space-y-1 border-t pt-2" style={{ borderColor: `${t.muted}33` }} data-testid="offer-breakdown">
        <div className="flex justify-between"><dt style={{ color: t.muted }}>{p.saving > 0 ? 'Quoted services' : 'Original quotation value'}</dt><dd className="tabular-nums">{money(p.subtotal)}</dd></div>
        <div className="flex justify-between"><dt style={{ color: t.muted }}>Additional services{p.added.length ? ` (${p.added.length})` : ''}</dt><dd className="tabular-nums">{p.added.length ? `+ ${money(p.addNet)}` : money(0)}</dd></div>
        {p.discountTotal > 0 && <div className="flex justify-between font-semibold" style={{ color: t.primary }}><dt>Approved discount</dt><dd className="tabular-nums">− {money(p.discountTotal)}</dd></div>}
        <div className="flex justify-between"><dt style={{ color: t.muted }}>GST</dt><dd className="tabular-nums">{p.gstText}</dd></div>
      </dl>
    </details>
  );
  return (
    <div className="pp-stage relative" style={{ ['--pp-shine' as string]: t.accent, ['--pp-shine2' as string]: t.glow }}>
      {fresh && <i aria-hidden="true" className="pp-flashout" />}
      <div className="relative overflow-hidden rounded-t-3xl px-5 pb-5 pt-5 text-white" style={{ backgroundColor: t.deep[0], backgroundImage: deepWash(t) }}>
        <Scene theme={t} shade="even" />
        <button ref={p.closeRef} type="button" onClick={p.onClose} className="absolute right-3 top-3 z-10 inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/15" aria-label="Close"><X className="h-5 w-5" /></button>
        <div className="relative">
          <p className="pr-12 text-[11px] font-bold uppercase tracking-[0.22em] opacity-90">{p.offer ? 'Your exclusive business offer' : `${p.agreed ? 'Your revised offer' : p.discountTotal > 0 ? 'Approved offer' : 'Your proposal'} · ${p.quotationNo}`}</p>
          <h2 id="final-offer-title" className="mt-1 text-[28px] leading-tight" style={p.font}>{p.offer ? <CineTitle text={`Unlock ${p.offer.pct}% Savings`} delay={fresh ? 260 : 60} /> : p.agreed ? 'Your negotiated price' : 'Your offer'}</h2>
          <p className="mt-1 text-sm opacity-90">{p.offer ? `Accept on or before ${p.untilText} to unlock your exclusive offer.` : 'Your smarter business starts here.'}</p>
          {p.offer && <div className="mt-3"><Countdown until={p.offer.until} onEnd={p.onExpire} /></div>}
        </div>
      </div>
      <div className="space-y-3 p-5">
        {!live && breakdown}
        <div className="rounded-2xl p-4" style={{ background: `${t.primary}0d` }}>
          <dl className="space-y-1.5 text-[15px]" data-testid="offer-totals">
            <div className="pp-row flex justify-between gap-3 font-semibold" style={{ animationDelay: '.1s' }}>
              <dt>{p.saving > 0 ? 'Original quotation' : 'Total'}</dt>
              <dd className="relative whitespace-nowrap tabular-nums" style={p.saving > 0 ? { color: t.muted } : undefined}>{money(p.total)}{p.saving > 0 && <i className="pp-strike" aria-hidden="true" />}</dd>
            </div>
            {p.saving > 0 && p.agreed && <div className="pp-row flex justify-between gap-3 font-bold" style={{ color: t.primary, animationDelay: '.45s' }}><dt>Negotiated discount{p.gst ? ' incl. GST' : ''}</dt><dd className="whitespace-nowrap tabular-nums">− {money(p.saving)}</dd></div>}
            {p.saving > 0 && p.offer && <div className="pp-row flex justify-between gap-3 font-bold" style={{ color: t.primary, animationDelay: '.45s' }}><dt>Special discount ({p.offer.pct}%){p.gst ? ' incl. GST' : ''}</dt><dd className="whitespace-nowrap tabular-nums">− {money(p.saving)}</dd></div>}
          </dl>
          {p.offer && p.saving === 0 && <p className="mt-2 text-xs" style={{ color: t.muted }}>The {p.offer.pct}% offer applies to eligible services only; none of the selected services is eligible.</p>}
          <div className="pp-row mt-3 border-t pt-3" style={{ borderColor: `${t.muted}33`, animationDelay: '.7s' }}>
            <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: t.muted }}>Final payable amount</p>
            <p className="text-[36px] font-extrabold leading-tight tabular-nums" style={{ color: t.primary }} data-testid="offer-payable"><span className={`pp-ink inline-block${fresh ? ' pp-slam' : ''}`} style={{ backgroundImage: `linear-gradient(100deg, ${t.btn[0]}, ${t.btn[1]} 45%, ${t.btn[0]} 80%)` }}>{money(payable)}</span></p>
            {p.saving > 0 && <p ref={saveRef} className="pp-save pp-fill mt-2 inline-flex items-baseline gap-2 rounded-full px-3 py-1 text-white" style={fill(t)} data-testid="offer-saving"><span className="text-xs font-semibold uppercase tracking-wider">You save</span><span className="text-lg font-extrabold tabular-nums">{money(saving)}</span></p>}
            {!p.offer && <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold" style={{ color: t.primary }}><Clock3 className="h-4 w-4" aria-hidden="true" /> {p.discountTotal > 0 ? 'This discounted offer is valid until' : 'This quotation is valid until'} {p.validText}.</p>}
          </div>
        </div>
        {!p.answered && <div className="grid grid-cols-1 gap-2">
          <Magnet type="button" disabled={!p.canAnswer} onClick={p.onAccept} className={`${primaryBtn} pp-cta${live ? ' pp-halo' : ''}`} style={fill(t)}><CheckCircle2 className="h-5 w-5" aria-hidden="true" /> {p.offer ? 'Accept Offer' : 'Accept & Proceed to Payment'}</Magnet>
          <button type="button" disabled={!p.canAnswer} onClick={p.onNegotiate} className={ghostBtn} style={{ borderColor: t.primary, color: t.primary }}><Handshake className="h-5 w-5" aria-hidden="true" /> {p.offer ? 'Negotiate Offer' : `Negotiate with ${p.ba}`}</button>
        </div>}
        {live && breakdown}
        {!p.answered && <p className="text-center text-xs" style={{ color: t.muted }}>After you accept, {p.ba} is notified and sends your invoice with the payment details. Accepting is not a payment.</p>}
      </div>
    </div>
  );
};

export const OfferSheet: React.FC<OfferSheetProps> = p => {
  const { theme: t } = p;
  const live = !!p.offer && p.saving > 0;
  const [revealed, setRevealed] = useState(() => { try { return window.sessionStorage.getItem(p.storeKey) === '1'; } catch { return false; } });
  const [opening, setOpening] = useState(false);
  const [fresh, setFresh] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const giftRef = useRef<HTMLDivElement>(null);
  const teaser = live && !revealed;
  const { onClose } = p;
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  // the close button takes the focus when the pop-up opens, and again when the wrapped offer becomes the figures
  useEffect(() => { closeRef.current?.focus(); }, [teaser]);

  const reveal = () => {
    if (opening) return;
    try { window.sessionStorage.setItem(p.storeKey, '1'); } catch { /* no storage: it is simply wrapped again next time */ }
    if (reduced()) { setRevealed(true); return; }
    setOpening(true);
    const r = giftRef.current?.getBoundingClientRect();
    if (r) p.boom((r.left + r.width / 2) / window.innerWidth, (r.top + r.height * 0.45) / window.innerHeight);
    window.setTimeout(() => { setFresh(true); setRevealed(true); }, 720);
  };

  return (
    <div className="pp-backdrop fixed inset-0 z-40 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="final-offer-title" onClick={onClose}>
      <div className="pp-sheet pp-sheet-h relative w-full overflow-y-auto rounded-t-3xl shadow-2xl sm:max-w-md sm:rounded-3xl" style={{ background: teaser ? t.deep[0] : t.surface, color: t.text }} onClick={e => e.stopPropagation()}>
        {teaser ? (
          <div className="relative overflow-hidden px-6 pb-[max(1.75rem,env(safe-area-inset-bottom))] pt-6 text-center text-white" style={{ backgroundColor: t.deep[0], backgroundImage: deepWash(t), ['--pp-shine' as string]: t.accent, ['--pp-shine2' as string]: t.glow }} data-testid="offer-teaser">
            <Scene theme={t} shade="middle" />
            <button ref={closeRef} type="button" onClick={onClose} className="absolute right-3 top-3 z-10 inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/15" aria-label="Close"><X className="h-5 w-5" /></button>
            <div className="relative">
              <p className="text-[11px] font-bold uppercase tracking-[0.26em] opacity-90">Exclusive business offer</p>
              <h2 id="final-offer-title" className="mx-auto mt-2 max-w-[15ch] text-[30px] leading-[1.1]" style={p.font}>Your personalised offer awaits</h2>
              <p className="mt-1.5 text-sm opacity-90">Discover your exclusive savings</p>
              <div ref={giftRef} className="my-1 flex justify-center"><GiftBox theme={t} open={opening} /></div>
              <Magnet type="button" onClick={reveal} className="pp-cta pp-halo inline-flex min-h-[52px] w-full max-w-xs items-center justify-center gap-2 rounded-2xl bg-white px-6 text-base font-extrabold shadow-xl" style={{ color: t.primary }}><Gift className="h-5 w-5" aria-hidden="true" /> Reveal Your Offer</Magnet>
              <p className="mt-3 flex items-center justify-center gap-1.5 text-xs opacity-85"><Clock3 className="h-3.5 w-3.5" aria-hidden="true" /> Offer ends {p.untilText}</p>
            </div>
          </div>
        ) : <Details {...p} live={live} fresh={fresh} closeRef={closeRef} />}
      </div>
    </div>
  );
};
