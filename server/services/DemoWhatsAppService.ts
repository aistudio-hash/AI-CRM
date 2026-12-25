import type { DemoMessageStatus, DemoWhatsAppSettings } from '../../shared/contracts.js';
import { demoWhatsAppSettingsSchema, uuidSchema } from '../../shared/validation.js';
import { demoWhatsAppDelivery, demoWhatsAppQuietly } from '../demos/whatsapp.js';
import { demoEventsQuietly, demoScheduledWebhookUrl } from '../demos/scheduledEvent.js';
import { parse } from '../http/validate.js';
import type { DemoWhatsAppRepository } from '../repositories/DemoWhatsAppRepository.js';

/**
 * Demo WhatsApp: its settings (Super Admin, Sales Department Head), a demo's message status and "Send again" (the presenting BA or their
 * manager). The database decides who may do what; this layer validates the input, adds what the server does with a message right now, and
 * sends a re-queued message at once.
 */
export class DemoWhatsAppService {
  constructor(private readonly repo: DemoWhatsAppRepository) {}

  async settings(): Promise<DemoWhatsAppSettings> {
    return { ...(await this.repo.settings()), delivery: demoWhatsAppDelivery() };
  }

  async saveSettings(body: unknown): Promise<DemoWhatsAppSettings> {
    const b = parse(demoWhatsAppSettingsSchema, body);
    const t = (x: typeof b.booked) => ({ templateName: x.templateName || null, templateLanguage: x.templateLanguage || 'en', templateApproved: x.templateApproved });
    const saved = await this.repo.saveSettings({ enabled: b.enabled, booked: t(b.booked), rescheduled: t(b.rescheduled), cancelled: t(b.cancelled) });
    return { ...saved, delivery: demoWhatsAppDelivery() };
  }

  /** With the DEMO_SCHEDULED event's state while its webhook is set up (absent before migration 20270625000100, or when nothing was queued). */
  async forDemo(demoId: string): Promise<DemoMessageStatus> {
    const id = parse(uuidSchema, demoId);
    const [s, bookingEvent] = await Promise.all([this.repo.forDemo(id), demoScheduledWebhookUrl() ? this.repo.bookingEvent(id).catch(() => null) : null]);
    if (!bookingEvent) return s;
    // the CRM's own confirmation that stood down for the event is not a second, "skipped" message to show
    return { ...s, whatsapp: s.whatsapp?.detail?.startsWith('AUTOMATION: ') ? null : s.whatsapp, bookingEvent };
  }

  async retryBookingEvent(demoId: string): Promise<DemoMessageStatus> {
    const id = parse(uuidSchema, demoId);
    await this.repo.retryBookingEvent(id);
    await demoEventsQuietly();
    return this.forDemo(id);
  }

  async retry(demoId: string): Promise<DemoMessageStatus> {
    const id = parse(uuidSchema, demoId);
    const r = await this.repo.retry(id);
    if (!r.replayed) await demoWhatsAppQuietly();
    return this.forDemo(id);
  }
}
