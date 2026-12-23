import { StorageRepository } from '../repositories/StorageRepository.js';
import type { StorageProviderName } from '../storage/types.js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { automationSettings, liveChannels, senderSettings, type AutomationSettings } from './config.js';
import { sendEmail } from './providers.js';
import { isStaging } from '../security/stagingGuard.js';
interface CareerMail {
  id: string;
  recipient: string;
  /** the career event behind the message (newer databases); a new-role alert also carries the role */
  kind?: string | null;
  /** the new stage of a stage change, or the status of an interview (migration 20270606000200); absent on an older database */
  step?: string | null;
  title?: string | null;
  /** the candidate's name and the title of the job applied for (migration 20270606000200) */
  name?: string | null;
  role?: string | null;
  /** when HR will call (CAREER_CALL_SCHEDULED, migration 20270608000300), or the time of the interview (migration 20270608000400) */
  at?: string | null;
  postingId?: string | null;
}

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * What each candidate e-mail says, by the career event behind it (asked in the hiring meeting: the candidate should be told what happened, not
 * only that "there is an update"). Each one says what happened, what the candidate can do, and where: `page` is the page of the careers
 * website for it, linked when CAREERS_SITE_URL is set; `{role}` becomes "for the role of ...". Apart from the first name and the job title no
 * personal detail, and no result, reason or date, is put in any message: those
 * are read in the portal after signing in. An event that is not listed here keeps the general note. `KIND:STEP` is used before `KIND`.
 */
