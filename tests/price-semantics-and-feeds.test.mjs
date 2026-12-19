// Price, area and unit semantics (ranges, partial sales, leases, hectares), seller and commission
// roles, WFS paging and recovery, job completion rules and repair of existing jobs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { localDatabase } from '../scripts/local-db.mjs';
import { unitPriceIndicated, priceEvidence, areaEvidence } from '../src/prices.mjs';
import { normalizeOffer, followOfferLink } from '../src/offer-policy.mjs';
import { mergeListing, recordKey } from '../src/market-identity.mjs';
import { mediation, withMediation } from '../src/intermediation.mjs';
import { classify, acquisitionEstimate, validateSearch } from '../src/core.mjs';
import { cataloguePage, wfsPage, gmlPage, geojsonPage } from '../src/open-land-data.mjs';
import {
  createSearchJob,
  saveRecords,
  getSearchJob,
  getSearchListing,
  enqueueTasks,
  runSearchJob,
  getSearchTasks,
  listSearchResults,
} from '../src/search-jobs.mjs';
import { repairSearch, coverageSearch } from '../src/search-maintenance.mjs';
import { inventoryEvents, inventoryRows } from '../src/market-inventory.mjs';
import { executionState } from '../src/execution-state.mjs';
import { scout, ACTION_SCHEMAS } from '../src/scout.mjs';
import worker from '../src/worker.mjs';
const url = 'https://www.kleinanzeigen.de/s-anzeige/land/3232217531-207-1';
const raw = (over = {}) => ({
  id: 'ka:3232217531',
  title: 'Baugrundstück',
  source_url: url,
  source: 'sale',
  price_eur: 206,
  display_price_eur_claim: 206,
  price_kind: 'asking_price',
  area_m2: null,
  issues: [],
  source_text:
    'Baugrundstück 8 Bauparzellen, 1.415 bis 1.695 m². Festpreis bezieht sich pro m². 206,-€/m²',
  extraction_stage: 'index',
  fetched_at: '2026-10-09T00:00:00Z',
  ...over,
});
const empty = {
  include_catalog: false,
  include_auctions: false,
  include_discovery: false,
  include_classifieds: false,
  discover_sitemaps: false,
};
async function dbCase(fn) {
  const DB = localDatabase();
  try {
    await fn({ userId: 'alice', env: { DB } }, { userId: 'bob', env: { DB } }, DB);
  } finally {
    DB.close();
  }
}
for (const price of ['206,-€/m²', '206,– EUR/qm', '206,— Euro pro Quadratmeter', '206.- €/m2'])
  test('German unit-price suffix ' + price, () => {
    assert.equal(unitPriceIndicated('206 €', 206, 'Kaufpreis: ' + price), true);
    const p = priceEvidence('Kaufpreis: ' + price, 500);
    assert.equal(p.price_eur, 103000);
    assert.equal(p.price_kind, 'asking_price_per_m2');
  });
