import { z } from 'zod';
import { uuidSchema } from './validation.js';

/** The 11-stage Sales pipeline (migration 20270617000100, docs/LEAD_SALES_STAGE.md). Codes are stored; labels are shown. */
export const SALES_STAGES = ['NEW', 'ASSIGNED', 'CONTACTED', 'PITCH_IN_PROGRESS', 'INTERESTED', 'DEMO_SCHEDULED', 'DEMO_COMPLETED', 'QUOTATION_SENT', 'NEGOTIATION', 'WON', 'LOST'] as const;
export type SalesStage = (typeof SALES_STAGES)[number];

export const SALES_STAGE_LABELS: Record<SalesStage, string> = {
  NEW: 'New',
  ASSIGNED: 'Assigned',
  CONTACTED: 'Contacted',
  PITCH_IN_PROGRESS: 'Pitch in progress',
  INTERESTED: 'Interested',
  DEMO_SCHEDULED: 'Demo scheduled',
  DEMO_COMPLETED: 'Demo completed',
  QUOTATION_SENT: 'Quotation sent',
  NEGOTIATION: 'Negotiation',
  WON: 'Won',
  LOST: 'Lost'
};

/** The stages a person may choose by hand: WON follows Accounts' verification of the payment and is never chosen. */
export const SALES_STAGES_SETTABLE = SALES_STAGES.filter(s => s !== 'WON');

export const leadStageSetSchema = z
  .object({
    stage: z.enum(SALES_STAGES_SETTABLE as unknown as [SalesStage, ...SalesStage[]], { message: 'Choose a stage from the list.' }),
    reason: z.string().trim().max(500, 'Keep the reason within 500 characters.').optional()
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.stage === 'LOST' && (v.reason ?? '').length < 3) {
      ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Enter the reason this lead was lost.' });
    }
  });
export const leadStageIdSchema = uuidSchema;

export interface LeadStageHistoryEntry {
  id: string;
  from: SalesStage | null;
  to: SalesStage;
  reason: string | null;
  source: 'MANUAL' | 'AUTO';
  by: string | null;
  at: string;
}
export interface LeadStageInfo {
  stage: SalesStage;
  since: string | null;
  lossReason: string | null;
  canChange: boolean;
  history: LeadStageHistoryEntry[];
}
