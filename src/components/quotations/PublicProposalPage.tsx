import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock3, ListChecks, Mail, MessageCircle, Phone, Sparkles, Target, TrendingUp, Trophy, Users } from 'lucide-react';
import type { ProposalTheme, PublicProposal, PublicProposalExpired } from '../../../shared/contracts';
import { publicProposalApi } from '../../lib/api/proposals';

/**
 * The client's web proposal (/proposal/<token>): no login, one compact page in the business's own theme. Five parts: introduction, business
 * insights, recommended solutions, the investment, next steps (accept, ask for changes, contact the Business Associate). Everything comes from
 * the published snapshot; the server decides expiry and records the answer against the exact version shown.
 */

const FALLBACK: ProposalTheme = { preset: 'general', primary: '#1e3a8a', accent: '#f59e0b', background: '#f8fafc', surface: '#ffffff', text: '#0f172a', muted: '#475569', font: 'sans' };
const money = (n: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(n);
const day = (iso: string | null) => (iso ? new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

const Shell: React.FC<{ theme: ProposalTheme | null; children: React.ReactNode }> = ({ theme, children }) => {
  const t = theme ?? FALLBACK;
  return (
    <div style={{ background: t.background, color: t.text, fontFamily: t.font === 'serif' ? 'Georgia, "Times New Roman", serif' : 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif', minHeight: '100vh' }}>
      <div className="max-w-3xl mx-auto px-4 py-6 sm:py-10 space-y-5">{children}</div>
    </div>
  );
};
const Block: React.FC<{ theme: ProposalTheme; title: string; children: React.ReactNode }> = ({ theme, title, children }) => (
  <section className="rounded-2xl p-5 sm:p-6 shadow-sm" style={{ background: theme.surface }} aria-label={title}>
    <h2 className="text-lg font-bold mb-3" style={{ color: theme.primary }}>{title}</h2>
    {children}
  </section>
);

/** The proposal itself; also the Business Associate's preview in the CRM (no answer buttons there). */
export const ProposalView: React.FC<{ data: PublicProposal; onAnswer?: (kind: 'ACCEPTED' | 'CHANGES_REQUESTED', name: string, note: string, website: string) => Promise<void>; preview?: boolean }> = ({ data, onAnswer, preview }) => {
  const t = data.theme ?? FALLBACK;
  const ins = data.insights ?? {};
  const cards = [
    { icon: Trophy, title: 'What is working', items: ins.strengths ?? [] },
    { icon: Target, title: 'What to fix first', items: ins.weaknesses ?? [] },
    { icon: TrendingUp, title: 'Where you can grow', items: ins.opportunities ?? [] },
    { icon: Users, title: 'Your market', items: ins.competitors ?? [] }
  ].filter(c => c.items.length > 0);
  const inv = data.investment;
  const a = data.associate;
  const phone = a?.phone ? a.phone.replace(/\D/g, '') : '';
  const [mode, setMode] = useState<'none' | 'accept' | 'changes'>('none');
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!onAnswer || busy) return;
    if (mode === 'changes' && note.trim().length < 3) { setError('Tell us what you would like to change.'); return; }
    setBusy(true); setError(null);
    try { await onAnswer(mode === 'accept' ? 'ACCEPTED' : 'CHANGES_REQUESTED', name.trim(), note.trim(), website); setMode('none'); }
    catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.'); }
    finally { setBusy(false); }
  };
  const field = 'w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2';

  return (
    <Shell theme={t}>
      {/* Amuwa Corporation branding: logo, heading, quotation number and date, the Business Associate's contact */}
      <div className="rounded-2xl p-4 sm:p-5 shadow-sm flex flex-wrap items-center gap-4" style={{ background: t.surface }}>
        <img src="/amuwa-logo.png" alt="Amuwa Corporation" width={64} height={64} className="w-16 h-16 object-contain" />
        <div className="min-w-[10rem] flex-1">
          <p className="text-xl font-extrabold leading-tight" style={{ color: t.primary }}>Amuwa Corporation</p>
          <p className="text-xs" style={{ color: t.muted }}>Digital Growth &amp; Customer Engagement</p>
        </div>
        <div className="basis-full sm:basis-auto text-xs sm:text-right border-t sm:border-0 pt-2 sm:pt-0" style={{ color: t.muted, borderColor: `${t.muted}33` }}>
          <p><b style={{ color: t.text }}>{data.quotationNo}</b>{data.revision > 1 ? ` · revision ${data.revision}` : ''}</p>
          {data.quotationDate && <p>{day(data.quotationDate)}</p>}
          {a?.name && <p>{a.name}{phone ? ` · +91 ${phone.slice(-10)}` : ''}</p>}
        </div>
      </div>
      <header className="rounded-2xl p-6 sm:p-8 text-white shadow-md" style={{ background: `linear-gradient(135deg, ${t.primary}, ${t.primary}dd)` }}>
        <p className="text-xs font-semibold uppercase tracking-widest opacity-80">Proposal {data.quotationNo}{data.revision > 1 ? ` · revision ${data.revision}` : ''}{preview ? ' · preview' : ''}</p>
        <h1 className="mt-2 text-2xl sm:text-3xl font-extrabold leading-tight">{data.business.contactName ? `${data.business.contactName}, here is your plan for ${data.business.name}` : `Your growth plan for ${data.business.name}`}</h1>
        {ins.overview && <p className="mt-3 text-sm sm:text-base opacity-95">{ins.overview}</p>}
        <p className="mt-4 text-xs opacity-80">{[data.business.category, data.business.city].filter(Boolean).join(' · ')}{data.validUntil ? `${data.business.category || data.business.city ? ' · ' : ''}Valid until ${day(data.validUntil)}` : ''}</p>
      </header>

      {cards.length > 0 && (
        <Block theme={t} title="Business insights">
          <div className={`grid grid-cols-1 gap-3 ${cards.length >= 4 ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
            {cards.map(c => (
              <div key={c.title} className="rounded-xl p-4" style={{ background: t.background }}>
                <p className="flex items-center gap-1.5 text-sm font-bold" style={{ color: t.primary }}><c.icon className="w-4 h-4" aria-hidden="true" style={{ color: t.accent }} /> {c.title}</p>
                <ul className="mt-2 space-y-1.5 text-sm" style={{ color: t.muted }}>{c.items.map((x, i) => <li key={i}>{x}</li>)}</ul>
              </div>
            ))}
          </div>
        </Block>
      )}

      {(data.solutions.length > 0 || (ins.recommendations ?? []).length > 0 || (ins.requirements ?? []).length > 0) && (
        <Block theme={t} title="Recommended solutions">
          {(ins.requirements ?? []).length > 0 && (
            <div className="mb-3 rounded-xl p-4" style={{ background: t.background }}>
              <p className="flex items-center gap-1.5 text-sm font-bold" style={{ color: t.primary }}><ListChecks className="w-4 h-4" aria-hidden="true" style={{ color: t.accent }} /> What you asked for</p>
              <ul className="mt-2 space-y-1 text-sm list-disc pl-5" style={{ color: t.muted }}>{ins.requirements!.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </div>
          )}
          {(ins.recommendations ?? []).length > 0 && <ul className="mb-3 space-y-1.5 text-sm" style={{ color: t.muted }}>{ins.recommendations!.map((x, i) => <li key={i} className="flex gap-1.5"><CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" style={{ color: t.accent }} />{x}</li>)}</ul>}
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {data.solutions.map((s, i) => (
              <li key={i} className="rounded-xl p-4 border" style={{ borderColor: `${t.primary}22` }}>
                <p className="font-bold text-sm flex items-start gap-1.5"><Sparkles className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" style={{ color: t.accent }} />{s.name}</p>
                {s.plan && <p className="text-xs mt-0.5" style={{ color: t.muted }}>{s.plan}</p>}
                {s.benefit && <p className="text-sm mt-1.5" style={{ color: t.muted }}>{s.benefit}</p>}
              </li>
            ))}
          </ul>
        </Block>
      )}

      <Block theme={t} title="Your investment">
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[460px]">
            <thead><tr className="text-left text-xs" style={{ color: t.muted }}><th scope="col" className="py-2 font-medium">Package</th><th scope="col" className="py-2 font-medium text-right">Qty</th><th scope="col" className="py-2 font-medium text-right">Price</th><th scope="col" className="py-2 font-medium text-right">Amount</th></tr></thead>
            <tbody>
              {inv.lines.map((l, i) => (
                <tr key={i} className="border-t" style={{ borderColor: `${t.muted}33` }}>
                  <td className="py-2 pr-2"><span className="font-semibold">{l.name}</span>{l.plan && <span className="block text-xs" style={{ color: t.muted }}>{l.plan}</span>}
                    {l.discount > 0 && <span className="block text-xs" style={{ color: t.accent }}>{l.discountPct}% off: you save {money(l.discount)}</span>}</td>
                  <td className="py-2 text-right">{l.quantity}</td>
                  <td className="py-2 text-right whitespace-nowrap">{money(l.unitPrice)}</td>
                  <td className="py-2 text-right whitespace-nowrap font-semibold">{money(l.total - l.gst)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <dl className="mt-3 ml-auto max-w-xs space-y-1 text-sm">
          <div className="flex justify-between"><dt style={{ color: t.muted }}>Subtotal</dt><dd>{money(inv.subtotal)}</dd></div>
          {inv.discountTotal > 0 && <div className="flex justify-between"><dt style={{ color: t.muted }}>Discount</dt><dd>- {money(inv.discountTotal)}</dd></div>}
          <div className="flex justify-between"><dt style={{ color: t.muted }}>GST</dt><dd>{inv.gstApplicable ? money(inv.taxTotal) : 'Not applicable'}</dd></div>
        </dl>
        <div className="mt-3 rounded-xl p-4 flex items-center justify-between text-white" style={{ background: t.primary }}>
          <span className="font-semibold">Total investment</span><span className="text-2xl font-extrabold">{money(inv.total)}</span>
        </div>
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm" style={{ color: t.muted }}>
          {data.paymentTerms && <p><b style={{ color: t.text }}>Payment terms:</b> {data.paymentTerms}</p>}
          {data.timeline && <p><b style={{ color: t.text }}>Timeline:</b> {data.timeline}</p>}
          <p className="flex items-center gap-1"><Clock3 className="w-4 h-4" aria-hidden="true" /> This offer is valid until {day(data.validUntil ?? data.expiresAt)}.</p>
        </div>
      </Block>

      <Block theme={t} title="Next steps">
        {data.response === 'ACCEPTED' ? (
          <p className="flex items-center gap-2 font-semibold" style={{ color: t.primary }}><CheckCircle2 className="w-5 h-5" aria-hidden="true" /> You accepted this proposal{data.respondedAt ? ` on ${day(data.respondedAt)}` : ''}. {a?.name ?? 'Your associate'} will contact you about the next steps.</p>
        ) : (
          <>
            {data.response === 'CHANGES_REQUESTED' && <p className="mb-3 text-sm" style={{ color: t.muted }}>Thank you, we received your change request. {a?.name ?? 'Your associate'} will send you an updated proposal on this same link.</p>}
            {mode === 'none' ? (
              <div className="flex flex-col sm:flex-row gap-2">
                <button type="button" disabled={!onAnswer} onClick={() => setMode('accept')} className="flex-1 h-11 rounded-xl font-bold text-white disabled:opacity-60" style={{ background: t.primary }}>Accept quotation</button>
                <button type="button" disabled={!onAnswer} onClick={() => setMode('changes')} className="flex-1 h-11 rounded-xl font-bold border-2 disabled:opacity-60" style={{ borderColor: t.primary, color: t.primary }}>Request changes</button>
              </div>
            ) : (
              <form className="space-y-2" onSubmit={e => { e.preventDefault(); void submit(); }}>
                <p className="text-sm font-semibold">{mode === 'accept' ? `Accept proposal ${data.quotationNo} for ${money(inv.total)}?` : 'What would you like us to change?'}</p>
                <label className="block text-xs" style={{ color: t.muted }}>Your name (optional)
                  <input className={field} style={{ borderColor: `${t.muted}55`, background: t.surface, color: t.text }} value={name} maxLength={120} onChange={e => setName(e.target.value)} autoComplete="name" /></label>
                {/* spam trap: people never see or fill this */}
                <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" value={website} onChange={e => setWebsite(e.target.value)} name="website" />
                <label className="block text-xs" style={{ color: t.muted }}>{mode === 'accept' ? 'Note (optional)' : 'Your changes'}
                  <textarea className={`${field} min-h-[84px]`} style={{ borderColor: `${t.muted}55`, background: t.surface, color: t.text }} value={note} maxLength={2000} onChange={e => setNote(e.target.value)} required={mode === 'changes'} /></label>
                {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
                <div className="flex gap-2">
                  <button type="submit" disabled={busy} className="h-10 px-5 rounded-xl font-bold text-white disabled:opacity-60" style={{ background: t.primary }}>{busy ? 'Sending…' : mode === 'accept' ? 'Confirm acceptance' : 'Send request'}</button>
                  <button type="button" disabled={busy} onClick={() => { setMode('none'); setError(null); }} className="h-10 px-4 rounded-xl font-semibold" style={{ color: t.muted }}>Cancel</button>
                </div>
                {mode === 'accept' && <p className="text-xs" style={{ color: t.muted }}>Accepting confirms this proposal; payment is arranged separately with our accounts team.</p>}
              </form>
            )}
          </>
        )}
        {a && (a.name || phone || a.email) && (
          <div className="mt-4 pt-4 border-t text-sm" style={{ borderColor: `${t.muted}33` }}>
            <p className="font-semibold">Questions? Talk to {a.name ?? 'your Business Associate'}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {phone && <a className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border font-semibold" style={{ borderColor: `${t.primary}55`, color: t.primary }} href={`https://wa.me/91${phone.slice(-10)}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="w-4 h-4" aria-hidden="true" /> WhatsApp</a>}
              {phone && <a className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border font-semibold" style={{ borderColor: `${t.primary}55`, color: t.primary }} href={`tel:+91${phone.slice(-10)}`}><Phone className="w-4 h-4" aria-hidden="true" /> Call</a>}
              {a.email && <a className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border font-semibold" style={{ borderColor: `${t.primary}55`, color: t.primary }} href={`mailto:${a.email}`}><Mail className="w-4 h-4" aria-hidden="true" /> E-mail</a>}
            </div>
          </div>
        )}
      </Block>
      <p className="text-center text-xs pb-4" style={{ color: t.muted }}>Prepared by Amuwa Corporation for {data.business.name}{a?.name ? ` · ${a.name}` : ''}{phone ? ` · +91 ${phone.slice(-10)}` : ''}</p>
    </Shell>
  );
};

const PublicProposalPage: React.FC<{ token: string }> = ({ token }) => {
  const preview = new URLSearchParams(window.location.search).get('preview') === '1';
  const [data, setData] = useState<PublicProposal | PublicProposalExpired | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    document.title = 'Your proposal';
    // never indexed; the server also sends noindex
    const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex, nofollow'; document.head.appendChild(m);
    publicProposalApi.view(token, preview).then(setData, e => setError(e instanceof Error ? e.message : 'This proposal could not be opened.'));
  }, [token, preview]);

  if (error) return <Shell theme={null}><div className="rounded-2xl bg-white p-8 text-center shadow-sm"><h1 className="text-xl font-bold">This proposal could not be opened</h1><p className="mt-2 text-sm text-slate-600">{error}</p></div></Shell>;
  if (!data) return <Shell theme={null}><p className="text-center text-sm text-slate-500 py-20">Loading your proposal…</p></Shell>;
  if (data.expired) {
    const t = data.theme ?? FALLBACK;
    return (
      <Shell theme={data.theme}>
        <div className="rounded-2xl p-8 text-center shadow-sm" style={{ background: t.surface }}>
          <Clock3 className="w-8 h-8 mx-auto" aria-hidden="true" style={{ color: t.accent }} />
          <h1 className="mt-3 text-xl font-bold" style={{ color: t.primary }}>This proposal{data.business ? ` for ${data.business.name}` : ''} has expired</h1>
          <p className="mt-2 text-sm" style={{ color: t.muted }}>It was valid until {day(data.expiresAt)}. {data.associate?.name ? `Contact ${data.associate.name}` : 'Contact your Business Associate'} for an updated proposal{data.associate?.phone ? ` on ${data.associate.phone}` : ''}.</p>
        </div>
      </Shell>
    );
  }
  const answer = async (kind: 'ACCEPTED' | 'CHANGES_REQUESTED', name: string, note: string, website: string) => {
    const r = await publicProposalApi.respond(token, { version: data.version, kind, name: name || undefined, note: note || undefined, website: website || undefined });
    setData({ ...data, response: r.response, respondedAt: r.respondedAt });
  };
  return <ProposalView data={data} onAnswer={preview ? undefined : answer} preview={preview} />;
};

export default PublicProposalPage;
