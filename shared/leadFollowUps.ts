import { z } from 'zod';
import { INTERACTION_CHANNELS, INTERACTION_OUTCOMES } from './leadInteraction.js';

/** The follow-ups of a lead (migration 20270711000100, docs/LEAD_FOLLOW_UPS.md). Codes are stored; labels are shown. */
export const FOLLOW_UP_PURPOSES = ['CALL_BACK', 'SEND_DETAILS', 'DEMO', 'MEETING', 'QUOTATION', 'PRICE', 'PAYMENT', 'DOCUMENTS', 'GENERAL'] as const;
export type FollowUpPurpose = (typeof FOLLOW_UP_PURPOSES)[number];
export const FOLLOW_UP_PURPOSE_LABELS: Record<FollowUpPurpose, string> = {
  CALL_BACK: 'Call back', SEND_DETAILS: 'Send details', DEMO: 'Demo', MEETING: 'Meeting or visit', QUOTATION: 'Quotation', PRICE: 'Price discussion',
  PAYMENT: 'Payment', DOCUMENTS: 'Collect documents', GENERAL: 'General follow-up'
};
/** PLANNED (shown as Overdue once its time has passed), DONE: the customer was reached, NO_ANSWER: they were not, CANCELLED: not needed any more. */
export type FollowUpStatus = 'PLANNED' | 'DONE' | 'NO_ANSWER' | 'CANCELLED';
export const FOLLOW_UP_VIEWS = ['OVERDUE', 'TODAY', 'UPCOMING', 'CLOSED'] as const;
export type FollowUpView = (typeof FOLLOW_UP_VIEWS)[number];

// always with the time zone: "10:00" alone would mean the server's 10:00, not the salesperson's
const dueAt = z.string({ message: 'Choose the date and time.' }).datetime({ offset: true, message: 'Choose the date and time.' });
const purpose = z.enum(FOLLOW_UP_PURPOSES, { message: 'Choose the purpose of the follow-up.' });
const notes = z.string().trim().max(2000, 'Keep the notes within 2000 characters.').transform(v => v || null).nullable().optional();

export const followUpCreateSchema = z.object({ dueAt, purpose, notes }).strict();
export type FollowUpInput = z.input<typeof followUpCreateSchema>;
export const followUpUpdateSchema = followUpCreateSchema.partial().refine(v => Object.keys(v).length > 0, { message: 'Nothing to update.' });
export const followUpCloseSchema = z
  .object({
    channel: z.enum(INTERACTION_CHANNELS, { message: 'Choose how you contacted the lead.' }),
    outcome: z.enum(INTERACTION_OUTCOMES, { message: 'Choose what happened.' }),
    summary: z.string().trim().min(3, 'Write what happened or was discussed.').max(2000, 'Keep the note within 2000 characters.'),
    next: followUpCreateSchema.optional()
  })
  .strict();
export type FollowUpCloseInput = z.input<typeof followUpCloseSchema>;
export const followUpCancelSchema = z.object({ reason: z.string().trim().max(500, 'Keep the reason within 500 characters.').optional() }).strict();
export const followUpListQuerySchema = z
  .object({
    view: z.enum(FOLLOW_UP_VIEWS).default('TODAY'),
    ownerId: z.string().uuid().optional(),
    departmentId: z.string().uuid().optional(),
    purpose: purpose.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  })
  .strict();

export interface LeadFollowUp {
  id: string;
  dueAt: string;
  purpose: FollowUpPurpose;
  notes: string | null;
  status: FollowUpStatus;
  /** What was said, or why it was cancelled. */
  outcome: string | null;
  by: string | null;
  closedBy: string | null;
  closedAt: string | null;
}
export interface LeadFollowUps {
  /** The caller may plan and close follow-ups of this lead (the database decides). */
  canEdit: boolean;
  /** The planned ones first (earliest first), then the closed ones (latest first). */
  items: LeadFollowUp[];
}
export interface FollowUpRow extends Omit<LeadFollowUp, 'by'> {
  leadId: string;
  leadName: string;
  company: string | null;
  phone: string | null;
  lifecycleStage: string;
  owner: { id: string; fullName: string } | null;
}
export interface FollowUpList {
  items: FollowUpRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: { overdue: number; today: number; upcoming: number };
  /** The people with planned follow-ups in the caller's scope (the employee filter of a manager). */
  owners: { id: string; fullName: string; open: number }[];
}
