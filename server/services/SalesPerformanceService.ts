import type { SalesPerformanceSettings } from '../../shared/contracts.js';
import { salesPerformancePolicySchema, salesPerformanceSettingsQuerySchema, salesPerformanceTargetSchema, uuidSchema } from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import { SalesPerformanceRepository } from '../repositories/SalesPerformanceRepository.js';

/** The Managing Director's settings of the Sales performance score. The service validates the shape; the database checks the caller and the rules. */
export class SalesPerformanceService {
  constructor(private readonly repo: SalesPerformanceRepository) {}

  settings(query: unknown): Promise<SalesPerformanceSettings> {
    return this.repo.settings(parse(salesPerformanceSettingsQuerySchema, query ?? {}).history === 'true');
  }
  setPolicy(body: unknown): Promise<SalesPerformanceSettings> {
    return this.repo.setPolicy(parse(salesPerformancePolicySchema, body));
  }
  setTarget(body: unknown): Promise<SalesPerformanceSettings> {
    return this.repo.setTarget(parse(salesPerformanceTargetSchema, body));
  }
  endTarget(id: string): Promise<SalesPerformanceSettings> {
    return this.repo.endTarget(parse(uuidSchema, id));
  }
}
