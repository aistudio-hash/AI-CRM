import React, { useRef, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import type { RecruiterFilterOptions, RecruiterQuestionSet } from '../../../shared/contracts';
import { parseQuestionRows, QUESTION_SHEET_TEMPLATE, type ParsedQuestion } from '../../../shared/questionSheet';
import { recruiterQuestionSetSchema } from '../../../shared/validation';
import { errorMessage } from '../../lib/api/client';
import { recruiterApi } from '../../lib/api/recruiter';
import { readCsv } from '../../lib/csvReader';
import { readXlsx } from '../../lib/xlsxReader';
import { saveBlob, writeXlsx } from '../../lib/xlsxWriter';
import { btn, Card, ErrorBanner, inputCls, selectCls, Spinner } from '../team-member/pipeline/shared';
import { Empty, Field, Modal, fmtDate, useLoad } from './ui';

const MAX_BYTES = 5 * 1024 * 1024;

async function readQuestions(file: File): Promise<{ questions: ParsedQuestion[]; errors: string[] }> {
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.xlsx') && !lower.endsWith('.csv')) throw new Error('Choose an Excel (.xlsx) or CSV (.csv) file. Older .xls files: open them in Excel and save as .xlsx.');
  if (file.size === 0) throw new Error('The file is empty.');
  if (file.size > MAX_BYTES) throw new Error('The file is larger than 5 MB.');
  const bytes = await file.arrayBuffer();
  const book = lower.endsWith('.xlsx') ? await readXlsx(new Blob([bytes])) : readCsv(bytes);
  // the first sheet that has the Question heading (the template's own "How to fill" sheet, if any, is skipped)
  let last = { questions: [] as ParsedQuestion[], errors: ['The file is empty.'] };
  for (const s of book.sheets) {
    const r = parseQuestionRows(s.rows);
    if (r.questions.length || r.errors.length > 1 || !r.errors[0]?.startsWith('The sheet has no "Question"')) return r;
    last = r;
  }
  return last;
}

/** Download the empty template (headings and two sample rows that the upload skips). */
export const downloadTemplate = async () => saveBlob(await writeXlsx('Questions', QUESTION_SHEET_TEMPLATE, [48, 22, 22, 22, 22, 22, 22, 16]), 'MCQ question set template.xlsx');

const ImportDialog: React.FC<{ departments: RecruiterFilterOptions['departments']; onClose: () => void; onSaved: () => void }> = ({ departments, onClose, onSaved }) => {
  const input = useRef<HTMLInputElement>(null);
  const [f, setF] = useState({ title: '', departmentId: '', durationMinutes: '30', passPercent: '60', description: '', instructions: '' });
  const [fileName, setFileName] = useState('');
  const [questions, setQuestions] = useState<ParsedQuestion[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF(x => ({ ...x, [k]: e.target.value }));

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setError(null); setProblems([]); setQuestions([]); setFileName(file.name);
    try {
      const r = await readQuestions(file);
      setQuestions(r.questions); setProblems(r.errors);
      if (!f.title) setF(x => ({ ...x, title: file.name.replace(/\.(xlsx|csv)$/i, '').slice(0, 80) }));
    } catch (e) { setError(errorMessage(e)); }
  };
  const save = async () => {
    setError(null);
    const parsed = recruiterQuestionSetSchema.safeParse({ ...f, departmentId: f.departmentId || undefined, questions });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the details.'); return; }
    setSaving(true);
    try { await recruiterApi.saveQuestionSet(parsed.data); onSaved(); } catch (e) { setError(errorMessage(e)); setSaving(false); }
  };
  return (
    <Modal title="Import a question set" onClose={onClose} wide>
      <div className="space-y-3">
        <div className="rounded-xl border border-blue-100 bg-blue-50/60 p-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700">
          <p className="min-w-0">One question per row: the question, up to six choices (Option A to F) and the letter of the correct answer. The two sample rows are skipped.</p>
          <button type="button" className={btn.secondary} onClick={() => void downloadTemplate()}><Download className="w-4 h-4 inline mr-1" aria-hidden />Download the template</button>
        </div>
        <div>
          <input ref={input} type="file" className="sr-only" aria-label="Question sheet file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={e => { void choose(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" className={btn.secondary} onClick={() => input.current?.click()}><FileSpreadsheet className="w-4 h-4 inline mr-1" aria-hidden />{fileName ? 'Choose another file' : 'Choose the filled file'}</button>
          {fileName && <span className="ml-2 text-xs text-slate-600">{fileName}</span>}
        </div>
        {problems.length > 0 && (
          <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            <p className="font-semibold mb-1">Fix these in the file and choose it again:</p>
            <ul className="list-disc pl-4 space-y-0.5">{problems.slice(0, 12).map(p => <li key={p}>{p}</li>)}</ul>
            {problems.length > 12 && <p className="mt-1">…and {problems.length - 12} more.</p>}
          </div>
        )}
        {questions.length > 0 && <p className="text-xs font-semibold text-emerald-700" data-testid="question-count">{questions.length} question{questions.length === 1 ? '' : 's'} read from the file{problems.length ? ' (the rows above were left out)' : ''}.</p>}
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Set name">{id => <input id={id} className={inputCls} value={f.title} onChange={set('title')} maxLength={160} />}</Field>
          <Field label="Department" hint="Leave on “All departments” for a general set.">
            {id => <select id={id} className={selectCls} value={f.departmentId} onChange={set('departmentId')}><option value="">All departments</option>{departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}
          </Field>
          <Field label="Time allowed (minutes)">{id => <input id={id} className={inputCls} inputMode="numeric" value={f.durationMinutes} onChange={set('durationMinutes')} />}</Field>
          <Field label="Pass mark (%)">{id => <input id={id} className={inputCls} inputMode="numeric" value={f.passPercent} onChange={set('passPercent')} />}</Field>
        </div>
        <Field label="About this set (optional)">{id => <input id={id} className={inputCls} value={f.description} onChange={set('description')} maxLength={500} />}</Field>
        <Field label="Instructions for the candidate (optional): shown to them before the test starts, for example what to study">{id => <textarea id={id} className={inputCls} rows={3} value={f.instructions} onChange={set('instructions')} maxLength={2000} />}</Field>
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={btn.secondary} onClick={onClose}>Cancel</button>
          <button type="button" className={btn.primary} onClick={save} disabled={saving || questions.length === 0}>{saving ? 'Saving…' : 'Save the set'}</button>
        </div>
      </div>
    </Modal>
  );
};

/** The question bank: reusable, department-specific sets imported from the Excel template. */
export const QuestionBank: React.FC = () => {
  const [archived, setArchived] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const sets = useLoad<RecruiterQuestionSet[]>(() => recruiterApi.questionBank(archived), [archived]);
  const options = useLoad<RecruiterFilterOptions>(() => recruiterApi.filterOptions(), []);
  const toggle = async (s: RecruiterQuestionSet) => {
    setBusy(s.id); setActionError(null);
    try { await recruiterApi.archiveQuestionSet(s.id, !s.archived); sets.reload(); } catch (e) { setActionError(errorMessage(e)); } finally { setBusy(null); }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs text-slate-600 flex items-center gap-2"><input type="checkbox" checked={archived} onChange={e => setArchived(e.target.checked)} />Show archived sets</label>
        <button type="button" className={btn.primary} onClick={() => setDialog(true)}>Import a question set</button>
      </div>
      {(sets.error || actionError) && <ErrorBanner message={(sets.error ?? actionError) as string} onRetry={sets.reload} />}
      {sets.loading && !sets.data ? <Spinner /> : (sets.data ?? []).length === 0 ? <Empty title="No question sets yet" hint="Download the template, fill in the questions and import it. A set can be used again for any candidate." /> : (
        <Card><div className="overflow-x-auto"><table className="w-full text-xs"><caption className="sr-only">Question sets</caption>
          <thead><tr className="text-left text-slate-500 border-b border-slate-100 bg-slate-50/60"><th scope="col" className="px-3 py-2.5">Set</th><th scope="col" className="px-3">Department</th><th scope="col" className="px-3">Questions</th><th scope="col" className="px-3">Time</th><th scope="col" className="px-3">Pass mark</th><th scope="col" className="px-3">Used</th><th scope="col" className="px-3">Added</th><th scope="col" className="px-3"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{(sets.data ?? []).map(s => (
            <tr key={s.id} className="border-b border-slate-50">
              <th scope="row" className="px-3 py-2.5 text-left font-semibold text-slate-800">{s.title}{s.archived && <span className="ml-2 text-[10px] font-bold text-slate-500">ARCHIVED</span>}{s.description && <span className="block font-normal text-slate-500">{s.description}</span>}</th>
              <td className="px-3">{s.department ?? 'All departments'}</td><td className="px-3 tabular-nums">{s.questions}</td><td className="px-3 whitespace-nowrap">{s.durationMinutes} min</td><td className="px-3">{s.passPercent}%</td>
              <td className="px-3 tabular-nums">{s.timesUsed}</td><td className="px-3 whitespace-nowrap">{fmtDate(s.createdAt)}{s.createdBy ? ` · ${s.createdBy}` : ''}</td>
              <td className="px-3 text-right"><button type="button" className="text-indigo-700 font-semibold hover:underline disabled:opacity-50" disabled={busy === s.id} onClick={() => void toggle(s)}>{s.archived ? 'Restore' : 'Archive'}</button></td>
            </tr>))}</tbody></table></div></Card>
      )}
      {dialog && <ImportDialog departments={options.data?.departments ?? []} onClose={() => setDialog(false)} onSaved={() => { setDialog(false); sets.reload(); }} />}
    </div>
  );
};
