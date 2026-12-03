import type { PreviousReportDetail, PreviousReportPage } from '../../shared/contracts.js';
import { previousReportEditSchema, previousReportsQuerySchema, uuidSchema } from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import type { PreviousReportRepository, PreviousReportSourceKey } from '../repositories/PreviousReportRepository.js';

/**
 * Previous Reports: list, preview, edit and resubmit one's own daily reports. This layer validates with the same schemas the screens use;
 * the database decides whose report it is and sends the edited report for approval again.
 */
export class PreviousReportService {
  constructor(private readonly repo: PreviousReportRepository) {}

  list(source: PreviousReportSourceKey, query: unknown): Promise<PreviousReportPage> { return this.repo.list(source, parse(previousReportsQuerySchema, query ?? {})); }
  get(source: PreviousReportSourceKey, id: string): Promise<PreviousReportDetail> { return this.repo.get(source, parse(uuidSchema, id)); }
  editResubmit(source: PreviousReportSourceKey, id: string, body: unknown): Promise<PreviousReportDetail> {
    return this.repo.editResubmit(source, parse(uuidSchema, id), parse(previousReportEditSchema, body));
  }
}
