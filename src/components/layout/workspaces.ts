import type React from 'react';
import {
  Bell, CalendarCheck, CalendarClock, CalendarDays, CheckSquare, ClipboardList, FileSignature, FileText, Home, Languages, LifeBuoy, ListChecks, MapPinned,
  MessageCircle, PackageCheck, PhoneCall, Plus, Receipt, Settings, Target, Users, PhoneOutgoing, Gauge, FileUp, ClipboardCheck, UsersRound, TrendingUp, SlidersHorizontal, Headset, Wallet, ArrowRightLeft, BadgeIndianRupee, Landmark, FolderOpen, Building2, Sparkles, Workflow, ShieldCheck, Megaphone, Microscope, Mail, Percent
} from 'lucide-react';

/**
 * The workspaces every role menu is built from (docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md §5.1): one name,
 * one icon and one address segment per kind of work, so the same thing is called the same everywhere. A role menu
 * (src/components/layout/roleNav.ts) picks the workspaces a role has and the tabs inside each. Navigation only: what anyone may see is
 * decided by the database.
 *
 * Segments never reuse an old address with a different meaning: "tasks" meant the Lead Pipeline on the Business Associate dashboard and the
 * calling sheets on the Telecaller's, so it stays an alias of those and work tasks are "my-tasks".
 */
export type WorkspaceId =
  | 'home' | 'pipeline' | 'demos' | 'crocodial' | 'field-visits' | 'my-tasks' | 'customers' | 'follow-ups' | 'quotations' | 'project-scope'
  | 'calendar' | 'subscriptions' | 'invoices' | 'service-delivery' | 'daily-reports' | 'demo-languages' | 'chat' | 'notifications'
  | 'raise-issue' | 'settings' | 'add-lead'
  // Business Associate: the client research list (its old address, /research, is kept)
  | 'research'
  // Business Associate: when demos can be booked with them (migration 20270419000100)
  | 'availability'
  // Telecaller (pull request 1.2)
  | 'calling-lists' | 'my-leads' | 'my-performance'
  // managers (pull requests 1.3, 1.4)
  | 'lead-assignment' | 'team-tasks' | 'team' | 'reports' | 'sales-settings'
  // Support (pull request 1.4)
  | 'support-desk' | 'billing' | 'client-handover'
  // Department Head variants (project 4)
  | 'payments' | 'finance' | 'client-portal'
  // Super Admin (project 4)
  | 'company' | 'ai-studio' | 'automations' | 'governance' | 'communication'
  // Super Admin: the reports HR sent about AI Studio (migration 20270719000100)
  | 'hr-ai-studio-reviews'
  // Accounts: GST and the finance e-mails as their own entries (migration 20270421000100)
  | 'gst' | 'finance-email'
  // Accounts: Salary Management (migration 20270721000200)
  | 'salary'
  // Amuwa Design Studio's Department Head: Upload Invoice (migration 20270722000100)
  | 'design-invoices';

export interface WorkspaceDef { label: string; segment: string; icon: React.ElementType }

export const WORKSPACES: Record<WorkspaceId, WorkspaceDef> = {
  home: { label: 'Home', segment: '', icon: Home },
  pipeline: { label: 'Sales pipeline', segment: 'pipeline', icon: Target },
  // Appointo V1 (docs/superpowers/specs/2026-12-08-appointo-design.md): the demo-booking workspace; its address stays /demos
  demos: { label: 'Appointo', segment: 'demos', icon: CalendarClock },
  crocodial: { label: 'Crocodial', segment: 'crocodial', icon: PhoneCall },
  'field-visits': { label: 'Field visits', segment: 'field-visits', icon: MapPinned },
  'my-tasks': { label: 'My tasks', segment: 'my-tasks', icon: CheckSquare },
  customers: { label: 'Customers', segment: 'customers', icon: Users },
  'follow-ups': { label: 'Customer follow-ups', segment: 'follow-ups', icon: ListChecks },
  quotations: { label: 'Quotations', segment: 'quotations', icon: FileText },
  'project-scope': { label: 'Project scope', segment: 'project-scope', icon: FileSignature },
  calendar: { label: 'Calendar', segment: 'calendar', icon: CalendarDays },
  subscriptions: { label: 'Subscriptions', segment: 'subscriptions', icon: Receipt },
  invoices: { label: 'Invoices', segment: 'invoices', icon: FileText },
  'service-delivery': { label: 'Service delivery', segment: 'service-delivery', icon: PackageCheck },
  'daily-reports': { label: 'Daily reports', segment: 'work-reports', icon: ClipboardList },
  'demo-languages': { label: 'Demo languages', segment: 'my-languages', icon: Languages },
  chat: { label: 'Chat', segment: 'chat', icon: MessageCircle },
  notifications: { label: 'Notifications', segment: 'notifications', icon: Bell },
  'raise-issue': { label: 'Raise an issue', segment: 'raise-issue', icon: LifeBuoy },
  settings: { label: 'Settings', segment: 'settings', icon: Settings },
  'add-lead': { label: 'Add lead', segment: 'add-lead', icon: Plus },
  research: { label: 'Business research', segment: 'research', icon: Microscope },
  availability: { label: 'My availability', segment: 'availability', icon: CalendarCheck },
  // the contact sheets a Department Head gives a Telecaller to call (was "Tasks" on the Telecaller's menu)
  'calling-lists': { label: 'Calling lists', segment: 'calling-lists', icon: PhoneOutgoing },
  'my-leads': { label: 'My leads', segment: 'my-leads', icon: Target },
  'my-performance': { label: 'My performance', segment: 'my-performance', icon: Gauge },
  'lead-assignment': { label: 'Lead assignment', segment: 'lead-assignment', icon: FileUp },
  'team-tasks': { label: 'Team tasks', segment: 'team-tasks', icon: ClipboardCheck },
  team: { label: 'Team', segment: 'team', icon: UsersRound },
  reports: { label: 'Reports', segment: 'reports', icon: TrendingUp },
  'sales-settings': { label: 'Sales settings', segment: 'sales-settings', icon: SlidersHorizontal },
  'support-desk': { label: 'Support desk', segment: 'support-desk', icon: Headset },
  billing: { label: 'Billing and renewals', segment: 'billing', icon: Wallet },
  'client-handover': { label: 'Client handover', segment: 'client-handover', icon: ArrowRightLeft },
  payments: { label: 'Payments', segment: 'payments', icon: BadgeIndianRupee },
  finance: { label: 'Finance', segment: 'finance', icon: Landmark },
  'client-portal': { label: 'Client portal', segment: 'client-portal', icon: FolderOpen },
  company: { label: 'Company', segment: 'company', icon: Building2 },
  'ai-studio': { label: 'AI Studio', segment: 'ai-studio', icon: Sparkles },
  'hr-ai-studio-reviews': { label: 'HR Reviews of AI Studio', segment: 'hr-ai-studio-reviews', icon: ClipboardCheck },
  automations: { label: 'Automations', segment: 'automations', icon: Workflow },
  governance: { label: 'Governance', segment: 'governance', icon: ShieldCheck },
  communication: { label: 'Communication', segment: 'communication', icon: Megaphone },
  gst: { label: 'GST', segment: 'gst', icon: Percent },
  'finance-email': { label: 'Finance Email', segment: 'finance-email', icon: Mail },
  salary: { label: 'Salary Management', segment: 'salary-management', icon: Wallet },
  'design-invoices': { label: 'Upload Invoice', segment: 'upload-invoice', icon: FileUp }
};
