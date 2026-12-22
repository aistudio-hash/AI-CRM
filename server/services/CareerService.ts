import { candidateTalentPoolSchema, careerTrainingInviteSchema } from '../../shared/validation.js';
import {
  careerOfferSchema,
  careerOfferReplySchema,
  careerDocumentRequestSchema,
  careerDocumentLinkSchema,
  careerTrainingSchema,
} from '../../shared/validation.js';
import {
  careerTestSchema,
  careerInviteSchema,
  careerAttemptSchema,
  careerStageSchema,
  careerInterviewSchema,
} from '../../shared/validation.js';
import { randomUUID } from 'node:crypto';
import { matchesSignature } from '../storage/signature.js';
import type { CandidateVoiceTest, CandidateVoiceUpload, CareerFile, CareerUpload } from '../../shared/contracts.js';
import {
  candidateInterviewProposeSchema,
  candidateInterviewReplySchema,
  careerApplySchema,
  careerJobQuerySchema,
  careerPostingSchema,
  careerProfileSchema,
  careerUploadSchema,
  careerVoiceUploadSchema,
  recruiterVoiceRequestSchema,
  recruiterVoiceReviewSchema,
  uuidSchema,
} from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import { AppError } from '../http/errors.js';
import { CareerRepository } from '../repositories/CareerRepository.js';
import { StorageRepository } from '../repositories/StorageRepository.js';

