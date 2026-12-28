import React, { useState, useEffect, useCallback } from 'react';
import {
  TrendingUp, DollarSign, Receipt, FileText,
  ShieldCheck, LayoutDashboard
} from 'lucide-react';
import type { CompanyOverview, DepartmentFinance, FinanceSummary } from '../../../../shared/contracts';
import { useAuth } from '../../../context/AuthContext';
import { ActiveTab } from '../../layout/Sidebar';
import { dashboardApi, financeApi, invoicesApi } from '../../../lib/api/endpoints';
import { userMessage } from '../../../lib/feedback/errors';
import { ErrorBanner } from '../../support-member/SupportParts';
import { money, SummaryCards, useFinanceRefresh } from '../../accounts/finance/FinanceBits';
import { AccountsDepartmentIncome } from '../../accounts/finance/AccountsDepartmentIncome';
import { AccountsExpenses } from '../../accounts/finance/AccountsExpenses';
import { AccountsInvoices } from '../../accounts/AccountsInvoices';
import { AccountsConfirmations } from '../../accounts/AccountsConfirmations';
import { KpiStrip } from '../../superadmin/CompanyOverview';
import { PartPaymentsView } from '../../payments/PartPaymentsView';
import { OnlinePayments } from '../../accounts/OnlinePayments';

interface AccountsDepartmentPanelProps {
  activeTab?: ActiveTab;
}

/** The Indian financial year (April to March) and quarter that today falls in. */
function currentFinancialPeriod(now = new Date()) {
  const month = now.getMonth(); // 0 = January
  const startYear = month >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return {
    year: `${startYear}-${String(startYear + 1).slice(2)}`,
    quarter: Math.floor(((month + 9) % 12) / 3) + 1
  };
}

/**
 * Accounts Department as the Super Admin opens it from the Departments panel.
 * Every figure comes from the same database functions as the Super Admin Overview and the Accounts staff
 * dashboard (accounts_finance_summary, accounts_finance_by_department, dashboard_company_overview, the invoice list),
 * so a payment or expense recorded anywhere shows up here and there. Nothing on this screen is stored in the browser.
 */
/** Verified payments plus the income Accounts added by hand (20270421000100); Other is a classification, not a business department. */
function incomeNoteOf(summary: FinanceSummary, departments: DepartmentFinance[] | null): string {
  const verified = summary.verifiedCount ?? summary.incomeCount;
  const parts = [`${verified} verified payment${verified === 1 ? '' : 's'}`];
  if (summary.manualCount) parts.push(`${summary.manualCount} added manually (${money(summary.manualIncome ?? 0)})`);
  const n = departments ? departments.filter(d => !d.isOther).length : null;
  return `${parts.join(' + ')}${n !== null ? ` across ${n} business department${n === 1 ? '' : 's'}${departments!.some(d => d.isOther) ? ' and Other' : ''}` : ''}`;
}