const CANDIDATE_MAILS: Record<string, { template: string; subject: string; lines: string[]; page: string; action: string; about?: string }> = {
  CAREER_WELCOME: {
    template: 'candidate-welcome', subject: 'Welcome to Amuwa Careers – Amuwa Corporation', page: '/jobs', action: 'See the open roles', about: 'your candidate account',
    lines: ['Welcome to Amuwa Careers! Your account is ready, and we are glad you are here.',
      'Here is how it works: complete your profile, choose a role that suits you and apply. It takes only a few minutes.',
      'After you apply, you can follow every step in your account, and we will e-mail you whenever something changes.',
      'If you did not create this account, you can ignore this e-mail.'],
  },
  CAREER_APPLICATION_SUBMITTED: {
    template: 'candidate-application-received', subject: 'We have received your application – Amuwa Corporation', page: '/applications', action: 'See my application',
    lines: ['Thank you for applying to Amuwa Corporation. We have received your application{role}.',
      'What happens next: our recruitment team will read your application carefully. If it moves ahead, you may get a call, an online test or a voice test, and then an interview.',
      'We will e-mail you at every step, so there is nothing more you need to do right now.'],
  },
  CAREER_CALL_SCHEDULED: {
    template: 'candidate-call-scheduled', subject: 'We will call you about your application{day} – Amuwa Corporation', page: '/applications', action: 'See my application',
    lines: ['Our recruitment team would like to speak with you about your application{role}. We will call you {when}, on the mobile number in your profile.',
      'Please keep your phone reachable, and find a quiet place if you can. If we gave you another time before, this one replaces it.'],
  },
  CAREER_TEST_INVITED: {
    template: 'candidate-test-invited', subject: 'You have an online test to take – Amuwa Corporation', page: '/assessments', action: 'Open my test',
    lines: ['Good news: the next step of your application{role} is a short online test.',
      'Before you start, please check the last date and read the instructions. Choose a quiet place with a good internet connection. The timer starts only when you press Start.',
      'All the best!'],
  },
  CAREER_TEST_SUBMITTED: {
    template: 'candidate-test-received', subject: 'We have received your online test – Amuwa Corporation', page: '/assessments', action: 'See my tests',
    lines: ['Thank you for taking the online test for your application{role}. We have received your answers.',
      'What happens next: our recruitment team will look at your test together with your application, and we will e-mail you about the next step.'],
  },
  CAREER_VOICE_TEST_REQUESTED: {
    template: 'candidate-voice-test', subject: 'You have a voice test to record – Amuwa Corporation', page: '/assessments', action: 'Record my voice test',
    lines: ['The next step of your application{role} is a short voice test. We would like to hear how you speak, and it takes about one minute.',
      'Sign in to read what to say, then record it on your phone or computer in a quiet place. You can listen to your recording before you send it.',
      'Speak naturally and take your time. All the best!'],
  },
  CAREER_VOICE_TEST_SUBMITTED: {
    template: 'candidate-voice-test-received', subject: 'We have received your voice recording – Amuwa Corporation', page: '/assessments', action: 'See my tests',
    lines: ['Thank you for recording your voice test for your application{role}. We have received it.',
      'What happens next: our recruitment team will listen to it, and we will e-mail you about the next step. You do not need to do anything now.'],
  },
  'CAREER_STAGE_CHANGED:SCREENING': {
    template: 'candidate-in-review', subject: 'Your application is being reviewed – Amuwa Corporation', page: '/applications', action: 'See my application',
    lines: ['Your application{role} has moved forward: our recruitment team is now reviewing it.',
      'What happens next: you may get a call from us, or an online test or voice test to complete. Please keep your phone reachable and check your e-mail.'],
  },
  'CAREER_STAGE_CHANGED:INTERVIEW': {
    template: 'candidate-interview-stage', subject: 'Your application has moved to the interview stage – Amuwa Corporation', page: '/applications', action: 'See my application',
    lines: ['Good news: your application{role} has moved to the interview stage.', 'What happens next: we will e-mail you about the date and time of your interview.'],
  },
  'CAREER_STAGE_CHANGED:ON_HOLD': {
    template: 'candidate-on-hold', subject: 'Your application is on hold – Amuwa Corporation', page: '/applications', action: 'See my application',
    lines: ['Your application{role} is on hold for now. This is not a final decision.',
      'You do not need to do anything. We will e-mail you as soon as there is an update. Thank you for your patience.'],
  },
  CAREER_STAGE_CHANGED: {
    template: 'candidate-status-changed', subject: 'An update on your application – Amuwa Corporation', page: '/applications', action: 'See my application',
    lines: ['There is an update on your application{role}.', 'Sign in to see where it stands now and what comes next.'],
  },
  'CAREER_INTERVIEW_UPDATED:PROPOSED': {
    template: 'candidate-interview-time', subject: 'Please confirm a time for your interview{day} – Amuwa Corporation', page: '/interviews', action: 'Answer the interview time',
    lines: ['We would like to meet you! Our recruitment team has suggested a time for your interview{role}{on}.',
      'Please sign in to see the date, the time and the place. You can accept the time, or suggest another one if it does not suit you.'],
  },
  'CAREER_INTERVIEW_UPDATED:SCHEDULED': {
    template: 'candidate-interview-booked', subject: 'Your interview is booked{day} – Amuwa Corporation', page: '/interviews', action: 'See my interview',
    lines: ['Your interview{role} is booked{on}. We look forward to meeting you.',
      'Please sign in to see the date, the time and the place, and keep a few minutes spare so you are not in a rush.',
      'All the best!'],
  },
  'CAREER_INTERVIEW_UPDATED:CANCELLED': {
    template: 'candidate-interview-cancelled', subject: 'Your interview has been cancelled{day} – Amuwa Corporation', page: '/interviews', action: 'Open my interviews',
    lines: ['We are sorry: your interview{role}{on} has been cancelled. Please do not travel for it.', 'If a new time is set, we will e-mail you.'],
  },
  'CAREER_INTERVIEW_UPDATED:COMPLETED': {
    template: 'candidate-interview-done', subject: 'Thank you for attending your interview – Amuwa Corporation', page: '/applications', action: 'See my application',
    lines: ['Thank you for attending your interview{role}. It was good to speak with you.',
      'What happens next: our recruitment team will look at your whole application together, and we will e-mail you when there is an update.'],
  },
  CAREER_INTERVIEW_UPDATED: {
    template: 'candidate-interview', subject: 'An update about your interview – Amuwa Corporation', page: '/interviews', action: 'Open my interviews',
    lines: ['There is an update about your interview{role}.', 'Please sign in to see what has changed and whether an answer from you is needed.'],
  },
  CAREER_DOCUMENT_UPDATED: {
    template: 'candidate-document', subject: 'A document needs your attention – Amuwa Corporation', page: '/documents', action: 'Open my documents',
    lines: ['Our recruitment team has asked you for a document for your application{role}, or has reviewed one you sent.', 'Please sign in to see which document it is and what to do.'],
  },
  CAREER_OFFER_UPDATED: {
    template: 'candidate-offer', subject: 'An update about your offer – Amuwa Corporation', page: '/offers', action: 'Open my offer',
    lines: ['There is an update about your offer{role}.', 'Please sign in to read it and reply.'],
  },
  CAREER_TRAINING_ENROLLED: {
    template: 'candidate-training', subject: 'Your training has been set up – Amuwa Corporation', page: '/training', action: 'See my training',
    lines: ['Your training{role} has been set up.', 'Sign in to see the training days and what each one covers.'],
  },
  CAREER_TRAINING_TEST_INVITED: {
    template: 'candidate-training-test', subject: 'You have a training test to take – Amuwa Corporation', page: '/assessments', action: 'Open my test',
    lines: ['A test for one of your training days is ready.', 'Sign in to see when it opens, and start when you are ready. All the best!'],
  },
  CAREER_PLACEMENT_APPROVED: {
    template: 'candidate-placement', subject: 'Your placement is approved – Amuwa Corporation', page: '/offers', action: 'See the details',
    lines: ['Congratulations! Your placement{role} has been approved.', 'Our HR team will share the next steps with you.'],
  },
};
const SIGN_OFF = ['Regards,', 'HR Recruitment Team', 'Amuwa Corporation'];
/**
 * Candidate and partner e-mails are no-reply (owner decision, 23 Dec 2026): each says so and points to the phone number and the e-mail address on
 * the careers website, which stay written in one place. `careersUrl` is CAREERS_SITE_URL; without it the note has no link.
 */
