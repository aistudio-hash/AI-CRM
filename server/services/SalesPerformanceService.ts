import type { SalesPerformanceHistory, SalesPerformanceReport, SalesPerformanceSettings } from '../../shared/contracts.js';
import { salesPerformanceHistoryQuerySchema, salesPerformanceMineQuerySchema, salesPerformancePolicySchema, salesPerformanceSettingsQuerySchema, salesPerformanceTargetSchema, uuidSchema } from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import { SalesPerformanceRepository } from '../repositories/SalesPerformanceRepository.js';

/** The Sales performance score: the Managing Director's settings, and everybody's own report. The service validates the shape; the database checks the caller and the rules. */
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
  mine(query: unknown): Promise<SalesPerformanceReport> {
    return this.repo.mine(parse(salesPerformanceMineQuerySchema, query ?? {}));
  }
  myHistory(query: unknown): Promise<SalesPerformanceHistory | null> {
    return this.repo.myHistory(parse(salesPerformanceHistoryQuerySchema, query ?? {}));
  }
}