export const AccountsDepartmentPanel: React.FC<AccountsDepartmentPanelProps> = ({
  activeTab = 'dashboard'
}) => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';

  // Internal tab state: 'overview' | 'income' | 'expense' | 'invoice'
  const [internalTab, setInternalTab] = useState<'overview' | 'income' | 'expense' | 'invoice'>('overview');

  const [summary, setSummary] = useState<FinanceSummary | null>(null);
  const [departments, setDepartments] = useState<DepartmentFinance[] | null>(null);
  const [invoiceCount, setInvoiceCount] = useState<number | null>(null);
  // the Super Admin's own company figures: the very payload the Overview page shows (Super Admin only)
  const [company, setCompany] = useState<CompanyOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    Promise.all([
      financeApi.summary(),
      financeApi.departments(),
      invoicesApi.list({ pageSize: 1 }),
      isSuperAdmin ? dashboardApi.company() : Promise.resolve(null)
    ]).then(
      ([s, d, inv, c]) => {
        setSummary(s);
        setDepartments(d);
        setInvoiceCount(inv.total);
        setCompany(c);
        setError(null);
      },
      e => setError(userMessage(e))
    );
  }, [isSuperAdmin]);
  useEffect(load, [load]);
  // payments, expenses and invoices changed somewhere in the app, or the tab was shown again
  useFinanceRefresh(load);

  // Sync with Sidebar activeTab
  useEffect(() => {
    if (activeTab === 'income') {
      setInternalTab('income');
    } else if (activeTab === 'expense') {
      setInternalTab('expense');
    } else if (activeTab === 'invoice') {
      setInternalTab('invoice');
    } else if (activeTab === 'dashboard') {
      setInternalTab('overview');
    }
  }, [activeTab]);

  const period = currentFinancialPeriod();
  const noRecords = !!summary && summary.incomeCount === 0 && summary.expenseCount === 0;

  // Customers Sales sent to Accounts: business name list, details in a pop-up with the Confirm button.
  if (activeTab === 'confirmations') return <AccountsConfirmations />;
  // Part-paid customers: the accountant follows up the balance.
  if (activeTab === 'part_payments') return <PartPaymentsView mode="accounts" />;
  // Quotations clients paid online, and the set-up (the database lets the Super Admin change it).
  if (activeTab === 'online_payments') return <OnlinePayments />;

  return (
    <div className="space-y-6 animate-fade-in font-sans">

      {/* 1. CLEAN MODERN HEADER */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-xs relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs shrink-0">
              <DollarSign className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-bold font-heading text-slate-900 tracking-tight">
                  Accounts Department
                </h1>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Financial Headquarters
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Centralized financial intelligence &bull; Income analysis, corporate expenditure, and GST invoicing.
              </p>
            </div>
          </div>

          {/* Access Authority Indicator */}
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs font-mono shrink-0">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="text-slate-600">Access:</span>
            <strong className="text-slate-800">{user?.name || 'Accounts Head'}</strong>
            <span className="text-slate-400 text-[11px]">({user?.role})</span>
          </div>
        </div>

        {/* 2. MODERN SEGMENTED TABS */}
        <div className="flex items-center gap-1.5 mt-5 pt-4 border-t border-slate-100 overflow-x-auto">
          <button
            onClick={() => setInternalTab('overview')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
              internalTab === 'overview'
                ? 'bg-slate-900 text-white shadow-xs'
                : 'bg-slate-50 hover:bg-slate-100 text-slate-600'
            }`}
          >
            <LayoutDashboard className="w-3.5 h-3.5 text-emerald-400" />
            <span>Overview &amp; Analytics</span>
          </button>

          <button
            onClick={() => setInternalTab('income')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
              internalTab === 'income'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-slate-50 hover:bg-slate-100 text-slate-600'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>Department Income</span>
            {departments && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-white/20 text-white">
                {departments.filter(d => !d.isOther).length}
              </span>
            )}
          </button>

          <button
            onClick={() => setInternalTab('expense')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
              internalTab === 'expense'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'bg-slate-50 hover:bg-slate-100 text-slate-600'
            }`}
          >
            <Receipt className="w-3.5 h-3.5" />
            <span>Expenses</span>
          </button>

          <button
            onClick={() => setInternalTab('invoice')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold transition-all shrink-0 cursor-pointer ${
              internalTab === 'invoice'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-slate-50 hover:bg-slate-100 text-slate-600'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Invoices &amp; Quotations</span>
            {invoiceCount !== null && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-white/20 text-white">
                {invoiceCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}

      {/* 3. ACCOUNTS OVERVIEW: 2-TIER REVENUE INTELLIGENCE & RECENT ACTIVITY */}
      {internalTab === 'overview' && (
        <div className="space-y-6 animate-fade-in">

          {/* TIER 1: CORPORATE REVENUE INTELLIGENCE BANNER */}
          <div className="bg-gradient-to-r from-white via-cyan-50/25 to-emerald-50/35 rounded-3xl border border-slate-200/90 p-6 sm:p-8 shadow-2xs relative overflow-hidden">

            {/* 3D Glass Analytics Graphic (decorative) */}
            <div className="hidden lg:block absolute right-8 -bottom-1 pointer-events-none opacity-85 select-none" aria-hidden="true">
              <svg width="220" height="135" viewBox="0 0 220 135" fill="none" xmlns="http://www.w3.org/2000/svg">
                {/* Bar 1 */}
                <rect x="20" y="70" width="30" height="65" rx="8" fill="url(#bar-g1)" />
                <ellipse cx="35" cy="70" rx="15" ry="6" fill="#A7F3D0" />
                {/* Bar 2 */}
                <rect x="70" y="45" width="30" height="90" rx="8" fill="url(#bar-g2)" />
                <ellipse cx="85" cy="45" rx="15" ry="6" fill="#6EE7B7" />
                {/* Bar 3 */}
                <rect x="120" y="20" width="30" height="115" rx="8" fill="url(#bar-g3)" />
                <ellipse cx="135" cy="20" rx="15" ry="6" fill="#34D399" />
                {/* Bar 4 */}
                <rect x="170" y="55" width="30" height="80" rx="8" fill="url(#bar-g4)" />
                <ellipse cx="185" cy="55" rx="15" ry="6" fill="#FFBE89" />
                <defs>
                  <linearGradient id="bar-g1" x1="20" y1="70" x2="50" y2="135" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#FFBE89" stopOpacity="0.75" />
                    <stop stopColor="#60A5FA" stopOpacity="0.4" />
                  </linearGradient>
                  <linearGradient id="bar-g2" x1="70" y1="45" x2="100" y2="135" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#6EE7B7" stopOpacity="0.85" />
                    <stop stopColor="#10B981" stopOpacity="0.5" />
                  </linearGradient>
                  <linearGradient id="bar-g3" x1="120" y1="20" x2="150" y2="135" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#34D399" stopOpacity="0.9" />
                    <stop stopColor="#059669" stopOpacity="0.65" />
                  </linearGradient>
                  <linearGradient id="bar-g4" x1="170" y1="55" x2="200" y2="135" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#FFBE89" stopOpacity="0.8" />
                    <stop stopColor="#4E8A5E" stopOpacity="0.45" />
                  </linearGradient>
                </defs>
              </svg>
            </div>

            <div className="relative z-10 flex flex-col md:flex-row md:items-start justify-between gap-6">
              <div className="space-y-2 max-w-2xl">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold font-mono bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  <span>CORPORATE REVENUE INTELLIGENCE</span>
                </div>
                <h2 className="text-xl sm:text-2xl lg:text-3xl font-extrabold font-heading text-slate-900 tracking-tight">
                  Department-Wise Income &amp; Earnings Overview
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                  Consolidated financial statement displaying gross income, operating expenses, and net profit margins across all active operating business units.
                </p>
              </div>

              {/* Fiscal Year & Quarter (worked out from today's date) */}
              <div className="flex flex-col md:items-end gap-1.5 shrink-0">
                <span className="text-[10px] font-mono font-semibold uppercase tracking-wider text-slate-400">
                  FINANCIAL YEAR {period.year}
                </span>
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 shadow-2xs">
                  Quarter {period.quarter}
                </span>
              </div>
            </div>
          </div>

          {/* 3 CLEAN PASTEL METRIC CARDS: verified payments and recorded expenses, the whole company */}
          <SummaryCards
            summary={summary}
            incomeNote={summary ? incomeNoteOf(summary, departments) : ''}
            expenseNote={summary ? `${summary.expenseCount} expense record${summary.expenseCount === 1 ? '' : 's'}${summary.expensesPending > 0 ? `, ${money(summary.expensesPending)} still pending` : ''}` : ''}
            netNote="Total gross income minus total expenses"
          />

          {noRecords && (
            <p className="text-sm text-slate-500 bg-white border border-dashed border-slate-300 rounded-2xl px-5 py-4" role="status">
              No financial records yet. Income appears here as soon as Accounts verifies a customer payment, and expenses as soon as they are added under Expenses.
            </p>
          )}

          {/* This month: the Super Admin Overview's own strip, from the same database call */}
          {company && <KpiStrip d={company} />}

        </div>
      )}

      {/* 4. SUB-VIEWS: the same screens the Accounts team works in, on the real records */}
      {internalTab === 'income' && <AccountsDepartmentIncome />}

      {internalTab === 'expense' && <AccountsExpenses />}

      {internalTab === 'invoice' && <AccountsInvoices />}

    </div>
  );
};
