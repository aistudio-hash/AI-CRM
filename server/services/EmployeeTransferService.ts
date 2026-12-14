import type {
  EmployeeTransferDestinations,
  EmployeeTransferHistoryList,
  EmployeeTransferImpact,
  EmployeeTransferList,
  EmployeeTransferPlan,
  EmployeeTransferResult
} from '../../shared/contracts.js';
import {
  employeeTransferCancelSchema,
  employeeTransferCreateSchema,
  employeeTransferEmployeesQuerySchema,
  employeeTransferHistoryQuerySchema,
  employeeTransferPlanSchema,
  uuidSchema
} from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import type { EmployeeTransferRepository } from '../repositories/EmployeeTransferRepository.js';
import type { Actor } from '../auth/authenticate.js';

/**
 * Transfer of an employee to another department (docs/EMPLOYEE_TRANSFER.md): the Super Admin only. The database decides everything (who, which
 * rules, what blocks it); this layer refuses anybody else early, validates the input and passes the Super Admin's login through.
 * Nothing here moves customers, tickets or revenue attribution.
 */
export class EmployeeTransferService {
  constructor(private readonly repo: EmployeeTransferRepository) {}

  private admin(actor: Actor) {
    if (actor.role !== 'SUPER_ADMIN') throw new AppError('FORBIDDEN', 'Only the Super Admin can transfer employees between departments.');
  }

  employees(actor: Actor, query: unknown): Promise<EmployeeTransferList> {
    this.admin(actor);
    return this.repo.employees(parse(employeeTransferEmployeesQuerySchema, query ?? {}));
  }
  destinations(actor: Actor): Promise<EmployeeTransferDestinations> {
    this.admin(actor);
    return this.repo.destinations();
  }
  impact(actor: Actor, profileId: string): Promise<EmployeeTransferImpact> {
    this.admin(actor);
    return this.repo.impact(parse(uuidSchema, profileId));
  }
  history(actor: Actor, query: unknown): Promise<EmployeeTransferHistoryList> {
    this.admin(actor);
    return this.repo.history(parse(employeeTransferHistoryQuerySchema, query ?? {}));
  }
  preview(actor: Actor, body: unknown): Promise<EmployeeTransferPlan> {
    this.admin(actor);
    return this.repo.preview(parse(employeeTransferPlanSchema, body));
  }
  create(actor: Actor, body: unknown): Promise<EmployeeTransferResult> {
    this.admin(actor);
    return this.repo.create(parse(employeeTransferCreateSchema, body));
  }
  cancel(actor: Actor, id: string, body: unknown): Promise<EmployeeTransferResult> {
    this.admin(actor);
    const b = parse(employeeTransferCancelSchema, body ?? {});
    return this.repo.cancel(parse(uuidSchema, id), b.note ?? null);
  }
}
