import React, { useCallback, useEffect, useState } from 'react';
import { Copy, KeyRound, Plus, RefreshCw, ScrollText } from 'lucide-react';
import type { SalesAutomationAuditEntry, SalesAutomationIntegration, SalesAutomationKeyResult } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { employeeTransferApi, salesAutomationApi } from '../../lib/api/endpoints';
import { PageTitle } from '../layout/shell';
import { toast, confirmAction } from '../feedback/AppFeedback';
import { btn, Dialog, ErrorBanner, Field, inputCls, Pill, Spinner } from '../team-member/pipeline/shared';

type SalesDepartment = { id: string; name: string };
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : '';
/** an expiry picked as a day ends at the end of that day, India time (the database keeps the instant) */
const endOfDayIst = (day: string) => `${day}T23:59:59+05:30`;
const dayOf = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10) : '');
const baseUrl = () => `${window.location.origin}/api/v1/sales-automation`;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The key, shown once. Closing needs a deliberate click: it cannot be read again (only its hash is stored). */
const KeyDialog: React.FC<{ result: SalesAutomationKeyResult; rotated: boolean; onClose: () => void }> = ({ result, rotated, onClose }) => {
  const [copied, setCopied] = useState(false);
  return (
    <Dialog
      title={rotated ? 'New key made' : 'Integration created'}
      description={rotated ? 'The old key has stopped working. Copy the new one now.' : 'Copy the key now and give it to the Sales Automation team over a secure channel.'}
      onClose={() => undefined}
      persistent
    >
      <div className="space-y-3" data-testid="sa-key-dialog">
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">
          This key is shown <strong>only once</strong>. The CRM keeps only a fingerprint of it, so nobody can look it up later. If it is lost, make a new key.
        </p>
        <Field label={`Key for ${result.integration.name}`} htmlFor="sa-key-value">
          <input id="sa-key-value" readOnly value={result.key} className={`${inputCls} font-mono text-xs`} onFocus={e => e.currentTarget.select()} data-testid="sa-key-value" />
        </Field>
        <Field label="Base URL" htmlFor="sa-key-base">
          <input id="sa-key-base" readOnly value={baseUrl()} className={`${inputCls} font-mono text-xs`} onFocus={e => e.currentTarget.select()} />
        </Field>
        <p className="text-xs text-slate-600">Send it as <code>Authorization: Bearer &lt;key&gt;</code>. Never put it in code, a repository or a chat.</p>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className={btn.secondary}
            onClick={async () => {
              const done = await copyText(result.key);
              setCopied(done);
              if (done) toast.success('Key copied.');
              else toast.error('The browser did not allow copying. Select the key and copy it by hand.');
            }}
          >
            <Copy className="w-3.5 h-3.5" aria-hidden="true" /> {copied ? 'Copied' : 'Copy key'}
          </button>
          <button type="button" className={btn.primary} onClick={onClose}>I have saved the key</button>
        </div>
      </div>
    </Dialog>
  );
};

interface FormState { name: string; departmentIds: string[]; rate: string; email: boolean; expires: string }
const emptyForm = (): FormState => ({ name: '', departmentIds: [], rate: '120', email: false, expires: '' });

