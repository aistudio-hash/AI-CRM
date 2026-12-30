import { z } from 'zod';

/** Contact history of a lead (migration 20270707000100, docs/LEAD_WORKSPACE.md). Codes are stored; labels are shown. */
export const INTERACTION_CHANNELS = ['CALL', 'WHATSAPP', 'EMAIL', 'MEETING', 'VISIT', 'OTHER'] as const;
export type InteractionChannel = (typeof INTERACTION_CHANNELS)[number];
export const INTERACTION_OUTCOMES = ['CONNECTED', 'NO_ANSWER', 'BUSY', 'NOT_REACHABLE', 'CALL_BACK_LATER', 'WRONG_NUMBER', 'MESSAGE_SENT', 'REPLIED', 'MET'] as const;
export type InteractionOutcome = (typeof INTERACTION_OUTCOMES)[number];

export const INTERACTION_CHANNEL_LABELS: Record<InteractionChannel, string> = {
  CALL: 'Call', WHATSAPP: 'WhatsApp', EMAIL: 'E-mail', MEETING: 'Meeting', VISIT: 'Visit', OTHER: 'Other'
};
export const INTERACTION_OUTCOME_LABELS: Record<InteractionOutcome, string> = {
  CONNECTED: 'Connected', NO_ANSWER: 'No answer', BUSY: 'Busy', NOT_REACHABLE: 'Not reachable', CALL_BACK_LATER: 'Call back later',
  WRONG_NUMBER: 'Wrong number', MESSAGE_SENT: 'Message sent', REPLIED: 'Replied', MET: 'Met'
};

// an empty box means "not given": the empty string is matched first so it becomes absent
const optionalText = (max: number, what: string) =>
  z.union([z.literal('').transform(() => undefined), z.string().trim().max(max, `Keep ${what} within ${max} characters.`)]).optional();

export const leadInteractionSchema = z
  .object({
    channel: z.enum(INTERACTION_CHANNELS, { message: 'Choose how you contacted the lead.' }),
    outcome: z.enum(INTERACTION_OUTCOMES, { message: 'Choose what happened.' }),
    summary: z.string().trim().min(3, 'Write what happened or was discussed.').max(2000, 'Keep the note within 2000 characters.'),
    requirements: optionalText(2000, 'the requirements'),
    objections: optionalText(2000, 'the objections'),
    nextAction: optionalText(500, 'the next action'),
    nextActionAt: z.union([z.literal('').transform(() => undefined), z.string().trim().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}/, 'Enter the next action date and time.')
      // a time without a zone is India time: the database would read it in its own zone (UTC) and plan the follow-up 5:30 hours late
      .transform(v => (/(Z|[+-][0-9]{2}:?[0-9]{2})$/i.test(v) ? v : `${v}+05:30`))]).optional()
  })
  .strict();
export type LeadInteractionInput = z.infer<typeof leadInteractionSchema>;

export interface LeadInteraction {
  id: string;
  channel: InteractionChannel;
  outcome: InteractionOutcome;
  summary: string;
  requirements: string | null;
  objections: string | null;
  nextAction: string | null;
  nextActionAt: string | null;
  by: string | null;
  at: string;
}
export interface LeadInteractions {
  /** The caller may log a contact for this customer (the database decides). */
  canLog: boolean;
  count: number;
  lastContactedAt: string | null;
  items: LeadInteraction[];
}
