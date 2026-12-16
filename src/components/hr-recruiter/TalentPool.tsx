import React, { useState } from 'react';
import type { RecruiterTalentPool, TalentKind, TalentPoolMember } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { recruiterApi } from '../../lib/api/recruiter';
import { PageTitle } from '../layout/shell';
import { btn, Card, ErrorBanner, Spinner, inputCls } from '../team-member/pipeline/shared';
import { Empty, fmtDate, useLoad } from './ui';

const JOB_TYPE: Record<TalentPoolMember['jobType'], string> = { FULL_TIME: 'Full time', INTERNSHIP: 'Internship', ANY: 'Full time or internship' };
/** the kinds of work a candidate can choose, in the order of the filter buttons */
const KINDS: { key: TalentKind; label: string }[] = [
  { key: 'SALES', label: 'Sales' }, { key: 'MARKETING', label: 'Marketing' }, { key: 'TECH', label: 'Tech' }, { key: 'SUPPORT', label: 'Support' },
  { key: 'DESIGN', label: 'Design' }, { key: 'ACCOUNTS', label: 'Accounts and admin' }, { key: 'HR', label: 'HR and recruitment' }, { key: 'OTHER', label: 'Other' }
];
const KIND_LABEL = Object.fromEntries(KINDS.map(k => [k.key, k.label])) as Record<TalentKind, string>;

/**
 * Talent pool: candidates who found no suitable role and asked to be e-mailed when one opens. Every HR staff member sees it (the database checks).
 * Contact details are on the candidate's own page, not in this list. Hobbies are shown for context only; they are never used for matching.
 */
export const TalentPool: React.FC = () => {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const { data, error, loading, reload } = useLoad<RecruiterTalentPool>(() => recruiterApi.talentPool(search, page, kind), [search, page, kind]);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 20));
  const openResume = async (fileId: string) => {
    setActionError(null);
    try { window.open((await recruiterApi.talentResumeUrl(fileId)).url, '_blank', 'noopener,noreferrer'); } catch (e) { setActionError(errorMessage(e)); }
  };
  return (
    <div className="space-y-4">
      <PageTitle title="Talent Pool" subtitle="Candidates who asked to hear about new roles. They get an e-mail when a published role matches their skills or interests (at most 3 a week)." />
      <form className="flex flex-wrap gap-2" role="search" onSubmit={e => { e.preventDefault(); setPage(1); setSearch(q.trim()); }}>
        <label htmlFor="tp-search" className="sr-only">Search the talent pool</label>
        <input id="tp-search" className={`${inputCls} max-w-md`} value={q} maxLength={100} onChange={e => setQ(e.target.value)} placeholder="Search by skill, education, city, interest or hobby" />
        <button type="submit" className={btn.primary}>Search</button>
        {search && <button type="button" className={btn.secondary} onClick={() => { setQ(''); setSearch(''); setPage(1); }}>Clear</button>}
      </form>
      {data?.kindCounts && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by kind of work" data-testid="talent-kinds">
          {[{ key: '', label: 'All' }, ...KINDS, { key: 'NONE', label: 'Not chosen' }].map(k => (
            <button key={k.key || 'ALL'} type="button" aria-pressed={kind === k.key} data-kind={k.key || 'ALL'}
              className={`${kind === k.key ? btn.primary : btn.secondary} !px-3 !py-1 text-xs`}
              onClick={() => { setKind(k.key); setPage(1); }}>
              {k.label}{k.key ? ` (${data.kindCounts?.[k.key as TalentKind | 'NONE'] ?? 0})` : ''}
            </button>
          ))}
        </div>
      )}
      {(error || actionError) && <ErrorBanner message={(error ?? actionError)!} onRetry={error ? reload : undefined} />}
      {loading && !data ? <Spinner /> : !data || data.items.length === 0 ? (
        <Empty title={search ? 'Nobody in the pool matches that search' : kind ? 'Nobody in the pool chose that kind of work' : 'The talent pool is empty'} hint={kind ? 'Try another kind of work, or choose All.' : 'Candidates join from the careers site when no current role suits them.'} />
      ) : (
        <>
          <p className="text-xs text-slate-600" data-testid="talent-total">{data.total} {data.total === 1 ? 'candidate' : 'candidates'} in the pool{search ? ` matching “${search}”` : ''}</p>
          <ul className="grid gap-3 md:grid-cols-2">{data.items.map(m => (
            <li key={m.id}><Card className="space-y-2 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><p className="text-sm font-bold text-slate-900">{m.name || 'Name not given'}</p><p className="text-[11px] text-slate-500">{[m.city, JOB_TYPE[m.jobType]].filter(Boolean).join(' · ')}</p></div>
                <span className="text-[11px] text-slate-500">Joined {fmtDate(m.joinedAt)}</span>
              </div>
              <dl className="grid grid-cols-[110px_1fr] gap-x-2 gap-y-1 text-xs text-slate-700">
                {m.kinds !== undefined && <><dt className="font-semibold text-slate-500">Kind of work</dt><dd data-testid="talent-member-kinds">{m.kinds.length ? m.kinds.map(k => KIND_LABEL[k] ?? k).join(', ') : 'Not chosen'}</dd></>}
                {m.education && <><dt className="font-semibold text-slate-500">Education</dt><dd>{m.education}</dd></>}
                {m.experience && <><dt className="font-semibold text-slate-500">Experience</dt><dd>{m.experience}</dd></>}
                {m.skills && <><dt className="font-semibold text-slate-500">Skills</dt><dd>{m.skills}</dd></>}
                {m.interests && <><dt className="font-semibold text-slate-500">Interests</dt><dd>{m.interests}</dd></>}
                {m.hobbies && <><dt className="font-semibold text-slate-500">Hobbies</dt><dd>{m.hobbies}</dd></>}
              </dl>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">{m.alerts} new-role {m.alerts === 1 ? 'e-mail' : 'e-mails'} sent</span>
                {m.resumeId ? <button type="button" className={btn.secondary} onClick={() => void openResume(m.resumeId!)}>Open resume</button> : <span className="text-[11px] text-slate-500">No resume yet</span>}
              </div>
            </Card></li>
          ))}</ul>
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
