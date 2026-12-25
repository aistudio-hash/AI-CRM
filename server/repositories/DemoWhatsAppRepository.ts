import type { SupabaseClient } from '@supabase/supabase-js';
import type { DemoBookingEvent, DemoMessageStatus, DemoWhatsAppMessage, DemoWhatsAppSettings } from '../../shared/contracts.js';
import { unwrap } from './base.js';

/** The demo WhatsApp functions of the database, called with the signed-in user's own login (the database decides who may do what). */
export class DemoWhatsAppRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    return unwrap(await this.db.rpc(fn, args)) as T;
  }

  settings() { return this.rpc<DemoWhatsAppSettings>('demo_whatsapp_settings_get'); }
  saveSettings(p: Record<string, unknown>) { return this.rpc<DemoWhatsAppSettings>('demo_whatsapp_settings_save', { p }); }
  forDemo(demoId: string) { return this.rpc<DemoMessageStatus>('demo_whatsapp_for_demo', { p_demo: demoId }); }
  retry(demoId: string) {
    return this.rpc<{ requested: boolean; replayed: boolean; whatsapp: DemoWhatsAppMessage }>('demo_whatsapp_retry', { p_demo: demoId });
  }
  bookingEvent(demoId: string) { return this.rpc<DemoBookingEvent | null>('demo_event_for_demo', { p_demo: demoId }); }
  retryBookingEvent(demoId: string) { return this.rpc<DemoBookingEvent>('demo_event_retry', { p_demo: demoId }); }
}
