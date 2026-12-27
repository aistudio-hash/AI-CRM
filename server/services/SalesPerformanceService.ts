import type {
  SalesPerformanceCorrectionPreview, SalesPerformanceHistory, SalesPerformanceOverview, SalesPerformanceReport, SalesPerformanceSettings, SalesPerformanceStoredReport,
  SalesPerformanceTargetsInForce
} from '../../shared/contracts.js';
import {
  salesPerformanceCorrectionSchema, salesPerformanceHistoryQuerySchema, salesPerformanceMineQuerySchema, salesPerformanceOverviewQuerySchema, salesPerformancePolicySchema,
  salesPerformanceSettingsQuerySchema, salesPerformanceTargetSchema, uuidSchema
} from '../../shared/validation.js';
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
  // the managers' screen
  overview(query: unknown): Promise<SalesPerformanceOverview> {
    return this.repo.overview(parse(salesPerformanceOverviewQuerySchema, query ?? {}));
  }
  targets(): Promise<SalesPerformanceTargetsInForce> {
    return this.repo.targets();
  }
  person(id: string, query: unknown): Promise<SalesPerformanceReport> {
    return this.repo.person(parse(uuidSchema, id), parse(salesPerformanceMineQuerySchema, query ?? {}));
  }
  personHistory(id: string, query: unknown): Promise<SalesPerformanceHistory> {
    return this.repo.personHistory(parse(uuidSchema, id), parse(salesPerformanceHistoryQuerySchema, query ?? {}));
  }
  report(id: string): Promise<SalesPerformanceStoredReport> {
    return this.repo.report(parse(uuidSchema, id));
  }
  correct(id: string, body: unknown): Promise<SalesPerformanceStoredReport | SalesPerformanceCorrectionPreview> {
    const v = parse(salesPerformanceCorrectionSchema, body);
    return this.repo.correct(parse(uuidSchema, id), v.reason ?? null, v.preview);
  }
}