const IntegrationForm: React.FC<{
  existing: SalesAutomationIntegration | null;
  departments: SalesDepartment[];
  onClose: () => void;
  onSaved: (made: SalesAutomationKeyResult | null) => void;
}> = ({ existing, departments, onClose, onSaved }) => {
  const [f, setF] = useState<FormState>(() => existing
    ? { name: existing.name, departmentIds: existing.departments.map(d => d.department_id), rate: String(existing.rate_limit_per_minute), email: existing.share_employee_email, expires: dayOf(existing.expires_at) }
    : emptyForm());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const rate = Number(f.rate);
  const problem = f.name.trim().length < 2 ? 'Enter a name of at least 2 characters.'
    : f.departmentIds.length === 0 ? 'Choose at least one department.'
    : !Number.isInteger(rate) || rate < 10 || rate > 1200 ? 'The request limit is a whole number from 10 to 1200 a minute.'
    : '';
  // a department of the integration that no longer has a Sales team is still listed, so it can be seen and taken off
  const known = new Set(departments.map(d => d.id));
  const extra = (existing?.departments ?? []).filter(d => !known.has(d.department_id)).map(d => ({ id: d.department_id, name: `${d.department_name} (no Sales team)` }));
  const toggle = (id: string) => setF(s => ({ ...s, departmentIds: s.departmentIds.includes(id) ? s.departmentIds.filter(x => x !== id) : [...s.departmentIds, id] }));

  const save = async () => {
    if (problem) { setError(problem); return; }
    setSaving(true);
    setError('');
    try {
      if (existing) {
        await salesAutomationApi.update(existing.id, {
          name: f.name.trim(), departmentIds: f.departmentIds, rateLimitPerMinute: rate, shareEmployeeEmail: f.email, expiresAt: f.expires ? endOfDayIst(f.expires) : null
        });
        toast.success('Integration saved.');
        onSaved(null);
      } else {
        const made = await salesAutomationApi.create({
          name: f.name.trim(), departmentIds: f.departmentIds, rateLimitPerMinute: rate, shareEmployeeEmail: f.email, ...(f.expires ? { expiresAt: endOfDayIst(f.expires) } : {})
        });
        onSaved(made);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog title={existing ? `Edit ${existing.name}` : 'New integration'} description="Choose what the other team may read. They get read-only access to leads of the ticked departments, nothing else." onClose={onClose}>
      <form className="space-y-3" onSubmit={e => { e.preventDefault(); void save(); }} data-testid="sa-form">
        <Field label="Name" htmlFor="sa-name" required>
          <input id="sa-name" className={inputCls} value={f.name} maxLength={80} onChange={e => setF({ ...f, name: e.target.value })} placeholder="Sales Automation" />
        </Field>
        <fieldset>
          <legend className="block text-xs font-medium text-slate-600 mb-1">Sales departments they may read *</legend>
          <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100" data-testid="sa-departments">
            {[...departments, ...extra].map(d => (
              <label key={d.id} className="flex items-center gap-2 px-3 py-2 text-sm text-slate-700 cursor-pointer">
                <input type="checkbox" checked={f.departmentIds.includes(d.id)} onChange={() => toggle(d.id)} /> {d.name}
              </label>
            ))}
            {departments.length === 0 && extra.length === 0 && <p className="px-3 py-2 text-xs text-slate-500">No department has a Sales team yet.</p>}
          </div>
          <p className="text-[11px] text-slate-500 mt-1">There is no "all departments": a department that is not ticked is never shared.</p>
        </fieldset>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Requests a minute" htmlFor="sa-rate" required>
            <input id="sa-rate" inputMode="numeric" className={inputCls} value={f.rate} onChange={e => setF({ ...f, rate: e.target.value.replace(/[^0-9]/g, '') })} />
          </Field>
          <Field label="Key expires on (optional)" htmlFor="sa-expires">
            <input id="sa-expires" type="date" className={inputCls} value={f.expires} onChange={e => setF({ ...f, expires: e.target.value })} />
          </Field>
        </div>
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-1" checked={f.email} onChange={e => setF({ ...f, email: e.target.checked })} />
          <span>Share employees' e-mail addresses<span className="block text-[11px] text-slate-500">Off by default: they then receive names and roles only.</span></span>
        </label>
        {(error || (problem && f.name !== '')) && <ErrorBanner message={error || problem} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={btn.secondary} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={btn.primary} disabled={saving}>{saving ? 'Saving…' : existing ? 'Save changes' : 'Create integration'}</button>
        </div>
      </form>
    </Dialog>
  );
};

const AuditDialog: React.FC<{ integration: SalesAutomationIntegration; onClose: () => void }> = ({ integration, onClose }) => {
  const [rows, setRows] = useState<SalesAutomationAuditEntry[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    setError('');
    setRows(null);
    salesAutomationApi.audit(integration.id, 100).then(setRows).catch(e => setError(errorMessage(e)));
  }, [integration.id]);
  useEffect(load, [load]);
  return (
    <Dialog title={`Recent requests: ${integration.name}`} description="The newest 100. Only the names of the filters used are kept, never their values, and never the key." onClose={onClose} size="xl">
      <div data-testid="sa-audit">
        {error && <ErrorBanner message={error} onRetry={load} />}
        {!error && rows === null && <Spinner />}
        {rows && rows.length === 0 && <p className="text-sm text-slate-500 py-6 text-center">No requests yet.</p>}
        {rows && rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-slate-500"><th className="py-1 pr-3">When</th><th className="pr-3">What</th><th className="pr-3">Rows</th><th>Filters used</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={`${r.at}-${i}`} className="border-t border-slate-100 align-top">
                    <td className="py-1 pr-3 whitespace-nowrap">{when(r.at)}</td>
                    <td className="pr-3">{[r.action, r.endpoint].filter(Boolean).join(' · ')}</td>
                    <td className="pr-3">{r.rows ?? ''}</td>
                    <td className="text-slate-600 break-words">{Array.isArray((r.detail as { filters?: unknown } | null)?.filters) ? ((r.detail as { filters: string[] }).filters).join(', ') : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex justify-end mt-3"><button type="button" className={btn.secondary} onClick={onClose}>Close</button></div>
      </div>
    </Dialog>
  );
};

/**
 * Super Admin > Automations > Sales API (migration 20270518000100; docs/SALES_AUTOMATION_API.md): who may read which Sales departments through
 * /api/v1/sales-automation. The key is made by the server and shown once; the database allows only the Managing Director to do any of this, whatever
 * this screen shows.
 */
export const SalesAutomationIntegrations: React.FC = () => {
  const [items, setItems] = useState<SalesAutomationIntegration[] | null>(null);
  const [departments, setDepartments] = useState<SalesDepartment[]>([]);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<SalesAutomationIntegration | 'new' | null>(null);
  const [auditOf, setAuditOf] = useState<SalesAutomationIntegration | null>(null);
  const [shown, setShown] = useState<{ result: SalesAutomationKeyResult; rotated: boolean } | null>(null);
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      setItems(await salesAutomationApi.list());
    } catch (e) {
      setItems(null);
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  // the departments that have a Sales team (the database refuses any other); a failure here only shortens the list in the form
  useEffect(() => {
    employeeTransferApi.destinations()
      .then(d => setDepartments(d.departments.filter(x => x.teams.some(t => t.division === 'SALES')).map(x => ({ id: x.id, name: x.name })).sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => setDepartments([]));
  }, []);

  const toggleStatus = async (i: SalesAutomationIntegration) => {
    const disabling = i.status === 'ACTIVE';
    const yes = await confirmAction({
      title: disabling ? `Disable ${i.name}?` : `Enable ${i.name}?`,
      description: disabling ? 'Its key stops working at once. You can enable it again later.' : 'Its key works again at once.',
      confirmLabel: disabling ? 'Disable' : 'Enable',
      variant: disabling ? 'destructive' : 'default'
    });
    if (!yes) return;
    setBusy(i.id);
    try {
      await salesAutomationApi.update(i.id, { status: disabling ? 'DISABLED' : 'ACTIVE' });
      toast.success(disabling ? 'Integration disabled.' : 'Integration enabled.');
      await load();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy('');
    }
  };

  // Lead upload (the Google Sheets script) is off for every key until it is switched on here. Turning it on lets the holder of this key ADD leads.
  const toggleLeadUpload = async (i: SalesAutomationIntegration) => {
    const turningOn = !i.allow_lead_upload;
    const yes = await confirmAction({
      title: turningOn ? `Let ${i.name} upload leads?` : `Stop ${i.name} uploading leads?`,
      description: turningOn
        ? 'Whoever holds this key will be able to ADD leads to the CRM in its departments (for example from a Google Sheet), not only read them. Leads are given only to active Sales employees of those departments.'
        : 'This key goes back to read only. Leads it already added stay in the CRM.',
      confirmLabel: turningOn ? 'Allow lead upload' : 'Stop lead upload',
      variant: turningOn ? 'default' : 'destructive'
    });
    if (!yes) return;
    setBusy(i.id);
    try {
      await salesAutomationApi.setLeadUpload(i.id, turningOn);
      toast.success(turningOn ? 'Lead upload is on for this key.' : 'Lead upload is off for this key.');
      await load();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy('');
    }
  };

  const rotate = async (i: SalesAutomationIntegration) => {
    const yes = await confirmAction({
      title: `Make a new key for ${i.name}?`,
      description: 'The old key stops working at once, so the other team must switch to the new one.',
      confirmLabel: 'Make new key',
      variant: 'destructive'
    });
    if (!yes) return;
    setBusy(i.id);
    try {
      const result = await salesAutomationApi.rotateKey(i.id);
      setShown({ result, rotated: true });
      await load();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy('');
    }
  };

  const forbidden = /permission|forbidden|managing director/i.test(error);
  return (
    <div className="space-y-5" data-testid="sales-automation">
      <PageTitle
        title="Sales API"
        subtitle="Let another team read Sales leads from the CRM. Each integration has its own key and sees only the departments you tick."
        actions={
          <span className="flex gap-2">
            <button type="button" className={btn.secondary} onClick={() => void load()} aria-label="Reload integrations"><RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Reload</button>
            <button type="button" className={btn.primary} onClick={() => setEditing('new')} disabled={!!error}><Plus className="w-3.5 h-3.5" aria-hidden="true" /> New integration</button>
          </span>
        }
      />
      <section className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600 space-y-1" aria-label="How to use it">
        <p>Base URL for the other team: <code className="font-mono text-slate-800" data-testid="sa-base-url">{baseUrl()}</code></p>
        <p>They send <code className="font-mono">Authorization: Bearer &lt;key&gt;</code>. Read only: leads, one lead, its activities, changes since the last sync, departments and employees. A key can also add leads (the Google Sheets upload) once you allow that for it. The guide for them is <code>docs/SALES_AUTOMATION_API.md</code>.</p>
      </section>

      {error && <ErrorBanner message={forbidden ? 'Only the Managing Director can manage Sales API integrations.' : error} onRetry={forbidden ? undefined : () => void load()} />}
      {!error && items === null && <Spinner />}
      {items && items.length === 0 && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500" data-testid="sa-empty">
          No integrations yet. Create one to get a key for the other team.
        </div>
      )}
      {items && items.length > 0 && (
        <ul className="grid gap-3 lg:grid-cols-2" data-testid="sa-list">
          {items.map(i => (
            <li key={i.id} className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2" data-testid={`sa-card-${i.name}`}>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-bold text-slate-900 break-words">{i.name}</h3>
                <Pill tone={i.status === 'ACTIVE' ? 'green' : 'slate'}>{i.status === 'ACTIVE' ? 'Active' : 'Disabled'}</Pill>
                {i.expires_at && new Date(i.expires_at) < new Date() && <Pill tone="red">Key expired</Pill>}
              </div>
              <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-xs">
                <dt className="text-slate-500">Departments</dt>
                <dd className="text-slate-800">{i.departments.length ? i.departments.map(d => d.department_name).join(', ') : 'none'}</dd>
                <dt className="text-slate-500">Key</dt>
                <dd className="font-mono text-slate-800">sak_…{i.key_hint}</dd>
                <dt className="text-slate-500">Limit</dt>
                <dd>{i.rate_limit_per_minute} requests a minute</dd>
                <dt className="text-slate-500">Employee e-mail</dt>
                <dd>{i.share_employee_email ? 'Shared' : 'Not shared'}</dd>
                {i.allow_lead_upload !== undefined && (<><dt className="text-slate-500">Lead upload</dt><dd data-testid={`sa-upload-${i.name}`}>{i.allow_lead_upload ? 'On: this key can add leads' : 'Off: read only'}</dd></>)}
                <dt className="text-slate-500">Last used</dt>
                <dd>{i.last_used_at ? when(i.last_used_at) : 'Never'}</dd>
                {i.expires_at && (<><dt className="text-slate-500">Expires</dt><dd>{when(i.expires_at)}</dd></>)}
                {i.key_rotated_at && (<><dt className="text-slate-500">Key changed</dt><dd>{when(i.key_rotated_at)}</dd></>)}
              </dl>
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" className={btn.secondary} onClick={() => setEditing(i)} aria-label={`Edit ${i.name}`}>Edit</button>
                <button type="button" className={btn.secondary} onClick={() => void rotate(i)} disabled={busy === i.id} aria-label={`Make a new key for ${i.name}`}><KeyRound className="w-3.5 h-3.5" aria-hidden="true" /> New key</button>
                {i.allow_lead_upload !== undefined && (
                  <button type="button" className={btn.secondary} onClick={() => void toggleLeadUpload(i)} disabled={busy === i.id} aria-label={`${i.allow_lead_upload ? 'Stop' : 'Allow'} lead upload for ${i.name}`}>
                    {i.allow_lead_upload ? 'Stop lead upload' : 'Allow lead upload'}
                  </button>
                )}
                <button type="button" className={btn.secondary} onClick={() => setAuditOf(i)} aria-label={`Recent requests of ${i.name}`}><ScrollText className="w-3.5 h-3.5" aria-hidden="true" /> Requests</button>
                <button type="button" className={i.status === 'ACTIVE' ? btn.danger : btn.secondary} onClick={() => void toggleStatus(i)} disabled={busy === i.id} aria-label={`${i.status === 'ACTIVE' ? 'Disable' : 'Enable'} ${i.name}`}>
                  {i.status === 'ACTIVE' ? 'Disable' : 'Enable'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <IntegrationForm
          existing={editing === 'new' ? null : editing}
          departments={departments}
          onClose={() => setEditing(null)}
          onSaved={made => {
            setEditing(null);
            if (made) setShown({ result: made, rotated: false });
            void load();
          }}
        />
      )}
      {auditOf && <AuditDialog integration={auditOf} onClose={() => setAuditOf(null)} />}
      {shown && <KeyDialog result={shown.result} rotated={shown.rotated} onClose={() => setShown(null)} />}
    </div>
  );
};

export default SalesAutomationIntegrations;
