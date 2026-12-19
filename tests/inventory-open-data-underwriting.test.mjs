// Canonical market inventory across jobs, official open-data feeds (CKAN, WFS, GeoJSON, GML),
// the adaptive scheduler, triage and conditional underwriting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { localDatabase } from '../scripts/local-db.mjs';
import { classifiedDetail } from '../src/adapters.mjs';
import { normalizeOffer } from '../src/offer-policy.mjs';
import { mergeListing, recordKey } from '../src/market-identity.mjs';
import {
  observeInventory,
  inventoryRows,
  inventoryEvents,
  backfillInventory,
} from '../src/market-inventory.mjs';
import { geojsonPage, gmlPage, wfsPage, cataloguePage } from '../src/open-land-data.mjs';
import { selectTask } from '../src/search-scheduler.mjs';
import {
  createSearchJob,
  enqueueTasks,
  runSearchJob,
  saveRecords,
  getSearchTasks,
} from '../src/search-jobs.mjs';
import { RESALE_SCHEMA, calculateResale, calculateAuction } from '../src/finance.mjs';
import { underwrite, triage } from '../src/opportunities.mjs';
import { validateSearch } from '../src/core.mjs';
import { scout } from '../src/scout.mjs';
const fixture = (n) => readFileSync(new URL('./fixtures/open-data/' + n, import.meta.url), 'utf8'),
  profile = {
    id: 'test',
    dataset_id: 'd',
    name: 'Kommunale Verkaufsgrundstücke',
    category: 'public_seller',
  },
  url =
    'https://geoservices.krzn.de/security-proxy/services/wfs_kkle_verkaufsgrund?SERVICE=WFS&TYPENAME=gis:stra_verkaufsgrundstuecke';
const empty = {
  include_catalog: false,
  include_auctions: false,
  include_classifieds: false,
  include_discovery: false,
  discover_sitemaps: false,
};
const record = (over = {}) => ({
  id: 'ka:2345678910',
  title: 'Baugrundstück',
  source_url: 'https://www.kleinanzeigen.de/s-anzeige/test/2345678910-207-1',
  listing_identity: 'object_url',
  price_eur: 15000,
  price_kind: 'asking_price',
  area_m2: 500,
  source: 'sale',
  source_text: 'Baugrundstück 500 m² Kaufpreis 15000 EUR',
  fetched_at: '2026-10-05T00:00:00Z',
  extraction_stage: 'detail',
  issues: [],
  ...over,
});
const model = () => ({
  ...Object.fromEntries(Object.entries(RESALE_SCHEMA.properties).map(([k, v]) => [k, v.default])),
  state: 'by',
  purchase_eur: 15000,
});
async function dbFixture(fn) {
  const DB = localDatabase(),
    a = { userId: 'alice', env: { DB } },
    b = { userId: 'bob', env: { DB } };
  try {
    await fn(a, b, DB);
  } finally {
    DB.close();
  }
}
test('Actual 60 EUR/m² minimum3000 vs portal1m² is never a 60 EUR plot', () => {
  const html =
    '<h1 id="viewad-title">ab 3.000m², 60€/m² Gewerbegrundstück</h1><p id="viewad-price">60 €</p><div id="viewad-description-text">Gewerbegrundstück kaufen ab 3.000 m²</div><div id="viewad-details">Grundstücksfläche 1 m²</div>';
  const r = classifiedDetail(html, record().source_url, profile, '2026-10-09T00:00:00Z');
  assert.equal(r.area_conflict, true);
  assert.equal(r.area_m2, null);
  assert.equal(r.price_eur, null);
  assert.equal(r.minimum_total_price_claim_eur, 180000);
  assert.equal(normalizeOffer({ ...r, area_m2: 1, price_eur: 60 }).price_eur, null);
});
test('Ranges and implausibly small unexamined building-price claims remain price research', () => {
  const range = normalizeOffer(
    record({
      source_text: 'Grundstücksflächen 500 bis 900m²; Preis 20 EUR/m²',
      price_kind: 'asking_price_per_m2',
      display_price_eur_claim: 20,
    }),
  );
  assert.equal(range.area_m2, null);
  assert.equal(range.price_eur, null);
  const cheap = normalizeOffer(
    record({
      extraction_stage: 'index',
      building_status: 'indicated',
      price_eur: 100,
      display_price_eur_claim: 100,
    }),
  );
  assert.equal(cheap.price_review_required, true);
  assert.equal(cheap.price_eur, null);
});
test('New index changes and disappearing prices trigger refresh; successful detail clears refresh', () => {
  const old = record(),
    index = record({
      extraction_stage: 'index',
      price_eur: 12000,
      fetched_at: '2026-10-06T00:00:00Z',
    }),
    pending = mergeListing(old, index);
  assert.equal(pending.price_eur, null);
  assert.equal(pending.latest_index_price_claim_eur, 12000);
  assert.equal(pending.price_refresh_required, true);
  assert.equal(
    mergeListing(old, { ...index, price_eur: null, price_kind: 'unknown' }).price_eur,
    null,
  );
  const fresh = mergeListing(pending, { ...index, extraction_stage: 'detail' });
  assert.equal(fresh.price_eur, 12000);
  assert.equal(fresh.price_refresh_required, false);
});
test('Canonical inventory spans jobs/card aliases, is idempotent and isolates owners', async () =>
  dbFixture(async (a, b) => {
    await observeInventory('job1', record(), a);
    await observeInventory('job1', record(), a);
    await observeInventory('job2', record({ id: 'web:different' }), a);
    const rows = await inventoryRows({ format: 'json' }, a);
    assert.equal(rows.inventory_total, 1);
    assert.equal(rows.items[0].sightings, 2);
    assert.equal(rows.items[0].change_count, 0);
    assert.equal((await inventoryRows({}, b)).inventory_total, 0);
    await assert.rejects(inventoryEvents({ listing_key: rows.items[0].listing_key }, b));
    const events = await inventoryEvents({ listing_key: rows.items[0].listing_key }, a);
    assert.equal(events.items.length, 2);
    assert.equal(events.sale_confirmed, false);
  }));
