import React from 'react';
import { RefreshCw } from 'lucide-react';
import { salesPerformanceApi } from '../../lib/api/endpoints';
import { PageTitle } from '../layout/shell';
import { ROLE_LABEL } from '../sales-motivation/SalesMotivationBoard';
import { btn } from '../team-member/pipeline/shared';
import { PersonReport, type ReportSource } from './PersonReport';

/**
 * Stage 5 of the Sales performance evaluation: a person's own report. The database answers for the person who is signed in; the page sends a period and nothing else.
 */
const SOURCE: ReportSource = { report: q => salesPerformanceApi.mine(q), history: kind => salesPerformanceApi.myHistory({ kind, pageSize: 12 }) };

export const MySalesPerformance: React.FC = () => (
  <div data-testid="my-sales-performance">
    <PersonReport source={SOURCE} own notEvaluated="Your role has no Sales performance score. It is for Telecallers, Business Associates, Sales Executives and Business Partners."
      head={(r, refresh) => (
        <PageTitle title="My performance" subtitle={r?.evaluated ? [ROLE_LABEL[r.employee.salesRole], r.employee.departmentName, r.employee.teamName].filter(Boolean).join(' · ') : 'Your score out of 100, worked out from what is recorded in the CRM.'}
          actions={<button type="button" className={btn.secondary} onClick={refresh}><RefreshCw className="w-4 h-4" aria-hidden="true" /> Refresh</button>} />
      )} />
  </div>
);
