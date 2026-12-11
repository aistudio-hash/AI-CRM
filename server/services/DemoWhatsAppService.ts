import type { DemoMessageStatus, DemoWhatsAppSettings } from '../../shared/contracts.js';
import { demoWhatsAppSettingsSchema, uuidSchema } from '../../shared/validation.js';
import { demoWhatsAppDelivery, demoWhatsAppQuietly } from '../demos/whatsapp.js';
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

  forDemo(demoId: string): Promise<DemoMessageStatus> {
    return this.repo.forDemo(parse(uuidSchema, demoId));
  }

  async retry(demoId: string): Promise<DemoMessageStatus> {
    const id = parse(uuidSchema, demoId);
    const r = await this.repo.retry(id);
    if (!r.replayed) await demoWhatsAppQuietly();
    return this.repo.forDemo(id);
  }
}
