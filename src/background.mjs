// Continues search jobs on the server schedule, without an open page or tool calls.
// Only jobs whose owner switched on `background` are touched. Each job keeps its own limits,
// pauses and lease, so a background step never runs alongside a step from the page or MCP.
import { NORMALIZATION_VERSION } from './versions.mjs';
import { runSearchJob } from './search-jobs.mjs';

const DEFAULTS = {
  max_jobs: 3,
  requests_per_job: 12,
  time_budget_ms: 25000,
  total_time_budget_ms: 28000,
};

// Settings come from runtime variables so an operator can tune or stop the schedule.
export function backgroundSettings(env = {}) {
  const int = (v, fallback, min, max) => {
    const n = Number.parseInt(v, 10);
    return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  return {
    enabled: String(env.BACKGROUND_SEARCH ?? 'on').toLowerCase() !== 'off',
    max_jobs: int(env.BACKGROUND_MAX_JOBS, DEFAULTS.max_jobs, 1, 20),
    requests_per_job: int(env.BACKGROUND_REQUESTS_PER_JOB, DEFAULTS.requests_per_job, 1, 30),
    time_budget_ms: int(env.BACKGROUND_TIME_BUDGET_MS, DEFAULTS.time_budget_ms, 1000, 45000),
    total_time_budget_ms: int(
      env.BACKGROUND_TOTAL_TIME_BUDGET_MS,
      DEFAULTS.total_time_budget_ms,
      2000,
      120000,
    ),
  };
}

export async function runBackgroundJobs(env = {}, { now = () => new Date().toISOString() } = {}) {
  const settings = backgroundSettings(env);
  if (!settings.enabled || !env.DB) return { enabled: settings.enabled, jobs: [] };
  const startedAt = Date.now();
  // The only query across owners: it reads job ids and owners, then every step runs as that owner.
  // Least recently advanced first, so several owners and jobs take turns.
  const db = env.DB;
  const due = (
    await db
      .prepare(
        "SELECT id,owner_id FROM search_jobs WHERE status IN ('ready','running') AND json_extract(config,'$.background')=1 AND COALESCE(json_extract(config,'$.normalization_version'),0)>=? AND (lease_token IS NULL OR lease_until<?) ORDER BY updated_at LIMIT ?",
      )
      .bind(NORMALIZATION_VERSION, now(), settings.max_jobs)
      .all()
  ).results;
  const jobs = [];
  for (const job of due) {
    const remainingMs = settings.total_time_budget_ms - (Date.now() - startedAt);
    if (remainingMs < 1000) break;
    const stepBudgetMs = Math.min(settings.time_budget_ms, remainingMs);
    const ctx = { userId: job.owner_id, env };
    let outcome,
      failed = false;
    try {
      const r = await runSearchJob(
        {
          job_id: job.id,
          request_budget: settings.requests_per_job,
          time_budget_ms: stepBudgetMs,
        },
        ctx,
      );
      outcome = {
        job_id: job.id,
        status: r.status,
        processed: r.step?.processed ?? 0,
        reason: r.step?.reason ?? null,
      };
    } catch (e) {
      // One failing job must not stop the others; the job keeps its own error state.
      failed = true;
      console.error('GrundScout background step failed', job.id, e?.message);
      outcome = { job_id: job.id, status: 'error', processed: 0, reason: 'step_failed' };
    }
    const busy = outcome.reason === 'another_step_running' || outcome.reason === 'busy';
    if (!busy) {
      await db
        .prepare(
          failed
            ? "UPDATE search_jobs SET config=json_set(config,'$.background_last_run',json(?)),updated_at=? WHERE id=? AND owner_id=?"
            : "UPDATE search_jobs SET config=json_set(config,'$.background_last_run',json(?)) WHERE id=? AND owner_id=?",
        )
        .bind(
          JSON.stringify({
            at: now(),
            status: outcome.status,
            processed: outcome.processed,
            reason: outcome.reason,
          }),
          ...(failed ? [now()] : []),
          job.id,
          job.owner_id,
        )
        .run();
    }
    jobs.push(outcome);
  }
  return { enabled: true, jobs };
}
