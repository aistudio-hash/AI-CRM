import {
  BadgeCheck, Bot, BrainCircuit, Calculator, CalendarCheck, ClipboardCheck, Coins, FileCheck2, HandCoins, Instagram, MessageCircle, MessageSquareText, MessagesSquare,
  Package, PhoneCall, PhoneOutgoing, QrCode, ShoppingBag, TrendingUp, UtensilsCrossed, Wallet, Workflow, type LucideIcon
} from 'lucide-react';
import type { CatalogCategory } from '../../../shared/contracts';

/** The first rule that fits the service's name wins, so the narrower ones come first ("WhatsApp AI Chatbot" before "WhatsApp"). */
const RULES: [RegExp, LucideIcon][] = [
  [/blue tick|verif/i, BadgeCheck], [/template/i, FileCheck2], [/registration/i, ClipboardCheck], [/ai chatbot/i, BrainCircuit], [/chatbot/i, Bot],
  [/lead calling/i, PhoneOutgoing], [/calling/i, PhoneCall], [/aiqr|\bqr\b/i, QrCode], [/gold/i, Coins], [/bishi/i, HandCoins], [/booking|appointment/i, CalendarCheck],
  [/sales/i, TrendingUp], [/instagram/i, Instagram], [/\brcs\b/i, MessagesSquare], [/sms|text message/i, MessageSquareText], [/petpooja|restaurant/i, UtensilsCrossed],
  [/shopify|woo/i, ShoppingBag], [/tally|account/i, Calculator], [/recharge/i, Wallet], [/whatsapp/i, MessageCircle], [/integration|crm/i, Workflow]
];
const BY_CATEGORY: Record<CatalogCategory, LucideIcon> = { AUTOMATION: Workflow, CHANNEL: MessageCircle, RECHARGE: Wallet, ADDON: Package };

/** The catalogue holds no pictures: each service gets an icon from its name, and a new service falls back to its category's. */
export const serviceIcon = (name: string, category: CatalogCategory): LucideIcon => RULES.find(([rx]) => rx.test(name))?.[1] ?? BY_CATEGORY[category] ?? Package;
