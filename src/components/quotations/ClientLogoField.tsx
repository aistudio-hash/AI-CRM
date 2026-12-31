import React, { useEffect, useState } from 'react';
import { errorMessage } from '../../lib/api/client';
import { clientLogoApi } from '../../lib/api/proposals';
import { logoDataUrl } from '../../lib/brandLogo';
import { ErrorBanner } from '../team-member/pipeline/shared';
import { tcBtn } from '../telecaller/ui';

/** The client's own logo, shown on their quotation page in place of the initials. It saves as soon as it is chosen. */
export const ClientLogoField: React.FC<{ proposalId: string }> = ({ proposalId }) => {
  const [logo, setLogo] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { clientLogoApi.get(proposalId).then(r => { setLogo(r.logo); setReady(true); }, () => setReady(false)); }, [proposalId]);
  const save = async (next: () => Promise<string | null>) => {
    setBusy(true); setError(null);
    try { setLogo((await clientLogoApi.save(proposalId, await next())).logo); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  // not offered where it cannot be saved (a database without the column yet)
  if (!ready) return null;
  return (
    <div className="space-y-2 text-sm">
      {error && <ErrorBanner message={error} />}
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-bold text-slate-900">Client logo</span>
        {logo && <img src={logo} alt="Client logo" className="h-12 w-20 rounded-lg border border-slate-200 bg-white object-contain p-1" />}
        <label className={`${tcBtn.secondary} cursor-pointer inline-flex`}>{busy ? 'Saving…' : logo ? 'Replace logo' : 'Upload logo'}
          <input type="file" accept="image/png,image/webp,image/jpeg,image/svg+xml" className="sr-only" aria-label="Client logo file" disabled={busy}
            onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void save(() => logoDataUrl(file)); }} /></label>
        {logo && <button type="button" className={tcBtn.secondary} disabled={busy} onClick={() => void save(async () => null)}>Remove</button>}
        <span className="text-xs text-slate-500">Use the client’s own logo. It shows on their page straight away.</span>
      </div>
    </div>
  );
};
