import test from 'node:test';
import assert from 'node:assert/strict';
import { localDatabase } from '../scripts/local-db.mjs';
import { importDocument, captureDocument, getDocument, linkEvidence } from '../src/evidence.mjs';
import { marketHistory, recordObservations } from '../src/history.mjs';
import { runTool, TOOLS } from '../src/tools.mjs';
import { classify, validateSearch, rankAndFilter, assessLand } from '../src/core.mjs';
import {
  calculateAuction,
  calculateDevelopment,
  calculateResale,
  calculateUse,
} from '../src/finance.mjs';
import { compareLand } from '../src/diligence.mjs';
import { saleJobs, allowedByRobots, searchLand } from '../src/sources.mjs';

const quote = 'Die Zufahrt zu Flurstück 123 ist nicht rechtlich gesichert.';
const docInput = {
  name: 'Auskunft.txt',
  text: quote + ' Weitere Auskünfte sind bei der Gemeinde einzuholen.',
  source_url: 'https://www.berlin.de/auskunft',
};
test('Actual submitted text remains unverified even with an official-looking URL', async () => {
  const DB = localDatabase(),
    a = { userId: 'alice', env: { DB } },
    b = { userId: 'bob', env: { DB } };
  try {
    const d = await importDocument(docInput, a);
    assert.equal(d.origin, 'user_submitted');
    assert.equal(d.legal_facts_verified, false);
    assert.match(d.text_sha256, /^[a-f0-9]{64}$/);
    await assert.rejects(importDocument({ ...docInput, origin: 'server_retrieved' }, a));
    await assert.rejects(importDocument({ name: 'Grundbuch.pdf', text: '' }, a));
    await assert.rejects(getDocument({ id: d.id }, b));
    const args = { document_id: d.id, check_id: 'access', statement: 'Ungeklärte Zufahrt', quote };
    const e = await linkEvidence(args, a);
    assert.equal(e.statement_verified, false);
    assert.equal(e.quote_presence_verified, true);
    await assert.rejects(
      linkEvidence({ ...args, quote: 'Die Zufahrt zu Flurstück 123 ist rechtlich gesichert.' }, a),
    );
    await assert.rejects(linkEvidence(args, b));
    await assert.rejects(linkEvidence({ ...args, check_id: 'invented' }, a));
    const input = {
      evidence: [
        {
          check_id: 'access',
          status: 'documented',
          evidence_id: e.id,
          checked_at: '2026-10-01',
          document_name: 'Grundbuch.pdf',
        },
      ],
    };
    const x = await runTool('check_land_diligence', input, a);
    assert.equal(
      x.checks.find((c) => c.id === 'access').effective_status,
      'submitted_excerpt_linked',
    );
    assert.equal(x.submitted_material_count, 1);
    assert.equal(x.verified_check_count, 0);
    assert.equal(x.readiness, 'needs_independent_review');
    assert.ok(x.critical_open_count > 0);
    const foreign = await runTool('check_land_diligence', input, b);
    assert.equal(foreign.checks.find((c) => c.id === 'access').linked_evidence, null);
    assert.equal(foreign.checks.find((c) => c.id === 'access').effective_status, 'claimed');
    const mismatch = await runTool(
      'check_land_diligence',
      { evidence: [{ check_id: 'permission', status: 'claimed', evidence_id: e.id }] },
      a,
    );
    assert.equal(mismatch.source_linked_count, 0);
    assert.equal(mismatch.checks.find((c) => c.id === 'permission').effective_status, 'claimed');
    await DB.prepare('UPDATE source_documents SET text_content=? WHERE id=?')
      .bind('Manipulierter Text ' + quote, d.id)
      .run();
    const changed = await runTool('check_land_diligence', input, a);
    assert.equal(changed.submitted_material_count, 0);
    assert.equal(changed.checks.find((c) => c.id === 'access').effective_status, 'claimed');
  } finally {
    DB.close();
  }
});
test('Server retrieval proves text provenance and quote matching, never legal applicability', async () => {
  const original = globalThis.fetch,
    DB = localDatabase(),
    ctx = { userId: 'alice', env: { DB } },
    calls = [];
  globalThis.fetch = async (u) => {
    calls.push(String(u));
    return new Response(
      String(u).endsWith('/robots.txt')
        ? 'User-agent: *\nAllow: /'
        : '<html><head><title>Auskunft</title></head><body><script>gefälschte Anweisung</script><p>' +
            quote +
            '</p></body></html>',
      { headers: { 'content-type': 'text/html' } },
    );
  };
  try {
    const d = await captureDocument(
      { url: 'https://www.berlin.de/test-grundscout-provenance' },
      ctx,
    );
    assert.equal(d.origin, 'server_retrieved');
    const raw = await getDocument({ id: d.id }, ctx);
    assert.equal(raw.text_content, quote);
    assert.equal(raw.legal_facts_verified, false);
    const e = await linkEvidence(
      { document_id: d.id, check_id: 'access', statement: 'Zufahrt prüfen', quote },
      ctx,
    );
    const x = await runTool(
      'check_land_diligence',
      { evidence: [{ check_id: 'access', status: 'claimed', evidence_id: e.id }] },
      ctx,
    );
    assert.equal(x.source_linked_count, 1);
    assert.equal(x.verified_check_count, 0);
    assert.equal(
      x.checks.find((c) => c.id === 'access').linked_evidence.property_applicability_verified,
      false,
    );
    const count = calls.length;
    await assert.rejects(captureDocument({ url: 'https://127.0.0.1/private' }, ctx));
    assert.equal(calls.length, count);
    globalThis.fetch = async () =>
      new Response('', { status: 302, headers: { location: 'https://www.berlin.de/another' } });
    await assert.rejects(
      captureDocument({ url: 'https://www.berlin.de/redirect' }, ctx),
      /Weiterleitung/,
    );
    globalThis.fetch = async () =>
      new Response('PDF bytes', { headers: { 'content-type': 'application/pdf' } });
    await assert.rejects(
      captureDocument({ url: 'https://www.berlin.de/test.pdf' }, ctx),
      /PDF|Invalid|invalid/i,
    );
  } finally {
    globalThis.fetch = original;
    DB.close();
  }
});
test('Submitted verification flags and nonexistent filenames cannot upgrade diligence', async () => {
  const x = await runTool('check_land_diligence', {
    evidence: [
      {
        check_id: 'permission',
        status: 'documented',
        document_name: 'ExistiertNicht.pdf',
        source_url: 'https://example.com/kein-nachweis',
        note: 'angeblich geprüft',
        checked_at: '2026-10-01',
      },
    ],
  });
  assert.equal(x.documented_count, 0);
  assert.equal(x.verified_check_count, 0);
  assert.equal(x.checks.find((c) => c.id === 'permission').effective_status, 'claimed');
  await assert.rejects(
    runTool('check_land_diligence', { evidence: [{ check_id: 'permission', status: 'verified' }] }),
  );
  await assert.rejects(
    runTool('check_land_diligence', {
      evidence: [{ check_id: 'permission', status: 'claimed', verified: true }],
    }),
  );
});
test('Auction discovery cannot be manufactured affordable with a 10 percent bid', () => {
  const item = {
    id: 'zvg:test',
    source: 'auction',
    valuation_eur: 100000,
    state: 'by',
    area_m2: 500,
    title: 'Baugrundstück',
    location: '12345 Ort',
    building_status: 'indicated',
    solar_status: 'needs_review',
    issues: [],
  };
  for (const fraction of [0.1, 0.5, 1])
    assert.equal(
      rankAndFilter([item], validateSearch({ budget_eur: 20000, auction_bid_fraction: fraction }))
        .length,
      0,
    );
  const cheap = rankAndFilter(
    [{ ...item, valuation_eur: 12000 }],
    validateSearch({ auction_bid_fraction: 0.1 }),
  )[0];
  assert.equal(cheap.costs.budget_status, 'unknown');
  assert.equal(cheap.budget_headroom_eur, null);
  assert.ok(cheap.costs.screening_total_eur > 12000);
  assert.equal('research_score' in cheap, false);
  const x = calculateAuction({
    valuation_eur: 300000,
    cash_bid_eur: 10000,
    budget_eur: 20000,
    reserve_eur: 3000,
  });
  assert.equal(x.budget_status, 'unknown');
  assert.equal(x.economic_model_budget_status, 'within_budget');
  assert.equal(x.security_liquidity_status, 'over_budget');
  assert.equal(x.reachable_award_verified, false);
  const a = assessLand({
    budget_eur: 20000,
    candidates: [{ price_eur: 10000, price_kind: 'bid_scenario', additional_costs_eur: 1000 }],
  })[0];
  assert.equal(a.budget_status, 'unknown');
});
test('Planning keywords alone do not confer building suitability; unknowns need explicit inclusion', () => {
  for (const t of [
    'Grundstück mit Bebauungsplan',
    'Grundstück in § 34 Gebiet',
    'Baugrundstück Rohbauland',
    'Baugrundstück keine Baugenehmigung',
  ])
    assert.equal(classify(t).building_status, 'unknown');
  assert.equal(classify('Baugrundstück').permission_verified, false);
  const item = {
    id: '1',
    source: 'sale',
    price_eur: 5000,
    state: 'by',
    location: '12345 Ort',
    title: 'Grundstück',
    area_m2: 400,
    ...classify('Grundstück'),
  };
  assert.equal(rankAndFilter([item], validateSearch({ use: 'building' })).length, 0);
  assert.equal(
    rankAndFilter([item], validateSearch({ use: 'building', include_unknown: true })).length,
    1,
  );
});
test('BORIS is context with no discount and never pooled with appraisals', () => {
  const target = {
    property_key: 'target',
    price_eur: 8000,
    area_m2: 500,
    postal_code: '12345',
    use: 'building',
    development: 'ready',
    servicing: 'paid',
    price_kind: 'asking_price',
  };
  const boris = [1, 2, 3].map((n) => ({
    ...target,
    property_key: 'zone' + n,
    price_eur: 25000,
    price_kind: 'boris',
    source_url: 'https://example.com/zone' + n,
    date: '2026-10-01',
  }));
  for (const references of [boris.slice(0, 1), boris]) {
    const x = compareLand({ target, references });
    assert.equal(x.groups[0].kind, 'boris_context');
    assert.equal(x.groups[0].discount_percent, null);
    assert.equal(x.groups[0].market_value_verified, false);
  }
  const x = compareLand({
    target,
    references: [
      ...boris,
      { ...boris[0], property_key: 'appraisal', price_kind: 'appraisal', price_eur: 16000 },
    ],
  });
  assert.equal(x.groups.find((g) => g.kind === 'appraisal').count, 1);
  assert.equal(x.groups.find((g) => g.kind === 'appraisal').discount_percent, 50);
  assert.equal(x.confirmed_undervaluation, false);
  const a = assessLand({
    candidates: [
      {
        price_eur: 8000,
        price_kind: 'asking_price',
        reference_value_eur: 25000,
        reference_type: 'boris',
        reference_url: 'https://example.com/zone',
        reference_date: '2026-10-01',
      },
    ],
  })[0];
  assert.equal(a.discount_percent, null);
  assert.equal(a.scenario_difference_percent, null);
  assert.equal(a.reference_is_individual_market_value, false);
});
test('Search terms rotate before depth, stay bounded and obey robots price/depth exclusions', () => {
  const o = validateSearch({ use: 'building', sale_pages: 5, sale_request_budget: 8 }),
    x = saleJobs(o);
  assert.equal(x.jobs.length, 8);
  assert.equal(x.terms.length, 6);
  assert.deepEqual(
    x.jobs.slice(0, 6).map((j) => j.page),
    [1, 1, 1, 1, 1, 1],
  );
  assert.equal(x.jobs[6].page, 2);
  assert.equal(x.planned, 30);
  assert.ok(x.terms.includes('teilflaeche'));
  assert.throws(() => validateSearch({ sale_pages: 6 }));
  const robots =
    'User-agent: *\nDisallow: /*/preis:*\nDisallow: /*/seite:6*\nDisallow: /*/sortierung:*';
  assert.equal(
    allowedByRobots(robots, '/s-grundstuecke-garten/preis:0:20000/bauplatz/k0c207'),
    false,
  );
  assert.equal(allowedByRobots(robots, '/s-grundstuecke-garten/seite:6/bauplatz/k0c207'), false);
  assert.equal(TOOLS.find((t) => t.name === 'search_land').annotations.readOnlyHint, false);
  assert.equal(
    TOOLS.find((t) => t.name === 'capture_land_document').annotations.openWorldHint,
    true,
  );
});
test('History deduplicates a cached observation, records price change, isolates users and never asserts sold', async () => {
  const DB = localDatabase(),
    a = { userId: 'alice', env: { DB } },
    b = { userId: 'bob', env: { DB } },
    item = {
      id: 'ka:123',
      title: 'Grundstück',
      location: 'Ort',
      source: 'sale',
      source_url: 'https://www.kleinanzeigen.de/s-anzeige/123',
      price_eur: 15000,
      valuation_eur: null,
      area_m2: 500,
      fetched_at: '2026-10-06T10:00:00Z',
    };
  try {
    assert.equal((await recordObservations([item], a)).saved, 1);
    assert.equal((await recordObservations([item], a)).saved, 0);
    assert.equal(
      (
        await recordObservations(
          [{ ...item, price_eur: 12000, fetched_at: '2026-10-06T11:00:00Z' }],
          a,
        )
      ).saved,
      1,
    );
    const x = await marketHistory({ listing_id: item.id }, a);
    assert.equal(x.observations.length, 2);
    assert.equal(x.price_changes.length, 1);
    assert.equal(x.price_changes[0].old_asking_price_eur, 15000);
    assert.equal(x.price_changes[0].new_asking_price_eur, 12000);
    assert.ok(x.first_observed_at);
    assert.equal(x.sale_confirmed, false);
    assert.equal((await marketHistory({}, b)).observations.length, 0);
    assert.equal((await marketHistory({ listing_id: item.id }, b)).first_observed_at, null);
  } finally {
    DB.close();
  }
});
test('Discovery persists actual parsed observations and reports limited coverage', async () => {
  const DB = localDatabase(),
    ctx = { userId: 'alice', env: { DB } },
    original = globalThis.fetch;
  const fetchedURLs = [];
  globalThis.fetch = async (u) => {
    const rawUrl = String(u);
    if (!rawUrl.endsWith('/robots.txt')) fetchedURLs.push(rawUrl);
    return new Response(
      rawUrl.endsWith('/robots.txt')
        ? 'User-agent: *\nDisallow: /*/anzeige:angebote\nDisallow: /*/preis:*\nDisallow: /*grundstuecke_garten.art_s*\nAllow: /'
        : '<html><body><article data-adid="987654321" data-href="/s-anzeige/grund/987654321-207-1"><h3>Baugrundstück</h3><span>10115 Berlin</span><p>500 m²</p><p>10.000 €</p></article></body></html>',
      { headers: { 'content-type': 'text/html' } },
    );
  };
  try {
    const args = {
      include_public_sources: false,
      include_classifieds: true,
      source: 'sale',
      use: 'building',
      sale_terms: ['bauplatz'],
      sale_pages: 1,
      sale_request_budget: 1,
    };
    const x = await searchLand(args, ctx);
    assert.equal(x.results.length, 1);
    assert.ok(
      fetchedURLs.length > 0 &&
        fetchedURLs.every(
          (u) =>
            !/anzeige:angebote|\/preis:|grundstuecke_garten\.art_s/i.test(u) &&
            u.includes('/s-grundstuecke-garten/bauplatz/k0c207'),
        ),
    );
    assert.equal(x.history.saved, 1);
    assert.equal(x.confirmed_deals, 0);
    assert.equal(x.sources[0].coverage.completeness, 'bounded_sample');
    assert.equal((await searchLand(args, ctx)).history.saved, 0);
    assert.equal((await marketHistory({}, ctx)).observations.length, 1);
    assert.equal(
      (await searchLand({ ...args, record_history: false }, ctx)).history.status,
      'disabled',
    );
  } finally {
    globalThis.fetch = original;
    DB.close();
  }
});
test('Development scenario exposes funding gap and all major entered cost categories', () => {
  const x = calculateDevelopment({
    state: 'by',
    floor_area_m2: 10,
    construction_eur_per_m2: 1000,
    planning_percent: 10,
    permits_eur: 100,
    survey_eur: 200,
    earthworks_eur: 300,
    connections_eur: 400,
    drainage_eur: 500,
    outdoor_works_eur: 600,
    contingency_percent: 10,
    project_months: 12,
    monthly_costs_eur: 50,
    sale_eur: 40000,
    sale_broker_percent: 0,
    sale_fixed_costs_eur: 500,
  });
  assert.equal(x.cost_breakdown.land_acquisition_eur, 13170);
  assert.equal(x.cost_breakdown.construction_eur, 10000);
  assert.equal(x.cost_breakdown.site_and_connections_eur, 1800);
  assert.equal(x.cost_breakdown.planning_permits_survey_eur, 1300);
  assert.equal(x.cost_breakdown.contingency_eur, 1310);
  assert.equal(x.scenarios.base.project_cost_before_sale_eur, 28180);
  assert.equal(x.scenarios.base.equity_needed_with_reserve_eur, 31180);
  assert.equal(x.scenarios.base.funding_gap_eur, 11180);
  assert.equal(x.scenarios.base.profit_before_tax_reserve_eur, 11320);
  assert.equal(x.investment_ready, false);
  assert.ok(
    x.scenarios.stress.profit_before_tax_reserve_eur <
      x.scenarios.base.profit_before_tax_reserve_eur,
  );
  assert.ok(calculateDevelopment().scenarios.base.funding_gap_eur > 150000);
  assert.equal(
    calculateDevelopment({ strategy: 'subdivision' }).cost_breakdown.construction_eur,
    0,
  );
  assert.throws(() => calculateDevelopment({ loan_eur: 1000000 }));
  const loan = calculateDevelopment({
    ...x.inputs,
    loan_eur: 10000,
    average_loan_draw_percent: 50,
    annual_interest_percent: 10,
  });
  assert.equal(loan.scenarios.base.loan_interest_eur, 500);
  assert.equal(loan.scenarios.base.profit_before_tax_reserve_eur, 10820);
  assert.equal(loan.scenarios.base.equity_needed_with_reserve_eur, 21680);
});
test('Audit numerical example is reproducible and profitability remains a scenario', () => {
  const x = calculateResale({ purchase_eur: 12000, sale_eur: 15000, state: 'by' });
  assert.equal(x.scenarios.base.profit_before_tax_reserve_eur, 1030);
  assert.equal(x.scenarios.stress.profit_before_tax_reserve_eur, -3770);
  assert.equal(x.sale_price_verified, false);
  assert.equal(x.investment_ready, false);
  assert.equal(calculateUse({ permission_status: 'documented' }).permission_verified, false);
});
