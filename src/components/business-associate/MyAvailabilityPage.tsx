import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarClock, ChevronLeft, ChevronRight, Clock, Pencil, Plus, Trash2 } from 'lucide-react';
import type { BaAvailability, BaAvailabilityBlock, AvailabilityKind, DefaultHours } from '../../../shared/contracts';
import { baAvailabilityBlockSchema, baWeeklyHoursSchema, type BaAvailabilityBlockInput } from '../../../shared/validation';
import { errorMessage } from '../../lib/api/client';
import { demoPipelineApi } from '../../lib/api/endpoints';
import { useLiveReload } from '../../lib/useLiveReload';
import { confirmAction } from '../feedback/AppFeedback';
import { PageTitle } from '../layout/shell';
import { Card } from '../tasks/head/headParts';
import { Dialog, ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, tcBtn, tcInput, tcSelect } from '../telecaller/ui';
import type { BaNavigate } from './BusinessAssociateDashboard';
import { BA_CHANGED, notifyBaChanged } from './ui';

/**
 * My Availability (docs/DEMO_ALLOCATION_AND_AVAILABILITY.md): the Business Associate's own calendar of when demos may be booked with them.
 * Weekly working hours (several ranges a day, any day, any time), date-specific and additional hours, blocked time, breaks and their own meetings; booked demos, meetings, approved leave and
 * office holidays are shown and cannot be changed here. The database refuses any change that would leave a booked demo outside the hours
 * (a demo is moved or cancelled on the Demos page, which releases its slot) and checks every booking against this calendar, so two demos
 * can never overlap. Times are the Business Associate's time zone.
 */
type View = 'day' | 'week' | 'month';
type SegKind = 'available' | 'booked' | 'blocked' | 'break' | 'meeting' | 'leave' | 'holiday';
interface Seg { kind: SegKind; from: number; to: number; label: string; block?: BaAvailabilityBlock; contactId?: string }

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SEG_STYLE: Record<SegKind, string> = {
  available: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  booked: 'bg-blue-100 border-blue-300 text-blue-900',
  blocked: 'bg-slate-200 border-slate-400 text-slate-800',
  break: 'bg-amber-100 border-amber-300 text-amber-900',
  meeting: 'bg-violet-100 border-violet-300 text-violet-900',
  leave: 'bg-rose-100 border-rose-300 text-rose-900',
  holiday: 'bg-rose-50 border-rose-200 text-rose-800'
};
const SEG_LABEL: Record<SegKind, string> = { available: 'Available', booked: 'Booked demo', blocked: 'Blocked', break: 'Break', meeting: 'Meeting', leave: 'Leave', holiday: 'Holiday' };
const KIND_SEG: Record<AvailabilityKind, SegKind> = { AVAILABLE: 'available', EXTRA: 'available', BLOCKED: 'blocked', BREAK: 'break', MEETING: 'meeting' };
const DURATIONS = [15, 30, 45, 60];
const GRID_FROM = 0;
const GRID_TO = 24 * 60;
/** The company's hours of someone who has set none come from the database (demo settings); these are what it applied before it said so. */
const BEFORE: DefaultHours = { start: '10:00', end: '18:00', weekdays: [1, 2, 3, 4, 5, 6] };
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const PX_PER_MIN = 0.8;

