import React from 'react';
import type { ProposalInsightSection, ProposalInsights } from '../../../shared/contracts';
import { tcInput } from '../telecaller/ui';

const KEYS: { key: ProposalInsightSection; label: string }[] = [
  { key: 'strengths', label: 'Business strengths (verified)' },
  { key: 'weaknesses', label: 'Verified weaknesses' },
  { key: 'opportunities', label: 'Improvement opportunities' },
  { key: 'competitors', label: 'Competitor analysis' },
  { key: 'recommendations', label: 'Recommended services' },
  { key: 'requirements', label: 'Additional business requirements' }
];

export type InsightText = { overview: string; hidden: ProposalInsightSection[] } & Record<ProposalInsightSection, string>;
export const toText = (i: ProposalInsights): InsightText => ({
  overview: i.overview ?? '', hidden: i.hidden ?? [],
  ...(Object.fromEntries(KEYS.map(k => [k.key, (i[k.key] ?? []).join('\n')])) as Record<ProposalInsightSection, string>)
});
export const fromText = (t: InsightText): ProposalInsights => {
  const list = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 6).map(x => x.slice(0, 300));
  return { overview: t.overview.trim().slice(0, 600), hidden: t.hidden, ...Object.fromEntries(KEYS.map(k => [k.key, list(t[k.key])])) };
};

/** The editable business insights: one point per line. Used by the proposal of a quotation and by the client's saved research. */
export const InsightFields: React.FC<{ idPrefix: string; text: InsightText; onChange: (t: InsightText) => void }> = ({ idPrefix, text, onChange }) => (
    <>
      <label className="block"><span className="text-xs font-medium text-slate-600">Overview</span>
        <textarea className={`${tcInput} min-h-[60px]`} maxLength={600} value={text.overview} onChange={e => onChange({ ...text, overview: e.target.value })} /></label>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {KEYS.map(k => {
          const shown = !text.hidden.includes(k.key);
          return (
            <div key={k.key} className={shown ? '' : 'opacity-70'}>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={`${idPrefix}-${k.key}`} className="text-xs font-medium text-slate-600">{k.label}</label>
                <label className="flex items-center gap-1 text-[11px] text-slate-600"><input type="checkbox" className="rounded border-slate-300" checked={shown}
                  onChange={e => onChange({ ...text, hidden: e.target.checked ? text.hidden.filter(x => x !== k.key) : [...text.hidden, k.key] })} /> Show in proposal</label>
              </div>
              <textarea id={`${idPrefix}-${k.key}`} className={`${tcInput} min-h-[100px]`} value={text[k.key]} onChange={e => onChange({ ...text, [k.key]: e.target.value })} />
            </div>
          );
        })}
      </div>
    </>
);
