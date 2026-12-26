import type { MeetingSummaryFull, BaMeetingSummaryList } from '../../shared/contracts.js';
import { type MeetingSummaryResult, summariseMeeting, type SummaryInput } from '../../shared/meetingSummary/index.js';
import { meetingSummaryCreateSchema, meetingSummaryGenerateSchema, meetingSummaryQuerySchema, meetingSummaryRegenerateSchema, meetingSummaryUpdateSchema, uuidSchema } from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import type { GeneratedSummary, MeetingSummaryRepository } from '../repositories/MeetingSummaryRepository.js';

const generated = (input: SummaryInput): GeneratedSummary => { const { summary, engineVersion, ...details } = summariseMeeting(input); return { summary, engineVersion, details }; };

/**
 * AI Meeting Summary (docs/MEETING_SUMMARY_ENGINE.md). The engine runs here, inside the CRM: nothing is sent to another service. The generated text
 * that is stored is always made here from the stored transcript, never taken from the browser.
 */
export class MeetingSummaryService {
  constructor(private readonly repo: MeetingSummaryRepository) {}
  /** Generates only; nothing is stored. */
  generate(body: unknown): MeetingSummaryResult { return summariseMeeting(parse(meetingSummaryGenerateSchema, body)); }
  list(query: unknown): Promise<BaMeetingSummaryList> { return this.repo.list(parse(meetingSummaryQuerySchema, query ?? {})); }
  get(id: unknown): Promise<MeetingSummaryFull> { return this.repo.get(parse(uuidSchema, id)); }
  create(body: unknown): Promise<MeetingSummaryFull> {
    const { associateName, ...p } = parse(meetingSummaryCreateSchema, body);
    return this.repo.create(p, generated({ ...p, associateName }));
  }
  async regenerate(id: unknown, body: unknown): Promise<MeetingSummaryFull> {
    const q = parse(meetingSummaryRegenerateSchema, body ?? {}), s = await this.repo.get(parse(uuidSchema, id));
    const language = q.language ?? s.language;
    return this.repo.regenerate(s.id, language, generated({ transcript: s.transcript, clientName: s.clientName, businessName: s.businessName, associateName: s.associateName, language }));
  }
  update(id: unknown, body: unknown): Promise<MeetingSummaryFull> { return this.repo.update(parse(uuidSchema, id), parse(meetingSummaryUpdateSchema, body)); }
}