// ---- dates as 'YYYY-MM-DD' strings in the Business Associate's time zone ----
const addDays = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400e3);
function zoned(iso: string | number, tz: string): { day: string; min: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(iso)).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}
const todayIn = (tz: string) => zoned(Date.now(), tz).day;
/** A wall-clock date and time in the time zone -> an ISO instant (two passes settle a daylight-saving change). */
function toInstant(day: string, minutes: number, tz: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, 0, minutes);
  let t = wall;
  for (let i = 0; i < 2; i++) {
    const z = zoned(t, tz);
    const [zy, zm, zd] = z.day.split('-').map(Number);
    t += wall - Date.UTC(zy, zm - 1, zd, 0, z.min);
  }
  return new Date(t).toISOString();
}
const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
const toMin = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
const time12 = (min: number) => { const h = Math.floor(min / 60) % 24; return `${((h + 11) % 12) + 1}:${String(min % 60).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
const dayTitle = (day: string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });

function range(view: View, anchor: string): { from: string; to: string } {
  if (view === 'day') return { from: anchor, to: anchor };
  if (view === 'week') { const from = addDays(anchor, -((weekdayOf(anchor) + 6) % 7)); return { from, to: addDays(from, 6) }; }
  const from = `${anchor.slice(0, 8)}01`;
  const next = new Date(`${from}T00:00:00Z`); next.setUTCMonth(next.getUTCMonth() + 1);
  return { from, to: addDays(next.toISOString().slice(0, 10), -1) };
}

/** Clip an instant interval to one day of the calendar (minutes 0-1440 of that day). */
function clip(startIso: string, endIso: string, day: string, tz: string): [number, number] | null {
  const s = zoned(startIso, tz);
  const e = zoned(endIso, tz);
  const from = s.day < day ? 0 : s.day > day ? null : s.min;
  const to = e.day > day ? 1440 : e.day < day ? null : e.min;
  if (from === null || to === null || to <= from) return null;
  return [from, to];
}

/** Everything on one day, in the same order the database checks it (ba_hours_ok): hours, then what takes time away. */
function daySegments(a: BaAvailability, day: string): { segs: Seg[]; offDay: SegKind | null } {
  const tz = a.timezone;
  const wd = weekdayOf(day);
  if (a.holidays.includes(day)) return { segs: [{ kind: 'holiday', from: 0, to: 1440, label: 'Office holiday' }], offDay: 'holiday' };
  if (a.leave.some(l => l.start <= day && l.end >= day)) return { segs: [{ kind: 'leave', from: 0, to: 1440, label: 'Approved leave' }], offDay: 'leave' };
  const segs: Seg[] = [];
  const extra = a.blocks.filter(b => !b.recurring && b.kind === 'AVAILABLE' && b.startsAt && b.endsAt)
    .map(b => ({ b, r: clip(b.startsAt!, b.endsAt!, day, tz) })).filter(x => x.r);
  if (extra.length) extra.forEach(x => segs.push({ kind: 'available', from: x.r![0], to: x.r![1], label: 'Available (this date)', block: x.b }));
  else if (a.defaultHours) { const h = a.defaults ?? BEFORE; if (h.weekdays.includes(wd)) segs.push({ kind: 'available', from: toMin(h.start), to: toMin(h.end), label: 'Available (default hours)' }); }
  else a.weekly.filter(p => p.weekday === wd).forEach(p => segs.push({ kind: 'available', from: toMin(p.start), to: p.end === '24:00' ? 1440 : toMin(p.end), label: 'Available' }));
  for (const b of a.blocks) {
    if (b.kind === 'AVAILABLE') continue;
    if (b.kind === 'EXTRA') {
      const x = b.startsAt && b.endsAt ? clip(b.startsAt, b.endsAt, day, tz) : null;
      if (x) segs.push({ kind: 'available', from: x[0], to: x[1], label: `Extra hours${b.note ? ` · ${b.note}` : ''}`, block: b });
      continue;
    }
    if (b.recurring) {
      if (b.weekday !== wd || (b.validFrom && b.validFrom > day) || (b.validUntil && b.validUntil < day)) continue;
      segs.push({ kind: KIND_SEG[b.kind], from: toMin(b.startTime!), to: toMin(b.endTime!), label: `${SEG_LABEL[KIND_SEG[b.kind]]} (every ${DAY_NAMES[wd]})${b.note ? ` · ${b.note}` : ''}`, block: b });
    } else if (b.startsAt && b.endsAt) {
      const r = clip(b.startsAt, b.endsAt, day, tz);
      if (r) segs.push({ kind: KIND_SEG[b.kind], from: r[0], to: r[1], label: `${SEG_LABEL[KIND_SEG[b.kind]]}${b.note ? ` · ${b.note}` : ''}`, block: b });
    }
  }
  for (const m of a.meetings) { const r = clip(m.startsAt, m.endsAt, day, tz); if (r) segs.push({ kind: 'meeting', from: r[0], to: r[1], label: `Meeting · ${m.title}` }); }
  for (const d of a.demos) { const r = clip(d.startsAt, d.endsAt, day, tz); if (r) segs.push({ kind: 'booked', from: r[0], to: r[1], label: `${d.status === 'COMPLETED' ? 'Demo done' : 'Demo'} · ${d.client}`, contactId: d.contactId }); }
  return { segs: segs.sort((x, y) => (x.kind === 'available' ? 0 : 1) - (y.kind === 'available' ? 0 : 1) || x.from - y.from), offDay: null };
}

export const MyAvailabilityPage: React.FC<{ go: BaNavigate }> = ({ go }) => {
  const [view, setView] = useState<View>('week');
  const [anchor, setAnchor] = useState<string | null>(null);
  const [data, setData] = useState<BaAvailability | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [hoursOpen, setHoursOpen] = useState(false);
  const [blockDlg, setBlockDlg] = useState<{ block?: BaAvailabilityBlock; day?: string; minute?: number } | null>(null);
  const tz = data?.timezone ?? 'Asia/Kolkata';
  const day0 = anchor ?? todayIn(tz);
  const { from, to } = range(view, day0);

  const load = useCallback(() => {
    setError(null);
    demoPipelineApi.availability({ from, to }).then(setData, e => setError(errorMessage(e)));
  }, [from, to]);
  useEffect(load, [load]);
  // a demo booked with this Business Associate (by a Telecaller or a Sales Executive) or a change on another device shows without a refresh
  useLiveReload(load, ['ba_demos'], [BA_CHANGED]);
  const say = (m: string) => { setNotice(m); setTimeout(() => setNotice(null), 4500); };
  const done = (m: string) => { setHoursOpen(false); setBlockDlg(null); say(m); load(); notifyBaChanged(); };

  const step = (n: number) => {
    if (view === 'day') setAnchor(addDays(day0, n));
    else if (view === 'week') setAnchor(addDays(day0, 7 * n));
    else { const d = new Date(`${day0.slice(0, 8)}01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); setAnchor(d.toISOString().slice(0, 10)); }
  };
  const days = useMemo(() => Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i)), [from, to]);
  const title = view === 'day' ? dayTitle(from, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : view === 'week' ? `${dayTitle(from, { day: 'numeric', month: 'short' })} – ${dayTitle(to, { day: 'numeric', month: 'short', year: 'numeric' })}`
    : dayTitle(from, { month: 'long', year: 'numeric' });
  const editable = !!data?.editable;
  const removeBlock = async (b: BaAvailabilityBlock) => {
    const open = KIND_SEG[b.kind] === 'available';
    if (!(await confirmAction({ title: open ? 'Remove these hours?' : 'Release this time?', description: 'Your availability changes at once for anyone booking a demo.', confirmLabel: open ? 'Remove' : 'Release', ...(open ? { variant: 'destructive' as const } : {}) }))) return;
    try { await demoPipelineApi.deleteBlock(b.id); done(`${open ? 'Removed' : 'Released'}. Telecallers and Sales Executives now see the change when they book.`); }
    catch (e) { setError(errorMessage(e)); }
  };

  return (
    <div className="space-y-5">
      <PageTitle title="My availability" subtitle="When demos can be booked with you. Telecallers and Sales Executives only get slots inside your available time."
        actions={editable ? <div className="flex flex-wrap gap-2">
          <button type="button" className={tcBtn.secondary} onClick={() => setHoursOpen(true)}><Clock className="w-4 h-4" aria-hidden="true" /> Working hours</button>
          <button type="button" className={tcBtn.primary} onClick={() => setBlockDlg({})}><Plus className="w-4 h-4" aria-hidden="true" /> Add time</button>
        </div> : undefined} />
      {error && <ErrorBanner message={error} onRetry={load} />}
      {notice && <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium">{notice}</div>}

      {editable && data?.defaultHours && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm flex flex-wrap items-center gap-2" data-testid="default-hours">
          <span className="flex-1 min-w-[14rem]">You have not set your own hours. Until you do, demos can be booked with you in the company's default hours.</span>
          <button type="button" className={tcBtn.secondary} onClick={() => setHoursOpen(true)}>Set my hours</button>
        </div>
      )}
      <Card>
        <div className="p-4 flex flex-wrap items-center gap-3 border-b border-slate-100">
          <div className="flex items-center gap-1">
            <button type="button" className="p-2 rounded-lg hover:bg-slate-100" aria-label="Previous" onClick={() => step(-1)}><ChevronLeft className="w-4 h-4" /></button>
            <button type="button" className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-200 hover:bg-slate-50" onClick={() => setAnchor(null)}>Today</button>
            <button type="button" className="p-2 rounded-lg hover:bg-slate-100" aria-label="Next" onClick={() => step(1)}><ChevronRight className="w-4 h-4" /></button>
          </div>
          <h2 className="flex-1 min-w-0 text-sm font-extrabold text-slate-900">{title}</h2>
          <div className="inline-flex rounded-xl border border-slate-200 overflow-hidden" role="group" aria-label="Calendar view">
            {(['day', 'week', 'month'] as View[]).map(v => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}
                className={`px-3 py-2 text-xs font-bold capitalize ${view === v ? 'bg-blue-600 text-white' : 'bg-white text-slate-600'}`}>{v}</button>
            ))}
          </div>
        </div>
        <div className="px-4 py-3 flex flex-wrap gap-2 text-[11px] font-semibold border-b border-slate-100" aria-label="Legend">
          {(Object.keys(SEG_LABEL) as SegKind[]).map(k => <span key={k} className={`px-2 py-0.5 rounded border ${SEG_STYLE[k]}`}>{SEG_LABEL[k]}</span>)}
          <span className="text-slate-500 font-normal">Times are {tz}.{data && data.demoMinutes.length > 0 && ` Your demos last ${data.demoMinutes.sort((x, y) => x - y).join(' or ')} minutes.`}</span>
        </div>
        {!data ? <Spinner /> : view === 'month'
          ? <MonthGrid a={data} days={days} onDay={d => { setAnchor(d); setView('day'); }} />
          : <TimeGrid a={data} days={days} editable={editable}
              onSlot={(d, m) => setBlockDlg({ day: d, minute: m })}
              onSeg={s => s.block && editable ? setBlockDlg({ block: s.block }) : s.contactId ? go('demos', { contactId: s.contactId }) : undefined} />}
      </Card>

      {data && <BlockList a={data} editable={editable} onEdit={b => setBlockDlg({ block: b })} onRemove={removeBlock} />}

      {hoursOpen && data && <WeeklyHoursDialog a={data} onClose={() => setHoursOpen(false)} onSaved={() => done('Working hours saved.')} />}
      {blockDlg && data && <BlockDialog tz={tz} demoMinutes={data.demoMinutes} {...blockDlg} today={todayIn(tz)} onClose={() => setBlockDlg(null)}
        onSaved={m => done(m)} />}
    </div>
  );
};