export function noReplyNote(careersUrl = process.env.CAREERS_SITE_URL ?? '') {
  const base = careersUrl.trim().replace(/\/+$/, '');
  const text = 'Please do not reply to this e-mail: replies are not read. To contact us, use the phone number or the e-mail address on our careers website';
  const link = base ? `${base}/company` : '';
  return link ? { text: `${text}: ${link}`, html: `${text}: <a href="${escapeHtml(link)}">${escapeHtml(link)}</a>` } : { text: `${text}.`, html: `${text}.` };
}
/**
 * Where a reply goes: back to the e-mail's own (no-reply) sender. The general EMAIL_REPLY_TO is the client team's inbox, which must not receive
 * candidates' or partners' replies. EMAIL_REPLY_TO_CAREERS can still name an inbox on purpose.
 */
export const careersReplyTo = (s: AutomationSettings): string => process.env.EMAIL_REPLY_TO_CAREERS?.trim() || s.email.fromEmail;
const automatic = (about = 'your application') => `This e-mail was sent automatically about ${about} with Amuwa Corporation.`;
/**
 * "Dear Yash,": the first name only, and only when it is plain letters. The name is typed by whoever signs up, with an address nobody has
 * verified, so a web address or a message in the name field must never reach somebody else's inbox in our words.
 */
export const greeting = (name?: string | null) => {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? '';
  return /^\p{L}[\p{L}\p{M}'’-]{1,29}$/u.test(first) ? `Dear ${first},` : 'Dear candidate,';
};
/** "on Thursday, 24 December at 11:00 am (India time)" */
const callTime = (at?: string | null) => {
  const d = at ? new Date(at) : null;
  if (!d || Number.isNaN(d.getTime())) return 'soon';
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...o }).format(d);
  return `on ${f({ weekday: 'long', day: 'numeric', month: 'long' })} at ${f({ hour: 'numeric', minute: '2-digit', hour12: true })} (India time)`;
};
const validTime = (at?: string | null) => !!at && !Number.isNaN(new Date(at).getTime());
/** ": Thu, 24 Dec, 4:30 pm" in a subject: tells two bookings apart, and Gmail then shows them as two e-mails (it groups equal subjects) */
const shortTime = (at?: string | null) =>
  validTime(at) ? `: ${new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(at!))}` : '';
const forRole = (role?: string | null) => {
  const r = (role ?? '').replace(/\s+/g, ' ').trim();
  return r ? ` for the role of ${r}` : '';
};

