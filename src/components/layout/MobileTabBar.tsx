import React, { useEffect } from 'react';
import { useKeyboardOpen, useModalOpen } from '../../lib/useKeyboardOpen';

export interface MobileTabItem { id: string; label: string; icon: React.ElementType; active: boolean; badge?: number }

/** The bar's height without the safe area (kept in step with the spacer DashboardShell puts under the page). */
export const MOBILE_TAB_BAR_PX = 64;

/**
 * The five phone tabs of a role (docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md §5.1), fixed at the bottom of the
 * screen below 1024 px, the client portal's tab bar for staff. It steps out of the way while the on-screen keyboard is open or a dialog is
 * open, so it never covers a form or a dialog's buttons. Sets --tabbar-h on the page so other fixed things (the test-site banner) sit above it.
 */
export const MobileTabBar: React.FC<{ tabs: MobileTabItem[]; onSelect: (id: string) => void }> = ({ tabs, onSelect }) => {
  const keyboard = useKeyboardOpen();
  const modal = useModalOpen();
  const hidden = keyboard || modal;
  useEffect(() => {
    const root = document.documentElement;
    const desktop = typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1024px)').matches;
    root.style.setProperty('--tabbar-h', hidden || desktop ? '0px' : `${MOBILE_TAB_BAR_PX}px`);
    return () => { root.style.removeProperty('--tabbar-h'); };
  }, [hidden]);
  return (
    <nav aria-label="Quick navigation" hidden={hidden}
      className="lg:hidden fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
      <ul className="grid grid-cols-5" style={{ height: MOBILE_TAB_BAR_PX }}>
        {tabs.map(t => {
          const Icon = t.icon;
          return (
            <li key={t.id} className="min-w-0">
              <button type="button" onClick={() => onSelect(t.id)} aria-current={t.active ? 'page' : undefined}
                className={`relative flex h-full w-full min-h-[44px] flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium leading-tight ${t.active ? 'text-blue-700' : 'text-slate-600'}`}>
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span className="max-w-full truncate">{t.label}</span>
                {!!t.badge && (
                  <span className="absolute right-[22%] top-1.5 min-w-[18px] rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white" aria-label={`${t.badge} waiting`}>
                    {t.badge > 99 ? '99+' : t.badge}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};