test('Separate total and unit comparison do not turn 60000 EUR into 36million', () => {
  assert.equal(
    unitPriceIndicated('60.000 €', 60000, 'Kaufpreis: 60.000 €. Preis pro m²: 100 EUR.'),
    false,
  );
  assert.equal(priceEvidence('Gesamtkaufpreis 15.000 EUR', 500).price_eur, 15000);
});
test('Tiefenbach range remains unknown total with explicit minimum291490, including repeat normalization', () => {
  const r = normalizeOffer(raw());
  assert.equal(r.price_eur, null);
  assert.equal(r.area_m2, null);
  assert.equal(r.area_min_m2, 1415);
  assert.equal(r.area_max_m2, 1695);
  assert.equal(r.minimum_total_price_claim_eur, 291490);
  assert.equal(r.price_per_m2, null);
  assert.deepEqual(normalizeOffer(r), r);
});
test('Approximate minimum and range are not a specifically purchasable plot', () => {
  assert.equal(areaEvidence('ab ca. 850 m²', 900).area_m2, null);
  assert.equal(areaEvidence('ab circa 850 m²', 900).area_min_m2, 850);
  const r = normalizeOffer(
    raw({
      area_m2: 900,
      price_eur: 140,
      display_price_eur_claim: 140,
      source_text: 'Bauplätze ab ca. 850 m² bis 950 m². Kaufpreis 140,-€/qm',
    }),
  );
  assert.equal(r.price_eur, null);
  assert.equal(r.minimum_total_price_claim_eur, 119000);
});
test('Teilkauf cannot bind cheap part price to both parcels or restore it through merge', () => {
  const source_text =
    '3.495 m² auf 2 Flurstücke. Dammheim 1.766 m², Oberlustadt 1.729 m². Kaufpreis: 6,50 €/m². Dammheim 11.479 EUR, Oberlustadt 11.238,50 EUR. Teilkauf einzelner Flurstücke möglich. Derzeit verpachtet.';
  const old = raw({
      source_text,
      area_m2: 3495,
      price_eur: 11238,
      display_price_eur_claim: 11238,
      extraction_stage: 'detail',
    }),
    r = normalizeOffer(old),
    merged = normalizeOffer(mergeListing(old, r));
  assert.equal(r.object_selection_required, true);
  assert.equal(merged.price_eur, null);
  assert.equal(merged.area_m2, null);
  assert.equal(merged.offer_quality.excluded_from_sale_views, false);
  assert.equal(
    acquisitionEstimate(merged, validateSearch({ reserve_eur: 3000 })).screening_total_eur,
    null,
  );
  assert.equal(normalizeOffer(merged).object_selection_required, true);
});
test('A clear bundle remains a bundle while One-m² multiple-plot placeholder stays open', () => {
  const r = normalizeOffer(
    raw({
      source_text: '2 Flurstücke zusammen, Gesamtkaufpreis 15.000 EUR, 1000 m²',
      price_eur: 15000,
      display_price_eur_claim: 15000,
      area_m2: 1000,
      extraction_stage: 'detail',
    }),
  );
  assert.equal(r.object_selection_required, false);
  assert.equal(r.price_eur, 15000);
  const p = normalizeOffer(
    raw({
      area_m2: 1,
      price_eur: 400,
      display_price_eur_claim: 400,
      source_text: '4 verfügbare Baugrundstücke, verschiedene Größen, Preis 400 EUR',
    }),
  );
  assert.equal(p.area_m2, null);
  assert.equal(p.price_eur, null);
});
test('Active lease quarantined, leased sale and pachtfrei retained', () => {
  const r = normalizeOffer(
    raw({
      title: 'Verpachte 1,56ha',
      source_text: 'Zur Pacht stehen 1,56ha. Pachtpreis 188,50 €/ha/Jahr',
      price_eur: 180,
    }),
  );
  assert.equal(r.offer_quality.kind, 'rental');
  assert.equal(r.price_eur, null);
  for (const text of [
    'Grundstück derzeit verpachtet, Kaufpreis 5000 EUR',
    'Verpachtetes Grundstück kaufen',
    'Pachtfrei Grundstück verkaufen',
  ])
    assert.equal(normalizeOffer(raw({ source_text: text })).offer_quality.kind, 'candidate');
});
test('Seller role independent from commission and old false broker flag correctable', () => {
  assert.equal(mediation('von privat, ohne Courtage', url).broker_indicated, false);
  assert.equal(mediation('Keine zusätzliche Käuferprovision', url).broker_indicated, false);
  const broker = mediation('Immobilienmakler verkauft provisionsfrei', url);
  assert.equal(broker.broker_indicated, true);
  assert.equal(broker.commission_free_claim, true);
  assert.equal(
    withMediation(raw({ seller_role_claim: 'broker', source_text: 'Baugrundstück provisionsfrei' }))
      .intermediation.broker_indicated,
    true,
  );
  assert.equal(
    mergeListing(
      raw({ source_text: 'Käuferprovision 3 %' }),
      raw({ source_text: 'von privat, ohne Courtage', extraction_stage: 'detail' }),
    ).intermediation.broker_indicated,
    false,
  );
});
test('Shared category is not forest and Xing cannot enter offer frontier', () => {
  assert.equal(
    classify('Acker Grundstücksart Land-/Forstwirtschaft').issues.includes('Wald / Forst'),
    false,
  );
  assert.equal(
    classify('Waldgrundstück Land-/Forstwirtschaft').issues.includes('Wald / Forst'),
    true,
  );
  assert.equal(
    followOfferLink({
      url: 'https://www.xing.com/spi/shares/new?url=https://gemeinde.de/grundstueck',
    }),
    false,
  );
  assert.equal(followOfferLink({ url: 'https://gemeinde.de/grundstueck' }), true);
});
const service = 'https://official.example/wfs?SERVICE=WFS&REQUEST=GetCapabilities';
const caps = (version = '2.0.0') =>
  '<WFS_Capabilities version="' +
  version +
  '"><OperationsMetadata><Operation name="GetFeature"><Parameter name="outputFormat"><AllowedValues><Value>application/geo+json</Value></AllowedValues></Parameter></Operation></OperationsMetadata><FeatureTypeList><FeatureType><Name>gis:uede_verkaufsgrundstuecke</Name><Title>gis:uede_verkaufsgrundstuecke</Title></FeatureType><FeatureType><Name>gis:stra_verkaufsgrundstuecke</Name><Title>gis:stra_verkaufsgrundstuecke</Title></FeatureType></FeatureTypeList></WFS_Capabilities>';
