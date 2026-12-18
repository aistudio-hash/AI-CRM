import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, Download, Eye, FileText, Loader2, Pencil, RefreshCw, Search, ShieldCheck, TrendingUp } from 'lucide-react';
import { hrDocumentsApi } from '../../../lib/api/endpoints';
import { ApiError } from '../../../lib/api/client';
import { Employee } from '../../../types/amuwaHq';
import type { HrDocIncrementFields, HrDocIncrementStored, HrDocPrefill, HrDocRequest, HrDocument } from '../../../../shared/contracts';
import {
  computeIncrement, DEFAULT_INCREMENT_CONTENT, INCREMENT_PLACEHOLDER_HELP, INCREMENT_PLACEHOLDERS, INCREMENT_REMARKS_MAX, salaryOnRecord, type HrIncrementContent
} from '../../../../shared/hrIncrement';
import { indianGrouping } from '../../../../shared/offerTemplates';
import { hrIncrementFieldsSchema } from '../../../../shared/validation';

/**
 * HR > Letter Automation > Increment Letter. Search and pick an employee, check the details the HR record gives (name, ID, department, designation, current
 * monthly salary), enter the increment, preview the letter, edit its wording if needed, generate it (stored in the employee's letter history) and download
 * the PDF. The server re-reads the employee from the HR record and computes the revised salary again: the browser's name, ID and totals are never used.
 * Generating a letter changes no payroll or salary record.
 */
interface Props { employees: Employee[]; onSuccessToast?: (msg: string) => void }

const employeeKeyOf = (e: Employee) => e.profileId ?? `HR:${e.id}`;
const errText = (e: unknown, fallback: string) => (e instanceof ApiError || e instanceof Error ? e.message : fallback);
const inputCls = 'w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 focus:outline-blue-500 disabled:bg-slate-100 disabled:text-slate-500';
const labelCls = 'block text-slate-700 font-bold mb-1';
const fmt = (iso: string | null | undefined) => (iso ? iso.split('-').reverse().join('-') : '–');
const rupees = (n: number) => `₹${indianGrouping(n)}`;
/** "18000", "18,000", "₹18,000/-" typed by HR -> 18000 (whole rupees), or null */
const amountOf = (raw: string): number | null => {
  const v = raw.trim().replace(/^₹\s*/, '').replace(/,/g, '').replace(/\/-$/, '');
  return /^\d{1,10}$/.test(v) ? Number(v) : null;
};
const DOC_LABEL: Record<string, string> = { NDA: 'NDA', OFFER: 'Offer Letter', EXPERIENCE: 'Experience Letter', INCREMENT: 'Increment Letter' };

function pdfUrl(base64: string): string {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
}

