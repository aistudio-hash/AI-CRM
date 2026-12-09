import React, { useState } from 'react';
import type { PipelineCounts, SalesOhLeadFilterOptions } from '../../../shared/contracts';
import { Card } from '../tasks/head/headParts';
import { PipelineWorkspace, type PipelineSection } from '../team-member/pipeline/PipelineWorkspace';
import { Spinner } from '../team-member/pipeline/shared';
import { LeadList } from './LeadList';
import { OhLeadFilterBar, selectionLabel, useOhLeadFilter, type OhLeadSelection } from './OhLeadFilter';
import type { SalesHeadNavigate } from './SalesHeadDashboard';

/**
 * The Sales Operations Head's lead pages with the employee filter (docs/SALES_DEPARTMENT_HEAD.md, "Sales Operations Head: leads by employee").
 *   Department leads: the Lead List, starting on "All Department Leads".
 *   My leads: the pipeline's Leads page (Add lead, upload, the status tabs), starting on "My Leads". Choosing another employee view lists those leads in the
 *   Lead List instead; "My Leads" brings the pipeline page back.
 * When the filter is not available (an older database that has not had the migration, or a failure) both pages are exactly what they were.
 */
const Bar: React.FC<{ options: SalesOhLeadFilterOptions; selection: OhLeadSelection; onChange: (s: OhLeadSelection) => void }> = ({ options, selection, onChange }) => (
  <Card className="p-4"><OhLeadFilterBar options={options} selection={selection} onChange={onChange} /></Card>
);

export const OhDepartmentLeads: React.FC<{ initialFilter?: string; go: SalesHeadNavigate; onBack?: () => void }> = ({ initialFilter, go, onBack }) => {
  const f = useOhLeadFilter('department-leads', true, 'ALL');
  if (f.status === 'loading') return <Spinner label="Loading leads…" />;
  if (f.status === 'unavailable' || !f.options || !f.selection) return <LeadList initialFilter={initialFilter} go={go} onBack={onBack} />;
  return (
    <LeadList
      initialFilter={initialFilter}
      go={go}
      onBack={onBack}
      oh={f.selection}
      ohLabel={selectionLabel(f.options, f.selection)}
      ohBar={<Bar options={f.options} selection={f.selection} onChange={f.setSelection} />}
    />
  );
};

export const OhMyLeads: React.FC<{
  section: PipelineSection; counts: PipelineCounts | null; resetKey: number; onNavigate: (s: PipelineSection) => void; go: SalesHeadNavigate;
}> = ({ section, counts, resetKey, onNavigate, go }) => {
  const f = useOhLeadFilter('my-leads', section === 'leads', 'MINE');
  // the bar belongs to the list: it is hidden while the Add lead form or a lead is open
  const [onList, setOnList] = useState(true);
  const pipeline = <PipelineWorkspace section={section} counts={counts} ownOnly resetKey={resetKey} onNavigate={onNavigate} onListChange={setOnList} />;
  if (section !== 'leads') return pipeline;
  if (f.status === 'loading') return <Spinner label="Loading leads…" />;
  if (f.status === 'unavailable' || !f.options || !f.selection) return pipeline;
  const bar = <Bar options={f.options} selection={f.selection} onChange={f.setSelection} />;
  // the bar stays mounted whichever list is under it, so the keyboard focus is not lost when the employee view changes
  return (
    <div className="space-y-5">
      {onList && bar}
      {f.selection.scope === 'MINE' ? pipeline : <LeadList go={go} oh={f.selection} ohLabel={selectionLabel(f.options, f.selection)} />}
    </div>
  );
};