test('CKAN QName mapping feeds layer-specific municipality; unbound layer does not inherit seed city', () => {
  const d = (id, city, layer) => ({
    id,
    title: 'Kommunale Verkaufsgrundstücke ' + city,
    name: id,
    extras: [{ key: 'contact_city', value: city }],
    resources: [
      {
        format: 'GEOJSON',
        url: service.replace('GetCapabilities', 'GetFeature') + '&typeName=' + layer,
      },
      { format: 'WFS', url: service },
    ],
  });
  const result = cataloguePage(
    {
      success: true,
      result: {
        count: 2,
        results: [
          d('u', 'Uedem', 'gis:uede_verkaufsgrundstuecke'),
          d('s', 'Straelen', 'gis:stra_verkaufsgrundstuecke'),
        ],
      },
    },
    'https://www.govdata.de/ckan/api/3/action/package_search',
    {},
  );
  const profile = result.next.find((t) => t.kind === 'wfs_capabilities').profile,
    r = wfsPage(caps(), service, profile);
  assert.equal(r.next[1].profile.municipality_claim, 'Straelen');
  assert.equal(r.next[1].profile.dataset_id, 's');
  const unknown = wfsPage(caps(), service, { name: 'Uedem' });
  assert.equal(unknown.next[1].profile.municipality_claim, null);
  assert.notEqual(unknown.next[1].profile.name, 'Uedem');
});
test('GetFeature JSON and WFS1.1 parameters honored without DescribeFeatureType leakage', () => {
  const r = wfsPage(caps('1.1.0'), service, {}).next[0],
    u = new URL(r.url);
  assert.equal(r.kind, 'geojson');
  assert.equal(u.searchParams.get('version'), '1.1.0');
  assert.equal(u.searchParams.get('typeName'), 'gis:uede_verkaufsgrundstuecke');
  assert.equal(u.searchParams.has('typeNames'), false);
  assert.equal(u.searchParams.get('maxFeatures'), '1000');
  const onlyDescribe = caps().replace('name="GetFeature"', 'name="DescribeFeatureType"');
  assert.equal(wfsPage(onlyDescribe, service, {}).next[0].kind, 'gml_offer');
});
test('Unknown total, uppercase paging, plural featureMembers and no-progress stop work', () => {
  const feature = {
      type: 'Feature',
      id: 'parcel1',
      properties: { title: 'Baugrundstück', KAUFPREIS: '100 EUR', area: '500 m²' },
    },
    json = { type: 'FeatureCollection', features: [feature] },
    url = service + '&TYPENAME=gis:verkaufsgrund&COUNT=1&STARTINDEX=0',
    profile = { name: 'Gemeinde' };
  const first = geojsonPage(json, url, profile, '2026-10-09T00:00:00Z');
  assert.equal(first.total_available_records, null);
  assert.equal(first.next.length, 1);
  const second = geojsonPage(
    json,
    first.next[0].url,
    first.next[0].profile,
    '2026-10-09T00:00:00Z',
  );
  assert.equal(second.review, 'paging_no_progress');
  assert.equal(second.next.length, 0);
  assert.equal(second.candidates.length, 0);
  const g = gmlPage(
    '<FeatureCollection><featureMembers><land gml:id="a"><title>Baugrundstück</title></land><land gml:id="b"><title>Grundstück</title></land></featureMembers></FeatureCollection>',
    service,
    profile,
    '2026-10-09T00:00:00Z',
  );
  assert.equal(g.candidates.length, 2);
  assert.equal(g.total_available_records, null);
});
test('Completion and next call respect every pending task category and pause/limit', () => {
  const base = {
    job_id: 'job',
    status: 'ready',
    requests_attempted: 100,
    limits: { max_requests: 100 },
    frontier: {
      queued: 0,
      working: 0,
      done: 1,
      held: 0,
      error: 0,
      review: 0,
      blocked: 0,
      waiting_agent: 0,
      deferred: 2,
    },
  };
  assert.equal(executionState(base).search_work_complete, true);
  for (const status of [
    'queued',
    'working',
    'held',
    'error',
    'review',
    'blocked',
    'waiting_agent',
  ]) {
    const r = executionState({ ...base, frontier: { ...base.frontier, [status]: 1 } });
    assert.equal(r.search_work_complete, false, status);
    assert.equal(r.known_frontier_exhausted, false, status);
  }
  assert.equal(
    executionState({ ...base, status: 'paused' }).next_call.arguments.parameters.action,
    'resume',
  );
  assert.equal(
    executionState({ ...base, status: 'budget_paused', frontier: { ...base.frontier, queued: 1 } })
      .next_call.arguments.parameters.action,
    'increase_limits',
  );
});
test('Repair existing job and inventory without new source events; reserved omitted from active funnel', async () =>
  dbCase(async (a) => {
    const j = await createSearchJob(empty, a);
    await saveRecords(j.job_id, [raw()], a);
    const key = await recordKey(raw()),
      before = await inventoryEvents({ listing_key: key }, a);
    await repairSearch({ job_id: j.job_id }, a);
    assert.equal(
      (await inventoryEvents({ listing_key: key }, a)).items.length,
      before.items.length,
    );
    assert.equal((await inventoryRows({ format: 'json' }, a)).items[0].record.price_eur, null);
    await saveRecords(
      j.job_id,
      [
        raw({
          id: 'different',
          source_url: 'https://example.org/plot',
          source_text: 'Grundstück 500 m² Preis 5000 EUR',
          price_eur: 5000,
          display_price_eur_claim: null,
          area_m2: 500,
          reserved: true,
        }),
      ],
      a,
    );
    assert.equal((await coverageSearch({ job_id: j.job_id }, a)).funnel.active_sale_candidates, 1);
    assert.equal((await getSearchJob({ job_id: j.job_id }, a)).requires_normalization, false);
  }));
