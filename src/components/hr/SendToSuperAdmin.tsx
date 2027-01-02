import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Send } from 'lucide-react';
import type { HrMdReport, HrMdReportAccess } from '../../../shared/hrMdReports';
import { HR_MD_REPORT_MAX_BYTES } from '../../../shared/hrMdReports';
import { hrMdReportsApi } from '../../lib/api/hrMdReports';
import { errorMessage } from '../../lib/api/client';
import { toast } from '../../lib/feedback/feedbackStore';
import { uploadToTicket } from '../../lib/uploadToTicket';
import { Dialog, ErrorBanner } from '../team-member/pipeline/shared';
import { ghostBtn, primaryBtn } from '../tasks/head/headParts';
import { deadlineStatus, indiaDay } from '../ai-studio/reportTasks';
import { dateText, dateTimeText } from '../ai-studio/ui';
import { buildHrReportPdf, type HrReportPdfInput } from './aiStudioReportPdf';

/**
 * "Send to Super Admin" under Daily Reports – AI Studio: the reports of the current date range and filters become one PDF, grouped by team and then
 * employee, and go through HR's existing reports to the Super Admin (20270719000100). So only the HR member named there may send, the database checks
 * it, and the Super Admin opens it under "HR Reviews of AI Studio". Nothing new is stored.
 */
const ordered = (list: HrReportPdfInput[]) => [...list].sort((a, b) => a.team.localeCompare(b.team) || a.name.localeCompare(b.name) || a.reportDate.localeCompare(b.reportDate));

/** A short fingerprint of exactly what is being sent (FNV-1a): the same reports with the same reviews are not sent twice; a new review makes it new. */
export const sendRef = (list: HrReportPdfInput[]): string => {
  let h = 0x811c9dc5;
  for (const c of JSON.stringify(ordered(list))) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return `AIS-${h.toString(16).padStart(8, '0')}`;
};

/** The first page: which teams and employees are in the file. */
export const summaryOf = (list: HrReportPdfInput[]): { team: string; people: { name: string; dates: string[] }[] }[] => {
  const teams = new Map<string, Map<string, string[]>>();
  for (const r of ordered(list)) {
    const people = teams.get(r.team) ?? new Map<string, string[]>();
    teams.set(r.team, people.set(r.name, [...(people.get(r.name) ?? []), r.reportDate]));
  }
  return [...teams].map(([team, people]) => ({ team, people: [...people].map(([name, dates]) => ({ name, dates })) }));
};

