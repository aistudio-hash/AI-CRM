import type { SupportMappingOverview, SupportMappingPreview, SupportMappingSaved } from '../../shared/contracts.js';
import { supportMappingPreviewSchema, supportMappingSaveSchema } from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import type { SupportAllocationRepository } from '../repositories/SupportAllocationRepository.js';

/**
 * The Super Admin's Sales-to-Support mapping (docs/SUPPORT_ALLOCATION.md). The database decides who may read or change it and checks every rule
 * (start date, reason, departments, history); this layer validates the input and returns the refreshed overview after a save.
 */
export class SupportAllocationService {
  constructor(private readonly repo: SupportAllocationRepository) {}

  overview(): Promise<SupportMappingOverview> {
    return this.repo.overview();
  }

  preview(body: unknown): Promise<SupportMappingPreview> {
    const b = parse(supportMappingPreviewSchema, body);
    return this.repo.preview(b.salesDepartmentId, b.supportDepartmentId, b.effectiveFrom ?? null);
  }

  async save(body: unknown): Promise<SupportMappingSaved> {
    const b = parse(supportMappingSaveSchema, body);
    const r = await this.repo.save(b.salesDepartmentId, b.supportDepartmentId, b.reason, b.effectiveFrom ?? null);
    return { unchanged: r.unchanged, cancelledPending: r.cancelled_pending ?? 0, overview: await this.repo.overview() };
  }
}
