import { VERSION } from './versions.mjs';
import { NORMALIZATION_VERSION } from './versions.mjs';
import { acquisitionSQL } from './acquisition-sql.mjs';
import { parseOfferPage } from './page-router.mjs';
import {
  catalogueURL,
  GOV_QUERIES,
  cataloguePage,
  wfsPage,
  geojsonPage,
  gmlPage,
} from './open-land-data.mjs';
import { executionState } from './execution-state.mjs';
import { listLLMListings } from './llm-store.mjs';
import { rankTasks, taskRole } from './search-scheduler.mjs';
import { observeInventory } from './market-inventory.mjs';
import REGIONS from './classified-regions.json' with { type: 'json' };
import { normalizeOffer, documentPurpose, followOfferLink } from './offer-policy.mjs';
import { projectPacket } from './llm-context.mjs';
import { pdfOfferCandidates } from './pdf-offers.mjs';
import DISCOVERY_SEEDS from './discovery-seeds.json' with { type: 'json' };
import {
  searchProvider,
  providerURL,
  retrieveDiscovery,
  discoveryCapabilities,
} from './discovery-provider.mjs';
import { validate } from './finance.mjs';
import { evidenceDB, textHash } from './evidence.mjs';
import { STATES, SEARCH_SCHEMA, validateSearch, acquisitionEstimate } from './core.mjs';
import { SOURCE_CATALOG } from './source-catalog.mjs';
import { ownSources } from './source-registry.mjs';
import { fetchPublic, publicURL } from './network.mjs';
import { readDocument } from './crawler.mjs';
import { discoveryQueries, sitemapEntries } from './discovery.mjs';
import { BIMA_API, bimaPage, auctionDetail } from './adapters.mjs';
import { auctions } from './sources.mjs';
import { recordKey, canonicalURL, mergeListing } from './market-identity.mjs';
import { recordObservations } from './history.mjs';
import { prepareListing, renderContext, LLM_RULES } from './llm-context.mjs';
import { saveLLMSnapshot } from './llm-store.mjs';
import { postalLocation, postalCenter, distanceKm } from './geography.mjs';

