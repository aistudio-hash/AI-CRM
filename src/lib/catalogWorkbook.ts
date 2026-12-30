import type { CatalogCategory, CatalogPlan } from '../../shared/contracts';
import type { Cell, Workbook } from './xlsxReader';

/**
 * Reads the pricing workbook ("Pricing Plan Amuwa.xlsx") into catalogue rows. One row per package ID; the columns are found by their
 * headings (any sheet, any order). The category comes from a Category column or, failing that, the sheet name. Nothing is guessed: a row
 * whose category, plan or package ID cannot be read is reported, not imported, and an empty price stays empty (pending confirmation).
 */
export interface CatalogRowIn {
  packageId: string; category: CatalogCategory; serviceName: string; plan: CatalogPlan; planLabel?: string; unitLabel?: string; description?: string;
  price?: number; gstRate?: number; maxDiscountPct?: number; rechargeTier?: string; messageType?: string; ratePerMessage?: number;
  purchasable: boolean; policyNote?: string; sortOrder: number;
}
export interface CatalogParse { rows: CatalogRowIn[]; problems: string[]; byCategory: Record<CatalogCategory, number> }

const HEADS: Record<string, RegExp> = {
  packageId: /^(package|pkg|plan|sku)[\s_-]*(id|code|no)$|^id$/,
  category: /^(category|type|segment)$/,
  serviceName: /^(services?|service name|product|package name|name|item)$/,
  plan: /^(plan|duration|billing|billing cycle|validity|tenure|term)$/,
  unitLabel: /^(unit|per|charged per)$/,
  description: /^(description|details|features|includes)$/,
  price: /^(price|pricing|amount|rate|mrp|cost|selling price)( \((inr|rs|₹)\))?$/,
  gstRate: /^(gst|gst %|gst rate|tax|tax %)$/,
  maxDiscountPct: /^(max discount|max discount %|discount limit|maximum discount)$/,
  rechargeTier: /^(tier|recharge tier|slab)$/,
  messageType: /^(message type|msg type|conversation type|category of message)$/,
  ratePerMessage: /^(rate per message|per message|per msg|rate\/msg|message rate|price per message|per paise cost)$/,
  policyNote: /^(note|notes|policy|remarks)$/
};
const norm = (c: Cell) => String(c ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

export function categoryOf(text: string): CatalogCategory | null {
  const t = text.toLowerCase();
  if (/recharge/.test(t)) return 'RECHARGE';
  if (/add[\s-]?on/.test(t)) return 'ADDON';
  if (/channel/.test(t)) return 'CHANNEL';
  if (/automation/.test(t)) return 'AUTOMATION';
  if (/video|social|\bads\b|marketing/.test(t)) return 'MARKETING';
  if (/product/.test(t)) return 'PRODUCT';
  return null;
}
export function planOf(text: string, category: CatalogCategory): CatalogPlan | null {
  const t = text.toLowerCase();
  if (/semi|half[\s-]?year|6[\s-]?month|six month/.test(t)) return 'SEMI_ANNUAL';
  if (/annual|year|12[\s-]?month/.test(t)) return 'ANNUAL';
  if (/month/.test(t)) return 'MONTHLY';
  if (/one[\s-]?time|setup|lifetime/.test(t)) return 'ONE_TIME';
  if (/template/.test(t)) return 'PER_TEMPLATE';
  if (/quantity|per unit|per user|per number|each/.test(t)) return 'QUANTITY';
  if (category === 'RECHARGE') return 'RECHARGE';
  return null;
}
const num = (c: Cell): number | undefined => {
  if (c === null || c === '') return undefined;
  const n = typeof c === 'number' ? c : Number(String(c).replace(/[₹,\s]|rs\.?|inr/gi, '').replace(/%$/, ''));
  return Number.isFinite(n) ? n : undefined;
};
const txt = (c: Cell, max: number) => { const s = String(c ?? '').trim(); return s ? s.slice(0, max) : undefined; };

export function parseCatalogWorkbook(wb: Workbook): CatalogParse {
  const rows: CatalogRowIn[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const sheet of wb.sheets) {
    const at = sheet.rows.findIndex(r => r.some(c => HEADS.packageId.test(norm(c))));
    if (at < 0) continue;
    const col: Record<string, number> = {};
    sheet.rows[at].forEach((c, i) => { const h = norm(c); for (const [k, re] of Object.entries(HEADS)) if (col[k] === undefined && re.test(h)) { col[k] = i; break; } });
    const get = (r: Cell[], k: string): Cell => (col[k] === undefined ? null : r[col[k]] ?? null);
    // "Pricing Plan Amuwa.xlsx": a highlighted title row (no package ID) heads each service; its price is a reference range for the whole
    // service, never a package price, and its per-message rate applies to the recharge rows under it
    let group: { title: string; price: Cell; rate: number | undefined } | null = null;
    sheet.rows.slice(at + 1).forEach((r, i) => {
      const line = `${sheet.name} row ${at + i + 2}`;
      const packageId = txt(get(r, 'packageId'), 60);
      if (!packageId) {
        const title = txt(r[0], 200);
        if (title) group = { title: title.replace(/\s+/g, ' '), price: get(r, 'price'), rate: num(get(r, 'ratePerMessage')) };
        return;
      }
      if (seen.has(packageId)) { problems.push(`${line}: package ID ${packageId} appears twice.`); return; }
      const category = categoryOf(String(get(r, 'category') ?? '')) ?? categoryOf(sheet.name);
      if (!category) { problems.push(`${line}: no category (Automation, Channel, Recharges Plan or Add-ons) for ${packageId}.`); return; }
      const g = group as { title: string; price: Cell; rate: number | undefined } | null;
      const planText = String(get(r, 'plan') ?? '').replace(/^\s*-\s*$/, '');
      const plan = planOf(planText, category) ?? (planText ? null : planOf(g?.title ?? '', category));
      if (!plan) { problems.push(`${line}: the plan "${planText}" of ${packageId} is not Monthly, Semi-Annual, Annual, One-time, Per template or Quantity.`); return; }
      const serviceName = txt(get(r, 'serviceName'), 200) ?? packageId;
      const rate = num(get(r, 'ratePerMessage')) ?? (category === 'RECHARGE' ? g?.rate : undefined);
      const note = txt(get(r, 'policyNote'), 500);
      const ref = g && g.price !== null && g.price !== '' ? (typeof g.price === 'number' ? `₹${g.price.toLocaleString('en-IN')}` : String(g.price).trim()) : '';
      const tierCode = g?.title.match(/\((RP-\d+)\)/)?.[1];
      // the recharge floor (minimum rate a message) is a policy, never a purchasable package
      const policy = /floor|minimum|not purchasable|policy/i.test(`${serviceName} ${note ?? ''}`) && category === 'RECHARGE';
      seen.add(packageId);
      rows.push({
        packageId, category, serviceName, plan, planLabel: txt(planText, 120) ?? (plan === 'ONE_TIME' ? 'One-time' : undefined),
        unitLabel: txt(get(r, 'unitLabel'), 60) ?? (/per template/i.test(`${serviceName} ${g?.title ?? ''}`) ? 'per template' : undefined),
        description: txt(get(r, 'description'), 1000) ?? (ref ? `Reference on the price sheet: ${ref} for the service (not a quoted price).` : undefined),
        price: policy ? undefined : num(get(r, 'price')), gstRate: num(get(r, 'gstRate')), maxDiscountPct: num(get(r, 'maxDiscountPct')),
        rechargeTier: txt(get(r, 'rechargeTier'), 80) ?? (tierCode ? `${tierCode} · ${serviceName}`.slice(0, 80) : undefined), messageType: txt(get(r, 'messageType'), 80), ratePerMessage: rate,
        purchasable: !policy, policyNote: note ?? (policy && rate !== undefined ? `Lowest price allowed: ₹${rate} a message. A pricing policy, not sold as a package.` : undefined), sortOrder: rows.length
      });
    });
  }
  rows.filter(r => r.ratePerMessage !== undefined && r.ratePerMessage < 0.16).forEach(r => problems.push(`${r.packageId}: the rate ₹${r.ratePerMessage} a message is below the ₹0.16 minimum.`));
  const ok = rows.filter(r => r.ratePerMessage === undefined || r.ratePerMessage >= 0.16);
  const byCategory: Record<CatalogCategory, number> = { PRODUCT: 0, MARKETING: 0, AUTOMATION: 0, CHANNEL: 0, RECHARGE: 0, ADDON: 0 };
  ok.forEach(r => { byCategory[r.category]++; });
  return { rows: ok, problems, byCategory };
}