/**
 * The words of one candidate e-mail. A talent pool alert (CAREER_NEW_ROLE) names the role and links to it when CAREERS_SITE_URL is set;
 * the events in CANDIDATE_MAILS have their own words; anything else stays the general "there is an update" note.
 */
export function careerMailContent(job: CareerMail, careersUrl = process.env.CAREERS_SITE_URL ?? '') {
  const base = careersUrl.trim().replace(/\/+$/, '');
  const note = noReplyNote(careersUrl);
  if (job.kind === 'CAREER_NEW_ROLE' && job.title) {
    const link = base && job.postingId && /^[0-9a-f-]{36}$/i.test(job.postingId) ? `${base}/jobs/${job.postingId}` : '';
    const where = link ? `See the role and apply: ${link}` : 'Sign in to the Amuwa candidate portal to see the role and apply.';
    const stop = 'You get this because you joined the Amuwa talent pool. To stop these e-mails, sign in and turn off "E-mail me about new roles" in My profile.';
    return {
      subject: `A new role at Amuwa may suit you: ${job.title}`,
      text: `A new role has opened that matches your profile: ${job.title}.\n\n${where}\n\n${stop}\n\n${note.text}`,
      html: `<p>A new role has opened that matches your profile: <strong>${escapeHtml(job.title)}</strong>.</p><p>${link ? `<a href="${escapeHtml(link)}">See the role and apply</a>` : escapeHtml(where)}</p><p style="color:#667085;font-size:13px">${escapeHtml(stop)}</p><p style="color:#667085;font-size:13px">${note.html}</p>`,
      template: 'candidate-new-role',
    };
  }
  const m = job.kind ? CANDIDATE_MAILS[`${job.kind}:${job.step}`] ?? CANDIDATE_MAILS[job.kind] : undefined;
  if (m) {
    const link = base ? `${base}${m.page}` : '';
    const where = link ? `${m.action}: ${link}` : 'Sign in to the Amuwa candidate portal to see it.';
    const body = [greeting(job.name), ...m.lines.map((l) => l.replace('{role}', () => forRole(job.role)).replace('{when}', () => callTime(job.at)).replace('{on}', () => (validTime(job.at) ? ` ${callTime(job.at)}` : '')))];
    return {
      subject: m.subject.replace('{day}', () => shortTime(job.at)),
      text: [...body, where, SIGN_OFF.join('\n'), `${automatic(m.about)} ${note.text}`].join('\n\n'),
      html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1f2a44;max-width:560px">${body.map((l) => `<p>${escapeHtml(l)}</p>`).join('')}`
        + `<p>${link ? `<a href="${escapeHtml(link)}" style="display:inline-block;background:#0f1d3a;color:#ffffff;text-decoration:none;font-weight:600;padding:11px 20px;border-radius:8px">${escapeHtml(m.action)}</a>` : escapeHtml(where)}</p>`
        + `<p>${SIGN_OFF.map(escapeHtml).join('<br>')}</p><p style="color:#667085;font-size:13px">${escapeHtml(automatic(m.about))} ${note.html}</p></div>`,
      template: m.template,
    };
  }
  return {
    subject: 'An update to your Amuwa application',
    text: `There is an update to your recruitment journey. Sign in to the Amuwa candidate portal to review your applications and next steps.\n\n${note.text}`,
    html: `<p>There is an update to your recruitment journey.</p><p>Sign in to the Amuwa candidate portal to review your applications and next steps.</p><p style="color:#667085;font-size:13px">${note.html}</p>`,
    template: 'candidate-update',
  };
}
/** Separate opt-in from existing customer/finance automations; messages contain no candidate personal documents. */
/**
 * Are the candidate e-mails held back because a testers' list is set?
 * On the live CRM a testers' list means "not launched yet": nothing is claimed, so no job is used up for a person who would not get the message.
 * On the test site the list is always set, and every e-mail already passes the staging guard inside sendEmail (a tester receives it, anyone else
 * goes to the shared test inbox or is not sent), so the candidate e-mails can be tested there like every other e-mail.
 */
export const careerMailHeldBack = (hasTestRecipients: boolean, staging: boolean): boolean => hasTestRecipients && !staging;

