import React, { useRef } from 'react';

/**
 * The tabs inside a workspace (Demos: To schedule · Scheduled · Done · All handovers). Each tab is a page with its own address; the
 * dashboard opens it through onSelect. On a phone the row scrolls inside itself, never the page. Arrow keys move between tabs.
 * Renders nothing for a workspace with a single page.
 */
export const WorkspaceTabs: React.FC<{ tabs: { id: string; label: string; badge?: number }[]; active: string; onSelect: (id: string) => void; label: string }> = ({ tabs, active, onSelect, label }) => {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  if (tabs.length < 2) return null;
  const move = (from: number, step: number) => {
    const next = (from + step + tabs.length) % tabs.length;
    refs.current[next]?.focus();
    onSelect(tabs[next].id);
  };
  return (
    <div className="-mx-1 mb-4 overflow-x-auto">
      <div role="tablist" aria-label={label} className="flex min-w-max gap-1 border-b border-slate-200 px-1">
        {tabs.map((t, i) => {
          const selected = t.id === active;
          return (
            <button key={t.id} ref={el => { refs.current[i] = el; }} type="button" role="tab" aria-selected={selected} tabIndex={selected ? 0 : -1}
              onClick={() => onSelect(t.id)}
              onKeyDown={e => {
                if (e.key === 'ArrowRight') { e.preventDefault(); move(i, 1); }
                else if (e.key === 'ArrowLeft') { e.preventDefault(); move(i, -1); }
              }}
              className={`min-h-[44px] whitespace-nowrap border-b-2 px-3 text-sm font-semibold ${selected ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>
              {t.label}
              {!!t.badge && <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 text-[11px] font-bold text-amber-800">{t.badge}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
};
