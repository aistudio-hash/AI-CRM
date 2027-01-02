/**
 * Controllers: translate HTTP ⇄ service calls. No business rules here.
 */
import type { PaymentInvoiceOutcome, PaymentOverview } from '../../shared/contracts.js';
import { AppError } from '../http/errors.js';
import type { Handler } from '../http/types.js';
import { createServices } from '../services/index.js';
import { walletPinForgot } from '../services/WalletPinService.js';
import { welcomeEmailQuietly } from '../automations/welcomeDispatcher.js';

const svc = (ctx: Parameters<Handler>[0]) => createServices(ctx.db);

/**
 * After a payment is verified: its paid invoice is made and sent. The payment stands whatever happens to the invoice; when the invoice
 * cannot be made (no address on record, GST not chosen ...) the answer says why, so Accounts can fix it and use "Generate invoice".
 */
async function withPaymentInvoice(ctx: Parameters<Handler>[0], customerId: string, paymentId: string): Promise<PaymentOverview> {
  const s = svc(ctx);
  let outcome: PaymentInvoiceOutcome;
  try {
    outcome = await s.generatedInvoices.invoiceForPayment(paymentId);
  } catch (e) {
    if (!(e instanceof AppError)) console.error('[invoice] the paid invoice of a payment could not be made', { payment: paymentId, message: (e as Error)?.message });
    outcome = { status: 'FAILED', paymentId, message: e instanceof AppError ? e.message : 'The paid invoice could not be made. Use "Generate invoice" on the payment to try again.' };
  }
  return { ...(await s.pipeline.paymentOverviewOf(customerId)), paymentInvoice: outcome };
}
const ok = <T>(data: T, status = 200) => ({ status, data });

export const meController = {
  get: (async ctx => ok(await svc(ctx).users.me(ctx.actor))) as Handler,
  update: (async ctx => ok(await svc(ctx).users.updateMe(ctx.actor, ctx.req.body))) as Handler,
  departmentScopes: (async ctx => ok(await svc(ctx).users.myDepartmentScopes())) as Handler
};

