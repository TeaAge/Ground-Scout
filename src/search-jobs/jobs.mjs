// Job lifecycle: create, read, list, control, retry, delete and capabilities.
import { BIMA_API } from '../adapters.mjs';
import REGIONS from '../classified-regions.json' with { type: 'json' };
import { STATES, validateSearch } from '../core.mjs';
import { discoveryCapabilities, providerURL, searchProvider } from '../discovery-provider.mjs';
import DISCOVERY_SEEDS from '../discovery-seeds.json' with { type: 'json' };
import { discoveryQueries } from '../discovery.mjs';
import { evidenceDB } from '../evidence.mjs';
import { executionState } from '../execution-state.mjs';
import { validate } from '../finance.mjs';
import { publicURL } from '../network.mjs';
import { GOV_QUERIES, catalogueURL } from '../open-land-data.mjs';
import { SOURCE_CATALOG } from '../source-catalog.mjs';
import { ownSources } from '../source-registry.mjs';
import { NORMALIZATION_VERSION, VERSION } from '../versions.mjs';
import {
  JOB_CONTROL_SCHEMA,
  JOB_CREATE_SCHEMA,
  JOB_ID_SCHEMA,
  JOB_LIST_SCHEMA,
  JOB_RETRY_SCHEMA,
} from './schemas.mjs';
import { enqueueTasks, jobRow, now, profileFor } from './store.mjs';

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
          zvg_obj_types: o.zvg_obj_types,
          priority: 10,
        });
    if (o.include_catalog) {
      const explicitIds = new Set(o.source_ids);
      const catalogSources = explicitIds.size
        ? SOURCE_CATALOG.filter((p) => explicitIds.has(p.id))
        : SOURCE_CATALOG.filter((p) => p.default_enabled !== false && p.enabled !== false);
      const userSources = (await ownSources(ctx)).filter(
        (p) => p.enabled !== false && (!explicitIds.size || explicitIds.has(p.id)),
      );
      const sources = [...catalogSources, ...userSources].filter(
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
      const baseProfile = {
        id: 'classifieds',
        name: 'Kleinanzeigen',
        category: 'marketplace',
        curated: true,
      };
      const regionPaths =
        filters.state === 'all'
          ? ['/s-grundstuecke-garten/c207', ...REGIONS.map((r) => r.path)]
          : REGIONS.filter((r) => r.state === filters.state).map((r) => r.path);
      const categoryMap = {
        land: { paths: regionPaths, asset_class: 'land' },
        garage_buy: {
          paths: [
            '/s-garage-lagerraum/garage-kaufen/k0c197',
            '/s-garage-lagerraum/stellplatz-kaufen/k0c197',
          ],
          asset_class: 'garage_parking',
        },
        commercial: { paths: ['/s-gewerbeimmobilien/c277'], asset_class: 'commercial' },
        equipment: {
          paths: [
            '/s-nutzfahrzeuge-anhaenger/minibagger/k0c276',
            '/s-anhaenger/k0',
            '/s-baumaschinen/k0',
            '/s-seecontainer/k0',
          ],
          asset_class: 'equipment',
        },
        equipment_rental: {
          paths: [
            '/s-nutzfahrzeuge-anhaenger/minibagger/k0c276',
            '/s-anhaenger/k0',
            '/s-baumaschinen/k0',
            '/s-seecontainer/k0',
          ],
          asset_class: 'equipment_rental',
        },
      };
      // Use only robots.txt-allowed category/region paths (no /anzeige:angebote/, /preis:, or art_s filters).
      for (const category of o.classified_categories || ['land']) {
        const spec = categoryMap[category];
        if (!spec) continue;
        const p = { ...baseProfile, asset_class: spec.asset_class };
        for (const path of spec.paths)
          tasks.push({
            kind: 'classifieds',
            url: 'https://www.kleinanzeigen.de' + path,
            profile: p,
            priority: 10,
            seed: true,
          });
      }
    }
    if (o.include_catalog && o.source_ids.includes('kip'))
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
      for (const seed of DISCOVERY_SEEDS.filter(
        (seed) =>
          !seed.state ||
          seed.state === 'all' ||
          filters.state === 'all' ||
          seed.state === filters.state,
      ))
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
    background: {
      enabled: !!r.config.background,
      last_run: r.config.background_last_run ?? null,
      notice: r.config.background
        ? 'Läuft im Serverplan weiter, solange ausführbare Aufgaben offen sind und keine Grenze oder Pause greift.'
        : 'Nur bei geöffneter Seite oder durch Werkzeugaufrufe fortgesetzt.',
    },
    market_complete: false,
    coverage_notice:
      'Die Zählung beschreibt diesen gespeicherten Arbeitsvorrat. Auch eine abgearbeitete Warteschlange beweist keine vollständige Internet- oder Marktabdeckung.',
    broker_filter_active: false,
    execution: r.config.background
      ? 'Hintergrundfortsetzung aktiv: Der Server setzt den Lauf in Abständen fort. Werkzeugaufrufe und die offene Website können zusätzlich Schritte ausführen; es läuft immer nur ein Schritt gleichzeitig.'
      : 'Ein Schritt läuft während des Werkzeugaufrufs. Für lange Läufe run_land_search_job wiederholen, die automatische Fortsetzung in der offenen Website nutzen oder mit control_land_search_job action=background_on im Hintergrund fortsetzen; Schließen verliert den Fortschritt nicht.',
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
        "SELECT CASE WHEN kind='record_batch' THEN 'storage' WHEN kind IN ('gov_catalogue','wfs_capabilities') THEN 'catalogue' WHEN kind IN ('geojson','gml_offer') THEN 'feed' WHEN kind='pdf' THEN 'document' WHEN kind IN ('discovery','agent_discovery') THEN 'discovery' WHEN kind='sitemap' THEN 'directory' WHEN json_extract(payload,'$.task_role') IS NOT NULL THEN json_extract(payload,'$.task_role') WHEN host='www.kip.net' AND url NOT GLOB '*_G[0-9]*' AND url NOT LIKE '%/bauen/grundstuecke%' THEN 'directory' WHEN kind='zvg_detail' OR json_extract(payload,'$.stage')='detail' OR json_extract(payload,'$.parent_listing') IS NOT NULL THEN 'detail' ELSE 'index' END AS role,count(*) AS tasks FROM search_tasks WHERE job_id=? AND owner_id=? AND status='queued' GROUP BY role",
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
export async function controlSearchJob(input, ctx) {
  const o = validate(JOB_CONTROL_SCHEMA, input),
    job = await jobRow(o.job_id, ctx),
    db = evidenceDB(ctx);
  if (o.action === 'background_on' || o.action === 'background_off') {
    // Only the flag changes: the job's status and any running step stay untouched.
    await db
      .prepare(
        "UPDATE search_jobs SET config=json_set(config,'$.background',json(?)),revision=revision+1,updated_at=? WHERE id=? AND owner_id=?",
      )
      .bind(o.action === 'background_on' ? 'true' : 'false', now(), job.id, ctx.userId)
      .run();
    return getSearchJob({ job_id: job.id }, ctx);
  }
  if (o.action === 'increase_limits') {
    const sets = [],
      setArgs = [];
    for (const k of ['max_requests', 'max_pages_per_host', 'max_depth'])
      if (o[k] !== undefined) {
        if (o[k] < job.config[k])
          throw new Error('Mit increase_limits nur größere Grenzen setzen.');
        sets.push("'$." + k + "',?");
        setArgs.push(o[k]);
      }
    await db
      .prepare(
        "UPDATE search_tasks SET status=?,report=NULL WHERE job_id=? AND owner_id=? AND status=? AND COALESCE(json_extract(report,'$.reason'),'')!='document_on_demand'",
      )
      .bind('queued', job.id, ctx.userId, 'held')
      .run();
    await db
      .prepare(
        sets.length
          ? 'UPDATE search_jobs SET config=json_set(config,' +
              sets.join(',') +
              '),status=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=?'
          : 'UPDATE search_jobs SET status=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=?',
      )
      .bind(...setArgs, 'ready', now(), job.id, ctx.userId)
      .run();
    return getSearchJob({ job_id: job.id }, ctx);
  }
  await db
    .prepare(
      'UPDATE search_jobs SET status=?,revision=revision+1,updated_at=? WHERE id=? AND owner_id=?',
    )
    .bind(o.action === 'pause' ? 'paused' : 'ready', now(), job.id, ctx.userId)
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
      'zoll_category_and_detail',
      'vebeg_list_and_awarded_prices',
      'kleinanzeigen_multi_asset',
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
