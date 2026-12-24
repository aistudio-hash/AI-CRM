import React, { useState } from 'react';
import type { PartnerRequest, PartnerRequestPage, PartnerRequestStatus } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { recruiterApi } from '../../lib/api/recruiter';
import { PageTitle } from '../layout/shell';
import { btn, Card, ErrorBanner, Spinner, inputCls } from '../team-member/pipeline/shared';
import { Empty, fmtDate, useLoad } from './ui';

const STATUS: { key: PartnerRequestStatus; label: string }[] = [
  { key: 'NEW', label: 'New' }, { key: 'CALLED', label: 'Called' }, { key: 'AGREED', label: 'Agreed' }, { key: 'CLOSED', label: 'Not going ahead' }
];
const WHO: Record<NonNullable<PartnerRequest['who']>, string> = {
  AGENCY: 'Agency or freelancer', BUSINESS_OWNER: 'Shop or business owner', NETWORK: 'Knows many businesses', OTHER: 'Something else'
};
const WAY: Record<NonNullable<PartnerRequest['way']>, string> = { REFER: 'Refer businesses', SELL_SETUP: 'Sell and set up', NOT_SURE: 'Not sure yet' };

/** One request: who they are, a number to tap, and what happened when HR called. */
const RequestCard: React.FC<{ r: PartnerRequest; onSaved: () => void }> = ({ r, onSaved }) => {
  const [status, setStatus] = useState<PartnerRequestStatus>(r.status);
  const [note, setNote] = useState(r.note);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = status !== r.status || note.trim() !== r.note;
  const save = async () => {
    setBusy(true);
    setError(null);
    try { await recruiterApi.updatePartnerRequest(r.id, status, note.trim()); onSaved(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-bold text-slate-900">{r.name}</p>
          <p className="text-xs text-slate-600">{r.city || 'City not given'}</p>
        </div>
        <span className="text-[11px] text-slate-500">Asked {fmtDate(r.createdAt)}</span>
      </div>
      <dl className="grid grid-cols-[90px_1fr] gap-x-2 gap-y-1 text-xs text-slate-700">
        <dt className="font-semibold text-slate-500">Mobile</dt><dd><a className="font-semibold text-indigo-700 underline" href={`tel:+91${r.mobile}`}>+91 {r.mobile}</a></dd>
        <dt className="font-semibold text-slate-500">E-mail</dt><dd className="break-all">{r.email ? <a className="text-indigo-700 underline" href={`mailto:${r.email}`}>{r.email}</a> : 'Not given'}</dd>
        <dt className="font-semibold text-slate-500">Who</dt><dd>{r.who ? WHO[r.who] : 'Not chosen'}</dd>
        <dt className="font-semibold text-slate-500">Wants to</dt><dd>{r.way ? WAY[r.way] : 'Not chosen'}</dd>
      </dl>
      <div className="grid gap-2 sm:grid-cols-[170px_1fr]">
        <label className="text-xs font-semibold text-slate-600">Status
          <select className={`${inputCls} mt-1`} value={status} disabled={busy} onChange={e => setStatus(e.target.value as PartnerRequestStatus)}>
            {STATUS.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">Note
          <textarea className={`${inputCls} mt-1`} rows={2} maxLength={2000} value={note} disabled={busy} onChange={e => setNote(e.target.value)} placeholder="What was said on the call" />
        </label>
      </div>
      {status !== r.status && status !== 'NEW' && r.email && <p className="text-xs text-slate-600">Saving e-mails the partner about this status. Your note is not sent.</p>}
      {error && <ErrorBanner message={error} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-slate-500">{r.handledAt ? `Last changed ${fmtDate(r.handledAt)}${r.handledBy ? ` by ${r.handledBy}` : ''}` : 'Nobody has called yet'}</span>
        <button type="button" className={btn.primary} disabled={!changed || busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </Card>
  );
};

/** People who asked on the careers website to work with Amuwa as a business partner. HR Assistants, the HR head and the Super Admin (the database checks). */
export const PartnerRequests: React.FC = () => {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<PartnerRequestStatus | ''>('');
  const { data, error, loading, reload } = useLoad<PartnerRequestPage>(() => recruiterApi.partnerRequests(search, page, status), [search, page, status]);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 20));
  const all = data ? STATUS.reduce((n, s) => n + data.counts[s.key], 0) : 0;
  return (
    <div className="space-y-4">
      <PageTitle title="Partner Requests" subtitle="People who asked on the careers website to work with Amuwa as a business partner. Call them, then record what happened." />
      <form className="flex flex-wrap gap-2" role="search" onSubmit={e => { e.preventDefault(); setPage(1); setSearch(q.trim()); }}>
        <label htmlFor="pr-search" className="sr-only">Search partner requests</label>
        <input id="pr-search" className={`${inputCls} max-w-md`} value={q} maxLength={100} onChange={e => setQ(e.target.value)} placeholder="Search by name, mobile, city or e-mail" />
        <button type="submit" className={btn.primary}>Search</button>
        {search && <button type="button" className={btn.secondary} onClick={() => { setQ(''); setSearch(''); setPage(1); }}>Clear</button>}
      </form>
      {data && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by status">
          {[{ key: '' as const, label: 'All' }, ...STATUS].map(s => (
            <button key={s.key || 'ALL'} type="button" aria-pressed={status === s.key} data-status={s.key || 'ALL'}
              className={`${status === s.key ? btn.primary : btn.secondary} !px-3 !py-1 text-xs`} onClick={() => { setStatus(s.key); setPage(1); }}>
              {s.label} ({s.key ? data.counts[s.key] : all})
            </button>
          ))}
        </div>
      )}
      {error && <ErrorBanner message={error} onRetry={reload} />}
      {loading && !data ? <Spinner /> : !data ? null : data.items.length === 0 ? (
        <Empty title={search || status ? 'No partner request matches' : 'No partner requests yet'} hint={search || status ? 'Try another status or search.' : 'They appear here when somebody sends the form on the careers website’s Partner page.'} />
      ) : (
        <>
          <ul className="grid gap-3 lg:grid-cols-2">{data.items.map(r => <li key={`${r.id}-${r.status}-${r.handledAt ?? ''}`}><RequestCard r={r} onSaved={reload} /></li>)}</ul>
          {pages > 1 && (
            <div className="flex items-center justify-center gap-2">
              <button type="button" className={btn.secondary} disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>
              <span className="text-xs text-slate-600">Page {page} of {pages}</span>
              <button type="button" className={btn.secondary} disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
