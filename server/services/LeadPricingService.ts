import type { LeadPitches, LeadPricePreview, LeadPriceVersions } from '../../shared/leadPricing.js';
import { leadPitchSchema, leadPriceSchema } from '../../shared/leadPricing.js';
import { uuidSchema } from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import type { LeadPricingRepository } from '../repositories/LeadPricingRepository.js';

/**
 * Pitch records and price versions of a lead (migration 20270621000100). This layer validates the shape; the database decides who may record or price,
 * works every number out from the catalogue and refuses what is not allowed.
 */
export class LeadPricingService {
  constructor(private readonly repo: LeadPricingRepository) {}
  pitches(leadId: string): Promise<LeadPitches> {
    return this.repo.pitches(parse(uuidSchema, leadId));
  }
  async addPitch(leadId: string, body: unknown): Promise<LeadPitches> {
    const id = parse(uuidSchema, leadId);
    await this.repo.addPitch(id, parse(leadPitchSchema, body));
    return this.repo.pitches(id);
  }
  prices(leadId: string): Promise<LeadPriceVersions> {
    return this.repo.prices(parse(uuidSchema, leadId));
  }
  preview(leadId: string, body: unknown): Promise<LeadPricePreview> {
    return this.repo.preview(parse(uuidSchema, leadId), parse(leadPriceSchema, body));
  }
  async savePrice(leadId: string, body: unknown): Promise<LeadPriceVersions> {
    const id = parse(uuidSchema, leadId);
    await this.repo.savePrice(id, parse(leadPriceSchema, body));
    return this.repo.prices(id);
  }
}
