import { openChat } from '../chat/chatEvents';
import { openLead } from '../leads/openLeadEvents';
import { openFromNotification } from '../issues/issueEvents';
import { openSalesReport, type SalesReportPeriod } from '../sales-performance/salesReportEvents';

/**
 * Opens the screen a notification is about: a client chat, an @mention in a chat, or (through the same routing every dashboard already listens to) a meeting, a task,
 * a work update, a report, an attendance reminder, an issue... Returns true when something was opened, so the caller can close its panel.
 * Used by the bell and by the Notification Center, so both go to the same place.
 */
export interface OpenableNotification { type: string; entityType: string | null; entityId: string | null; messageId?: string | null; salesReport?: SalesReportPeriod | null }

export function openNotificationTarget(n: OpenableNotification): boolean {
  if (n.entityType === 'chat_mention' && n.entityId) {
    openChat({ tab: 'messages', conversationId: n.entityId, messageId: n.messageId ?? undefined });
    return true;
  }
  if (n.entityType === 'chat' && n.entityId) {
    openChat({ clientConversationId: n.entityId });
    return true;
  }
  // (20270704000100) the weekly or monthly Sales performance report sent to HR: that week or month on HR's Sales performance page
  if (n.entityType === 'sales_performance_report') {
    openSalesReport(n.salesReport ?? null);
    return true;
  }
  // (20270713000100) a follow-up that is due: the lead itself
  if (n.type === 'LEAD_FOLLOW_UP_DUE' && n.entityType === 'customer' && n.entityId) {
    openLead(n.entityId);
    return true;
  }
  return openFromNotification(n);
}
