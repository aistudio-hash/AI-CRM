import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Pencil, Power, RefreshCw, XCircle } from 'lucide-react';
import type { CrocodialAdminOverview, CrocodialHealthReport, CrocodialSyncStatus, CrocodialTestResult } from '../../../shared/contracts';
import { crocodialApi } from '../../lib/api/endpoints';
import { CrocodialKeyForm } from './CrocodialKeyForm';
import { CrocodialAccountOverview } from './CrocodialAccountOverview';
import { HealthDetails, healthCategory, serverName } from './CrocodialConnectionHealth';
import { ConnectionForm, HEALTH, errText, syncRunText, when, type Run } from './CrocodialAdminParts';
import { linkName } from './CrocodialBranchLinks';
import { Badge, Disclosure, ui, type Tone } from './ui';

const TONE: Record<'ok' | 'warn' | 'bad', Tone> = { ok: 'success', warn: 'warning', bad: 'danger' };

/**
 * Super Admin > Crocodial Integration > Connection status: one folded line per Admin account (a Crocodial account with its own token and
 * sync). Opening it shows a short summary and its actions; the health report ("Technical details") and the key / overview ("Settings") are
 * folded one level deeper. A closed section's body is not mounted, so the account overview is only fetched once Settings is opened.
 */
export const CrocodialAccountStatus: React.FC<{
  data: CrocodialAdminOverview; sync: CrocodialSyncStatus[]; busy: string | null; run: Run; reloadKey: number;
  cardError?: { id: string; text: string } | null; onFlash: (t: string) => void; reload: () => void;
}> = ({ data, sync, busy, run, reloadKey, cardError, onFlash, reload }) => {
  const [report, setReport] = useState<CrocodialHealthReport | null>(null);
  const [reportError, setReportError] = useState('');
  const [tests, setTests] = useState<Record<string, CrocodialTestResult>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState<Record<string, boolean>>({});
  const loadHealth = useCallback(() => {
    crocodialApi.connectionHealth().then(r => { setReport(r); setReportError(''); }).catch(e => setReportError(errText(e)));
  }, []);
  useEffect(loadHealth, [loadHealth, reloadKey]);

  if (!data.connections.length) return <p className="text-[13px] text-[#64748B]">No Admin account connected yet. Add one below.</p>;
  return (
    <div className="space-y-2">
      {data.connections.map(c => {
        const h = report?.connections.find(x => x.connection.id === c.id);
        // the live report first (what THIS server sees); the stored status while it loads or if it failed
        const cat = h ? healthCategory(h) : null;
        const [label, tone]: [string, Tone] = cat ? [cat.label, TONE[cat.tone]] : HEALTH[c.health] ?? HEALTH.ERROR;
        const links = data.departmentLinks.filter(l => l.connectionId === c.id);
        const users = data.externalEmployees.filter(e => e.connectionId === c.id && !e.missingSince);
        const approved = users.filter(e => e.mappingStatus === 'APPROVED').length;
        const status = sync.find(s => s.connectionId === c.id);
        const t = tests[c.id];
        const setting = !!settingsOpen[c.id] || editing === c.id;
        return (
          <Disclosure key={c.id} testId="croc-connection"
            title={<>{c.name} {c.externalAccountLabel ? <span className="font-normal text-[#64748B]">· {c.externalAccountLabel}</span> : null}</>}
            summary={links.length ? links.map(l => `${linkName(l)}${l.enabled ? '' : ' (off)'}`).join(', ') : 'No department linked yet'}
            right={<>
              <Badge tone={tone}>{label}</Badge>
              <Badge tone={c.enabled ? 'success' : 'neutral'}>{c.enabled ? 'On' : 'Off'}</Badge>
              <span className="text-xs text-[#64748B]">synced {c.lastSuccessAt ? when(c.lastSuccessAt) : 'never'}</span>
            </>}>
            <div className="space-y-4">
              <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4" data-testid="croc-account-facts">
                {([
                  ['Status', <>{label}{cat?.detail ? <span className="block text-xs text-[#64748B]">{cat.detail}</span> : null}</>],
                  ['Last successful sync', when(c.lastSuccessAt)],
                  ['People mapped', `${approved} of ${users.length} account users`],
                  ['Last error', c.lastError ? <span className="text-rose-700">{c.lastError}</span> : 'None']
                ] as [string, React.ReactNode][]).map(([k, v]) => (
                  <div key={k} className="min-w-0 break-words rounded-lg border border-[#E5EAF1] px-3 py-2 text-[13px]">
                    <dt className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">{k}</dt><dd className="mt-0.5 text-[#172033]">{v}</dd>
                  </div>
                ))}
              </dl>
              {c.mdDisabledAt && !c.enabled ? <p className="text-[13px] text-[#64748B]">Switched off by you. A CEO cannot switch it back on.</p> : null}
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={ui.btn.secondarySm} disabled={busy !== null} data-testid="croc-test"
                  onClick={() => void run(`t-${c.id}`, async () => { const r = await crocodialApi.testConnection(c.id); setTests(x => ({ ...x, [c.id]: r })); })}>
                  {busy === `t-${c.id}` ? 'Testing…' : 'Test connection'}
                </button>
                {status ? <button type="button" className={ui.btn.secondarySm} disabled={busy !== null || !status.syncable} data-testid="croc-account-sync"
                  title={status.syncable ? undefined : 'Switch the connection and a department on first'}
                  onClick={() => void run(`s-${c.id}`, async () => onFlash(syncRunText(await crocodialApi.syncNow(c.id))), undefined, c.id)}>
                  <RefreshCw className={`h-3.5 w-3.5 ${busy === `s-${c.id}` ? 'animate-spin' : ''}`} aria-hidden />{busy === `s-${c.id}` ? 'Syncing…' : 'Sync this account'}
                </button> : null}
                <button type="button" className={ui.btn.secondarySm} disabled={busy !== null}
                  onClick={() => void run(`e-${c.id}`, () => crocodialApi.saveConnection({ id: c.id, name: c.name, externalAccountLabel: c.externalAccountLabel, credentialRef: c.credentialRef ?? undefined, enabled: !c.enabled }), undefined, c.id)}>
                  <Power className="h-3.5 w-3.5" aria-hidden />{c.enabled ? 'Switch off' : 'Switch on'}
                </button>
                <button type="button" className={ui.btn.ghostSm} onClick={() => setEditing(c.id)}><Pencil className="h-3.5 w-3.5" aria-hidden />Edit</button>
              </div>
              {cardError?.id === c.id ? <p className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-700" role="alert"><XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{cardError.text}</p> : null}
              {t ? <p className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-[13px] ${t.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-200 bg-rose-50 text-rose-700'}`} role="status" data-testid="croc-test-result">{t.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />} {t.message}</p> : null}

              <Disclosure nested testId="croc-technical" title="Technical details" summary="Which server answered, whether it has the token, what every server reported">
                {reportError ? <p className="text-[13px] text-rose-700" role="alert">{reportError}</p>
                  : !report ? <p className="text-[13px] text-[#64748B]" role="status">Checking connection health…</p> : (
                  <div className="space-y-3">
                    <p className="text-xs text-slate-500">
                      This page was answered by <b className="text-slate-800" data-testid="croc-health-server">{serverName(report.server)}</b>
                      {report.server.deployment ? <> · deployment <span className="font-mono">{report.server.deployment}</span></> : null}{report.server.host ? <> · {report.server.host}</> : null}.
                      {' '}Each server that runs the CRM reads its own secrets; the token is never shown.
                    </p>
                    {h ? <HealthDetails health={h} server={report.server} /> : <p className="text-[13px] text-[#64748B]">No health report for this account yet.</p>}
                  </div>
                )}
              </Disclosure>

              <Disclosure nested testId="croc-settings" title="Settings" summary="Key, who manages it, account overview"
                open={setting} onToggle={o => { setSettingsOpen(x => ({ ...x, [c.id]: o })); if (!o) setEditing(null); }}>
                <div className="space-y-4">
                  {editing === c.id ? <ConnectionForm initial={c} isMd onSaved={() => { setEditing(null); reload(); }} onCancel={() => setEditing(null)} /> : null}
                  <div className="space-y-1 text-[13px] text-[#64748B]">
                    {c.credentialRef ? <p className="text-xs"><span className="font-mono break-all">{c.credentialRef}</span> {c.credentialConfigured ? <span className="text-emerald-700">(set on this server)</span> : <span className="text-amber-700">(not set on this server: see Technical details)</span>}</p> : null}
                    <p data-testid="croc-managed-by">Managed by: {c.managedBy?.length ? c.managedBy.map(m => m.name).join(', ') : 'Managing Director only'}</p>
                    <p data-testid="croc-key-source">Key: {c.keySource === 'DATABASE' ? `Stored (•••• ${c.keyLast4 ?? '????'})` : (c.keySource === 'SERVER_SETTING' || (!c.keySource && c.credentialRef)) ? 'Server setting' : 'No key'}</p>
                    <p className="text-xs">Last test / sync: {when(c.lastAttemptAt)} · last success: {when(c.lastSuccessAt)}{c.timezone ? ` · ${c.timezone}` : ''}</p>
                  </div>
                  <CrocodialKeyForm connectionId={c.id} keySource={c.keySource ?? (c.credentialRef ? 'SERVER_SETTING' : 'NONE')} keyLast4={c.keyLast4} health={c.health}
                    onSaved={text => { if (text) onFlash(text); reload(); }} />
                  <CrocodialAccountOverview connectionId={c.id} />
                </div>
              </Disclosure>
            </div>
          </Disclosure>
        );
      })}
    </div>
  );
};

export default CrocodialAccountStatus;