export class CareerService {
  constructor(
    private readonly repo: CareerRepository,
    private readonly storage = new StorageRepository(),
  ) {}
  profile() {
    return this.repo.profile();
  }
  saveProfile(body: unknown) {
    return this.repo.profile(parse(careerProfileSchema, body));
  }
  jobs(query: unknown) {
    const q = parse(careerJobQuerySchema, query);
    return this.repo.jobs(q.page, q.search, { team: q.team, mode: q.mode, location: q.location });
  }
  job(id: string) {
    return this.repo.job(parse(uuidSchema, id));
  }
  postings(body?: unknown) {
    return this.repo.postings(
      body === undefined ? null : parse(careerPostingSchema, body),
    );
  }
  files() {
    return this.repo.files();
  }
  applications() {
    return this.repo.applications();
  }
  apply(body: unknown) {
    const i = parse(careerApplySchema, body);
    return this.repo.apply(i.posting_id, i.resume_id);
  }
  tests(body?: unknown) {
    return this.repo.tests(
      body === undefined ? null : parse(careerTestSchema, body),
    );
  }
  invite(body: unknown) {
    const i = parse(careerInviteSchema, body);
    return this.repo.invite(i.application_id, i.test_id, i.available_until);
  }
  assessments() {
    return this.repo.assessments();
  }
  async attempt(id: string, body?: unknown) {
    const attemptId = parse(uuidSchema, id);
    const data = body === undefined ? null : parse(careerAttemptSchema, body);
    if (data?.action === 'FLAG') {
      // locked test page: record the event (the database submits the test at the limit), then return the attempt with the warning count
      const flag = await this.repo.flagAttempt(attemptId, data.kind);
      return { ...(await this.repo.attempt(attemptId)), warnings: flag.warnings, warning_limit: flag.limit };
    }
    return this.repo.attempt(attemptId, data);
  }
  staffApplications(query: unknown) {
    return this.repo.staffApplications(parse(careerJobQuerySchema, query).page);
  }
  employeePrefill(id: string) {
    return this.repo.employeePrefill(parse(uuidSchema, id));
  }
  stage(body: unknown) {
    const i = parse(careerStageSchema, body);
    return this.repo.stage(i.application_id, i.stage, i.version, i.message);
  }
  interview(body: unknown) {
    const { application_id, ...data } = parse(careerInterviewSchema, body);
    return this.repo.interview(application_id, data);
  }
  interviews() {
    return this.repo.interviews();
  }
  interviewProposals() {
    return this.repo.interviewProposals();
  }
  talentPool() {
    return this.repo.talentPool();
  }
  setTalentPool(body: unknown) {
    return this.repo.setTalentPool(parse(candidateTalentPoolSchema, body));
  }
  proposeInterview(applicationId: string, body: unknown) {
    const b = parse(candidateInterviewProposeSchema, body);
    return this.repo.proposeInterview(parse(uuidSchema, applicationId), b.startsAt, b.note ?? null);
  }
  replyInterview(proposalId: string, body: unknown) {
    const b = parse(candidateInterviewReplySchema, body);
    return this.repo.replyInterview(parse(uuidSchema, proposalId), b.action, 'startsAt' in b ? b.startsAt : null, 'note' in b ? (b.note ?? null) : null);
  }
  offers() {
    return this.repo.offers();
  }
  offerReply(id: string, body: unknown) {
    return this.repo.offerReply(
      parse(uuidSchema, id),
      parse(careerOfferReplySchema, body),
    );
  }
  staffOffer(body: unknown) {
    const { application_id, ...data } = parse(careerOfferSchema, body);
    return this.repo.staffOffer(application_id, data);
  }
  documents() {
    return this.repo.documents();
  }
  document(id: string, body: unknown) {
    return this.repo.document(
      parse(uuidSchema, id),
      parse(careerDocumentLinkSchema, body).file_id,
    );
  }
  staffDocument(body: unknown) {
    const { application_id, ...data } = parse(
      careerDocumentRequestSchema,
      body,
    );
    return this.repo.staffDocument(application_id, data);
  }
  training() {
    return this.repo.training();
  }
  staffTraining(body: unknown) {
    const i = parse(careerTrainingSchema, body);
    return this.repo.staffTraining(i.application_id, i.program_id, i.complete);
  }
  withdraw(id: string) {
    return this.repo.withdraw(parse(uuidSchema, id));
  }
  trainingInvite(body: unknown) {
    const i = parse(careerTrainingInviteSchema, body);
    return this.repo.trainingInvite(
      i.application_id,
      i.test_id,
      i.available_until,
      i.day,
    );
  }
  notifications() {
    return this.repo.notifications();
  }
  async beginUpload(body: unknown): Promise<CareerUpload> {
    const i = parse(careerUploadSchema, body);
    const driver = this.storage.active();
    const f = await this.repo.file(null, {
      ...i,
      storage_provider: driver.provider,
    });
    try {
      const t = await driver.createUploadTarget(
        f.storage_bucket!,
        f.storage_path!,
        'application/pdf',
      );
      return {
        file: f,
        bucket: f.storage_bucket!,
        path: f.storage_path!,
        provider: t.provider,
        token: t.token,
        ...(t.url ? { upload: { url: t.url, headers: t.headers ?? {} } } : {}),
      };
    } catch (e) {
      await this.repo.file(f.id, { action: 'ABORT' }).catch(() => undefined);
      throw e;
    }
  }
  async completeUpload(id: string): Promise<CareerFile> {
    const f = await this.repo.file(parse(uuidSchema, id));
    if (f.status === 'READY') return f;
    const result = await this.storage.inspectFile(
      f.storage_provider,
      f.storage_bucket!,
      f.storage_path!,
      'application/pdf',
    );
    if (
      !result.exists ||
      !result.matches ||
      result.size !== Number(f.size_bytes)
    ) {
      await this.repo.file(f.id, { action: 'ABORT' });
      await this.storage
        .remove(f.storage_bucket!, [f.storage_path!], f.storage_provider)
        .catch(() => undefined);
      throw new AppError(
        'VALIDATION_ERROR',
        'The PDF did not finish uploading or its content/size is invalid. Upload it again.',
      );
    }
    // Seal a new object never exposed by an upload URL. Reusing a PUT URL cannot mutate a submitted resume.
    const bytes = await this.storage.readStored(
      f.storage_provider,
      f.storage_bucket!,
      f.storage_path!,
    );
    if (
      bytes.length !== Number(f.size_bytes) ||
      !matchesSignature(Buffer.from(bytes.subarray(0, 1024)), 'application/pdf')
    ) {
      throw new AppError(
        'VALIDATION_ERROR',
        'The PDF changed during upload. Upload it again.',
      );
    }
    const sealed = `${f.storage_path!.split('/')[0]}/sealed/${randomUUID()}.pdf`;
    await this.storage
      .driver(f.storage_provider)
      .put(f.storage_bucket!, sealed, bytes, 'application/pdf');
    try {
      const done=await this.repo.recordVerifiedFile(f.id,bytes.length,sealed);
      if(done.storage_path!==sealed) await this.storage.remove(f.storage_bucket!,[sealed],f.storage_provider).catch(()=>undefined);

      return done;
    } catch (e) {
      await this.storage
        .remove(f.storage_bucket!, [sealed], f.storage_provider)
        .catch(() => undefined);
      throw e;
    }
  }
  // ---- Voice test for telecalling: HR asks, the candidate records one short WAV, HR listens and records the result ----
  voiceTests() {
    return this.repo.voiceTests();
  }
  async beginVoiceUpload(id: string, body: unknown): Promise<CandidateVoiceUpload> {
    const i = parse(careerVoiceUploadSchema, body);
    const testId = parse(uuidSchema, id);
    const driver = this.storage.active();
    const before = await this.repo.voiceTest(testId, { action: 'READ_UPLOAD' });
    const { upload, ...test } = await this.repo.voiceTest(testId, { action: 'BEGIN', size_bytes: i.size_bytes, storage_provider: driver.provider });
    // a recording that was reserved earlier and never finished is removed, so abandoned uploads do not pile up
    if (before.upload.path) await this.storage.remove(before.upload.bucket, [before.upload.path], before.upload.provider).catch(() => undefined);
    const t = await driver.createUploadTarget(upload.bucket, upload.path!, 'audio/wav');
    return {
      test,
      bucket: upload.bucket,
      path: upload.path!,
      provider: t.provider,
      token: t.token,
      ...(t.url ? { upload: { url: t.url, headers: t.headers ?? {} } } : {}),
    };
  }
  async completeVoiceUpload(id: string): Promise<CandidateVoiceTest> {
    const testId = parse(uuidSchema, id);
    const { upload, ...test } = await this.repo.voiceTest(testId, { action: 'READ_UPLOAD' });
    if (test.status !== 'REQUESTED') return test;
    if (!upload.path || !upload.size) throw new AppError('CONFLICT', 'Record your voice sample first.');
    const result = await this.storage.inspectFile(upload.provider, upload.bucket, upload.path, 'audio/wav');
    if (!result.exists || !result.matches || result.size !== Number(upload.size)) {
      await this.storage.remove(upload.bucket, [upload.path], upload.provider).catch(() => undefined);
      throw new AppError('VALIDATION_ERROR', 'The recording did not finish uploading or is not a valid audio file. Record it again.');
    }
    // Seal a new object never exposed by an upload URL, as for a resume: reusing the upload link cannot change what HR hears.
    const bytes = await this.storage.readStored(upload.provider, upload.bucket, upload.path);
    if (bytes.length !== Number(upload.size) || !matchesSignature(Buffer.from(bytes.subarray(0, 1024)), 'audio/wav')) {
      throw new AppError('VALIDATION_ERROR', 'The recording changed during upload. Record it again.');
    }
    const sealed = `${upload.path.split('/')[0]}/voice/sealed/${randomUUID()}.wav`;
    await this.storage.driver(upload.provider).put(upload.bucket, sealed, bytes, 'audio/wav');
    try {
      const done = await this.repo.recordVerifiedVoiceTest(testId, bytes.length, sealed);
      if (done.path !== sealed) await this.storage.remove(upload.bucket, [sealed], upload.provider).catch(() => undefined);
    } catch (e) {
      await this.storage.remove(upload.bucket, [sealed], upload.provider).catch(() => undefined);
      throw e;
    }
    await this.storage.remove(upload.bucket, [upload.path], upload.provider).catch(() => undefined);
    const { upload: _upload, ...after } = await this.repo.voiceTest(testId, { action: 'READ_UPLOAD' });
    return after;
  }
  recruiterVoiceTests(application: string) {
    return this.repo.recruiterVoiceTests(parse(uuidSchema, application));
  }
  requestVoiceTest(application: string, body: unknown) {
    return this.repo.requestVoiceTest(parse(uuidSchema, application), parse(recruiterVoiceRequestSchema, body).prompt);
  }
  reviewVoiceTest(id: string, body: unknown) {
    const i = parse(recruiterVoiceReviewSchema, body);
    return this.repo.reviewVoiceTest(parse(uuidSchema, id), i.action, i.note ?? null);
  }
  /** A two-minute link to the sealed recording, for the people the database lets work on this application. */
  async voiceTestAudioUrl(id: string) {
    const f = await this.repo.voiceTestAudio(parse(uuidSchema, id));
    return { url: await this.storage.signedDownloadUrl(f.bucket, f.path, 120, f.fileName, f.provider) };
  }
  async fileUrl(id: string, scope: boolean | 'RECRUITER' | 'TALENT' = false) {
    const f = scope === 'TALENT'
      ? await this.repo.talentResume(parse(uuidSchema, id))
      : await this.repo.file(
          parse(uuidSchema, id),
          scope === 'RECRUITER' ? { action: 'READ_RECRUITER' } : scope ? { action: 'READ_HR' } : null,
        );
    if (f.status !== 'READY')
      throw new AppError('NOT_FOUND', 'Resume not available.');
    return {
      url: await this.storage.signedDownloadUrl(
        f.storage_bucket!,
        f.storage_path!,
        120,
        f.file_name,
        f.storage_provider,
      ),
    };
  }
}
