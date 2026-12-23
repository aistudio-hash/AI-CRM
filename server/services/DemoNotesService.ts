import type { BaDailyFacts, DemoMeeting, DemoMeetingDetail, DemoMeetingList } from '../../shared/contracts.js';
import { demoNotesDraftQuerySchema, demoNotesQuerySchema, demoNotesSaveSchema, uuidSchema } from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import { runDemoNotes } from '../meetings/smartNotes.js';
import type { DemoNotesRepository } from '../repositories/DemoNotesRepository.js';

/** Gemini's meeting notes of the Business Associates' demos (docs/DEMO_MEETING_NOTES.md). The database decides who may read and change them. */
export class DemoNotesService {
  constructor(private readonly repo: DemoNotesRepository, private readonly run: typeof runDemoNotes = runDemoNotes) {}
  list(query: unknown): Promise<DemoMeetingList> { return this.repo.list(parse(demoNotesQuerySchema, query ?? {})); }
  get(demo: unknown): Promise<DemoMeetingDetail> { return this.repo.get(parse(uuidSchema, demo)); }
  save(demo: unknown, body: unknown): Promise<DemoMeetingDetail> { return this.repo.save(parse(uuidSchema, demo), parse(demoNotesSaveSchema, body).content); }

  /** "Sync again": the database checks who asks and how often, then Google is asked about this one demo now. */
  async sync(demo: unknown): Promise<DemoMeetingDetail> {
    const id = parse(uuidSchema, demo);
    await this.repo.requestSync(id);
    const r = await this.run({ demoId: id, limit: 1, budgetMs: 15_000 });
    if (r.skipped === 'GOOGLE_NOT_CONFIGURED') throw new AppError('SERVICE_UNAVAILABLE', 'Google is not set up on the server yet. Ask the administrator.');
    if (r.skipped || r.error) throw new AppError('SERVICE_UNAVAILABLE', 'The notes could not be checked just now. They are checked again automatically.');
    return this.repo.get(id);
  }

  dailyDraft(query: unknown): Promise<BaDailyFacts | null> { return this.quiet(this.repo.dailyDraft(parse(demoNotesDraftQuerySchema, query ?? {}).date ?? null), null); }
  forReport(report: unknown): Promise<DemoMeeting[]> { return this.quiet(this.repo.forReport(parse(uuidSchema, report)), []); }

  /** Before the migration is run the daily report works as before, without these. */
  private async quiet<T>(p: Promise<T>, none: T): Promise<T> {
    try { return await p; } catch (e) {
      if (e instanceof AppError && e.code === 'SERVICE_UNAVAILABLE') return none;
      throw e;
    }
  }
}