export async function runCareerAutomation() {
  if (!hasServiceClient()) return { skipped: 'No service key.' };
  const db = getServiceClient();
  const expired = await db.rpc('career_expire_attempts');
  if (expired.error?.code === 'PGRST202')
    return { skipped: 'Candidate portal migration is not installed.' };
  if (expired.error)
    throw new Error('Candidate assessment maintenance failed.');
  const cleanup = await db.rpc('career_upload_cleanup');
  if (cleanup.error)
    throw new Error('Candidate upload cleanup is unavailable.');
  const storage = new StorageRepository();
  for (const file of cleanup.data as {
    id: string;
    storage_bucket: string;
    storage_provider: StorageProviderName;
    path: string;
  }[]) {
    if (
      await storage.remove(
        file.storage_bucket,
        [file.path],
        file.storage_provider,
      )
    ) {
      const purged = await db.rpc('career_upload_purged', {
        p_id: file.id,
        p_path: file.path,
      });
      if (purged.error)
        throw new Error(
          'Candidate upload cleanup status could not be recorded.',
        );
    }
  }
  // talent pool: match newly published roles to the pool (an older database without the migration simply has no such function)
  const talent = await db.rpc('career_talent_match_run');
  if (talent.error && talent.error.code !== 'PGRST202')
    throw new Error('Talent pool matching failed.');
  return runCareerMailDispatch();
}

/** Right after a change by HR or the candidate (server/app.ts): the e-mail goes out in seconds. Never throws; the 5-minute run is the safety net. */
export async function careerMailQuietly(): Promise<void> {
  try {
    await runCareerMailDispatch();
  } catch (e) {
    console.error(JSON.stringify({ level: 'error', msg: 'candidate e-mails right after a change failed', error: (e as Error)?.message }));
  }
}

/**
 * Sends the candidate e-mails that are waiting (at most 10 a run: career_mail_claim). Called by the twice-daily run above and, since
 * 23 Dec 2026, by the 5-minute run too (/internal/attendance/reminders), so that "we received your application" arrives within minutes
 * instead of at the next morning's run. Does nothing, with no database call, while CAREER_EMAIL_MODE is off; one call when nothing waits.
 * Two runs at once cannot send the same e-mail twice: the claim locks the rows it takes (for update skip locked).
 */
export async function runCareerMailDispatch() {
  const mode = process.env.CAREER_EMAIL_MODE ?? 'off';
  if (mode === 'off') return { mode };
  if (!hasServiceClient()) return { mode, skipped: 'Database is not configured.' };
  const db = getServiceClient();
  const settings = senderSettings('careers', automationSettings());
  if (mode === 'live' && !liveChannels(settings).includes('EMAIL'))
    return { mode, skipped: 'Email provider is not configured.' };
  if (careerMailHeldBack(!!settings.testRecipients, isStaging()))
    return {
      mode,
      skipped:
        'Candidate email dispatch is disabled while the global test-recipient filter is enabled.',
    };
  const claimed = await db.rpc('career_mail_claim', {
    p_live: mode === 'live',
  });
  if (claimed.error)
    throw new Error('Candidate notification queue is unavailable.');
  const jobs = claimed.data as CareerMail[];
  if (mode !== 'live') return { mode, prepared: jobs.length };
  let sent = 0;
  for (const job of jobs) {
    let success = false;
    const content = careerMailContent(job);
    try {
      const outcome = await sendEmail(
        {
          ...settings,
          mode: 'live',
          email: { ...settings.email, cc: [], bcc: [], replyTo: careersReplyTo(settings) },
        },
        { email: job.recipient, name: 'Candidate' },
        { subject: content.subject, text: content.text, html: content.html },
        undefined,
        { category: 'RECRUITMENT', application: 'CANDIDATE_PORTAL', template: content.template, idempotencyKey: `career-mail:${job.id}` },
      );
      success = outcome.ok;
      if (success) sent++;
    } catch {
      /* Ambiguous delivery outcomes require manual review, never an automatic duplicate send. */
    }
    const finished = await db.rpc('career_mail_finish', {
      p_id: job.id,
      p_sent: success,
    });
    if (finished.error)
      throw new Error('Candidate email delivery status could not be recorded.');
  }
  return { mode, sent, claimed: jobs.length };
}
