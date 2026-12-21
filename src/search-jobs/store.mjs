// Shared job storage helpers: job rows, task queueing and record persistence.
import { acquisitionEstimate } from '../core.mjs';
import { evidenceDB, textHash } from '../evidence.mjs';
import { distanceKm, postalCenter, postalLocation } from '../geography.mjs';
import { recordObservations } from '../history.mjs';
import { canonicalURL, mergeListing, recordKey } from '../market-identity.mjs';
import { observeInventory } from '../market-inventory.mjs';
import { publicURL } from '../network.mjs';
import { normalizeOffer } from '../offer-policy.mjs';
import { taskRole } from '../search-scheduler.mjs';

export const now = () => new Date().toISOString();
export async function jobRow(jobId, ctx) {
  const r = await evidenceDB(ctx)
    .prepare('SELECT * FROM search_jobs WHERE id=? AND owner_id=?')
    .bind(jobId, ctx.userId)
    .first();
  if (!r) throw new Error('Eigener Suchlauf nicht gefunden.');
  return { ...r, config: JSON.parse(r.config) };
}
export function profileFor(url, title = '', via = null) {
  return {
    id: 'discovered:' + new URL(url).hostname,
    name: title || new URL(url).hostname,
    url,
    category: 'discovered_source',
    state: 'all',
    curated: false,
    source_type_origin: via ? 'retrieved_link_unverified' : 'user_declared',
    discovered_via: via,
    robots_policy: 'observe',
  };
}
export async function enqueueTasks(jobId, tasks, ctx) {
  const db = evidenceDB(ctx),
    created = now(),
    statements = [];
  for (const task of tasks) {
    let u;
    try {
      u = publicURL(task.url);
    } catch {
      continue;
    }
    const payload = {
      depth: 0,
      priority: 50,
      ...task,
      task_role: taskRole({ ...task, kind: task.kind || 'page' }),
      url: canonicalURL(u.href),
    };
    const key = await textHash(
      [
        task.kind || 'page',
        canonicalURL(u.href),
        task.state || '',
        task.kind === 'pdf' ? task.page_start || 1 : task.page_start || '',
        task.kind === 'pdf' ? '' : task.parent_key || '',
        task.batch_id || '',
      ].join('|'),
    );
    statements.push(
      db
        .prepare(
          'INSERT OR IGNORE INTO search_tasks (job_id,owner_id,task_key,url,host,kind,status,priority,payload,created_at,updated_at) VALUES (?,?,?,?,?,?,?, ?,?,?,?)',
        )
        .bind(
          jobId,
          ctx.userId,
          key,
          canonicalURL(u.href),
          u.hostname,
          task.kind || 'page',
          task.kind === 'agent_discovery' ? 'waiting_agent' : 'queued',
          payload.priority,
          JSON.stringify(payload),
          created,
          created,
        ),
    );
  }
  let inserted = 0;
  for (let n = 0; n < statements.length; n += 40) {
    const r = await db.batch(statements.slice(n, n + 40));
    inserted += r.reduce((a, v) => a + (v.meta?.changes || 0), 0);
  }
  return { added: inserted, duplicate_tasks: statements.length - inserted };
}
export async function saveRecords(jobId, records, ctx, recordHistory = true) {
  const db = evidenceDB(ctx),
    job = await jobRow(jobId, ctx);
  let newRecords = 0,
    qualified = 0,
    researchLeads = 0,
    marketNew = 0,
    marketChanged = 0;
  const normalized = [];
  for (const candidate of records) {
    const incoming = normalizeOffer(candidate);
    if (!incoming?.source_url || !incoming.title) continue;
    normalized.push(incoming);
    const key = await recordKey(incoming),
      old = await db
        .prepare(
          'SELECT payload,first_seen FROM search_listings WHERE job_id=? AND owner_id=? AND listing_key=?',
        )
        .bind(jobId, ctx.userId, key)
        .first(),
      r = normalizeOffer(mergeListing(old ? JSON.parse(old.payload) : null, incoming));
    const qualifies = (v) =>
      v.extraction_stage === 'detail' &&
      v.price_eur != null &&
      !v.price_unit_ambiguous &&
      !v.price_review_required &&
      !v.expired &&
      !v.reserved &&
      !v.source_stale &&
      !v.offer_quality?.excluded_from_sale_views &&
      acquisitionEstimate(v, job.config.filters).budget_status === 'model_only';
    newRecords += old ? 0 : 1;
    qualified += qualifies(r) && !(old && qualifies(JSON.parse(old.payload))) ? 1 : 0;
    researchLeads +=
      !old &&
      !r.offer_quality.excluded_from_sale_views &&
      !r.expired &&
      !r.reserved &&
      !r.source_stale &&
      acquisitionEstimate(r, job.config.filters).budget_status !== 'over_budget' &&
      !(r.minimum_total_price_claim_eur > job.config.filters.budget_eur)
        ? 1
        : 0;
    r.market_listing_key = key;
    r.geo = r.geo || postalLocation(r.location);
    r.distance_km_approx =
      job.config.filters.radius_km && r.geo
        ? distanceKm(postalCenter(job.config.filters.center_postal_code), r.geo)
        : null;
    await db
      .prepare(
        'INSERT INTO search_listings (job_id,owner_id,listing_key,title,location,source_url,source,state,building,solar,asking_price,valuation,area,expired,broker,payload,first_seen,last_seen) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(job_id,listing_key) DO UPDATE SET title=excluded.title,location=excluded.location,source_url=excluded.source_url,source=excluded.source,state=excluded.state,building=excluded.building,solar=excluded.solar,asking_price=excluded.asking_price,valuation=excluded.valuation,area=excluded.area,expired=excluded.expired,broker=excluded.broker,payload=excluded.payload,last_seen=excluded.last_seen',
      )
      .bind(
        jobId,
        ctx.userId,
        key,
        r.title,
        r.location || '',
        r.source_url,
        r.source || 'sale',
        r.state || null,
        r.building_status || 'unknown',
        r.solar_status || 'unknown',
        r.price_eur ?? null,
        r.valuation_eur ?? null,
        r.area_m2 ?? null,
        r.expired || r.canceled ? 1 : 0,
        r.intermediation?.broker_indicated ? 1 : 0,
        JSON.stringify(r),
        old?.first_seen || now(),
        r.fetched_at || now(),
      )
      .run();
  }
  if (recordHistory) {
    for (const incoming of normalized) {
      const event = await observeInventory(jobId, incoming, ctx);
      marketNew += event.new ? 1 : 0;
      marketChanged += event.changed ? 1 : 0;
    }
  }
  if (recordHistory && normalized.length)
    for (let n = 0; n < normalized.length; n += 250)
      await recordObservations(normalized.slice(n, n + 250), ctx);
  return {
    new_unique_records: newRecords,
    new_research_candidates: researchLeads,
    qualified_detail_records: qualified,
    new_market_records: marketNew,
    changed_market_records: marketChanged,
  };
}
