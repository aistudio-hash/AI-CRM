import type { SupabaseClient } from '@supabase/supabase-js';
import {
  salesAutomationAuditQuerySchema, salesAutomationIntegrationCreateSchema, salesAutomationIntegrationIdSchema, salesAutomationIntegrationUpdateSchema,
  salesAutomationLeadUploadToggleSchema
} from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import { unwrap } from '../repositories/base.js';
import { newSalesAutomationKey } from '../salesAutomation/key.js';

/**
 * The Managing Director's side of the Sales Automation API (docs/SALES_AUTOMATION_API.md): who may read which Sales departments.
 * Runs AS THE SIGNED-IN PERSON; the database functions refuse everybody but the Managing Director. The key is made here, returned once and
 * never stored (only its hash is).
 */
export class SalesAutomationService {
  constructor(private readonly db: SupabaseClient) {}

  async list() {
    return unwrap(await this.db.rpc('sales_automation_integrations_list'));
  }

  async create(input: unknown) {
    const v = parse(salesAutomationIntegrationCreateSchema, input);
    const k = newSalesAutomationKey();
    const integration = unwrap(await this.db.rpc('sales_automation_integration_create', {
      p_name: v.name, p_key_hash: k.hash, p_key_hint: k.hint, p_departments: v.departmentIds,
      p_rate_limit: v.rateLimitPerMinute, p_share_email: v.shareEmployeeEmail, p_expires_at: v.expiresAt ?? null
    }));
    return { integration, key: k.key };
  }

  async update(params: unknown, input: unknown) {
    const { id } = parse(salesAutomationIntegrationIdSchema, params);
    const v = parse(salesAutomationIntegrationUpdateSchema, input);
    return unwrap(await this.db.rpc('sales_automation_integration_update', {
      p_id: id, p_name: v.name ?? null, p_status: v.status ?? null, p_departments: v.departmentIds ?? null, p_rate_limit: v.rateLimitPerMinute ?? null,
      p_share_email: v.shareEmployeeEmail ?? null, p_expires_at: v.expiresAt ?? null, p_clear_expiry: v.expiresAt === null
    }));
  }

  /** A new key; the old one stops working at once. */
  async rotateKey(params: unknown) {
    const { id } = parse(salesAutomationIntegrationIdSchema, params);
    const k = newSalesAutomationKey();
    const integration = unwrap(await this.db.rpc('sales_automation_integration_rotate_key', { p_id: id, p_key_hash: k.hash, p_key_hint: k.hint }));
    return { integration, key: k.key };
  }

  /** Lead upload (POST /sales-automation/leads/bulk) is off for every key until the Managing Director switches it on for that key. */
  async setLeadUpload(params: unknown, input: unknown) {
    const { id } = parse(salesAutomationIntegrationIdSchema, params);
    const { allow } = parse(salesAutomationLeadUploadToggleSchema, input);
    return unwrap(await this.db.rpc('sales_automation_integration_set_lead_upload', { p_id: id, p_allow: allow }));
  }

  async audit(params: unknown, query: unknown) {
    const { id } = parse(salesAutomationIntegrationIdSchema, params);
    const { limit } = parse(salesAutomationAuditQuerySchema, query);
    return unwrap(await this.db.rpc('sales_automation_integration_audit', { p_id: id, p_limit: limit }));
  }
}