test('Facade exposes model fields, follows canonical→snapshot→plan→step, and isolates owners', async () =>
  dbCase(async (a, b) => {
    assert.ok(ACTION_SCHEMAS.underwrite.properties.parameters.properties.sale_eur.anyOf);
    const d = await scout(
      { action: 'describe', parameters: { action_name: 'model', model: 'resale' } },
      a,
    );
    assert.ok(d.explicit_parameter_schema.properties.stress_extra_costs_eur);
    const j = await scout({ action: 'start', parameters: empty }, a);
    await saveRecords(j.job_id, [raw()], a);
    const key = await recordKey(raw()),
      live = await getSearchListing({ job_id: j.job_id, listing_key: key, format: 'dossier' }, a);
    assert.ok(live.packet.next_reads.every((c) => c.arguments.snapshot_id !== null));
    const frozen = await scout(
      { action: 'freeze_listing', parameters: { job_id: j.job_id, listing_key: key } },
      a,
    );
    assert.equal(frozen.market_listing_key, key);
    const plan = await scout(frozen.next_call.arguments, a);
    assert.equal(plan.identity.snapshot_id, frozen.snapshot_id);
    const next = plan.next_actions[0].tool_call,
      step = await scout({ action: 'step', parameters: next.arguments }, a);
    assert.ok(step);
    await assert.rejects(scout(frozen.next_call.arguments, b));
    await assert.rejects(
      scout({ action: 'freeze_listing', parameters: { job_id: j.job_id, listing_key: key } }, b),
    );
    assert.equal(
      (
        await scout(
          {
            action: 'underwrite',
            parameters: { parameters: { sale_eur: 18000 }, max_stress_loss_eur: 0 },
          },
          a,
        )
      ).status,
      'needs_inputs',
    );
  }));
