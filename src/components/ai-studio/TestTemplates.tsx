import React, { useState } from 'react';
import type { AiStudioTaskType, AiStudioTestTemplate, AiStudioTestTemplates } from '../../../shared/contracts';
import { AI_STUDIO_TASK_TYPES, AI_STUDIO_TASK_TYPE_LABELS, aiStudioTestTemplateSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { toast } from '../../lib/feedback/feedbackStore';
import { ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { Card, CardHead, fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { itemsText, parseItems } from './testText';
import { useLoad } from './ui';

/**
 * Phase 5b (20270414001400): the test templates. Everyone in AI Studio reads the ones in use (a task's test plan is filled from them); the
 * Managing Director adds, changes and switches them off (the database refuses anyone else). Nothing is deleted.
 */

type Draft = { name: string; taskTypes: AiStudioTaskType[]; items: string; active: boolean };

const TemplateForm: React.FC<{ template?: AiStudioTestTemplate; onCancel: () => void; onDone: () => void }> = ({ template, onCancel, onDone }) => {
  const [draft, setDraft] = useState<Draft>({ name: template?.name ?? '', taskTypes: template?.taskTypes ?? [], items: template ? itemsText(template.items) : '', active: template?.active ?? true });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const id = (k: string) => `test-template-${template?.id ?? 'new'}-${k}`;
  const save = async () => {
    const parsed = aiStudioTestTemplateSchema.safeParse({
      name: draft.name.trim(), taskTypes: draft.taskTypes, items: parseItems(draft.items), active: draft.active, ...(template ? { expectedVersion: template.version } : {})
    });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the fields.'); return; }
    setSaving(true);
    setError('');
    try {
      if (template) await aiStudioApi.updateTestTemplate(template.id, parsed.data);
      else await aiStudioApi.createTestTemplate(parsed.data);
      toast.success('The template is saved.');
      onDone();
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };
  const toggleType = (t: AiStudioTaskType) => setDraft(d => ({ ...d, taskTypes: d.taskTypes.includes(t) ? d.taskTypes.filter(x => x !== t) : [...d.taskTypes, t] }));
  return (
    <form className="space-y-3 p-4" data-testid="test-template-form" onSubmit={e => { e.preventDefault(); void save(); }}>
      <Field label="Name" htmlFor={id('name')} required>
        <input id={id('name')} className={fieldCls} maxLength={100} value={draft.name} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} disabled={saving} required />
      </Field>
      <Field label='Items (one per line; end a line with "(optional)" when it is not required)' htmlFor={id('items')} required>
        <textarea id={id('items')} className={textareaCls} rows={6} value={draft.items} onChange={e => setDraft(d => ({ ...d, items: e.target.value }))} disabled={saving} />
      </Field>
      <fieldset>
        <legend className="mb-1 text-xs font-semibold text-slate-600">Offered first for these task types</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {AI_STUDIO_TASK_TYPES.map(t => (
            <label key={t} className="flex items-center gap-1.5 text-sm text-slate-700">
              <input type="checkbox" className="h-4 w-4" checked={draft.taskTypes.includes(t)} onChange={() => toggleType(t)} disabled={saving} />
              {AI_STUDIO_TASK_TYPE_LABELS[t]}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" className="h-4 w-4" checked={draft.active} onChange={e => setDraft(d => ({ ...d, active: e.target.checked }))} disabled={saving} />
        In use (offered when a test plan is written)
      </label>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : 'Save the template'}</button>
      </div>
    </form>
  );
};

export const TestTemplatesCard: React.FC = () => {
  const list = useLoad<AiStudioTestTemplates | null>(() => aiStudioApi.testTemplates(), []);
  const [editing, setEditing] = useState<string>('');
  const [open, setOpen] = useState<string>('');
  // before the migration, or for someone outside AI Studio, there is nothing to show
  if (list.data === null && !list.error && !list.loading) return null;
  const canEdit = !!list.data?.canEdit;
  const saved = () => { setEditing(''); list.reload(); };
  return (
    <Card label="Test templates">
      <CardHead title="Test templates"
        hint={canEdit ? 'The lists a test plan is filled from. A change applies to the next plan; cases already added stay as they are.' : 'The lists a test plan is filled from (kept by the Managing Director).'}
        right={canEdit && editing !== 'new' ? <button type="button" className={ghostBtn} onClick={() => setEditing('new')} data-testid="test-template-new">New template</button> : undefined} />
      {list.error && <div className="p-4"><ErrorBanner message={list.error} onRetry={list.reload} /></div>}
      {list.loading && !list.data && <Spinner label="Loading the templates…" />}
      {editing === 'new' && <TemplateForm onCancel={() => setEditing('')} onDone={saved} />}
      {list.data && (
        <ul className="divide-y divide-slate-100">
          {list.data.templates.map(t => (
            <li key={t.id} className="px-4 py-3" data-testid="test-template-row">
              {editing === t.id ? <TemplateForm template={t} onCancel={() => setEditing('')} onDone={saved} /> : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button type="button" className="text-left text-sm font-semibold text-slate-800 hover:underline" onClick={() => setOpen(open === t.id ? '' : t.id)} aria-expanded={open === t.id}>
                      {t.name}{!t.active && <span className="ml-2 text-xs font-normal text-slate-500">(switched off)</span>}
                    </button>
                    <div className="flex items-center gap-3 text-xs text-slate-500">
                      <span>{t.items.length} item{t.items.length === 1 ? '' : 's'}{t.taskTypes.length ? ` · ${t.taskTypes.map(x => AI_STUDIO_TASK_TYPE_LABELS[x] ?? x).join(', ')}` : ''}</span>
                      {canEdit && <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={() => setEditing(t.id)}>Edit</button>}
                    </div>
                  </div>
                  {open === t.id && (
                    <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-sm text-slate-700">
                      {t.items.map(i => <li key={i.title}>{i.title}{!i.required && <span className="text-xs text-slate-500"> (optional)</span>}</li>)}
                    </ol>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
};
