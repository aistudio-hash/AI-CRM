import React, { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, MoreVertical } from 'lucide-react';
import type { CrocodialConnection } from '../../../shared/contracts';
import { ui } from './ui';

/**
 * Hiding a connection only takes it out of this person's list on this page. It is a view setting kept in this browser per signed-in person
 * (like the remembered page, src/lib/rememberedPage.ts): it survives a refresh and signing out and in, and writes nothing to the server, so the
 * connection, its key, its links, its people and its sync are untouched and it keeps working for everyone.
 * shortcut: stored per browser, so another computer shows every connection; move it to the database if it must follow the person everywhere.
 */
const KEY = (userId: string) => `amuwa.crocodial.hiddenConnections.${userId}`;

export function readHidden(userId: string): string[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY(userId)) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return []; // private window or a damaged value: every connection is shown
  }
}

export function writeHidden(userId: string, ids: string[]): void {
  try {
    if (ids.length) window.localStorage.setItem(KEY(userId), JSON.stringify(ids));
    else window.localStorage.removeItem(KEY(userId));
  } catch {
    /* private window or full storage: hidden until the page is closed */
  }
}

/** The hidden ids of this person, kept in step with the browser. Ids of connections that no longer exist are simply never shown. */
export function useHiddenConnections(userId: string) {
  const [hidden, setHidden] = useState<string[]>(() => readHidden(userId));
  // unhidden on this visit: shown where its Hidden connections entry was, so it does not jump; after a reload it is back in its place in the list
  const [restored, setRestored] = useState<string[]>([]);
  useEffect(() => { setHidden(readHidden(userId)); setRestored([]); }, [userId]);
  const set = (ids: string[]) => { writeHidden(userId, ids); setHidden(ids); };
  return {
    hidden,
    restored,
    hide: (id: string) => { set([...hidden.filter(x => x !== id), id]); setRestored(r => r.filter(x => x !== id)); },
    unhide: (id: string) => { set(hidden.filter(x => x !== id)); setRestored(r => [...r.filter(x => x !== id), id]); }
  };
}

/** The ⋮ menu of one connection card. */
export const ConnectionMenu: React.FC<{ connection: CrocodialConnection; onHide: () => void }> = ({ connection, onHide }) => {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button type="button" className={ui.btn.ghostSm} aria-label={`More actions for ${connection.name}`} aria-haspopup="menu" aria-expanded={open}
        data-testid="croc-connection-menu" onClick={() => setOpen(o => !o)}>
        <MoreVertical className="h-4 w-4" aria-hidden />
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-56 rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          <button type="button" role="menuitem" autoFocus data-testid="croc-connection-hide"
            className="flex w-full items-start gap-2.5 px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50 focus:bg-slate-50 focus:outline-none"
            onClick={() => { setOpen(false); onHide(); }}>
            <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden />
            <span><span className="block font-medium text-slate-900">Hide connection</span>
              <span className="block text-xs text-slate-500">Only from your list. It keeps working.</span></span>
          </button>
        </div>
      ) : null}
    </div>
  );
};

/**
 * The connections this person hid, each with Unhide, in list order. `connections` also holds the ones unhidden on this visit (not in `hidden`):
 * each is drawn with renderRestored exactly where its entry was, so Unhide opens the full card in place.
 */
export const HiddenConnections: React.FC<{
  connections: CrocodialConnection[]; hidden: string[]; renderRestored: (c: CrocodialConnection) => React.ReactNode; onUnhide: (id: string) => void;
}> = ({ connections, hidden, renderRestored, onUnhide }) => {
  const [open, setOpen] = useState(false);
  const count = connections.filter(c => hidden.includes(c.id)).length;
  if (!connections.length) return null;
  const rows = connections.filter(c => open || !hidden.includes(c.id));
  if (!count) return <div className="space-y-6">{rows.map(c => <div key={c.id} data-testid="croc-restored-connection">{renderRestored(c)}</div>)}</div>;
  return (
    <section className="rounded-xl border border-slate-200 bg-white" data-testid="croc-hidden-connections">
      <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left sm:px-6" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <EyeOff className="h-4 w-4 text-slate-500" aria-hidden />Hidden connections
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600" data-testid="croc-hidden-count">{count}</span>
        </span>
        <span className="text-[13px] text-slate-500">{open ? 'Collapse' : 'Show'}</span>
      </button>
      {rows.length ? (
        <ul className="divide-y divide-slate-100 border-t border-slate-200">
          {rows.map(c => !hidden.includes(c.id) ? (
            <li key={c.id} className="bg-slate-50 p-3 sm:p-4" data-testid="croc-restored-connection">{renderRestored(c)}</li>
          ) : (
            <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-6" data-testid="croc-hidden-connection">
              <span className="min-w-0 flex-1 basis-48 break-words text-sm">
                <span className="font-medium text-slate-900">{c.name}</span>
                {c.externalAccountLabel ? <span className="text-slate-500"> · {c.externalAccountLabel}</span> : null}
                <span className="block text-xs text-slate-500">{c.enabled ? 'On' : 'Off'} · still working; hidden from your list only</span>
              </span>
              <button type="button" className={ui.btn.secondarySm} data-testid="croc-connection-unhide" onClick={() => onUnhide(c.id)}>
                <Eye className="h-3.5 w-3.5" aria-hidden />Unhide
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
};
