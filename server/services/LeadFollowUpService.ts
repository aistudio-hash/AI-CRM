import type { FollowUpList, LeadFollowUps } from '../../shared/leadFollowUps.js';
import { followUpCancelSchema, followUpCloseSchema, followUpCreateSchema, followUpListQuerySchema, followUpUpdateSchema } from '../../shared/leadFollowUps.js';
import { uuidSchema } from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import type { LeadFollowUpRepository } from '../repositories/LeadFollowUpRepository.js';

/**
 * The follow-ups of a lead (migration 20270711000100). This layer validates the shape; the database decides who may plan or close one, keeps the lead's
 * next follow-up date in step and writes the contact history. Every change answers with the lead's list as it is now.
 */
export class LeadFollowUpService {
  constructor(private readonly repo: LeadFollowUpRepository) {}
  get(leadId: string): Promise<LeadFollowUps> {
    return this.repo.get(parse(uuidSchema, leadId));
  }
  async add(leadId: string, body: unknown): Promise<LeadFollowUps> {
    const lead = parse(uuidSchema, leadId);
    await this.repo.save(lead, null, parse(followUpCreateSchema, body));
    return this.repo.get(lead);
  }
  async update(leadId: string, id: string, body: unknown): Promise<LeadFollowUps> {
    const lead = parse(uuidSchema, leadId);
    await this.repo.save(lead, parse(uuidSchema, id), parse(followUpUpdateSchema, body));
    return this.repo.get(lead);
  }
  async close(leadId: string, id: string, body: unknown): Promise<LeadFollowUps> {
    const lead = parse(uuidSchema, leadId);
    await this.repo.close(lead, parse(uuidSchema, id), parse(followUpCloseSchema, body));
    return this.repo.get(lead);
  }
  async cancel(leadId: string, id: string, body: unknown): Promise<LeadFollowUps> {
    const lead = parse(uuidSchema, leadId);
    await this.repo.cancel(lead, parse(uuidSchema, id), parse(followUpCancelSchema, body ?? {}).reason || null);
    return this.repo.get(lead);
  }
  list(query: unknown): Promise<FollowUpList> {
    const { page, pageSize, ...filters } = parse(followUpListQuerySchema, query ?? {});
    return this.repo.list(filters, page, pageSize);
  }
}
