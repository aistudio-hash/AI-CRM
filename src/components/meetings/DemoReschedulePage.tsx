import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, Video } from 'lucide-react';
import type { PublicDemoSlots, PublicDemoTime, PublicDemoView } from '../../../shared/contracts';
import { publicDemoApi } from '../../lib/api/meetings';
import { AmuwaLogo } from '../common/AmuwaLogo';

/**
 * /book/demo/<token>: the client moves their own demo from the private link in the WhatsApp confirmation (docs/DEMO_WHATSAPP.md). No login.
 *
 * One appointment, on one screen: the dark card holds it, and its time is what changes. Choosing a free time strikes the old one through and sets the
 * new one under it; confirming draws the tick. The dates are the weeks that can be booked, not a whole month, so a phone shows everything at once.
 * The page is told only free, busy or closed: never why, and never whose meeting. Times are in the time zone the demo was booked in.
 */
type Part = 'Morning' | 'Afternoon' | 'Evening';
const PARTS: Part[] = ['Morning', 'Afternoon', 'Evening'];
const WEEKS = 3;
const WORD: Record<PublicDemoTime['state'], string> = { AVAILABLE: 'Available', BUSY: 'Busy', UNAVAILABLE: 'Unavailable', CURRENT: 'Your time' };
const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D44D00]';

const at = (day: string) => new Date(`${day}T12:00:00Z`);
const addDays = (day: string, n: number) => new Date(at(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const dayText = (day: string, o: Intl.DateTimeFormatOptions) => at(day).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });

const CSS = `
@keyframes rs-in { from { opacity: 0; transform: translateY(14px) } to { opacity: 1; transform: none } }
@keyframes rs-strike { from { transform: scaleX(0) } to { transform: scaleX(1) } }
@keyframes rs-ring { from { stroke-dashoffset: 151 } to { stroke-dashoffset: 0 } }
@keyframes rs-tick { from { stroke-dashoffset: 34 } to { stroke-dashoffset: 0 } }
.rs-in { animation: rs-in .38s cubic-bezier(.2,.8,.2,1) both }
.rs-strike { transform-origin: left; animation: rs-strike .28s ease-out both }
.rs-ring { stroke-dasharray: 151; animation: rs-ring .55s ease-out both }
.rs-tick { stroke-dasharray: 34; animation: rs-tick .3s .45s ease-out both }
@media (prefers-reduced-motion: reduce) { .rs-in, .rs-strike, .rs-ring, .rs-tick { animation: none } }`;

const Shell: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="min-h-screen bg-white font-sans text-[#2A1810] antialiased sm:bg-[#F1EEEB]">
    <style>{CSS}</style>
    <div className="mx-auto max-w-4xl sm:px-6 sm:py-8">
      <header className="px-4 py-2 sm:px-0 sm:pb-5 sm:pt-0"><AmuwaLogo size="sm" /></header>
      {children}
    </div>
  </div>
);
const Alert: React.FC<{ children: React.ReactNode }> = ({ children }) => <p role="alert" className="rs-in rounded-lg bg-[#FDECEA] px-3 py-2 text-sm font-medium text-[#8F1D14]">{children}</p>;

