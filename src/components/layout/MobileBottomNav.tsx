import React, { useEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { BottomSheet } from '../common/BottomSheet';
import type { ShellNavGroup } from './shell';
import { describeNav, pickBottomItems } from './mobileNav';
import { isDesktop } from './menuState';

/** True below 1024 px (where the side menu is a drawer); follows window resizes and rotation. */
function usePhoneOrTablet(): boolean {
  const [small, setSmall] = useState(() => !isDesktop());
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const on = () => setSmall(!mq.matches);
    on();
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return small;
}

/**
 * The phone and tablet bottom bar (below 1024 px, where the side menu is a drawer): four of the role's pages and More. More shows the
 * whole menu the side panel has, grouped the same way, each item with one line on what it is for, so nobody has to open the drawer to
 * find a page. It draws from the same groups as the side menu, so the two never disagree.
 */
export const MobileNav: React.FC<{
  groups: ShellNavGroup[];
  active: string;
  onSelect: (id: string) => void;
  /** The role's preferred pages (BOTTOM_BAR_PREFERENCES); missing ones are filled from the menu order. */
  preferred?: readonly string[];
}> = ({ groups, active, onSelect, preferred = [] }) => {
  const [moreOpen, setMoreOpen] = useState(false);
  // on desktop the side menu is always there: the bar is not drawn at all (not merely hidden), so the page has one menu
  const small = usePhoneOrTablet();
  useEffect(() => { if (!small) setMoreOpen(false); }, [small]);
  const items = pickBottomItems(groups, preferred);
  const moreActive = !items.some(i => i.id === active);
  const choose = (id: string) => { setMoreOpen(false); onSelect(id); };
  const tab = (on: boolean) =>
    `flex-1 min-w-0 min-h-[52px] flex flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-semibold leading-tight ${on ? 'text-blue-700' : 'text-slate-600'}`;

  // tell the page how tall the bar is (--bottom-bar): the Chat page and pages' own sticky footers keep clear of it
  const barRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = barRef.current;
    const root = document.documentElement;
    if (!small || !el) { root.style.removeProperty('--bottom-bar'); return; }
    const set = () => root.style.setProperty('--bottom-bar', `${el.offsetHeight}px`);
    set();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(set) : null;
    ro?.observe(el);
    return () => { ro?.disconnect(); root.style.removeProperty('--bottom-bar'); };
  }, [small]);
  if (!small) return null;
  return (
    <>
      <nav ref={barRef} aria-label="Quick menu" data-testid="mobile-bottom-bar"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 px-1 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] flex">
        {items.map(it => {
          const Icon = it.icon;
          const on = it.id === active;
          return (
            <button key={it.id} type="button" onClick={() => choose(it.id)} aria-current={on ? 'page' : undefined} className={tab(on)}>
              <Icon className="w-[22px] h-[22px]" strokeWidth={1.9} aria-hidden="true" />
              <span className="max-w-full truncate px-0.5">{it.label}</span>
            </button>
          );
        })}
        <button type="button" onClick={() => setMoreOpen(true)} aria-current={moreActive ? 'page' : undefined} aria-haspopup="dialog" className={tab(moreActive)}>
          <MoreHorizontal className="w-[22px] h-[22px]" strokeWidth={1.9} aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>
      {moreOpen && (
        <BottomSheet title="More" subtitle="Everything in your menu, with what each page is for." onClose={() => setMoreOpen(false)} testId="more-sheet" maxPhoneHeight="max-h-[85vh]">
          <div className="flex flex-col gap-4">
            {groups.map((g, gi) => (
              <section key={g.label || gi} aria-label={g.label || 'Main'}>
                <h3 className="px-1 pb-1 text-[11px] font-bold uppercase tracking-[0.08em] text-slate-500">{g.label || 'Main'}</h3>
                <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
                  {g.items.map(it => it.children?.length ? (
                    <div key={it.id}>
                      <p className="px-3 pt-2.5 pb-1 text-xs font-bold text-slate-500">{it.label}</p>
                      {it.children.map(c => <MoreRow key={c.id} id={c.id} label={c.label} active={active === c.id} onChoose={choose} />)}
                    </div>
                  ) : (
                    <MoreRow key={it.id} id={it.id} label={it.label} icon={it.icon} active={active === it.id} onChoose={choose} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        </BottomSheet>
      )}
    </>
  );
};

const MoreRow: React.FC<{ id: string; label: string; icon?: React.ElementType; active: boolean; onChoose: (id: string) => void }> = ({ id, label, icon: Icon, active, onChoose }) => {
  const line = describeNav(id);
  return (
    <button type="button" onClick={() => onChoose(id)} aria-current={active ? 'page' : undefined}
      className={`w-full min-h-[48px] flex items-start gap-3 px-3 py-2.5 text-left ${active ? 'bg-blue-50' : 'bg-white hover:bg-slate-50'}`}>
      {Icon ? <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${active ? 'text-blue-700' : 'text-slate-500'}`} strokeWidth={1.9} aria-hidden="true" /> : <span className="w-5 shrink-0" aria-hidden="true" />}
      <span className="min-w-0">
        <span className={`block text-[15px] font-semibold ${active ? 'text-blue-700' : 'text-slate-900'}`}>{label}</span>
        {line && <span className="block text-[13px] text-slate-600 mt-0.5">{line}</span>}
      </span>
    </button>
  );
};
