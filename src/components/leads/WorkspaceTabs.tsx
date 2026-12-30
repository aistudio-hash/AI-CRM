import React, { useEffect, useRef } from 'react';

export interface WorkspaceTab { id: string; label: string; badge?: number | string | null }

/** An accessible tab strip (arrow keys, Home / End; scrolls sideways on a phone). The caller renders the panel with `workspacePanelProps(id)`. */
export const WorkspaceTabs: React.FC<{ tabs: WorkspaceTab[]; active: string; onChange: (id: string) => void; label: string }> = ({ tabs, active, onChange, label }) => {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const strip = useRef<HTMLDivElement>(null);
  // a tab opened from a button may be past the edge of the strip: slide the strip (never the page) until it shows
  useEffect(() => {
    const box = strip.current;
    const tab = refs.current[active];
    if (!box || !tab) return;
    const b = box.getBoundingClientRect();
    const t = tab.getBoundingClientRect();
    if (t.left < b.left) box.scrollLeft -= b.left - t.left;
    else if (t.right > b.right) box.scrollLeft += t.right - b.right;
  }, [active]);
  const move = (e: React.KeyboardEvent, index: number) => {
    let next = index;
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    else return;
    e.preventDefault();
    onChange(tabs[next].id);
    refs.current[tabs[next].id]?.focus();
  };
  return (
    <div ref={strip} role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto border-b border-slate-200 -mx-1 px-1" data-testid="workspace-tabs">
      {tabs.map((t, i) => (
        <button
          key={t.id}
          ref={el => { refs.current[t.id] = el; }}
          type="button"
          role="tab"
          id={`ws-tab-${t.id}`}
          aria-selected={active === t.id}
          aria-controls={`ws-panel-${t.id}`}
          tabIndex={active === t.id ? 0 : -1}
          onClick={() => onChange(t.id)}
          onKeyDown={e => move(e, i)}
          className={`shrink-0 px-3 py-2 text-xs font-semibold border-b-2 -mb-px whitespace-nowrap ${active === t.id ? 'border-slate-900 text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
        >
          {t.label}
          {t.badge !== undefined && t.badge !== null && <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">{t.badge}</span>}
        </button>
      ))}
    </div>
  );
};

export const workspacePanelProps = (id: string) => ({ role: 'tabpanel' as const, id: `ws-panel-${id}`, 'aria-labelledby': `ws-tab-${id}`, tabIndex: 0 });