const obj = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const id = { type: 'string', pattern: '^[A-Za-z0-9_-]{1,120}$' };
const url = { type: 'string', maxLength: 2000 };
export const JOB_ID_SCHEMA = obj({ job_id: id }, ['job_id']);
export const JOB_CREATE_SCHEMA = obj({
  scheduler: { type: 'string', enum: ['adaptive', 'breadth'], default: 'adaptive' },
  include_open_data: { type: 'boolean', default: true },
  title: { type: 'string', maxLength: 150, default: 'Deutschlandweite Grundstückssuche' },
  filters: { ...SEARCH_SCHEMA, default: {} },
  include_catalog: { type: 'boolean', default: true },
  include_discovery: { type: 'boolean', default: true },
  include_auctions: { type: 'boolean', default: true },
  include_classifieds: { type: 'boolean', default: true },
  source_ids: {
    type: 'array',
    items: { type: 'string', maxLength: 120 },
    maxItems: 200,
    default: [],
  },
  seed_urls: { type: 'array', items: url, maxItems: 200, default: [] },
  search_queries: {
    type: 'array',
    items: { type: 'string', maxLength: 250 },
    maxItems: 200,
    default: [],
  },
  max_requests: { type: 'integer', minimum: 1, maximum: 200000, default: 100000 },
  max_pages_per_host: { type: 'integer', minimum: 1, maximum: 100000, default: 50000 },
  max_depth: { type: 'integer', minimum: 1, maximum: 20, default: 8 },
  follow_external: { type: 'boolean', default: true },
  discover_sitemaps: { type: 'boolean', default: true },
  read_details: { type: 'boolean', default: true },
  read_pdfs: { type: 'boolean', default: false },
  discovery_mode: { type: 'string', enum: ['agent', 'server'], default: 'agent' },
});
export const JOB_RUN_SCHEMA = obj(
  {
    job_id: id,
    request_budget: { type: 'integer', minimum: 1, maximum: 30, default: 12 },
    time_budget_ms: { type: 'integer', minimum: 1000, maximum: 45000, default: 25000 },
  },
  ['job_id'],
);
export const JOB_TASK_SCHEMA = obj(
  {
    job_id: id,
    status: {
      type: 'string',
      enum: [
        'all',
        'queued',
        'working',
        'done',
        'blocked',
        'error',
        'held',
        'review',
        'waiting_agent',
        'deferred',
      ],
      default: 'all',
    },
    kind: { type: 'string', maxLength: 30, default: '' },
    offset: { type: 'integer', minimum: 0, maximum: 1000000, default: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 40 },
  },
  ['job_id'],
);
export const JOB_LIST_SCHEMA = obj({
  limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
});
export const JOB_RESULTS_SCHEMA = obj(
  {
    job_id: id,
    offset: { type: 'integer', minimum: 0, maximum: 1000000, default: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 40 },
    use: { type: 'string', enum: ['all', 'building', 'solar'], default: 'all' },
    selection: { type: 'string', enum: ['all', 'budget', 'unpriced', 'review'], default: 'all' },
    query: { type: 'string', maxLength: 150, default: '' },
    include_expired: { type: 'boolean', default: false },
    include_non_sales: { type: 'boolean', default: false },
    sort: { type: 'string', enum: ['latest', 'price', 'area', 'issues'], default: 'latest' },
    format: { type: 'string', enum: ['brief', 'raw', 'dossier'], default: 'brief' },
  },
  ['job_id'],
);
export const JOB_GET_LISTING_SCHEMA = obj(
  {
    job_id: id,
    listing_key: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    format: { type: 'string', enum: ['raw', 'dossier', 'markdown'], default: 'markdown' },
  },
  ['job_id', 'listing_key'],
);
export const JOB_FREEZE_LISTING_SCHEMA = obj(
  { job_id: id, listing_key: JOB_GET_LISTING_SCHEMA.properties.listing_key },
  ['job_id', 'listing_key'],
);
export const JOB_IMPORT_SCHEMA = obj(
  {
    job_id: id,
    urls: {
      type: 'array',
      minItems: 1,
      maxItems: 200,
      items: obj(
        {
          url,
          title: { type: 'string', maxLength: 250, default: '' },
          discovered_via: { type: 'string', maxLength: 2000, default: '' },
          kind: { type: 'string', enum: ['page', 'sitemap', 'pdf'], default: 'page' },
        },
        ['url'],
      ),
    },
  },
  ['job_id', 'urls'],
);
export const JOB_CONTROL_SCHEMA = obj(
  {
    job_id: id,
    action: { type: 'string', enum: ['pause', 'resume', 'increase_limits'] },
    max_requests: { type: 'integer', minimum: 1, maximum: 200000 },
    max_pages_per_host: { type: 'integer', minimum: 1, maximum: 100000 },
    max_depth: { type: 'integer', minimum: 1, maximum: 20 },
  },
  ['job_id', 'action'],
);
export const JOB_RETRY_SCHEMA = obj(
  {
    job_id: id,
    include_blocked: { type: 'boolean', default: false },
    host: { type: 'string', maxLength: 250, default: '' },
  },
  ['job_id'],
);
export const JOB_DOCUMENT_SCHEMA = obj(
  {
    job_id: id,
    document_key: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    offset_chars: { type: 'integer', minimum: 0, maximum: 1000000, default: 0 },
    max_chars: { type: 'integer', minimum: 100, maximum: 16000, default: 8000 },
  },
  ['job_id', 'document_key'],
);
export const JOB_SNAPSHOT_SCHEMA = obj(
  {
    job_id: id,
    offset: { type: 'integer', minimum: 0, maximum: 1000000, default: 0 },
    limit: { type: 'integer', minimum: 1, maximum: 5000, default: 1000 },
  },
  ['job_id'],
);
export const JOB_EXPORT_SCHEMA = obj(
  {
    ...JOB_RESULTS_SCHEMA.properties,
    format: { type: 'string', enum: ['jsonl', 'json', 'markdown', 'xml'], default: 'markdown' },
    max_chars: { type: 'integer', minimum: 2000, maximum: 100000, default: 24000 },
    detail: { type: 'string', enum: ['brief', 'dossier'], default: 'brief' },
  },
  ['job_id'],
);
export const PAGE_CAPTURE_SCHEMA = obj(
  {
    job_id: id,
    url,
    html: { type: 'string', minLength: 30, maxLength: 145000 },
    captured_at: { type: 'string', maxLength: 40 },
    capture_complete: { type: 'boolean', default: false },
  },
  ['job_id', 'url', 'html'],
);
const now = () => new Date().toISOString();
async function jobRow(jobId, ctx) {
  const r = await evidenceDB(ctx)
    .prepare('SELECT * FROM search_jobs WHERE id=? AND owner_id=?')
    .bind(jobId, ctx.userId)
    .first();
  if (!r) throw new Error('Eigener Suchlauf nicht gefunden.');
  return { ...r, config: JSON.parse(r.config) };
}
function profileFor(url, title = '', via = null) {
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
export async function createSearchJob(input, ctx) {
  const o = validate(JOB_CREATE_SCHEMA, input),
    db = evidenceDB(ctx),
    filters = validateSearch(o.filters),
    config = { ...o, filters, normalization_version: NORMALIZATION_VERSION },
    created = now(),
    jobId = crypto.randomUUID();
  for (const list of [o.seed_urls, o.search_queries, o.source_ids])
    if (list.some((v) => typeof v !== 'string' || v.length > 2000))
      throw new Error('Ungültiger Quellen- oder Suchtext.');
  const count = await db
    .prepare('SELECT count(*) AS n FROM search_jobs WHERE owner_id=?')
    .bind(ctx.userId)
    .first();
  if (count.n >= 50)
    throw new Error('Maximal 50 eigene Suchläufe. Nicht mehr benötigten Lauf gezielt löschen.');
  await db
    .prepare(
      'INSERT INTO search_jobs (id,owner_id,title,config,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)',
    )
    .bind(
      jobId,
      ctx.userId,
      o.title.trim() || 'Grundstückssuche',
      JSON.stringify(config),
      'building',
      created,
      created,
    )
    .run();
  try {
    const tasks = [];
    if (o.include_catalog && o.include_open_data)
      for (const q of GOV_QUERIES)
        tasks.push({
          kind: 'gov_catalogue',
          url: catalogueURL(q),
          profile: { id: 'govdata', name: 'GovData · öffentliche Verkaufsdaten' },
          priority: 8,
          seed: true,
          task_role: 'catalogue',
        });
    if (o.include_auctions && filters.source !== 'sale')
      for (const state of filters.state === 'all' ? Object.keys(STATES) : [filters.state])
        tasks.push({
          kind: 'zvg',
          url: 'https://www.zvg-portal.de/index.php?button=Suchen&all=1',
          state,
          priority: 0,
        });
    if (o.include_catalog) {
      let sources = [...SOURCE_CATALOG, ...(await ownSources(ctx))];
      if (o.source_ids.length) sources = sources.filter((p) => o.source_ids.includes(p.id));
      sources = sources.filter(
        (p) => p.state === 'all' || filters.state === 'all' || p.state === filters.state,
      );
      for (const p of sources)
        tasks.push({
          kind: p.id === 'bima' ? 'bima' : 'page',
          url: p.id === 'bima' ? BIMA_API : p.url,
          profile: p,
          priority: 10,
          seed: true,
        });
    }
    if (o.include_classifieds && filters.source !== 'auction') {
      const p = {
        id: 'classifieds',
        name: 'Kleinanzeigen',
        category: 'marketplace',
        curated: true,
      };
      const regionPaths =
        filters.state === 'all'
          ? ['/s-grundstuecke-garten/c207', ...REGIONS.map((r) => r.path)]
          : REGIONS.filter((r) => r.state === filters.state).map((r) => r.path);
      for (const path of regionPaths)
        tasks.push({
          kind: 'classifieds',
          url:
            'https://www.kleinanzeigen.de' +
            path.replace(
              /\/(c207[^/]*)$/,
              '/anzeige:angebote/preis:0:' + Math.ceil(filters.budget_eur) + '/$1',
            ) +
            '+grundstuecke_garten.art_s:kaufen',
          profile: p,
          priority: 10,
          seed: true,
        });
      // Full category pagination also observes offers above budget. No keyword-dependent selection.
      tasks.push({
        kind: 'classifieds',
        url: 'https://www.kleinanzeigen.de/s-grundstuecke-garten/anzeige:angebote/c207+grundstuecke_garten.art_s:kaufen',
        profile: p,
        priority: 35,
        seed: true,
      });
    }
    if (o.include_catalog && (!o.source_ids.length || o.source_ids.includes('kip')))
      for (const region of [
        'baden-wuerttemberg',
        'bayern',
        'berlin',
        'brandenburg',
        'bremen',
        'hamburg',
        'hessen',
        'mecklenburg-vorpommern',
        'niedersachsen',
        'nordrhein-westfalen',
        'rheinland-pfalz',
        'saarland',
        'sachsen',
        'sachsen-anhalt',
        'schleswig-holstein',
        'thueringen',
      ].filter(
        (region) =>
          filters.state === 'all' ||
          REGIONS.find((r) => r.state === filters.state)?.path.split('/')[2] === region,
      ))
        tasks.push({
          kind: 'page',
          url: 'https://www.kip.net/' + region,
          profile: SOURCE_CATALOG.find((p) => p.id === 'kip'),
          priority: 12,
          seed: true,
        });
    if (o.include_discovery)
      for (const seed of DISCOVERY_SEEDS)
        tasks.push({
          kind: 'page',
          url: seed.url,
          profile: profileFor(seed.url, seed.title, 'researched_seed_2026-10-08'),
          priority: 15,
          seed: true,
          discovery: seed,
        });
    if (o.include_discovery)
      for (const query of discoveryQueries(filters.state, o.search_queries))
        tasks.push({
          kind:
            o.discovery_mode === 'agent' && searchProvider(ctx.env) !== 'brave'
              ? 'agent_discovery'
              : 'discovery',
          url: providerURL(query, searchProvider(ctx.env)),
          provider: searchProvider(ctx.env),
          query,
          priority: 20,
        });
    for (const raw of o.seed_urls) {
      const u = publicURL(raw).href;
      tasks.push({
        kind: /\.pdf(?:$|\?)/i.test(u) ? 'pdf' : 'page',
        url: u,
        profile: profileFor(u),
        priority: 10,
        seed: true,
        explicit_document_request: /\.pdf(?:$|\?)/i.test(u),
      });
    }
    await enqueueTasks(jobId, tasks, ctx);
    await db
      .prepare('UPDATE search_jobs SET status=? WHERE id=? AND owner_id=?')
      .bind('ready', jobId, ctx.userId)
      .run();
  } catch (e) {
    await deleteSearchJob({ job_id: jobId }, ctx);
    throw e;
  }
  return getSearchJob({ job_id: jobId }, ctx);
}
export async function getSearchJob(input, ctx) {
  const o = validate(JOB_ID_SCHEMA, input),
    r = await jobRow(o.job_id, ctx),
    db = evidenceDB(ctx);
  const [tasks, records, docs, hosts] = await Promise.all([
    db
      .prepare(
        'SELECT status,kind,count(*) AS n FROM search_tasks WHERE job_id=? AND owner_id=? GROUP BY status,kind',
      )
      .bind(r.id, ctx.userId)
      .all(),
    db
      .prepare(
        "SELECT count(*) AS n,sum(COALESCE(json_extract(payload,'$.offer_quality.excluded_from_sale_views'),0)) AS non_sales,sum(broker) AS brokers,sum(expired) AS expired,sum(CASE WHEN asking_price IS NULL THEN 1 ELSE 0 END) AS price_open,sum(CASE WHEN building=? THEN 1 ELSE 0 END) AS building,sum(CASE WHEN solar IN (?,?) THEN 1 ELSE 0 END) AS solar FROM search_listings WHERE job_id=? AND owner_id=?",
      )
      .bind('indicated', 'indicated', 'needs_review', r.id, ctx.userId)
      .first(),
    db
      .prepare('SELECT count(*) AS n FROM search_documents WHERE job_id=? AND owner_id=?')
      .bind(r.id, ctx.userId)
      .first(),
    db
      .prepare(
        'SELECT count(DISTINCT host) AS n FROM search_tasks WHERE job_id=? AND owner_id=? AND kind NOT IN (?,?)',
      )
      .bind(r.id, ctx.userId, 'discovery', 'sitemap')
      .first(),
  ]);
  const counts = {
    queued: 0,
    working: 0,
    done: 0,
    blocked: 0,
    error: 0,
    held: 0,
    review: 0,
    waiting_agent: 0,
    deferred: 0,
  };
  for (const t of tasks.results) counts[t.status] = (counts[t.status] || 0) + t.n;
  const result = {
    job_id: r.id,
    title: r.title,
    status: r.status,
    revision: r.revision,
    filters: r.config.filters,
    limits: {
      max_requests: r.config.max_requests,
      max_pages_per_host: r.config.max_pages_per_host,
      max_depth: r.config.max_depth,
    },
    created_at: r.created_at,
    updated_at: r.updated_at,
    requests_attempted: r.requests,
    run_active: !!r.lease_token && r.lease_until > now(),
    lease_until: r.lease_until,
    frontier: counts,
    task_breakdown: tasks.results,
    records: {
      total: records.n,
      sale_candidates: records.n - (records.non_sales || 0),
      non_sales_quarantined: records.non_sales || 0,
      broker_indicated: records.brokers || 0,
      price_open: records.price_open || 0,
      expired: records.expired || 0,
      building_indicated: records.building || 0,
      solar_review: records.solar || 0,
    },
    document_windows: docs.n,
    source_hosts_discovered: hosts.n,
    known_frontier_exhausted: counts.queued + counts.working === 0,
    unresolved_tasks: counts.blocked + counts.error + counts.held + counts.review,
    requires_normalization: (r.config.normalization_version || 0) < NORMALIZATION_VERSION,
    agent_queries_pending: counts.waiting_agent,
    document_policy: r.config.read_pdfs ? 'automatic_explicit_opt_in' : 'on_demand',
    market_complete: false,
    coverage_notice:
      'Die Zählung beschreibt diesen gespeicherten Arbeitsvorrat. Auch eine abgearbeitete Warteschlange beweist keine vollständige Internet- oder Marktabdeckung.',
    broker_filter_active: false,
    execution:
      'Ein Schritt läuft während des Werkzeugaufrufs. Für lange Läufe run_land_search_job wiederholen oder die automatische Fortsetzung in der offenen Website nutzen; Schließen verliert den Fortschritt nicht.',
    next_tools: counts.queued
      ? ['run_land_search_job', 'get_land_search_tasks', 'list_land_search_results']
      : [
          'get_land_search_tasks',
          'retry_land_search_job',
          'import_land_search_urls',
          'list_land_search_results',
        ],
  };
  result.queued_by_role = (
    await db
      .prepare(
        "SELECT CASE WHEN kind='record_batch' THEN 'storage' WHEN host='www.kip.net' AND url NOT GLOB '*_G[0-9]*' AND url NOT LIKE '%/bauen/grundstuecke%' THEN 'directory' ELSE COALESCE(json_extract(payload,'$.task_role'),json_extract(payload,'$.stage'),kind) END AS role,count(*) AS tasks FROM search_tasks WHERE job_id=? AND owner_id=? AND status='queued' GROUP BY role",
      )
      .bind(r.id, ctx.userId)
      .all()
  ).results;
  result.execution_summary = executionState(result);
  result.known_frontier_exhausted = result.execution_summary.known_frontier_exhausted;
  result.search_work_complete = result.execution_summary.search_work_complete;
  result.next_call = result.execution_summary.next_call;
  return result;
}
export async function listSearchJobs(input, ctx) {
  const o = validate(JOB_LIST_SCHEMA, input),
    r = await evidenceDB(ctx)
      .prepare(
        'SELECT id,title,status,requests,created_at,updated_at FROM search_jobs WHERE owner_id=? ORDER BY updated_at DESC LIMIT ?',
      )
      .bind(ctx.userId, o.limit)
      .all();
  return { jobs: r.results, limit: o.limit, market_complete: false };
}
export async function saveRecords(jobId, records, ctx, recordHistory = true) {
  const db = evidenceDB(ctx),
    job = await jobRow(jobId, ctx);
  let newRecords = 0,
    qualified = 0,
    researchLeads = 0,
    marketNew = 0,
    marketChanged = 0;
  for (const candidate of records) {
    const incoming = normalizeOffer(candidate);
    if (!incoming?.source_url || !incoming.title) continue;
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
    for (const candidate of records) {
      if (!candidate?.source_url || !candidate.title) continue;
      const event = await observeInventory(jobId, candidate, ctx);
      marketNew += event.new ? 1 : 0;
      marketChanged += event.changed ? 1 : 0;
    }
  }
  if (recordHistory && records.length)
    for (let n = 0; n < records.length; n += 250)
      await recordObservations(records.slice(n, n + 250), ctx);
  return {
    new_unique_records: newRecords,
    new_research_candidates: researchLeads,
    qualified_detail_records: qualified,
    new_market_records: marketNew,
    changed_market_records: marketChanged,
  };
}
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
  if (!job.config.read_details) return { tasks: [], skipped: 0 };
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
  const tasks = [];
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
  return { tasks, skipped };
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
    const result = await auctions(t.state, baseOptions),
      details = await planDetails(result.items, null, job, ctx);
    return {
      records: result.items,
      next: details.tasks,
      report: {
        status: 'ok',
        provider: result.provider,
        state: t.state,
        records: result.items.length,
        fetched_at: result.fetched_at,
        robots: result.robots,
        detail_refresh_skipped_fresh: details.skipped,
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
      records: t.parent_key ? [] : pdfOfferCandidates(d, t.profile),
      next,
      report: {
        status: d.metadata.ocr_required || d.metadata.text_truncated ? 'review' : 'ok',
        document_key: key,
        ...meta,
        characters: d.text.length,
        reason: d.metadata.ocr_required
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
      if (/^\\s*</.test(r.text || '')) throw new Error('GeoJSON-Dienst lieferte XML');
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
        ...candidates.flatMap((c) => c.documents || []),
      ].filter((d) => documentPurpose(d).purpose !== 'general_information'))
        next.push({
          kind: 'pdf',
          url: d.url,
          profile: t.profile,
          depth: t.depth + 1,
          priority: 70,
          parent_key: candidates.length === 1 ? await recordKey(candidates[0]) : null,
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
    for (const c of candidates)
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
    records: candidates,
    next,
    report: {
      status: warning ? 'review' : 'ok',
      reason: warning,
      original_error: parsed.original_error ?? null,
      url: r.url,
      records: candidates.length,
      fetched_at: r.fetched_at,
      robots: r.robots,
      parser: parsed.parser || 'generic_html',
      cached: !!r.cached,
      task_role: taskRole({ ...t, kind: task.kind }),
      detail_refresh_skipped_fresh: planned.skipped,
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
        const blocked = /HTTP (?:401|403|429)|Bot-|CAPTCHA|Zugriffssperre/i.test(e.message),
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
          'SELECT count(*) AS n FROM search_tasks WHERE job_id=? AND owner_id=? AND status IN (?,?,?,?)',
        )
        .bind(job.id, ctx.userId, 'error', 'blocked', 'held', 'review')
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
export async function getSearchTasks(input, ctx) {
  const o = validate(JOB_TASK_SCHEMA, input);
  await jobRow(o.job_id, ctx);
  const db = evidenceDB(ctx),
    where =
      'job_id=? AND owner_id=?' +
      (o.status === 'all' ? '' : ' AND status=?') +
      (o.kind ? ' AND kind=?' : ''),
    args = [
      o.job_id,
      ctx.userId,
      ...(o.status === 'all' ? [] : [o.status]),
      ...(o.kind ? [o.kind] : []),
    ];
  const n = await db
      .prepare('SELECT count(*) AS n FROM search_tasks WHERE ' + where)
      .bind(...args)
      .first(),
    r = await db
      .prepare(
        'SELECT task_key,url,host,kind,status,attempts,report,payload,created_at,updated_at FROM search_tasks WHERE ' +
          where +
          ' ORDER BY priority,created_at,rowid LIMIT ? OFFSET ?',
      )
      .bind(...args, o.limit, o.offset)
      .all();
  return {
    job_id: o.job_id,
    total: n.n,
    offset: o.offset,
    next_offset: o.offset + r.results.length < n.n ? o.offset + r.results.length : null,
    tasks: r.results.map(({ payload, ...r }) => ({
      ...r,
      query: JSON.parse(payload).query || null,
      report: r.report ? JSON.parse(r.report) : null,
    })),
    market_complete: false,
  };
}
function resultWhere(o, ctx, filters) {
  let where = 'job_id=? AND owner_id=?',
    args = [o.job_id, ctx.userId];
  if (!o.include_non_sales)
    where += " AND COALESCE(json_extract(payload,'$.offer_quality.excluded_from_sale_views'),0)=0";
  if (!o.include_expired) where += ' AND expired=0';
  if (o.use === 'building') where += " AND building='indicated'";
  if (o.use === 'solar') where += " AND solar IN ('indicated','needs_review')";
  if (o.selection === 'unpriced') where += ' AND asking_price IS NULL';
  if (o.selection === 'review')
    where +=
      " AND (json_array_length(json_extract(payload,'$.issues'))>0 OR json_array_length(json_extract(payload,'$.conflicts'))>0)";
  if (filters.state !== 'all') {
    where +=
      ' AND (state=?' + (filters.include_unverified_regions ? ' OR state IS NULL' : '') + ')';
    args.push(filters.state);
  }
  if (filters.source !== 'all') {
    where += ' AND source=?';
    args.push(filters.source);
  }
  if (filters.min_area_m2) {
    where += ' AND area>=?';
    args.push(filters.min_area_m2);
  }
  if (filters.max_area_m2) {
    where += ' AND area<=?';
    args.push(filters.max_area_m2);
  }
  if (filters.locality) {
    where += ' AND instr(lower(location),lower(?))>0';
    args.push(filters.locality);
  }
  if (filters.postal_prefix) {
    const code = filters.postal_prefix + '[0-9]'.repeat(5 - filters.postal_prefix.length);
    where += ' AND (location GLOB ? OR location GLOB ?)';
    args.push(code + '*', '*[^0-9]' + code + '*');
  }
  if (filters.radius_km) {
    where += " AND json_extract(payload,'$.distance_km_approx')<=?";
    args.push(filters.radius_km);
  }
  for (const [key, operator] of [
    ['auction_after', '>='],
    ['auction_before', '<='],
  ])
    if (filters[key]) {
      where +=
        " AND (source!='auction' OR json_extract(payload,'$.auction_date')" + operator + '?)';
      args.push(filters[key]);
    }
  const risks = {
    partial: ['anteil'],
    forest: ['wald', 'forst'],
    access: ['wege', 'verkehrs', 'arrondierung', 'zufahrt'],
    leasehold: ['erbbaurecht'],
    contamination: ['bodenbelastung'],
    building_duty: ['baupflicht', 'wiederverkauf'],
  };
  for (const risk of filters.excluded_risks || []) {
    const terms = risks[risk];
    where +=
      " AND NOT EXISTS (SELECT 1 FROM json_each(json_extract(payload,'$.issues')) WHERE " +
      terms.map(() => 'lower(value) LIKE ?').join(' OR ') +
      ')';
    args.push(...terms.map((t) => '%' + t + '%'));
  }
  if (o.query) {
    where += " AND (title LIKE ? ESCAPE '\\' OR location LIKE ? ESCAPE '\\')";
    const q = '%' + o.query.replace(/[\\%_]/g, (m) => '\\' + m) + '%';
    args.push(q, q);
  }
  // Coarse SQL budget filter is followed by the existing state-tax/cost model. All records remain in storage.
  if (o.selection === 'budget') {
    where += ' AND asking_price IS NOT NULL AND source=? AND asking_price<=?';
    args.push('sale', filters.budget_eur);
  }
  return { where, args };
}
export async function listSearchResults(input, ctx) {
  const o = validate(JOB_RESULTS_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    db = evidenceDB(ctx),
    { where, args } = resultWhere(o, ctx, job.config.filters),
    orders = {
      latest: 'last_seen DESC,listing_key',
      price: 'asking_price IS NULL,asking_price,listing_key',
      area: 'area IS NULL,area DESC,listing_key',
      issues: "json_array_length(json_extract(payload,'$.issues')),listing_key",
    };
  if (o.selection === 'budget' && (job.config.normalization_version || 0) < NORMALIZATION_VERSION)
    return {
      job_id: job.id,
      status: 'needs_repair',
      requires_normalization: true,
      total: 0,
      returned: 0,
      items: [],
      next_offset: null,
      market_complete: false,
      next_call: {
        name: 'groundscout',
        arguments: { action: 'repair', parameters: { job_id: job.id, limit: 40 } },
      },
    };
  const n = await db
    .prepare('SELECT count(*) AS n FROM search_listings WHERE ' + where)
    .bind(...args)
    .first();
  let rows,
    next,
    total = n.n;
  if (o.selection === 'budget') {
    const model = acquisitionSQL(job.config.filters),
      costs = model.sql,
      costArgs = [...model.args, job.config.filters.budget_eur];
    const count = await db
      .prepare(
        'SELECT count(*) AS n FROM search_listings WHERE ' + where + ' AND (' + costs + ')<=?',
      )
      .bind(...args, ...costArgs)
      .first();
    total = count.n;
    const r = await db
      .prepare(
        'SELECT payload,listing_key,first_seen,last_seen FROM search_listings WHERE ' +
          where +
          ' AND (' +
          costs +
          ')<=? ORDER BY ' +
          orders[o.sort] +
          ' LIMIT ? OFFSET ?',
      )
      .bind(...args, ...costArgs, o.limit, o.offset)
      .all();
    rows = r.results;
  } else
    rows = (
      await db
        .prepare(
          'SELECT payload,listing_key,first_seen,last_seen FROM search_listings WHERE ' +
            where +
            ' ORDER BY ' +
            orders[o.sort] +
            ' LIMIT ? OFFSET ?',
        )
        .bind(...args, o.limit, o.offset)
        .all()
    ).results;
  const items = [];
  for (const row of rows) {
    const r = normalizeOffer(JSON.parse(row.payload)),
      costs = acquisitionEstimate(r, job.config.filters);
    if (o.format === 'dossier') {
      const p = await prepareListing(r, { filters: job.config.filters });
      items.push({ market_listing_key: row.listing_key, packet: p.packet });
    } else if (o.format === 'raw')
      items.push({
        ...r,
        market_listing_key: row.listing_key,
        first_seen: row.first_seen,
        last_seen: row.last_seen,
        costs,
      });
    else
      items.push({
        market_listing_key: row.listing_key,
        title: r.title,
        location: r.location,
        state: r.state,
        source: r.source,
        provider: r.provider,
        source_url: r.source_url,
        price_kind: r.price_kind,
        asking_price_eur: r.price_eur ?? null,
        valuation_eur: r.valuation_eur ?? null,
        minimum_offer_eur: r.minimum_offer_eur ?? null,
        guide_value_eur: r.reference_value_eur ?? null,
        // Unlabeled amounts: shown as hints only, never as a purchase price.
        price_hint_eur: r.price_hint_eur ?? null,
        price_hints: (r.price_hints || []).map((h) => h.amount),
        area_m2: r.area_m2,
        building: r.building_status,
        solar: r.solar_status,
        intermediation: r.intermediation,
        issues: r.issues,
        conflicts: r.conflicts || [],
        extraction_stage: r.extraction_stage || 'index',
        expired: r.expired || false,
        costs,
        first_seen: row.first_seen,
        last_seen: row.last_seen,
        investment_verified: false,
      });
  }
  next = o.offset + items.length < total ? o.offset + items.length : null;
  return {
    job_id: job.id,
    status: job.status,
    total,
    offset: o.offset,
    returned: items.length,
    next_offset: next,
    items,
    selection: o.selection,
    use: o.use,
    requires_normalization: (job.config.normalization_version || 0) < NORMALIZATION_VERSION,
    next_call:
      (job.config.normalization_version || 0) < NORMALIZATION_VERSION
        ? {
            name: 'groundscout',
            arguments: { action: 'repair', parameters: { job_id: job.id, limit: 40 } },
          }
        : null,
    market_complete: false,
    ordering_note:
      'Sortierung beobachteter Daten. Keine Prognose des Gewinns oder gesicherter Unterbewertung; Provision und offene Projektkosten können im Budgetmodell fehlen.',
  };
}
export async function getSearchListing(input, ctx) {
  const o = validate(JOB_GET_LISTING_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    row = await evidenceDB(ctx)
      .prepare(
        'SELECT payload,first_seen,last_seen FROM search_listings WHERE job_id=? AND owner_id=? AND listing_key=?',
      )
      .bind(job.id, ctx.userId, o.listing_key)
      .first();
  if (!row) throw new Error('Anzeige in diesem eigenen Suchlauf nicht gefunden.');
  const raw = normalizeOffer(JSON.parse(row.payload));
  return {
    requires_normalization: (job.config.normalization_version || 0) < NORMALIZATION_VERSION,
    next_call: {
      name: 'groundscout',
      arguments: {
        action:
          (job.config.normalization_version || 0) < NORMALIZATION_VERSION
            ? 'repair'
            : 'freeze_listing',
        parameters:
          (job.config.normalization_version || 0) < NORMALIZATION_VERSION
            ? { job_id: job.id, limit: 40 }
            : { job_id: job.id, listing_key: o.listing_key },
      },
    },
    job_id: job.id,
    market_listing_key: o.listing_key,
    first_seen: row.first_seen,
    last_seen: row.last_seen,
    ...(o.format === 'raw'
      ? { record: raw }
      : o.format === 'markdown'
        ? {
            format: 'markdown',
            text: renderContext(
              [
                {
                  ...(await prepareListing(raw, { filters: job.config.filters })).packet,
                  market_listing_key: o.listing_key,
                },
              ],
              { manifest: { job_id: job.id, listing_key: o.listing_key } },
            ),
          }
        : { packet: (await prepareListing(raw, { filters: job.config.filters })).packet }),
    investment_verified: false,
  };
}
export async function importSearchURLs(input, ctx) {
  const o = validate(JOB_IMPORT_SCHEMA, input),
    job = await jobRow(o.job_id, ctx);
  o.urls = o.urls.map((v) => validate(JOB_IMPORT_SCHEMA.properties.urls.items, v));
  const tasks = o.urls.map((v) => {
    const u = publicURL(v.url).href;
    return {
      url: u,
      kind: v.kind,
      profile: {
        ...profileFor(u, v.title, v.discovered_via || null),
        source_type_origin: 'user_declared',
      },
      priority: 10,
      seed: true,
      discovery: {
        origin: 'user_or_model_submitted_url',
        discovered_via: v.discovered_via || null,
        link_content_verified: false,
      },
    };
  });
  const result = await enqueueTasks(job.id, tasks, ctx);
  await evidenceDB(ctx)
    .prepare(
      'UPDATE search_jobs SET status=?,updated_at=? WHERE id=? AND owner_id=? AND lease_token IS NULL AND status!=?',
    )
    .bind('ready', now(), job.id, ctx.userId, 'paused')
    .run();
  return {
    job_id: job.id,
    ...result,
    source_authority_verified: false,
    usage_note:
      'Eingetragene URLs werden erst in run_land_search_job tatsächlich gelesen; Titel und Herkunft sind Angaben, kein Nachweis.',
  };
}
export async function importRenderedPage(input, ctx) {
  const o = validate(PAGE_CAPTURE_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    u = publicURL(o.url).href,
    profile = { ...profileFor(u), source_type_origin: 'user_declared' };
  if (o.html.length < 30) throw new Error('Ein tatsächlicher HTML-/DOM-Auszug erforderlich.');
  if (o.captured_at && !Number.isFinite(Date.parse(o.captured_at)))
    throw new Error('Ungültiger behaupteter Aufnahmezeitpunkt.');
  const p = parseOfferPage(o.html, u, profile, now()),
    records = p.candidates.map((r) => ({
      ...r,
      fetched_at: null,
      submitted_at: now(),
      captured_at_claim: o.captured_at || null,
      source_capture_origin: 'user_submitted_browser_html',
      source_text_basis: 'submitted_rendered_dom',
      source_text_complete: false,
      capture_complete_claim: o.capture_complete,
      extraction_stage: 'submitted_browser',
      provenance: {
        url: u,
        extractor: 'submitted_rendered_dom',
        origin: 'user_submitted',
        retrieval_verified: false,
      },
    }));
  await saveRecords(job.id, records, ctx);
  const next = [
    ...p.links
      .filter((l) => followOfferLink(l) && (l.same_origin || job.config.follow_external))
      .map((l) => ({
        url: l.url,
        kind: 'page',
        profile: profileFor(l.url),
        depth: 1,
        priority: 45,
      })),
    ...(job.config.read_pdfs
      ? p.documents
          .filter((d) => documentPurpose(d).purpose !== 'general_information')
          .map((d) => ({ url: d.url, kind: 'pdf', profile, priority: 70 }))
      : []),
  ];
  const queued = await enqueueTasks(job.id, next, ctx);
  return {
    job_id: job.id,
    observed_submitted_records: records.length,
    ...queued,
    origin: 'user_submitted_browser_html',
    content_retrieval_verified: false,
    legal_facts_verified: false,
    source_hash: await textHash(o.html),
    notice:
      'Übergebener DOM-Inhalt wurde geparst, nicht unabhängig abgerufen. Er kann vom Nutzer oder Modell stammen und bleibt unverifiziert. Keine Aufwertung zu einem Behördennachweis.',
  };
}
export async function controlSearchJob(input, ctx) {
  const o = validate(JOB_CONTROL_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    db = evidenceDB(ctx);
  const config = { ...job.config };
  if (o.action === 'increase_limits') {
    for (const k of ['max_requests', 'max_pages_per_host', 'max_depth'])
      if (o[k] !== undefined) {
        if (o[k] < config[k]) throw new Error('Mit increase_limits nur größere Grenzen setzen.');
        config[k] = o[k];
      }
    await db
      .prepare(
        "UPDATE search_tasks SET status=?,report=NULL WHERE job_id=? AND owner_id=? AND status=? AND COALESCE(json_extract(report,'$.reason'),'')!='document_on_demand'",
      )
      .bind('queued', job.id, ctx.userId, 'held')
      .run();
  }
  await db
    .prepare(
      'UPDATE search_jobs SET config=?,status=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=?',
    )
    .bind(
      JSON.stringify(config),
      o.action === 'pause' ? 'paused' : 'ready',
      now(),
      job.id,
      ctx.userId,
    )
    .run();
  return getSearchJob({ job_id: job.id }, ctx);
}
export async function retrySearchJob(input, ctx) {
  const o = validate(JOB_RETRY_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    db = evidenceDB(ctx);
  if (job.lease_token && job.lease_until > now())
    throw new Error('Laufender Schritt: erst beenden oder pausieren.');
  const r = await db
    .prepare(
      'UPDATE search_tasks SET status=?,report=NULL WHERE job_id=? AND owner_id=? AND status IN (' +
        (o.include_blocked ? '?,?' : '?') +
        ')' +
        (o.host ? ' AND host=?' : ''),
    )
    .bind(
      'queued',
      job.id,
      ctx.userId,
      'error',
      ...(o.include_blocked ? ['blocked'] : []),
      ...(o.host ? [o.host] : []),
    )
    .run();
  await db
    .prepare('UPDATE search_jobs SET status=?,updated_at=? WHERE id=? AND owner_id=?')
    .bind('ready', now(), job.id, ctx.userId)
    .run();
  return {
    job_id: job.id,
    requeued: r.meta.changes,
    explicit_blocked_retry: o.include_blocked,
    notice:
      'Ein erneuter öffentlicher Abruf umgeht weder Anmeldung noch CAPTCHA oder Zugangsschutz.',
  };
}
export async function listSearchDocuments(input, ctx) {
  const o = validate(JOB_TASK_SCHEMA, input);
  await jobRow(o.job_id, ctx);
  const db = evidenceDB(ctx),
    n = await db
      .prepare('SELECT count(*) AS n FROM search_documents WHERE job_id=? AND owner_id=?')
      .bind(o.job_id, ctx.userId)
      .first(),
    r = await db
      .prepare(
        'SELECT document_key,source_url,page_start,payload FROM search_documents WHERE job_id=? AND owner_id=? ORDER BY source_url,page_start LIMIT ? OFFSET ?',
      )
      .bind(o.job_id, ctx.userId, o.limit, o.offset)
      .all();
  return {
    job_id: o.job_id,
    total: n.n,
    next_offset: o.offset + r.results.length < n.n ? o.offset + r.results.length : null,
    documents: r.results.map((r) => ({ ...r, metadata: JSON.parse(r.payload) })),
    untrusted_content: true,
  };
}
export async function getSearchDocument(input, ctx) {
  const o = validate(JOB_DOCUMENT_SCHEMA, input);
  await jobRow(o.job_id, ctx);
  const r = await evidenceDB(ctx)
    .prepare(
      'SELECT payload,text_content FROM search_documents WHERE job_id=? AND owner_id=? AND document_key=?',
    )
    .bind(o.job_id, ctx.userId, o.document_key)
    .first();
  if (!r) throw new Error('Eigenes Suchlauf-Dokument nicht gefunden.');
  const end = Math.min(r.text_content.length, o.offset_chars + o.max_chars);
  return {
    job_id: o.job_id,
    document_key: o.document_key,
    ...JSON.parse(r.payload),
    text: r.text_content.slice(o.offset_chars, end),
    offset_chars: o.offset_chars,
    total_chars: r.text_content.length,
    next_offset_chars: end < r.text_content.length ? end : null,
  };
}
export async function snapshotSearchJob(input, ctx) {
  const o = validate(JOB_SNAPSHOT_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    db = evidenceDB(ctx),
    r = await db
      .prepare(
        "SELECT payload FROM search_listings WHERE job_id=? AND owner_id=? AND COALESCE(json_extract(payload,'$.offer_quality.excluded_from_sale_views'),0)=0 ORDER BY listing_key LIMIT ? OFFSET ?",
      )
      .bind(job.id, ctx.userId, o.limit, o.offset)
      .all(),
    n = await db
      .prepare(
        "SELECT count(*) AS n FROM search_listings WHERE job_id=? AND owner_id=? AND COALESCE(json_extract(payload,'$.offer_quality.excluded_from_sale_views'),0)=0",
      )
      .bind(job.id, ctx.userId)
      .first(),
    summary = await getSearchJob({ job_id: job.id }, ctx);
  const raw = r.results.map((r) => JSON.parse(r.payload));
  const s = await saveLLMSnapshot(
    raw,
    {
      filters: job.config.filters,
      sources: [
        {
          provider: 'Gespeicherter deutschlandweiter Suchlauf',
          status: summary.unresolved_tasks ? 'partial' : 'ok',
          records: raw.length,
          coverage: summary,
        },
      ],
      coverage_notes: [
        'Ausschnitt ' +
          o.offset +
          ' bis ' +
          (o.offset + raw.length) +
          ' aus ' +
          n.n +
          ' beobachteten Anzeigen. Ein Suchlauf ist kein vollständiger Markt.',
      ],
    },
    ctx,
  );
  const index = await listLLMListings({ snapshot_id: s.id, limit: 20 }, ctx);
  return {
    snapshot: s,
    snapshot_scope: 'independent_search_slice',
    globally_frozen_job: false,
    index,
    job_id: job.id,
    job_total: n.n,
    offset: o.offset,
    included: raw.length,
    next_offset: o.offset + raw.length < n.n ? o.offset + raw.length : null,
    market_complete: false,
    next_call: index.items.length
      ? {
          name: 'groundscout',
          arguments: {
            action: 'plan',
            parameters: { snapshot_id: s.id, listing_key: index.items[0].listing_key },
          },
        }
      : null,
  };
}
export async function freezeSearchListing(input, ctx) {
  const o = validate(JOB_FREEZE_LISTING_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    row = await getSearchListing({ ...o, format: 'raw' }, ctx),
    snapshot = await saveLLMSnapshot(
      [normalizeOffer(row.record)],
      {
        filters: job.config.filters,
        sources: [{ provider: 'Ausgewählte gespeicherte Anzeige', status: 'partial', records: 1 }],
        coverage_notes: [
          'Einzelanzeige aus Suchlauf ' + job.id + '; kein vollständiger Suchlauf oder Markt.',
        ],
      },
      ctx,
    ),
    index = await listLLMListings({ snapshot_id: snapshot.id, limit: 1 }, ctx),
    key = index.items[0].listing_key;
  return {
    job_id: job.id,
    snapshot_id: snapshot.id,
    market_listing_key: o.listing_key,
    snapshot_listing_key: key,
    snapshot_scope: 'selected_listing',
    snapshot,
    market_complete: false,
    next_call: {
      name: 'groundscout',
      arguments: { action: 'plan', parameters: { snapshot_id: snapshot.id, listing_key: key } },
    },
  };
}
export async function exportSearchContext(input, ctx) {
  const o = validate(JOB_EXPORT_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    results = await listSearchResults(
      Object.fromEntries(
        Object.entries({ ...o, format: 'raw' }).filter(
          ([k]) => !['max_chars', 'detail'].includes(k),
        ),
      ),
      ctx,
    );
  const packets = [],
    manifest = (n) => ({
      job_id: job.id,
      job_updated_at: job.updated_at,
      total_matching: results.total,
      offset: o.offset,
      included: n,
      next_offset: o.offset + n < results.total ? o.offset + n : null,
      market_complete: false,
      live_order_may_change: true,
    });
  let minimum = null;
  if (results.status === 'needs_repair')
    return {
      ...results,
      format: 'markdown',
      text: '# Bestand zuerst aktualisieren\n\nÄltere Preis-/Flächenprojektionen müssen mit repair und dessen Cursor vollständig normalisiert werden. Dieser Abruf ist keine leere Angebotsliste.',
    };
  for (const r of results.items) {
    const p = await prepareListing(r, { filters: job.config.filters }),
      packet = { ...projectPacket(p.packet, o.detail), market_listing_key: r.market_listing_key };
    const candidate = renderContext([...packets, packet], {
      format: o.format,
      manifest: manifest(packets.length + 1),
    });
    if (candidate.length > o.max_chars) {
      minimum = candidate.length;
      break;
    }
    packets.push(packet);
  }
  const text = renderContext(packets, { format: o.format, manifest: manifest(packets.length) });
  if (text.length > o.max_chars)
    throw new Error('Zeichenbudget kleiner als Kontextmetadaten; erhöhen.');
  return {
    format: o.format,
    text,
    manifest: manifest(packets.length),
    used_chars: text.length,
    max_chars: o.max_chars,
    minimum_chars_for_next_candidate: minimum,
    no_partial_listing_cut: true,
    usage_rules: LLM_RULES,
    stable_export_note:
      'Für reproduzierbare Verwertungspläne snapshot_land_search_job verwenden; der aktive Suchlauf kann neue Anzeigen aufnehmen.',
  };
}
export async function deleteSearchJob(input, ctx) {
  const o = validate(JOB_ID_SCHEMA, input),
    db = evidenceDB(ctx);
  const r = await db
    .prepare('SELECT lease_token,lease_until FROM search_jobs WHERE id=? AND owner_id=?')
    .bind(o.job_id, ctx.userId)
    .first();
  if (r?.lease_token && r.lease_until > now())
    throw new Error('Suchschritt läuft. Erst pausieren und seinen Abschluss abwarten.');
  await db.batch(
    ['search_tasks', 'search_listings', 'search_documents', 'search_jobs'].map((table) =>
      db
        .prepare(
          'DELETE FROM ' +
            table +
            ' WHERE ' +
            (table === 'search_jobs' ? 'id' : 'job_id') +
            '=? AND owner_id=?',
        )
        .bind(o.job_id, ctx.userId),
    ),
  );
  return { job_id: o.job_id, deleted: !!r };
}

export function searchCapabilities(input = {}, ctx = {}) {
  if (Object.keys(input).length) throw new Error('Keine Parameter erwartet.');
  return {
    version: VERSION,
    source_profiles: SOURCE_CATALOG.length,
    researched_discovery_seeds: DISCOVERY_SEEDS.length,
    search: discoveryCapabilities(ctx.env),
    adapters: [
      'govdata_catalogue_to_resources',
      'official_wfs_gml_geojson',
      'adaptive_host_and_role_frontier',
      'cross_job_inventory',
      'official_zvg_state_lists',
      'official_zvg_detail',
      'classified_cards_and_pagination',
      'public_bima_json_and_pagination',
      'kip_object_cards',
      'diia_live_auctions',
      'db_property_markers',
      'classified_16_state_partitions',
      'generic_html',
      'public_json_ld_offers',
      'sitemap_indexes',
      'pdf_page_windows',
    ],
    rendered_html:
      'Companion browser capture plus import_land_rendered_page; submitted DOM remains unverified. Hosted HTTP crawler does not execute arbitrary JavaScript.',
    pdf_ocr:
      'Text extraction supported; image-only scans remain review/ocr_required. No automatic OCR claimed.',
    resumable: true,
    broker_filter_active: false,
    market_complete: false,
  };
}
