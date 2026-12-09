import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock, ClipboardList, FileText, Microscope, PlusCircle } from 'lucide-react';
import { BA_STAGE_LABELS, type BaDashboardMetrics, type BaHome, type SubscriptionList } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { businessAssociateApi, pipelineApi } from '../../lib/api/endpoints';
import { useAuth } from '../../context/AuthContext';
import { PageTitle } from '../layout/shell';
import { HomeClock } from '../team-member/HomeClock';
import { MemberAnalyticsWidgets } from '../team-member/MemberAnalyticsWidgets';
import { MemberRightSidebar } from '../team-member/MemberRightSidebar';
import type { MemberWorkspaceData } from '../team-member/MemberSections';
import { Avatar, ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { Card, CardHead } from '../tasks/head/headParts';
import { EmptyState, StatCard, TemperatureBadge, dateText, dateTimeText, tcBtn } from '../telecaller/ui';
import type { BaNavigate } from './BusinessAssociateDashboard';
import { BA_CHANGED } from './ui';
import { Paged } from '../common/Paged';
import { useLiveReload } from '../../lib/useLiveReload';
import { loadBaMetrics } from './baMetrics';
import { TodayPanel } from './TodayPanel';
import { BaMetricCards } from './SyncParts';

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

interface HomeProps {
  go: BaNavigate;
  /** The member's own numbers (leads, follow-up tasks, target, today's activities). */
  workspace: MemberWorkspaceData;
  /** The lead pipeline's counts: accounts created (customers in onboarding) and payments still being collected. */
  pipelineCounts: { onboarding: { all: number }; partPayments?: number } | null;
  /** Open another page of this dashboard. */
  open: (page: 'customers' | 'subscriptions' | 'onboarding' | 'part-payments' | 'follow-ups' | 'fv-add' | 'fv-my-visits' | 'work-tasks' | 'demo-management' | 'demos') => void;
  userName: string;
  roleLabel: string;
}

/**
 * Home of the unified Sales / Business Associate dashboard: one set of numbers (a metric that both dashboards had is shown once), the next demos,
 * recent activity, the sales target and the quick actions.
 */
export const HomePage: React.FC<HomeProps> = ({ go, workspace, pipelineCounts, open, userName, roleLabel }) => {
  const { profile } = useAuth();
  const { kpis, followUps, target, activities, leadSources } = workspace;
  const [subs, setSubs] = useState<SubscriptionList | null>(null);
  const [data, setData] = useState<BaHome | null>(null);
  const [metrics, setMetrics] = useState<BaDashboardMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const firstLoad = useRef(true);
  const load = useCallback(() => {
    setError(null);
    businessAssociateApi.home().then(d => alive.current && setData(d), err => alive.current && setError(errorMessage(err)));
    // the assigned-lead and demo cards: one database function counting the same rows the Assigned Leads / Demo Management tables list.
    // The first load reuses the answer the dashboard's menu just asked for (baMetrics.ts); later reloads ask again.
    loadBaMetrics(profile?.id || '', firstLoad.current ? 10_000 : 0).then(m => { if (alive.current && m) setMetrics(m); });
    firstLoad.current = false;
    // the subscription counts are an extra: if they cannot be read the tiles show a dash, the rest of Home still works
    pipelineApi.subscriptionsList({ pageSize: 1 }).then(d => alive.current && setSubs(d), () => undefined);
  }, [profile?.id]);
  useEffect(() => {
    alive.current = true;
    load();
    const onVisible = () => document.visibilityState === 'visible' && load();
    window.addEventListener(BA_CHANGED, load);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive.current = false;
      window.removeEventListener(BA_CHANGED, load);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  // new leads, demo changes and the counts arrive without a refresh
  useLiveReload(load, ['ba_contacts', 'ba_demos']);
  const first = (profile?.fullName || '').split(' ')[0];
  return (
    <div className="space-y-6">
      <PageTitle title={`${greeting()}${first ? `, ${first}` : ''}`} subtitle="Your leads, customers, subscriptions, quotations, demos and business research." actions={<HomeClock />} />
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!data && !error && <Spinner label="Loading your day…" />}
      <TodayPanel businessAssociate={profile?.salesSubRole === 'BUSINESS_ASSOCIATE'} metrics={metrics} onOpen={open} />
      {/* (Crocodial activity and leads moved to the Crocodial workspace of the menu) */}
      {/* only Business Associates give demos: a Sales Executive sees these only while they still hold hand-overs (20270410000100) */}
      {(profile?.salesSubRole === 'BUSINESS_ASSOCIATE' || (metrics?.totalAssignedLeads ?? 0) > 0) && (
        // phones show only the key numbers below (owner, 9 Dec 2026: Home must be easy to read on a phone)
        <section aria-label="Assigned leads and demos" className="hidden md:block space-y-2">
          <h2 className="text-sm font-extrabold text-slate-900">Assigned leads and demos</h2>
          <BaMetricCards metrics={metrics} onOpen={t => go(t === 'leads' ? 'assigned-leads' : 'demo-management')} />
        </section>
      )}
      {data && (
        <>
          <section aria-label="Sales summary" className="hidden md:grid grid-cols-2 xl:grid-cols-4 gap-4">
            <StatCard label="Total Leads" value={kpis.totalLeads} tone="blue" hint={`${kpis.newLeadsThisWeek} new in the last 7 days`} onClick={() => go('leads')} />
            <StatCard label="Converted Customers" value={kpis.convertedLeads} tone="green" hint={`${kpis.conversionRate}% conversion`} onClick={() => open('customers')} />
            <StatCard label="Pending Follow-ups" value={data.followUpsDue + followUps.filter(f => f.status !== 'completed').length} tone="red"
              hint={`${data.followUpsDue} contact / lead follow-ups due · ${followUps.filter(f => f.status !== 'completed').length} scheduled tasks open`} onClick={() => open('follow-ups')} />
            <StatCard label="Accounts Created" value={pipelineCounts?.onboarding.all ?? '-'} tone="neutral" hint="Customers in onboarding" onClick={() => open('onboarding')} />
            <StatCard label="Active Subscriptions" value={subs ? subs.counts.active : '-'} tone="green" hint={subs ? `${subs.counts.notStarted} waiting for the panel` : undefined} onClick={() => open('subscriptions')} />
            <StatCard label="Pending Payments" value={pipelineCounts?.partPayments ?? '-'} tone="amber" hint="Part payments still to collect" onClick={() => open('part-payments')} />
            <StatCard label="Assigned Leads" value={data.assignedContacts} tone="blue" hint={data.newContacts ? `${data.newContacts} newly assigned` : undefined} onClick={() => go('assigned-leads')} />
            <StatCard label="Upcoming Demos" value={data.upcomingDemos} tone="blue" onClick={() => go('demos')} />
            <StatCard label="Quotations" value={data.quotationsDrafted} tone="amber" hint={`${data.quotationsAwaitingReview} AI drafts you have not reviewed`} onClick={() => go('quotation')} />
          </section>

          {/* the sales pipeline numbers (20270403000100); each opens Lead Pipeline with the same filter, counted by the same rule */}
          {data.filterCounts && (
            // the first four are the ones a phone shows
            <section aria-label="Lead pipeline" className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-6 gap-4 max-md:[&>*:nth-child(n+5)]:hidden">
              <StatCard label="Hot Leads" value={data.filterCounts.HOT ?? 0} tone="red" onClick={() => go('tasks', { filter: 'HOT' })} />
              <StatCard label="Uncontacted" value={data.filterCounts.CONTACT_PENDING ?? 0} tone="amber" onClick={() => go('tasks', { filter: 'CONTACT_PENDING' })} />
              <StatCard label="Follow-ups Due" value={data.filterCounts.FOLLOW_UP ?? 0} tone="red" onClick={() => go('tasks', { filter: 'FOLLOW_UP' })} />
              <StatCard label="Research Pending" value={data.filterCounts.RESEARCH_PENDING ?? 0} tone="neutral" onClick={() => go('tasks', { filter: 'RESEARCH_PENDING' })} />
              <StatCard label="Mediocre Leads" value={data.filterCounts.MEDIOCRE ?? 0} tone="amber" onClick={() => go('tasks', { filter: 'MEDIOCRE' })} />
              <StatCard label="Cold Leads" value={data.filterCounts.COLD ?? 0} tone="blue" onClick={() => go('tasks', { filter: 'COLD' })} />
              <StatCard label="Research Completed" value={data.filterCounts.RESEARCH_DONE ?? 0} tone="green" onClick={() => go('tasks', { filter: 'RESEARCH_DONE' })} />
              <StatCard label="Today's Demos" value={data.todaysDemos ?? 0} tone="blue" onClick={() => go('demos')} />
              <StatCard label="Completed Demos" value={data.completedDemos ?? 0} tone="green" onClick={() => go('demos')} />
              <StatCard label="Quotations Sent" value={data.quotationsSent ?? 0} tone="blue" onClick={() => go('quotation')} />
              <StatCard label="Converted" value={data.convertedContacts ?? 0} tone="green" onClick={() => go('tasks', { filter: 'CONVERTED' })} />
              <StatCard label="Conversion Rate" value={data.conversionRate == null ? '-' : `${data.conversionRate}%`} tone="green" hint="Converted of all assigned leads" onClick={() => go('tasks', { filter: 'CONVERTED' })} />
            </section>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <div className="xl:col-span-2 space-y-4">
              {data.priority && (
                <Card label="Needs attention">
                  <CardHead title="Needs attention" hint="Your leads with the most urgent next step, and why." />
                  {data.priority.length === 0 ? (
                    <EmptyState title="Nothing urgent">No hot lead is waiting, no follow-up is overdue and no demo is due today or tomorrow.</EmptyState>
                  ) : (
                    <ul className="divide-y divide-slate-100 border-t border-slate-100">
                      {data.priority.map(p => (
                        <li key={p.contactId} className="flex items-center gap-3 px-5 py-3">
                          <Avatar name={p.company || p.client} />
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-semibold text-slate-900 truncate">{p.company || p.client}{p.company ? ` · ${p.client}` : ''}</div>
                            <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2"><TemperatureBadge value={p.temperature} /><span>{p.reason}</span></div>
                          </div>
                          <button type="button" className={tcBtn.row} onClick={() => go('tasks', { contactId: p.contactId })} aria-label={`Open ${p.client}`}>Open</button>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              )}

              <Card label="Upcoming demos">
                <CardHead title="Upcoming demos" />
                {data.upcoming.length === 0 ? (
                  <EmptyState title="No demo is scheduled">Book a demo from a contact's page, or from Demo Schedule.</EmptyState>
                ) : (
                  <ul className="divide-y divide-slate-100 border-t border-slate-100">
                    {data.upcoming.map(d => (
                      <li key={d.id} className="flex items-center gap-3 px-5 py-3">
                        <Avatar name={d.client || d.title} />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-slate-900 truncate">{d.title} · {d.client}</div>
                          <div className="text-xs text-slate-500">{dateTimeText(d.startsAt)} · {d.mode === 'ONLINE' ? 'Online' : 'In person'}{d.location ? ` · ${d.location}` : ''}</div>
                        </div>
                        <button type="button" className={tcBtn.row} onClick={() => go('demos', { contactId: d.contactId })}>Open</button>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              <div className="hidden md:block">
              <Card label="Recent activity">
                <CardHead title="Recent activity" hint="The latest hand-overs and updates on your contacts." />
                {data.recent.length === 0 ? (
                  <EmptyState title="No activity yet">When a Telecaller hands a contact over, it appears here and in Tasks.</EmptyState>
                ) : (
                  <Paged items={data.recent} pageSize={5} noun="updates">{rows => (
                  <ul className="divide-y divide-slate-100 border-t border-slate-100">
                    {rows.map((e, i) => (
                      <li key={`${e.at}-${i}`} className="flex items-start justify-between gap-3 px-5 py-3 text-sm">
                        <div className="min-w-0">
                          <span className="font-semibold text-slate-900">{e.client}</span> <span className="text-slate-600">· {e.note}</span>
                          <div className="text-xs text-slate-400">{dateTimeText(e.at)}</div>
                        </div>
                        <button type="button" className={`${tcBtn.row} shrink-0`} onClick={() => go('tasks', { contactId: e.contactId })}>Open</button>
                      </li>
                    ))}
                  </ul>
                  )}</Paged>
                )}
              </Card>
              </div>
            </div>

            <div className="space-y-4 self-start">
              <div className="hidden md:block"><MemberRightSidebar userName={userName} userRole={roleLabel} target={target} activities={activities} /></div>
              <Card label="Quick actions">
                <CardHead title="Quick actions" />
                <div className="px-5 pb-5 space-y-2.5">
                  <button type="button" className={`${tcBtn.primary} w-full`} onClick={() => go('tasks')}><ClipboardList className="w-4 h-4" aria-hidden="true" /> Open Lead Pipeline</button>
                  <button type="button" className={`${tcBtn.secondary} w-full`} onClick={() => go('leads', { addLead: true })}><PlusCircle className="w-4 h-4" aria-hidden="true" /> Add Lead</button>
                  <button type="button" className={`${tcBtn.secondary} w-full`} onClick={() => go('quotation')}><FileText className="w-4 h-4" aria-hidden="true" /> Generate Quotation</button>
                  <button type="button" className={`${tcBtn.secondary} w-full`} onClick={() => go('demos', { newDemo: true })}><CalendarClock className="w-4 h-4" aria-hidden="true" /> Schedule Demo</button>
                  <button type="button" className={`${tcBtn.secondary} w-full`} onClick={() => go('research')}><Microscope className="w-4 h-4" aria-hidden="true" /> Business Research</button>
                </div>
              </Card>
              <div className="hidden md:block space-y-4">
              <MemberAnalyticsWidgets leadSources={leadSources} totalLeads={kpis.totalLeads} />
              <Card label="Where your contacts are">
                <CardHead title="Where your contacts are" hint={`As of ${dateText(data.today)}`} />
                <ul className="px-5 pb-5 space-y-2 text-sm">
                  {(Object.keys(BA_STAGE_LABELS) as (keyof typeof BA_STAGE_LABELS)[]).map(s => (
                    <li key={s} className="flex items-center justify-between">
                      <button type="button" className="text-slate-600 hover:text-blue-700 text-left" onClick={() => go('tasks', { stage: s })}>{BA_STAGE_LABELS[s]}</button>
                      <span className="font-bold text-slate-900">{data.stageCounts[s] ?? 0}</span>
                    </li>
                  ))}
                </ul>
              </Card>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
