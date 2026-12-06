import { useEffect } from 'react';

/**
 * The test environment's marker (docs/TESTING_ENVIRONMENT.md): on a staging build (VITE_CRM_ENVIRONMENT=staging) every page shows a small
 * fixed label and the tab title starts with "[TEST] ", so nobody mistakes it for the live CRM. Production builds render nothing.
 * The label floats at the bottom centre and lets clicks through, so it never covers or blocks a control.
 */
const TEXT = 'TEST ENVIRONMENT — made-up data; messages go to the test inbox';

export function environmentBannerText(env: string | undefined): string | null {
  return (env ?? '').trim().toLowerCase() === 'staging' ? TEXT : null;
}

function currentEnvironment(): string | undefined {
  try { return import.meta.env?.VITE_CRM_ENVIRONMENT; } catch { return undefined; }
}

export function EnvironmentBanner() {
  const text = environmentBannerText(currentEnvironment());
  useEffect(() => {
    if (!text) return;
    const mark = () => { if (!document.title.startsWith('[TEST] ')) document.title = `[TEST] ${document.title}`; };
    mark();
    // screens change the title as people move around: keep the mark on it
    const head = document.querySelector('title');
    const watch = head ? new MutationObserver(mark) : null;
    if (head && watch) watch.observe(head, { childList: true, characterData: true, subtree: true });
    return () => watch?.disconnect();
  }, [text]);
  if (!text) return null;
  return (
    <div role="status" aria-label="Test environment"
      className="pointer-events-none fixed left-1/2 z-[9999] max-w-[95vw] -translate-x-1/2 truncate rounded-full border border-amber-300 bg-amber-100/95 px-3 py-1 text-[11px] font-semibold text-amber-900 shadow-sm"
      style={{ bottom: 'calc(var(--tabbar-h, 0px) + 0.5rem)', paddingBottom: 'max(0.25rem, env(safe-area-inset-bottom))' }}>
      <span className="sm:hidden">TEST ENVIRONMENT</span>
      <span className="hidden sm:inline">{text}</span>
    </div>
  );
}
