import type { LeadInteractions } from '../../shared/leadInteraction.js';
import { leadInteractionSchema } from '../../shared/leadInteraction.js';
import { uuidSchema } from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import type { LeadInteractionRepository } from '../repositories/LeadInteractionRepository.js';

/**
 * Contact history of a lead (migration 20270620000100). This layer validates the shape; the database decides who may log a contact for which lead,
 * writes the timeline entry, moves a NEW lead to CONTACTED after a connected contact and sets the next follow-up.
 */
export class LeadInteractionService {
  constructor(private readonly repo: LeadInteractionRepository) {}
  get(leadId: string): Promise<LeadInteractions> {
    return this.repo.get(parse(uuidSchema, leadId));
  }
  async add(leadId: string, body: unknown): Promise<LeadInteractions> {
    const id = parse(uuidSchema, leadId);
    await this.repo.add(id, parse(leadInteractionSchema, body));
    return this.repo.get(id);
  }
}
