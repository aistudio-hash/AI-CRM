import type {
  SalesDemoTargets,
  SalesMotivationBoard,
  SalesMotivationDeliveries,
  SalesMotivationOverview,
  SalesMotivationPersonPoints,
  SalesMotivationRule,
  SalesMotivationSettings,
  SalesMotivationTarget
} from '../../shared/contracts.js';
import {
  salesDemoTargetSchema,
  salesMotivationBoardQuerySchema,
  salesMotivationDeliveriesQuerySchema,
  salesMotivationOverviewQuerySchema,
  salesMotivationPersonPointsQuerySchema,
  salesMotivationRuleCodeSchema,
  salesMotivationRuleSchema,
  salesMotivationSettingsSchema,
  salesMotivationTargetEndSchema,
  salesMotivationTargetSchema,
  uuidSchema
} from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import { SalesMotivationAdminRepository } from '../repositories/SalesMotivationAdminRepository.js';

/**
 * The settings (Managing Director only, checked by the database) and the leaderboard (Managing Director, Department Head, Team Lead: the database
 * answers by the caller's scope). The service only validates the shape; it never decides who may see whom.
 */
export class SalesMotivationAdminService {
  constructor(private readonly repo: SalesMotivationAdminRepository) {}

  settings(): Promise<SalesMotivationSettings> {
    return this.repo.settings();
  }
  updateSettings(body: unknown): Promise<SalesMotivationSettings> {
    return this.repo.updateSettings(parse(salesMotivationSettingsSchema, body));
  }
  targets(query: unknown): Promise<SalesMotivationTarget[]> {
    const q = (query ?? {}) as { history?: string };
    return this.repo.targets(q.history === 'true');
  }
  setTarget(body: unknown): Promise<SalesMotivationTarget> {
    const b = parse(salesMotivationTargetSchema, body);
    return this.repo.setTarget(b.salesRole, b.metric, b.dailyValue ?? null, b.monthlyValue ?? null);
  }
  async endTarget(body: unknown): Promise<{ ended: true }> {
    const b = parse(salesMotivationTargetEndSchema, body);
    await this.repo.endTarget(b.salesRole, b.metric);
    return { ended: true };
  }
  // stage 7: the demo targets of Business Associates (whoever sets the call targets; the database checks the caller and the scope)
  demoTargets(): Promise<SalesDemoTargets> {
    return this.repo.demoTargets();
  }
  setDemoTarget(body: unknown): Promise<SalesDemoTargets> {
    return this.repo.setDemoTarget(parse(salesDemoTargetSchema, body));
  }
  endDemoTarget(id: string): Promise<SalesDemoTargets> {
    return this.repo.endDemoTarget(parse(uuidSchema, id));
  }
  rules(): Promise<SalesMotivationRule[]> {
    return this.repo.rules();
  }
  setRule(code: string, body: unknown): Promise<SalesMotivationRule> {
    return this.repo.setRule(parse(salesMotivationRuleCodeSchema, code), parse(salesMotivationRuleSchema, body));
  }

  leaderboard(query: unknown): Promise<SalesMotivationBoard> {
    return this.repo.leaderboard(parse(salesMotivationBoardQuerySchema, query ?? {}));
  }
  overview(query: unknown): Promise<SalesMotivationOverview> {
    return this.repo.overview(parse(salesMotivationOverviewQuerySchema, query ?? {}));
  }
  personPoints(id: string, query: unknown): Promise<SalesMotivationPersonPoints> {
    const q = parse(salesMotivationPersonPointsQuerySchema, query ?? {});
    return this.repo.personPoints(parse(uuidSchema, id), q.page, q.pageSize);
  }
  deliveries(query: unknown): Promise<SalesMotivationDeliveries> {
    return this.repo.deliveries(parse(salesMotivationDeliveriesQuerySchema, query ?? {}));
  }
}
