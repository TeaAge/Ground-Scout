import { mkdirSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs';
import { createWorker } from '../src/worker.mjs';
import { TOOLS } from '../src/tools.mjs';
import { ACTION_SCHEMAS } from '../src/scout.mjs';
import { localDatabase } from './local-db.mjs';
import { RESALE_SCHEMA, DEVELOPMENT_SCHEMA, AUCTION_SCHEMA, USE_SCHEMA } from '../src/finance.mjs';
import { COST_CATEGORIES } from '../src/exploitation-finance.mjs';
import { createSearchJob } from '../src/search-jobs/jobs.mjs';
import { enqueueTasks, saveRecords } from '../src/search-jobs/store.mjs';
const positional = process.argv.slice(2).filter((v) => !v.startsWith('--'));
const offline = process.argv.includes('--offline');
const liveRegressions = process.argv.includes('--live-regressions');
const dir = positional[0];
let job = positional[1];
if (!dir || (!job && !offline))
  throw new Error(
    'Usage: audit-full.mjs ARTIFACT_DIRECTORY [EXISTING_OWN_JOB_ID] [--offline] [--live-regressions]',
  );
mkdirSync(dir + '/calls', { recursive: true });
const DB = localDatabase(dir + '/functions.sqlite'),
  env = { DB };
const lgsaHtml = readFileSync(
  new URL('../tests/fixtures/lgsa-detail.html', import.meta.url),
  'utf8',
);
const mapioHtml = readFileSync(
  new URL('../tests/fixtures/mapio-index.html', import.meta.url),
  'utf8',
);
const municipalHtml = `<!doctype html><html lang="de"><head><title>Baugrundstücke der Gemeinde Uedem</title></head><body><main><h1>Baugrundstücke im Baugebiet</h1><p>Die Gemeinde bietet ein Baugrundstück in 47589 Uedem, Nordrhein-Westfalen, ca. 450 m², Kaufpreis 14.500 EUR provisionsfrei direkt von der Gemeinde an. Bebauungsplan vorhanden, Erschließung zu prüfen.</p><a href="https://www.uedem.de/bauen-umwelt-wirtschaft/bauen-und-wohnen/baugrundstuecke/parzelle-7">Parzelle 7 ansehen</a></main></body></html>`;
if (offline) {
  globalThis.fetch = async (input) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(raw);
    if (u.hostname === 'dns.google' || u.hostname === 'cloudflare-dns.com') {
      const type = u.searchParams.get('type');
      const answer = type === 'AAAA' ? [] : [{ type: 1, data: '93.184.216.34' }];
      return new Response(JSON.stringify({ Status: 0, Answer: answer }), {
        status: 200,
        headers: { 'content-type': 'application/dns-json' },
      });
    }
    if (u.pathname === '/robots.txt')
      return new Response('User-agent: *\nAllow: /\n', {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    if (u.hostname.includes('lgsa.de'))
      return new Response(lgsaHtml, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    if (u.hostname.includes('mapio.net'))
      return new Response(mapioHtml, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    if (u.pathname.includes('/oparl/'))
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'https://www.uedem.de/oparl/v1.1/paper/1',
              type: 'https://schema.oparl.org/1.1/Paper',
              name: 'Grundstücksverkauf im Baugebiet Nord (B-Plan Nr. 14)',
              date: '2026-10-01',
              web: 'https://www.uedem.de/ratsinfo/paper/1',
            },
            {
              id: 'https://www.uedem.de/oparl/v1.1/paper/2',
              type: 'https://schema.oparl.org/1.1/Paper',
              name: 'Aufstellungsbeschluss Sondergebiet Freiflächen-PV Süd',
              date: '2026-10-02',
              web: 'https://www.uedem.de/ratsinfo/paper/2',
            },
          ],
          links: {},
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        },
      );
    return new Response(municipalHtml, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  };
}
if (offline && !job) {
  const ctx = { env, userId: 'local-audit' };
  const created = await createSearchJob(
    {
      title: 'Offline-Audit Suchlauf',
      include_catalog: false,
      include_open_data: false,
      include_auctions: false,
      include_classifieds: false,
      include_discovery: false,
      discover_sitemaps: false,
      read_details: false,
      max_requests: 500,
    },
    ctx,
  );
  job = created.job_id;
  const fixtures = JSON.parse(
    readFileSync(new URL('../tests/fixtures/reviewed-listings.json', import.meta.url), 'utf8'),
  );
  const now = new Date().toISOString();
  await saveRecords(
    job,
    fixtures.map((item) => {
      const raw = item.legacy_record ?? item;
      return {
        ...raw,
        fetched_at: raw.fetched_at || now,
        extraction_stage: raw.extraction_stage || 'detail',
      };
    }),
    ctx,
    true,
  );
  await enqueueTasks(
    job,
    [
      {
        kind: 'agent_discovery',
        url: 'https://www.uedem.de/bauen-umwelt-wirtschaft/bauen-und-wohnen/baugrundstuecke',
        query: 'Baugrundstück Gemeinde NRW unter 20000 EUR',
      },
    ],
    ctx,
  );
}
const worker = createWorker(() => 'local-audit');
let counter = 0;
const calls = [];
async function call(name, args = {}, scope = 'live') {
  const id = ++counter,
    started = new Date().toISOString();
  let data;
  try {
    const response = await worker.fetch(
      new Request('https://local-run.test/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      }),
      env,
    );
    data = await response.json();
    const entry = {
      id,
      name,
      action: args.action ?? null,
      scope,
      started,
      ended: new Date().toISOString(),
      http_status: response.status,
      is_error: data.result?.isError ?? true,
      file: 'calls/' + String(id).padStart(4, '0') + '.json',
    };
    calls.push(entry);
    writeFileSync(dir + '/' + entry.file, JSON.stringify({ entry, args, response: data }, null, 2));
    appendFileSync(dir + '/calls.jsonl', JSON.stringify(entry) + '\n');
    console.log(JSON.stringify(entry));
    return data.result?.structuredContent ?? {};
  } catch (e) {
    calls.push({ id, name, scope, is_error: true, message: e.message });
    console.log(JSON.stringify({ id, name, error: e.message }));
    return {};
  }
}
const facade = (action, parameters = {}, scope = 'live') =>
  call('groundscout', { action, parameters }, scope);
const defaults = (s) =>
  Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, v.default]));
