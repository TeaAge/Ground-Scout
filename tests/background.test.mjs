// Background continuation: opt-in per job, runs as the job owner, respects pauses, leases and
// operator settings, and is reachable through the worker's scheduled handler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { localDatabase } from '../scripts/local-db.mjs';
import {
  createSearchJob,
  getSearchJob,
  controlSearchJob,
  listSearchResults,
} from '../src/search-jobs.mjs';
import { runBackgroundJobs, backgroundSettings } from '../src/background.mjs';
import { createWorker } from '../src/worker.mjs';

const base = 'https://www.berlin.de/gs-background-test/';
const empty = {
  include_catalog: false,
  include_auctions: false,
  include_classifieds: false,
  include_discovery: false,
  discover_sitemaps: false,
};
const page = (n) =>
  '<html><body><main><h1>Baugrundstück Seite ' +
  n +
  '</h1><p>Grundstücksfläche: 500 m² Kaufpreis: 30000 EUR. Ort 10115 Berlin.</p>' +
  (n < 4 ? '<a rel="next" href="' + base + 'pages/' + (n + 1) + '">Nächste Seite</a>' : '') +
  '</main></body></html>';

async function fixture(fn) {
  const original = globalThis.fetch,
    DB = localDatabase(),
    alice = { userId: 'alice', env: { DB } },
    bob = { userId: 'bob', env: { DB } };
  globalThis.fetch = async (raw) => {
    const u = String(raw);
    if (u.includes('cloudflare-dns.com'))
      return Response.json({ Answer: [{ type: 1, data: '8.8.8.8' }] });
    if (u.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
    return new Response(page(Number(u.split('/').pop())));
  };
  try {
    await fn({ DB, alice, bob });
  } finally {
    globalThis.fetch = original;
    DB.close();
  }
}
const job = (ctx, background) =>
  createSearchJob({ ...empty, seed_urls: [base + 'pages/1'], background }, ctx);

test('only jobs with background continuation advance, each as its own owner', () =>
  fixture(async ({ DB, alice, bob }) => {
    const on = await job(alice, true),
      off = await job(alice, false),
      other = await job(bob, true);
    assert.equal(on.background.enabled, true);
    assert.equal(off.background.enabled, false);

    const r = await runBackgroundJobs({ DB });
    assert.deepEqual(r.jobs.map((j) => j.job_id).sort(), [on.job_id, other.job_id].sort());

    const advanced = await getSearchJob({ job_id: on.job_id }, alice);
    assert.ok(advanced.requests_attempted > 0);
    assert.ok(advanced.records.total > 0);
    assert.equal(advanced.background.last_run.processed > 0, true);
    assert.equal((await getSearchJob({ job_id: off.job_id }, alice)).requests_attempted, 0);

    // Bob's job ran as Bob: Alice cannot read it, Bob sees his own results.
    await assert.rejects(() => getSearchJob({ job_id: other.job_id }, alice));
    assert.ok((await listSearchResults({ job_id: other.job_id }, bob)).total > 0);
  }));

test('background runs repeat until the known work is done, then stop picking the job', () =>
  fixture(async ({ DB, alice }) => {
    const j = await job(alice, true);
    for (let n = 0; n < 6; n++) await runBackgroundJobs({ DB, BACKGROUND_REQUESTS_PER_JOB: '2' });
    const done = await getSearchJob({ job_id: j.job_id }, alice);
    assert.equal(done.records.total, 4);
    assert.equal(done.frontier.queued, 0);
    assert.notEqual(done.status, 'ready');
    assert.deepEqual((await runBackgroundJobs({ DB })).jobs, []);
  }));

test('switching background on and off keeps the job status', () =>
  fixture(async ({ DB, alice }) => {
    const j = await job(alice, false);
    await controlSearchJob({ job_id: j.job_id, action: 'pause' }, alice);
    let s = await controlSearchJob({ job_id: j.job_id, action: 'background_on' }, alice);
    assert.equal(s.background.enabled, true);
    assert.equal(s.status, 'paused');
    // A paused job is not continued in the background.
    assert.deepEqual((await runBackgroundJobs({ DB })).jobs, []);
    await controlSearchJob({ job_id: j.job_id, action: 'resume' }, alice);
    assert.equal((await runBackgroundJobs({ DB })).jobs.length, 1);
    s = await controlSearchJob({ job_id: j.job_id, action: 'background_off' }, alice);
    assert.equal(s.background.enabled, false);
    assert.deepEqual((await runBackgroundJobs({ DB })).jobs, []);
  }));

test('a job with an active lease is left to the step that holds it', () =>
  fixture(async ({ DB, alice }) => {
    const j = await job(alice, true),
      until = new Date(Date.now() + 60000).toISOString();
    DB.prepare('UPDATE search_jobs SET lease_token=?,lease_until=? WHERE id=?')
      .bind('page-step', until, j.job_id)
      .run();
    assert.deepEqual((await runBackgroundJobs({ DB })).jobs, []);
  }));

test('operators can switch the schedule off and bound its work', async () => {
  assert.equal(backgroundSettings({ BACKGROUND_SEARCH: 'off' }).enabled, false);
  assert.deepEqual(
    backgroundSettings({
      BACKGROUND_MAX_JOBS: '500',
      BACKGROUND_TIME_BUDGET_MS: '1',
      BACKGROUND_TOTAL_TIME_BUDGET_MS: '500',
    }),
    {
      enabled: true,
      max_jobs: 20,
      requests_per_job: 12,
      time_budget_ms: 1000,
      total_time_budget_ms: 2000,
    },
  );
  await fixture(async ({ DB, alice }) => {
    await job(alice, true);
    assert.deepEqual(await runBackgroundJobs({ DB, BACKGROUND_SEARCH: 'off' }), {
      enabled: false,
      jobs: [],
    });
  });
});

test('the worker scheduled handler runs background jobs through waitUntil', () =>
  fixture(async ({ DB, alice }) => {
    const j = await job(alice, true),
      waited = [];
    const r = await createWorker().scheduled(null, { DB }, { waitUntil: (p) => waited.push(p) });
    assert.equal(waited.length, 1);
    assert.deepEqual(
      r.jobs.map((x) => x.job_id),
      [j.job_id],
    );
  }));
