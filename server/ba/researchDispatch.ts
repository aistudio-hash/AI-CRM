/**
 * Starts the hosted research worker (.github/workflows/research-worker.yml, GitHub Actions) when a research job is queued, so research runs
 * without an office PC. Does nothing unless RESEARCH_DISPATCH_TOKEN (a fine-grained token for this one repository with "Actions: write")
 * and RESEARCH_DISPATCH_REPO ("owner/name") are set; set them only on the staging site. A failed start never fails the request: the job
 * stays queued and any worker that is running picks it up (the page warns when none does).
 */
export async function dispatchResearchWorker(env: Record<string, string | undefined> = process.env, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const token = env.RESEARCH_DISPATCH_TOKEN?.trim(), repo = env.RESEARCH_DISPATCH_REPO?.trim();
  if (!token || !repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return false;
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${repo}/actions/workflows/research-worker.yml/dispatches`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'amuwa-crm', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: env.RESEARCH_DISPATCH_REF?.trim() || 'staging' }),
      signal: AbortSignal.timeout(5_000),
    });
    return res.status === 204;
  } catch {
    return false;
  }
}
