import React, { useState } from 'react';
import { Send } from 'lucide-react';
import type { ProposalTheme, PublicNegotiation } from '../../../shared/contracts';
import { MESSAGE_LABEL, NEGOTIATION_STATUS, isWaiting } from './negotiationShared';

/** The client's side of a negotiation on the proposal page: where it stands, every price and message so far, and a box to write back. */
export const ProposalConversation: React.FC<{ theme: ProposalTheme; negotiation: PublicNegotiation; ba: string; money: (n: number) => string; onMessage?: (text: string) => Promise<void> }> = ({ theme: t, negotiation: n, ba, money, onMessage }) => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onMessage || busy || text.trim().length < 2) return;
    setBusy(true); setError(null);
    try { await onMessage(text.trim()); setText(''); } catch (err) { setError(err instanceof Error ? err.message : 'Your message could not be sent. Please try again.'); } finally { setBusy(false); }
  };
  return (
    <section aria-label="Your negotiation" className="pp-card mb-3 rounded-[14px] border p-3.5" style={{ background: t.surface, borderColor: `${t.primary}26` }} data-testid="conversation">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[15px] font-semibold" style={{ color: t.primary }}>Your negotiation</h3>
        <span className="rounded-full px-2.5 py-0.5 text-xs font-semibold text-white" style={{ background: t.primary }}>{n.status === 'COUNTER_SENT' ? 'Revised offer received' : n.status === 'NEW_REQUEST' ? 'Request sent' : NEGOTIATION_STATUS[n.status][0]}</span>
      </div>
      {isWaiting(n.status) && <p role="status" className="mt-2 text-sm font-semibold" style={{ color: t.text }}>Negotiation request submitted successfully! Your Business Associate will review your request and get back to you shortly.</p>}
      <ol className="mt-3 max-h-80 space-y-2 overflow-y-auto">
        {n.messages.map(m => {
          const mine = m.side === 'CLIENT';
          return (
            <li key={m.seq} className={`flex ${mine ? 'justify-end' : ''}`}>
              <div className="max-w-[85%] rounded-2xl px-3 py-2 text-[13px]" style={mine ? { background: t.primary, color: '#fff' } : { background: t.background, color: t.text, border: `1px solid ${t.muted}33` }}>
                {MESSAGE_LABEL[m.kind] && <p className="font-semibold">{MESSAGE_LABEL[m.kind]}{m.amount !== null ? `: ${money(m.amount)}` : ''}</p>}
                {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                <p className="mt-1 text-xs opacity-80">{mine ? 'You' : m.author ?? ba} · {new Date(m.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</p>
              </div>
            </li>
          );
        })}
      </ol>
      {!n.closed && onMessage && (
        <form className="mt-3 flex items-end gap-2" onSubmit={e => void send(e)}>
          <label className="min-w-0 flex-1 text-sm font-semibold" style={{ color: t.muted }}>Write to {ba}
            <textarea rows={1} maxLength={2000} value={text} onChange={e => setText(e.target.value)} className="mt-1 block min-h-[46px] w-full rounded-xl border px-3 py-2.5 text-base sm:text-[15px]" style={{ borderColor: `${t.muted}55`, background: t.surface, color: t.text }} /></label>
          <button type="submit" disabled={busy || text.trim().length < 2} aria-label="Send message" className="inline-flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-xl text-white disabled:opacity-50" style={{ background: t.primary }}><Send className="h-5 w-5" aria-hidden="true" /></button>
        </form>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
    </section>
  );
};
