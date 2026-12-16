import type { HrDailyReportsPage } from '../../shared/contracts.js';
import { hrDailyReportsQuerySchema } from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import type { HrDailyReportRepository } from '../repositories/HrDailyReportRepository.js';

/** HR > Daily Reports: the validated filters go to the database function, which returns only what HR may read. */
export class HrDailyReportService {
  constructor(private readonly repo: HrDailyReportRepository) {}
  async list(query: unknown): Promise<HrDailyReportsPage> { return this.repo.list(parse(hrDailyReportsQuerySchema, query)); }
}
