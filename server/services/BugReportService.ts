import { createHash, randomUUID } from 'node:crypto';
import type { BugReportAccess, BugReportFile, BugReportPage, BugReportRecord, BugReportSendResult } from '../../shared/contracts.js';
import { bugReportFileQuerySchema, bugReportSendSchema, bugReportsListQuerySchema, uuidSchema } from '../../shared/validation.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import type { BugRepository } from '../repositories/BugRepository.js';
import type { StorageRepository } from '../repositories/StorageRepository.js';

// pdf-lib (and the drawing code) is loaded only when a PDF is actually drawn
const pdf = () => import('../bugs/reportPdf.js');

/** The private bucket the HR documents already use (20261229000200); the bug reports live under their own folder in it. */
export const BUG_REPORT_BUCKET = 'hr-documents';
const NONE: BugReportAccess = { send: false, read: false };

/**
 * The bug report the Developers team sends to HR. The database builds the board (as the signed-in developer) and checks every send again; this layer
 * draws the PDF from that very board, stores the file privately and hands its details back to the database. HR opens the stored file read-only.
 */
export class BugReportService {
  constructor(private readonly repo: BugRepository, private readonly storage: StorageRepository) {}

  /** Before the migration is run there is nothing to open: no entry, no buttons, no error. */
  async access(): Promise<BugReportAccess> {
    try {
      return await this.repo.reportAccess();
    } catch (e) {
      if (e instanceof AppError && e.code === 'SERVICE_UNAVAILABLE') return NONE;
      throw e;
    }
  }

  private async board() {
    const board = await this.repo.board();
    if (!board) throw new AppError('SERVICE_UNAVAILABLE', 'Bug reports are not switched on yet.');
    return board;
  }

  /** Export PDF: the PDF of the bugs as they are now. Nothing is saved or sent. */
  async exportPdf(): Promise<BugReportFile> {
    const board = await this.board();
    const m = await pdf();
    const bytes = await m.renderBugReportPdf(board);
    return { fileName: m.bugReportFileName(board.generatedAt), contentBase64: Buffer.from(bytes).toString('base64') };
  }

  /** Send to HR: draw the PDF, store it, record it (the database refuses a duplicate and tells HR). No row, no orphan file. */
  async send(body: unknown): Promise<BugReportSendResult> {
    const { requestId } = parse(bugReportSendSchema, body);
    const board = await this.board();
    if (board.counts.total === 0) throw new AppError('VALIDATION_ERROR', 'There are no bugs to report.');
    const m = await pdf();
    const bytes = await m.renderBugReportPdf(board);
    const path = `bug-reports/${randomUUID()}.pdf`;
    let stored: Awaited<ReturnType<StorageRepository['storeGenerated']>> | null = null;
    try {
      stored = await this.storage.storeGenerated(BUG_REPORT_BUCKET, path, bytes, 'application/pdf');
      const done = await this.repo.reportSubmit(requestId, board.dataHash, {
        fileName: m.bugReportFileName(board.generatedAt), provider: stored.provider, bucket: BUG_REPORT_BUCKET, path, reference: stored.reference, etag: stored.etag,
        size: stored.size, sha256: createHash('sha256').update(bytes).digest('hex')
      });
      // a retry of a request that had already been recorded: its file is the first one; the one just stored is not needed
      if (done.repeated) await this.storage.remove(BUG_REPORT_BUCKET, [path], stored.provider).catch(() => undefined);
      return done;
    } catch (e) {
      if (stored) await this.storage.remove(BUG_REPORT_BUCKET, [path], stored.provider).catch(() => undefined);
      throw e;
    }
  }

  list(query: unknown): Promise<BugReportPage> { return this.repo.reportList(parse(bugReportsListQuerySchema, query ?? {})); }

  /**
   * The PDF as it was sent: the stored file, read only after the database said this person may open it. The file's checksum is verified, so a
   * changed or damaged file is never served.
   */
  async file(id: string, query: unknown): Promise<BugReportFile & { report: BugReportRecord }> {
    const reportId = parse(uuidSchema, id);
    const { action } = parse(bugReportFileQuerySchema, query ?? {});
    const { storage, ...report } = await this.repo.reportGet(reportId, action);
    const bytes = await this.storage.readStored(storage.provider, storage.bucket, storage.path);
    if (createHash('sha256').update(bytes).digest('hex') !== storage.sha256) {
      console.error('[bug-report] stored file does not match its checksum', { id: reportId });
      throw new AppError('SERVICE_UNAVAILABLE', 'This report file could not be verified. Please tell the administrator.');
    }
    return { fileName: report.fileName, contentBase64: Buffer.from(bytes).toString('base64'), report };
  }
}