const TimeGrid: React.FC<{ a: BaAvailability; days: string[]; editable: boolean; onSlot: (day: string, minute: number) => void; onSeg: (s: Seg) => void }> = ({ a, days, editable, onSlot, onSeg }) => {
  const hours = Array.from({ length: (GRID_TO - GRID_FROM) / 60 }, (_, i) => GRID_FROM + i * 60);
  const height = (GRID_TO - GRID_FROM) * PX_PER_MIN;
  const today = todayIn(a.timezone);
  // the whole day is there; it opens at the first hour that matters in these days
  const box = useRef<HTMLDivElement>(null);
  const first = Math.min(8 * 60, ...days.flatMap(d => daySegments(a, d).segs.filter(s => s.kind !== 'holiday' && s.kind !== 'leave').map(s => s.from)));
  const key = days[0] + days.length;
  useEffect(() => { if (box.current) box.current.scrollTop = Math.max(0, first - 60) * PX_PER_MIN; }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div>
    <div ref={box} className="overflow-auto max-h-[640px]" tabIndex={0} aria-label="Hours of the day">
      <div className="flex min-w-[640px]" style={{ minWidth: days.length > 1 ? 760 : undefined }}>
        <div className="w-14 shrink-0">
          <div className="h-10 sticky top-0 z-20 bg-white" />
          {hours.map(h => <div key={h} style={{ height: 60 * PX_PER_MIN }} className="text-[10px] text-slate-400 text-right pr-2"><span className="relative -top-1.5">{h > GRID_FROM ? time12(h) : ''}</span></div>)}
        </div>
        {days.map(day => {
          const { segs, offDay } = daySegments(a, day);
          return (
            <div key={day} className="flex-1 min-w-[96px] border-l border-slate-100">
              <div className={`h-10 sticky top-0 z-20 bg-white flex items-center justify-center text-xs font-bold ${day === today ? 'text-blue-700' : 'text-slate-700'}`}>{dayTitle(day)}</div>
              <div className="relative" style={{ height }}>
                {hours.map(h => (
                  <button key={h} type="button" disabled={!editable || !!offDay} aria-label={`Add time on ${dayTitle(day)} at ${time12(h)}`}
                    onClick={() => onSlot(day, h)} style={{ top: (h - GRID_FROM) * PX_PER_MIN, height: 60 * PX_PER_MIN }}
                    className="absolute inset-x-0 border-t border-slate-100 hover:bg-blue-50/40 disabled:hover:bg-transparent" />
                ))}
                {segs.map((s, i) => {
                  const f = Math.max(s.from, GRID_FROM);
                  const t = Math.min(s.to, GRID_TO);
                  if (t <= f) return null;
                  const clickable = !!s.contactId || (!!s.block && editable);
                  const layer = s.kind === 'available' ? 'inset-x-0.5' : 'left-2 right-0.5';
                  return (
                    <button key={i} type="button" disabled={!clickable} title={`${s.label} · ${time12(s.from)}–${time12(s.to % 1440 === 0 && s.to ? 1440 : s.to)}`}
                      onClick={() => onSeg(s)} style={{ top: (f - GRID_FROM) * PX_PER_MIN, height: Math.max((t - f) * PX_PER_MIN, 14) }}
                      className={`absolute ${layer} rounded-md border px-1.5 text-left overflow-hidden text-[10px] leading-tight font-semibold ${SEG_STYLE[s.kind]} ${clickable ? 'hover:ring-2 hover:ring-blue-300' : 'cursor-default'} ${s.kind === 'available' ? 'opacity-70' : 'z-10'}`}>
                      <span className="block truncate">{s.label}</span>
                      <span className="block truncate font-normal">{time12(s.from)}–{time12(s.to === 1440 ? 0 : s.to)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
      <p className="px-4 py-2 text-[11px] text-slate-500">Scroll for the early morning and the night. Booked demos are changed from the Demos page; cancelling or moving one frees its slot here.</p>
    </div>
  );
};

const MonthGrid: React.FC<{ a: BaAvailability; days: string[]; onDay: (day: string) => void }> = ({ a, days, onDay }) => {
  const lead = (weekdayOf(days[0]) + 6) % 7;
  const today = todayIn(a.timezone);
  return (
    <div className="p-3">
      <div className="grid grid-cols-7 gap-1 text-[11px] font-bold text-slate-500 mb-1">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <div key={d} className="text-center">{d}</div>)}</div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: lead }, (_, i) => <div key={`x${i}`} />)}
        {days.map(day => {
          const { segs, offDay } = daySegments(a, day);
          const mins = (k: SegKind) => segs.filter(s => s.kind === k).reduce((n, s) => n + (s.to - s.from), 0);
          const demos = segs.filter(s => s.kind === 'booked').length;
          const avail = mins('available');
          const taken = mins('blocked') + mins('break') + mins('meeting');
          return (
            <button key={day} type="button" onClick={() => onDay(day)} aria-label={`${dayTitle(day, { weekday: 'long', day: 'numeric', month: 'long' })}: open the day`}
              className={`min-h-[76px] rounded-lg border p-1.5 text-left text-[10px] hover:ring-2 hover:ring-blue-200 ${offDay ? SEG_STYLE[offDay] : avail ? 'border-slate-200 bg-white' : 'border-slate-100 bg-slate-50 text-slate-400'}`}>
              <span className={`block text-xs font-bold ${day === today ? 'text-blue-700' : ''}`}>{Number(day.slice(8))}</span>
              {offDay ? <span className="block font-semibold">{SEG_LABEL[offDay]}</span> : <>
                {avail > 0 ? <span className="block text-emerald-700 font-semibold">{Math.round(avail / 6) / 10} h open</span> : <span className="block">Not working</span>}
                {demos > 0 && <span className="block text-blue-800 font-semibold">{demos} demo{demos > 1 ? 's' : ''}</span>}
                {taken > 0 && <span className="block text-slate-600">{Math.round(taken / 6) / 10} h blocked</span>}
              </>}
            </button>
          );
        })}
      </div>
    </div>
  );
};

const BlockList: React.FC<{ a: BaAvailability; editable: boolean; onEdit: (b: BaAvailabilityBlock) => void; onRemove: (b: BaAvailabilityBlock) => void }> = ({ a, editable, onEdit, onRemove }) => {
  const fmt = (b: BaAvailabilityBlock) => {
    if (b.recurring) return `Every ${DAY_NAMES[b.weekday ?? 0]}, ${time12(toMin(b.startTime!))}–${time12(toMin(b.endTime!))}${b.validFrom ? ` from ${b.validFrom}` : ''}${b.validUntil ? ` until ${b.validUntil}` : ''}`;
    const s = zoned(b.startsAt!, a.timezone); const e = zoned(b.endsAt!, a.timezone);
    return `${dayTitle(s.day)}, ${time12(s.min)} – ${e.day !== s.day ? `${dayTitle(e.day)}, ` : ''}${time12(e.min)}`;
  };
  return (
    <Card label="Your entries">
      <div className="px-5 pt-5 pb-2"><h2 className="text-base font-extrabold text-slate-900">Your entries in this period</h2>
        <p className="text-xs text-slate-500">Hours "instead of the usual ones" replace your weekly hours on that date; extra hours are added to them. Blocks, breaks and meetings take time away until you release them.</p></div>
      {a.blocks.length === 0 ? <EmptyState title="No extra hours or blocked time in this period." /> : (
        <ul className="divide-y divide-slate-100">
          {a.blocks.map(b => (
            <li key={b.id} className="px-5 py-3 flex flex-wrap items-center gap-3">
              <span className={`px-2 py-0.5 rounded border text-[11px] font-bold ${SEG_STYLE[KIND_SEG[b.kind]]}`}>{b.kind === 'EXTRA' ? 'Extra hours' : b.kind === 'AVAILABLE' ? 'Only these hours' : SEG_LABEL[KIND_SEG[b.kind]]}</span>
              <span className="flex-1 min-w-0 text-sm text-slate-800">{fmt(b)}{b.note && <span className="text-slate-500"> · {b.note}</span>}</span>
              {editable && <>
                <button type="button" className="p-2 rounded-lg hover:bg-slate-100" aria-label="Change this entry" onClick={() => onEdit(b)}><Pencil className="w-4 h-4" /></button>
                {KIND_SEG[b.kind] === 'available'
                  ? <button type="button" className="p-2 rounded-lg hover:bg-rose-50 text-rose-700" aria-label="Remove these hours" onClick={() => onRemove(b)}><Trash2 className="w-4 h-4" /></button>
                  : <button type="button" className="px-2 py-1.5 rounded-lg text-xs font-bold text-blue-700 hover:bg-blue-50" onClick={() => onRemove(b)}>Release</button>}
              </>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
};

type DayRange = { start: string; end: string };
/** A time box cannot show 24:00: midnight at the end of the day is 00:00 there. */
const endBox = (end: string) => (end === '24:00' ? '00:00' : end);
const endOf = (v: string) => (v === '00:00' || v === '23:59' ? '24:00' : v);

const WeeklyHoursDialog: React.FC<{ a: BaAvailability; onClose: () => void; onSaved: () => void }> = ({ a, onClose, onSaved }) => {
  const base = a.defaults ?? BEFORE;
  const [week, setWeek] = useState<Record<number, DayRange[]>>(() => Object.fromEntries(WEEK.map(wd => [wd,
    a.defaultHours ? (base.weekdays.includes(wd) ? [{ start: base.start, end: base.end }] : []) : a.weekly.filter(p => p.weekday === wd).map(({ start, end }) => ({ start, end }))])));
  // what a day held before it was switched off, so switching it on again brings it back
  const kept = useRef<Record<number, DayRange[]>>({});
  const [copy, setCopy] = useState<{ from: number; to: number[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const setDay = (wd: number, rows: DayRange[]) => { setError(null); setWeek(w => ({ ...w, [wd]: rows })); };
  const set = (wd: number, i: number, k: keyof DayRange, v: string) => setDay(wd, week[wd].map((p, j) => (j === i ? { ...p, [k]: v } : p)));
  const toggle = (wd: number, on: boolean) => {
    if (!on) kept.current[wd] = week[wd];
    setDay(wd, on ? (kept.current[wd]?.length ? kept.current[wd] : [{ start: base.start, end: base.end }]) : []);
  };
  /** After the last range, an hour later; null when the day has no room left. */
  const nextRange = (wd: number): DayRange | null => {
    const last = Math.max(0, ...week[wd].map(p => toMin(p.end)));
    const from = last === 0 ? toMin(base.start) : last + 60;
    return from > 1440 - 60 ? null : { start: hm(from), end: from + 120 >= 1440 ? '24:00' : hm(from + 120) };
  };
  const save = async () => {
    const hours = WEEK.flatMap(weekday => [...week[weekday]].sort((x, y) => x.start.localeCompare(y.start)).map(p => ({ weekday, ...p })));
    const clash = WEEK.find(wd => hours.some((p, i) => p.weekday === wd && hours[i + 1]?.weekday === wd && hours[i + 1].start < p.end));
    if (clash !== undefined) { setError(`${DAY_NAMES[clash]}: two time ranges overlap.`); return; }
    const parsed = baWeeklyHoursSchema.safeParse({ hours });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the hours.'); return; }
    setSaving(true); setError(null);
    try { await demoPipelineApi.saveWeeklyHours(parsed.data.hours); onSaved(); }
    catch (e) { setError(errorMessage(e)); setSaving(false); }
  };
  const applyCopy = () => {
    if (!copy) return;
    setError(null);
    setWeek(w => ({ ...w, ...Object.fromEntries(copy.to.map(wd => [wd, w[copy.from].map(p => ({ ...p }))])) }));
    setCopy(null);
  };
  return (
    <Dialog title="Weekly working hours" description="Demos are only offered inside these hours, on any day and at any time you choose. These are also your Meetings working hours." onClose={onClose} wide>
      <div className="space-y-3">
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
          {WEEK.map(wd => {
            const rows = week[wd], room = nextRange(wd);
            return (
              <li key={wd} className="p-3 flex flex-wrap items-start gap-x-4 gap-y-2" data-testid={`day-${wd}`}>
                <label className="w-32 pt-2 inline-flex items-center gap-2 text-sm font-bold text-slate-700">
                  <input type="checkbox" checked={rows.length > 0} onChange={e => toggle(wd, e.target.checked)} aria-label={`${DAY_NAMES[wd]} available`} /> {DAY_NAMES[wd]}
                </label>
                <div className="flex-1 min-w-[15rem] space-y-2">
                  {rows.length === 0 && <p className="pt-2 text-xs text-slate-500">Not available</p>}
                  {rows.map((p, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <input type="time" step={900} aria-label={`${DAY_NAMES[wd]} start${i ? ` ${i + 1}` : ''}`} className={`${tcInput} w-32`} value={p.start} onChange={e => set(wd, i, 'start', e.target.value)} />
                      <span className="text-xs text-slate-500">to</span>
                      <input type="time" step={900} aria-label={`${DAY_NAMES[wd]} end${i ? ` ${i + 1}` : ''}`} className={`${tcInput} w-32`} value={endBox(p.end)} onChange={e => set(wd, i, 'end', endOf(e.target.value))} />
                      {p.end === '24:00' && <span className="text-[11px] text-slate-500">midnight</span>}
                      {rows.length > 1 && <button type="button" className="p-2 rounded-lg hover:bg-rose-50 text-rose-700" aria-label={`Remove ${DAY_NAMES[wd]} time range ${i + 1}`} onClick={() => setDay(wd, rows.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button>}
                    </div>
                  ))}
                  {copy?.from === wd && (
                    <div className="rounded-lg bg-slate-50 border border-slate-200 p-2 space-y-2" role="group" aria-label={`Apply ${DAY_NAMES[wd]} to other days`}>
                      <div className="flex flex-wrap gap-x-3 gap-y-1">
                        {WEEK.filter(d => d !== wd).map(d => (
                          <label key={d} className="inline-flex items-center gap-1.5 text-xs text-slate-700">
                            <input type="checkbox" checked={copy.to.includes(d)} onChange={e => setCopy(c => c && { ...c, to: e.target.checked ? [...c.to, d] : c.to.filter(x => x !== d) })} /> {DAY_NAMES[d]}
                          </label>
                        ))}
                      </div>
                      <div className="flex gap-2">
                        <button type="button" className={tcBtn.primary} disabled={!copy.to.length} onClick={applyCopy}>Apply</button>
                        <button type="button" className={tcBtn.secondary} onClick={() => setCopy(null)}>Not now</button>
                      </div>
                    </div>
                  )}
                </div>
                {rows.length > 0 && (
                  <div className="flex flex-wrap gap-x-3 gap-y-1 pt-2">
                    <button type="button" className="text-xs font-bold text-blue-700 disabled:text-slate-400" disabled={!room} onClick={() => room && setDay(wd, [...rows, room])}>Add Time Range</button>
                    <button type="button" className="text-xs font-bold text-blue-700" onClick={() => setCopy(copy?.from === wd ? null : { from: wd, to: [] })}>Apply to Multiple Days</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {error && <ErrorBanner message={error} />}
        <p className="text-xs text-slate-500">You cannot save hours that leave a booked demo outside them: move or cancel that demo first.</p>
        <div className="flex justify-end gap-2">
          <button type="button" className={tcBtn.secondary} onClick={onClose}>Cancel</button>
          <button type="button" className={tcBtn.primary} disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save hours'}</button>
        </div>
      </div>
    </Dialog>
  );
};

const BlockDialog: React.FC<{ tz: string; today: string; demoMinutes: number[]; block?: BaAvailabilityBlock; day?: string; minute?: number; onClose: () => void; onSaved: (m: string) => void }> = ({ tz, today, block, day, minute, onClose, onSaved }) => {
  const startZ = block?.startsAt ? zoned(block.startsAt, tz) : null;
  const endZ = block?.endsAt ? zoned(block.endsAt, tz) : null;
  const [recurring, setRecurring] = useState(!!block?.recurring);
  const [kind, setKind] = useState<AvailabilityKind>(block?.kind ?? 'BLOCKED');
  const [date, setDate] = useState(startZ?.day ?? day ?? today);
  // several days away at once: one entry per day, so each can be released on its own
  const [lastDate, setLastDate] = useState('');
  const [weekday, setWeekday] = useState(block?.weekday ?? weekdayOf(day ?? today));
  const [start, setStart] = useState(block?.startTime ?? (startZ ? hm(startZ.min) : hm(minute ?? 600)).slice(0, 5));
  const initialLen = block ? (block.recurring ? toMin(block.endTime!) - toMin(block.startTime!) : Math.round((Date.parse(block.endsAt!) - Date.parse(block.startsAt!)) / 60000)) : 60;
  const [duration, setDuration] = useState<string>(DURATIONS.includes(initialLen) ? String(initialLen) : initialLen === 1440 ? 'day' : 'custom');
  const [end, setEnd] = useState(block?.endTime ?? (endZ ? hm(endZ.min) : hm(Math.min((minute ?? 600) + 60, 1439))));
  const [validFrom, setValidFrom] = useState(block?.validFrom ?? '');
  const [validUntil, setValidUntil] = useState(block?.validUntil ?? '');
  const [note, setNote] = useState(block?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const startMin = duration === 'day' ? 0 : toMin(start);
  const endMin = duration === 'day' ? 1440 : duration === 'custom' ? toMin(end) || 1440 : startMin + Number(duration);
  const open = kind === 'AVAILABLE' || kind === 'EXTRA';
  const several = !recurring && !block && !!lastDate && lastDate > date ? daysBetween(date, lastDate) + 1 : 1;
  const save = async () => {
    setError(null);
    if (endMin <= startMin) { setError('The end must be after the start.'); return; }
    if (!recurring && endMin > 1440) { setError('An entry ends on the day it starts. Add the rest on the next day.'); return; }
    if (several > 31) { setError('At most 31 days at once.'); return; }
    if (recurring && open) { setError('Extra hours are set for a date. For every week, change your working hours.'); return; }
    const bodies: BaAvailabilityBlockInput[] = recurring
      ? [{ recurring: true, kind: kind as 'BLOCKED' | 'BREAK' | 'MEETING', weekday, startTime: hm(startMin), endTime: endMin >= 1440 ? '23:59' : hm(endMin), validFrom: validFrom || null, validUntil: validUntil || null, note: note.trim() || undefined }]
      : Array.from({ length: several }, (_, i) => { const d = addDays(date, i); return { recurring: false as const, kind, startsAt: toInstant(d, startMin, tz), endsAt: toInstant(d, endMin, tz), note: note.trim() || undefined }; });
    const bad = bodies.map(b => baAvailabilityBlockSchema.safeParse(b)).find(p => !p.success);
    if (bad && !bad.success) { setError(bad.error.issues[0]?.message ?? 'Check the entry.'); return; }
    setSaving(true);
    let saved = 0;
    try {
      for (const b of bodies) { if (block) await demoPipelineApi.updateBlock(block.id, b); else await demoPipelineApi.addBlock(b); saved++; }
      onSaved(open ? 'Extra hours saved. Demos can now be booked in that time.' : 'Saved. That time is no longer offered for demos.');
    } catch (e) {
      // the days before the refused one are saved: the next try goes on from there
      setError(`${saved ? `${saved} day${saved > 1 ? 's' : ''} saved. ${dayTitle(addDays(date, saved))}: ` : ''}${errorMessage(e)}`);
      if (saved) setDate(addDays(date, saved));
      setSaving(false);
    }
  };

  return (
    <Dialog title={block ? 'Change availability' : 'Add availability or blocked time'} onClose={onClose}>
      <div className="space-y-4">
        <Field label="What is it" htmlFor="avail-kind">
          <select id="avail-kind" className={tcSelect} value={kind} onChange={e => { const k = e.target.value as AvailabilityKind; setKind(k); if (k === 'AVAILABLE' || k === 'EXTRA') setRecurring(false); }}>
            <option value="BLOCKED">Blocked (not available)</option>
            <option value="BREAK">Break</option>
            <option value="MEETING">Meeting</option>
            <option value="EXTRA">Extra hours on a date (added to the usual ones)</option>
            <option value="AVAILABLE">Only these hours on a date (instead of the usual ones)</option>
          </select>
        </Field>
        <div className="flex gap-4 text-sm" role="radiogroup" aria-label="How often">
          <label className="inline-flex items-center gap-2"><input type="radio" checked={!recurring} onChange={() => setRecurring(false)} disabled={!!block} /> One date</label>
          <label className="inline-flex items-center gap-2"><input type="radio" checked={recurring} onChange={() => setRecurring(true)} disabled={!!block || open} /> Every week</label>
        </div>
        {recurring
          ? <Field label="Day" htmlFor="avail-wd"><select id="avail-wd" className={tcSelect} value={weekday} onChange={e => setWeekday(Number(e.target.value))}>{[1, 2, 3, 4, 5, 6, 0].map(d => <option key={d} value={d}>{DAY_NAMES[d]}</option>)}</select></Field>
          : <div className="grid grid-cols-2 gap-3">
              <Field label="Date" htmlFor="avail-date"><input id="avail-date" type="date" className={tcInput} min={block ? undefined : today} value={date} onChange={e => setDate(e.target.value)} /></Field>
              {!block && <Field label="Until date (optional)" htmlFor="avail-last"><input id="avail-last" type="date" className={tcInput} min={date} value={lastDate} onChange={e => setLastDate(e.target.value)} /></Field>}
            </div>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start" htmlFor="avail-start"><input id="avail-start" type="time" step={900} className={tcInput} value={duration === 'day' ? '00:00' : start} disabled={duration === 'day'} onChange={e => setStart(e.target.value)} /></Field>
          <Field label="Length" htmlFor="avail-len">
            <select id="avail-len" className={tcSelect} value={duration} onChange={e => setDuration(e.target.value)}>
              {DURATIONS.map(d => <option key={d} value={d}>{d} minutes</option>)}
              <option value="custom">Until a time…</option>
              <option value="day">The whole day</option>
            </select>
          </Field>
        </div>
        {duration === 'custom' && <Field label="End" htmlFor="avail-end"><input id="avail-end" type="time" step={900} className={tcInput} value={end} onChange={e => setEnd(e.target.value)} /></Field>}
        {recurring && <div className="grid grid-cols-2 gap-3">
          <Field label="From (optional)" htmlFor="avail-vf"><input id="avail-vf" type="date" className={tcInput} value={validFrom} onChange={e => setValidFrom(e.target.value)} /></Field>
          <Field label="Until (optional)" htmlFor="avail-vu"><input id="avail-vu" type="date" className={tcInput} value={validUntil} onChange={e => setValidUntil(e.target.value)} /></Field>
        </div>}
        <Field label="Note (optional)" htmlFor="avail-note"><input id="avail-note" className={tcInput} maxLength={300} value={note} onChange={e => setNote(e.target.value)} /></Field>
        <p className="text-xs text-slate-500 inline-flex items-start gap-1"><CalendarClock className="w-4 h-4 shrink-0" aria-hidden="true" /> {time12(startMin)} – {time12(endMin % 1440)}{several > 1 ? `, ${several} days` : ''} ({tz}). Time that already holds a booked demo cannot be blocked.</p>
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={tcBtn.secondary} onClick={onClose}>Cancel</button>
          <button type="button" className={tcBtn.primary} disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </Dialog>
  );
};
