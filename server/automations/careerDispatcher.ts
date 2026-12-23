import { StorageRepository } from '../repositories/StorageRepository.js';
import type { StorageProviderName } from '../storage/types.js';
import { getServiceClient, hasServiceClient } from '../db/supabase.js';
import { automationSettings, liveChannels, senderSettings } from './config.js';
import { sendEmail } from './providers.js';
import { isStaging } from '../security/stagingGuard.js';
interface CareerMail {
  id: string;
  recipient: string;
  /** the career event behind the message (newer databases); a new-role alert also carries the role */
  kind?: string | null;
  title?: string | null;
  postingId?: string | null;
}

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * The words of one candidate e-mail. A talent pool alert (CAREER_NEW_ROLE) names the role and links to it when CAREERS_SITE_URL is set;
 * every other message stays the general "there is an update" note. No personal details are put in any message.
 */
export function careerMailContent(job: CareerMail, careersUrl = process.env.CAREERS_SITE_URL ?? '') {
  if (job.kind === 'CAREER_NEW_ROLE' && job.title) {
    const base = careersUrl.trim().replace(/\/+$/, '');
    const link = base && job.postingId && /^[0-9a-f-]{36}$/i.test(job.postingId) ? `${base}/jobs/${job.postingId}` : '';
    const where = link ? `See the role and apply: ${link}` : 'Sign in to the Amuwa candidate portal to see the role and apply.';
    const stop = 'You get this because you joined the Amuwa talent pool. To stop these e-mails, sign in and turn off "E-mail me about new roles" in My profile.';
    return {
      subject: `A new role at Amuwa may suit you: ${job.title}`,
      text: `A new role has opened that matches your profile: ${job.title}.\n\n${where}\n\n${stop}`,
      html: `<p>A new role has opened that matches your profile: <strong>${escapeHtml(job.title)}</strong>.</p><p>${link ? `<a href="${escapeHtml(link)}">See the role and apply</a>` : escapeHtml(where)}</p><p style="color:#667085;font-size:13px">${escapeHtml(stop)}</p>`,
      template: 'candidate-new-role',
    };
  }
  return {
    subject: 'An update to your Amuwa application',
    text: 'There is an update to your recruitment journey. Sign in to the Amuwa candidate portal to review your applications and next steps.',
    html: '<p>There is an update to your recruitment journey.</p><p>Sign in to the Amuwa candidate portal to review your applications and next steps.</p>',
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
          email: { ...settings.email, cc: [], bcc: [] },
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