export const usersController = {
  list: (async ctx => ok(await svc(ctx).users.list(ctx.actor, ctx.req.query))) as Handler,
  get: (async ctx => ok(await svc(ctx).users.get(ctx.params.id))) as Handler,
  create: (async ctx => ok(await svc(ctx).users.create(ctx.actor, ctx.req.body), 201)) as Handler,
  setOwnPassword: (async ctx => ok(await svc(ctx).users.setOwnPassword(ctx.actor, ctx.req.body))) as Handler,
  assign: (async ctx => ok(await svc(ctx).users.assign(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  setStatus: (async ctx => ok(await svc(ctx).users.setStatus(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  setTechnicalConsultant: (async ctx => ok(await svc(ctx).users.setTechnicalConsultant(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  setMetaVerifier: (async ctx => ok(await svc(ctx).users.setMetaVerifier(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  setOperationsHead: (async ctx => ok(await svc(ctx).users.setOperationsHead(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  operationsHeadReview: (async ctx => ok(await svc(ctx).users.operationsHeadReview(ctx.actor))) as Handler,
  operationsOverview: (async ctx => ok(await svc(ctx).users.operationsOverview())) as Handler,
  setHeadDivision: (async ctx => ok(await svc(ctx).users.setHeadDivision(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  setSalesSubRole: (async ctx => ok(await svc(ctx).users.setSalesSubRole(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  changePlacement: (async ctx => ok(await svc(ctx).users.changePlacement(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  setJobRole: (async ctx => ok(await svc(ctx).users.setJobRole(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  departmentHeads: (async ctx => ok(await svc(ctx).users.departmentHeads(ctx.actor, (ctx.req.query as Record<string, unknown>).departmentId))) as Handler,
  departmentAccess: (async ctx => ok(await svc(ctx).users.departmentAccess(ctx.actor, ctx.params.id))) as Handler,
  verifierDepartments: (async ctx => ok(await svc(ctx).users.verifierDepartments(ctx.params.id))) as Handler,
  offboardingImpact: (async ctx => ok(await svc(ctx).users.offboardingImpact(ctx.params.id))) as Handler,
  offboard: (async ctx => ok(await svc(ctx).users.offboard(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  crmDeleteAccess: (async ctx => ok(await svc(ctx).users.crmDeleteAccess())) as Handler,
  crmDeletePreview: (async ctx => ok(await svc(ctx).users.crmDeletePreview(ctx.params.id))) as Handler,
  crmDelete: (async ctx => ok(await svc(ctx).users.crmDelete(ctx.params.id, ctx.req.body))) as Handler,
  crmDeletedList: (async ctx => ok(await svc(ctx).users.crmDeletedList(ctx.req.query))) as Handler,
  reassignmentQueue: (async ctx => ok(await svc(ctx).users.reassignmentQueue())) as Handler,
  reassignmentResolve: (async ctx => ok(await svc(ctx).users.reassignmentResolve(ctx.params.id, ctx.req.body))) as Handler,
  setVerifierDepartments: (async ctx => ok(await svc(ctx).users.setVerifierDepartments(ctx.params.id, ctx.req.body))) as Handler,
  applyDepartmentAccess: (async ctx => ok(await svc(ctx).users.applyDepartmentAccess(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  setDepartmentAccess: (async ctx => ok(await svc(ctx).users.setDepartmentAccess(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  remove: (async ctx => {
    await svc(ctx).users.delete(ctx.actor, ctx.params.id);
    return ok(null);
  }) as Handler
};

export const welcomeEmailsController = {
  list: (async ctx => ok(await svc(ctx).welcomeEmails.list(ctx.req.query))) as Handler,
  // the new link is made when the e-mail is sent: send it right away (the scheduler retries it if this request is cut short)
  resend: (async ctx => { const r = await svc(ctx).welcomeEmails.resend(ctx.params.id); await welcomeEmailQuietly(); return ok(r); }) as Handler
};

// BolifyAI panel recharge reminder calls: read only (the database checks the Super Admin / HR staff)
export const reminderCallsController = {
  list: (async ctx => ok(await svc(ctx).reminderCalls.list(ctx.req.query))) as Handler
};

export const employeesController = {
  submit: (async ctx => ok(await svc(ctx).employees.submit(ctx.actor, ctx.req.body), 201)) as Handler,
  list: (async ctx => ok(await svc(ctx).employees.list(ctx.actor, ctx.req.query))) as Handler,
  get: (async ctx => ok(await svc(ctx).employees.get(ctx.params.id))) as Handler,
  decide: (async ctx => ok(await svc(ctx).employees.decide(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  resubmit: (async ctx => ok(await svc(ctx).employees.resubmit(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  operationsHeads: (async ctx => ok(await svc(ctx).employees.operationsHeads(ctx.actor))) as Handler,
  setScope: (async ctx => ok(await svc(ctx).employees.setScope(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  applyScope: (async ctx => ok(await svc(ctx).employees.applyScope(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  functionScopeReview: (async ctx => ok(await svc(ctx).employees.functionScopeReview(ctx.actor))) as Handler,
  headActivity: (async ctx => ok(await svc(ctx).employees.headActivity(ctx.actor, ctx.params.id))) as Handler,
  dashboard: (async ctx => ok(await svc(ctx).employees.dashboard())) as Handler,
  departmentActivity: (async ctx => ok(await svc(ctx).employees.departmentActivity(ctx.params.id))) as Handler,
  departmentDetail: (async ctx => ok(await svc(ctx).employees.departmentDetail(ctx.params.id))) as Handler,
  unifiedSupervision: (async ctx => ok(await svc(ctx).employees.unifiedSupervision(ctx.req.query))) as Handler,
  directory: (async ctx => ok(await svc(ctx).employees.directory(ctx.req.query))) as Handler,
  assignToLead: (async ctx => ok(await svc(ctx).employees.assignToLead(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  assignments: (async ctx => ok(await svc(ctx).employees.assignments(ctx.params.id))) as Handler
};

export const approvalsController = {
  list: (async ctx => ok(await svc(ctx).approvals.list(ctx.actor, ctx.req.query))) as Handler,
  approve: (async ctx => ok(await svc(ctx).approvals.approve(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  reject: (async ctx => ok(await svc(ctx).approvals.reject(ctx.actor, ctx.params.id, ctx.req.body))) as Handler
};

export const customersController = {
  list: (async ctx => ok(await svc(ctx).customers.list(ctx.req.query))) as Handler,
  summary: (async ctx => ok(await svc(ctx).customers.summary())) as Handler,
  get: (async ctx => ok(await svc(ctx).customers.get(ctx.params.id))) as Handler,
  create: (async ctx => ok(await svc(ctx).customers.create(ctx.actor, ctx.req.body), 201)) as Handler,
  import: (async ctx => ok(await svc(ctx).customers.import(ctx.actor, ctx.req.body))) as Handler,
  update: (async ctx => ok(await svc(ctx).customers.update(ctx.params.id, ctx.req.body))) as Handler,
  remove: (async ctx => ok(await svc(ctx).pipeline.deleteCustomer(ctx.actor, ctx.params.id))) as Handler,
  listActivities: (async ctx => ok(await svc(ctx).customers.listActivities(ctx.params.id))) as Handler,
  addActivity: (async ctx => ok(await svc(ctx).customers.addActivity(ctx.params.id, ctx.req.body), 201)) as Handler,
  /** Support: the Excel sheet of existing customers (preview or save) and the client's set-password e-mail. */
  importExisting: (async ctx => ok(await svc(ctx).customerImport.importExisting(ctx.actor, ctx.req.body, ctx.req.headers.origin))) as Handler,
  sendClientPasswordEmail: (async ctx => ok(await svc(ctx).customerImport.sendPasswordEmail(ctx.actor, ctx.params.id, ctx.req.headers.origin))) as Handler,
  /** The "Client login" card on the customer's page (20270212000100). */
  clientLoginStatus: (async ctx => ok(await svc(ctx).customerImport.clientLoginStatus(ctx.params.id))) as Handler,
  createClientLoginBySupport: (async ctx => ok(await svc(ctx).customerImport.createLoginBySupport(ctx.actor, ctx.params.id, ctx.req.body, ctx.req.headers.origin), 201)) as Handler,
  /** Google Sheet sync of existing customers (docs/CUSTOMER_SHEET_SYNC.md): the person's own connection. */
  sheetSyncConnection: (async ctx => ok(await svc(ctx).sheetSync.connection())) as Handler,
  sheetSyncConnect: (async ctx => ok(await svc(ctx).sheetSync.connect())) as Handler,
  sheetSyncDisconnect: (async ctx => ok(await svc(ctx).sheetSync.disconnect())) as Handler
};

export const chatController = {
  internalList: (async ctx => ok(await svc(ctx).chat.internalList(ctx.req.query))) as Handler,
  myClients: (async ctx => ok(await svc(ctx).chat.myClients(ctx.req.query))) as Handler,
  clientTab: (async ctx => ok(await svc(ctx).chat.clientTab())) as Handler,
  deskClients: (async ctx => ok(await svc(ctx).chat.deskClients(ctx.req.query))) as Handler,
  setHandling: (async ctx => ok(await svc(ctx).chat.setHandling(ctx.params.id, ctx.req.body))) as Handler,
  clientTeam: (async ctx => ok(await svc(ctx).chat.clientTeam(ctx.params.id))) as Handler,
  escalateClientMessage: (async ctx => ok(await svc(ctx).chat.escalate(ctx.params.id, ctx.req.body))) as Handler,
  review: (async ctx => ok(await svc(ctx).chat.review(ctx.req.query))) as Handler,
  reviewOpen: (async ctx => ok(await svc(ctx).chat.reviewOpen(ctx.params.id))) as Handler,
  unread: (async ctx => ok(await svc(ctx).chat.unread())) as Handler,
  customerConversation: (async ctx => ok(await svc(ctx).chat.customerConversation(ctx.params.customerId, ctx.req.query))) as Handler,
  detail: (async ctx => ok(await svc(ctx).chat.detail(ctx.params.id))) as Handler,
  directory: (async ctx => ok(await svc(ctx).chat.directory(ctx.req.query))) as Handler,
  openDirect: (async ctx => ok(await svc(ctx).chat.openDirect(ctx.req.body))) as Handler,
  createGroup: (async ctx => ok(await svc(ctx).chat.createGroup(ctx.req.body), 201)) as Handler,
  renameGroup: (async ctx => ok(await svc(ctx).chat.renameGroup(ctx.params.id, ctx.req.body))) as Handler,
  addMembers: (async ctx => ok(await svc(ctx).chat.addMembers(ctx.params.id, ctx.req.body))) as Handler,
  removeMember: (async ctx => ok(await svc(ctx).chat.removeMember(ctx.params.id, ctx.params.profileId))) as Handler,
  setAdmin: (async ctx => ok(await svc(ctx).chat.setAdmin(ctx.params.id, ctx.req.body))) as Handler,
  leave: (async ctx => ok(await svc(ctx).chat.leave(ctx.params.id))) as Handler,
  messages: (async ctx => ok(await svc(ctx).chat.messages(ctx.params.id, ctx.req.query))) as Handler,
  send: (async ctx => ok(await svc(ctx).chat.send(ctx.params.id, ctx.req.body), 201)) as Handler,
  markRead: (async ctx => ok(await svc(ctx).chat.markRead(ctx.params.id, ctx.req.body))) as Handler,
  ackDelivered: (async ctx => ok(await svc(ctx).chat.ackDelivered(ctx.params.id, ctx.req.body))) as Handler,
  receipts: (async ctx => ok(await svc(ctx).chat.receipts(ctx.params.id, ctx.req.query))) as Handler,
  supportGroup: (async ctx => ok(await svc(ctx).chat.supportGroup(ctx.params.id))) as Handler,
  supportGroupSave: (async ctx => ok(await svc(ctx).chat.supportGroupSave(ctx.params.id, ctx.req.body))) as Handler,
  sendEncrypted: (async ctx => ok(await svc(ctx).chat.sendEncrypted(ctx.params.id, ctx.req.body), 201)) as Handler,
  deleteForMe: (async ctx => ok(await svc(ctx).chat.deleteForMe(ctx.params.id))) as Handler,
  deleteForEveryone: (async ctx => ok(await svc(ctx).chat.deleteForEveryone(ctx.params.id))) as Handler,
  react: (async ctx => ok(await svc(ctx).chat.react(ctx.params.id, ctx.req.body))) as Handler,
  reactions: (async ctx => ok(await svc(ctx).chat.reactions(ctx.params.id, ctx.req.query))) as Handler,
  inboxClear: (async ctx => ok(await svc(ctx).chat.inboxClear())) as Handler,
  inboxPurge: (async ctx => ok(await svc(ctx).chat.inboxPurge(ctx.req.body))) as Handler,
  keyStatus: (async ctx => ok(await svc(ctx).chat.keyStatus())) as Handler,
  internalMode: (async ctx => ok(await svc(ctx).chat.internalMode())) as Handler,
  setInternalMode: (async ctx => ok(await svc(ctx).chat.setInternalMode(ctx.req.body))) as Handler,
  keySetup: (async ctx => ok(await svc(ctx).chat.keySetup(ctx.req.body), 201)) as Handler,
  keyReset: (async ctx => ok(await svc(ctx).chat.keyReset(ctx.req.body))) as Handler,
  keyRegister: (async ctx => ok(await svc(ctx).chat.keyRegister(ctx.req.body), 201)) as Handler,
  keyRotate: (async ctx => ok(await svc(ctx).chat.keyRotate(ctx.req.body))) as Handler,
  keyBackupGet: (async ctx => ok(await svc(ctx).chat.keyBackupGet())) as Handler,
  keyBackupSet: (async ctx => ok(await svc(ctx).chat.keyBackupSet(ctx.req.body))) as Handler,
  memberKeys: (async ctx => ok(await svc(ctx).chat.memberKeys(ctx.params.id))) as Handler,
  keyLookup: (async ctx => ok(await svc(ctx).chat.keyLookup(ctx.req.query))) as Handler,
  beginUpload: (async ctx => ok(await svc(ctx).chat.beginUpload(ctx.params.id, ctx.req.body), 201)) as Handler,
  completeUpload: (async ctx => ok(await svc(ctx).chat.completeUpload(ctx.params.id))) as Handler,
  abortUpload: (async ctx => ok(await svc(ctx).chat.abortUpload(ctx.params.id))) as Handler,
  attachmentUrl: (async ctx => ok(await svc(ctx).chat.attachmentUrl(ctx.params.id, ctx.req.query))) as Handler
};

// Crocodial integration: configuration (Super Admin; the database checks the caller) and an employee's own switch
/** Global search (Ctrl / Cmd + K): what the caller may open, from the database's own rules. */
export const searchController = {
  search: (async ctx => ok(await svc(ctx).search.search(ctx.req.body))) as Handler,
  record: (async ctx => ok(await svc(ctx).search.record(ctx.params.type, ctx.params.id))) as Handler
};

// Lead tags (20270305000100): the database decides who manages which tag; tagging a lead follows the lead's own edit rules
export const leadTagsController = {
  list: (async ctx => ok(await svc(ctx).leadTags.list(ctx.req.query))) as Handler,
  save: (async ctx => {
    const body = ctx.req.body as { id?: unknown } | null;
    const created = !(body && typeof body === 'object' && body.id);
    return ok(await svc(ctx).leadTags.save(ctx.actor.id, ctx.req.body), created ? 201 : 200);
  }) as Handler,
  retire: (async ctx => ok(await svc(ctx).leadTags.retire(ctx.params.id, ctx.req.body))) as Handler,
  setOnLead: (async ctx => ok(await svc(ctx).leadTags.setOnLead(ctx.params.id, ctx.req.body))) as Handler
};

export const crocodialController = {
  overview: (async ctx => ok(await svc(ctx).crocodial.overview())) as Handler,
  rolloutSet: (async ctx => ok(await svc(ctx).crocodial.rolloutSet(ctx.req.body))) as Handler,
  account: (async ctx => ok(await svc(ctx).crocodial.account(ctx.params.id))) as Handler,
  connectionSave: (async ctx => ok(await svc(ctx).crocodial.connectionSave(ctx.req.body))) as Handler,
  connectionRemove: (async ctx => ok(await svc(ctx).crocodial.connectionRemove(ctx.params.id, ctx.req.body))) as Handler,
  testConnection: (async ctx => ok(await svc(ctx).crocodial.testConnection(ctx.params.id, ctx.req.headers.host))) as Handler,
  // a Crocodial key: checked, tested and encrypted by the server; the answer carries only its last 4 characters
  saveKey: (async ctx => ok(await svc(ctx).crocodial.saveKeyFromBody(ctx.params.id, ctx.req.body, ctx.actor.id))) as Handler,
  removeKey: (async ctx => ok(await svc(ctx).crocodial.removeKey(ctx.params.id, ctx.actor.id))) as Handler,
  // the "Lead edited" events link: the key is in the answer to its creation only
  leadEventsStatus: (async ctx => ok(await svc(ctx).crocodial.leadEventsStatus(ctx.params.id))) as Handler,
  leadEventsCreate: (async ctx => ok(await svc(ctx).crocodial.leadEventsCreate(ctx.params.id, ctx.actor.id))) as Handler,
  leadEventsClear: (async ctx => ok(await svc(ctx).crocodial.leadEventsClear(ctx.params.id))) as Handler,
  departmentLinkSave: (async ctx => ok(await svc(ctx).crocodial.departmentLinkSave(ctx.req.body))) as Handler,
  departmentLinkRemove: (async ctx => ok(await svc(ctx).crocodial.departmentLinkRemove(ctx.params.id))) as Handler,
  departmentLinkBranchSet: (async ctx => ok(await svc(ctx).crocodial.departmentLinkBranchSet(ctx.params.id, ctx.req.body))) as Handler,
  calls: (async ctx => ok(await svc(ctx).crocodial.calls(ctx.req.query))) as Handler,
  filterOptions: (async ctx => ok(await svc(ctx).crocodial.filterOptions())) as Handler,
  mappingCandidates: (async ctx => ok(await svc(ctx).crocodial.mappingCandidates(ctx.params.id, ctx.req.query))) as Handler,
  mappingCheck: (async ctx => ok(await svc(ctx).crocodial.mappingCheck(ctx.req.body))) as Handler,
  mappingCreate: (async ctx => ok(await svc(ctx).crocodial.mappingCreate(ctx.req.body))) as Handler,
  mappingApprove: (async ctx => ok(await svc(ctx).crocodial.mappingApprove(ctx.params.id))) as Handler,
  mappingCountFrom: (async ctx => ok(await svc(ctx).crocodial.mappingCountFrom(ctx.params.id, ctx.req.body))) as Handler,
  mappingRevoke: (async ctx => ok(await svc(ctx).crocodial.mappingRevoke(ctx.params.id, ctx.req.body))) as Handler,
  myStatus: (async ctx => ok(await svc(ctx).crocodial.myStatus())) as Handler,
  syncStatus: (async ctx => ok(await svc(ctx).crocodial.syncStatus())) as Handler,
  syncNow: (async ctx => ok(await svc(ctx).crocodial.syncNow(ctx.params.id))) as Handler,
  reconcileOverview: (async ctx => ok(await svc(ctx).crocodial.reconcileOverview(ctx.params.id))) as Handler,
  leadLinks: (async ctx => ok(await svc(ctx).crocodial.leadLinks(ctx.params.id, ctx.req.query))) as Handler,
  leadLinkResolve: (async ctx => ok(await svc(ctx).crocodial.leadLinkResolve(ctx.params.id, ctx.req.body))) as Handler,
  leadImportSet: (async ctx => ok(await svc(ctx).crocodial.leadImportSet(ctx.params.id, ctx.req.body))) as Handler,
  statusMappingSet: (async ctx => ok(await svc(ctx).crocodial.statusMappingSet(ctx.params.id, ctx.req.body))) as Handler,
  reconcileNow: (async ctx => ok(await svc(ctx).crocodial.reconcileNow(ctx.params.id))) as Handler,
  demoReady: (async ctx => ok(await svc(ctx).crocodial.demoReady(ctx.params.id))) as Handler,
  demoReadySet: (async ctx => ok(await svc(ctx).crocodial.demoReadySet(ctx.params.id, ctx.req.body))) as Handler,
  scheduleStatusesSet: (async ctx => ok(await svc(ctx).crocodial.scheduleStatusesSet(ctx.params.id, ctx.req.body))) as Handler,
  leadActivity: (async ctx => ok(await svc(ctx).crocodial.leadActivity(ctx.params.id))) as Handler,
  teamLeads: (async ctx => ok(await svc(ctx).crocodial.teamLeads(ctx.req.query))) as Handler,
  activity: (async ctx => ok(await svc(ctx).crocodial.activity(ctx.req.query))) as Handler,
  teamActivity: (async ctx => ok(await svc(ctx).crocodial.teamActivity(ctx.req.query))) as Handler,
  leads: (async ctx => ok(await svc(ctx).crocodial.leads(ctx.req.query))) as Handler,
  leadDemoRequired: (async ctx => ok(await svc(ctx).crocodial.leadDemoRequired(ctx.params.externalId, ctx.req.body))) as Handler,
  refreshCapabilities: (async ctx => ok(await svc(ctx).crocodial.refreshCapabilities())) as Handler,
  // the read of the connections this request started runs after the answer (Cloudflare waitUntil)
  refresh: (async ctx => {
    const r = await svc(ctx).crocodial.refresh(ctx.req.body);
    return { ...ok(r.data), after: r.after };
  }) as Handler,
  refreshStatus: (async ctx => ok(await svc(ctx).crocodial.refreshStatus(ctx.params.id))) as Handler,
  hrSyncStatus: (async ctx => ok(await svc(ctx).crocodial.hrSyncStatus(ctx.params.id))) as Handler,
  connectionHealth: (async ctx => ok(await svc(ctx).crocodial.connectionHealth(ctx.req.headers.host))) as Handler
};

export const leadWhatsAppController = {
  settings: (async ctx => ok(await svc(ctx).leadWhatsApp.settings())) as Handler,
  setSettings: (async ctx => ok(await svc(ctx).leadWhatsApp.setSettings(ctx.req.body))) as Handler,
  history: (async ctx => ok(await svc(ctx).leadWhatsApp.history(ctx.params.id))) as Handler,
  resend: (async ctx => ok(await svc(ctx).leadWhatsApp.resend(ctx.params.id))) as Handler
};
// Demo WhatsApp (20270430000200): settings, a demo's message status, Send again
export const demoWhatsAppController = {
  settings: (async ctx => ok(await svc(ctx).demoWhatsApp.settings())) as Handler,
  saveSettings: (async ctx => ok(await svc(ctx).demoWhatsApp.saveSettings(ctx.req.body))) as Handler,
  forDemo: (async ctx => ok(await svc(ctx).demoWhatsApp.forDemo(ctx.params.id))) as Handler,
  retry: (async ctx => ok(await svc(ctx).demoWhatsApp.retry(ctx.params.id))) as Handler
};

export const meetingsController = {
  list: (async ctx => ok(await svc(ctx).meetings.list(ctx.req.query))) as Handler,
  detail: (async ctx => ok(await svc(ctx).meetings.detail(ctx.params.id))) as Handler,
  create: (async ctx => ok(await svc(ctx).meetings.create(ctx.req.body), 201)) as Handler,
  reschedule: (async ctx => ok(await svc(ctx).meetings.reschedule(ctx.params.id, ctx.req.body))) as Handler,
  cancel: (async ctx => ok(await svc(ctx).meetings.cancel(ctx.params.id, ctx.req.body))) as Handler,
  complete: (async ctx => ok(await svc(ctx).meetings.complete(ctx.params.id, ctx.req.body))) as Handler,
  decide: (async ctx => ok(await svc(ctx).meetings.decide(ctx.params.id, ctx.req.body))) as Handler,
  answerProposal: (async ctx => ok(await svc(ctx).meetings.answerProposal(ctx.params.id, ctx.req.body))) as Handler,
  respond: (async ctx => ok(await svc(ctx).meetings.respond(ctx.params.id, ctx.req.body))) as Handler,
  approvals: (async ctx => ok(await svc(ctx).meetings.approvals())) as Handler,
  presence: (async ctx => ok(await svc(ctx).meetings.presence(ctx.req.query))) as Handler,
  ceoPresence: (async ctx => ok(await svc(ctx).meetings.ceoPresence())) as Handler,
  ceoOffice: (async ctx => ok(await svc(ctx).meetings.ceoOffice())) as Handler,
  ceoArrived: (async ctx => ok(await svc(ctx).meetings.ceoArrived(ctx.req.body))) as Handler,
  ceoNotArrived: (async ctx => ok(await svc(ctx).meetings.ceoNotArrived(ctx.req.body))) as Handler,
  ceoArrivalUndo: (async ctx => ok(await svc(ctx).meetings.ceoArrivalUndo(ctx.req.body))) as Handler,
  roomLink: (async ctx => ok(await svc(ctx).meetings.roomLink())) as Handler,
  setRoomLink: (async ctx => ok(await svc(ctx).meetings.setRoomLink(ctx.req.body))) as Handler,
  clientList: (async ctx => ok(await svc(ctx).meetings.clientList(ctx.req.query))) as Handler,
  createClient: (async ctx => ok(await svc(ctx).meetings.createClient(ctx.req.body), 201)) as Handler,
  mailLog: (async ctx => ok(await svc(ctx).meetings.mailLog(ctx.params.id))) as Handler,
  mailRetry: (async ctx => ok(await svc(ctx).meetings.mailRetry(ctx.params.id))) as Handler,
  presenceEnter: (async ctx => ok(await svc(ctx).meetings.presenceEnter(ctx.req.body))) as Handler,
  presenceExit: (async ctx => ok(await svc(ctx).meetings.presenceExit())) as Handler,
  ceoRequests: (async ctx => ok(await svc(ctx).meetings.ceoRequests(ctx.req.query))) as Handler,
  directory: (async ctx => ok(await svc(ctx).meetings.directory(ctx.req.query))) as Handler,
  directoryGroup: (async ctx => ok(await svc(ctx).meetings.directoryGroup(ctx.req.query))) as Handler,
  busy: (async ctx => ok(await svc(ctx).meetings.busy(ctx.req.body))) as Handler,
  settings: (async ctx => ok(await svc(ctx).meetings.settings())) as Handler,
  setAvailability: (async ctx => ok(await svc(ctx).meetings.setAvailability(ctx.req.body))) as Handler,
  saveBookingLink: (async ctx => ok(await svc(ctx).meetings.saveBookingLink(ctx.req.body))) as Handler,
  setDelegates: (async ctx => ok(await svc(ctx).meetings.setDelegates(ctx.req.body))) as Handler,
  googleStatus: (async ctx => ok(await svc(ctx).meetings.googleStatus())) as Handler,
  googleConnect: (async ctx => { const { url, cookie } = svc(ctx).meetings.googleConnect(ctx.actor, ctx.req.body); return { ...ok({ url }), setCookie: cookie }; }) as Handler,
  googleDisconnect: (async ctx => ok(await svc(ctx).meetings.googleDisconnect(ctx.actor))) as Handler,
  // post-meeting summaries and the CEO's Meeting Decisions (20270124000200)
  summary: (async ctx => ok(await svc(ctx).meetings.summary(ctx.params.id))) as Handler,
  summaryAttendance: (async ctx => ok(await svc(ctx).meetings.confirmAttendance(ctx.params.id, ctx.req.body))) as Handler,
  summaryOwner: (async ctx => ok(await svc(ctx).meetings.assignSummaryOwner(ctx.params.id, ctx.req.body))) as Handler,
  summaryDraft: (async ctx => ok(await svc(ctx).meetings.saveSummaryDraft(ctx.params.id, ctx.req.body))) as Handler,
  summarySubmit: (async ctx => ok(await svc(ctx).meetings.submitSummary(ctx.params.id, ctx.req.body))) as Handler,
  summaryClarify: (async ctx => ok(await svc(ctx).meetings.clarifySummary(ctx.actor, ctx.params.id, ctx.req.body), 201)) as Handler,
  summaryReply: (async ctx => ok(await svc(ctx).meetings.replySummary(ctx.params.id, ctx.req.body), 201)) as Handler,
  summaryFlag: (async ctx => ok(await svc(ctx).meetings.flagSummaryItem(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  summaryActionUpdate: (async ctx => ok(await svc(ctx).meetings.updateSummaryAction(ctx.params.id, ctx.req.body))) as Handler,
  summaries: (async ctx => ok(await svc(ctx).meetings.summaries(ctx.req.query))) as Handler,
  myActions: (async ctx => ok(await svc(ctx).meetings.myActions())) as Handler,
  reportsOverview: (async ctx => ok(await svc(ctx).meetings.reportsOverview(ctx.actor, ctx.req.query))) as Handler,
  // the Managing Director's WhatsApp of each summary (20270418000100)
  summaryMdMessages: (async ctx => ok(await svc(ctx).meetings.mdMessageSettings(ctx.actor))) as Handler,
  summaryMdMessagesSave: (async ctx => ok(await svc(ctx).meetings.setMdMessageSettings(ctx.actor, ctx.req.body))) as Handler,
  reports: (async ctx => ok(await svc(ctx).meetings.reports(ctx.actor, ctx.req.query))) as Handler,
  report: (async ctx => ok(await svc(ctx).meetings.report(ctx.actor, ctx.params.id))) as Handler,
  reportActions: (async ctx => ok(await svc(ctx).meetings.reportActions(ctx.actor, ctx.req.query))) as Handler
};

/** Bugs for the Developers team (20270122000300). */
// Dashboard Explorer (20270301000100): only the Managing Director (the database checks the caller)
export const dashboardExplorerController = {
  startSession: (async ctx => ok(await svc(ctx).dashboardExplorer.startSession(ctx.req.body), 201)) as Handler,
  endSession: (async ctx => ok(await svc(ctx).dashboardExplorer.endSession(ctx.req.body))) as Handler,
  recent: (async ctx => ok(await svc(ctx).dashboardExplorer.recent())) as Handler,
  suggest: (async ctx => ok(await svc(ctx).dashboardExplorer.suggest(ctx.req.body), 201)) as Handler,
  requests: (async ctx => ok(await svc(ctx).dashboardExplorer.requests())) as Handler
};

export const bugsController = {
  access: (async ctx => ok(await svc(ctx).bugs.access())) as Handler,
  submit: (async ctx => ok(await svc(ctx).bugs.submit(ctx.req.body), 201)) as Handler,
  mine: (async ctx => ok(await svc(ctx).bugs.mine(ctx.req.query))) as Handler,
  followUp: (async ctx => ok(await svc(ctx).bugs.followUp(ctx.params.id, ctx.req.body), 201)) as Handler,
  reply: (async ctx => ok(await svc(ctx).bugs.reply(ctx.params.id, ctx.req.body), 201)) as Handler,
  myDetail: (async ctx => ok(await svc(ctx).bugs.myDetail(ctx.params.id))) as Handler,
  list: (async ctx => ok(await svc(ctx).bugs.list(ctx.req.query))) as Handler,
  detail: (async ctx => ok(await svc(ctx).bugs.detail(ctx.params.id))) as Handler,
  assign: (async ctx => ok(await svc(ctx).bugs.assign(ctx.params.id, ctx.req.body))) as Handler,
  setStatus: (async ctx => ok(await svc(ctx).bugs.setStatus(ctx.params.id, ctx.req.body))) as Handler,
  addUpdate: (async ctx => ok(await svc(ctx).bugs.addUpdate(ctx.params.id, ctx.req.body), 201)) as Handler,
  comment: (async ctx => ok(await svc(ctx).bugs.comment(ctx.params.id, ctx.req.body), 201)) as Handler,
  team: (async ctx => ok(await svc(ctx).bugs.team())) as Handler,
  setTeam: (async ctx => ok(await svc(ctx).bugs.setTeam(ctx.req.body))) as Handler,
  // 20270414000600: the applications for the form; triage and duplicates (the lead)
  projects: (async ctx => ok(await svc(ctx).bugs.projects())) as Handler,
  triage: (async ctx => ok(await svc(ctx).bugs.triage(ctx.params.id, ctx.req.body))) as Handler,
  markDuplicate: (async ctx => ok(await svc(ctx).bugs.markDuplicate(ctx.params.id, ctx.req.body))) as Handler,
  // 20270414000700: the tasks that do the work
  linkTask: (async ctx => ok(await svc(ctx).bugs.linkTask(ctx.params.id, ctx.req.body), 201)) as Handler,
  unlinkTask: (async ctx => ok(await svc(ctx).bugs.unlinkTask(ctx.params.id, ctx.params.taskId))) as Handler,
  createTask: (async ctx => ok(await svc(ctx).bugs.createTask(ctx.params.id, ctx.req.body), 201)) as Handler,
  slaSettings: (async ctx => ok(await svc(ctx).bugs.slaSettings())) as Handler,
  saveSlaSettings: (async ctx => ok(await svc(ctx).bugs.saveSlaSettings(ctx.req.body))) as Handler,
  // 20270504000100: the simple Bugs table and Delete bug
  board: (async ctx => ok(await svc(ctx).bugs.board())) as Handler,
  remove: (async ctx => ok(await svc(ctx).bugs.remove(ctx.params.id))) as Handler
};

// Developers > Bugs: Export PDF / Send to HR, and HR > Bugs (20270504000100)
export const bugReportController = {
  access: (async ctx => ok(await svc(ctx).bugReports.access())) as Handler,
  exportPdf: (async ctx => ok(await svc(ctx).bugReports.exportPdf())) as Handler,
  send: (async ctx => ok(await svc(ctx).bugReports.send(ctx.req.body), 201)) as Handler,
  list: (async ctx => ok(await svc(ctx).bugReports.list(ctx.req.query))) as Handler,
  file: (async ctx => ok(await svc(ctx).bugReports.file(ctx.params.id, ctx.req.query))) as Handler
};

// Company Notice Board (20270131000200): everyone reads; the database decides who publishes, edits and archives
export const noticesController = {
  list: (async ctx => ok(await svc(ctx).notices.list(ctx.req.query))) as Handler,
  unreadCount: (async ctx => ok(await svc(ctx).notices.unreadCount())) as Handler,
  audience: (async ctx => ok(await svc(ctx).notices.audienceOptions())) as Handler,
  pending: (async ctx => ok(await svc(ctx).notices.pending())) as Handler,
  acknowledge: (async ctx => ok(await svc(ctx).notices.acknowledge(ctx.params.id))) as Handler,
  managers: (async ctx => ok(await svc(ctx).notices.managers())) as Handler,
  managerSet: (async ctx => ok(await svc(ctx).notices.managerSet(ctx.params.profileId, ctx.req.body))) as Handler,
  open: (async ctx => ok(await svc(ctx).notices.open(ctx.params.id))) as Handler,
  receipts: (async ctx => ok(await svc(ctx).notices.receipts(ctx.params.id))) as Handler,
  publish: (async ctx => ok(await svc(ctx).notices.publish(ctx.req.body), 201)) as Handler,
  update: (async ctx => ok(await svc(ctx).notices.update(ctx.params.id, ctx.req.body))) as Handler,
  archive: (async ctx => ok(await svc(ctx).notices.archive(ctx.params.id))) as Handler,
  delete: (async ctx => ok(await svc(ctx).notices.delete(ctx.params.id))) as Handler
};

export const employeeCasesController = {
  // the employee
  submitIssue: (async ctx => ok(await svc(ctx).employeeCases.submitIssue(ctx.req.body), 201)) as Handler,
  myDetails: (async ctx => ok(await svc(ctx).employeeCases.myDetails())) as Handler,
  myIssues: (async ctx => ok(await svc(ctx).employeeCases.myIssues(ctx.req.query))) as Handler,
  myIssue: (async ctx => ok(await svc(ctx).employeeCases.myIssue(ctx.params.id))) as Handler,
  replyToIssue: (async ctx => ok(await svc(ctx).employeeCases.replyToIssue(ctx.params.id, ctx.req.body))) as Handler,
  submitMeeting: (async ctx => ok(await svc(ctx).employeeCases.submitMeeting(ctx.req.body), 201)) as Handler,
  myMeetings: (async ctx => ok(await svc(ctx).employeeCases.myMeetings(ctx.req.query))) as Handler,
  myMeeting: (async ctx => ok(await svc(ctx).employeeCases.myMeeting(ctx.params.id))) as Handler,
  cancelMyMeeting: (async ctx => ok(await svc(ctx).employeeCases.cancelMyMeeting(ctx.params.id, ctx.req.body))) as Handler,
  answerAlternative: (async ctx => ok(await svc(ctx).employeeCases.answerAlternative(ctx.params.id, ctx.req.body))) as Handler,
  beginUpload: (async ctx => ok(await svc(ctx).employeeCases.beginUpload(ctx.req.body), 201)) as Handler,
  completeUpload: (async ctx => ok(await svc(ctx).employeeCases.completeUpload(ctx.params.id))) as Handler,
  abortUpload: (async ctx => ok(await svc(ctx).employeeCases.abortUpload(ctx.params.id))) as Handler,
  attachmentUrl: (async ctx => ok(await svc(ctx).employeeCases.attachmentUrl(ctx.params.id, ctx.req.query))) as Handler,
  // HR
  assignees: (async ctx => ok(await svc(ctx).employeeCases.assignees())) as Handler,
  departments: (async ctx => ok(await svc(ctx).employeeCases.departments())) as Handler,
  issueOverview: (async ctx => ok(await svc(ctx).employeeCases.issueOverview())) as Handler,
  hrIssues: (async ctx => ok(await svc(ctx).employeeCases.hrIssues(ctx.req.query))) as Handler,
  hrIssue: (async ctx => ok(await svc(ctx).employeeCases.hrIssue(ctx.params.id))) as Handler,
  escalateIssue: (async ctx => ok(await svc(ctx).employeeCases.escalateIssue(ctx.params.id, ctx.req.body))) as Handler,
  assignIssue: (async ctx => ok(await svc(ctx).employeeCases.assignIssue(ctx.params.id, ctx.req.body))) as Handler,
  setIssueStatus: (async ctx => ok(await svc(ctx).employeeCases.setIssueStatus(ctx.params.id, ctx.req.body))) as Handler,
  respondToIssue: (async ctx => ok(await svc(ctx).employeeCases.respondToIssue(ctx.params.id, ctx.req.body))) as Handler,
  noteOnIssue: (async ctx => ok(await svc(ctx).employeeCases.noteOnIssue(ctx.params.id, ctx.req.body))) as Handler,
  meetingOverview: (async ctx => ok(await svc(ctx).employeeCases.meetingOverview())) as Handler,
  hrMeetings: (async ctx => ok(await svc(ctx).employeeCases.hrMeetings(ctx.req.query))) as Handler,
  hrMeeting: (async ctx => ok(await svc(ctx).employeeCases.hrMeeting(ctx.params.id))) as Handler,
  assignMeeting: (async ctx => ok(await svc(ctx).employeeCases.assignMeeting(ctx.params.id, ctx.req.body))) as Handler,
  noteOnMeeting: (async ctx => ok(await svc(ctx).employeeCases.noteOnMeeting(ctx.params.id, ctx.req.body))) as Handler,
  decideMeeting: (async ctx => ok(await svc(ctx).employeeCases.decideMeeting(ctx.params.id, ctx.req.body))) as Handler
};

export const ticketFilesController = {
  forTicket: (async ctx => ok(await svc(ctx).ticketFiles.forTicket(ctx.params.id))) as Handler,
  beginUpload: (async ctx => ok(await svc(ctx).ticketFiles.beginUpload(ctx.req.body), 201)) as Handler,
  completeUpload: (async ctx => ok(await svc(ctx).ticketFiles.completeUpload(ctx.params.id))) as Handler,
  abortUpload: (async ctx => ok(await svc(ctx).ticketFiles.abortUpload(ctx.params.id))) as Handler,
  attachmentUrl: (async ctx => ok(await svc(ctx).ticketFiles.attachmentUrl(ctx.params.id, ctx.req.query))) as Handler
};

/** Support Recharges (20270228000200): Panel and Message recharges with a payment screenshot; the database decides who sees and changes what. */
export const paymentProofsController = {
  list: (async ctx => ok(await svc(ctx).paymentProofs.list(ctx.params.id))) as Handler,
  beginUpload: (async ctx => ok(await svc(ctx).paymentProofs.beginUpload(ctx.params.id, ctx.req.body), 201)) as Handler,
  completeUpload: (async ctx => ok(await svc(ctx).paymentProofs.completeUpload(ctx.params.id))) as Handler,
  abortUpload: (async ctx => ok(await svc(ctx).paymentProofs.abortUpload(ctx.params.id))) as Handler,
  fileUrl: (async ctx => ok(await svc(ctx).paymentProofs.fileUrl(ctx.params.id, ctx.req.query))) as Handler
};

export const supportRechargesController = {
  list: (async ctx => ok(await svc(ctx).supportRecharges.list(ctx.req.query))) as Handler,
  get: (async ctx => ok(await svc(ctx).supportRecharges.get(ctx.params.id))) as Handler,
  create: (async ctx => ok(await svc(ctx).supportRecharges.create(ctx.req.body), 201)) as Handler,
  update: (async ctx => ok(await svc(ctx).supportRecharges.update(ctx.params.id, ctx.req.body))) as Handler,
  customers: (async ctx => ok(await svc(ctx).supportRecharges.customers(ctx.req.query))) as Handler,
  customerContext: (async ctx => ok(await svc(ctx).supportRecharges.customerContext(ctx.params.id))) as Handler,
  performance: (async ctx => ok(await svc(ctx).supportRecharges.performance(ctx.req.query))) as Handler,
  report: (async ctx => ok(await svc(ctx).supportRecharges.report(ctx.req.query))) as Handler,
  rmChoices: (async ctx => ok(await svc(ctx).supportRecharges.rmChoices(ctx.req.query))) as Handler,
  reportFilters: (async ctx => ok(await svc(ctx).supportRecharges.reportFilters())) as Handler,
  verify: (async ctx => ok(await svc(ctx).supportRecharges.verify(ctx.params.id, ctx.req.body))) as Handler,
  correct: (async ctx => ok(await svc(ctx).supportRecharges.correct(ctx.params.id, ctx.req.body))) as Handler,
  beginUpload: (async ctx => ok(await svc(ctx).supportRecharges.beginUpload(ctx.req.body), 201)) as Handler,
  completeUpload: (async ctx => ok(await svc(ctx).supportRecharges.completeUpload(ctx.params.id))) as Handler,
  abortUpload: (async ctx => ok(await svc(ctx).supportRecharges.abortUpload(ctx.params.id))) as Handler,
  screenshotUrl: (async ctx => ok(await svc(ctx).supportRecharges.screenshotUrl(ctx.params.id, ctx.req.query))) as Handler
};

/** The invoice of a verified recharge and its delivery (Accounts only: the database checks every call). */
export const rechargeInvoicesController = {
  prefill: (async ctx => ok(await svc(ctx).rechargeInvoices.prefill(ctx.params.id, ctx.req.query))) as Handler,
  get: (async ctx => ok(await svc(ctx).rechargeInvoices.get(ctx.params.id))) as Handler,
  generate: (async ctx => ok(await svc(ctx).rechargeInvoices.generate(ctx.params.id, ctx.req.body), 201)) as Handler,
  retryPdf: (async ctx => ok(await svc(ctx).rechargeInvoices.retryPdf(ctx.params.id))) as Handler,
  fileUrl: (async ctx => ok(await svc(ctx).rechargeInvoices.fileUrl(ctx.params.id, ctx.req.query))) as Handler,
  send: (async ctx => ok(await svc(ctx).rechargeInvoices.send(ctx.params.id, ctx.req.body))) as Handler,
  setContact: (async ctx => ok(await svc(ctx).rechargeInvoices.setContact(ctx.params.id, ctx.req.body))) as Handler
};

export const notificationsController = {
  list: (async ctx => ok(await svc(ctx).notifications.list(ctx.req.query))) as Handler,
  unreadCount: (async ctx => ok(await svc(ctx).notifications.unreadCount())) as Handler,
  markRead: (async ctx => ok(await svc(ctx).notifications.markRead(ctx.params.id))) as Handler,
  markAllRead: (async ctx => ok(await svc(ctx).notifications.markAllRead())) as Handler,
  remove: (async ctx => {
    await svc(ctx).notifications.delete(ctx.params.id);
    return ok(null);
  }) as Handler,
  broadcast: (async ctx => ok(await svc(ctx).notifications.broadcast(ctx.actor, ctx.req.body), 201)) as Handler,
  // Notification Health (20270126000200): Super Admin and HR staff; the database checks the caller and audits each read
  health: (async ctx => ok(await svc(ctx).notificationHealth.report(ctx.req.query))) as Handler,
  healthEmployee: (async ctx => ok(await svc(ctx).notificationHealth.employee(ctx.params.profileId))) as Handler,
  healthTest: (async ctx => ok(await svc(ctx).notificationHealth.sendTest(ctx.params.profileId))) as Handler
};

// Email Management (20270201000100): settings, senders, rules and suppression for the Super Admin (checked again by the database);
// the history for everyone, scoped by the database to what each person's work allows.
export const emailController = {
  overview: (async ctx => ok(await svc(ctx).emailAdmin.overview())) as Handler,
  saveSettings: (async ctx => ok(await svc(ctx).emailAdmin.saveSettings(ctx.req.body))) as Handler,
  saveSender: (async ctx => ok(await svc(ctx).emailAdmin.saveSender(ctx.req.body))) as Handler,
  deleteSender: (async ctx => ok(await svc(ctx).emailAdmin.deleteSender(ctx.params.category))) as Handler,
  saveRule: (async ctx => ok(await svc(ctx).emailAdmin.saveRule(ctx.req.body))) as Handler,
  deleteRule: (async ctx => ok(await svc(ctx).emailAdmin.deleteRule(ctx.params.id))) as Handler,
  previewRule: (async ctx => ok(await svc(ctx).emailAdmin.previewRule(ctx.params.id, ctx.req.body))) as Handler,
  suppressions: (async ctx => ok(await svc(ctx).emailAdmin.suppressions(ctx.req.query))) as Handler,
  setSuppression: (async ctx => ok(await svc(ctx).emailAdmin.setSuppression(ctx.req.body))) as Handler,
  checkProvider: (async ctx => ok(await svc(ctx).emailAdmin.checkProvider(ctx.actor, ctx.params.provider))) as Handler,
  history: (async ctx => ok(await svc(ctx).emailAdmin.history(ctx.req.query))) as Handler,
  historyDetail: (async ctx => ok(await svc(ctx).emailAdmin.historyDetail(ctx.params.id))) as Handler,
  reviewMessage: (async ctx => ok(await svc(ctx).emailAdmin.reviewMessage(ctx.params.id, ctx.req.body))) as Handler
};

export const organizationController = {
  listDepartments: (async ctx => ok(await svc(ctx).organization.listDepartments())) as Handler,
  createDepartment: (async ctx => ok(await svc(ctx).organization.createDepartment(ctx.actor, ctx.req.body), 201)) as Handler,
  updateDepartment: (async ctx => ok(await svc(ctx).organization.updateDepartment(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  deleteDepartment: (async ctx => {
    await svc(ctx).organization.deleteDepartment(ctx.actor, ctx.params.id);
    return ok(null);
  }) as Handler,
  listTeams: (async ctx => ok(await svc(ctx).organization.listTeams(ctx.req.query))) as Handler,
  createTeam: (async ctx => ok(await svc(ctx).organization.createTeam(ctx.actor, ctx.req.body), 201)) as Handler,
  updateTeam: (async ctx => ok(await svc(ctx).organization.updateTeam(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  deleteTeam: (async ctx => {
    await svc(ctx).organization.deleteTeam(ctx.actor, ctx.params.id);
    return ok(null);
  }) as Handler
};

import { runHrAutomation } from '../automations/hrDispatcher.js';

// HR Awards (20270203000100): Award Management > Awards; the database allows HR staff and the Super Admin
/** HR dashboard upgrade (docs/hr-dashboard-upgrade.md): reviews, holidays (later phases add attendance statement and Telecaller performance). */
// Intern management (20270320000100): the HR members named for it; the Super Admin keeps the list
export const internshipsController = {
  access: (async ctx => ok(await svc(ctx).internships.access())) as Handler,
  list: (async ctx => ok(await svc(ctx).internships.list(ctx.req.query))) as Handler,
  detail: (async ctx => ok(await svc(ctx).internships.detail(ctx.params.key))) as Handler,
  setType: (async ctx => ok(await svc(ctx).internships.setType(ctx.req.body))) as Handler,
  setDates: (async ctx => ok(await svc(ctx).internships.setDates(ctx.req.body))) as Handler,
  extend: (async ctx => ok(await svc(ctx).internships.extend(ctx.params.key, ctx.req.body))) as Handler,
  review: (async ctx => ok(await svc(ctx).internships.review(ctx.params.key, ctx.req.body))) as Handler,
  complete: (async ctx => ok(await svc(ctx).internships.complete(ctx.params.key, ctx.req.body))) as Handler,
  // Team Members and Confirm (20270324000100)
  teamMembers: (async ctx => ok(await svc(ctx).internships.teamMembers(ctx.req.query))) as Handler,
  confirm: (async ctx => ok(await svc(ctx).internships.confirm(ctx.params.key, ctx.req.body))) as Handler,
  retryEmail: (async ctx => ok(await svc(ctx).internships.retryEmail(ctx.params.key))) as Handler,
  managers: (async ctx => ok(await svc(ctx).internships.managers())) as Handler,
  setManager: (async ctx => ok(await svc(ctx).internships.setManager(ctx.req.body))) as Handler
};

export const hrUpgradeController = {
  reviews: (async ctx => ok(await svc(ctx).hrUpgrade.reviews(ctx.req.query))) as Handler,
  myReviews: (async ctx => ok(await svc(ctx).hrUpgrade.myReviews())) as Handler,
  review: (async ctx => ok(await svc(ctx).hrUpgrade.review(ctx.params.id))) as Handler,
  saveEvaluation: (async ctx => ok(await svc(ctx).hrUpgrade.saveEvaluation(ctx.params.id, ctx.req.body))) as Handler,
  returnEvaluation: (async ctx => ok(await svc(ctx).hrUpgrade.returnEvaluation(ctx.params.id, ctx.req.body))) as Handler,
  reassign: (async ctx => ok(await svc(ctx).hrUpgrade.reassign(ctx.params.id, ctx.req.body))) as Handler,
  start: (async ctx => ok(await svc(ctx).hrUpgrade.start(ctx.params.id))) as Handler,
  confirm: (async ctx => ok(await svc(ctx).hrUpgrade.confirmEmployee(ctx.params.id, ctx.req.body))) as Handler,
  extend: (async ctx => ok(await svc(ctx).hrUpgrade.extendEmployee(ctx.params.id, ctx.req.body))) as Handler,
  decide: (async ctx => ok(await svc(ctx).hrUpgrade.decide(ctx.params.id, ctx.req.body))) as Handler,
  holidays: (async ctx => ok(await svc(ctx).hrUpgrade.holidays(ctx.req.query))) as Handler,
  setHoliday: (async ctx => ok(await svc(ctx).hrUpgrade.setHoliday(ctx.req.body))) as Handler,
  statement: (async ctx => ok(await svc(ctx).hrUpgrade.statement(ctx.req.body))) as Handler,
  statementOptions: (async ctx => ok(await svc(ctx).hrUpgrade.statementOptions())) as Handler,
  exportPage: (async ctx => ok(await svc(ctx).hrUpgrade.exportPage(ctx.req.body))) as Handler,
  exportHistory: (async ctx => ok(await svc(ctx).hrUpgrade.exportHistory())) as Handler,
  setBiometricId: (async ctx => ok(await svc(ctx).hrUpgrade.setBiometricId(ctx.req.body))) as Handler,
  // Phase 3: Telecaller performance
  tcList: (async ctx => ok(await svc(ctx).hrUpgrade.tcList(ctx.req.query))) as Handler,
  tcProfile: (async ctx => ok(await svc(ctx).hrUpgrade.tcProfile(ctx.params.id, ctx.req.query))) as Handler,
  tcTargets: (async ctx => ok(await svc(ctx).hrUpgrade.tcTargets())) as Handler,
  tcSetTarget: (async ctx => ok(await svc(ctx).hrUpgrade.tcSetTarget(ctx.req.body))) as Handler,
  tcPolicy: (async ctx => ok(await svc(ctx).hrUpgrade.tcPolicy())) as Handler,
  tcSetPolicy: (async ctx => ok(await svc(ctx).hrUpgrade.tcSetPolicy(ctx.req.body))) as Handler,
  tcRecalculate: (async ctx => ok(await svc(ctx).hrUpgrade.tcRecalculate(ctx.params.id, ctx.req.body))) as Handler,
  tcSchedule: (async ctx => ok(await svc(ctx).hrUpgrade.tcSchedule(ctx.params.id, ctx.req.body))) as Handler,
  tcReport: (async ctx => ok(await svc(ctx).hrUpgrade.tcReport(ctx.params.id, ctx.req.body))) as Handler,
  tcClosePlan: (async ctx => ok(await svc(ctx).hrUpgrade.tcClosePlan(ctx.params.id, ctx.req.body))) as Handler,
  tcMine: (async ctx => ok(await svc(ctx).hrUpgrade.tcMine())) as Handler,
  tcUpdateTarget: (async ctx => ok(await svc(ctx).hrUpgrade.tcUpdateTarget(ctx.params.id, ctx.req.body))) as Handler,
  tcReviews: (async ctx => ok(await svc(ctx).hrUpgrade.tcReviews(ctx.req.query))) as Handler,
  tcPendingReviews: (async ctx => ok(await svc(ctx).hrUpgrade.tcPendingReviews())) as Handler,
  tcReview: (async ctx => ok(await svc(ctx).hrUpgrade.tcReview(ctx.params.id))) as Handler,
  tcCancel: (async ctx => ok(await svc(ctx).hrUpgrade.tcCancel(ctx.params.id, ctx.req.body))) as Handler,
  tcCreatePlan: (async ctx => ok(await svc(ctx).hrUpgrade.tcCreatePlan(ctx.req.body))) as Handler,
  tcUpdatePlan: (async ctx => ok(await svc(ctx).hrUpgrade.tcUpdatePlan(ctx.params.id, ctx.req.body))) as Handler
};

export const hrAwardsController = {
  overview: (async ctx => ok(await svc(ctx).hrAwards.overview(ctx.req.query))) as Handler,
  options: (async ctx => ok(await svc(ctx).hrAwards.options())) as Handler,
  detail: (async ctx => ok(await svc(ctx).hrAwards.detail(ctx.params.code, ctx.req.query))) as Handler,
  nominate: (async ctx => ok(await svc(ctx).hrAwards.nominate(ctx.params.code, ctx.req.body), 201)) as Handler,
  updateNominee: (async ctx => ok(await svc(ctx).hrAwards.updateNominee(ctx.params.id, ctx.req.body))) as Handler,
  removeNominee: (async ctx => ok(await svc(ctx).hrAwards.removeNominee(ctx.params.id, ctx.req.body))) as Handler,
  declareWinners: (async ctx => ok(await svc(ctx).hrAwards.declareWinners(ctx.req.body))) as Handler,
  updateWinner: (async ctx => ok(await svc(ctx).hrAwards.updateWinner(ctx.params.id, ctx.req.body))) as Handler,
  revokeWinner: (async ctx => ok(await svc(ctx).hrAwards.revokeWinner(ctx.params.id, ctx.req.body))) as Handler
};

export const hrController = {
  recordRmLogin: (async ctx => (await svc(ctx).hr.recordRmLogin(), ok(null))) as Handler,
  attendance: (async ctx => ok(await svc(ctx).hr.attendance(ctx.req.query))) as Handler,
  manualPunch: (async ctx => (await svc(ctx).hr.manualPunch(ctx.req.body), ok(null, 201))) as Handler,
  personalDetails: (async ctx => ok(await svc(ctx).hr.personalDetails())) as Handler,
  submitLeave: (async ctx => ok(await svc(ctx).hr.submitLeave(ctx.req.body), 201)) as Handler,
  myLeave: (async ctx => ok(await svc(ctx).hr.myLeave())) as Handler,
  submitPaidLeave: (async ctx => ok(await svc(ctx).hr.submitPaidLeave(ctx.req.body), 201)) as Handler,
  myPaidLeave: (async ctx => ok(await svc(ctx).hr.myPaidLeave())) as Handler,
  paidLeaveList: (async ctx => ok(await svc(ctx).hr.paidLeaveList(ctx.req.query))) as Handler,
  paidLeaveDetail: (async ctx => ok(await svc(ctx).hr.paidLeaveDetail(ctx.params.profileId))) as Handler,
  paidLeaveAdjust: (async ctx => ok(await svc(ctx).hr.paidLeaveAdjust(ctx.params.profileId, ctx.req.body), 201)) as Handler,
  paidLeavePolicy: (async ctx => ok(await svc(ctx).hr.paidLeavePolicy(ctx.req.body))) as Handler,
  confirmationDate: (async ctx => ok(await svc(ctx).hr.confirmationDate(ctx.params.id, ctx.req.body))) as Handler,
  leaveToReview: (async ctx => ok(await svc(ctx).hr.leaveToReview())) as Handler,
  decideAsDepartmentHead: (async ctx => ok(await svc(ctx).hr.decideAsDepartmentHead(ctx.params.id, ctx.req.body))) as Handler,
  decideAsHr: (async ctx => ok(await svc(ctx).hr.decideAsHr(ctx.params.id, ctx.req.body))) as Handler,
  decideLeave: (async ctx => ok(await svc(ctx).hr.decideLeave(ctx.params.id, ctx.req.body))) as Handler,
  resubmitLeave: (async ctx => ok(await svc(ctx).hr.resubmitLeave(ctx.params.id, ctx.req.body))) as Handler,
  setLeaveWorkflow: (async ctx => ok(await svc(ctx).hr.setLeaveWorkflow(ctx.req.body))) as Handler,
  setSupportDesk: (async ctx => ok(await svc(ctx).hr.setSupportDesk(ctx.req.body))) as Handler,
  monthlySummary: (async ctx => ok(await svc(ctx).hr.monthlySummary(ctx.req.query))) as Handler,
  emailOverview: (async ctx => ok(await svc(ctx).hr.emailOverview())) as Handler,
  emailCards: (async ctx => ok(await svc(ctx).hr.emailCards())) as Handler,
  emailHistory: (async ctx => ok(await svc(ctx).hr.emailHistory(ctx.req.query))) as Handler,
  probationList: (async ctx => ok(await svc(ctx).hr.probationList())) as Handler,
  confirmProbation: (async ctx => ok(await svc(ctx).hr.confirmProbation(ctx.params.id, ctx.req.body))) as Handler,
  dismissProbation: (async ctx => ok(await svc(ctx).hr.dismissProbation(ctx.params.id, ctx.req.body))) as Handler,
  retryProbationEmail: (async ctx => ok(await svc(ctx).hr.retryProbationEmail(ctx.params.id))) as Handler,
  remindOverdueProbation: (async ctx => ok(await svc(ctx).hr.remindOverdueProbation(ctx.params.id))) as Handler,
  retryEmail: (async ctx => ok(await svc(ctx).hr.retryEmail(ctx.params.id))) as Handler,
  emailDataIssues: (async ctx => ok(await svc(ctx).hr.emailDataIssues())) as Handler,
  setEmployeeDates: (async ctx => ok(await svc(ctx).hr.setEmployeeDates(ctx.req.body))) as Handler,
  /** "Run the check now": decides what is due and sends it (HR staff only; the same work the scheduler does). */
  runEmailAutomation: (async ctx => {
    await svc(ctx).hr.emailOverview(); // the database refuses anyone who is not HR staff
    return ok(await runHrAutomation({ telecaller: true }));
  }) as Handler
};

/** Documents on an employee's HR profile (HR staff upload / delete; the employee may read their own). */
export const hrEmployeeFilesController = {
  list: (async ctx => ok(await svc(ctx).hrEmployeeFiles.list(ctx.req.query))) as Handler,
  beginUpload: (async ctx => ok(await svc(ctx).hrEmployeeFiles.beginUpload(ctx.req.body), 201)) as Handler,
  completeUpload: (async ctx => ok(await svc(ctx).hrEmployeeFiles.completeUpload(ctx.params.id))) as Handler,
  abortUpload: (async ctx => ok(await svc(ctx).hrEmployeeFiles.abortUpload(ctx.params.id))) as Handler,
  fileUrl: (async ctx => ok(await svc(ctx).hrEmployeeFiles.fileUrl(ctx.params.id, ctx.req.query))) as Handler,
  remove: (async ctx => ok(await svc(ctx).hrEmployeeFiles.remove(ctx.params.id))) as Handler
};

export const hrDocumentController = {
  prefill: (async ctx => ok(await svc(ctx).hrDocuments.prefill(ctx.req.query))) as Handler,
  preview: (async ctx => ok(await svc(ctx).hrDocuments.preview(ctx.req.body))) as Handler,
  generate: (async ctx => ok(await svc(ctx).hrDocuments.generate(ctx.req.body), 201)) as Handler,
  list: (async ctx => ok(await svc(ctx).hrDocuments.list(ctx.req.query))) as Handler,
  download: (async ctx => ok(await svc(ctx).hrDocuments.download(ctx.params.id))) as Handler,
  templateState: (async ctx => ok(await svc(ctx).hrDocuments.templateState(ctx.params.type))) as Handler,
  templateVersion: (async ctx => ok(await svc(ctx).hrDocuments.templateVersion(ctx.params.type, ctx.params.version))) as Handler,
  saveTemplate: (async ctx => ok(await svc(ctx).hrDocuments.saveTemplate(ctx.params.type, ctx.req.body), 201)) as Handler,
  // role-based Offer Letter templates (20270206000100)
  offerTemplates: (async ctx => ok(await svc(ctx).hrDocuments.offerTemplates())) as Handler,
  offerLetterheads: (async ctx => ok(await svc(ctx).hrDocuments.offerLetterheads())) as Handler,
  offerTemplateHistory: (async ctx => ok(await svc(ctx).hrDocuments.offerTemplateHistory(ctx.params.id))) as Handler,
  offerTemplateVersion: (async ctx => ok(await svc(ctx).hrDocuments.offerTemplateVersion(ctx.params.id, ctx.params.version))) as Handler,
  createOfferTemplate: (async ctx => ok(await svc(ctx).hrDocuments.saveOfferTemplate(null, ctx.req.body), 201)) as Handler,
  saveOfferTemplate: (async ctx => ok(await svc(ctx).hrDocuments.saveOfferTemplate(ctx.params.id, ctx.req.body), 201)) as Handler,
  previewOfferTemplate: (async ctx => ok(await svc(ctx).hrDocuments.previewOfferTemplate(ctx.req.body))) as Handler,
  uploadOfferTemplateFile: (async ctx => ok(await svc(ctx).hrDocuments.uploadOfferTemplateFile(ctx.req.body), 201)) as Handler,
  offerTemplateFileUrl: (async ctx => ok(await svc(ctx).hrDocuments.offerTemplateFileUrl(ctx.params.id))) as Handler
};

/** Salary, attendance-based payroll and the Salary Wallet (20270721000200). */
export const payrollController = {
  settings: (async ctx => ok(await svc(ctx).payroll.settings())) as Handler,
  saveSettings: (async ctx => ok(await svc(ctx).payroll.saveSettings(ctx.req.body))) as Handler,
  paidLeaveExpiry: (async ctx => ok(await svc(ctx).payroll.paidLeaveExpiry(ctx.req.body))) as Handler,
  salaries: (async ctx => ok(await svc(ctx).payroll.salaries(ctx.req.query))) as Handler,
  salaryHistory: (async ctx => ok(await svc(ctx).payroll.salaryHistory(ctx.params.id))) as Handler,
  setSalary: (async ctx => ok(await svc(ctx).payroll.setSalary(ctx.params.id, ctx.req.body))) as Handler,
  report: (async ctx => ok(await svc(ctx).payroll.report(ctx.req.query))) as Handler,
  employeeMonth: (async ctx => ok(await svc(ctx).payroll.employeeMonth(ctx.params.id, ctx.req.query))) as Handler,
  statement: (async ctx => ok(await svc(ctx).payroll.statement(ctx.params.id, ctx.req.query))) as Handler,
  finalise: (async ctx => ok(await svc(ctx).payroll.finalise(ctx.req.body))) as Handler,
  addAdjustment: (async ctx => ok(await svc(ctx).payroll.addAdjustment(ctx.params.id, ctx.req.body))) as Handler,
  decideAdjustment: (async ctx => ok(await svc(ctx).payroll.decideAdjustment(ctx.params.id, ctx.req.body))) as Handler,
  recordPayment: (async ctx => ok(await svc(ctx).payroll.recordPayment(ctx.params.id, ctx.req.body))) as Handler,
  voidPayment: (async ctx => ok(await svc(ctx).payroll.voidPayment(ctx.params.id, ctx.req.body))) as Handler,
  history: (async ctx => ok(await svc(ctx).payroll.history(ctx.req.query))) as Handler,
  hrMonth: (async ctx => ok(await svc(ctx).payroll.hrMonth(ctx.req.query))) as Handler,
  hrEmployee: (async ctx => ok(await svc(ctx).payroll.hrEmployee(ctx.params.id, ctx.req.query))) as Handler,
  reviewDay: (async ctx => ok(await svc(ctx).payroll.reviewDay(ctx.params.id, ctx.req.body))) as Handler,
  correctAttendance: (async ctx => ok(await svc(ctx).payroll.correctAttendance(ctx.params.id, ctx.req.body))) as Handler,
  decideSandwich: (async ctx => ok(await svc(ctx).payroll.decideSandwich(ctx.params.id, ctx.req.body))) as Handler,
  setLastDay: (async ctx => ok(await svc(ctx).payroll.setLastDay(ctx.params.id, ctx.req.body))) as Handler,
  verify: (async ctx => ok(await svc(ctx).payroll.verify(ctx.req.body))) as Handler,
  mySalary: (async ctx => ok(await svc(ctx).payroll.mySalary(ctx.req.query))) as Handler,
  myDays: (async ctx => ok(await svc(ctx).payroll.myDays(ctx.req.query))) as Handler,
  myStatement: (async ctx => ok(await svc(ctx).payroll.myStatement(ctx.req.query))) as Handler
};

export const payoutController = {
  slip: (async ctx => ok(await svc(ctx).payouts.slip(ctx.params.id))) as Handler,
  razorpayStatus: (async ctx => ok(svc(ctx).payouts.razorpayStatus())) as Handler,
  payViaRazorpay: (async ctx => ok(await svc(ctx).payouts.payViaRazorpay(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  checkRazorpay: (async ctx => ok(await svc(ctx).payouts.checkRazorpay(ctx.params.id))) as Handler,
  /** Wallet PIN: e-mail a one-time reset code to the signed-in employee (20270222000100). */
  walletPinForgot: (async ctx => ok(await walletPinForgot(ctx.actor.id))) as Handler
};

// Deleting a Task module task (Team Lead / Department Head / Operations Head; the database decides)
export const workTasksController = {
  deletePreview: (async ctx => ok(await svc(ctx).workTasks.deletePreview(ctx.params.id))) as Handler,
  remove: (async ctx => ok(await svc(ctx).workTasks.remove(ctx.params.id))) as Handler,
  // Team Tasks management (20270416000100)
  management: (async ctx => ok(await svc(ctx).workTasks.management(ctx.params.id))) as Handler,
  addNote: (async ctx => ok(await svc(ctx).workTasks.addNote(ctx.params.id, ctx.req.body), 201)) as Handler,
  reopen: (async ctx => ok(await svc(ctx).workTasks.reopen(ctx.params.id, ctx.req.body))) as Handler,
  setDueDate: (async ctx => ok(await svc(ctx).workTasks.setDueDate(ctx.params.id, ctx.req.body))) as Handler
};

// Task daily reports (Team Member -> Team Lead) and performance approval (Team Member -> Team Lead -> Department Head)
export const taskReportsController = {
  myTasks: (async ctx => ok(await svc(ctx).taskReports.myTasks())) as Handler,
  submit: (async ctx => ok(await svc(ctx).taskReports.submit(ctx.req.body), 201)) as Handler,
  list: (async ctx => ok(await svc(ctx).taskReports.list(ctx.req.query))) as Handler,
  get: (async ctx => ok(await svc(ctx).taskReports.get(ctx.params.id))) as Handler,
  review: (async ctx => ok(await svc(ctx).taskReports.review(ctx.params.id, ctx.req.body))) as Handler,
  overview: (async ctx => ok(await svc(ctx).taskReports.overview(ctx.req.query))) as Handler,
  reviewRecord: (async ctx => ok(await svc(ctx).taskReports.reviewRecord(ctx.params.id, ctx.req.body))) as Handler,
  resubmitRecord: (async ctx => ok(await svc(ctx).taskReports.resubmitRecord(ctx.params.id))) as Handler,
  recordHistory: (async ctx => ok(await svc(ctx).taskReports.recordHistory(ctx.params.id))) as Handler,
  subjectHistory: (async ctx => ok(await svc(ctx).taskReports.subjectHistory(ctx.params.id))) as Handler,
  reviewerEdit: (async ctx => ok(await svc(ctx).taskReports.reviewerEdit(ctx.params.id, ctx.req.body))) as Handler,
  updateEvaluation: (async ctx => ok(await svc(ctx).taskReports.updateEvaluation(ctx.params.id, ctx.req.body))) as Handler,
  personWork: (async ctx => ok(await svc(ctx).taskReports.work(ctx.params.id, ctx.req.query))) as Handler
};

export const performanceController = {
  people: (async ctx => ok(await svc(ctx).performance.people(ctx.req.query))) as Handler,
  report: (async ctx => ok(await svc(ctx).performance.report(ctx.req.query))) as Handler,
  generate: (async ctx => ok(await svc(ctx).performance.generate(ctx.req.body))) as Handler,
  history: (async ctx => ok(await svc(ctx).performance.history(ctx.params.id))) as Handler
};

export const performersController = {
  department: (async ctx => ok(await svc(ctx).performers.department(ctx.req.query))) as Handler,
  company: (async ctx => ok(await svc(ctx).performers.company(ctx.req.query))) as Handler,
  evaluate: (async ctx => ok(await svc(ctx).performers.evaluate(ctx.req.body))) as Handler,
  decide: (async ctx => ok(await svc(ctx).performers.decide(ctx.params.id, ctx.req.body))) as Handler
};

export const recruitmentController = {
  overview: (async ctx => ok(await svc(ctx).recruitment.overview())) as Handler,
  agenda: (async ctx => ok(await svc(ctx).recruitment.agenda())) as Handler,
  positions: (async ctx => ok(await svc(ctx).recruitment.positions())) as Handler,
  recruiters: (async ctx => ok(await svc(ctx).recruitment.recruiters())) as Handler,
  savePosition: (async ctx => ok(await svc(ctx).recruitment.savePosition(ctx.req.body))) as Handler,
  list: (async ctx => ok(await svc(ctx).recruitment.list(ctx.req.query))) as Handler,
  get: (async ctx => ok(await svc(ctx).recruitment.get(ctx.params.id))) as Handler,
  create: (async ctx => ok(await svc(ctx).recruitment.createCandidate(ctx.req.body), 201)) as Handler,
  update: (async ctx => ok(await svc(ctx).recruitment.updateCandidate(ctx.params.id, ctx.req.body))) as Handler,
  addAction: (async ctx => ok(await svc(ctx).recruitment.addAction(ctx.params.id, ctx.req.body), 201)) as Handler,
  closeAction: (async ctx => ok(await svc(ctx).recruitment.closeAction(ctx.params.id, ctx.req.body))) as Handler,
  scheduleCall: (async ctx => ok(await svc(ctx).recruitment.scheduleCall(ctx.params.id, ctx.req.body), 201)) as Handler,
  recordCall: (async ctx => ok(await svc(ctx).recruitment.recordCall(ctx.params.id, ctx.req.body), 201)) as Handler,
  setConfirmation: (async ctx => ok(await svc(ctx).recruitment.setConfirmation(ctx.params.id, ctx.req.body))) as Handler
};

export const trainingController = {
  overview: (async ctx => ok(await svc(ctx).training.overview())) as Handler,
  programs: (async ctx => ok(await svc(ctx).training.programs())) as Handler,
  employees: (async ctx => ok(await svc(ctx).training.employees())) as Handler,
  program: (async ctx => ok(await svc(ctx).training.program(ctx.params.id))) as Handler,
  saveProgram: (async ctx => ok(await svc(ctx).training.saveProgram(ctx.req.body))) as Handler,
  cancelProgram: (async ctx => ok(await svc(ctx).training.cancelProgram(ctx.params.id, ctx.req.body))) as Handler,
  saveDay: (async ctx => ok(await svc(ctx).training.saveDay(ctx.params.id, ctx.params.day, ctx.req.body))) as Handler,
  enroll: (async ctx => ok(await svc(ctx).training.enroll(ctx.params.id, ctx.req.body))) as Handler,
  enrollment: (async ctx => ok(await svc(ctx).training.enrollment(ctx.params.id))) as Handler,
  unenroll: (async ctx => {
    await svc(ctx).training.unenroll(ctx.params.id);
    return ok(null);
  }) as Handler,
  saveReport: (async ctx => ok(await svc(ctx).training.saveReport(ctx.params.id, ctx.params.day, ctx.req.body))) as Handler,
  review: (async ctx => ok(await svc(ctx).training.review(ctx.params.id, ctx.req.body))) as Handler,
  records: (async ctx => ok(await svc(ctx).training.records(ctx.req.query))) as Handler
};

export const auditController = {
  list: (async ctx => ok(await svc(ctx).audit.list(ctx.actor, ctx.req.query))) as Handler,
  /** The security and audit log viewer: search, filters, pages. */
  search: (async ctx => ok(await svc(ctx).dashboards.auditSearch(ctx.actor, ctx.req.query))) as Handler,
  actions: (async ctx => ok(await svc(ctx).dashboards.auditActions(ctx.actor))) as Handler,
  /** A browser-side export is recorded: what and how many rows. */
  recordExport: (async ctx => ok(await svc(ctx).dashboards.recordExport(ctx.req.body))) as Handler
};

export const dashboardController = {
  company: (async ctx => ok(await svc(ctx).dashboards.companyOverview(ctx.actor))) as Handler,
  departments: (async ctx => ok(await svc(ctx).dashboards.overviewDepartments(ctx.actor, ctx.req.query))) as Handler,
  workflow: (async ctx => ok(await svc(ctx).dashboards.companyWorkflow(ctx.actor))) as Handler,
  scope: (async ctx => ok(await svc(ctx).dashboards.scopeOverview(ctx.actor, ctx.req.query))) as Handler
};

// Sales Motivation stage 3 (20270609000200): the signed-in employee's own notices, points and progress
export const salesMotivationController = {
  me: (async ctx => ok(await svc(ctx).salesMotivation.me())) as Handler,
  notices: (async ctx => ok(await svc(ctx).salesMotivation.notices(ctx.req.query))) as Handler,
  markRead: (async ctx => ok(await svc(ctx).salesMotivation.markRead(ctx.params.id))) as Handler,
  markAllRead: (async ctx => ok(await svc(ctx).salesMotivation.markAllRead())) as Handler,
  points: (async ctx => ok(await svc(ctx).salesMotivation.points(ctx.req.query))) as Handler,
  // stage 4: the Super Admin's settings and the scope-limited leaderboard (the database refuses whoever may not call them)
  settings: (async ctx => ok(await svc(ctx).salesMotivationAdmin.settings())) as Handler,
  updateSettings: (async ctx => ok(await svc(ctx).salesMotivationAdmin.updateSettings(ctx.req.body))) as Handler,
  targets: (async ctx => ok(await svc(ctx).salesMotivationAdmin.targets(ctx.req.query))) as Handler,
  setTarget: (async ctx => ok(await svc(ctx).salesMotivationAdmin.setTarget(ctx.req.body))) as Handler,
  endTarget: (async ctx => ok(await svc(ctx).salesMotivationAdmin.endTarget(ctx.req.body))) as Handler,
  demoTargets: (async ctx => ok(await svc(ctx).salesMotivationAdmin.demoTargets())) as Handler,
  setDemoTarget: (async ctx => ok(await svc(ctx).salesMotivationAdmin.setDemoTarget(ctx.req.body))) as Handler,
  endDemoTarget: (async ctx => ok(await svc(ctx).salesMotivationAdmin.endDemoTarget(ctx.params.id))) as Handler,
  rules: (async ctx => ok(await svc(ctx).salesMotivationAdmin.rules())) as Handler,
  setRule: (async ctx => ok(await svc(ctx).salesMotivationAdmin.setRule(ctx.params.code, ctx.req.body))) as Handler,
  leaderboard: (async ctx => ok(await svc(ctx).salesMotivationAdmin.leaderboard(ctx.req.query))) as Handler,
  overview: (async ctx => ok(await svc(ctx).salesMotivationAdmin.overview(ctx.req.query))) as Handler,
  personPoints: (async ctx => ok(await svc(ctx).salesMotivationAdmin.personPoints(ctx.params.id, ctx.req.query))) as Handler,
  deliveries: (async ctx => ok(await svc(ctx).salesMotivationAdmin.deliveries(ctx.req.query))) as Handler
};

// Sales performance evaluation stage 3: the Managing Director's settings (the database refuses anybody else)
export const salesPerformanceController = {
  settings: (async ctx => ok(await svc(ctx).salesPerformance.settings(ctx.req.query))) as Handler,
  setPolicy: (async ctx => ok(await svc(ctx).salesPerformance.setPolicy(ctx.req.body))) as Handler,
  setTarget: (async ctx => ok(await svc(ctx).salesPerformance.setTarget(ctx.req.body))) as Handler,
  endTarget: (async ctx => ok(await svc(ctx).salesPerformance.endTarget(ctx.params.id))) as Handler,
  // stage 5: the report of the person who is signed in
  mine: (async ctx => ok(await svc(ctx).salesPerformance.mine(ctx.req.query))) as Handler,
  myHistory: (async ctx => ok(await svc(ctx).salesPerformance.myHistory(ctx.req.query))) as Handler,
  // stage 6: the managers' screen
  overview: (async ctx => ok(await svc(ctx).salesPerformance.overview(ctx.req.query))) as Handler,
  targets: (async ctx => ok(await svc(ctx).salesPerformance.targets())) as Handler,
  person: (async ctx => ok(await svc(ctx).salesPerformance.person(ctx.params.id, ctx.req.query))) as Handler,
  personHistory: (async ctx => ok(await svc(ctx).salesPerformance.personHistory(ctx.params.id, ctx.req.query))) as Handler,
  report: (async ctx => ok(await svc(ctx).salesPerformance.report(ctx.params.id))) as Handler,
  correct: (async ctx => ok(await svc(ctx).salesPerformance.correct(ctx.params.id, ctx.req.body))) as Handler
};

export const pipelineController = {
  services: (async ctx => ok(await svc(ctx).pipeline.services())) as Handler,
  counts: (async ctx => ok(await svc(ctx).pipeline.counts())) as Handler,
  divisionSupportOverview: (async ctx => ok(await svc(ctx).pipeline.divisionSupportOverview(ctx.req.query))) as Handler,
  divisionOverview: (async ctx => ok(await svc(ctx).pipeline.divisionOverview(ctx.req.query))) as Handler,
  list: (async ctx => ok(await svc(ctx).pipeline.list(ctx.actor, ctx.req.query))) as Handler,
  tagCounts: (async ctx => ok(await svc(ctx).pipeline.tagCounts(ctx.actor, ctx.req.query))) as Handler,
  crocodialStatuses: (async ctx => ok(await svc(ctx).pipeline.crocodialStatuses())) as Handler,
  get: (async ctx => ok(await svc(ctx).pipeline.get(ctx.params.id))) as Handler,
  createLead: (async ctx => ok(await svc(ctx).pipeline.createLead(ctx.actor, ctx.req.body), 201)) as Handler,
  updateLead: (async ctx => ok(await svc(ctx).pipeline.updateLead(ctx.params.id, ctx.req.body))) as Handler,
  saveAiWebsiteOnboarding: (async ctx => ok(await svc(ctx).pipeline.saveAiWebsiteOnboarding(ctx.params.id, ctx.req.body))) as Handler,
  moveToPotential: (async ctx => ok(await svc(ctx).pipeline.moveToPotential(ctx.params.id, ctx.req.body))) as Handler,
  recordPayment: (async ctx => ok(await svc(ctx).pipeline.recordPayment(ctx.params.id, ctx.req.body))) as Handler,
  accountsCreateClientLogin: (async ctx => ok(await svc(ctx).pipeline.accountsCreateClientLogin(ctx.actor, ctx.params.id, ctx.req.body), 201)) as Handler,
  provisioningQueue: (async ctx => ok(await svc(ctx).pipeline.provisioningQueue(ctx.req.query))) as Handler,
  accountsCustomerDetails: (async ctx => ok(await svc(ctx).pipeline.accountsCustomerDetails(ctx.params.id))) as Handler,
  updateAccountsCustomerDetails: (async ctx => ok(await svc(ctx).pipeline.accountsCustomerDetails(ctx.params.id, ctx.req.body))) as Handler,
  correctCustomerEmail: (async ctx => ok(await svc(ctx).pipeline.correctCustomerEmail(ctx.params.id, ctx.req.body))) as Handler,
  resendAccountEmail: (async ctx => ok(await svc(ctx).pipeline.resendAccountEmail(ctx.params.id))) as Handler,
  markMetaVerificationCompleted: (async ctx => ok(await svc(ctx).pipeline.markMetaVerificationCompleted(ctx.params.id))) as Handler,
  customerJourney: (async ctx => ok(await svc(ctx).pipeline.customerJourney(ctx.params.id))) as Handler,
  journeyStatus: (async ctx => ok(await svc(ctx).pipeline.journeyStatus(ctx.params.id))) as Handler,
  setMetaVerification: (async ctx => ok(await svc(ctx).pipeline.setMetaVerification(ctx.params.id, ctx.req.body))) as Handler,
  assignMetaVerifier: (async ctx => ok(await svc(ctx).pipeline.assignMetaVerifier(ctx.params.id, ctx.req.body))) as Handler,
  existingBlueTick: (async ctx => ok(await svc(ctx).pipeline.existingBlueTick(ctx.params.id))) as Handler,
  setExistingBlueTick: (async ctx => ok(await svc(ctx).pipeline.setExistingBlueTick(ctx.params.id, ctx.req.body))) as Handler,
  recordMetaOutcome: (async ctx => ok(await svc(ctx).pipeline.recordMetaOutcome(ctx.params.id, ctx.req.body))) as Handler,
  metaVerifierCandidates: (async ctx => ok(await svc(ctx).pipeline.metaVerifierCandidates(ctx.params.id))) as Handler,
  setServiceSetup: (async ctx => ok(await svc(ctx).pipeline.setServiceSetup(ctx.params.id, ctx.params.code, ctx.req.body))) as Handler,
  subscriptionsList: (async ctx => ok(await svc(ctx).pipeline.subscriptionsList(ctx.req.query))) as Handler,
  subscriptionOverview: (async ctx => ok(await svc(ctx).pipeline.subscriptionOverview(ctx.params.id))) as Handler,
  setSubscriptionTerms: (async ctx => ok(await svc(ctx).pipeline.setSubscriptionTerms(ctx.params.id, ctx.params.code, ctx.req.body))) as Handler,
  confirmSubscriptionActivation: (async ctx => ok(await svc(ctx).pipeline.confirmSubscriptionActivation(ctx.params.id, ctx.params.code, ctx.req.body))) as Handler,
  correctSubscriptionDates: (async ctx => ok(await svc(ctx).pipeline.correctSubscriptionDates(ctx.params.id, ctx.params.code, ctx.req.body))) as Handler,
  confirmSubscriptionRenewal: (async ctx => ok(await svc(ctx).pipeline.confirmSubscriptionRenewal(ctx.params.id, ctx.params.code, ctx.req.body))) as Handler,
  resendActivationEmail: (async ctx => ok(await svc(ctx).pipeline.resendActivationEmail(ctx.params.id, ctx.params.code))) as Handler,
  sendToDelivery: (async ctx => ok(await svc(ctx).pipeline.sendToDelivery(ctx.params.id, ctx.req.body))) as Handler,
  deliveryQueue: (async ctx => ok(await svc(ctx).pipeline.deliveryQueue(ctx.req.query))) as Handler,
  serviceJourneys: (async ctx => ok(await svc(ctx).pipeline.serviceJourneys())) as Handler,
  setServiceJourney: (async ctx => ok(await svc(ctx).pipeline.setServiceJourney(ctx.params.code, ctx.req.body))) as Handler,
  consultantSetWebsite: (async ctx => ok(await svc(ctx).pipeline.consultantSetWebsite(ctx.params.id, ctx.req.body))) as Handler,
  resendClientMessages: (async ctx => ok(await svc(ctx).pipeline.resendClientMessages(ctx.params.id))) as Handler,
  clientMessages: (async ctx => ok(await svc(ctx).pipeline.clientMessages(ctx.params.id))) as Handler,
  sendToDepartmentHead: (async ctx => {
    await svc(ctx).pipeline.sendToDepartmentHead(ctx.params.id, ctx.req.body);
    return ok(null);
  }) as Handler,
  passToTeamLead: (async ctx => {
    await svc(ctx).pipeline.passToTeamLead(ctx.params.id, ctx.req.body);
    return ok(null);
  }) as Handler,
  assignToTeamMember: (async ctx => {
    await svc(ctx).pipeline.assignToTeamMember(ctx.params.id, ctx.req.body);
    return ok(null);
  }) as Handler,
  backOut: (async ctx => ok(await svc(ctx).pipeline.backOut(ctx.params.id, ctx.req.body))) as Handler,
  updateOnboarding: (async ctx => ok(await svc(ctx).pipeline.updateOnboarding(ctx.params.id, ctx.req.body))) as Handler,
  accountsConfirmations: (async ctx => ok(await svc(ctx).pipeline.accountsConfirmations(ctx.req.query))) as Handler,
  conversations: (async ctx => ok(await svc(ctx).pipeline.conversations(ctx.params.id))) as Handler,
  addConversation: (async ctx => ok(await svc(ctx).pipeline.addConversation(ctx.params.id, ctx.req.body), 201)) as Handler,
  updateConversation: (async ctx => {
    await svc(ctx).pipeline.updateConversation(ctx.params.id, ctx.req.body);
    return ok(null);
  }) as Handler,
  servicePackages: (async ctx => ok(await svc(ctx).pipeline.servicePackages(ctx.req.query))) as Handler,
  createServicePackage: (async ctx => ok(await svc(ctx).pipeline.createServicePackage(ctx.req.body), 201)) as Handler,
  updateServicePackage: (async ctx => ok(await svc(ctx).pipeline.updateServicePackage(ctx.params.id, ctx.req.body))) as Handler,
  leadInterests: (async ctx => ok(await svc(ctx).pipeline.leadInterests(ctx.params.id))) as Handler,
  saveLeadInterest: (async ctx => ok(await svc(ctx).pipeline.saveLeadInterest(ctx.params.id, ctx.params.serviceCode, ctx.req.body))) as Handler,
  leadStage: (async ctx => ok(await svc(ctx).pipeline.leadStage(ctx.params.id))) as Handler,
  setLeadStage: (async ctx => ok(await svc(ctx).pipeline.setLeadStage(ctx.params.id, ctx.req.body))) as Handler,
  boardOverview: (async ctx => ok(await svc(ctx).pipeline.boardOverview(ctx.req.query))) as Handler,
  boardLeads: (async ctx => ok(await svc(ctx).pipeline.boardLeads(ctx.req.query))) as Handler,
  salesReport: (async ctx => ok(await svc(ctx).pipeline.salesReport(ctx.params.report, ctx.req.query))) as Handler,
  leadPitches: (async ctx => ok(await svc(ctx).pipeline.leadPitches(ctx.params.id))) as Handler,
  addLeadPitch: (async ctx => ok(await svc(ctx).pipeline.addLeadPitch(ctx.params.id, ctx.req.body), 201)) as Handler,
  sendToAccounts: (async ctx => ok(await svc(ctx).pipeline.sendToAccounts(ctx.params.id, ctx.req.body))) as Handler,
  paymentOverview: (async ctx => ok(await svc(ctx).pipeline.paymentOverview(ctx.params.id))) as Handler,
  paymentRequests: (async ctx => ok(await svc(ctx).pipeline.paymentRequests(ctx.req.query))) as Handler,
  accountsCounts: (async ctx => ok(await svc(ctx).pipeline.accountsCounts())) as Handler,
  accountsTeam: (async ctx => ok(await svc(ctx).pipeline.accountsTeam())) as Handler,
  recordAccountsPayment: (async ctx => {
    const r = await svc(ctx).pipeline.recordAccountsPaymentTracked(ctx.params.id, ctx.req.body);
    return ok(r.makeInvoice ? await withPaymentInvoice(ctx, ctx.params.id, r.paymentId) : r.overview, 201);
  }) as Handler,
  setOrderGst: (async ctx => ok(await svc(ctx).pipeline.setOrderGst(ctx.params.id, ctx.req.body))) as Handler,
  gstReconciliation: (async ctx => ok(await svc(ctx).pipeline.gstReconciliation())) as Handler,
  updateAccountsPayment: (async ctx => ok(await svc(ctx).pipeline.updateAccountsPayment(ctx.params.paymentId, ctx.params.id, ctx.req.body))) as Handler,
  verifyAccountsPayment: (async ctx => {
    const r = await svc(ctx).pipeline.verifyAccountsPaymentTracked(ctx.params.paymentId, ctx.params.id, ctx.req.body);
    return ok(r.makeInvoice ? await withPaymentInvoice(ctx, ctx.params.id, ctx.params.paymentId) : r.overview);
  }) as Handler,
  rejectAccountsPayment: (async ctx => ok(await svc(ctx).pipeline.rejectAccountsPayment(ctx.params.paymentId, ctx.params.id, ctx.req.body))) as Handler,
  reverseAccountsPayment: (async ctx => ok(await svc(ctx).pipeline.reverseAccountsPayment(ctx.params.paymentId, ctx.params.id, ctx.req.body))) as Handler,
  /** Confirms the payment and returns the customer to Sales; the answer says what happened to the client's dashboard login. */
  confirmAndReturn: (async ctx => ok({ clientLogin: await svc(ctx).pipeline.confirmAndReturn(ctx.actor, ctx.params.id, ctx.req.body) })) as Handler,
  returnToLeads: (async ctx => {
    await svc(ctx).pipeline.returnToLeads(ctx.params.id, ctx.req.body);
    return ok(null);
  }) as Handler,
  assignPaymentOwner: (async ctx => ok(await svc(ctx).pipeline.assignPaymentOwner(ctx.params.id, ctx.req.body))) as Handler,
  addPaymentFollowUp: (async ctx => ok(await svc(ctx).pipeline.addPaymentFollowUp(ctx.params.id, ctx.req.body), 201)) as Handler,
  partPayments: (async ctx => ok(await svc(ctx).pipeline.partPayments(ctx.req.query))) as Handler,
  confirmAccountsPayment: (async ctx => {
    await svc(ctx).pipeline.confirmAccountsPayment(ctx.params.id, ctx.req.body);
    return ok(null);
  }) as Handler,
  consultantSetContract: (async ctx => ok(await svc(ctx).pipeline.consultantSetContract(ctx.params.id, ctx.req.body))) as Handler,
  consultantSetAddonsRequired: (async ctx => ok(await svc(ctx).pipeline.consultantSetAddonsRequired(ctx.params.id, ctx.req.body))) as Handler,
  addonChecklist: (async ctx => ok(await svc(ctx).pipeline.addonChecklist(ctx.params.id))) as Handler,
  notesList: (async ctx => ok(await svc(ctx).pipeline.notesList(ctx.params.id))) as Handler,
  noteAdd: (async ctx => ok(await svc(ctx).pipeline.noteAdd(ctx.params.id, ctx.req.body), 201)) as Handler,
  noteUpdate: (async ctx => ok(await svc(ctx).pipeline.noteUpdate(ctx.params.id, ctx.params.noteId, ctx.req.body))) as Handler,
  consultantUpdateCustomer: (async ctx => ok(await svc(ctx).pipeline.consultantUpdateCustomer(ctx.params.id, ctx.req.body))) as Handler,
  consultantStartOnboarding: (async ctx => ok(await svc(ctx).pipeline.consultantStartOnboarding(ctx.params.id))) as Handler,
  handoffInfo: (async ctx => ok(await svc(ctx).pipeline.handoffInfo(ctx.params.id))) as Handler,
  forwardToSupport: (async ctx => ok(await svc(ctx).pipeline.forwardToSupport(ctx.params.id))) as Handler,
  returnToSales: (async ctx => {
    await svc(ctx).pipeline.returnToSales(ctx.params.id, ctx.req.body);
    return ok(null);
  }) as Handler,
  inbound: (async ctx => ok(await svc(ctx).pipeline.inbound(ctx.actor))) as Handler,
  claimInbound: (async ctx => ok(await svc(ctx).pipeline.claimInbound(ctx.params.leadId), 201)) as Handler,
  saveChecklistItem: (async ctx => {
    await svc(ctx).pipeline.saveChecklistItem(ctx.params.id, ctx.params.item, ctx.req.body);
    return ok(null);
  }) as Handler,
  reviewCounts: (async ctx => ok(await svc(ctx).pipeline.reviewCounts())) as Handler,
  verifyAll: (async ctx => ok(await svc(ctx).pipeline.verifyAll(ctx.params.id))) as Handler,
  automations: (async ctx => ok(await svc(ctx).automations.list(ctx.params.id))) as Handler,
  triggerAutomation: (async ctx => ok(await svc(ctx).automations.trigger(ctx.params.id, ctx.params.automation))) as Handler,
  saveConsultantItem: (async ctx => {
    await svc(ctx).pipeline.saveConsultantItem(ctx.params.id, ctx.params.item, ctx.req.body);
    return ok(null);
  }) as Handler,
  reviewChecklistItem: (async ctx => {
    await svc(ctx).pipeline.reviewChecklistItem(ctx.params.id, ctx.params.item, ctx.req.body);
    return ok(null);
  }) as Handler
};

export const accountsFinanceController = {
  summary: (async ctx => ok(await svc(ctx).finance.summary(ctx.req.query))) as Handler,
  departments: (async ctx => ok(await svc(ctx).finance.byDepartment())) as Handler,
  divisionSummary: (async ctx => ok(await svc(ctx).finance.divisionSummary(ctx.req.query))) as Handler,
  income: (async ctx => ok(await svc(ctx).finance.income(ctx.req.query))) as Handler,
  financeMail: (async ctx => ok(await svc(ctx).finance.financeMail(ctx.req.query))) as Handler,
  retryFinanceMail: (async ctx => ok(await svc(ctx).finance.retryFinanceMail(ctx.params.id))) as Handler,
  customerRevenue: (async ctx => ok(await svc(ctx).finance.customerRevenue(ctx.req.query))) as Handler,
  expenses: (async ctx => ok(await svc(ctx).finance.expenses(ctx.req.query))) as Handler,
  addExpense: (async ctx => ok(await svc(ctx).finance.addExpense(ctx.req.body), 201)) as Handler,
  updateExpense: (async ctx => {
    await svc(ctx).finance.updateExpense(ctx.params.id, ctx.req.body);
    return ok(null);
  }) as Handler,
  deleteExpense: (async ctx => {
    await svc(ctx).finance.deleteExpense(ctx.params.id);
    return ok(null);
  }) as Handler,
  importExpenses: (async ctx => ok(await svc(ctx).finance.importExpenses(ctx.req.body))) as Handler,
  trend: (async ctx => ok(await svc(ctx).finance.trend(ctx.req.query))) as Handler
};

/** The authorised accountant's desk (20270323000100): every database function checks the caller. */
export const accountsDeskController = {
  me: (async ctx => ok(await svc(ctx).accountsDesk.me())) as Handler,
  summary: (async ctx => ok(await svc(ctx).accountsDesk.summary(ctx.req.query))) as Handler,
  trend: (async ctx => ok(await svc(ctx).accountsDesk.trend(ctx.req.query))) as Handler,
  departmentIncome: (async ctx => ok(await svc(ctx).accountsDesk.departmentIncome())) as Handler,
  manualIncome: (async ctx => ok(await svc(ctx).accountsDesk.manualIncome(ctx.req.query))) as Handler,
  addManualIncome: (async ctx => ok(await svc(ctx).accountsDesk.addManualIncome(ctx.req.body), 201)) as Handler,
  voidManualIncome: (async ctx => (await svc(ctx).accountsDesk.voidManualIncome(ctx.params.id, ctx.req.body), ok(null))) as Handler,
  editManualIncome: (async ctx => ok(await svc(ctx).accountsDesk.editManualIncome(ctx.params.id, ctx.req.body))) as Handler,
  financeEmail: (async ctx => ok(await svc(ctx).accountsDesk.financeEmail())) as Handler,
  expenseCategories: (async ctx => ok(await svc(ctx).accountsDesk.expenseCategories())) as Handler,
  expenses: (async ctx => ok(await svc(ctx).accountsDesk.expenses(ctx.req.query))) as Handler,
  addExpense: (async ctx => ok(await svc(ctx).accountsDesk.addExpense(ctx.req.body), 201)) as Handler,
  updateExpense: (async ctx => (await svc(ctx).accountsDesk.updateExpense(ctx.params.id, ctx.req.body), ok(null))) as Handler,
  setExpenseSide: (async ctx => (await svc(ctx).accountsDesk.setExpenseSide(ctx.params.id, ctx.req.body), ok(null))) as Handler,
  gstInvoices: (async ctx => ok(await svc(ctx).accountsDesk.gstInvoices(ctx.req.query))) as Handler,
  gstList: (async ctx => ok(await svc(ctx).accountsDesk.gstList(ctx.req.query))) as Handler,
  gstHistory: (async ctx => ok(await svc(ctx).accountsDesk.gstHistory(ctx.params.id))) as Handler,
  recordGstPayment: (async ctx => ok(await svc(ctx).accountsDesk.recordGstPayment(ctx.params.id, ctx.req.body), 201)) as Handler,
  voidGstPayment: (async ctx => (await svc(ctx).accountsDesk.voidGstPayment(ctx.params.id, ctx.req.body), ok(null))) as Handler,
  customers: (async ctx => ok(await svc(ctx).accountsDesk.customers(ctx.req.query))) as Handler,
  customerHistory: (async ctx => ok(await svc(ctx).accountsDesk.customerHistory(ctx.params.id))) as Handler,
  // (20270422000100) Other transactions, supporting documents, the GST register and the Customers ledger
  otherTransactions: (async ctx => ok(await svc(ctx).accountsDesk.otherTransactions(ctx.req.query))) as Handler,
  otherLabel: (async ctx => ok({ label: await svc(ctx).accountsDesk.otherLabel() })) as Handler,
  saveOtherLabel: (async ctx => ok({ label: await svc(ctx).accountsDesk.otherLabelSave(ctx.req.body) })) as Handler,
  addOther: (async ctx => ok(await svc(ctx).accountsDesk.addOther(ctx.req.body), 201)) as Handler,
  updateOther: (async ctx => ok(await svc(ctx).accountsDesk.updateOther(ctx.params.kind, ctx.params.id, ctx.req.body))) as Handler,
  otherHistory: (async ctx => ok(await svc(ctx).accountsDesk.otherHistory(ctx.params.kind, ctx.params.id))) as Handler,
  beginDocumentUpload: (async ctx => ok(await svc(ctx).accountsDesk.beginDocumentUpload(ctx.req.body), 201)) as Handler,
  completeDocumentUpload: (async ctx => ok(await svc(ctx).accountsDesk.completeDocumentUpload(ctx.params.id))) as Handler,
  abortDocumentUpload: (async ctx => ok(await svc(ctx).accountsDesk.abortDocumentUpload(ctx.params.id))) as Handler,
  documentUrl: (async ctx => ok(await svc(ctx).accountsDesk.documentUrl(ctx.params.id, ctx.req.query))) as Handler,
  gstRegister: (async ctx => ok(await svc(ctx).accountsDesk.gstRegister(ctx.req.query))) as Handler,
  customerLedger: (async ctx => ok(await svc(ctx).accountsDesk.customerLedger(ctx.req.query))) as Handler
};

export const addonInvoiceController = {
  customerRequest: (async ctx => ok(await svc(ctx).addons.customerRequest(ctx.params.id))) as Handler,
  saveRequest: (async ctx => ok(await svc(ctx).addons.saveRequest(ctx.params.id, ctx.req.body))) as Handler,
  startDocuments: (async ctx => ok(await svc(ctx).addons.startDocuments(ctx.params.id))) as Handler,
  complete: (async ctx => ok(await svc(ctx).addons.complete(ctx.params.id))) as Handler,
  customerInvoices: (async ctx => ok(await svc(ctx).addons.customerInvoices(ctx.params.id))) as Handler,
  visibleInvoices: (async ctx => ok(await svc(ctx).addons.visibleInvoices(ctx.req.query))) as Handler,
  requests: (async ctx => ok(await svc(ctx).addons.requests(ctx.req.query))) as Handler,
  request: (async ctx => ok(await svc(ctx).addons.request(ctx.params.id))) as Handler,
  decide: (async ctx => ok(await svc(ctx).addons.decide(ctx.params.id, ctx.req.body))) as Handler,
  recordPayment: (async ctx => ok(await svc(ctx).addons.recordPayment(ctx.params.id, ctx.req.body), 201)) as Handler,
  decidePayment: (async ctx => ok(await svc(ctx).addons.decidePayment(ctx.params.id, ctx.req.body))) as Handler,
  confirmPayment: (async ctx => ok(await svc(ctx).addons.confirmPayment(ctx.params.id, ctx.req.body))) as Handler,
  invoices: (async ctx => ok(await svc(ctx).addons.invoices(ctx.req.query))) as Handler,
  updateInvoiceDetails: (async ctx => ok(await svc(ctx).addons.updateInvoiceDetails(ctx.params.id, ctx.req.body))) as Handler,
  setInvoiceStatus: (async ctx => ok(await svc(ctx).addons.setInvoiceStatus(ctx.params.id, ctx.req.body))) as Handler,
  invoiceCustomers: (async ctx => ok(await svc(ctx).addons.invoiceCustomers(ctx.req.query))) as Handler
};

export const documentsController = {
  beginInvoiceUpload: (async ctx => ok(await svc(ctx).pipeline.beginInvoiceUpload(ctx.req.body), 201)) as Handler,
  beginAddonInvoiceUpload: (async ctx => ok(await svc(ctx).pipeline.beginAddonInvoiceUpload(ctx.params.id, ctx.req.body), 201)) as Handler,
  beginInvoiceReplacement: (async ctx => ok(await svc(ctx).pipeline.beginInvoiceReplacement(ctx.params.id, ctx.req.body), 201)) as Handler,
  completeInvoiceUpload: (async ctx => ok(await svc(ctx).pipeline.completeInvoiceUpload(ctx.params.id), 201)) as Handler,
  invoiceDetail: (async ctx => ok(await svc(ctx).pipeline.invoiceDetail(ctx.params.id))) as Handler,
  beginUpload: (async ctx => ok(await svc(ctx).pipeline.beginUpload(ctx.params.id, ctx.req.body), 201)) as Handler,
  complete: (async ctx => ok(await svc(ctx).pipeline.completeUpload(ctx.params.id))) as Handler,
  abort: (async ctx => {
    await svc(ctx).pipeline.abortUpload(ctx.params.id);
    return ok(null);
  }) as Handler,
  url: (async ctx => ok(await svc(ctx).pipeline.documentUrl(ctx.params.id, ctx.req.query))) as Handler,
  remove: (async ctx => {
    await svc(ctx).pipeline.deleteDocument(ctx.params.id);
    return ok(null);
  }) as Handler
};

/** Staff side of the client dashboard: service requests (Technical Consultant), plans (Accounts), replies (Support). */
export const clientWorkflowController = {
  openServiceRequests: (async ctx => ok(await svc(ctx).client.openServiceRequests())) as Handler,
  serviceRequests: (async ctx => ok(await svc(ctx).client.consultantServiceRequests(ctx.params.id))) as Handler,
  decideServiceRequest: (async ctx => (await svc(ctx).client.decideServiceRequest(ctx.params.id, ctx.req.body), ok(null))) as Handler,
  plans: (async ctx => ok(await svc(ctx).client.accountsPlans())) as Handler,
  createPlan: (async ctx => ok(await svc(ctx).client.savePlan(null, ctx.req.body), 201)) as Handler,
  updatePlan: (async ctx => ok(await svc(ctx).client.savePlan(ctx.params.id, ctx.req.body))) as Handler,
  decidePlanRequest: (async ctx => (await svc(ctx).client.decidePlanRequest(ctx.params.id, ctx.req.body), ok(null))) as Handler,
  replyToTicket: (async ctx => (await svc(ctx).client.replyToClientTicket(ctx.params.id, ctx.req.body), ok(null, 201))) as Handler,
  activityCustomers: (async ctx => ok(await svc(ctx).client.activityCustomers(ctx.req.query))) as Handler,
  activityList: (async ctx => ok(await svc(ctx).client.activityList(ctx.params.id))) as Handler,
  logActivity: (async ctx => ok(await svc(ctx).client.logActivity(ctx.params.id, ctx.req.body), 201)) as Handler,
  updateActivity: (async ctx => ok(await svc(ctx).client.updateActivity(ctx.params.id, ctx.req.body))) as Handler,
  deleteActivity: (async ctx => ok(await svc(ctx).client.deleteActivity(ctx.params.id))) as Handler,
  campaignList: (async ctx => ok(await svc(ctx).client.campaignList(ctx.params.id))) as Handler,
  addCampaign: (async ctx => ok(await svc(ctx).client.addCampaign(ctx.params.id, ctx.req.body), 201)) as Handler,
  updateCampaign: (async ctx => ok(await svc(ctx).client.updateCampaign(ctx.params.id, ctx.req.body))) as Handler,
  deleteCampaign: (async ctx => ok(await svc(ctx).client.deleteCampaign(ctx.params.id))) as Handler,
  documentQueue: (async ctx => ok(await svc(ctx).client.documentQueue(ctx.req.query))) as Handler,
  reviewDocument: (async ctx => ok(await svc(ctx).client.reviewDocument(ctx.params.id, ctx.params.item, ctx.req.body))) as Handler,
  uploadUrl: (async ctx => ok(await svc(ctx).client.uploadUrl(ctx.params.id, ctx.req.query))) as Handler
};

/** Accounts: the invoice builder (prefill, issue, confirm payment, retry delivery) and opening the stored PDFs. */
export const generatedInvoiceController = {
  seriesList: (async ctx => ok(await svc(ctx).generatedInvoices.seriesList())) as Handler,
  seriesSetNext: (async ctx => ok(await svc(ctx).generatedInvoices.seriesSetNext(ctx.req.body))) as Handler,
  prefill: (async ctx => ok(await svc(ctx).generatedInvoices.prefill(ctx.params.id, ctx.req.query))) as Handler,
  issue: (async ctx => {
    const r = await svc(ctx).generatedInvoices.issue(ctx.req.body);
    return ok({ invoice: r.invoice, steps: r.steps }, r.created ? 201 : 200);
  }) as Handler,
  setAgreementBasis: (async ctx => ok(await svc(ctx).generatedInvoices.setAgreementBasis(ctx.params.id, ctx.req.body))) as Handler,
  agreementReview: (async ctx => ok(await svc(ctx).generatedInvoices.agreementReview())) as Handler,
  confirmPayment: (async ctx => ok(await svc(ctx).generatedInvoices.confirmPayment(ctx.params.id, ctx.req.body))) as Handler,
  deliver: (async ctx => ok(await svc(ctx).generatedInvoices.deliver(ctx.params.id, ctx.req.body))) as Handler,
  /** "Generate invoice" on a verified payment (also the retry when the automatic one could not be made). Failures are answered as errors. */
  invoiceForPayment: (async ctx => ok(await svc(ctx).generatedInvoices.invoiceForPayment(ctx.params.paymentId, ctx.req.body))) as Handler,
  invoiceForPayments: (async ctx => ok(await svc(ctx).generatedInvoices.invoiceForPayments(ctx.req.body))) as Handler,
  paymentInvoiceBilling: (async ctx => ok(await svc(ctx).generatedInvoices.paymentInvoiceBilling(ctx.params.paymentId))) as Handler,
  cancel: (async ctx => ok(await svc(ctx).generatedInvoices.cancelInvoice(ctx.params.id, ctx.req.body))) as Handler,
  file: (async ctx => ok(await svc(ctx).generatedInvoices.fileUrl(ctx.params.id, ctx.req.query))) as Handler,
  sendWhatsApp: (async ctx => ok(await svc(ctx).generatedInvoices.sendWhatsApp(ctx.params.id, ctx.req.body))) as Handler,
  whatsAppHistory: (async ctx => ok(await svc(ctx).generatedInvoices.whatsAppHistory(ctx.params.id))) as Handler,
  whatsAppSettings: (async ctx => ok(await svc(ctx).generatedInvoices.whatsAppSettings())) as Handler,
  setWhatsAppSettings: (async ctx => ok(await svc(ctx).generatedInvoices.setWhatsAppSettings(ctx.req.body))) as Handler
};

export const departmentIncomeController = {
  report: (async ctx => ok(await svc(ctx).departmentIncome.report(ctx.req.query))) as Handler,
  reconciliation: (async ctx => ok(await svc(ctx).departmentIncome.reconciliation())) as Handler,
  setOrderAttribution: (async ctx => ok(await svc(ctx).departmentIncome.setOrderAttribution(ctx.req.body))) as Handler,
  setCustomerAcquisition: (async ctx => ok(await svc(ctx).departmentIncome.setCustomerAcquisition(ctx.params.id, ctx.req.body))) as Handler,
  settings: (async ctx => ok(await svc(ctx).departmentIncome.settings())) as Handler,
  setSettings: (async ctx => ok(await svc(ctx).departmentIncome.setSettings(ctx.req.body))) as Handler
};

export const businessReportController = {
  report: (async ctx => ok(await svc(ctx).businessReport.report(ctx.req.query))) as Handler,
  transactions: (async ctx => ok(await svc(ctx).businessReport.transactions(ctx.req.query))) as Handler,
  orders: (async ctx => ok(await svc(ctx).businessReport.orders(ctx.req.query))) as Handler,
  people: (async ctx => ok(await svc(ctx).businessReport.people())) as Handler,
  invoiceBusiness: (async ctx => ok(await svc(ctx).businessReport.invoiceBusiness(ctx.params.id))) as Handler,
  tagInvoice: (async ctx => {
    await svc(ctx).businessReport.tagInvoice(ctx.params.id, ctx.req.body);
    return ok(null);
  }) as Handler
};

export const telecallerController = {
  home: (async ctx => ok(await svc(ctx).telecaller.home())) as Handler,
  assignable: (async ctx => ok(await svc(ctx).telecaller.assignable(ctx.req.query))) as Handler,
  lists: (async ctx => ok(await svc(ctx).telecaller.lists(ctx.req.query))) as Handler,
  assignSheet: (async ctx => ok(await svc(ctx).telecaller.assignSheet(ctx.req.body))) as Handler,
  storeSource: (async ctx => ok(await svc(ctx).telecaller.storeSource(ctx.params.id, ctx.req.body), 201)) as Handler,
  contacts: (async ctx => ok(await svc(ctx).telecaller.contacts(ctx.req.query))) as Handler,
  updateContact: (async ctx => ok(await svc(ctx).telecaller.updateContact(ctx.params.id, ctx.req.body))) as Handler,
  leads: (async ctx => ok(await svc(ctx).telecaller.leads(ctx.req.query))) as Handler,
  leadScope: (async ctx => ok(await svc(ctx).telecaller.leadScope(ctx.req.query))) as Handler,
  leadScopeCounts: (async ctx => ok(await svc(ctx).telecaller.leadScopeCounts())) as Handler,
  lead: (async ctx => ok(await svc(ctx).telecaller.lead(ctx.params.id))) as Handler,
  createLead: (async ctx => ok(await svc(ctx).telecaller.createLead(ctx.req.body), 201)) as Handler,
  updateLead: (async ctx => ok(await svc(ctx).telecaller.updateLead(ctx.params.id, ctx.req.body))) as Handler
};

// Upload Leads (every Sales employee; the database refuses everybody else)
export const leadUploadsController = {
  check: (async ctx => ok(await svc(ctx).leadUploads.check(ctx.req.body))) as Handler,
  history: (async ctx => ok(await svc(ctx).leadUploads.history())) as Handler,
  start: (async ctx => ok(await svc(ctx).leadUploads.start(ctx.req.body), 201)) as Handler,
  rows: (async ctx => ok(await svc(ctx).leadUploads.rows(ctx.params.id, ctx.req.body))) as Handler,
  finish: (async ctx => ok(await svc(ctx).leadUploads.finish(ctx.params.id))) as Handler,
  issues: (async ctx => ok(await svc(ctx).leadUploads.issues(ctx.params.id))) as Handler,
  /** Upload Leads from Google Sheets: the person's own connection (docs/PERSONAL_LEAD_SHEET.md). The key is in the answer of sheetConnect only. */
  sheetStatus: (async ctx => ok(await svc(ctx).leadSheet.status())) as Handler,
  sheetConnect: (async ctx => ok(await svc(ctx).leadSheet.connect(), 201)) as Handler,
  sheetDisconnect: (async ctx => ok(await svc(ctx).leadSheet.disconnect())) as Handler
};

export const fieldVisitController = {
  overview: (async ctx => ok(await svc(ctx).fieldVisit.overview())) as Handler,
  leads: (async ctx => ok(await svc(ctx).fieldVisit.leads(ctx.req.query))) as Handler,
  assigned: (async ctx => ok(await svc(ctx).fieldVisit.assigned(ctx.req.query))) as Handler,
  list: (async ctx => ok(await svc(ctx).fieldVisit.list(ctx.req.query))) as Handler,
  schedule: (async ctx => ok(await svc(ctx).fieldVisit.schedule(ctx.req.body), 201)) as Handler,
  update: (async ctx => ok(await svc(ctx).fieldVisit.update(ctx.params.id, ctx.req.body))) as Handler,
  start: (async ctx => ok(await svc(ctx).fieldVisit.start(ctx.params.id, ctx.req.body))) as Handler,
  complete: (async ctx => ok(await svc(ctx).fieldVisit.complete(ctx.params.id, ctx.req.body))) as Handler,
  recordLocation: (async ctx => ok(await svc(ctx).fieldVisit.recordLocation(ctx.params.id, ctx.req.body))) as Handler,
  photoBegin: (async ctx => ok(await svc(ctx).fieldVisit.photoBegin(ctx.params.id, ctx.req.body), 201)) as Handler,
  photoComplete: (async ctx => ok(await svc(ctx).fieldVisit.photoComplete(ctx.params.id))) as Handler,
  photoAbort: (async ctx => ok(await svc(ctx).fieldVisit.photoAbort(ctx.params.id))) as Handler,
  photoUrl: (async ctx => ok(await svc(ctx).fieldVisit.photoUrl(ctx.params.id, ctx.req.query))) as Handler,
  cancel: (async ctx => ok(await svc(ctx).fieldVisit.cancel(ctx.params.id, ctx.req.body))) as Handler,
  assignees: (async ctx => ok(await svc(ctx).fieldVisit.assignees())) as Handler,
  assign: (async ctx => ok(await svc(ctx).fieldVisit.assign(ctx.req.body), 201)) as Handler,
  cancelAssignment: (async ctx => ok(await svc(ctx).fieldVisit.cancelAssignment(ctx.params.leadId))) as Handler,
  trackingStart: (async ctx => ok(await svc(ctx).fieldVisit.trackingStart(ctx.params.id, ctx.req.body))) as Handler,
  trackingPoints: (async ctx => ok(await svc(ctx).fieldVisit.trackingPoints(ctx.params.id, ctx.req.body))) as Handler,
  trackingIssue: (async ctx => ok(await svc(ctx).fieldVisit.trackingIssue(ctx.params.id, ctx.req.body))) as Handler,
  trackingStop: (async ctx => ok(await svc(ctx).fieldVisit.trackingStop(ctx.params.id))) as Handler,
  trackingBoard: (async ctx => ok(await svc(ctx).fieldVisit.trackingBoard(ctx.req.query))) as Handler,
  trackingTrail: (async ctx => ok(await svc(ctx).fieldVisit.trackingTrail(ctx.params.id))) as Handler,
  leadQueue: (async ctx => ok(await svc(ctx).fieldVisit.leadQueue(ctx.req.query))) as Handler,
  leadTelecallers: (async ctx => ok(await svc(ctx).fieldVisit.leadTelecallers(ctx.params.leadId))) as Handler,
  leadAssign: (async ctx => ok(await svc(ctx).fieldVisit.leadAssign(ctx.params.leadId, ctx.req.body))) as Handler,
  // quick field lead capture (20270412000100)
  leadPhotoBegin: (async ctx => ok(await svc(ctx).fieldVisit.leadPhotoBegin(ctx.req.body), 201)) as Handler,
  leadPhotoComplete: (async ctx => ok(await svc(ctx).fieldVisit.leadPhotoComplete(ctx.params.id))) as Handler,
  leadPhotoAbort: (async ctx => ok(await svc(ctx).fieldVisit.leadPhotoAbort(ctx.params.id))) as Handler,
  leadPhotoUrl: (async ctx => ok(await svc(ctx).fieldVisit.leadPhotoUrl(ctx.params.leadId))) as Handler,
  quickLead: (async ctx => ok(await svc(ctx).fieldVisit.quickLead(ctx.req.body), 201)) as Handler,
  myAddedLeads: (async ctx => ok(await svc(ctx).fieldVisit.myAddedLeads(ctx.req.query))) as Handler
};

export const salesHeadController = {
  overview: (async ctx => ok(await svc(ctx).salesHead.overview())) as Handler,
  assignees: (async ctx => ok(await svc(ctx).salesHead.assignees())) as Handler,
  teamPeople: (async ctx => ok(await svc(ctx).salesHead.teamPeople())) as Handler,
  sheets: (async ctx => ok(await svc(ctx).salesHead.sheets())) as Handler,
  received: (async ctx => ok(await svc(ctx).salesHead.received())) as Handler,
  forwardAssignees: (async ctx => ok(await svc(ctx).salesHead.forwardAssignees(ctx.params.id))) as Handler,
  forward: (async ctx => ok(await svc(ctx).salesHead.forward(ctx.params.id, ctx.req.body))) as Handler,
  assignSheet: (async ctx => ok(await svc(ctx).salesHead.assignSheet(ctx.req.body))) as Handler,
  storeSource: (async ctx => ok(await svc(ctx).salesHead.storeSource(ctx.params.id, ctx.req.body), 201)) as Handler,
  sheetIssues: (async ctx => ok(await svc(ctx).salesHead.sheetIssues(ctx.params.id))) as Handler,
  leads: (async ctx => ok(await svc(ctx).salesHead.leads(ctx.req.query))) as Handler,
  ohLeadFilterOptions: (async ctx => ok(await svc(ctx).salesHead.ohLeadFilterOptions())) as Handler,
  ohLeads: (async ctx => ok(await svc(ctx).salesHead.ohLeads(ctx.req.query))) as Handler,
  lead: (async ctx => ok(await svc(ctx).salesHead.lead(ctx.params.id))) as Handler,
  assignInbound: (async ctx => ok(await svc(ctx).salesHead.assignInbound(ctx.params.id, ctx.req.body))) as Handler,
  tasks: (async ctx => ok(await svc(ctx).salesHead.tasks(ctx.req.query))) as Handler,
  taskAssignees: (async ctx => ok(await svc(ctx).salesHead.taskAssignees())) as Handler,
  createTask: (async ctx => ok(await svc(ctx).salesHead.createTask(ctx.req.body), 201)) as Handler,
  reports: (async ctx => ok(await svc(ctx).salesHead.reports(ctx.req.query))) as Handler,
  income: (async ctx => ok(await svc(ctx).salesHead.income(ctx.req.query))) as Handler,
  roleList: (async ctx => ok(await svc(ctx).salesHead.roleList(roleParam(ctx.params.role), ctx.req.query))) as Handler,
  rolePerson: (async ctx => ok(await svc(ctx).salesHead.rolePerson(roleParam(ctx.params.role), ctx.params.id, ctx.req.query))) as Handler
};
/** /sales-head/roles/telecaller -> TELECALLER, /business-associate -> BUSINESS_ASSOCIATE (anything else fails validation in the service). */
function roleParam(v: string | undefined): string { return (v ?? '').toUpperCase().replace(/-/g, '_'); }

export const businessAssociateController = {
  home: (async ctx => ok(await svc(ctx).ba.home())) as Handler,
  assignedLeads: (async ctx => ok(await svc(ctx).ba.assignedLeads(ctx.req.query))) as Handler,
  metrics: (async ctx => ok(await svc(ctx).ba.metrics())) as Handler,
  setDemoWorkflowStatus: (async ctx => ok(await svc(ctx).ba.setDemoWorkflowStatus(ctx.params.id, ctx.req.body))) as Handler,
  addDemoSummary: (async ctx => ok(await svc(ctx).ba.addDemoSummary(ctx.params.id, ctx.req.body), 201)) as Handler,
  touchContact: (async ctx => ok(await svc(ctx).ba.touchContact(ctx.params.id, ctx.req.body), 201)) as Handler,
  telecallerDemos: (async ctx => ok(await svc(ctx).ba.telecallerDemos(ctx.req.query))) as Handler,
  telecallerDemoMetrics: (async ctx => ok(await svc(ctx).ba.telecallerDemoMetrics())) as Handler,
  telecallerAppointoMetrics: (async ctx => ok(await svc(ctx).ba.telecallerAppointoMetrics())) as Handler,
  demoRequired: (async ctx => ok(await svc(ctx).ba.demoRequired(ctx.params.id, ctx.req.body))) as Handler,
  baLinks: (async ctx => ok(await svc(ctx).ba.baLinks())) as Handler,
  setBaLink: (async ctx => ok(await svc(ctx).ba.setBaLink(ctx.params.id, ctx.req.body))) as Handler,
  assignees: (async ctx => ok(await svc(ctx).ba.assignees())) as Handler,
  convertLead: (async ctx => ok(await svc(ctx).ba.convertLead(ctx.params.id, ctx.req.body), 201)) as Handler,
  handoverDetails: (async ctx => ok(await svc(ctx).ba.handoverDetails(ctx.params.id, ctx.req.body))) as Handler,
  reassign: (async ctx => ok(await svc(ctx).ba.reassign(ctx.params.id, ctx.req.body))) as Handler,
  heldBySalesExecutives: (async ctx => ok(await svc(ctx).ba.heldBySalesExecutives())) as Handler,
  contacts: (async ctx => ok(await svc(ctx).ba.contacts(ctx.req.query))) as Handler,
  contact: (async ctx => ok(await svc(ctx).ba.contact(ctx.params.id))) as Handler,
  updateContact: (async ctx => ok(await svc(ctx).ba.updateContact(ctx.params.id, ctx.req.body))) as Handler,
  addNote: (async ctx => ok(await svc(ctx).ba.addNote(ctx.params.id, ctx.req.body), 201)) as Handler,
  logContact: (async ctx => ok(await svc(ctx).ba.logContact(ctx.params.id, ctx.req.body))) as Handler,
  prices: (async ctx => ok(await svc(ctx).ba.prices())) as Handler,
  savePrice: (async ctx => ok(await svc(ctx).ba.savePrice(ctx.params.code, ctx.req.body))) as Handler,
  quotations: (async ctx => ok(await svc(ctx).ba.quotations(ctx.req.query))) as Handler,
  quotation: (async ctx => ok(await svc(ctx).ba.quotation(ctx.params.id))) as Handler,
  createQuotation: (async ctx => ok(await svc(ctx).ba.createQuotation(ctx.req.body), 201)) as Handler,
  updateQuotation: (async ctx => ok(await svc(ctx).ba.updateQuotation(ctx.params.id, ctx.req.body))) as Handler,
  aiQuotation: (async ctx => ok(await svc(ctx).ba.aiQuotation(ctx.params.id, ctx.req.body))) as Handler,
  reviewQuotation: (async ctx => ok(await svc(ctx).ba.reviewQuotation(ctx.params.id))) as Handler,
  reviseQuotation: (async ctx => ok(await svc(ctx).ba.reviseQuotation(ctx.params.id), 201)) as Handler,
  finalizeQuotation: (async ctx => ok(await svc(ctx).ba.finalizeQuotation(ctx.params.id))) as Handler,
  quotationFile: (async ctx => ok(await svc(ctx).ba.quotationFileUrl(ctx.params.id, ctx.req.query))) as Handler,
  demos: (async ctx => ok(await svc(ctx).ba.demos(ctx.req.query))) as Handler,
  createDemo: (async ctx => ok(await svc(ctx).ba.createDemo(ctx.req.body), 201)) as Handler,
  updateDemo: (async ctx => ok(await svc(ctx).ba.updateDemo(ctx.params.id, ctx.req.body))) as Handler,
  demoStatus: (async ctx => ok(await svc(ctx).ba.demoStatus(ctx.params.id, ctx.req.body))) as Handler,
  scopes: (async ctx => ok(await svc(ctx).ba.scopes(ctx.params.id))) as Handler,
  scope: (async ctx => ok(await svc(ctx).ba.scope(ctx.params.id))) as Handler,
  createScope: (async ctx => ok(await svc(ctx).ba.createScope(ctx.req.body), 201)) as Handler,
  updateScope: (async ctx => ok(await svc(ctx).ba.updateScope(ctx.params.id, ctx.req.body))) as Handler,
  aiScope: (async ctx => ok(await svc(ctx).ba.aiScope(ctx.params.id, ctx.req.body))) as Handler,
  research: (async ctx => ok(await svc(ctx).ba.research(ctx.params.id))) as Handler,
  digitalProfile: (async ctx => ok(await svc(ctx).ba.digitalProfile(ctx.params.id))) as Handler,
  runDigitalProfile: (async ctx => ok(await svc(ctx).ba.runDigitalProfile(ctx.params.id, ctx.req.body))) as Handler,
  researchStatus: (async ctx => ok(await svc(ctx).ba.researchStatus(ctx.params.id))) as Handler,
  requestResearch: (async ctx => ok(await svc(ctx).ba.requestResearch(ctx.params.id))) as Handler,
  retryResearch: (async ctx => ok(await svc(ctx).ba.retryResearch(ctx.params.id))) as Handler,
  cancelResearch: (async ctx => ok(await svc(ctx).ba.cancelResearch(ctx.params.id))) as Handler,
  researchPitch: (async ctx => ok(await svc(ctx).ba.researchPitch(ctx.params.id))) as Handler,
  saveResearchPitch: (async ctx => ok(await svc(ctx).ba.saveResearchPitch(ctx.params.id, ctx.req.body))) as Handler,
  videoPrompts: (async ctx => ok(await svc(ctx).ba.videoPrompts(ctx.params.id))) as Handler,
  saveVideoPrompt: (async ctx => ok(await svc(ctx).ba.saveVideoPrompt(ctx.params.id, ctx.req.body))) as Handler,
  deleteVideoPrompt: (async ctx => ok(await svc(ctx).ba.deleteVideoPrompt(ctx.params.id))) as Handler,
  researchPdf: (async ctx => ok(await svc(ctx).ba.researchPdf(ctx.params.id, ctx.req.body))) as Handler,
  researchGoogle: (async ctx => ok(await svc(ctx).ba.researchGoogle(ctx.params.id))) as Handler,
  reviewScope: (async ctx => ok(await svc(ctx).ba.reviewScope(ctx.params.id))) as Handler,
  finalizeScope: (async ctx => ok(await svc(ctx).ba.finalizeScope(ctx.params.id))) as Handler,
  scopeFile: (async ctx => ok(await svc(ctx).ba.scopeFileUrl(ctx.params.id, ctx.req.query))) as Handler,
  leads: (async ctx => ok(await svc(ctx).ba.leads(ctx.req.query))) as Handler,
  lead: (async ctx => ok(await svc(ctx).ba.lead(ctx.params.id))) as Handler,
  createLead: (async ctx => ok(await svc(ctx).ba.createLead(ctx.req.body), 201)) as Handler,
  updateLead: (async ctx => ok(await svc(ctx).ba.updateLead(ctx.params.id, ctx.req.body))) as Handler
};

/** The demo pipeline (20270316000100): booking a Business Associate's demo from a lead, BA products and capacity, demo settings. */
/** Gemini's meeting notes of the Business Associates' demos (20270608000100) */
export const demoNotesController = {
  list: (async ctx => ok(await svc(ctx).demoNotes.list(ctx.req.query))) as Handler,
  get: (async ctx => ok(await svc(ctx).demoNotes.get(ctx.params.id))) as Handler,
  save: (async ctx => ok(await svc(ctx).demoNotes.save(ctx.params.id, ctx.req.body))) as Handler,
  sync: (async ctx => ok(await svc(ctx).demoNotes.sync(ctx.params.id))) as Handler,
  dailyDraft: (async ctx => ok(await svc(ctx).demoNotes.dailyDraft(ctx.req.query))) as Handler,
  forReport: (async ctx => ok(await svc(ctx).demoNotes.forReport(ctx.params.id))) as Handler
};

export const demoPipelineController = {
  // 20270419000100: allocation history, My Availability, the BA's demo board, duplicates
  allocation: (async ctx => ok(await svc(ctx).demoPipeline.allocation(ctx.params.id))) as Handler,
  leadDemo: (async ctx => ok(await svc(ctx).demoPipeline.leadDemo(ctx.params.id))) as Handler,
  availability: (async ctx => ok(await svc(ctx).demoPipeline.availability(ctx.req.query))) as Handler,
  saveWeeklyHours: (async ctx => ok(await svc(ctx).demoPipeline.saveWeeklyHours(ctx.req.body))) as Handler,
  addBlock: (async ctx => ok(await svc(ctx).demoPipeline.addBlock(ctx.req.body), 201)) as Handler,
  updateBlock: (async ctx => ok(await svc(ctx).demoPipeline.updateBlock(ctx.params.id, ctx.req.body))) as Handler,
  deleteBlock: (async ctx => ok(await svc(ctx).demoPipeline.deleteBlock(ctx.params.id))) as Handler,
  board: (async ctx => ok(await svc(ctx).demoPipeline.board(ctx.req.query))) as Handler,
  contactCrocodial: (async ctx => ok(await svc(ctx).demoPipeline.contactCrocodial(ctx.params.id))) as Handler,
  assignedCalls: (async ctx => ok(await svc(ctx).demoPipeline.assignedCalls(ctx.req.query))) as Handler,
  duplicate: (async ctx => ok(await svc(ctx).demoPipeline.duplicate(ctx.req.query))) as Handler,
  context: (async ctx => ok(await svc(ctx).demoPipeline.context(ctx.params.id))) as Handler,
  slots: (async ctx => ok(await svc(ctx).demoPipeline.slots(ctx.params.id, ctx.req.query))) as Handler,
  baOptions: (async ctx => ok(await svc(ctx).demoPipeline.baOptions(ctx.params.id, ctx.req.query))) as Handler,
  book: (async ctx => ok(await svc(ctx).demoPipeline.book(ctx.params.id, ctx.req.body), 201)) as Handler,
  saveBusinessDetails: (async ctx => ok(await svc(ctx).demoPipeline.saveBusinessDetails(ctx.params.id, ctx.req.body))) as Handler,
  mine: (async ctx => ok(await svc(ctx).demoPipeline.mine(ctx.req.query))) as Handler,
  schedulingRequests: (async ctx => ok(await svc(ctx).demoPipeline.schedulingRequests())) as Handler,
  config: (async ctx => ok(await svc(ctx).demoPipeline.config())) as Handler,
  saveProduct: (async ctx => ok(await svc(ctx).demoPipeline.saveProduct(ctx.params.code, ctx.req.body))) as Handler,
  saveSettings: (async ctx => ok(await svc(ctx).demoPipeline.saveSettings(ctx.req.body))) as Handler,
  profiles: (async ctx => ok(await svc(ctx).demoPipeline.profiles(ctx.req.query))) as Handler,
  setProfile: (async ctx => ok(await svc(ctx).demoPipeline.setProfile(ctx.params.id, ctx.req.body))) as Handler,
  myLocale: (async ctx => ok(await svc(ctx).demoPipeline.locale())) as Handler,
  setMyLocale: (async ctx => ok(await svc(ctx).demoPipeline.setLocale(null, ctx.req.body))) as Handler,
  locale: (async ctx => ok(await svc(ctx).demoPipeline.locale(ctx.params.id))) as Handler,
  setLocale: (async ctx => ok(await svc(ctx).demoPipeline.setLocale(ctx.params.id, ctx.req.body))) as Handler,
  setCustomerLocale: (async ctx => ok(await svc(ctx).demoPipeline.setCustomerLocale(ctx.params.id, ctx.req.body))) as Handler,
  day: (async ctx => ok(await svc(ctx).demoPipeline.day(ctx.req.query))) as Handler,
  start: (async ctx => ok(await svc(ctx).demoPipeline.start(ctx.params.id))) as Handler,
  end: (async ctx => ok(await svc(ctx).demoPipeline.end(ctx.params.id, ctx.req.body))) as Handler,
  clientNoShow: (async ctx => ok(await svc(ctx).demoPipeline.clientNoShow(ctx.params.id))) as Handler,
  handBack: (async ctx => ok(await svc(ctx).demoPipeline.handBack(ctx.params.id, ctx.req.body))) as Handler,
  overrun: (async ctx => ok(await svc(ctx).demoPipeline.overrun(ctx.params.id, ctx.req.body))) as Handler,
  performance: (async ctx => ok(await svc(ctx).demoPipeline.performance(ctx.req.query))) as Handler,
  languageGap: (async ctx => ok(await svc(ctx).demoPipeline.languageGap(ctx.req.query))) as Handler,
  languageGapCsv: (async ctx => ok(await svc(ctx).demoPipeline.languageGapCsv(ctx.req.query))) as Handler
};

/** Standard quotations of every sales role (Team Member, Team Lead, Department Head, Business Associate, CEO, MD). */
export const quotationController = {
  workflow: (async ctx => ok(await svc(ctx).quotations.workflow())) as Handler,
  client: (async ctx => ok(await svc(ctx).quotations.client(ctx.params.id))) as Handler,
  research: (async ctx => ok(await svc(ctx).quotations.research(ctx.params.id))) as Handler,
  requestResearch: (async ctx => ok(await svc(ctx).quotations.requestResearch(ctx.params.id), 201)) as Handler,
  cancelResearch: (async ctx => ok(await svc(ctx).quotations.cancelResearch(ctx.params.id))) as Handler,
  saveInsights: (async ctx => ok(await svc(ctx).quotations.saveInsights(ctx.params.id, ctx.req.body))) as Handler,
  list: (async ctx => ok(await svc(ctx).quotations.list(ctx.req.query))) as Handler,
  get: (async ctx => ok(await svc(ctx).quotations.get(ctx.params.id))) as Handler,
  create: (async ctx => ok(await svc(ctx).quotations.create(ctx.req.body), 201)) as Handler,
  update: (async ctx => ok(await svc(ctx).quotations.update(ctx.params.id, ctx.req.body))) as Handler,
  ai: (async ctx => ok(await svc(ctx).quotations.ai(ctx.params.id, ctx.req.body))) as Handler,
  review: (async ctx => ok(await svc(ctx).quotations.review(ctx.params.id))) as Handler,
  revise: (async ctx => ok(await svc(ctx).quotations.revise(ctx.params.id), 201)) as Handler,
  requestApproval: (async ctx => ok(await svc(ctx).quotations.requestApproval(ctx.params.id))) as Handler,
  decide: (async ctx => ok(await svc(ctx).quotations.decide(ctx.params.id, ctx.req.body))) as Handler,
  finalize: (async ctx => ok(await svc(ctx).quotations.finalize(ctx.params.id))) as Handler,
  send: (async ctx => ok(await svc(ctx).quotations.send(ctx.params.id, ctx.req.body))) as Handler,
  outcome: (async ctx => ok(await svc(ctx).quotations.outcome(ctx.params.id, ctx.req.body))) as Handler,
  file: (async ctx => ok(await svc(ctx).quotations.fileUrl(ctx.params.id, ctx.req.query))) as Handler
};

/** The package catalogue and web proposals (migration 20270520000100). */
export const proposalController = {
  catalog: (async ctx => ok(await svc(ctx).proposals.catalog())) as Handler,
  importCatalog: (async ctx => ok(await svc(ctx).proposals.importCatalog(ctx.req.body))) as Handler,
  setPrice: (async ctx => ok(await svc(ctx).proposals.setPrice(ctx.params.packageId, ctx.req.body))) as Handler,
  addPackage: (async ctx => ok(await svc(ctx).proposals.addPackage(ctx.req.body), 201)) as Handler,
  updatePackage: (async ctx => ok(await svc(ctx).proposals.updatePackage(ctx.params.packageId, ctx.req.body))) as Handler,
  packageHistory: (async ctx => ok(await svc(ctx).proposals.packageHistory(ctx.params.packageId))) as Handler,
  list: (async ctx => ok(await svc(ctx).proposals.list(ctx.req.query))) as Handler,
  get: (async ctx => ok(await svc(ctx).proposals.get(ctx.params.id))) as Handler,
  forQuotation: (async ctx => ok(await svc(ctx).proposals.forQuotation(ctx.params.id))) as Handler,
  prepare: (async ctx => ok(await svc(ctx).proposals.prepare(ctx.params.id, ctx.req.body))) as Handler,
  theme: (async ctx => ok(await svc(ctx).proposals.theme(ctx.params.id, ctx.req.body))) as Handler,
  approveInsights: (async ctx => ok(await svc(ctx).proposals.approveInsights(ctx.params.id))) as Handler,
  recommendations: (async ctx => ok(await svc(ctx).proposals.recommendations(ctx.params.id))) as Handler,
  setRecommendations: (async ctx => ok(await svc(ctx).proposals.setRecommendations(ctx.params.id, ctx.req.body))) as Handler,
  offer: (async ctx => ok(await svc(ctx).proposals.offer(ctx.params.id))) as Handler,
  setOffer: (async ctx => ok(await svc(ctx).proposals.setOffer(ctx.params.id, ctx.req.body))) as Handler,
  negotiations: (async ctx => ok(await svc(ctx).proposals.negotiations(ctx.req.query))) as Handler,
  negotiation: (async ctx => ok(await svc(ctx).proposals.negotiation(ctx.params.id))) as Handler,
  reviewNegotiation: (async ctx => ok(await svc(ctx).proposals.reviewNegotiation(ctx.params.id))) as Handler,
  respondNegotiation: (async ctx => ok(await svc(ctx).proposals.respondNegotiation(ctx.params.id, ctx.req.body))) as Handler,
  publish: (async ctx => ok(await svc(ctx).proposals.publish(ctx.params.id))) as Handler,
  shared: (async ctx => ok(await svc(ctx).proposals.markShared(ctx.params.id))) as Handler,
  whatsapp: (async ctx => ok(await svc(ctx).proposals.whatsapp(ctx.params.id, ctx.req.body))) as Handler
};

export const workflowController = {
  customerWorkflow: (async ctx => ok(await svc(ctx).workflow.customerWorkflow(ctx.params.id))) as Handler,
  reviewScope: (async ctx => ok(await svc(ctx).workflow.reviewScope(ctx.params.id))) as Handler,
  customerWorkflowStatuses: (async ctx => ok(await svc(ctx).workflow.customerWorkflowStatuses(ctx.req.query))) as Handler,
  setTcStatus: (async ctx => ok(await svc(ctx).workflow.setTcStatus(ctx.params.id, ctx.req.body))) as Handler,
  setMetaStatus: (async ctx => ok(await svc(ctx).workflow.setMetaStatus(ctx.params.id, ctx.req.body))) as Handler,
  verificationNotes: (async ctx => ok(await svc(ctx).workflow.verificationNotes(ctx.params.id))) as Handler,
  addVerificationNote: (async ctx => ok(await svc(ctx).workflow.addVerificationNote(ctx.params.id, ctx.req.body), 201)) as Handler,
  panelDetails: (async ctx => ok(await svc(ctx).workflow.panelDetails(ctx.params.id))) as Handler,
  setPanelDetails: (async ctx => ok(await svc(ctx).workflow.setPanelDetails(ctx.params.id, ctx.params.code, ctx.req.body))) as Handler,
  handoverReconciliation: (async ctx => ok(await svc(ctx).workflow.handoverReconciliation())) as Handler,
  reconcileFollowUps: (async ctx => ok(await svc(ctx).workflow.reconcileFollowUps())) as Handler,
  setPanelUrl: (async ctx => ok(await svc(ctx).workflow.setPanelUrl(ctx.params.id, ctx.params.code, ctx.req.body))) as Handler,
  sendPanelLink: (async ctx => ok(await svc(ctx).workflow.sendPanelLink(ctx.params.id, ctx.params.code, ctx.req.body))) as Handler,
  sendPanelCredentials: (async ctx => ok(await svc(ctx).workflow.sendPanelCredentials(ctx.params.id, ctx.params.code, ctx.req.body))) as Handler,
  reroute: (async ctx => (await svc(ctx).workflow.reroute(ctx.params.id, ctx.req.body), ok(null))) as Handler,
  routeReview: (async ctx => ok(await svc(ctx).workflow.routeReview())) as Handler,
  setServiceMetaVerification: (async ctx => (await svc(ctx).workflow.setServiceMetaVerification(ctx.params.code, ctx.req.body), ok(await svc(ctx).pipeline.serviceJourneys()))) as Handler,
  followUps: (async ctx => ok(await svc(ctx).workflow.followUps(ctx.req.query))) as Handler,
  recordContact: (async ctx => ok(await svc(ctx).workflow.recordContact(ctx.params.id, ctx.req.body), 201)) as Handler,
  assignFollowUp: (async ctx => (await svc(ctx).workflow.assign(ctx.params.id, ctx.req.body), ok(null))) as Handler,
  settings: (async ctx => ok(await svc(ctx).workflow.settings())) as Handler,
  setFollowUpDelay: (async ctx => ok(await svc(ctx).workflow.setFollowUpDelay(ctx.req.body))) as Handler,
  usageAlerts: (async ctx => ok(await svc(ctx).workflow.usageAlertSettings())) as Handler,
  setUsageAlerts: (async ctx => ok(await svc(ctx).workflow.setUsageAlertSettings(ctx.req.body))) as Handler
};

// Work reports: Team Member -> Team Lead -> Department Head -> Operations Head (the database decides who may call each)
export const workReportsController = {
  context: (async ctx => ok(await svc(ctx).workReports.context())) as Handler,
  mine: (async ctx => ok(await svc(ctx).workReports.mine(ctx.req.query))) as Handler,
  create: (async ctx => ok(await svc(ctx).workReports.create(ctx.req.body), 201)) as Handler,
  update: (async ctx => ok(await svc(ctx).workReports.update(ctx.params.id, ctx.req.body))) as Handler,
  submit: (async ctx => ok(await svc(ctx).workReports.submit(ctx.params.id))) as Handler,
  deleteDraft: (async ctx => (await svc(ctx).workReports.deleteDraft(ctx.params.id), ok(null))) as Handler,
  get: (async ctx => ok(await svc(ctx).workReports.get(ctx.params.id))) as Handler,
  inbox: (async ctx => ok(await svc(ctx).workReports.inbox(ctx.req.query))) as Handler,
  review: (async ctx => ok(await svc(ctx).workReports.review(ctx.params.id, ctx.req.body))) as Handler,
  memberApprovals: (async ctx => ok(await svc(ctx).workReports.memberApprovals(ctx.req.query))) as Handler,
  myTasks: (async ctx => ok(await svc(ctx).workReports.myTasks())) as Handler,
  teamBox: (async ctx => ok(await svc(ctx).workReports.teamBox(ctx.req.query))) as Handler,
  // (20270401000100) the hierarchy view and one report in full
  hierarchy: (async ctx => ok(await svc(ctx).workReports.hierarchy(ctx.req.query))) as Handler,
  view: (async ctx => ok(await svc(ctx).workReports.view(ctx.params.id))) as Handler,
  // (20270428000100) Task Reports > View Report
  employeeDailyReports: (async ctx => ok(await svc(ctx).workReports.employeeDailyReports(ctx.params.id, ctx.req.query))) as Handler,
  department: (async ctx => ok(await svc(ctx).workReports.department(ctx.req.query))) as Handler,
  submitPackage: (async ctx => ok(await svc(ctx).workReports.submitPackage(ctx.req.body))) as Handler,
  operations: (async ctx => ok(await svc(ctx).workReports.operations(ctx.req.query))) as Handler,
  operationsDepartment: (async ctx => ok(await svc(ctx).workReports.operationsDepartment(ctx.params.id, ctx.req.query))) as Handler,
  operationsPeople: (async ctx => ok(await svc(ctx).workReports.operationsPeople(ctx.req.query))) as Handler,
  dailySummary: (async ctx => ok(await svc(ctx).workReports.dailySummary(ctx.req.query))) as Handler,
  weekly: (async ctx => ok(await svc(ctx).workReports.weekly(ctx.req.query))) as Handler,
  weeklySave: (async ctx => ok(await svc(ctx).workReports.weeklySave(ctx.req.body))) as Handler,
  weeklyBoard: (async ctx => ok(await svc(ctx).workReports.weeklyBoard(ctx.req.query))) as Handler,
  weeklyPending: (async ctx => ok(await svc(ctx).workReports.weeklyPending())) as Handler,
  weeklyRouting: (async ctx => ok(await svc(ctx).workReports.weeklyRouting())) as Handler,
  weeklyReview: (async ctx => ok(await svc(ctx).workReports.weeklyReview(ctx.params.id, ctx.req.body))) as Handler
}

// Daily Report: Previous Reports (20270326000100). The source is fixed by the route, never chosen by the browser's body.
export const previousReportsController = {
  workList: (async ctx => ok(await svc(ctx).previousReports.list('work', ctx.req.query))) as Handler,
  workGet: (async ctx => ok(await svc(ctx).previousReports.get('work', ctx.params.id))) as Handler,
  workEdit: (async ctx => ok(await svc(ctx).previousReports.editResubmit('work', ctx.params.id, ctx.req.body))) as Handler,
  aiStudioList: (async ctx => ok(await svc(ctx).previousReports.list('ai-studio', ctx.req.query))) as Handler,
  aiStudioGet: (async ctx => ok(await svc(ctx).previousReports.get('ai-studio', ctx.params.id))) as Handler,
  aiStudioEdit: (async ctx => ok(await svc(ctx).previousReports.editResubmit('ai-studio', ctx.params.id, ctx.req.body))) as Handler
}

// Amuwa Design Studio weekly reports (20270328000100): the Department Head's weekly view, PDFs, forwarding, and the recipients' review
// HR > Daily Reports (20270509000100)
export const hrDailyReportController = {
  list: (async ctx => ok(await svc(ctx).hrDailyReports.list(ctx.req.query))) as Handler
};

// Employee Performance reports (20270507000100): HR's Employee Performance, and each person's own / team / department report by the hierarchy
export const performanceReportController = {
  access: (async ctx => ok(await svc(ctx).performanceReports.access())) as Handler,
  options: (async ctx => ok(await svc(ctx).performanceReports.options())) as Handler,
  report: (async ctx => ok(await svc(ctx).performanceReports.report(ctx.req.query))) as Handler,
  daily: (async ctx => ok(await svc(ctx).performanceReports.daily(ctx.req.query))) as Handler,
  pdf: (async ctx => ok(await svc(ctx).performanceReports.pdf(ctx.req.query))) as Handler
};

// Crocodial activity reports (20270502000100): an Operations / Department Head's export and Send to HR, and HR's Crocodial Activity inbox
export const crocodialReportController = {
  access: (async ctx => ok(await svc(ctx).crocodialReports.access())) as Handler,
  options: (async ctx => ok(await svc(ctx).crocodialReports.options())) as Handler,
  preview: (async ctx => ok(await svc(ctx).crocodialReports.preview(ctx.req.query))) as Handler,
  exportPdf: (async ctx => ok(await svc(ctx).crocodialReports.exportPdf(ctx.req.query))) as Handler,
  submit: (async ctx => ok(await svc(ctx).crocodialReports.submit(ctx.req.body), 201)) as Handler,
  list: (async ctx => ok(await svc(ctx).crocodialReports.list(ctx.req.query))) as Handler,
  filters: (async ctx => ok(await svc(ctx).crocodialReports.filters())) as Handler,
  hrActivity: (async ctx => ok(await svc(ctx).crocodialReports.hrActivity(ctx.req.query))) as Handler,
  hrOptions: (async ctx => ok(await svc(ctx).crocodialReports.hrOptions())) as Handler,
  hrPdf: (async ctx => ok(await svc(ctx).crocodialReports.hrPdf(ctx.req.query))) as Handler,
  hrEmployee: (async ctx => ok(await svc(ctx).crocodialReports.hrEmployee(ctx.req.query))) as Handler,
  hrEmployeeDaily: (async ctx => ok(await svc(ctx).crocodialReports.hrEmployeeDaily(ctx.req.query))) as Handler,
  hrEmployeePdf: (async ctx => ok(await svc(ctx).crocodialReports.hrEmployeePdf(ctx.req.query))) as Handler,
  file: (async ctx => ok(await svc(ctx).crocodialReports.file(ctx.params.id, ctx.req.query))) as Handler
};

export const designStudioWeeklyController = {
  access: (async ctx => ok(await svc(ctx).designStudioWeekly.access())) as Handler,
  weekly: (async ctx => ok(await svc(ctx).designStudioWeekly.weekly(ctx.req.query))) as Handler,
  report: (async ctx => ok(await svc(ctx).designStudioWeekly.report(ctx.req.query))) as Handler,
  reportPdf: (async ctx => ok(await svc(ctx).designStudioWeekly.reportPdf(ctx.req.query))) as Handler,
  forward: (async ctx => ok(await svc(ctx).designStudioWeekly.forward(ctx.req.body), 201)) as Handler,
  forwards: (async ctx => ok(await svc(ctx).designStudioWeekly.forwards(ctx.req.query))) as Handler,
  forwardGet: (async ctx => ok(await svc(ctx).designStudioWeekly.forwardGet(ctx.params.id))) as Handler,
  forwardPdf: (async ctx => ok(await svc(ctx).designStudioWeekly.forwardPdf(ctx.params.id))) as Handler,
  review: (async ctx => ok(await svc(ctx).designStudioWeekly.review(ctx.params.id, ctx.req.body))) as Handler,
  hrRecipients: (async ctx => ok(await svc(ctx).designStudioWeekly.hrRecipients())) as Handler,
  setHrRecipient: (async ctx => ok(await svc(ctx).designStudioWeekly.setHrRecipient(ctx.req.body))) as Handler
}

// HR performance reviews and the consolidated report (HR), the Super Admin's performance views
export const hrReviewsController = {
  overview: (async ctx => ok(await svc(ctx).hrReviews.overview(ctx.req.query))) as Handler,
  department: (async ctx => ok(await svc(ctx).hrReviews.department(ctx.params.id))) as Handler,
  personReports: (async ctx => ok(await svc(ctx).hrReviews.personReports(ctx.params.id, ctx.params.personId))) as Handler,
  save: (async ctx => ok(await svc(ctx).hrReviews.save(ctx.req.body))) as Handler,
  history: (async ctx => ok(await svc(ctx).hrReviews.history(ctx.params.id))) as Handler,
  log: (async ctx => ok(await svc(ctx).hrReviews.log(ctx.req.query))) as Handler,
  consolidated: (async ctx => ok(await svc(ctx).hrReviews.consolidated(ctx.req.query))) as Handler,
  consolidatedSave: (async ctx => ok(await svc(ctx).hrReviews.consolidatedSave(ctx.req.body))) as Handler
}
export const reportAnalyticsController = {
  consolidatedList: (async ctx => ok(await svc(ctx).reportAnalytics.consolidatedList())) as Handler,
  consolidated: (async ctx => ok(await svc(ctx).reportAnalytics.consolidated(ctx.params.id))) as Handler,
  leaderboard: (async ctx => ok(await svc(ctx).reportAnalytics.leaderboard(ctx.req.query))) as Handler,
  options: (async ctx => ok(await svc(ctx).reportAnalytics.options())) as Handler,
  employee: (async ctx => ok(await svc(ctx).reportAnalytics.employee(ctx.params.id, ctx.req.query))) as Handler,
  settings: (async ctx => ok(await svc(ctx).reportAnalytics.settings())) as Handler,
  updateSettings: (async ctx => ok(await svc(ctx).reportAnalytics.updateSettings(ctx.req.body))) as Handler,
  analysis: (async ctx => ok(await svc(ctx).reportAnalytics.analysis(ctx.req.query))) as Handler,
  generate: (async ctx => ok(await svc(ctx).reportAnalytics.generate(ctx.req.body))) as Handler
};

// AI Design Studio: clients, client notices, assignments, daily reports, issues (the database decides who may do what)
export const aiDesignStudioController = {
  context: (async ctx => ok(await svc(ctx).aiDesignStudio.context())) as Handler,
  people: (async ctx => ok(await svc(ctx).aiDesignStudio.people())) as Handler,
  overview: (async ctx => ok(await svc(ctx).aiDesignStudio.overview())) as Handler,
  clientCreate: (async ctx => ok(await svc(ctx).aiDesignStudio.clientCreate(ctx.req.body), 201)) as Handler,
  clientUpdate: (async ctx => ok(await svc(ctx).aiDesignStudio.clientUpdate(ctx.params.id, ctx.req.body))) as Handler,
  clients: (async ctx => ok(await svc(ctx).aiDesignStudio.clients(ctx.req.query))) as Handler,
  client: (async ctx => ok(await svc(ctx).aiDesignStudio.client(ctx.params.id))) as Handler,
  noticeCreate: (async ctx => ok(await svc(ctx).aiDesignStudio.noticeCreate(ctx.req.body), 201)) as Handler,
  notices: (async ctx => ok(await svc(ctx).aiDesignStudio.notices(ctx.req.query))) as Handler,
  noticeStatus: (async ctx => ok(await svc(ctx).aiDesignStudio.noticeStatus(ctx.params.id, ctx.req.body))) as Handler,
  assignmentCreate: (async ctx => ok(await svc(ctx).aiDesignStudio.assignmentCreate(ctx.req.body), 201)) as Handler,
  assignments: (async ctx => ok(await svc(ctx).aiDesignStudio.assignments(ctx.req.query))) as Handler,
  assignment: (async ctx => ok(await svc(ctx).aiDesignStudio.assignment(ctx.params.id))) as Handler,
  assignmentStatus: (async ctx => ok(await svc(ctx).aiDesignStudio.assignmentStatus(ctx.params.id, ctx.req.body))) as Handler,
  assignmentUpdate: (async ctx => ok(await svc(ctx).aiDesignStudio.assignmentUpdate(ctx.params.id, ctx.req.body))) as Handler,
  assignmentReassign: (async ctx => ok(await svc(ctx).aiDesignStudio.assignmentReassign(ctx.params.id, ctx.req.body))) as Handler,
  assignmentDelete: (async ctx => ok(await svc(ctx).aiDesignStudio.assignmentDelete(ctx.params.id))) as Handler,
  reportSubmit: (async ctx => ok(await svc(ctx).aiDesignStudio.reportSubmit(ctx.req.body), 201)) as Handler,
  reports: (async ctx => ok(await svc(ctx).aiDesignStudio.reports(ctx.req.query))) as Handler,
  report: (async ctx => ok(await svc(ctx).aiDesignStudio.report(ctx.params.id))) as Handler,
  reportReview: (async ctx => ok(await svc(ctx).aiDesignStudio.reportReview(ctx.params.id, ctx.req.body))) as Handler,
  issueCreate: (async ctx => ok(await svc(ctx).aiDesignStudio.issueCreate(ctx.req.body), 201)) as Handler,
  issues: (async ctx => ok(await svc(ctx).aiDesignStudio.issues(ctx.req.query))) as Handler,
  issue: (async ctx => ok(await svc(ctx).aiDesignStudio.issue(ctx.params.id))) as Handler,
  issueUpdate: (async ctx => ok(await svc(ctx).aiDesignStudio.issueUpdate(ctx.params.id, ctx.req.body))) as Handler,
  issueEscalate: (async ctx => ok(await svc(ctx).aiDesignStudio.issueEscalate(ctx.params.id, ctx.req.body))) as Handler
};

// ---- AI Studio ----
/** HR's reports to the Super Admin (20270719000100) */
export const hrMdReportsController = {
  access: (async ctx => ok(await svc(ctx).hrMdReports.access())) as Handler,
  list: (async ctx => ok(await svc(ctx).hrMdReports.list(ctx.req.query))) as Handler,
  beginUpload: (async ctx => ok(await svc(ctx).hrMdReports.beginUpload(ctx.req.body), 201)) as Handler,
  completeUpload: (async ctx => ok(await svc(ctx).hrMdReports.completeUpload(ctx.params.id))) as Handler,
  abortUpload: (async ctx => ok(await svc(ctx).hrMdReports.abortUpload(ctx.params.id))) as Handler,
  sendLink: (async ctx => ok(await svc(ctx).hrMdReports.sendLink(ctx.req.body), 201)) as Handler,
  update: (async ctx => ok(await svc(ctx).hrMdReports.update(ctx.params.id, ctx.req.body))) as Handler,
  beginReplace: (async ctx => ok(await svc(ctx).hrMdReports.beginReplace(ctx.params.id, ctx.req.body), 201)) as Handler,
  open: (async ctx => ok(await svc(ctx).hrMdReports.open(ctx.params.id, ctx.req.body))) as Handler
};

export const aiStudioController = {
  overview: (async ctx => ok(await svc(ctx).aiStudio.overview())) as Handler,
  home: (async ctx => ok(await svc(ctx).aiStudio.home())) as Handler,
  people: (async ctx => ok(await svc(ctx).aiStudio.people())) as Handler,
  assignLead: (async ctx => ok(await svc(ctx).aiStudio.assignLead(ctx.req.body))) as Handler,
  setLead: (async ctx => ok(await svc(ctx).aiStudio.setLead(ctx.params.id, ctx.req.body))) as Handler,
  projects: (async ctx => ok(await svc(ctx).aiStudio.projects())) as Handler,
  leaveList: (async ctx => ok(await svc(ctx).aiStudio.leaveList(ctx.req.query))) as Handler,
  deadlines: (async ctx => ok(await svc(ctx).aiStudio.deadlines())) as Handler,
  createProject: (async ctx => ok(await svc(ctx).aiStudio.createProject(ctx.req.body), 201)) as Handler,
  updateProject: (async ctx => ok(await svc(ctx).aiStudio.updateProject(ctx.params.id, ctx.req.body))) as Handler,
  assignProject: (async ctx => ok(await svc(ctx).aiStudio.assignProject(ctx.params.id, ctx.req.body))) as Handler,
  tasks: (async ctx => ok(await svc(ctx).aiStudio.tasks(ctx.req.query))) as Handler,
  task: (async ctx => ok(await svc(ctx).aiStudio.task(ctx.params.id))) as Handler,
  assignTask: (async ctx => ok(await svc(ctx).aiStudio.assignTask(ctx.req.body), 201)) as Handler,
  editTask: (async ctx => ok(await svc(ctx).aiStudio.editTask(ctx.params.id, ctx.req.body))) as Handler,
  // 20270414000200: the structured fields, a task by its ID, the project's code and details
  saveTaskDetails: (async ctx => ok(await svc(ctx).aiStudio.saveTaskDetails(ctx.params.id, ctx.req.body))) as Handler,
  resolveTask: (async ctx => ok(await svc(ctx).aiStudio.resolveTask(ctx.params.ref))) as Handler,
  saveProjectDetails: (async ctx => ok(await svc(ctx).aiStudio.saveProjectDetails(ctx.params.id, ctx.req.body))) as Handler,
  // 20270414000300: stages, reassigning, the rules per task type
  moveTask: (async ctx => ok(await svc(ctx).aiStudio.moveTask(ctx.params.id, ctx.req.body))) as Handler,
  cancelTask: (async ctx => ok(await svc(ctx).aiStudio.cancelTask(ctx.params.id, ctx.req.body))) as Handler,
  restoreTask: (async ctx => ok(await svc(ctx).aiStudio.restoreTask(ctx.params.id, ctx.req.body))) as Handler,
  reassignTask: (async ctx => ok(await svc(ctx).aiStudio.reassignTask(ctx.params.id, ctx.req.body))) as Handler,
  typeRules: (async ctx => ok(await svc(ctx).aiStudio.typeRules())) as Handler,
  saveTypeRule: (async ctx => ok(await svc(ctx).aiStudio.saveTypeRule(ctx.params.type, ctx.req.body))) as Handler,
  addTaskPerson: (async ctx => ok(await svc(ctx).aiStudio.addTaskPerson(ctx.params.id, ctx.req.body))) as Handler,
  removeTaskPerson: (async ctx => ok(await svc(ctx).aiStudio.removeTaskPerson(ctx.params.id, ctx.params.profileId, ctx.params.role))) as Handler,
  addChecklistItem: (async ctx => ok(await svc(ctx).aiStudio.addChecklistItem(ctx.params.id, ctx.req.body), 201)) as Handler,
  setChecklistItem: (async ctx => ok(await svc(ctx).aiStudio.setChecklistItem(ctx.params.itemId, ctx.req.body))) as Handler,
  removeChecklistItem: (async ctx => ok(await svc(ctx).aiStudio.removeChecklistItem(ctx.params.itemId))) as Handler,
  raiseBlocker: (async ctx => ok(await svc(ctx).aiStudio.raiseBlocker(ctx.params.id, ctx.req.body))) as Handler,
  resolveBlocker: (async ctx => ok(await svc(ctx).aiStudio.resolveBlocker(ctx.params.blockerId, ctx.req.body))) as Handler,
  addTaskNote: (async ctx => ok(await svc(ctx).aiStudio.addTaskNote(ctx.params.id, ctx.req.body))) as Handler,
  addHandover: (async ctx => ok(await svc(ctx).aiStudio.addHandover(ctx.params.id, ctx.req.body))) as Handler,
  tasksHelping: (async ctx => ok(await svc(ctx).aiStudio.tasksHelping())) as Handler,
  // 20270414000500: dependencies and subtasks
  linkTask: (async ctx => ok(await svc(ctx).aiStudio.linkTask(ctx.params.id, ctx.req.body), 201)) as Handler,
  unlinkTask: (async ctx => ok(await svc(ctx).aiStudio.unlinkTask(ctx.params.linkId))) as Handler,
  createSubtask: (async ctx => ok(await svc(ctx).aiStudio.createSubtask(ctx.params.id, ctx.req.body), 201)) as Handler,
  taskTickets: (async ctx => ok(await svc(ctx).aiStudio.taskTickets(ctx.params.id))) as Handler,
  setTaskParent: (async ctx => ok(await svc(ctx).aiStudio.setTaskParent(ctx.params.id, ctx.req.body))) as Handler,
  // 20270414000900: milestones and sprints
  plan: (async ctx => ok(await svc(ctx).aiStudio.plan(ctx.params.id))) as Handler,
  // 20270414001000: the project board
  board: (async ctx => ok(await svc(ctx).aiStudio.board(ctx.params.id, ctx.req.query))) as Handler,
  // 20270414001100: workload and capacity
  workload: (async ctx => ok(await svc(ctx).aiStudio.workload(ctx.req.query))) as Handler,
  saveWorkloadSettings: (async ctx => ok(await svc(ctx).aiStudio.saveWorkloadSettings(ctx.req.body))) as Handler,
  // 20270414001200: the backlog without an assignee
  addBacklog: (async ctx => { const r = await svc(ctx).aiStudio.addBacklog(ctx.params.id, ctx.req.body); return ok(r, r.duplicate ? 200 : 201); }) as Handler,
  assignBacklog: (async ctx => ok(await svc(ctx).aiStudio.assignBacklog(ctx.params.id, ctx.req.body))) as Handler,
  taskReviews: (async ctx => ok(await svc(ctx).aiStudio.taskReviews(ctx.params.id))) as Handler,
  submitReview: (async ctx => { const r = await svc(ctx).aiStudio.submitReview(ctx.params.id, ctx.req.body); return ok(r, r.duplicate ? 200 : 201); }) as Handler,
  decideReview: (async ctx => ok(await svc(ctx).aiStudio.decideReview(ctx.params.reviewId, ctx.req.body))) as Handler,
  // 20270414001600: the QA decision, the completion and the definition of done
  // 20270415001700: release records
  releases: (async ctx => ok(await svc(ctx).aiStudio.releases(ctx.params.id))) as Handler,
  createRelease: (async ctx => { const r = await svc(ctx).aiStudio.createRelease(ctx.req.body); return ok(r, r.duplicate ? 200 : 201); }) as Handler,
  updateRelease: (async ctx => ok(await svc(ctx).aiStudio.updateRelease(ctx.params.id, ctx.req.body))) as Handler,
  addReleaseItem: (async ctx => ok(await svc(ctx).aiStudio.addReleaseItem(ctx.params.id, ctx.req.body))) as Handler,
  removeReleaseItem: (async ctx => ok(await svc(ctx).aiStudio.removeReleaseItem(ctx.params.id, ctx.req.body))) as Handler,
  recordRelease: (async ctx => ok(await svc(ctx).aiStudio.recordRelease(ctx.params.id, ctx.req.body))) as Handler,
  taskSignoff: (async ctx => ok(await svc(ctx).aiStudio.taskSignoff(ctx.params.id))) as Handler,
  decideQa: (async ctx => { const r = await svc(ctx).aiStudio.decideQa(ctx.params.id, ctx.req.body); return ok(r, r.duplicate ? 200 : 201); }) as Handler,
  requestCompletion: (async ctx => { const r = await svc(ctx).aiStudio.requestCompletion(ctx.params.id, ctx.req.body); return ok(r, r.duplicate ? 200 : 201); }) as Handler,
  decideCompletion: (async ctx => ok(await svc(ctx).aiStudio.decideCompletion(ctx.params.reviewId, ctx.req.body))) as Handler,
  taskTests: (async ctx => ok(await svc(ctx).aiStudio.taskTests(ctx.params.id))) as Handler,
  addTestCase: (async ctx => { const r = await svc(ctx).aiStudio.addTestCase(ctx.params.id, ctx.req.body); return ok(r, r.duplicate ? 200 : 201); }) as Handler,
  updateTestCase: (async ctx => ok(await svc(ctx).aiStudio.updateTestCase(ctx.params.caseId, ctx.req.body))) as Handler,
  removeTestCase: (async ctx => ok(await svc(ctx).aiStudio.removeTestCase(ctx.params.caseId, ctx.req.body))) as Handler,
  testCasesFromTemplate: (async ctx => ok(await svc(ctx).aiStudio.testCasesFromTemplate(ctx.params.id, ctx.req.body))) as Handler,
  testCasesFromCriteria: (async ctx => ok(await svc(ctx).aiStudio.testCasesFromCriteria(ctx.params.id))) as Handler,
  recordTestRun: (async ctx => { const r = await svc(ctx).aiStudio.recordTestRun(ctx.params.id, ctx.req.body); return ok(r, r.duplicate ? 200 : 201); }) as Handler,
  testTemplates: (async ctx => ok(await svc(ctx).aiStudio.testTemplates())) as Handler,
  // 20270414001500: evidence files of a test result
  testEvidence: (async ctx => ok(await svc(ctx).aiStudioEvidence.list(ctx.params.id))) as Handler,
  beginEvidence: (async ctx => ok(await svc(ctx).aiStudioEvidence.beginUpload(ctx.params.runId, ctx.req.body), 201)) as Handler,
  completeEvidence: (async ctx => ok(await svc(ctx).aiStudioEvidence.completeUpload(ctx.params.fileId))) as Handler,
  abortEvidence: (async ctx => ok(await svc(ctx).aiStudioEvidence.abortUpload(ctx.params.fileId))) as Handler,
  evidenceUrl: (async ctx => ok(await svc(ctx).aiStudioEvidence.fileUrl(ctx.params.fileId, ctx.req.query))) as Handler,
  createTestTemplate: (async ctx => ok(await svc(ctx).aiStudio.createTestTemplate(ctx.req.body), 201)) as Handler,
  updateTestTemplate: (async ctx => ok(await svc(ctx).aiStudio.updateTestTemplate(ctx.params.templateId, ctx.req.body))) as Handler,
  createMilestone: (async ctx => ok(await svc(ctx).aiStudio.createMilestone(ctx.params.id, ctx.req.body), 201)) as Handler,
  updateMilestone: (async ctx => ok(await svc(ctx).aiStudio.updateMilestone(ctx.params.milestoneId, ctx.req.body))) as Handler,
  setMilestoneStatus: (async ctx => ok(await svc(ctx).aiStudio.setMilestoneStatus(ctx.params.milestoneId, ctx.req.body))) as Handler,
  createSprint: (async ctx => ok(await svc(ctx).aiStudio.createSprint(ctx.params.id, ctx.req.body), 201)) as Handler,
  updateSprint: (async ctx => ok(await svc(ctx).aiStudio.updateSprint(ctx.params.sprintId, ctx.req.body))) as Handler,
  startSprint: (async ctx => ok(await svc(ctx).aiStudio.startSprint(ctx.params.sprintId, ctx.req.body))) as Handler,
  closeSprint: (async ctx => ok(await svc(ctx).aiStudio.closeSprint(ctx.params.sprintId, ctx.req.body))) as Handler,
  taskPlan: (async ctx => ok(await svc(ctx).aiStudio.taskPlan(ctx.params.id))) as Handler,
  setTaskPlan: (async ctx => ok(await svc(ctx).aiStudio.setTaskPlan(ctx.params.id, ctx.req.body))) as Handler,
  deleteTask: (async ctx => ok(await svc(ctx).aiStudio.deleteTask(ctx.params.id))) as Handler,
  updateTask: (async ctx => ok(await svc(ctx).aiStudio.updateTask(ctx.params.id, ctx.req.body))) as Handler,
  reportContext: (async ctx => ok(await svc(ctx).aiStudio.reportContext())) as Handler,
  reports: (async ctx => ok(await svc(ctx).aiStudio.reports(ctx.req.query))) as Handler,
  report: (async ctx => ok(await svc(ctx).aiStudio.report(ctx.params.id))) as Handler,
  createReport: (async ctx => ok(await svc(ctx).aiStudio.createReport(ctx.req.body), 201)) as Handler,
  updateReport: (async ctx => ok(await svc(ctx).aiStudio.updateReport(ctx.params.id, ctx.req.body))) as Handler,
  deleteDraft: (async ctx => { await svc(ctx).aiStudio.deleteDraft(ctx.params.id); return ok(null); }) as Handler,
  reviewReport: (async ctx => ok(await svc(ctx).aiStudio.reviewReport(ctx.params.id, ctx.req.body))) as Handler,
  leadEditReport: (async ctx => ok(await svc(ctx).aiStudio.leadEditReport(ctx.params.id, ctx.req.body))) as Handler,
  hrAccess: (async ctx => ok(await svc(ctx).aiStudio.hrAccess())) as Handler,
  setHrViewer: (async ctx => ok(await svc(ctx).aiStudio.setHrViewer(ctx.req.body))) as Handler,
  hrPerformance: (async ctx => ok(await svc(ctx).aiStudio.hrPerformance(ctx.req.query))) as Handler,
  addHrReview: (async ctx => ok(await svc(ctx).aiStudio.addHrReview(ctx.params.id, ctx.req.body), 201)) as Handler,
  hrAssign: (async ctx => ok(await svc(ctx).aiStudio.hrAssign(ctx.req.body), 201)) as Handler,
  weeklyWeek: (async ctx => ok(await svc(ctx).aiStudio.weeklyWeek(ctx.req.query))) as Handler,
  weeklySave: (async ctx => ok(await svc(ctx).aiStudio.weeklySave(ctx.req.body))) as Handler,
  weeklyList: (async ctx => ok(await svc(ctx).aiStudio.weeklyList(ctx.req.query))) as Handler,
  weeklyOpen: (async ctx => ok(await svc(ctx).aiStudio.weeklyOpen(ctx.params.id))) as Handler,
  weeklyReview: (async ctx => ok(await svc(ctx).aiStudio.weeklyReview(ctx.params.id, ctx.req.body))) as Handler,
  assignees: (async ctx => ok(await svc(ctx).aiStudio.assignees(ctx.params.id))) as Handler,
  dailyReportOptions: (async ctx => ok(await svc(ctx).aiStudio.dailyReportOptions(ctx.req.query))) as Handler,
  dailyReportPreview: (async ctx => ok(await svc(ctx).aiStudio.dailyReportPreview(ctx.req.body))) as Handler,
  // 20270415002200: work summaries for a period
  workSummary: (async ctx => ok(await svc(ctx).aiStudio.workSummary(ctx.req.query))) as Handler,
  // 20270415002400 (D7): the draft scorecard
  scorecardPolicies: (async ctx => ok(await svc(ctx).aiStudio.scorecardPolicies())) as Handler,
  saveScorecardDraft: (async ctx => ok(await svc(ctx).aiStudio.saveScorecardDraft(ctx.req.body))) as Handler,
  scorecardPreview: (async ctx => ok(await svc(ctx).aiStudio.scorecardPreview(ctx.req.query))) as Handler,
  // 20270415002500 (D12): My Performance
  myPerformance: (async ctx => ok(await svc(ctx).aiStudio.myPerformance())) as Handler,
  answerPerformance: (async ctx => ok(await svc(ctx).aiStudio.answerPerformance(ctx.params.id, ctx.req.body))) as Handler,
  // 20270415002600: the Managing Director's command centre
  commandCentre: (async ctx => ok(await svc(ctx).aiStudio.commandCentre())) as Handler,
  attention: (async ctx => ok(await svc(ctx).aiStudio.attention(ctx.req.query))) as Handler,
  // 20270415002900 (10b): knowledge base and learnings
  kbList: (async ctx => ok(await svc(ctx).aiStudio.kbList(ctx.req.query))) as Handler,
  kbAdd: (async ctx => ok(await svc(ctx).aiStudio.kbAdd(ctx.req.body))) as Handler,
  kbChange: (async ctx => ok(await svc(ctx).aiStudio.kbChange(ctx.params.id, ctx.req.body))) as Handler,
  kbArchive: (async ctx => ok(await svc(ctx).aiStudio.kbArchive(ctx.params.id))) as Handler,
  learnings: (async ctx => ok(await svc(ctx).aiStudio.learnings(ctx.req.query))) as Handler,
  learning: (async ctx => ok(await svc(ctx).aiStudio.learning(ctx.params.id))) as Handler,
  learningAdd: (async ctx => ok(await svc(ctx).aiStudio.learningAdd(ctx.req.body))) as Handler,
  learningChange: (async ctx => ok(await svc(ctx).aiStudio.learningChange(ctx.params.id, ctx.req.body))) as Handler,
  learningArchive: (async ctx => ok(await svc(ctx).aiStudio.learningArchive(ctx.params.id))) as Handler,
  projectView: (async ctx => ok(await svc(ctx).aiStudio.projectView(ctx.params.id))) as Handler,
  personView: (async ctx => ok(await svc(ctx).aiStudio.personView(ctx.params.id))) as Handler,
  createDailyReport: (async ctx => ok(await svc(ctx).aiStudio.createDailyReport(ctx.req.body), 201)) as Handler,
  updateDailyReport: (async ctx => ok(await svc(ctx).aiStudio.updateDailyReport(ctx.params.id, ctx.req.body))) as Handler,
  taskReports: (async ctx => ok(await svc(ctx).aiStudio.taskReports(ctx.params.id))) as Handler
};

// Support allocation (20270501000500): the Super Admin's Sales-to-Support mapping (the database checks the role)
export const supportAllocationController = {
  overview: (async ctx => ok(await svc(ctx).supportAllocation.overview())) as Handler,
  preview: (async ctx => ok(await svc(ctx).supportAllocation.preview(ctx.req.body))) as Handler,
  save: (async ctx => ok(await svc(ctx).supportAllocation.save(ctx.req.body))) as Handler
};

/** Employee transfer between departments (Super Admin; docs/EMPLOYEE_TRANSFER.md) */
export const employeeTransferController = {
  employees: (async ctx => ok(await svc(ctx).employeeTransfer.employees(ctx.actor, ctx.req.query))) as Handler,
  destinations: (async ctx => ok(await svc(ctx).employeeTransfer.destinations(ctx.actor))) as Handler,
  history: (async ctx => ok(await svc(ctx).employeeTransfer.history(ctx.actor, ctx.req.query))) as Handler,
  impact: (async ctx => ok(await svc(ctx).employeeTransfer.impact(ctx.actor, ctx.params.id))) as Handler,
  preview: (async ctx => ok(await svc(ctx).employeeTransfer.preview(ctx.actor, ctx.req.body))) as Handler,
  create: (async ctx => ok(await svc(ctx).employeeTransfer.create(ctx.actor, ctx.req.body))) as Handler,
  cancel: (async ctx => ok(await svc(ctx).employeeTransfer.cancel(ctx.actor, ctx.params.id, ctx.req.body))) as Handler,
  reassignImpact: (async ctx => ok(await svc(ctx).employeeTransfer.reassignImpact(ctx.actor, ctx.params.id))) as Handler,
  reassignWork: (async ctx => ok(await svc(ctx).employeeTransfer.reassignWork(ctx.actor, ctx.params.id, ctx.req.body))) as Handler
};

// Contact history of a lead (20270707000100)
export const leadInteractionController = {
  get: (async ctx => ok(await svc(ctx).leadInteractions.get(ctx.params.id))) as Handler,
  add: (async ctx => ok(await svc(ctx).leadInteractions.add(ctx.params.id, ctx.req.body), 201)) as Handler
};

// Follow-ups of a lead (20270711000100)
export const leadFollowUpController = {
  get: (async ctx => ok(await svc(ctx).leadFollowUps.get(ctx.params.id))) as Handler,
  add: (async ctx => ok(await svc(ctx).leadFollowUps.add(ctx.params.id, ctx.req.body), 201)) as Handler,
  update: (async ctx => ok(await svc(ctx).leadFollowUps.update(ctx.params.id, ctx.params.followUpId, ctx.req.body))) as Handler,
  close: (async ctx => ok(await svc(ctx).leadFollowUps.close(ctx.params.id, ctx.params.followUpId, ctx.req.body))) as Handler,
  cancel: (async ctx => ok(await svc(ctx).leadFollowUps.cancel(ctx.params.id, ctx.params.followUpId, ctx.req.body))) as Handler,
  list: (async ctx => ok(await svc(ctx).leadFollowUps.list(ctx.req.query))) as Handler
};

// Price versions of a lead (20270708000100)
export const leadPricingController = {
  prices: (async ctx => ok(await svc(ctx).leadPricing.prices(ctx.params.id))) as Handler,
  preview: (async ctx => ok(await svc(ctx).leadPricing.preview(ctx.params.id, ctx.req.body))) as Handler,
  savePrice: (async ctx => ok(await svc(ctx).leadPricing.savePrice(ctx.params.id, ctx.req.body), 201)) as Handler
};

/** Amuwa Design Studio's stored invoices (20270722000100). */
export const designInvoicesController = {
  list: (async ctx => ok(await svc(ctx).designInvoices.list(ctx.req.query))) as Handler,
  beginUpload: (async ctx => ok(await svc(ctx).designInvoices.beginUpload(ctx.req.body), 201)) as Handler,
  completeUpload: (async ctx => ok(await svc(ctx).designInvoices.completeUpload(ctx.params.id))) as Handler,
  abortUpload: (async ctx => ok(await svc(ctx).designInvoices.abortUpload(ctx.params.id))) as Handler,
  open: (async ctx => ok(await svc(ctx).designInvoices.open(ctx.params.id, ctx.req.query))) as Handler,
  remove: (async ctx => ok(await svc(ctx).designInvoices.remove(ctx.params.id))) as Handler
};