test('Real MCP handler returns schema guidance on rejected calls and one Markdown copy', async () =>
  dbCase(async (a, b, DB) => {
    const call = async (args) => {
      const response = await worker.fetch(
        new Request('https://fixture.test/mcp', {
          method: 'POST',
          headers: { 'oai-authenticated-user-id': 'alice' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'groundscout', arguments: args },
          }),
        }),
        { DB, AUTH_MODE: 'trusted-sites-proxy' },
      );
      assert.equal(response.status, 200);
      return (await response.json()).result;
    };
    const invalid = await call({ action: 'backfill', parameters: { job_id: 'job', limit: 500 } });
    assert.equal(invalid.isError, true);
    assert.equal(invalid.structuredContent.input_schema.properties.limit.maximum, 100);
    assert.equal(invalid.structuredContent.next_call.arguments.action, 'describe');
    const j = await createSearchJob(empty, a);
    await saveRecords(j.job_id, [raw()], a);
    const md = await call({
      action: 'listing',
      parameters: { job_id: j.job_id, listing_key: await recordKey(raw()) },
    });
    assert.equal(md.isError, false);
    assert.ok(md.content[0].text.startsWith('# GrundScout'));
    assert.equal(md.structuredContent.text, undefined);
    assert.equal(md.structuredContent.packet, undefined);
  }));
