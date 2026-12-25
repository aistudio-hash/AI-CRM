import { z } from 'zod';

/**
 * Product pitch records and price versions of a lead (migration 20270623000100, docs/LEAD_PITCH_PRICING.md).
 * The browser sends only the package, the quantity, the discount % and whether GST applies: every price, rate and total is the database's.
 */
export const PITCH_STAGES_ENTERABLE = ['PITCHED', 'DECLINED'] as const;
export type PitchStageEnterable = (typeof PITCH_STAGES_ENTERABLE)[number];
/** QUOTED, PURCHASED and ACTIVATED are written by the quotation, payment and activation steps, never typed. */
export type PitchStage = PitchStageEnterable | 'QUOTED' | 'PURCHASED' | 'ACTIVATED';
export const PITCH_STAGE_LABELS: Record<PitchStage, string> = {
  PITCHED: 'Pitched', DECLINED: 'Declined', QUOTED: 'Quoted', PURCHASED: 'Purchased', ACTIVATED: 'Activated'
};

const emptyToUndefined = z.literal('').transform(() => undefined);

export const leadPitchSchema = z
  .object({
    serviceCode: z.string().trim().min(1, 'Choose a product.').max(60),
    packageId: z.union([emptyToUndefined, z.string().trim().max(60)]).optional(),
    stage: z.enum(PITCH_STAGES_ENTERABLE, { message: 'Choose pitched or declined.' }).default('PITCHED'),
    notes: z.union([emptyToUndefined, z.string().trim().max(2000, 'Keep the notes within 2000 characters.')]).optional()
  })
  .strict();
export type LeadPitchInput = z.infer<typeof leadPitchSchema>;

const priceLineSchema = z
  .object({
    packageId: z.string().trim().min(1, 'Choose a package for every line.').max(60),
    quantity: z.coerce.number({ message: 'Enter a quantity.' }).positive('Enter a quantity above 0.').max(100000),
    discountPct: z.coerce.number().min(0, 'The discount cannot be negative.').max(100, 'The discount cannot be above 100 %.').optional(),
    description: z.union([emptyToUndefined, z.string().trim().max(1500)]).optional()
  })
  .strict();

export const leadPriceSchema = z
  .object({
    gstApplicable: z.boolean().default(false),
    reason: z.union([emptyToUndefined, z.string().trim().max(500, 'Keep the reason within 500 characters.')]).optional(),
    items: z.array(priceLineSchema).min(1, 'Add at least one package.').max(30, 'A price can have at most 30 packages.')
  })
  .strict();
export type LeadPriceInput = z.infer<typeof leadPriceSchema>;

export interface LeadPitchEntry {
  id: string;
  serviceCode: string;
  serviceName: string;
  packageId: string | null;
  stage: PitchStage;
  notes: string | null;
  by: string | null;
  at: string;
}
export interface LeadPitches {
  canAdd: boolean;
  /** The latest event for each product. */
  latest: { serviceCode: string; serviceName: string; stage: PitchStage; at: string }[];
  items: LeadPitchEntry[];
}

export interface PriceLine {
  position: number;
  serviceCode: string;
  name: string;
  packageId?: string;
  planLabel?: string | null;
  unitLabel?: string;
  quantity: number;
  unitPrice: number;
  discountPct: number;
  gstRate: number;
  amount: number;
  discount: number;
  taxable: number;
  gst: number;
  total: number;
}
export interface PriceTotals {
  subtotal: number;
  discountTotal: number;
  taxableTotal: number;
  taxTotal: number;
  total: number;
  needsApproval: boolean;
}
export interface LeadPriceVersion extends PriceTotals {
  id: string;
  version: number;
  status: 'CURRENT' | 'SUPERSEDED';
  gstApplicable: boolean;
  lines: PriceLine[];
  previousTotal: number | null;
  reason: string | null;
  by: string | null;
  at: string;
}
export interface LeadPriceVersions {
  /** False for people who may not open the price list (Telecallers): no prices are returned. */
  canView: boolean;
  canEdit: boolean;
  items: LeadPriceVersion[];
}
/** The worked-out numbers for a draft, nothing saved. */
export interface LeadPricePreview extends PriceTotals {
  lines: PriceLine[];
}