export const DemoReschedulePage: React.FC<{ token: string }> = ({ token }) => {
  const [demo, setDemo] = useState<PublicDemoView | null>(null);
  const [free, setFree] = useState<PublicDemoSlots | null>(null);
  const [days, setDays] = useState<PublicDemoSlots['days']>();
  const [loading, setLoading] = useState(false);
  const [day, setDay] = useState('');
  const [part, setPart] = useState<Part | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [week, setWeek] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [before, setBefore] = useState<string | null>(null);   // the old time, once it was moved
  const latest = useRef(0);

  // only the answer to the last date asked is shown
  const load = async (d?: string) => {
    const mine = ++latest.current;
    setLoading(true); setSlot(null); setPart(null);
    try {
      const r = await publicDemoApi.slots(token, d);
      if (mine !== latest.current) return;
      setFree(r);
      if (!d) { setDays(r.days); if (r.day) setDay(r.day); }
    } catch (e) {
      if (mine !== latest.current) return;
      setFree({ day: d ?? null, slots: [] });
      setError((e as Error).message);
    } finally { if (mine === latest.current) setLoading(false); }
  };
  useEffect(() => {
    document.title = 'Reschedule your demo';
    publicDemoApi.view(token).then(d => { setDemo(d); if (!d.blockedReason) void load(); }, e => setError((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const tz = demo?.timezone ?? 'Asia/Kolkata';
  const time = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz }).toLowerCase();
  const date = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz });
  const partOf = (iso: string): Part => { const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: tz }).format(new Date(iso))); return h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : 'Evening'; };

  // a server without migration 20270701000100 answers only the free times
  const times = useMemo<PublicDemoTime[]>(() => free?.times ?? (free?.slots ?? []).map(s => ({ at: s, state: 'AVAILABLE' })), [free]);
  const parts = PARTS.filter(p => times.some(t => partOf(t.at) === p));
  const open = part ?? parts.find(p => times.some(t => t.state === 'AVAILABLE' && partOf(t.at) === p)) ?? parts[0];

  const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
  const monday = addDays(today, -((at(today).getUTCDay() + 6) % 7));
  const weeks = demo ? Math.max(1, Math.ceil((at(demo.lastDay).getTime() - at(monday).getTime()) / 86_400_000 / 7 + 0.01)) : 1;
  const pages = Math.ceil(weeks / WEEKS), page = Math.min(week, pages - 1);
  const cells = Array.from({ length: Math.min(WEEKS, weeks - page * WEEKS) * 7 }, (_, i) => addDays(monday, page * WEEKS * 7 + i));
  const stateOf = (d: string) => (!demo || d < today || d > demo.lastDay ? 'OUT' : days ? days.find(x => x.day === d)?.state ?? 'CLOSED' : 'AVAILABLE');

  const pick = (d: string) => { setDay(d); setError(null); void load(d); };
  const confirm = async () => {
    if (!slot || !demo) return;
    setSaving(true); setError(null);
    try {
      const old = demo.startsAt;
      setDemo(await publicDemoApi.reschedule(token, slot));
      setBefore(old); setSlot(null);
      window.scrollTo({ top: 0 });
    } catch (e) {
      // the time may have just been taken: show the day as it is now
      const why = (e as Error).message;
      await load(day || undefined);
      setError(why);
    } finally { setSaving(false); }
  };

  if (!demo) {
    return <Shell><div className="px-4 sm:px-0">{error ? <Alert>{error}</Alert> : <p role="status" className="flex items-center gap-2 text-sm text-[#6B5A50]"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Opening your appointment</p>}</div></Shell>;
  }

  const moved = !!before;
  const old = moved ? before : slot ? demo.startsAt : null;
  const now = moved ? demo.startsAt : slot ?? demo.startsAt;
  return (
    <Shell>
      <main className={`overflow-hidden bg-white sm:rounded-[20px] sm:shadow-[0_24px_60px_-30px_rgba(42,24,16,.45)] ${moved || demo.blockedReason ? 'sm:mx-auto sm:max-w-md' : 'md:grid md:grid-cols-[300px_1fr]'}`}>
        <section aria-label={moved ? 'Your new appointment' : 'Your appointment'} className={`bg-[#2A1810] px-4 py-4 text-white sm:px-6 sm:py-6 ${moved ? 'text-center' : 'md:flex md:flex-col'}`} data-testid="appointment">
          {moved ? (
            <>
              <svg viewBox="0 0 52 52" className="mx-auto mb-3 mt-2 h-16 w-16" fill="none" stroke="#FF8237" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="26" cy="26" r="24" className="rs-ring" /><path d="M15 27l8 8 15-17" className="rs-tick" /></svg>
              <div role="status"><h1 className="text-xl font-bold">Your demo is rescheduled</h1></div>
            </>
          ) : <h1 className="text-base font-semibold text-[#FFCFA8]">{demo.blockedReason ? 'Your demo' : 'Reschedule your demo'}</h1>}
          <div className={moved ? 'mt-4' : 'mt-1 md:mt-6'}>
            {old && <p className={`relative w-fit text-sm text-[#CDB9AC] ${moved ? 'mx-auto' : 'rs-in'}`} data-testid="old-time"><span className="sr-only">Earlier time: </span>{date(old)}, {time(old)}<span className="rs-strike absolute inset-x-0 top-1/2 h-px bg-[#CDB9AC]" aria-hidden="true" /></p>}
            {!old && <p className="text-sm text-[#CDB9AC]">{demo.blockedReason ? 'It was booked for' : 'Booked for'}</p>}
            <div key={now} className={old ? 'rs-in' : ''} data-testid="new-time">
              <p className="text-[2.6rem] font-extrabold leading-[1.05] tracking-tight tabular-nums">{time(now)}</p>
              <p className="text-base font-medium">{date(now)}</p>
            </div>
          </div>
          <p className={`text-sm text-[#E9DCD3] ${moved ? 'mt-4' : 'mt-2 md:mt-auto md:pt-8'}`}>
            {demo.service ? <span className="font-semibold text-white">{demo.service}</span> : null}{demo.service && demo.baName ? ' with ' : ''}{demo.baName ? <span className="font-semibold text-white">{demo.baName}</span> : null}
            {!moved && !demo.blockedReason ? <span className="hidden md:block">Your Business Associate stays the same.</span> : null}
          </p>
          {moved && (
            <div className="mt-6 space-y-3 pb-2">
              {demo.meetLink && <a href={demo.meetLink} target="_blank" rel="noopener noreferrer" className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-white px-4 font-bold text-[#2A1810] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"><Video className="h-5 w-5" aria-hidden="true" /> Join Google Meet</a>}
              {demo.meetLink && <p className="break-all text-xs text-[#CDB9AC]">{demo.meetLink.replace(/^https:\/\//, '')}</p>}
              <p className="text-sm text-[#E9DCD3]">We are sending the new time to your WhatsApp.</p>
              <button type="button" className="min-h-[44px] text-sm font-semibold text-[#FFCFA8] underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white" onClick={() => { setBefore(null); void load(); }}>Choose another time</button>
            </div>
          )}
        </section>

        {demo.blockedReason ? <div className="p-4 sm:p-6"><Alert>{demo.blockedReason}</Alert></div> : moved ? null : (
          <section aria-label="Choose a new time" className="space-y-3 px-4 pb-28 pt-3 sm:p-6 md:space-y-4 md:pb-6">
            <div>
              <div className="flex min-h-[32px] items-center justify-between">
                <h2 className="text-sm font-bold">{dayText(cells[0] < today ? today : cells[0], { month: 'long', year: 'numeric' })}</h2>
                {pages > 1 && (
                  <span className="flex gap-1">
                    <button type="button" aria-label="Earlier dates" disabled={page === 0} onClick={() => setWeek(page - 1)} className={`rounded-lg p-2 disabled:opacity-30 ${focus}`}><ChevronLeft className="h-5 w-5" aria-hidden="true" /></button>
                    <button type="button" aria-label="Later dates" disabled={page >= pages - 1} onClick={() => setWeek(page + 1)} className={`rounded-lg p-2 disabled:opacity-30 ${focus}`}><ChevronRight className="h-5 w-5" aria-hidden="true" /></button>
                  </span>
                )}
              </div>
              <div className="grid grid-cols-7 text-center text-xs text-[#6B5A50]" aria-hidden="true">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <span key={d} className="py-1">{d}</span>)}</div>
              <div className="grid grid-cols-7 gap-y-0.5" role="group" aria-label="Dates">
                {cells.map(d => {
                  const s = stateOf(d), on = d === day, n = at(d).getUTCDate();
                  if (s === 'OUT') return <span key={d} className="flex h-10 items-center justify-center text-sm text-[#C9BEB7]" aria-hidden="true">{n}</span>;
                  return (
                    <button key={d} type="button" disabled={s !== 'AVAILABLE' || saving} aria-pressed={on} onClick={() => pick(d)}
                      aria-label={`${dayText(d, { weekday: 'long', day: 'numeric', month: 'long' })}${s === 'FULL' ? ', fully booked' : s === 'CLOSED' ? ', closed' : ''}`}
                      className={`mx-auto flex h-10 w-10 flex-col items-center justify-center rounded-full text-sm font-semibold leading-none transition-colors ${focus} ${on ? 'bg-[#D44D00] text-white' : s === 'AVAILABLE' ? 'text-[#2A1810] hover:bg-[#FFE9D9]' : 'font-normal text-[#9A8A80] line-through'}`}>
                      {n}{n === 1 && <span className="mt-0.5 text-[10px] font-medium">{dayText(d, { month: 'short' })}</span>}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="min-h-[190px] border-t border-[#EDE6E1] pt-3" aria-busy={loading}>
              {error && <div className="mb-3"><Alert>{error}</Alert></div>}
              {!free || (loading && free.day !== day) ? (
                <div role="status" className="grid grid-cols-4 gap-2"><span className="sr-only">Finding free times</span>{Array.from({ length: 8 }, (_, i) => <span key={i} className="h-[52px] animate-pulse rounded-xl bg-[#F4EFEB]" />)}</div>
              ) : !times.some(t => t.state === 'AVAILABLE') ? (
                <p className="py-6 text-center text-sm text-[#6B5A50]">{day ? 'This date is fully booked. Please choose another one.' : 'There is no free time at the moment. Please reply to us on WhatsApp and we will find one.'}</p>
              ) : (
                <>
                  <div className="mb-2 flex gap-5" role="group" aria-label="Part of the day">
                    {parts.map(p => <button key={p} type="button" aria-pressed={p === open} onClick={() => setPart(p)} className={`min-h-[36px] border-b-2 text-sm font-semibold ${focus} ${p === open ? 'border-[#D44D00] text-[#2A1810]' : 'border-transparent text-[#6B5A50] hover:text-[#2A1810]'}`}>{p}</button>)}
                  </div>
                  <div className="grid grid-cols-4 gap-2" role="group" aria-label={`Times on ${dayText(day, { weekday: 'long', day: 'numeric', month: 'long' })}`}>
                    {times.filter(t => partOf(t.at) === open).map(t => {
                      const on = slot === t.at, ok = t.state === 'AVAILABLE';
                      return (
                        <button key={t.at} type="button" disabled={!ok || saving} aria-pressed={on} onClick={() => { setSlot(t.at); setError(null); }}
                          className={`flex h-[52px] flex-col items-center justify-center rounded-xl text-sm font-bold leading-tight tabular-nums transition-colors ${focus} ${on ? 'bg-[#D44D00] text-white' : ok ? 'border border-[#E3A27C] hover:bg-[#FFE9D9]' : 'bg-[#F4EFEB] font-medium text-[#857469]'}`}>
                          {time(t.at)}<span className={`text-[11px] font-medium ${on ? 'text-white' : ok ? 'text-[#A33B00]' : ''}`}>{on ? 'Selected' : WORD[t.state]}</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            <div className="fixed inset-x-0 bottom-0 border-t border-[#EDE6E1] bg-white px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 md:static md:border-0 md:p-0">
              <button type="button" disabled={!slot || saving} onClick={() => void confirm()} className={`flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#D44D00] px-4 font-bold text-white transition-colors hover:bg-[#B54200] disabled:bg-[#EDE6E1] disabled:text-[#857469] ${focus}`}>
                {saving && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}Confirm rescheduling
              </button>
              {tz !== 'Asia/Kolkata' && <p className="mt-1.5 text-center text-xs text-[#6B5A50]">Times are in the {tz.replace(/_/g, ' ')} time zone.</p>}
            </div>
          </section>
        )}
      </main>
    </Shell>
  );
};