test('Submitted and older sources cannot erase retrieved time or overwrite current claims', async () =>
  dbFixture(async (a) => {
    await observeInventory('job1', record(), a);
    await observeInventory(
      'fake',
      record({
        price_eur: 1,
        source_capture_origin: 'user_submitted_browser_html',
        fetched_at: null,
      }),
      a,
    );
    await observeInventory(
      'older',
      record({ price_eur: 18000, fetched_at: '2026-10-01T00:00:00Z' }),
      a,
    );
    const r = (await inventoryRows({ format: 'json' }, a)).items[0];
    assert.equal(r.record.price_eur, 15000);
    assert.equal(r.last_source_at, '2026-10-05T00:00:00Z');
    assert.equal(r.last_job_id, 'job1');
    assert.equal(r.origin, 'retrieved');
  }));
test('Concurrent canonical projections preserve freshest source', async () =>
  dbFixture(async (a, b, DB) => {
    const batch = DB.batch.bind(DB);
    let tail = Promise.resolve();
    DB.batch = (s) => {
      const result = tail.then(() => batch(s));
      tail = result.catch(() => {});
      return result;
    };
    await observeInventory('seed', record(), a);
    await Promise.all([
      observeInventory(
        'latest',
        record({ price_eur: 12000, fetched_at: '2026-10-09T00:00:00Z' }),
        a,
      ),
      observeInventory(
        'older',
        record({ price_eur: 14000, fetched_at: '2026-10-08T00:00:00Z' }),
        a,
      ),
    ]);
    const r = (await inventoryRows({ format: 'json' }, a)).items[0];
    assert.equal(r.record.price_eur, 12000);
    assert.equal(r.last_source_at, '2026-10-09T00:00:00Z');
    assert.equal(r.sightings, 3);
  }));
