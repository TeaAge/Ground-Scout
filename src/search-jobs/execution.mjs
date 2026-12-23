// Executing queued tasks: fetching pages, parsing offers and planning detail reads.
import { auctionDetail, bimaPage } from '../adapters.mjs';
import { readDocument } from '../crawler.mjs';
import { retrieveDiscovery } from '../discovery-provider.mjs';
import { sitemapEntries } from '../discovery.mjs';
import { evidenceDB, textHash } from '../evidence.mjs';
import { validate } from '../finance.mjs';
import { canonicalURL, recordKey } from '../market-identity.mjs';
import { fetchPublic } from '../network.mjs';
import { documentPurpose, followOfferLink } from '../offer-policy.mjs';
import { cataloguePage, geojsonPage, gmlPage, wfsPage } from '../open-land-data.mjs';
import { parseOfferPage } from '../page-router.mjs';
import { pdfOfferCandidates } from '../pdf-offers.mjs';
import { rankTasks, taskRole } from '../search-scheduler.mjs';
import { auctions } from '../sources.mjs';
import { getSearchJob } from './jobs.mjs';
import { JOB_RUN_SCHEMA } from './schemas.mjs';
import { enqueueTasks, jobRow, now, profileFor, saveRecords } from './store.mjs';

async function parentRecord(jobId, key, ctx) {
  const r = await evidenceDB(ctx)
    .prepare('SELECT payload FROM search_listings WHERE job_id=? AND owner_id=? AND listing_key=?')
    .bind(jobId, ctx.userId, key)
    .first();
  return r ? JSON.parse(r.payload) : null;
}
function detailTask(r, p) {
  return {
    kind: r.id?.startsWith('zvg:') ? 'zvg_detail' : 'page',
    url: r.source_url,
    profile: p || profileFor(r.source_url, r.provider),
    depth: 1,
    priority:
      (r.price_eur ??
        r.minimum_offer_eur ??
        r.reference_value_eur ??
        r.valuation_eur ??
        Infinity) <= 20000
        ? 8
        : 40,
    priority_reason:
      'Small advertised amount/valuation prioritizes research only; no verified affordability or profit.',
    stage: 'detail',
    parent_listing: r,
  };
}
async function planDetails(records, profile, job, ctx) {
  if (!job.config.read_details) return { tasks: [], skipped: 0, hydrated: new Map() };
  const keyed = await Promise.all(
      records.map(async (r) => ({ key: await recordKey(r), record: r })),
    ),
    known = new Map(),
    db = evidenceDB(ctx);
  for (let n = 0; n < keyed.length; n += 50) {
    const keys = keyed.slice(n, n + 50).map((r) => r.key);
    if (!keys.length) continue;
    const rows = (
      await db
        .prepare(
          'SELECT listing_key,payload,origin FROM market_inventory WHERE owner_id=? AND listing_key IN (' +
            keys.map(() => '?').join(',') +
            ')',
        )
        .bind(ctx.userId, ...keys)
        .all()
    ).results;
    for (const row of rows) known.set(row.listing_key, row);
  }
  let skipped = 0;
  const tasks = [],
    hydrated = new Map();
  for (const { key, record: r } of keyed) {
    const entry = known.get(key),
      old = entry ? JSON.parse(entry.payload) : null,
      fresh =
        old &&
        entry.origin === 'retrieved' &&
        old.extraction_stage === 'detail' &&
        old.fetched_at &&
        Date.now() - Date.parse(old.fetched_at) < 7 * 86400000,
      changed =
        old &&
        ['price_eur', 'price_kind', 'area_m2', 'valuation_eur', 'auction_date', 'expired'].some(
          (k) => (old[k] ?? null) !== (r[k] ?? null),
        );
    if (fresh && !changed && !old.price_refresh_required && !r.price_review_required) {
      skipped++;
      hydrated.set(key, { ...old, hydrated_from_inventory: true });
      continue;
    }
    tasks.push({
      ...detailTask(r, profile),
      refresh: !!entry,
      priority_reason: !entry
        ? 'first_detail'
        : changed
          ? 'source_claim_changed'
          : 'detail_stale_or_incomplete',
    });
  }
  return { tasks, skipped, hydrated };
}
async function applyHydrated(records, hydrated) {
  if (!hydrated?.size) return records;
  return Promise.all(records.map(async (r) => hydrated.get(await recordKey(r)) || r));
}
async function executeTask(task, job, ctx) {
  const t = JSON.parse(task.payload),
    o = job.config,
    baseOptions = { robots_policy: o.filters.robots_policy, refresh: !!t.refresh };
  if (task.kind === 'record_batch')
    return {
      records: t.records,
      next: [],
      report: {
        status: 'ok',
        origin: 'previously_retrieved_records',
        original_task_key: t.original_task_key,
        network_request: false,
        records: t.records.length,
      },
    };
  if (task.kind === 'zvg') {
    const result = await auctions(t.state, {
        ...baseOptions,
        zvg_obj_types: t.zvg_obj_types || o.zvg_obj_types,
      }),
      details = await planDetails(result.items, null, job, ctx),
      items = await applyHydrated(result.items, details.hydrated);
    return {
      records: items,
      next: details.tasks,
      report: {
        status: 'ok',
        provider: result.provider,
        state: t.state,
        records: items.length,
        fetched_at: result.fetched_at,
        robots: result.robots,
        detail_refresh_skipped_fresh: details.skipped,
        detail_hydrated_from_inventory: details.skipped,
      },
    };
  }
  if (task.kind === 'pdf') {
    const d = await readDocument(t.url, {
        ...baseOptions,
        start_pdf_page: t.page_start || 1,
        max_pdf_pages: 10,
      }),
      key = await textHash(canonicalURL(t.url) + '|' + (t.page_start || 1));
    const meta = {
      title: d.title,
      url: d.url,
      metadata: d.metadata,
      fetched_at: d.fetched_at,
      parent_key: t.parent_key || null,
      untrusted_content: true,
      legal_facts_verified: false,
    };
    await evidenceDB(ctx)
      .prepare(
        'INSERT OR REPLACE INTO search_documents (job_id,owner_id,document_key,source_url,page_start,payload,text_content,created_at) VALUES (?,?,?,?,?,?,?,?)',
      )
      .bind(job.id, ctx.userId, key, d.url, t.page_start || 1, JSON.stringify(meta), d.text, now())
      .run();
    const next = d.metadata.next_pdf_page
      ? [{ ...t, page_start: d.metadata.next_pdf_page, priority: 75 }]
      : [];
    // A PDF can contain several unrelated objects; it is evidence material, never a synthetic combined plot.
    return {
      records:
        t.parent_key || d.metadata.encoding_corrupted ? [] : pdfOfferCandidates(d, t.profile),
      next,
      report: {
        status: d.metadata.ocr_required || d.metadata.text_truncated ? 'review' : 'ok',
        document_key: key,
        ...meta,
        characters: d.text.length,
        reason: d.metadata.encoding_corrupted
          ? 'pdf_font_encoding_corrupted_ocr_required'
          : d.metadata.ocr_required
            ? 'ocr_required'
            : d.metadata.text_truncated
              ? 'text_limit_requires_review'
              : null,
      },
    };
  }
  let r;
  try {
    r =
      task.kind === 'discovery'
        ? await retrieveDiscovery(t, baseOptions, ctx.env)
        : await fetchPublic(t.url, baseOptions);
  } catch (e) {
    if (
      task.kind === 'geojson' &&
      !t.format_fallback_attempted &&
      /HTTP (?:500|502|503)|WFS|XML/i.test(e.message)
    ) {
      const fallback = new URL(t.url);
      for (const k of [...fallback.searchParams.keys()])
        if (k.toLowerCase() === 'outputformat') fallback.searchParams.delete(k);
      return {
        records: [],
        next: [
          {
            ...t,
            url: fallback.href,
            kind: 'gml_offer',
            format_fallback_attempted: true,
            fallback_for_task_key: task.task_key,
            priority: 8,
            task_role: 'feed',
          },
        ],
        report: {
          status: 'review',
          reason: 'geojson_http_error_gml_fallback',
          original_error: e.message,
          alternate_format: 'gml_offer',
          resolved: false,
        },
      };
    }
    throw e;
  }
  let parsed;
  if (task.kind === 'discovery') {
    parsed = r.parsed;
    return {
      records: [],
      next: [
        ...parsed.next.map((n) => ({ ...n, priority: 25, depth: t.depth + 1 })),
        ...parsed.links.map((l) => ({
          url: l.url,
          kind: /\.pdf(?:$|\?)/i.test(l.url) ? 'pdf' : 'page',
          profile: profileFor(l.url, l.title, l.discovered_via),
          priority: 15,
          seed: true,
          discovery: l,
        })),
      ],
      report: {
        status: parsed.provider_result_limit_reached ? 'review' : 'ok',
        reason: parsed.provider_result_limit_reached ? 'provider_result_limit' : null,
        query: t.query,
        source_links: parsed.links.length,
        fetched_at: r.fetched_at,
        robots: r.robots,
        search_result_links: parsed.links,
        search_page_results: parsed.total_results_on_page,
        provider_result_limit_reached: parsed.provider_result_limit_reached || false,
      },
    };
  }
  if (task.kind === 'sitemap') {
    parsed = sitemapEntries(r.text || '', r.url);
    return {
      records: [],
      next: parsed.entries
        .filter((e) => e.kind === 'sitemap' || followOfferLink(e))
        .map((e) => ({
          ...e,
          profile: t.profile,
          depth: t.depth,
          priority: e.kind === 'sitemap' ? 30 : 45,
        })),
      report: {
        status: 'ok',
        locations: parsed.total_locations,
        accepted: parsed.entries.length,
        fetched_at: r.fetched_at,
      },
    };
  }
  if (task.kind === 'gov_catalogue')
    parsed = cataloguePage(JSON.parse(r.text || ''), r.url, t.profile);
  else if (task.kind === 'wfs_capabilities') parsed = wfsPage(r.text || '', r.url, t.profile);
  else if (task.kind === 'gml_offer')
    parsed = gmlPage(r.text || '', r.url, t.profile, r.fetched_at);
  else if (task.kind === 'geojson') {
    let parseError = null;
    try {
      if (/^\s*</.test(r.text || '')) throw new Error('GeoJSON-Dienst lieferte XML');
      parsed = geojsonPage(JSON.parse(r.text || ''), r.url, t.profile, r.fetched_at);
    } catch (e) {
      parseError = e;
    }
    if (parseError) {
      if (t.format_fallback_attempted) throw parseError;
      const fallback = new URL(r.url);
      for (const k of [...fallback.searchParams.keys()])
        if (k.toLowerCase() === 'outputformat') fallback.searchParams.delete(k);
      parsed = {
        candidates: [],
        next: [
          {
            ...t,
            url: fallback.href,
            kind: 'gml_offer',
            format_fallback_attempted: true,
            fallback_for_task_key: task.task_key,
            priority: 8,
            task_role: 'feed',
          },
        ],
        links: [],
        documents: [],
        parser: 'geojson_invalid_response',
        original_error: parseError.message,
        review: 'geojson_unavailable_gml_fallback',
      };
    }
  } else if (task.kind === 'bima')
    parsed = bimaPage(JSON.parse(r.text || ''), r.url, t.profile, r.fetched_at);
  else if (task.kind === 'zvg_detail') {
    const prior =
      (await parentRecord(job.id, await recordKey(t.parent_listing), ctx)) || t.parent_listing;
    const record = auctionDetail(r.text || '', prior, r.url, r.fetched_at);
    parsed = {
      candidates: [record],
      links: [],
      documents: record.documents,
      next: [],
      parser: 'official_zvg_detail',
    };
  } else if (r.text === null)
    return {
      records: [],
      next: o.read_pdfs ? [{ ...t, kind: 'pdf', priority: 70 }] : [],
      report: {
        status: 'review',
        reason: o.read_pdfs ? 'pdf_queued' : 'pdf_reading_disabled',
        fetched_at: r.fetched_at,
      },
    };
  else if (
    task.kind === 'page' &&
    canonicalURL(r.url) !== canonicalURL(t.url) &&
    !followOfferLink({ url: r.url })
  )
    return {
      records: [],
      next: [],
      report: {
        status: 'ok',
        reason: 'redirected_non_offer',
        requested_url: t.url,
        final_url: r.url,
        fetched_at: r.fetched_at,
      },
    };
  else parsed = parseOfferPage(r.text, r.url, t.profile, r.fetched_at);
  const candidates = (parsed.candidates || []).map((c) => ({
      ...c,
      ...(t.stage === 'detail' &&
      parsed.candidates.length === 1 &&
      canonicalURL(c.source_url) === canonicalURL(r.url) &&
      c.listing_identity !== 'dataset_feature'
        ? { listing_identity: 'object_url' }
        : {}),
      documents: (c.documents || []).map(documentPurpose),
      extraction_stage: t.stage || c.extraction_stage || 'index',
    })),
    next = [...(parsed.next || [])];
  const planned = await planDetails(
    candidates.filter(
      (c) =>
        c.listing_identity === 'object_url' && canonicalURL(c.source_url) !== canonicalURL(t.url),
    ),
    t.profile,
    job,
    ctx,
  );
  const hydratedCandidates = await applyHydrated(candidates, planned.hydrated);
  if (task.kind !== 'bima') {
    const links = parsed.links || [];
    for (const l of links) {
      if (!followOfferLink(l)) continue;
      if (
        candidates.some(
          (c) =>
            c.listing_identity === 'object_url' &&
            canonicalURL(c.source_url) === canonicalURL(l.url),
        )
      )
        continue;
      const external = new URL(l.url).origin !== new URL(t.url).origin,
        pagination = l.kind === 'pagination';
      if (external && !o.follow_external) continue;
      if (!pagination && t.depth >= o.max_depth) {
        next.push({
          url: l.url,
          kind: 'page',
          profile: t.profile,
          depth: t.depth + 1,
          priority: 60,
          held_reason: 'depth_limit',
        });
        continue;
      }
      next.push({
        url: l.url,
        kind: 'page',
        profile: external ? profileFor(l.url, l.title, t.url) : t.profile,
        depth: pagination ? t.depth : t.depth + 1,
        priority: pagination ? 12 : 50,
        task_role: l.kind === 'regional_directory' ? 'directory' : pagination ? 'index' : 'detail',
        stage: pagination || l.kind === 'regional_directory' ? 'index' : 'detail',
        seed: external,
      });
    }
    next.push(...planned.tasks);
    if (o.read_pdfs)
      for (const d of [
        ...(parsed.documents || []),
        ...hydratedCandidates.flatMap((c) => c.documents || []),
      ].filter((d) => documentPurpose(d).purpose !== 'general_information'))
        next.push({
          kind: 'pdf',
          url: d.url,
          profile: t.profile,
          depth: t.depth + 1,
          priority: 70,
          parent_key:
            hydratedCandidates.length === 1 ? await recordKey(hydratedCandidates[0]) : null,
        });
    if (t.seed && o.discover_sitemaps && task.kind === 'page') {
      next.push({
        kind: 'sitemap',
        url: new URL(t.url).origin + '/sitemap.xml',
        profile: t.profile,
        depth: 0,
        priority: 55,
      });
    }
  }
  if (o.read_pdfs && task.kind === 'bima')
    for (const c of hydratedCandidates)
      for (const d of (c.documents || []).filter(
        (d) => documentPurpose(d).purpose !== 'general_information',
      ))
        next.push({
          kind: 'pdf',
          url: d.url,
          profile: t.profile,
          depth: 1,
          priority: 70,
          parent_key: await recordKey(c),
        });
  const warning =
    parsed.review ||
    (parsed.extraction_limits?.listing_blocks_omitted > 0
      ? 'listing_block_limit'
      : !candidates.length && /javascript_portal/.test(t.profile?.role || '')
        ? 'javascript_rendering_needed'
        : !candidates.length && t.profile?.role === 'public_search_form_no_records_extracted'
          ? 'public_search_form_needs_adapter'
          : !candidates.length && t.stage === 'detail' && parsed.parser !== 'kip_region_directory'
            ? 'no_listing_extracted_from_detail'
            : !candidates.length &&
                !parsed.links?.length &&
                !parsed.documents?.length &&
                task.kind === 'page'
              ? 'no_offer_or_followup_extracted'
              : null);
  return {
    records: hydratedCandidates,
    next,
    report: {
      status: warning ? 'review' : 'ok',
      reason: warning,
      original_error: parsed.original_error ?? null,
      url: r.url,
      records: hydratedCandidates.length,
      fetched_at: r.fetched_at,
      robots: r.robots,
      parser: parsed.parser || 'generic_html',
      cached: !!r.cached,
      task_role: taskRole({ ...t, kind: task.kind }),
      detail_refresh_skipped_fresh: planned.skipped,
      detail_hydrated_from_inventory: planned.skipped,
      datasets: parsed.datasets || null,
      scanned_datasets: parsed.scanned_datasets ?? null,
      total_available_datasets: parsed.total_available_datasets ?? null,
      total_available_records: parsed.total_available_records ?? null,
      reported_total_claim: parsed.reported_total_claim ?? null,
      total_claim_inconsistent: parsed.total_claim_inconsistent || false,
      paging_lookahead: parsed.paging_lookahead || false,
      scanned_records: parsed.scanned_records ?? null,
      extraction_limits: parsed.extraction_limits || null,
      discovered_links: parsed.links?.length || 0,
      discovered_documents: parsed.documents?.length || 0,
      deferred_documents: (parsed.documents || []).map(documentPurpose),
      document_policy: o.read_pdfs ? 'explicit_automatic' : 'on_demand',
    },
  };
}
export async function runSearchJob(input, ctx) {
  const o = validate(JOB_RUN_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    db = evidenceDB(ctx),
    start = Date.now(),
    lease = crypto.randomUUID(),
    until = new Date(start + 150000).toISOString();
  if (job.status === 'building') throw new Error('Suchlauf wird noch angelegt.');
  if (job.status === 'paused')
    return {
      ...(await getSearchJob({ job_id: job.id }, ctx)),
      step: { processed: 0, reason: 'paused' },
    };
  const claimed = await db
    .prepare(
      'UPDATE search_jobs SET lease_token=?,lease_until=?,status=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=? AND (lease_token IS NULL OR lease_until<?)',
    )
    .bind(lease, until, 'running', now(), job.id, ctx.userId, now())
    .run();
  if (!claimed.meta.changes)
    return {
      ...(await getSearchJob({ job_id: job.id }, ctx)),
      step: { processed: 0, reason: 'another_step_running' },
    };
  let processed = 0,
    records = 0,
    added = 0,
    stepError = null;
  const reports = [];
  try {
    await db
      .prepare('UPDATE search_tasks SET status=? WHERE job_id=? AND owner_id=? AND status=?')
      .bind('queued', job.id, ctx.userId, 'working')
      .run();
    while (processed < o.request_budget && records < 150 && Date.now() - start < o.time_budget_ms) {
      const current = await jobRow(job.id, ctx);
      if (current.lease_token !== lease)
        throw new Error('Suchlauf-Sperre geändert; diesen Schritt beenden.');
      if (current.status === 'paused') break;
      const pendingStored =
        current.requests >= current.config.max_requests
          ? await db
              .prepare(
                'SELECT count(*) AS n FROM search_tasks WHERE job_id=? AND owner_id=? AND status=? AND kind=?',
              )
              .bind(job.id, ctx.userId, 'queued', 'record_batch')
              .first()
          : null;
      if (current.requests >= current.config.max_requests && !pendingStored.n) {
        await db
          .prepare('UPDATE search_jobs SET status=? WHERE id=? AND owner_id=? AND lease_token=?')
          .bind('budget_paused', job.id, ctx.userId, lease)
          .run();
        break;
      }
      const queue = await db
        .prepare(
          "WITH host_pool AS (SELECT rowid,*,CASE WHEN kind='record_batch' THEN 'storage' WHEN kind='pdf' THEN 'document' WHEN kind IN ('gov_catalogue','wfs_capabilities') THEN 'catalogue' WHEN kind IN ('geojson','gml_offer','bima') THEN 'feed' WHEN kind IN ('discovery','agent_discovery') THEN 'discovery' WHEN kind='sitemap' THEN 'directory' ELSE COALESCE(json_extract(payload,'$.task_role'),json_extract(payload,'$.stage'),'index') END AS scheduling_role,ROW_NUMBER() OVER (PARTITION BY host,kind,COALESCE(json_extract(payload,'$.task_role'),json_extract(payload,'$.stage'),kind) ORDER BY priority,created_at,rowid) AS host_role_rank FROM search_tasks WHERE job_id=? AND owner_id=? AND status=?), role_pool AS (SELECT *,ROW_NUMBER() OVER (PARTITION BY scheduling_role ORDER BY priority,host_role_rank,created_at,rowid) AS role_rank FROM host_pool WHERE host_role_rank<=3) SELECT * FROM role_pool WHERE role_rank<=32 ORDER BY priority,created_at,rowid",
        )
        .bind(job.id, ctx.userId, 'queued')
        .all();
      if (!queue.results.length) break;
      const yieldRows = (
          await db
            .prepare(
              "SELECT host,sum(CASE WHEN kind='record_batch' THEN 0 ELSE 1 END) AS requests,sum(COALESCE(json_extract(report,'$.new_research_candidates'),json_extract(report,'$.new_unique_records'),0)) AS unique_records,sum(COALESCE(json_extract(report,'$.qualified_detail_records'),0)) AS qualified FROM search_tasks WHERE job_id=? AND owner_id=? AND attempts>0 GROUP BY host",
            )
            .bind(job.id, ctx.userId)
            .all()
        ).results,
        stats = new Map(
          yieldRows.map((r) => [
            r.host,
            { requests: r.requests, unique: r.unique_records, qualified: r.qualified },
          ]),
        );
      const ordered = rankTasks(
        queue.results,
        stats,
        current.requests,
        current.config.scheduler || 'adaptive',
      );
      const hostCounts = await db
          .prepare(
            'SELECT host,count(*) AS n FROM search_tasks WHERE job_id=? AND owner_id=? AND attempts>0 AND kind!=? GROUP BY host',
          )
          .bind(job.id, ctx.userId, 'record_batch')
          .all(),
        counts = new Map(hostCounts.results.map((r) => [r.host, r.n]));
      const blocked = await db
          .prepare(
            'SELECT DISTINCT host FROM search_tasks WHERE job_id=? AND owner_id=? AND status=?',
          )
          .bind(job.id, ctx.userId, 'blocked')
          .all(),
        blockedHosts = new Set(blocked.results.map((r) => r.host));
      let next = null;
      for (const q of ordered) {
        const t = JSON.parse(q.payload);
        if (blockedHosts.has(q.host) && q.kind !== 'record_batch') {
          await db
            .prepare(
              'UPDATE search_tasks SET status=?,report=?,updated_at=? WHERE job_id=? AND owner_id=? AND task_key=?',
            )
            .bind(
              'blocked',
              JSON.stringify({ reason: 'host_access_block', status: 'blocked' }),
              now(),
              job.id,
              ctx.userId,
              q.task_key,
            )
            .run();
          continue;
        }
        if (
          q.kind !== 'record_batch' &&
          ((counts.get(q.host) || 0) >= current.config.max_pages_per_host ||
            (t.depth > current.config.max_depth && q.kind !== 'discovery' && q.kind !== 'pdf'))
        ) {
          await db
            .prepare(
              'UPDATE search_tasks SET status=?,report=?,updated_at=? WHERE job_id=? AND owner_id=? AND task_key=?',
            )
            .bind(
              'held',
              JSON.stringify({
                reason: t.depth > current.config.max_depth ? 'depth_limit' : 'host_page_limit',
                status: 'held',
              }),
              now(),
              job.id,
              ctx.userId,
              q.task_key,
            )
            .run();
          continue;
        }
        next = q;
        break;
      }
      if (!next) continue;
      await db
        .prepare(
          'UPDATE search_tasks SET status=?,attempts=attempts+1,updated_at=? WHERE job_id=? AND owner_id=? AND task_key=?',
        )
        .bind('working', now(), job.id, ctx.userId, next.task_key)
        .run();
      if (next.kind !== 'record_batch')
        await db
          .prepare(
            'UPDATE search_jobs SET requests=requests+1,updated_at=? WHERE id=? AND owner_id=? AND lease_token=?',
          )
          .bind(now(), job.id, ctx.userId, lease)
          .run();
      processed++;
      try {
        const result = await executeTask(next, current, ctx);
        if (result.records.length > 50) {
          const remainder = result.records.slice(50),
            batches = [];
          let chunk = [],
            size = 0;
          for (const record of remainder) {
            const length = JSON.stringify(record).length;
            if (chunk.length && (chunk.length >= 25 || size + length > 170000)) {
              batches.push(chunk);
              chunk = [];
              size = 0;
            }
            chunk.push(record);
            size += length;
          }
          if (chunk.length) batches.push(chunk);
          for (let i = 0; i < batches.length; i++)
            result.next.push({
              kind: 'record_batch',
              url: next.url,
              records: batches[i],
              original_task_key: next.task_key,
              batch_id: await textHash(JSON.stringify(batches[i])),
              priority: 5,
            });
          result.report.parsed_records_total = result.records.length;
          result.report.deferred_storage_records = remainder.length;
          result.records = result.records.slice(0, 50);
        }
        if (JSON.parse(next.payload).fallback_for_task_key && result.report.status === 'ok') {
          const parentKey = JSON.parse(next.payload).fallback_for_task_key,
            parent = await db
              .prepare(
                'SELECT report FROM search_tasks WHERE job_id=? AND owner_id=? AND task_key=?',
              )
              .bind(job.id, ctx.userId, parentKey)
              .first();
          if (parent)
            await db
              .prepare(
                'UPDATE search_tasks SET status=?,report=?,updated_at=? WHERE job_id=? AND owner_id=? AND task_key=?',
              )
              .bind(
                'done',
                JSON.stringify({
                  ...JSON.parse(parent.report || '{}'),
                  resolved: true,
                  resolved_by_fallback: next.task_key,
                  original_status: 'review',
                }),
                now(),
                job.id,
                ctx.userId,
                parentKey,
              )
              .run();
        }
        const saved = await saveRecords(job.id, result.records, ctx);
        Object.assign(result.report, saved, { scheduling: next.scheduling });
        const queued = await enqueueTasks(job.id, result.next, ctx);
        added += queued.added;
        records += result.records.length;
        const status = result.report.status === 'review' ? 'review' : 'done';
        await db
          .prepare(
            'UPDATE search_tasks SET status=?,report=?,updated_at=? WHERE job_id=? AND owner_id=? AND task_key=?',
          )
          .bind(status, JSON.stringify(result.report), now(), job.id, ctx.userId, next.task_key)
          .run();
        reports.push({
          url: next.url,
          kind: next.kind,
          status,
          records: result.records.length,
          queued: queued.added,
          reason: result.report.reason || null,
          ...saved,
          scheduling: next.scheduling,
        });
      } catch (e) {
        const blocked = /HTTP (?:401|403|429)|Bot-|CAPTCHA|Zugriffssperre|robots\.txt/i.test(
            e.message,
          ),
          report = {
            status: blocked ? 'blocked' : 'error',
            error: e.message,
            failed_at: now(),
            retry:
              'Nur explizit mit retry_land_search_job; keine automatische Wiederholung von Zugriffssperren.',
          };
        await db
          .prepare(
            'UPDATE search_tasks SET status=?,report=?,updated_at=? WHERE job_id=? AND owner_id=? AND task_key=?',
          )
          .bind(report.status, JSON.stringify(report), now(), job.id, ctx.userId, next.task_key)
          .run();
        reports.push({ url: next.url, kind: next.kind, ...report });
      }
    }
  } catch (e) {
    stepError = e;
    throw e;
  } finally {
    let status = 'ready',
      finalizationError = null;
    try {
      const current = await jobRow(job.id, ctx),
        queue = await db
          .prepare(
            'SELECT count(*) AS n FROM search_tasks WHERE job_id=? AND owner_id=? AND status=?',
          )
          .bind(job.id, ctx.userId, 'queued')
          .first();
      const unresolved = await db
        .prepare(
          'SELECT count(*) AS n FROM search_tasks WHERE job_id=? AND owner_id=? AND status IN (?,?,?,?,?)',
        )
        .bind(job.id, ctx.userId, 'error', 'blocked', 'held', 'review', 'waiting_agent')
        .first();
      status = ['paused', 'budget_paused'].includes(current.status)
        ? current.status
        : queue.n
          ? 'ready'
          : unresolved.n
            ? 'needs_attention'
            : 'exhausted';
    } catch (e) {
      finalizationError = e;
    }
    // Releasing our own lease must also be attempted if status reads failed. Never release another worker's lease.
    try {
      await db
        .prepare(
          "UPDATE search_jobs SET status=CASE WHEN status IN ('paused','budget_paused') THEN status ELSE ? END,lease_token=NULL,lease_until=NULL,updated_at=? WHERE id=? AND owner_id=? AND lease_token=?",
        )
        .bind(status, now(), job.id, ctx.userId, lease)
        .run();
    } catch (e) {
      finalizationError ??= e;
    }
    // Surfacing a finalization failure is deliberate; a step error that is already propagating takes precedence.
    // eslint-disable-next-line no-unsafe-finally
    if (finalizationError && !stepError) throw finalizationError;
  }

  return {
    ...(await getSearchJob({ job_id: job.id }, ctx)),
    step: {
      processed,
      observed_records: records,
      new_tasks: added,
      elapsed_ms: Date.now() - start,
      reports,
    },
  };
}
