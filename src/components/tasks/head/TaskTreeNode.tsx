import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { TaskNode } from '../../../lib/workTasks';
import { fmtDate, fmtDateTime, ProgressBar, StatusPill } from '../TaskParts';

const ROLE: Record<string, string> = { OPERATIONS_HEAD: 'CEO', DEPARTMENT_HEAD: 'Department Head', TEAM_HEAD: 'Team Lead', TEAM_MEMBER: 'Team Member' };

/**
 * One task and everything below it: Operations Head -> Department Head -> Team Lead -> Team Member. Each level shows the actual assignee, who
 * delegated it, the instructions, the dates, the progress, the status and the latest update. Read from task_hierarchy (nothing is computed here).
 */
export const TaskTreeNode: React.FC<{ node: TaskNode; depth?: number; onOpen?: (taskId: string) => void }> = ({ node, depth = 0, onOpen }) => {
  const [open, setOpen] = useState(depth < 1);
  const kids = node.children ?? [];
  return (
    <li className={depth ? 'ml-4 border-l-2 border-slate-100 pl-3' : ''} data-testid="task-node">
      <div className="py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <span className="text-[13px] font-bold text-slate-900">{node.assignee.name}</span>
            <span className="ml-1.5 text-[11px] text-slate-500">{ROLE[node.assignee.role] ?? node.assignee.role}{node.team ? ` · ${node.team}` : ''}</span>
            {node.handling === 'SELF' ? <span className="ml-2 text-[10px] font-bold uppercase text-emerald-700">Working on it personally</span> : null}
          </div>
          <span className="flex items-center gap-2">
            {onOpen && depth > 0 ? <button type="button" className="text-[11px] font-bold text-blue-700 hover:underline" onClick={() => onOpen(node.id)} data-testid="node-details">View details</button> : null}
            <StatusPill status={node.status} />
          </span>
        </div>
        {depth === 0 ? <p className="text-[13px] font-semibold text-slate-800 mt-0.5">{node.title}</p> : null}
        {node.assignmentNote ? <p className="text-[12px] text-slate-700 mt-0.5">{node.assignmentNote}</p> : depth === 0 && node.description ? <p className="text-[12px] text-slate-600 mt-0.5 whitespace-pre-line">{node.description}</p> : null}
        <div className="mt-1 flex items-center gap-2">
          <div className="flex-1 max-w-xs"><ProgressBar value={node.progress} label={`Progress of ${node.assignee.name}`} /></div>
          <span className="text-[11px] font-bold text-slate-700">{node.progress}%</span>
        </div>
        <p className="mt-1 text-[11px] text-slate-500">
          Delegated by {node.assignedBy.name} on {fmtDate(node.assignedAt)}
          {node.dueDate ? ` · due ${fmtDate(node.dueDate)}` : ''}
          {node.completedAt ? ` · completed ${fmtDateTime(node.completedAt)}` : ''}
        </p>
        {node.latestUpdate ? <p className="mt-1 text-[11px] text-slate-600"><strong>Latest:</strong> {node.latestUpdate.note} ({fmtDateTime(node.latestUpdate.at)})</p> : null}
        {kids.length ? (
          <button type="button" className="mt-1 inline-flex items-center gap-1 text-[12px] font-bold text-blue-700" aria-expanded={open} onClick={() => setOpen(o => !o)}>
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden="true" />
            {open ? 'Hide' : 'Show'} {kids.length} {kids.length === 1 ? 'person' : 'people'} below
          </button>
        ) : null}
      </div>
      {open && kids.length ? <ul>{kids.map(k => <TaskTreeNode key={k.id} node={k} depth={depth + 1} onOpen={onOpen} />)}</ul> : null}
    </li>
  );
};