test('Official catalogue discovers machine resources, not map-only WMS or all datasets as plots', () => {
  const r = cataloguePage(
    JSON.parse(fixture('govdata.json')),
    'https://www.govdata.de/ckan/api/3/action/package_search?q=land',
    profile,
  );
  assert.equal(r.datasets.length, 4);
  assert.equal(r.candidates.length, 0);
  assert.equal(r.next.filter((t) => t.kind === 'geojson').length, 4);
  assert.equal(
    r.next.some((t) => /SERVICE=WMS/i.test(t.url)),
    false,
  );
});
test('Actual Straelen GeoJSON price is54000+, geometry is a source claim, Kevelaer210 ambiguous/reserved', () => {
  const r = geojsonPage(
    JSON.parse(fixture('straelen.geojson')),
    url,
    profile,
    '2026-10-09T00:00:00Z',
  );
  assert.equal(r.candidates[0].price_eur, 54340);
  assert.ok(r.candidates[0].issues.some((s) => s.includes('Anschluss')));
  assert.equal(r.candidates[0].parcel_geometry.parcel_match_verified, false);
  assert.equal(r.candidates[0].parcel_geometry.geometry.type, 'Polygon');
  const k = geojsonPage(
    JSON.parse(fixture('kevelaer.geojson')),
    url,
    profile,
    '2026-10-09T00:00:00Z',
  ).candidates[0];
  assert.equal(k.price_eur, null);
  assert.equal(k.reserved, true);
});
test('Feature identity survives pagination/format, keeps layers distinct', async () => {
  const json = JSON.parse(fixture('straelen.geojson')),
    a = geojsonPage(json, url + '&startIndex=0', profile, '2026-10-09T00:00:00Z').candidates[0],
    b = geojsonPage(
      json,
      url + '&startIndex=1000&outputFormat=gml',
      profile,
      '2026-10-09T00:00:00Z',
    ).candidates[0];
  assert.equal(await recordKey(a), await recordKey(b));
  const c = geojsonPage(json, url.replace('stra_', 'uede_'), profile, '2026-10-09T00:00:00Z')
    .candidates[0];
  assert.notEqual(await recordKey(a), await recordKey(c));
});
test('Actual WFS with GML-only support works and Uedem53marketed parcels are unavailable', () => {
  const caps = wfsPage(
    fixture('lehn-capabilities.xml'),
    'https://www.geoportal-klosterlehnin.de/isk/lehn_immobilien?service=WFS',
    profile,
  );
  assert.equal(caps.next.length, 1);
  assert.equal(caps.next[0].kind, 'gml_offer');
  const u = gmlPage(fixture('uedem.gml'), url, profile, '2026-10-09T00:00:00Z');
  assert.equal(u.candidates.length, 79);
  assert.equal(u.candidates.filter((r) => r.expired).length, 53);
  assert.equal(u.candidates.filter((r) => !r.expired).length, 26);
  const l = gmlPage(fixture('lehn-features.gml'), url, profile, '2026-10-09T00:00:00Z');
  assert.equal(l.candidates.length, 6);
  assert.equal(l.candidates.filter((r) => r.source_stale).length, 3);
  assert.equal(l.candidates[0].parcel_geometry.status, 'gml_geometry_not_interpreted');
});
test('HTTP200 XML exceptions, missing feature arrays and external entities cannot masquerade as no offers', () => {
  assert.throws(
    () =>
      gmlPage(
        '<ExceptionReport><Exception/></ExceptionReport>',
        url,
        profile,
        new Date().toISOString(),
      ),
    /Dienstausnahme/,
  );
  assert.throws(() =>
    geojsonPage({ type: 'FeatureCollection' }, url, profile, new Date().toISOString()),
  );
  assert.throws(
    () =>
      wfsPage(
        '<!DOCTYPE x [<!ENTITY x SYSTEM "file:///etc/passwd">]><WFS_Capabilities/>',
        url,
        profile,
      ),
    /Entitäten/,
  );
});
test('Scheduler prefers detail/feed for exploitation but explores unvisited hosts and preserves storage', () => {
  const rows = [
    {
      task_key: 'dir',
      kind: 'page',
      host: 'kip.net',
      priority: 8,
      created_at: '1',
      payload: JSON.stringify({ url: 'https://www.kip.net/bayern', task_role: 'directory' }),
    },
    {
      task_key: 'detail',
      kind: 'page',
      host: 'ka.de',
      priority: 8,
      created_at: '1',
      payload: JSON.stringify({
        url: 'https://ka.de/a',
        task_role: 'detail',
        parent_listing: { price_eur: 10000 },
      }),
    },
    {
      task_key: 'other',
      kind: 'page',
      host: 'municipal.de',
      priority: 10,
      created_at: '1',
      payload: JSON.stringify({ url: 'https://municipal.de/grundstuecke', task_role: 'index' }),
    },
  ];
  const stats = new Map([
    ['kip.net', { requests: 30, unique: 0, qualified: 0 }],
    ['ka.de', { requests: 10, unique: 100, qualified: 5 }],
  ]);
  assert.equal(selectTask(rows, stats, 1).task_key, 'detail');
  assert.equal(selectTask(rows, stats, 4).task_key, 'other');
  assert.equal(
    selectTask([...rows, { ...rows[0], task_key: 'storage', kind: 'record_batch' }], stats, 1)
      .task_key,
    'storage',
  );
});
test('Unreachable resale target returns null, robust reverse model restricts price below base-only ceiling', () => {
  assert.equal(
    calculateResale({ ...model(), sale_eur: 1000, target_net_profit_eur: 10000 })
      .max_purchase_for_target_profit_eur,
    null,
  );
  const r = underwrite({
    parameters: model(),
    max_stress_loss_eur: 0,
    sensitivity: [
      { field: 'sale_eur', low: 15000, high: 25000, source_note: 'Explicit hypothetical range' },
    ],
  });
  assert.equal(r.robust_purchase_ceiling_eur, 12222.22);
  assert.equal(r.price_satisfies_scenario, false);
  assert.equal(r.status, 'price_exceeds_scenario');
  assert.equal(r.investment_ready, false);
  assert.ok(r.robust_purchase_ceiling_eur < r.max_purchase_for_base_target_eur);
  assert.equal(r.sensitivity[0].can_reverse_price_decision, false);
  const s = underwrite({
    parameters: { ...model(), purchase_eur: 13000 },
    max_stress_loss_eur: 0,
    sensitivity: [
      { field: 'sale_eur', low: 15000, high: 25000, source_note: 'Explicit hypothetical range' },
    ],
  });
  assert.equal(s.sensitivity[0].can_reverse_price_decision, true);
});
test('Incomplete and impossible underwriting creates no fake numbers; loans/auctions require dated special model', () => {
  assert.equal(
    underwrite({ parameters: { sale_eur: 20000 }, max_stress_loss_eur: 0 }).status,
    'needs_inputs',
  );
  const impossible = underwrite({
    parameters: { ...model(), sale_eur: 1000 },
    max_stress_loss_eur: 0,
  });
  assert.equal(impossible.robust_purchase_ceiling_eur, null);
  assert.equal(impossible.status, 'no_feasible_positive_price');
  assert.equal(
    underwrite({ parameters: { ...model(), loan_eur: 5000 }, max_stress_loss_eur: 0 }).status,
    'requires_specialized_cashflow_model',
  );
});
test('Higher declared security is not silently capped at ten percent or additional gain cost', () => {
  const r = calculateAuction({
    valuation_eur: 100000,
    cash_bid_eur: 10000,
    security_requirement_eur: 15000,
  });
  assert.equal(r.security_liquidity_eur, 15000);
  assert.equal(r.security_requirement_verified, false);
  assert.equal(r.security_is_additional_cost, false);
});
test('Triage never awards profit or verified buildability and prioritizes hard conflicts', () => {
  const t = triage(
    record({ area_conflict: true, price_eur: null, reserved: true }),
    validateSearch({ reserve_eur: 3000 }),
  );
  assert.equal(t.status, 'availability_restricted');
  assert.equal(t.profit_estimate_eur, null);
  assert.equal(t.permission_verified, false);
  assert.equal(t.tasks[0].priority, 0);
});
test('Backfill is bounded/idempotent; canonical refresh keeps exact owner feed context', async () =>
  dbFixture(async (a, b) => {
    const j = await createSearchJob(empty, a);
    await saveRecords(j.job_id, [record()], a);
    await backfillInventory({ job_id: j.job_id }, a);
    await backfillInventory({ job_id: j.job_id }, a);
    const key = await recordKey(record());
    assert.equal((await inventoryRows({ format: 'json' }, a)).items[0].sightings, 1);
    await assert.rejects(backfillInventory({ job_id: j.job_id }, b));
    const r = await scout(
      { action: 'refresh', parameters: { job_id: j.job_id, listing_keys: [key] } },
      a,
    );
    assert.equal(r.added, 1);
    const tasks = await getSearchTasks({ job_id: j.job_id }, a);
    assert.equal(tasks.tasks.length, 1);
    await assert.rejects(
      scout({ action: 'refresh', parameters: { job_id: j.job_id, listing_keys: [key] } }, b),
    );
  }));