test('Hectare unit survives repeated normalization and cannot look like a cheap whole plot', () => {
  const r = normalizeOffer(
    raw({
      title: 'Ackerland 20ha',
      area_m2: 200000,
      price_eur: 20000,
      display_price_eur_claim: 1000,
      price_kind: 'asking_price_per_ha',
      source_text: 'Ackerland Kaufpreis: 1.000 EUR/ha',
      extraction_stage: 'detail',
    }),
  );
  assert.equal(r.price_eur, 20000);
  assert.equal(r.price_kind, 'asking_price_per_ha');
  assert.equal(normalizeOffer(r).price_eur, 20000);
  assert.equal(
    acquisitionEstimate(r, validateSearch({ reserve_eur: 3000 })).budget_status,
    'over_budget',
  );
});
test('Price-label connectors and units before amount are parsed with actual quotes', () => {
  for (const text of [
    'Kaufpreis von 206,-€/m²',
    'Kaufpreis pro m²: 206 EUR',
    'Preis je Quadratmeter beträgt 206 Euro',
  ]) {
    const p = priceEvidence(text, 600);
    assert.equal(p.price_eur, 123600, text);
    assert.equal(
      text.slice(p.price_observations[0].start, p.price_observations[0].end),
      p.price_observations[0].quote,
    );
  }
});
test('Twelve partial parcels open selection; locally prohibited partial sale does not', () => {
  assert.equal(
    normalizeOffer(
      raw({
        source_text:
          '12 Flurstücke, Gesamtfläche 1000 m². Teilkauf einzelner Flurstücke möglich. Preis 15.000 EUR',
        area_m2: 1000,
      }),
    ).object_selection_required,
    true,
  );
  for (const clause of ['Kein Teilkauf möglich', 'Teilverkauf ausgeschlossen'])
    assert.equal(
      normalizeOffer(
        raw({
          source_text: 'Zwei Flurstücke, 1000 m², Gesamtkaufpreis 15.000 EUR. ' + clause,
          area_m2: 1000,
        }),
      ).object_selection_required,
      false,
    );
});
test('Leased sale with rent-price information retained; classifier and mediation negatives remain local', () => {
  assert.equal(
    normalizeOffer(
      raw({
        title: 'Ackerland kaufen',
        source_text: 'Derzeit verpachtet, Kaufpreis 15000 EUR. Pachtpreis 200 EUR/ha/Jahr',
      }),
    ).offer_quality.kind,
    'candidate',
  );
  assert.equal(mediation('Ich bin kein Immobilienmakler, von privat', url).broker_indicated, false);
  assert.equal(mediation('provisionsfrei. Käuferprovision: 3,57 %', url).commission_conflict, true);
  for (const category of [
    'Land-/Forstwirtschaft',
    'Land- und Forstwirtschaft',
    'Landwirtschaft/Forstwirtschaft',
  ])
    assert.equal(classify('Acker ' + category).issues.includes('Wald / Forst'), false);
});
test('Sibling output formats, WFS1 paging and GML decimal/numberOfFeatures are not reinterpreted', () => {
  const xml =
    '<WFS_Capabilities version="1.1.0"><FeatureType><Name>a:verkaufsgrund</Name><OutputFormats><Format>application/json</Format></OutputFormats></FeatureType><FeatureType><Name>b:verkaufsgrund</Name><OutputFormats><Format>text/xml</Format></OutputFormats></FeatureType></WFS_Capabilities>';
  const r = wfsPage(xml, service, {});
  assert.equal(r.next[0].kind, 'geojson');
  assert.equal(r.next[1].kind, 'gml_offer');
  assert.equal(new URL(r.next[0].url).searchParams.has('startIndex'), false);
  const g = gmlPage(
    '<FeatureCollection numberOfFeatures="1"><featureMember><land gml:id="1"><title>Grundstück</title><Preis_EUR>123.45</Preis_EUR></land></featureMember></FeatureCollection>',
    service + '&COUNT=1',
    {},
    '2026-10-09T00:00:00Z',
  );
  assert.equal(g.candidates[0].price_eur, 123.45);
  assert.equal(g.total_available_records, null);
  assert.equal(g.next.length, 1);
  assert.equal(
    geojsonPage(
      { type: 'FeatureCollection', features: [], numberMatched: -1 },
      service,
      {},
      '2026-10-09T00:00:00Z',
    ).total_available_records,
    null,
  );
});
test('Misreported page-local numberMatched cannot discard later official plots', () => {
  const xml = (id) =>
    '<FeatureCollection numberMatched="1"><featureMember><land gml:id="' +
    id +
    '"><title>Grundstück</title></land></featureMember></FeatureCollection>';
  const first = gmlPage(
    xml('a'),
    service + '&version=2.0.0&count=1&startIndex=0',
    { name: 'Gemeinde' },
    '2026-10-09T00:00:00Z',
  );
  assert.equal(first.next.length, 1);
  const second = gmlPage(
    xml('b'),
    first.next[0].url,
    first.next[0].profile,
    '2026-10-09T00:00:00Z',
  );
  assert.equal(second.candidates.length, 1);
  assert.equal(second.next.length, 1);
  assert.equal(second.total_available_records, null);
  assert.equal(second.total_claim_inconsistent, true);
  const repeated = gmlPage(
    xml('b'),
    second.next[0].url,
    second.next[0].profile,
    '2026-10-09T00:00:00Z',
  );
  assert.equal(repeated.next.length, 0);
  assert.equal(repeated.review, 'paging_no_progress');
});
test('Economic legacy endpoints stop before old false budget claims can escape', async () =>
  dbCase(async (a, b, DB) => {
    const j = await createSearchJob(empty, a),
      cfg = JSON.parse(
        (await DB.prepare('SELECT config FROM search_jobs WHERE id=?').bind(j.job_id).first())
          .config,
      );
    cfg.normalization_version = 5;
    await DB.prepare('UPDATE search_jobs SET config=? WHERE id=?')
      .bind(JSON.stringify(cfg), j.job_id)
      .run();
    await saveRecords(j.job_id, [raw()], a);
    assert.equal(
      (await listSearchResults({ job_id: j.job_id, selection: 'budget' }, a)).status,
      'needs_repair',
    );
    assert.equal(
      (await scout({ action: 'opportunities', parameters: { job_id: j.job_id } }, a)).status,
      'needs_repair',
    );
    assert.equal((await coverageSearch({ job_id: j.job_id }, a)).funnel, null);
    await repairSearch({ job_id: j.job_id }, a);
    assert.equal((await listSearchResults({ job_id: j.job_id, selection: 'budget' }, a)).total, 0);
  }));