const empty = {
  include_catalog: false,
  include_open_data: false,
  include_auctions: false,
  include_classifieds: false,
  include_discovery: false,
  discover_sitemaps: false,
  read_details: false,
  max_requests: 100,
};
const url = 'https://www.uedem.de/bauen-umwelt-wirtschaft/bauen-und-wohnen/baugrundstuecke';
let disposable, snap;
let preservedSnapshots = null;
try {
  const cleanup = process.argv
    .find((v) => v.startsWith('--cleanup-snapshots='))
    ?.slice('--cleanup-snapshots='.length);
  if (cleanup) {
    const manifest = JSON.parse(readFileSync(cleanup, 'utf8'));
    if (manifest.scope !== 'disposable_local_audit_snapshots' || !Array.isArray(manifest.ids))
      throw new Error('Explicit disposable audit snapshot manifest required.');
    for (const snapshot_id of manifest.ids) {
      if (typeof snapshot_id !== 'string' || !snapshot_id)
        throw new Error('Invalid disposable snapshot id.');
      await call('delete_land_llm_snapshot', { snapshot_id }, 'disposable_previous_audit_snapshot');
    }
  }
  preservedSnapshots = new Set(
    (
      await DB.prepare('SELECT id FROM llm_snapshots WHERE owner_id=?').bind('local-audit').all()
    ).results.map((r) => r.id),
  );
  if (preservedSnapshots.size > 16)
    throw new Error(
      'Insufficient snapshot quota for full audit; preserve existing user snapshots and provide explicit prior audit cleanup ids.',
    );
  let repairCursor = 0,
    repairThrough;
  do {
    const r = await facade(
      'repair',
      {
        job_id: job,
        limit: 100,
        after_rowid: repairCursor,
        ...(repairThrough ? { through_rowid: repairThrough } : {}),
      },
      'projection_repair',
    );
    if (r.next_after_rowid === undefined) throw new Error('Repair failed; inspect calls.');
    repairCursor = r.next_after_rowid;
    repairThrough = r.through_rowid;
  } while (repairCursor !== null);
  let inventoryCursor;
  do {
    const r = await facade(
      'repair_inventory',
      { limit: 100, ...(inventoryCursor ? { after_key: inventoryCursor } : {}) },
      'projection_repair',
    );
    if (r.next_after_key === undefined) throw new Error('Inventory repair failed; inspect calls.');
    inventoryCursor = r.next_after_key;
  } while (inventoryCursor !== null);
  await call('get_land_search_capabilities');
  await call('list_land_sources');
  await call('list_land_crawl_sources');
  await call('get_land_crawl_runs');
  await call('get_land_research_guide');
  await call('get_land_llm_guide');
  await call('get_land_llm_schema');
  await call('get_land_exploitation_guide');
  await call('plan_land_research', { budget_eur: 20000, reserve_eur: 3000 });
  for (const action of Object.keys(ACTION_SCHEMAS))
    await facade('describe', { action_name: action });
  await call('get_land_search_job', { job_id: job });
  await call('list_land_search_jobs');
  await call('get_land_search_tasks', { job_id: job, limit: 100 });
  const records = (
    await DB.prepare('SELECT payload FROM search_listings WHERE job_id=?').bind(job).all()
  ).results.map((r) => JSON.parse(r.payload));
  const selected = records
    .filter(
      (r) =>
        r.source === 'sale' &&
        !r.expired &&
        !r.offer_quality?.excluded_from_sale_views &&
        r.price_eur > 100 &&
        r.area_m2 > 0 &&
        r.budget_fit &&
        r.extraction_stage === 'detail',
    )
    .slice(0, 8);
  if (!selected.length)
    selected.push(
      ...records.filter((r) => r.price_eur > 100 && r.area_m2 > 0 && !r.expired).slice(0, 3),
    );
  writeFileSync(dir + '/selected.json', JSON.stringify(selected, null, 2));
  const first = selected[0] ?? records[0],
    key = first.market_listing_key;
  await call('list_land_search_results', { job_id: job, limit: 100, format: 'raw' });
  await call('get_land_search_listing', { job_id: job, listing_key: key, format: 'markdown' });
  await call('export_land_search_context', {
    job_id: job,
    limit: 100,
    format: 'markdown',
    detail: 'brief',
    max_chars: 100000,
  });
  await call('get_land_inventory', { limit: 100 });
  await call('get_land_inventory_events', { listing_key: key });
  await call('backfill_land_inventory', { job_id: job, limit: 100 });
  await call('get_land_market_history', { limit: 100 });
  await call('get_land_opportunities', { job_id: job, use: 'building', limit: 100 });
  await call('get_land_opportunities', { job_id: job, use: 'solar', limit: 100 });
  let cursor = 0,
    through;
  do {
    let r = await call('repair_land_search_job', {
      job_id: job,
      limit: 100,
      after_rowid: cursor,
      ...(through ? { through_rowid: through } : {}),
    });
    cursor = r.next_after_rowid;
    through = r.through_rowid;
  } while (cursor != null);
  await facade('repair_inventory', { limit: 100 });
  snap = await call('snapshot_land_search_job', { job_id: job, limit: 50 });
  const snapshot_id = snap.snapshot_id ?? snap.snapshot?.id;
  writeFileSync(dir + '/snapshot-result.json', JSON.stringify(snap, null, 2));
  if (snapshot_id) {
    const index = await call('list_land_llm_listings', { snapshot_id, limit: 50 });
    const items = index.items ?? [];
    await call('list_land_llm_snapshots');
    await call('export_land_llm_context', {
      snapshot_id,
      format: 'markdown',
      detail: 'brief',
      limit: 50,
      max_chars: 100000,
    });
    for (const item of items.slice(0, 5)) {
      const listing_key = item.listing_key ?? item.identity?.listing_key;
      if (!listing_key) continue;
      await call('get_land_llm_listing', { snapshot_id, listing_key });
      await call('get_land_llm_source', { snapshot_id, listing_key });
      const plan = await call('plan_land_exploitation', { snapshot_id, listing_key });
      for (const step of plan.steps ?? []) {
        const step_id = step.id ?? step.step_id;
        if (step_id)
          await call('get_land_exploitation_step', {
            snapshot_id,
            listing_key,
            step_id,
            strategy: plan.strategy,
          });
      }
    }
  }
  await call('assess_land', {
    budget_eur: 20000,
    candidates: selected.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.evidence ?? '',
      price_eur: r.price_eur,
      price_kind: r.price_kind === 'court_valuation' ? 'court_valuation' : 'asking_price',
      area_m2: r.area_m2,
    })),
  });
  await call('check_land_diligence', { strategy: 'resale', evidence: [] });
  await call('check_land_diligence', { strategy: 'solar_operation', evidence: [] });
  const compare = records
    .filter(
      (r) =>
        r.price_eur > 100 &&
        r.area_m2 > 0 &&
        /^\d{5}$/.test(r.postal_code ?? r.geo?.postal_code ?? '') &&
        !r.expired,
    )
    .slice(0, 5);
  const ref = (r) => ({
    price_eur: r.price_eur,
    area_m2: r.area_m2,
    postal_code: r.postal_code ?? r.geo?.postal_code,
    use: 'other',
    development: 'unknown',
    servicing: 'unknown',
    price_kind: r.price_kind === 'court_valuation' ? 'court_valuation' : 'asking_price',
    property_key: r.market_listing_key,
    source_url: r.source_url,
    date: (r.fetched_at ?? '2026-10-09').slice(0, 10),
  });
  if (compare.length >= 2)
    await call('compare_land_references', {
      target: ref(compare[0]),
      references: compare.slice(1).map(ref),
    });
  for (const [model, schema, name] of [
    ['resale', RESALE_SCHEMA, 'calculate_resale'],
    ['development', DEVELOPMENT_SCHEMA, 'calculate_development'],
    ['auction', AUCTION_SCHEMA, 'calculate_auction'],
    ['use', USE_SCHEMA, 'calculate_land_use'],
  ]) {
    await call('run_land_exploitation_model', { model, parameters: {} }, 'actual_missing_inputs');
    const parameters = defaults(schema);
    await call(name, parameters, 'hypothetical_explicit_schema_example');
    await call(
      'run_land_exploitation_model',
      { model, parameters },
      'hypothetical_explicit_schema_example',
    );
  }
  await call(
    'underwrite_land_scenario',
    { parameters: defaults(RESALE_SCHEMA), max_stress_loss_eur: 0 },
    'hypothetical_explicit_schema_example',
  );
  const cf = {
    budget_eur: 20000,
    reserve_eur: 3000,
    discount_rate_percent: 5,
    base_date: '2026-10-09',
    flows: COST_CATEGORIES.map((category) => ({
      id: category,
      date: '2026-10-09',
      category,
      amount_eur:
        category === 'purchase'
          ? -10000
          : category === 'transfer_tax'
            ? -650
            : category === 'acquisition_fees'
              ? -750
              : 0,
      note: 'Ausdrückliches Funktionsbeispiel, kein Grundstücksnachweis.',
    })),
  };
  cf.flows.push({
    id: 'exit',
    date: '2027-10-09',
    category: 'sale_proceeds',
    amount_eur: 18000,
    note: 'Hypothetischer Verkauf ohne Wertnachweis.',
  });
  await call('calculate_land_cashflows', cf, 'hypothetical_explicit_schema_example');
  await call('inspect_land_url', { url, text_chars: 8000 });
  const captured = await call('capture_land_document', { url, max_pdf_pages: 3 });
  if (offline || liveRegressions) {
    await call(
      'inspect_land_url',
      {
        url: 'https://www.lgsa.de/de/grundstuecke/grundstueckdetailseite/landwirtschafts-garten-wohnbauflaeche/517-055-5-268/',
        text_chars: 8000,
      },
      offline ? 'offline_tender_regression' : 'live_tender_regression',
    );
    await call(
      'inspect_land_url',
      { url: 'https://mapio.net/gegend-new/164723-1-3-0-a/', text_chars: 8000 },
      offline ? 'offline_index_card_regression' : 'live_index_card_regression',
    );
  }
  if (captured.id) {
    const doc = await call('get_land_document', { id: captured.id });
    const evidence = await call('link_land_evidence', {
      document_id: captured.id,
      check_id: 'permission',
      statement:
        'Die kommunale Quellseite enthält dieses Zitat; keine Aussage zur Zulässigkeit eines ausgewählten Flurstücks.',
      quote: doc.text_content?.slice(0, 150) ?? '',
    });
    if (evidence.id)
      await call('check_land_diligence', {
        evidence: [
          {
            evidence_id: evidence.id,
            check_id: 'permission',
            status: 'documented',
            note: 'Nur Textbezug; Grundstücksanwendbarkeit offen.',
          },
        ],
      });
  }
  await call(
    'import_land_document',
    {
      name: 'DURCHLAUF.md',
      text: 'Funktionslauf vom 9. Oktober 2026. Dieses eingereichte Dokument beweist keinerlei Baurecht oder Grundstückswert.',
    },
    'test_data',
  );
  await call('list_land_documents');
  const savedSource = await call(
    'save_land_crawl_source',
    { name: 'Durchlauf temporäre kommunale Quelle', url, category: 'municipality', max_pages: 1 },
    'disposable_test',
  );
  const source = savedSource.source;
  if (source?.id) {
    await call('crawl_land_source', { id: source.id, page_budget: 1 });
    await call('delete_land_crawl_source', { id: source.id }, 'disposable_test');
  }
  disposable = await call(
    'create_land_search_job',
    { ...empty, title: 'Durchlauf temporärer Funktionstest', seed_urls: [url] },
    'disposable_test',
  );
  const jid = disposable.job_id;
  if (jid) {
    await call('control_land_search_job', { job_id: jid, action: 'pause' }, 'disposable_test');
    await call('control_land_search_job', { job_id: jid, action: 'resume' }, 'disposable_test');
    await call('import_land_search_urls', {
      job_id: jid,
      urls: [{ url, title: 'Kommunale Grundstücksverkäufe Uedem' }],
    });
    await call('run_land_search_job', { job_id: jid, request_budget: 3, time_budget_ms: 15000 });
    await call('retry_land_search_job', { job_id: jid, include_blocked: false });
    const response = await fetch(url);
    const html = await response.text();
    if (response.ok)
      await call(
        'import_land_rendered_page',
        {
          job_id: jid,
          url,
          html: html.slice(0, 145000),
          captured_at: new Date().toISOString(),
          capture_complete: false,
        },
        'actual_http_html_submission_not_browser_rendering',
      );
    await call('request_land_search_document', { job_id: jid, url, title: 'Kommunale Quellseite' });
    await call('run_land_search_job', { job_id: jid, request_budget: 2, time_budget_ms: 15000 });
    const docs = await call('list_land_search_documents', { job_id: jid });
    if (docs.documents?.[0])
      await call('get_land_search_document', {
        job_id: jid,
        document_key: docs.documents[0].document_key,
        max_chars: 8000,
      });
  }
  const project = await call(
    'save_land_project',
    {
      title: 'Durchlauf temporäre Projektakte',
      data: {
        selected_listing: first,
        investment_ready: false,
        notice: 'Testakte; alle kritischen Prüfungen offen.',
      },
    },
    'disposable_test',
  );
  if (project.id) {
    await call('get_land_project', { id: project.id });
    await call('list_land_projects');
    await call('export_land_project', { id: project.id });
    await call('delete_land_project', { id: project.id }, 'disposable_test');
  }
  const saved = await call(
    'save_land_search',
    { title: 'Durchlauf temporäre Suchvorlage', filters: { budget_eur: 20000, reserve_eur: 3000 } },
    'disposable_test',
  );
  await call('list_land_searches');
  if (saved.id) await call('delete_land_search', { id: saved.id }, 'disposable_test');
  const filters = {
    source: 'sale',
    budget_eur: 20000,
    reserve_eur: 3000,
    include_public_sources: true,
    public_source_ids: ['gemeinde_seck'],
    public_page_budget: 1,
    include_registered_sources: false,
    include_classifieds: false,
  };
  await call('search_land', filters);
  const created = await call('create_land_llm_snapshot', { filters, index_limit: 5 });
  if (created.snapshot?.id ?? created.snapshot_id)
    await call(
      'delete_land_llm_snapshot',
      { snapshot_id: created.snapshot?.id ?? created.snapshot_id },
      'disposable_test',
    );
  await call('get_land_watchlist', { use: 'all', limit: 20 });
  await call('get_land_source_health', { job_id: job, limit: 20 });
  await call('export_land_diligence_brief', { job_id: job, listing_key: key });
  await call(
    'evaluate_diy_investment',
    {
      model: 'equipment_refurb_flip',
      parameters: {
        purchase_bid_eur: 1500,
        vat_mode: 'none',
        refurb_parts_eur: 250,
        transport_eur: 150,
        expected_resale_gross_eur: 3500,
        resale_tax_mode: 'kleinunternehmer_19_ustg',
        holding_days: 45,
        diy_hours: 12,
      },
    },
    'hypothetical_explicit_schema_example',
  );
  if (offline)
    await call('search_oparl_leads', {
      endpoint_url: 'https://www.uedem.de/oparl/v1.1/papers',
      use: 'all',
      max_pages: 1,
    });
  // Facade transport is separately exercised with the same real run and actual dependencies.
  const p = { job_id: job };
  for (const a of [
    'inventory',
    'watchlist',
    'jobs',
    'guide',
    'coverage',
    'source_health',
    'discovery',
    'tasks',
    'status',
    'index',
    'export',
    'opportunities',
    'documents',
    'repair',
    'backfill',
  ])
    await facade(
      a,
      ['inventory', 'watchlist', 'jobs', 'guide'].includes(a)
        ? {}
        : { ...p, ...(['index', 'export'].includes(a) ? { limit: 20, max_chars: 100000 } : {}) },
    );
  await facade('diligence_brief', { ...p, listing_key: key });
  await facade(
    'investment_model',
    { model: 'diy_pv_roof_lease', parameters: {} },
    'actual_missing_inputs',
  );
  if (offline)
    await facade('oparl_leads', {
      endpoint_url: 'https://www.uedem.de/oparl/v1.1/papers',
      use: 'all',
      max_pages: 1,
    });
  const agentTask = await DB.prepare(
    "SELECT task_key FROM search_tasks WHERE job_id=? AND kind='agent_discovery' LIMIT 1",
  )
    .bind(job)
    .first();
  if (agentTask) {
    await call(
      'accept_land_agent_discovery',
      { job_id: job, task_key: agentTask.task_key, urls: [], exhausted_query: false },
      'empty_import_no_exhaustion_claim',
    );
    await facade(
      'accept_discovery',
      { job_id: job, task_key: agentTask.task_key, urls: [], exhausted_query: false },
      'empty_import_no_exhaustion_claim',
    );
  }
  await facade('events', { listing_key: key });
  await facade('listing', { ...p, listing_key: key });
  await facade('refresh', { ...p, listing_keys: [key] });
  const frozen = await facade('freeze_listing', { ...p, listing_key: key });
  await facade('freeze', { ...p, limit: 2 });
  if (frozen.snapshot_id) {
    const args = { snapshot_id: frozen.snapshot_id, listing_key: frozen.snapshot_listing_key };
    const plan = await facade('plan', args);
    const next = plan.next_actions?.[0]?.tool_call?.arguments;
    if (next) await facade('step', next);
  }
  await facade('model', { model: 'resale', parameters: {} }, 'actual_missing_inputs');
  await facade(
    'underwrite',
    { parameters: defaults(RESALE_SCHEMA), max_stress_loss_eur: 0 },
    'hypothetical_explicit_schema_example',
  );
  await facade('cashflows', cf, 'hypothetical_explicit_schema_example');
  const newJob = await facade(
    'start',
    { ...empty, title: 'Temporärer Facade-Test', seed_urls: [url] },
    'disposable_test',
  );
  if (newJob.job_id) {
    const pp = { job_id: newJob.job_id };
    await facade('control', { ...pp, action: 'pause' });
    await facade('control', { ...pp, action: 'resume' });
    await facade('import_urls', { ...pp, urls: [{ url }] });
    await facade('continue', { ...pp, request_budget: 2, time_budget_ms: 15000 });
    await facade('retry', pp);
    await facade('request_document', { ...pp, url });
    await facade('continue', { ...pp, request_budget: 2, time_budget_ms: 15000 });
    const ds = await facade('documents', pp);
    if (ds.documents?.[0])
      await facade('document', { ...pp, document_key: ds.documents[0].document_key });
    await call('delete_land_search_job', pp, 'disposable_test');
  }
  if (jid) await call('delete_land_search_job', { job_id: jid }, 'disposable_test');
} finally {
  // Remove only snapshots created during this isolated audit. Earlier user fixtures remain untouched.
  if (preservedSnapshots) {
    const current = (
      await DB.prepare('SELECT id FROM llm_snapshots WHERE owner_id=?').bind('local-audit').all()
    ).results;
    for (const r of current)
      if (!preservedSnapshots.has(r.id))
        await call('delete_land_llm_snapshot', { snapshot_id: r.id }, 'disposable_test_cleanup');
  }
  const successful = new Set(calls.filter((c) => !c.is_error).map((c) => c.name));
  const actions = new Set(calls.filter((c) => !c.is_error && c.action).map((c) => c.action));
  writeFileSync(
    dir + '/function-coverage.json',
    JSON.stringify(
      {
        scope: offline
          ? 'Local actual worker MCP handlers with deterministic offline fixture HTTP; explicit examples are separately tagged. No production transport.'
          : 'Local actual worker MCP handlers, real public HTTP; explicit examples are separately tagged. No production transport.',
        at: new Date().toISOString(),
        calls,
        registered: TOOLS.length,
        successful: [...successful],
        uncovered: TOOLS.filter((t) => !successful.has(t.name)).map((t) => t.name),
        facade_actions_uncovered: Object.keys(ACTION_SCHEMAS).filter((a) => !actions.has(a)),
      },
      null,
      2,
    ),
  );
  DB.close();
}
