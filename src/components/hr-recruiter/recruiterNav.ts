import { BarChart3, CalendarClock, LayoutDashboard, Phone, Users } from 'lucide-react';
import type { RecruiterPage } from './RecruiterDashboard';

/**
 * The HR Recruiter's five phone tabs (project 4, docs/superpowers/specs/2026-12-06-remaining-role-menus-proposal.md, approved by the owner):
 * Home · Calls · Candidates · Interviews · Reports. The desktop menu stays as it is (Work, Recruitment, Management, Communication).
 */
export const RECRUITER_PHONE_TABS: { id: RecruiterPage; label: string; icon: React.ElementType }[] = [
  { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
  { id: 'calls', label: 'Calls', icon: Phone },
  { id: 'applications', label: 'Candidates', icon: Users },
  { id: 'interviews', label: 'Interviews', icon: CalendarClock },
  { id: 'reports', label: 'Reports', icon: BarChart3 }
];
