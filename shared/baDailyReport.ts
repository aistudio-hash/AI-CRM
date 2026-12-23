import type { BaDailyFacts, DemoMeeting } from './contracts.js';
import { countWords, DAILY_REPORT_FIELDS } from './validation.js';

/**
 * A Business Associate's daily report, written from the day's records (BaDailyFacts) for them to review, edit and submit. Pure: nothing is invented,
 * a part without records is left out, and no amount of money is ever written. Both fields stay within the daily report's word limits: the counts and
 * names come first, and the clients' summaries share what is left (the complete summaries are shown beside the submitted report).
 */
const maxOf = (key: 'workCompleted' | 'pendingWork') => DAILY_REPORT_FIELDS.find(f => f.key === key)!.maxWords;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const names = (list: string[], cap = 4) => { const u = [...new Set(list.filter(Boolean))]; return u.length > cap ? `${u.slice(0, cap).join(', ')} and ${u.length - cap} more` : u.join(', '); };
const flat = (t: string | null | undefined) => (t ?? '').replace(/^\s*[•*-]\s*/gm, '').replace(/\s*\n+\s*/g, '; ').replace(/([.!?:;]);/g, '$1').replace(/\s+/g, ' ').trim();
/** The first `max` words, with "..." when cut. */
export function firstWords(text: string, max: number): string {
  const w = text.split(/\s+/).filter(Boolean);
  return w.length <= max ? w.join(' ') : max < 1 ? '' : `${w.slice(0, max).join(' ').replace(/[.,;:]+$/, '')}...`;
}
const client = (d: DemoMeeting) => d.businessName || d.clientName || 'Client';
const day = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(Date.UTC(y, m - 1, d))); };

/** Lines that must fit: whole lines are kept in order while there is room. */
function fit(lines: string[], max: number): string[] {
  const out: string[] = [];
  let left = max;
  for (const l of lines) {
    const n = countWords(l);
    if (n <= left) { out.push(l); left -= n; } else if (left >= 6) { out.push(firstWords(l, left)); break; } else break;
  }
  return out;
}
/** One line per client; each gets an equal share of the words, and what a short one leaves goes to the next. */
function share(items: { head: string; body: string }[], max: number): string[] {
  let left = max;
  const out: string[] = [];
  items.forEach((it, i) => {
    const room = Math.floor(left / (items.length - i));
    const head = firstWords(it.head, room);
    const body = firstWords(it.body, Math.max(0, room - countWords(head)));
    const line = body ? `${head}: ${body}` : head;
    if (!line) return;
    out.push(line);
    left -= countWords(line);
  });
  return out;
}

export function composeBaDailyReport(f: BaDailyFacts): { workCompleted: string; pendingWork: string } {
  const services = names(f.demos.map(d => d.service ?? ''));
  const first = f.demos.length ? [`Completed ${plural(f.demos.length, 'demo')}${services ? ` (${services})` : ''}.`] : [];
  const after = [
    f.quotationsPrepared.length ? `Quotations prepared: ${f.quotationsPrepared.length} (${names(f.quotationsPrepared)}).` : '',
    f.quotationsSent.length ? `Quotations sent: ${f.quotationsSent.length} (${names(f.quotationsSent)}).` : '',
    f.followUpsDone.length ? `Follow-ups completed: ${f.followUpsDone.length} (${names(f.followUpsDone)}).` : ''
  ].filter(Boolean);
  const doneMax = maxOf('workCompleted');
  const counts = fit([...first, ...after], doneMax);
  const room = doneMax - counts.reduce((n, l) => n + countWords(l), 0);
  const clients = share(f.demos.map(d => {
    const need = flat(d.requirements), sum = flat(d.summary);
    return { head: `${client(d)}${d.durationSeconds ? ` (${Math.max(1, Math.round(d.durationSeconds / 60))} min)` : ''}`,
      body: [sum, need && !sum.includes(need) ? `Requirements: ${need}` : ''].filter(Boolean).join(' ') || 'demo given; meeting notes not available yet.' };
  }), room);

  // a client's requirements are open until they have a sent quotation
  const open = f.demos.filter(d => d.requirements && !d.quotation?.sentAt).map(client);
  const pendMax = maxOf('pendingWork');
  const pending = fit([
    f.outcomeToRecord.length ? `Demo outcome to record: ${names(f.outcomeToRecord)}.` : '',
    f.quotationsToPrepare.length ? `Quotations to prepare: ${names(f.quotationsToPrepare)}.` : '',
    f.quotationsToSend.length ? `Quotations to send: ${names(f.quotationsToSend)}.` : '',
    open.length ? `Client requirements open: ${names(open)}.` : '',
    f.negotiations.length ? `Negotiation open (changes requested): ${names(f.negotiations)}.` : '',
    f.followUps.length ? `Follow-ups scheduled: ${names(f.followUps.map(x => `${x.client} on ${day(x.date)}`))}.` : ''
  ].filter(Boolean), pendMax);
  const actions = share(f.demos.filter(d => d.actionItems).map(d => ({ head: `Next steps, ${client(d)}`, body: flat(d.actionItems) })), pendMax - pending.reduce((n, l) => n + countWords(l), 0));
  return { workCompleted: [...first.filter(l => counts.includes(l)), ...clients, ...counts.filter(l => !first.includes(l))].join('\n'), pendingWork: [...pending, ...actions].join('\n') };
}
