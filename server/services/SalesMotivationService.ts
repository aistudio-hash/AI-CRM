import type { Paginated, SalesMotivationMe, SalesMotivationNotice, SalesMotivationPointRow } from '../../shared/contracts.js';
import { salesMotivationNoticesQuerySchema, salesMotivationPointsQuerySchema, uuidSchema } from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import { SalesMotivationRepository } from '../repositories/SalesMotivationRepository.js';

/** The employee's Notification Center for Sales Motivation. No id of a person is accepted anywhere: the database answers for the signed-in person only. */
export class SalesMotivationService {
  constructor(private readonly repo: SalesMotivationRepository) {}

  me(): Promise<SalesMotivationMe> {
    return this.repo.me();
  }

  notices(query: unknown): Promise<Paginated<SalesMotivationNotice>> {
    const { filter, page, pageSize } = parse(salesMotivationNoticesQuerySchema, query ?? {});
    return this.repo.notices(filter, page, pageSize);
  }

  async markRead(id: string): Promise<{ updated: number }> {
    return { updated: await this.repo.markRead(parse(uuidSchema, id)) };
  }

  async markAllRead(): Promise<{ updated: number }> {
    return { updated: await this.repo.markRead(null) };
  }

  points(query: unknown): Promise<Paginated<SalesMotivationPointRow>> {
    const { page, pageSize } = parse(salesMotivationPointsQuerySchema, query ?? {});
    return this.repo.points(page, pageSize);
  }
}