test('HTTP500 advertised JSON recovers through GML once while original error remains documented', async () =>
  dbCase(async (a) => {
    const saved = globalThis.fetch;
    globalThis.fetch = async (raw) => {
      const u = String(raw);
      if (u.includes('cloudflare-dns'))
        return Response.json({ Answer: [{ type: 1, data: '8.8.8.8' }] });
      if (u.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
      if (u.includes('outputFormat')) return new Response('<ExceptionReport/>', { status: 500 });
      return new Response(
        '<FeatureCollection numberMatched="1"><member><land gml:id="1"><title>Baugrundstück</title><Preis_EUR>5000</Preis_EUR></land></member></FeatureCollection>',
      );
    };
    try {
      const j = await createSearchJob(empty, a);
      await enqueueTasks(
        j.job_id,
        [
          {
            kind: 'geojson',
            url: 'https://official-fallback.example/wfs?service=WFS&version=2.0.0&typeNames=gis:verkaufsgrund&outputFormat=json&count=10',
            profile: { name: 'Gemeinde' },
          },
        ],
        a,
      );
      const run = await runSearchJob({ job_id: j.job_id, request_budget: 2 }, a),
        tasks = (await getSearchTasks({ job_id: j.job_id }, a)).tasks;
      assert.equal(run.records.total, 1);
      assert.equal(tasks.length, 2);
      const parent = tasks.find((t) => t.kind === 'geojson');
      assert.equal(parent.status, 'done');
      assert.equal(parent.report.resolved, true);
      assert.match(parent.report.original_error, /HTTP 500/);
      assert.equal(run.unresolved_tasks, 0);
    } finally {
      globalThis.fetch = saved;
    }
  }));
test('Malformed advertised JSON is independently retried as GML and remains auditable', async () =>
  dbCase(async (a) => {
    const saved = globalThis.fetch;
    globalThis.fetch = async (raw) => {
      const u = String(raw);
      if (u.includes('cloudflare-dns'))
        return Response.json({ Answer: [{ type: 1, data: '8.8.8.8' }] });
      if (u.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /');
      return u.includes('outputFormat')
        ? Response.json({ type: 'FeatureCollection', features: null })
        : new Response('<FeatureCollection numberMatched="0"/>');
    };
    try {
      const j = await createSearchJob(empty, a);
      await enqueueTasks(
        j.job_id,
        [
          {
            kind: 'geojson',
            url: 'https://official-malformed.example/wfs?version=2.0.0&typeNames=gis:verkaufsgrund&outputFormat=json',
            profile: { name: 'Gemeinde' },
          },
        ],
        a,
      );
      const run = await runSearchJob({ job_id: j.job_id, request_budget: 2 }, a),
        tasks = (await getSearchTasks({ job_id: j.job_id }, a)).tasks;
      assert.equal(tasks.length, 2);
      assert.equal(run.unresolved_tasks, 0);
      assert.equal(tasks.find((t) => t.kind === 'geojson').report.resolved, true);
      assert.match(tasks.find((t) => t.kind === 'geojson').report.original_error, /GeoJSON/);
    } finally {
      globalThis.fetch = saved;
    }
  }));
