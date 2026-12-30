import { z } from 'zod';

/**
 * Price versions of a lead (migration 20270708000100, docs/LEAD_PRICE_VERSIONS.md).
 * The browser sends only the package, the quantity, the discount % and whether GST applies: every price, rate and total is the database's.
 */
const emptyToUndefined = z.literal('').transform(() => undefined);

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