test('Actual index→detail quality gain is counted and minority hosts are explored behind large directory', async () =>
  dbFixture(async (a) => {
    const original = globalThis.fetch;
    globalThis.fetch = async (u) =>
      String(u).includes('cloudflare-dns')
        ? Response.json({ Answer: [{ type: 1, data: '8.8.8.8' }] })
        : String(u).endsWith('/robots.txt')
          ? new Response('User-agent: *\nAllow: /')
          : new Response(
              '<html><main><h1>Baugrundstück</h1><p>Grundstück 500 m² Kaufpreis 5000 EUR</p></main></html>',
            );
    try {
      const j = await createSearchJob(empty, a),
        tasks = [];
      for (let i = 0; i < 100; i++)
        tasks.push({
          url: 'https://www.kip.net/test-' + i,
          kind: 'page',
          task_role: 'directory',
          priority: 8,
        });
      for (let i = 0; i < 5; i++)
        tasks.push({
          url: 'https://source-' + i + '.de/grundstueck',
          kind: 'page',
          task_role: 'detail',
          stage: 'detail',
          priority: 10,
          parent_listing: { price_eur: 5000 },
        });
      await enqueueTasks(j.job_id, tasks, a);
      const run = await runSearchJob({ job_id: j.job_id, request_budget: 12 }, a),
        done = (await getSearchTasks({ job_id: j.job_id, status: 'done', limit: 100 }, a)).tasks;
      assert.equal(done.filter((t) => t.url.includes('source-')).length, 5);
      assert.ok(run.frontier.queued > 50);
    } finally {
      globalThis.fetch = original;
    }
  }));
