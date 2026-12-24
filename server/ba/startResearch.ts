import type { BaResearchJob } from '../../shared/contracts.js';
import { getServiceClient } from '../db/supabase.js';
import { AppError, fromDatabaseError } from '../http/errors.js';
import { n8nResearchConfig, sendToN8n, type N8nResearchConfig, type ResearchStart } from './n8nResearch.js';

/** Research runs only in n8n: with no n8n settings it refuses before a job is queued (fail closed), instead of waiting for a PC worker. */
export function researchInN8n(): N8nResearchConfig {
  const cfg = n8nResearchConfig();
  if (!cfg) throw new AppError('SERVICE_UNAVAILABLE', 'Business research is not connected on this site yet. Ask the owner to set up the n8n research settings.');
  return cfg;
}

/**
 * Starts the job just queued by the database (as the signed-in person, who may start it) in n8n. Only that job is started (ba_research_start, service key):
 * a cancelled or already started job is never sent twice. If n8n does not accept it, the job ends as failed with the reason, so nothing hangs.
 * `cancel` takes the queued job back when it cannot be started.
 */
export async function runResearchInN8n(cfg: N8nResearchConfig, job: BaResearchJob, cancel: () => Promise<unknown>): Promise<BaResearchJob> {
  const db = getServiceClient();
  const started = await db.rpc('ba_research_start', { p_job: job.id, p_worker: 'n8n' });
  if (started.error) {
    // the start function is missing until the migration runs, or refuses a client that already has its paid research: do not leave a job waiting
    await cancel().catch(() => undefined);
    throw fromDatabaseError(started.error);
  }
  if (!started.data) return job;
  const failure = await sendToN8n(cfg, started.data as ResearchStart);
  if (failure) {
    const { error } = await db.rpc('ba_research_finish', { p_job: job.id, p_status: 'FAILED', p_report: null, p_error: failure });
    if (error) throw fromDatabaseError(error);
    throw new AppError('SERVICE_UNAVAILABLE', failure);
  }
  return { ...job, status: 'IN_PROGRESS', stage: 'Researching in n8n' };
}