/** A searchable employee list: type part of a name, designation or department; arrow keys and Enter work. */
const EmployeePicker: React.FC<{ employees: Employee[]; value: string; onChange: (key: string) => void }> = ({ employees, value, onChange }) => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const selected = employees.find(e => employeeKeyOf(e) === value);
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return [...employees].sort((a, b) => a.name.localeCompare(b.name))
      .filter(e => words.every(w => [e.name, e.designation, e.departmentName ?? '', e.email].join(' ').toLowerCase().includes(w)))
      .slice(0, 100);
  }, [employees, q]);
  useEffect(() => {
    if (!open) return;
    const close = (ev: MouseEvent) => { if (!box.current?.contains(ev.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const pick = (e: Employee) => { onChange(employeeKeyOf(e)); setOpen(false); setQ(''); };
  return (
    <div ref={box} className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
      <input id="incr-employee" role="combobox" aria-expanded={open} aria-controls="incr-employee-list" aria-autocomplete="list" autoComplete="off"
        className={`${inputCls} pl-9 pr-8`} placeholder="Search and choose an employee…"
        value={open ? q : selected ? `${selected.name}${selected.designation ? ` — ${selected.designation}` : ''}` : ''}
        onFocus={() => { setOpen(true); setActive(0); }}
        onChange={e => { setQ(e.target.value); setOpen(true); setActive(0); }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive(a => Math.min(a + 1, shown.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter' && open && shown[active]) { e.preventDefault(); pick(shown[active]); }
          else if (e.key === 'Escape') setOpen(false);
        }} />
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
      {open && (
        <ul id="incr-employee-list" role="listbox" aria-label="Employees" className="absolute z-20 mt-1 w-full max-h-64 overflow-auto rounded-xl border border-slate-200 bg-white shadow-lg font-sans">
          {shown.length === 0 && <li className="px-3 py-2 text-[11px] text-slate-500">{employees.length === 0 ? 'No employees are loaded yet.' : 'No employee matches.'}</li>}
          {shown.map((e, i) => (
            <li key={employeeKeyOf(e)} role="option" aria-selected={employeeKeyOf(e) === value} onMouseDown={ev => { ev.preventDefault(); pick(e); }} onMouseEnter={() => setActive(i)}
              className={`px-3 py-2 text-xs cursor-pointer ${i === active ? 'bg-blue-50' : ''}`}>
              <span className="font-bold text-slate-800">{e.name}</span>
              <span className="text-slate-500"> · {e.designation || 'no designation'}{e.departmentName ? ` · ${e.departmentName}` : ''}{e.status === 'Left' ? ' · Left' : ''}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

/** The wording as text: one paragraph per blank-line-separated block. */
const toText = (l: string[]) => l.join('\n\n');
const toList = (t: string) => t.split(/\n\s*\n/).map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);

export const IncrementLetterWorkspace: React.FC<Props> = ({ employees, onSuccessToast }) => {
  const [employeeKey, setEmployeeKey] = useState('');
  const [prefill, setPrefill] = useState<HrDocPrefill | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [letterDate, setLetterDate] = useState('');
  const [effectiveDate, setEffectiveDate] = useState('');
  const [previous, setPrevious] = useState('');
  const [amount, setAmount] = useState('');
  const [remarks, setRemarks] = useState('');
  const [content, setContent] = useState<HrIncrementContent>(DEFAULT_INCREMENT_CONTENT);
  const [editing, setEditing] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [generated, setGenerated] = useState<{ sig: string; doc: HrDocument } | null>(null);
  const [history, setHistory] = useState<HrDocument[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const prefillSeq = useRef(0);
  const previewSeq = useRef(0);
  const frame = useRef<HTMLDivElement>(null);

  // ---- the HR record of the chosen employee
  useEffect(() => {
    setGenerated(null); setSaveError(null); setPrefill(null); setLoadError(null);
    setEffectiveDate(''); setAmount(''); setRemarks(''); setPrevious(''); setContent(DEFAULT_INCREMENT_CONTENT); setEditing(false);
    if (!employeeKey) return;
    const mine = ++prefillSeq.current;
    setLoading(true);
    hrDocumentsApi.prefill(employeeKey, 'INCREMENT').then(
      p => {
        if (mine !== prefillSeq.current) return;
        setPrefill(p);
        setLetterDate(p.today);
        const onRecord = salaryOnRecord(p.employee.monthlySalary);
        setPrevious(onRecord === null ? '' : String(onRecord));
      },
      e => { if (mine === prefillSeq.current) setLoadError(errText(e, 'Could not read the employee record.')); }
    ).finally(() => { if (mine === prefillSeq.current) setLoading(false); });
  }, [employeeKey]);

  const loadHistory = useCallback(() => {
    setHistoryError(null);
    return hrDocumentsApi.list({ employeeKey: employeeKey || undefined, type: employeeKey ? undefined : 'INCREMENT' }).then(setHistory, e => { setHistory([]); setHistoryError(errText(e, 'Could not load the letter history.')); });
  }, [employeeKey]);
  useEffect(() => { void loadHistory(); }, [loadHistory]);

  const emp = prefill?.employee;
  const recordSalary = emp ? salaryOnRecord(emp.monthlySalary) : null;
  const prevN = amountOf(previous);
  const incN = amountOf(amount);
  const calc = prevN !== null && incN !== null ? computeIncrement(prevN, incN) : null;
  const edited = JSON.stringify(content) !== JSON.stringify(DEFAULT_INCREMENT_CONTENT);

  // ---- what would be sent, and what is wrong with it (the same rules as the server)
  const request = useMemo<{ body: HrDocRequest | null; problem: string | null }>(() => {
    if (!prefill?.ready || !emp) return { body: null, problem: null };
    if (prevN === null) return { body: null, problem: previous.trim() ? 'Enter the previous monthly salary in whole rupees (for example 18000).' : 'Enter the previous monthly salary: the HR record has none.' };
    if (incN === null) return { body: null, problem: amount.trim() ? 'Enter the increment amount in whole rupees (for example 2000).' : 'Enter the increment amount.' };
    if (!effectiveDate) return { body: null, problem: 'Choose the increment effective date.' };
    if (emp.joiningDate && effectiveDate < emp.joiningDate) return { body: null, problem: 'The effective date is before the joining date on record.' };
    const fields: HrDocIncrementFields = {
      letterDate, incrementEffectiveDate: effectiveDate, previousMonthlySalary: prevN, incrementAmount: incN, ...(remarks.trim() ? { remarks } : {}), ...(edited ? { content } : {})
    };
    const r = hrIncrementFieldsSchema.safeParse(fields);
    return r.success ? { body: { type: 'INCREMENT', employeeKey, fields: r.data }, problem: null } : { body: null, problem: r.error.issues[0]?.message ?? 'Check the details.' };
  }, [prefill, emp, prevN, incN, previous, amount, effectiveDate, letterDate, remarks, edited, content, employeeKey]);

  // ---- the preview: the server's own PDF, redrawn shortly after the last edit (or at once with "Preview Letter")
  useEffect(() => {
    setPreviewError(null);
    if (!request.body) { setPreviewUrl(old => { if (old) URL.revokeObjectURL(old); return null; }); return; }
    const mine = ++previewSeq.current;
    const timer = setTimeout(() => {
      setPreviewing(true);
      hrDocumentsApi.preview(request.body!).then(
        p => { if (mine !== previewSeq.current) return; setPreviewUrl(old => { if (old) URL.revokeObjectURL(old); return pdfUrl(p.pdfBase64); }); },
        e => { if (mine === previewSeq.current) setPreviewError(errText(e, 'The preview could not be made.')); }
      ).finally(() => { if (mine === previewSeq.current) setPreviewing(false); });
    }, refresh ? 0 : 700);
    return () => clearTimeout(timer);
  }, [request.body, refresh]);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  const download = async (id: string) => {
    setDownloading(id);
    try {
      const d = await hrDocumentsApi.download(id);
      const a = document.createElement('a');
      a.href = d.url; a.download = d.fileName; a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
    } catch (e) {
      setSaveError(errText(e, 'The document could not be downloaded.'));
    } finally {
      setDownloading(null);
    }
  };

  const sig = request.body ? JSON.stringify(request.body) : null;
  const current = generated && generated.sig === sig ? generated.doc : null;

  /** Generate Letter: the server draws the PDF and stores it in the employee's letter history. */
  const generate = async (): Promise<HrDocument | null> => {
    if (!request.body || !sig || saving) return null;
    setSaving(true); setSaveError(null);
    try {
      const d = await hrDocumentsApi.generate(request.body);
      setGenerated({ sig, doc: d });
      onSuccessToast?.(`✅ Increment Letter for ${d.employeeName} generated and saved to their letter history.`);
      await loadHistory();
      return d;
    } catch (e) {
      setSaveError(errText(e, 'The letter could not be generated. Please try again.'));
      return null;
    } finally {
      setSaving(false);
    }
  };
  /** Download PDF: the stored file of the current values; a letter not yet generated (or edited since) is generated and saved first. */
  const downloadCurrent = async () => {
    const d = current ?? (await generate());
    if (d) await download(d.id);
  };

  const storedOf = (d: HrDocument) => d.fields as unknown as Partial<HrDocIncrementStored>;
  const setPara = (key: 'paragraphs' | 'closing', text: string) => setContent({ ...content, [key]: toList(text) });

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start font-sans" data-testid="hr-increment-workspace">
      {/* ======================= form ======================= */}
      <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200/90 shadow-sm p-5 sm:p-6 space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2"><TrendingUp className="w-4 h-4 text-amber-600" /> <span>Generate Increment Letter</span></h3>
          <span className="text-[11px] font-mono text-slate-400">Company letterhead</span>
        </div>

        <div className="space-y-4 text-xs font-mono">
          <div>
            <label htmlFor="incr-employee" className={labelCls}>Employee Name *</label>
            <EmployeePicker employees={employees} value={employeeKey} onChange={setEmployeeKey} />
          </div>

          {loading && <div className="flex items-center gap-2 text-slate-500"><Loader2 className="w-4 h-4 animate-spin" /> Reading the HR record…</div>}
          {loadError && <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-sans text-[11px] flex gap-2"><AlertTriangle className="w-4 h-4 shrink-0" /> {loadError}</div>}

          {emp && (
            <>
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 grid grid-cols-2 gap-x-4 gap-y-1.5" aria-label="From the HR record">
                <div className="col-span-2 text-[10px] uppercase tracking-wider text-slate-400 font-bold">From the HR record (read only)</div>
                <div><span className="text-slate-400">Employee Name</span><div className="font-bold text-slate-800">{emp.name}</div></div>
                <div><span className="text-slate-400">Employee ID</span><div className="font-bold text-slate-800">{emp.code}</div></div>
                <div><span className="text-slate-400">Department</span><div className="font-bold text-slate-800">{emp.department || '–'}</div></div>
                <div><span className="text-slate-400">Designation</span><div className="font-bold text-slate-800">{emp.designation || '–'}</div></div>
                <div><span className="text-slate-400">Date of joining</span><div className="font-bold text-slate-800">{fmt(emp.joiningDate)}</div></div>
                <div><span className="text-slate-400">Monthly salary on record</span><div className="font-bold text-slate-800">{recordSalary === null ? 'Not available' : rupees(recordSalary)}</div></div>
              </div>

              {prefill && prefill.problems.length > 0 && (
                <div role="alert" className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 font-sans text-[11px] space-y-1">
                  <div className="font-bold flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" /> This letter cannot be made yet</div>
                  <ul className="list-disc pl-5">{prefill.problems.map(p => <li key={p.code}>{p.message}</li>)}</ul>
                </div>
              )}
              {prefill?.ready && !emp.designation && (
                <div role="alert" className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 font-sans text-[11px]">The HR record has no designation. Add it to the employee's record first.</div>
              )}

              {prefill?.ready && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="incr-letter-date" className={labelCls}>Letter Date *</label>
                      <input id="incr-letter-date" type="date" className={inputCls} value={letterDate} onChange={e => setLetterDate(e.target.value)} />
                    </div>
                    <div>
                      <label htmlFor="incr-effective" className={labelCls}>Increment Effective Date *</label>
                      <input id="incr-effective" type="date" className={inputCls} min={emp.joiningDate ?? undefined} value={effectiveDate} onChange={e => setEffectiveDate(e.target.value)} />
                    </div>
                    <div>
                      <label htmlFor="incr-prev" className={labelCls}>Previous Monthly Salary (₹) *</label>
                      <input id="incr-prev" inputMode="numeric" className={inputCls} value={previous} placeholder="e.g. 18000" onChange={e => setPrevious(e.target.value)} />
                      {recordSalary === null
                        ? <p className="mt-1 text-[11px] text-amber-700 font-sans">No salary on the HR record: enter it.</p>
                        : prevN !== null && prevN !== recordSalary && <p className="mt-1 text-[11px] text-amber-700 font-sans">Differs from the HR record ({rupees(recordSalary)}).</p>}
                    </div>
                    <div>
                      <label htmlFor="incr-amount" className={labelCls}>Increment Amount (₹) *</label>
                      <input id="incr-amount" inputMode="numeric" className={inputCls} value={amount} placeholder="e.g. 2000" onChange={e => setAmount(e.target.value)} />
                    </div>
                    <div>
                      <label htmlFor="incr-percent" className={labelCls}>Increment Percentage</label>
                      <input id="incr-percent" className={inputCls} disabled readOnly value={calc?.ok ? `${calc.figures.percentText}%` : '–'} />
                    </div>
                    <div>
                      <label htmlFor="incr-revised" className={labelCls}>Revised Monthly Salary</label>
                      <input id="incr-revised" className={inputCls} disabled readOnly value={calc?.ok ? rupees(calc.figures.revised) : '–'} />
                    </div>
                  </div>
                  {calc && !calc.ok && <p role="alert" className="text-[11px] text-rose-700 font-sans">{calc.message}</p>}
                  <div>
                    <label htmlFor="incr-remarks" className={labelCls}>Additional Remarks (optional)</label>
                    <textarea id="incr-remarks" rows={2} maxLength={INCREMENT_REMARKS_MAX} className={inputCls} value={remarks} onChange={e => setRemarks(e.target.value)} />
                  </div>

                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-sans leading-relaxed">
                    🔒 Salary figures are confidential and visible to authorized HR staff only. The amounts, dates and employee details are filled in from the fields above, never rewritten. Generating this letter does <b>not</b> change payroll or the employee's salary record.
                  </div>

                  {editing && (
                    <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3 font-sans space-y-3" data-testid="increment-wording">
                      <p className="text-[11px] text-slate-600">These changes apply to this letter only. Use placeholders for amounts and dates: {INCREMENT_PLACEHOLDERS.map(p => <code key={p} title={INCREMENT_PLACEHOLDER_HELP[p]} className="mr-1 px-1 rounded bg-white border border-slate-200">{`{${p}}`}</code>)}</p>
                      <div><label htmlFor="incr-w-subject" className={labelCls}>Subject</label><input id="incr-w-subject" className={inputCls} value={content.subject} maxLength={120} onChange={e => setContent({ ...content, subject: e.target.value })} /></div>
                      <div><label htmlFor="incr-w-sal" className={labelCls}>Salutation</label><input id="incr-w-sal" className={inputCls} value={content.salutation} maxLength={120} onChange={e => setContent({ ...content, salutation: e.target.value })} /></div>
                      <div><label htmlFor="incr-w-body" className={labelCls}>Paragraphs before the salary details (blank line between)</label><textarea id="incr-w-body" rows={9} className={inputCls} defaultValue={toText(content.paragraphs)} key={`b${edited}`} onBlur={e => setPara('paragraphs', e.target.value)} /></div>
                      <div><label htmlFor="incr-w-close" className={labelCls}>Paragraphs after the salary details</label><textarea id="incr-w-close" rows={3} className={inputCls} defaultValue={toText(content.closing)} key={`c${edited}`} onBlur={e => setPara('closing', e.target.value)} /></div>
                      <div className="grid grid-cols-2 gap-3">
                        <div><label htmlFor="incr-w-off" className={labelCls}>Sign-off</label><input id="incr-w-off" className={inputCls} value={content.signOff} maxLength={80} onChange={e => setContent({ ...content, signOff: e.target.value })} /></div>
                        <div><label htmlFor="incr-w-by" className={labelCls}>Signed by</label><input id="incr-w-by" className={inputCls} value={content.signedBy} maxLength={80} onChange={e => setContent({ ...content, signedBy: e.target.value })} /></div>
                      </div>
                      {edited && <button type="button" onClick={() => setContent(DEFAULT_INCREMENT_CONTENT)} className="text-[11px] font-bold text-blue-700 hover:underline">Reset to the standard wording</button>}
                    </div>
                  )}
                </>
              )}

              {request.problem && <div role="status" className="p-3 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 font-sans text-[11px]">{request.problem}</div>}
            </>
          )}
        </div>

        {saveError && <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] flex gap-2"><AlertTriangle className="w-4 h-4 shrink-0" /> {saveError}</div>}

        <div className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => { setRefresh(n => n + 1); frame.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }} disabled={!request.body || previewing}
            className="px-3 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed text-slate-800 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer">
            <Eye className="w-4 h-4" /> <span>Preview Letter</span>
          </button>
          <button type="button" onClick={() => setEditing(v => !v)} disabled={!prefill?.ready} aria-pressed={editing}
            className="px-3 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed text-slate-800 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer">
            <Pencil className="w-4 h-4" /> <span>{editing ? 'Close Editor' : 'Edit Letter'}{edited ? ' •' : ''}</span>
          </button>
          <button type="button" onClick={() => void generate()} disabled={!request.body || saving}
            className="px-3 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-bold text-xs shadow-xs flex items-center justify-center gap-2 cursor-pointer"
            title="Creates the PDF and saves it to the employee's letter history">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            <span>{saving ? 'Generating…' : 'Generate Letter'}</span>
          </button>
          <button type="button" onClick={() => void downloadCurrent()} disabled={!request.body || saving || downloading === current?.id}
            className="px-3 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-bold text-xs shadow-xs flex items-center justify-center gap-2 cursor-pointer">
            <Download className="w-4 h-4" /> <span>Download PDF</span>
          </button>
        </div>
        {current && (
          <p role="status" className="text-[11px] text-emerald-700 flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5" /> Saved to {current.employeeName}'s letter history as {current.fileName}.</p>
        )}
      </div>

      {/* ======================= preview + letter history ======================= */}
      <div className="lg:col-span-7 space-y-6">
        <div ref={frame} className="bg-white rounded-3xl border border-slate-200/90 shadow-md overflow-hidden">
          <div className="bg-slate-50 border-b border-slate-200 px-5 py-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className={`w-2.5 h-2.5 rounded-full ${previewing ? 'bg-amber-400 animate-pulse' : previewUrl ? 'bg-emerald-500' : 'bg-slate-300'}`} />
              <span className="text-xs font-mono font-bold text-slate-700">Preview &bull; Increment Letter</span>
            </div>
            {previewing && <span className="text-[11px] text-slate-500 flex items-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Updating…</span>}
          </div>
          {previewError && <div role="alert" className="m-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] flex gap-2"><AlertTriangle className="w-4 h-4 shrink-0" /> {previewError}</div>}
          {previewUrl ? (
            <iframe title="Increment Letter preview" src={previewUrl} className="w-full h-[78vh] min-h-[520px] bg-slate-100" />
          ) : (
            <div className="p-10 text-center text-xs text-slate-500">
              <FileText className="w-8 h-8 mx-auto mb-2 text-slate-300" />
              {!employeeKey ? 'Choose an employee to see the letter.' : loading ? 'Reading the HR record…' : prefill && !prefill.ready ? 'The letter cannot be previewed until the details above are fixed.' : 'Enter the salary details to see the letter.'}
            </div>
          )}
        </div>

        <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-5 sm:p-6">
          <h4 className="font-bold text-sm text-slate-900 mb-1">{employeeKey && emp ? `Letter history of ${emp.name}` : 'Latest Increment Letters'}</h4>
          <p className="text-[11px] text-slate-500 mb-3">Every generated letter is kept on the employee's record for authorized HR users and can be downloaded again.</p>
          {historyError && <div role="alert" className="mb-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px]">{historyError}</div>}
          {!history ? (
            <div className="text-xs text-slate-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>
          ) : history.length === 0 ? (
            <p className="text-xs text-slate-500">Nothing generated yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {history.slice(0, 30).map(d => {
                const f = storedOf(d);
                return (
                  <li key={d.id} className="py-2.5 flex flex-wrap items-center gap-3 text-xs">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${d.type === 'INCREMENT' ? 'bg-amber-50 text-amber-700' : d.type === 'NDA' ? 'bg-emerald-50 text-emerald-700' : d.type === 'OFFER' ? 'bg-blue-50 text-blue-700' : 'bg-purple-50 text-purple-700'}`}>{DOC_LABEL[d.type] ?? d.type}</span>
                    <span className="min-w-[10rem] flex-1">
                      <span className="font-bold text-slate-800">{d.employeeName}</span> <span className="text-slate-400">· {d.employeeCode}</span>
                      {d.type === 'INCREMENT' && f.revisedMonthlySalary !== undefined && f.previousMonthlySalary !== undefined && (
                        <span className="block text-[11px] text-slate-500">{rupees(f.previousMonthlySalary)} → {rupees(f.revisedMonthlySalary)} from {fmt(f.incrementEffectiveDate)}</span>
                      )}
                    </span>
                    <span className="text-slate-500">{new Date(d.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}{d.generatedBy ? ` · ${d.generatedBy}` : ''}</span>
                    <button type="button" onClick={() => void download(d.id)} disabled={downloading === d.id} aria-label={`Download ${DOC_LABEL[d.type] ?? d.type} of ${d.employeeName}`}
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
                      <Download className="w-3.5 h-3.5" /> Download
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
