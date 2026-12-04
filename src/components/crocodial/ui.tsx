import React from 'react';

/**
 * The look of Super Admin > Crocodial Integration: white surfaces with hairline borders, one blue accent, muted status badges and controls of
 * one height (36px, 32px in a row). Kept local to the Crocodial pages so the rest of the app's shared buttons and inputs are unchanged.
 */
const focus = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#315BEF]/40 focus-visible:ring-offset-1';
const base = `inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed ${focus}`;
export const ui = {
  btn: {
    primary: `${base} h-9 px-3.5 text-[13px] bg-[#315BEF] text-white shadow-[0_1px_2px_rgba(49,91,239,.25)] hover:bg-[#2649D6] disabled:bg-[#315BEF]/40 disabled:shadow-none`,
    secondary: `${base} h-9 px-3.5 text-[13px] border border-slate-300 bg-white text-[#172033] shadow-[0_1px_2px_rgba(16,24,40,.04)] hover:bg-slate-50 disabled:opacity-50`,
    secondarySm: `${base} h-8 px-3 text-xs border border-slate-300 bg-white text-[#172033] shadow-[0_1px_2px_rgba(16,24,40,.04)] hover:bg-slate-50 disabled:opacity-50`,
    ghostSm: `${base} h-8 px-2.5 text-xs text-[#64748B] hover:bg-slate-100 hover:text-[#172033] disabled:opacity-50`,
    dangerSm: `${base} h-8 px-3 text-xs border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 disabled:opacity-50`,
    successSm: `${base} h-8 px-3 text-xs bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50`,
    link: `font-medium text-[#315BEF] hover:underline disabled:opacity-50 disabled:no-underline ${focus} rounded-sm`
  },
  select: `h-9 w-full min-w-0 appearance-none rounded-lg border border-slate-300 bg-white bg-[url("data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2024%2024'%20fill='none'%20stroke='%2394A3B8'%20stroke-width='2'%20stroke-linecap='round'%20stroke-linejoin='round'%3E%3Cpath%20d='m6%209%206%206%206-6'/%3E%3C/svg%3E")] bg-[length:16px] bg-[right_0.625rem_center] bg-no-repeat pl-3 pr-9 text-sm text-[#172033] focus:outline-none focus:ring-2 focus:ring-[#315BEF]/30 focus:border-[#315BEF] disabled:bg-slate-50 disabled:text-slate-400`,
  input: `h-9 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-sm text-[#172033] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#315BEF]/30 focus:border-[#315BEF]`,
  panel: 'rounded-lg border border-[#E5EAF1] bg-slate-50/70 p-4',
  muted: 'text-[#64748B]'
};

export type Tone = 'success' | 'warning' | 'danger' | 'neutral' | 'info';
const TONE: Record<Tone, string> = {
  success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  warning: 'bg-amber-50 text-amber-800 border-amber-200',
  danger: 'bg-rose-50 text-rose-700 border-rose-200',
  neutral: 'bg-slate-100 text-slate-600 border-slate-200',
  info: 'bg-blue-50 text-[#315BEF] border-blue-200'
};
/** A status badge: a dot and a short word. The text is the status itself (tests and screen readers read it). */
export const Badge: React.FC<{ tone: Tone; children: React.ReactNode; title?: string }> = ({ tone, children, title }) => (
  <span title={title} className={`inline-flex items-center gap-1.5 h-[22px] px-2 rounded-full border text-xs font-medium whitespace-nowrap ${TONE[tone]}`}>
    <span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden />{children}
  </span>
);

/** A step of the set-up inside a connection: number, title, one line of explanation and its main action on the right. */
export const Step: React.FC<{ n?: number | string; title: string; hint?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; testId?: string; branch?: string; className?: string }> = ({ n, title, hint, action, children, testId, branch, className = '' }) => (
  <section className={`border-t border-[#E5EAF1] px-4 py-6 sm:px-6 min-w-0 ${className}`} data-testid={testId} data-branch={branch}>
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 gap-3">
        {n !== undefined ? <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full border border-[#E5EAF1] bg-slate-50 text-xs font-semibold text-[#64748B]" aria-hidden>{n}</span> : null}
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold leading-6 text-[#172033]">{title}</h3>
          {hint ? <div className="mt-0.5 text-[13px] text-[#64748B]">{hint}</div> : null}
        </div>
      </div>
      {action ? <div className="flex flex-wrap items-center gap-2">{action}</div> : null}
    </div>
    {children}
  </section>
);

/** A figure in a connection's overview row. */
export const Stat: React.FC<{ label: string; value: React.ReactNode; sub?: React.ReactNode; icon?: React.ReactNode }> = ({ label, value, sub, icon }) => (
  <div className="min-w-0 px-4 py-4 sm:px-6">
    <p className="flex items-center gap-1.5 text-xs text-[#64748B]">{icon}{label}</p>
    <p className="mt-1 truncate text-lg font-semibold leading-7 text-[#172033] tabular-nums">{value}{sub ? <span className="ml-1.5 text-[13px] font-normal text-[#64748B]">{sub}</span> : null}</p>
  </div>
);

/** A labelled control (the label is linked to the control by id, so getByLabel and screen readers find it). */
export const FormField: React.FC<{ label: string; htmlFor: string; children: React.ReactNode; className?: string }> = ({ label, htmlFor, children, className = '' }) => (
  <div className={`min-w-0 ${className}`}>
    <label htmlFor={htmlFor} className="mb-1.5 block text-[13px] font-medium text-slate-700">{label}</label>
    {children}
  </div>
);

/** A quiet explanation line under a form or table. */
export const Hint: React.FC<{ children: React.ReactNode; testId?: string; icon?: React.ReactNode }> = ({ children, testId, icon }) => (
  <p className="flex items-start gap-2 text-[13px] text-[#64748B]" data-testid={testId}>{icon}<span className="min-w-0">{children}</span></p>
);

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('') || '?';