export const SendToSuperAdmin: React.FC<{ reports: HrReportPdfInput[]; from: string; to: string; disabled?: boolean }> = ({ reports, from, to, disabled }) => {
  const [access, setAccess] = useState<HrMdReportAccess | null>(null);
  const [sent, setSent] = useState<HrMdReport[]>([]);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const sending = useRef(false);
  const ref = useMemo(() => sendRef(reports), [reports]);
  const already = reports.length ? sent.find(r => r.note?.includes(ref)) : undefined;

  useEffect(() => {
    let live = true;
    hrMdReportsApi.access().then(async a => {
      const list = a.canSend ? await hrMdReportsApi.list(1) : null;
      if (live) { setAccess(a); setSent(list?.rows ?? []); }
    }).catch(e => { if (live) setProblem(errorMessage(e)); });
    return () => { live = false; };
  }, []);

  const range = from === to ? dateText(from) : `${dateText(from)} to ${dateText(to)}`;
  const send = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true); setProblem('');
    let pending: string | null = null;
    try {
      // looked up again at the moment of sending: it may have gone from another tab
      const latest = (await hrMdReportsApi.list(1)).rows;
      const twice = latest.find(r => r.note?.includes(ref));
      if (twice) { setSent(latest); setPreview(false); return; }
      const groups = summaryOf(reports);
      const title = `AI Studio daily reports: ${range}`;
      const bytes = await buildHrReportPdf(ordered(reports), {
        title,
        lines: groups.flatMap(g => [g.team, ...g.people.map(p => `    ${p.name}: ${p.dates.map(dateText).join(', ')}`), ''])
      });
      if (bytes.byteLength > HR_MD_REPORT_MAX_BYTES) throw new Error('These reports make a file over 10 MB. Choose a shorter date range.');
      const file = new File([bytes as BlobPart], `AI-Studio-Daily-Reports-${from}-to-${to}.pdf`, { type: 'application/pdf' });
      const people = groups.reduce((n, g) => n + g.people.length, 0);
      const note = `${reports.length} report(s) from ${people} employee(s). Teams: ${groups.map(g => g.team).join(', ')}`.slice(0, 1900);
      const ticket = await hrMdReportsApi.beginUpload({ title, note: `${note}. Ref ${ref}`, fileName: file.name, mimeType: 'application/pdf', sizeBytes: file.size });
      pending = ticket.attachment.id;
      await uploadToTicket(ticket, file, 'application/pdf');
      const done = await hrMdReportsApi.completeUpload(pending);
      pending = null;
      setSent([done, ...latest]);
      setPreview(false);
      toast.success('The reports were sent to the Super Admin.');
    } catch (e) {
      setProblem(errorMessage(e));
      if (pending) void hrMdReportsApi.abortUpload(pending).catch(() => undefined);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-start gap-2 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between" data-testid="send-to-super-admin">
      <div className="text-sm text-slate-600" role="status">
        {already
          ? <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />Sent to Super Admin on {dateTimeText(already.sentAt)} · {already.seenAt ? 'Seen' : 'Not seen yet'}</span>
          : access && !access.canSend ? 'Only the HR member named for reports to the Super Admin can send these.'
          : `${reports.length} report${reports.length === 1 ? '' : 's'} in this selection.`}
        {problem && !preview && <div className="mt-2"><ErrorBanner message={problem} /></div>}
      </div>
      <button type="button" className={primaryBtn} disabled={disabled || !access?.canSend || !reports.length || !!already} onClick={() => { setProblem(''); setPreview(true); }}>
        <Send className="h-4 w-4" aria-hidden="true" />Send to Super Admin
      </button>
      {preview && (
        <Dialog size="xl" persistent title="Preview before sending" description={`${reports.length} report${reports.length === 1 ? '' : 's'} · ${range}`} onClose={() => { if (!busy) setPreview(false); }}>
          <div className="space-y-4" data-testid="send-preview">
            <ul className="max-h-[55vh] space-y-3 overflow-y-auto">
              {ordered(reports).map((r, i) => (
                <li key={`${r.name}-${r.reportDate}-${i}`} className="space-y-1.5 rounded-xl border border-slate-200 p-3">
                  <p className="text-sm font-bold text-slate-900">{r.name} <span className="font-normal text-slate-500">· {r.team} · {dateText(r.reportDate)}</span></p>
                  <p className="text-xs text-slate-600">{r.tasks.length
                    ? r.tasks.map(t => `${t.title} (${t.dueDate ? `deadline ${dateText(t.dueDate)}, ${deadlineStatus(t, indiaDay(r.submittedAt ?? `${r.reportDate}T12:00:00Z`)).toLowerCase()}` : 'no deadline'})`).join('; ')
                    : 'No assigned task'}</p>
                  {([['Work Completed', r.workCompleted], ['Work Pending', r.pendingWork], ['Progress Update', r.progressUpdate], ['Additional Note', r.remarks], ['HR review', r.reviews?.map(v => `${v.note} (${v.reviewerName})`).join('\n')]] as const)
                    .filter(([, v]) => v?.trim()).map(([k, v]) => <div key={k}><p className="text-xs font-semibold text-slate-500">{k}</p><p className="whitespace-pre-wrap break-words text-sm text-slate-800">{v}</p></div>)}
                </li>
              ))}
            </ul>
            {problem && <ErrorBanner message={problem} />}
            <div className="flex justify-end gap-2">
              <button type="button" className={ghostBtn} disabled={busy} onClick={() => setPreview(false)}>Cancel</button>
              <button type="button" className={primaryBtn} disabled={busy} onClick={() => void send()} data-testid="confirm-send">{busy ? 'Sending…' : 'Send'}</button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
};
