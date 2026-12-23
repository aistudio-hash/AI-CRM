import type { Handler } from '../http/types.js';
import { SalesAutomationService } from '../services/SalesAutomationService.js';

const svc = (ctx: Parameters<Handler>[0]) => new SalesAutomationService(ctx.db);

/** The Managing Director's management of Sales Automation integrations (the external feed itself is server/salesAutomation/routes.ts). */
export const salesAutomationController = {
  list: (async ctx => ({ data: await svc(ctx).list() })) as Handler,
  create: (async ctx => ({ status: 201, data: await svc(ctx).create(ctx.req.body) })) as Handler,
  update: (async ctx => ({ data: await svc(ctx).update(ctx.params, ctx.req.body) })) as Handler,
  rotateKey: (async ctx => ({ data: await svc(ctx).rotateKey(ctx.params) })) as Handler,
  setLeadUpload: (async ctx => ({ data: await svc(ctx).setLeadUpload(ctx.params, ctx.req.body) })) as Handler,
  audit: (async ctx => ({ data: await svc(ctx).audit(ctx.params, ctx.req.query) })) as Handler
};
