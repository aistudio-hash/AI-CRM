import type { SupabaseClient } from '@supabase/supabase-js';
import { AccountsFinanceRepository } from '../repositories/AccountsFinanceRepository.js';
import { AccountsDeskRepository } from '../repositories/AccountsDeskRepository.js';
import { BusinessReportRepository } from '../repositories/BusinessReportRepository.js';
import { AddonInvoiceRepository } from '../repositories/AddonInvoiceRepository.js';
import { ApprovalRepository } from '../repositories/ApprovalRepository.js';
import { AuditRepository } from '../repositories/AuditRepository.js';
import { ClientRepository } from '../repositories/ClientRepository.js';
import { HrRepository } from '../repositories/HrRepository.js';
import { GeneratedInvoiceRepository } from '../repositories/GeneratedInvoiceRepository.js';
import { CustomerRepository } from '../repositories/CustomerRepository.js';
import { NotificationRepository } from '../repositories/NotificationRepository.js';
import { OrganizationRepository } from '../repositories/OrganizationRepository.js';
import { PipelineRepository } from '../repositories/PipelineRepository.js';
import { ProfileRepository } from '../repositories/ProfileRepository.js';
import { StorageRepository } from '../repositories/StorageRepository.js';
import { PayoutRepository } from '../repositories/PayoutRepository.js';
import { PayoutService } from './PayoutService.js';
import { AccountsFinanceService } from './AccountsFinanceService.js';
import { AccountsDeskService } from './AccountsDeskService.js';
import { MeetingService } from './MeetingService.js';
import { LeadWhatsAppService } from './LeadWhatsAppService.js';
import { DemoWhatsAppService } from './DemoWhatsAppService.js';
import { SupportAllocationService } from './SupportAllocationService.js';
import { EmployeeTransferService } from './EmployeeTransferService.js';
import { CrocodialService } from './CrocodialService.js';
import { SearchService } from './SearchService.js';
import { SearchRepository } from '../repositories/SearchRepository.js';
import { CrocodialRepository } from '../repositories/CrocodialRepository.js';
import { LeadWhatsAppRepository } from '../repositories/LeadWhatsAppRepository.js';
import { DemoWhatsAppRepository } from '../repositories/DemoWhatsAppRepository.js';
import { SupportAllocationRepository } from '../repositories/SupportAllocationRepository.js';
import { EmployeeTransferRepository } from '../repositories/EmployeeTransferRepository.js';
import { MeetingRepository } from '../repositories/MeetingRepository.js';
import { BusinessReportService } from './BusinessReportService.js';
import { DepartmentIncomeService } from './DepartmentIncomeService.js';
import { DepartmentIncomeRepository } from '../repositories/DepartmentIncomeRepository.js';
import { AddonInvoiceService } from './AddonInvoiceService.js';
import { ApprovalService } from './ApprovalService.js';
import { AuditService } from './AuditService.js';
import { ClientService } from './ClientService.js';
import { CustomerService } from './CustomerService.js';
import { HrService } from './HrService.js';
import { PayrollService } from './PayrollService.js';
import { PayrollRepository } from '../repositories/PayrollRepository.js';
import { GeneratedInvoiceService } from './GeneratedInvoiceService.js';
import { NotificationService } from './NotificationService.js';
import { EmailAdminService } from './EmailAdminService.js';
import { EmailAdminRepository } from '../repositories/EmailAdminRepository.js';
import { NotificationHealthService } from './NotificationHealthService.js';
import { NotificationHealthRepository } from '../repositories/NotificationHealthRepository.js';
import { OrganizationService } from './OrganizationService.js';
import { PipelineService } from './PipelineService.js';
import { SalesMotivationService } from './SalesMotivationService.js';
import { SalesMotivationRepository } from '../repositories/SalesMotivationRepository.js';
import { SalesMotivationAdminService } from './SalesMotivationAdminService.js';
import { SalesMotivationAdminRepository } from '../repositories/SalesMotivationAdminRepository.js';
import { SalesPerformanceService } from './SalesPerformanceService.js';
import { SalesPerformanceRepository } from '../repositories/SalesPerformanceRepository.js';
import { WorkflowService } from './WorkflowService.js';
import { WelcomeEmailRepository } from '../repositories/WelcomeEmailRepository.js';
import { WelcomeEmailService } from './WelcomeEmailService.js';
import { ReminderCallRepository } from '../repositories/ReminderCallRepository.js';
import { ReminderCallService } from './ReminderCallService.js';
import { WorkflowRepository } from '../repositories/WorkflowRepository.js';
import { AutomationService } from './AutomationService.js';
import { UserService } from './UserService.js';
import { EmployeeApprovalService } from './EmployeeApprovalService.js';
import { EmployeeApprovalRepository } from '../repositories/EmployeeApprovalRepository.js';
import { CustomerImportService } from './CustomerImportService.js';
import { SheetSyncService } from './SheetSyncService.js';
import { LeadSheetService } from './LeadSheetService.js';
import { ChatService } from './ChatService.js';
import { TicketAttachmentService } from './TicketAttachmentService.js';
import { SupportRechargeService } from './SupportRechargeService.js';
import { PaymentProofService } from './PaymentProofService.js';
import { RechargeInvoiceService } from './RechargeInvoiceService.js';
import { EmployeeCaseService } from './EmployeeCaseService.js';
import { BugService } from './BugService.js';
import { BugRepository } from '../repositories/BugRepository.js';
import { DashboardExplorerService } from './DashboardExplorerService.js';
import { DashboardExplorerRepository } from '../repositories/DashboardExplorerRepository.js';
import { NoticeService } from './NoticeService.js';
import { LeadTagService } from './LeadTagService.js';
import { LeadTagRepository } from '../repositories/LeadTagRepository.js';
import { NoticeRepository } from '../repositories/NoticeRepository.js';
import { HrAwardService } from './HrAwardService.js';
import { HrUpgradeService } from './HrUpgradeService.js';
import { HrUpgradeRepository } from '../repositories/HrUpgradeRepository.js';
// Intern management (20270320000100)
import { InternshipService } from './InternshipService.js';
import { InternshipRepository } from '../repositories/InternshipRepository.js';
import { HrAwardRepository } from '../repositories/HrAwardRepository.js';
import { EmployeeCaseRepository } from '../repositories/EmployeeCaseRepository.js';
import { WorkReportRepository } from '../repositories/WorkReportRepository.js';
import { WorkReportService } from './WorkReportService.js';
// Daily Report: Previous Reports (20270326000100)
import { PreviousReportRepository } from '../repositories/PreviousReportRepository.js';
import { PreviousReportService } from './PreviousReportService.js';
// Amuwa Design Studio weekly reports (20270328000100)
import { DesignStudioWeeklyRepository } from '../repositories/DesignStudioWeeklyRepository.js';
import { DesignStudioWeeklyService } from './DesignStudioWeeklyService.js';
import { CrocodialReportRepository } from '../repositories/CrocodialReportRepository.js';
import { CrocodialReportService } from './CrocodialReportService.js';
import { PerformanceReportRepository } from '../repositories/PerformanceReportRepository.js';
import { PerformanceReportService } from './PerformanceReportService.js';
import { HrDailyReportRepository } from '../repositories/HrDailyReportRepository.js';
import { HrDailyReportService } from './HrDailyReportService.js';
import { BugReportService } from './BugReportService.js';
import { AiDesignStudioRepository } from '../repositories/AiDesignStudioRepository.js';
import { AiDesignStudioService } from './AiDesignStudioService.js';
import { HrReviewRepository } from '../repositories/HrReviewRepository.js';
import { HrReviewService } from './HrReviewService.js';
import { ReportAnalyticsRepository } from '../repositories/ReportAnalyticsRepository.js';
import { ReportAnalyticsService } from './ReportAnalyticsService.js';
import { TicketAttachmentRepository } from '../repositories/TicketAttachmentRepository.js';
import { SupportRechargeRepository } from '../repositories/SupportRechargeRepository.js';
import { PaymentProofRepository } from '../repositories/PaymentProofRepository.js';
import { ChatRepository } from '../repositories/ChatRepository.js';
import { DashboardRepository } from '../repositories/DashboardRepository.js';
import { DashboardService } from './DashboardService.js';
import { PerformanceService } from './PerformanceService.js';
import { PerformersService } from './PerformersService.js';
import { RecruitmentService } from './RecruitmentService.js';
import { HrDocumentService } from './HrDocumentService.js';
import { HrDocumentRepository } from '../repositories/HrDocumentRepository.js';
import { HrEmployeeFileService } from './HrEmployeeFileService.js';
import { HrEmployeeFileRepository } from '../repositories/HrEmployeeFileRepository.js';
import { TrainingService } from './TrainingService.js';
import { TelecallerService } from './TelecallerService.js';
import { AiStudioService } from './AiStudioService.js';
import { AiStudioRepository } from '../repositories/AiStudioRepository.js';
import { DesignInvoiceService } from './DesignInvoiceService.js';
import { DesignInvoiceRepository } from '../repositories/DesignInvoiceRepository.js';
import { HrMdReportService } from './HrMdReportService.js';
import { HrMdReportRepository } from '../repositories/HrMdReportRepository.js';
import { AiStudioEvidenceService } from './AiStudioEvidenceService.js';
import { AiStudioEvidenceRepository } from '../repositories/AiStudioEvidenceRepository.js';
import { LeadUploadService } from './LeadUploadService.js';
import { LeadUploadRepository } from '../repositories/LeadUploadRepository.js';
import { FieldVisitService } from './FieldVisitService.js';
import { FieldVisitRepository } from '../repositories/FieldVisitRepository.js';
import { SalesHeadService } from './SalesHeadService.js';
import { BusinessAssociateService } from './BusinessAssociateService.js';
import { BusinessAssociateRepository } from '../repositories/BusinessAssociateRepository.js';
import { DemoPipelineService } from './DemoPipelineService.js';
import { DemoPipelineRepository } from '../repositories/DemoPipelineRepository.js';
import { DemoNotesRepository } from '../repositories/DemoNotesRepository.js';
import { DemoNotesService } from './DemoNotesService.js';
import { QuotationService } from './QuotationService.js';
import { ProposalService } from './ProposalService.js';
import { ProposalRepository } from '../repositories/ProposalRepository.js';
import { QuotationRepository } from '../repositories/QuotationRepository.js';
import { TelecallerRepository } from '../repositories/TelecallerRepository.js';
import { SalesHeadRepository } from '../repositories/SalesHeadRepository.js';
import { TrainingRepository } from '../repositories/TrainingRepository.js';
import { RecruitmentRepository } from '../repositories/RecruitmentRepository.js';
import { PerformanceRepository } from '../repositories/PerformanceRepository.js';
import { PerformersRepository } from '../repositories/PerformersRepository.js';
import { TaskReportRepository } from '../repositories/TaskReportRepository.js';
import { TaskReportService } from './TaskReportService.js';
import { WorkTaskRepository } from '../repositories/WorkTaskRepository.js';
import { WorkTaskService } from './WorkTaskService.js';
import { LeadInteractionService } from './LeadInteractionService.js';
import { LeadInteractionRepository } from '../repositories/LeadInteractionRepository.js';
import { LeadPricingService } from './LeadPricingService.js';
import { LeadPricingRepository } from '../repositories/LeadPricingRepository.js';
import { LeadFollowUpService } from './LeadFollowUpService.js';
import { LeadFollowUpRepository } from '../repositories/LeadFollowUpRepository.js';

