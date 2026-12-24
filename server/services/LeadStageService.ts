import type { LeadStageInfo } from '../../shared/leadStage.js';
import { leadStageIdSchema, leadStageSetSchema } from '../../shared/leadStage.js';
import { parse } from '../http/validate.js';
import type { LeadStageRepository } from '../repositories/LeadStageRepository.js';

/**
 * The 11-stage Sales pipeline (migration 20270617000100). This layer validates the shape; the database decides who may move which lead,
 * refuses WON by hand, requires a reason for LOST, keeps lifecycle / lead status in step and writes the history.
 */
export class LeadStageService {
  constructor(private readonly repo: LeadStageRepository) {}
  get(leadId: string): Promise<LeadStageInfo> {
    return this.repo.get(parse(leadStageIdSchema, leadId));
  }
  async set(leadId: string, body: unknown): Promise<LeadStageInfo> {
    const id = parse(leadStageIdSchema, leadId);
    const input = parse(leadStageSetSchema, body);
    await this.repo.set(id, input.stage, input.reason ? input.reason : null);
    return this.repo.get(id);
  }
}
