import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * On a phone (below 768 px) the children fold behind a "Show …" button, so the list a person came for is on the first screen;
 * from 768 px up they always show and the button is hidden. Pure CSS breakpoint: no resize listener.
 */
export const PhoneFold: React.FC<{ label: string; testId?: string; children: React.ReactNode }> = ({ label, testId, children }) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-expanded={open} data-testid={testId ? `${testId}-toggle` : undefined} onClick={() => setOpen(o => !o)}
        className="md:hidden inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-200 bg-white text-sm font-semibold text-slate-700">
        {open ? `Hide ${label}` : `Show ${label}`}
        <ChevronDown className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      <div className={open ? '' : 'hidden md:block'} data-testid={testId}>{children}</div>
    </>
  );
};

/** A row of filter chips: one swipeable line on a phone, wrapping from 640 px up. */
export const chipRow = 'flex flex-nowrap overflow-x-auto sm:flex-wrap pb-1 sm:pb-0 [&>*]:shrink-0';