/** Request-scoped service container (repositories share the caller's RLS client). */
export function createServices(db: SupabaseClient) {
  return {
    users: new UserService(new ProfileRepository(db), undefined, new HrRepository(db), new AiStudioRepository(db)),
    employees: new EmployeeApprovalService(new EmployeeApprovalRepository(db)),
    hr: new HrService(new HrRepository(db)),
    payroll: new PayrollService(new PayrollRepository(db)),
    hrDocuments: new HrDocumentService(new HrDocumentRepository(db), new StorageRepository()),
    payouts: new PayoutService(new PayoutRepository(db)),
    performance: new PerformanceService(new PerformanceRepository(db)),
    performers: new PerformersService(new PerformersRepository(db)),
    recruitment: new RecruitmentService(new RecruitmentRepository(db)),
    training: new TrainingService(new TrainingRepository(db)),
    fieldVisit: new FieldVisitService(new FieldVisitRepository(db), new StorageRepository()),
    aiStudio: new AiStudioService(new AiStudioRepository(db)),
    aiStudioEvidence: new AiStudioEvidenceService(new AiStudioEvidenceRepository(db), new StorageRepository()),
    designInvoices: new DesignInvoiceService(new DesignInvoiceRepository(db), new StorageRepository()),
    hrMdReports: new HrMdReportService(new HrMdReportRepository(db), new StorageRepository()),
    telecaller: new TelecallerService(new TelecallerRepository(db), new StorageRepository()),
    leadUploads: new LeadUploadService(new LeadUploadRepository(db)),
    salesHead: new SalesHeadService(new SalesHeadRepository(db), new StorageRepository()),
    ba: new BusinessAssociateService(new BusinessAssociateRepository(db), new StorageRepository()),
    demoPipeline: new DemoPipelineService(new DemoPipelineRepository(db)),
    demoNotes: new DemoNotesService(new DemoNotesRepository(db)),
    quotations: new QuotationService(new QuotationRepository(db), new StorageRepository()),
    proposals: new ProposalService(new ProposalRepository(db), new QuotationRepository(db)),
    customers: new CustomerService(new CustomerRepository(db)),
    search: new SearchService(new SearchRepository(db)),
    approvals: new ApprovalService(new ApprovalRepository(db)),
    notifications: new NotificationService(new NotificationRepository(db)),
    emailAdmin: new EmailAdminService(new EmailAdminRepository(db)),
    notificationHealth: new NotificationHealthService(new NotificationHealthRepository(db)),
    organization: new OrganizationService(new OrganizationRepository(db)),
    audit: new AuditService(new AuditRepository(db)),
    dashboards: new DashboardService(new DashboardRepository(db)),
    pipeline: new PipelineService(new PipelineRepository(db), new StorageRepository()),
    salesMotivation: new SalesMotivationService(new SalesMotivationRepository(db)),
    salesMotivationAdmin: new SalesMotivationAdminService(new SalesMotivationAdminRepository(db)),
    salesPerformance: new SalesPerformanceService(new SalesPerformanceRepository(db)),
    automations: new AutomationService(new PipelineRepository(db)),
    workflow: new WorkflowService(new WorkflowRepository(db)),
    finance: new AccountsFinanceService(new AccountsFinanceRepository(db)),
    // the authorised accountant's desk (20270323000100)
    accountsDesk: new AccountsDeskService(new AccountsDeskRepository(db), new StorageRepository()),
    departmentIncome: new DepartmentIncomeService(new DepartmentIncomeRepository(db)),
    businessReport: new BusinessReportService(new BusinessReportRepository(db)),
    addons: new AddonInvoiceService(new AddonInvoiceRepository(db)),
    generatedInvoices: new GeneratedInvoiceService(new GeneratedInvoiceRepository(db), new StorageRepository()),
    customerImport: new CustomerImportService(db),
    sheetSync: new SheetSyncService(db),
    leadSheet: new LeadSheetService(db),
    chat: new ChatService(new ChatRepository(db), new StorageRepository()),
    employeeCases: new EmployeeCaseService(new EmployeeCaseRepository(db), new StorageRepository()),
    meetings: new MeetingService(new MeetingRepository(db)),
    bugs: new BugService(new BugRepository(db)),
    // Dashboard Explorer (20270301000100): the Managing Director's preview audit and improvement requests
    dashboardExplorer: new DashboardExplorerService(new DashboardExplorerRepository(db)),
    notices: new NoticeService(new NoticeRepository(db)),
    // Lead tags (20270305000100)
    leadTags: new LeadTagService(new LeadTagRepository(db)),
    hrAwards: new HrAwardService(new HrAwardRepository(db)),
    hrUpgrade: new HrUpgradeService(new HrUpgradeRepository(db)),
    // Intern management (20270320000100): the named HR members only (the database checks)
    internships: new InternshipService(new InternshipRepository(db)),
    leadWhatsApp: new LeadWhatsAppService(new LeadWhatsAppRepository(db)),
    demoWhatsApp: new DemoWhatsAppService(new DemoWhatsAppRepository(db)),
    crocodial: new CrocodialService(new CrocodialRepository(db)),
    // Support allocation (20270501000500): the Super Admin's Sales-to-Support mapping
    supportAllocation: new SupportAllocationService(new SupportAllocationRepository(db)),
    employeeTransfer: new EmployeeTransferService(new EmployeeTransferRepository(db)),
    workReports: new WorkReportService(new WorkReportRepository(db)),
    // Previous Reports of the Daily Report page (20270326000100): the author's own reports, both report systems
    previousReports: new PreviousReportService(new PreviousReportRepository(db)),
    // Amuwa Design Studio weekly reports, forwarded to HR / the Super Admin (20270328000100)
    designStudioWeekly: new DesignStudioWeeklyService(new DesignStudioWeeklyRepository(db)),
    // Crocodial activity reports: Export PDF / Send to HR, and HR's Crocodial Activity (20270502000100)
    // HR > Daily Reports (20270509000100)
    hrDailyReports: new HrDailyReportService(new HrDailyReportRepository(db)),
    // Employee Performance reports (20270507000100)
    performanceReports: new PerformanceReportService(new PerformanceReportRepository(db), new CrocodialReportRepository(db)),
    crocodialReports: new CrocodialReportService(new CrocodialReportRepository(db), new StorageRepository()),
    // Developers > Bugs: Export PDF / Send to HR, and HR > Bugs (20270504000100)
    bugReports: new BugReportService(new BugRepository(db), new StorageRepository()),
    taskReports: new TaskReportService(new TaskReportRepository(db)),
    workTasks: new WorkTaskService(new WorkTaskRepository(db)),
    aiDesignStudio: new AiDesignStudioService(new AiDesignStudioRepository(db)),
    hrReviews: new HrReviewService(new HrReviewRepository(db)),
    reportAnalytics: new ReportAnalyticsService(new ReportAnalyticsRepository(db)),
    welcomeEmails: new WelcomeEmailService(new WelcomeEmailRepository(db)),
    reminderCalls: new ReminderCallService(new ReminderCallRepository(db)),
    ticketFiles: new TicketAttachmentService(new TicketAttachmentRepository(db), new StorageRepository()),
    paymentProofs: new PaymentProofService(new PaymentProofRepository(db), new StorageRepository()),
    supportRecharges: new SupportRechargeService(new SupportRechargeRepository(db), new StorageRepository()),
    rechargeInvoices: new RechargeInvoiceService(new SupportRechargeRepository(db), new StorageRepository()),
    hrEmployeeFiles: new HrEmployeeFileService(new HrEmployeeFileRepository(db), new StorageRepository()),
    client: new ClientService(new ClientRepository(db), new StorageRepository()),
    leadInteractions: new LeadInteractionService(new LeadInteractionRepository(db)),
    leadPricing: new LeadPricingService(new LeadPricingRepository(db)),
    leadFollowUps: new LeadFollowUpService(new LeadFollowUpRepository(db))
  };
}
export type Services = ReturnType<typeof createServices>;