test('Affordable unknown-price building details get research priority without being affordable claims', () => {
  const make = (key, parent) => ({
    task_key: key,
    kind: 'page',
    host: 'source.de',
    priority: 8,
    created_at: '1',
    payload: JSON.stringify({
      url: 'https://source.de/' + key,
      task_role: 'detail',
      parent_listing: parent,
    }),
  });
  const rows = [
    make('clarify', { building_status: 'indicated', price_eur: null }),
    make('known-too-big', {
      building_status: 'indicated',
      price_eur: null,
      minimum_total_price_claim_eur: 180000,
    }),
  ];
  assert.equal(
    selectTask(rows, new Map([['source.de', { requests: 5, unique: 10, qualified: 0 }]]), 1)
      .task_key,
    'clarify',
  );
});
test('Index to valid detail updates the quality funnel and avoids inventing verification', async () =>
  dbFixture(async (a) => {
    const j = await createSearchJob({ ...empty, filters: { reserve_eur: 3000 } }, a);
    const first = await saveRecords(
      j.job_id,
      [record({ price_eur: 5000, extraction_stage: 'index' })],
      a,
    );
    const second = await saveRecords(
      j.job_id,
      [record({ price_eur: 5000, fetched_at: '2026-10-09T00:00:00Z' })],
      a,
    );
    assert.equal(first.qualified_detail_records, 0);
    assert.equal(second.qualified_detail_records, 1);
    const r = await scout({ action: 'coverage', parameters: { job_id: j.job_id } }, a);
    assert.equal(r.funnel.detail_backed_capital_model_candidates, 1);
    assert.equal(r.investment_verified, false);
  }));
test('Incremental second job reuses a recently fetched unchanged detail', async () =>
  dbFixture(async (a) => {
    const original = globalThis.fetch,
      stamp = new Date().toISOString(),
      detailURL = 'https://www.kleinanzeigen.de/s-anzeige/unchanged/2345678910-207-1';
    await observeInventory(
      'previous',
      record({ price_eur: 5000, source_url: detailURL, fetched_at: stamp }),
      a,
    );
    globalThis.fetch = async (raw) => {
      const u = String(raw);
      if (u.includes('cloudflare-dns'))
        return Response.json({ Answer: [{ type: 1, data: '8.8.8.8' }] });
      if (u.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
      return new Response(
        '<article data-adid="2345678910" data-href="/s-anzeige/unchanged/2345678910-207-1"><h2>Baugrundstück</h2><p>5000 €</p><span>500 m²</span><span>10115 Berlin</span></article>',
      );
    };
    try {
      const j = await createSearchJob(empty, a);
      await enqueueTasks(
        j.job_id,
        [
          {
            url: 'https://www.kleinanzeigen.de/s-grundstuecke-garten/gs5-reuse',
            kind: 'classifieds',
            profile: { id: 'ka', name: 'Kleinanzeigen' },
          },
        ],
        a,
      );
      await runSearchJob({ job_id: j.job_id, request_budget: 1 }, a);
      const tasks = await getSearchTasks({ job_id: j.job_id }, a);
      assert.equal(tasks.total, 1);
      assert.equal(tasks.tasks[0].report.detail_refresh_skipped_fresh, 1);
    } finally {
      globalThis.fetch = original;
    }
  }));
