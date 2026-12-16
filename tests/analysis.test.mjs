import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateResale, calculateAuction, calculateUse } from '../src/finance.mjs';
import { compareLand, diligence } from '../src/diligence.mjs';
import {
  saveProject,
  getProject,
  listProjects,
  deleteProject,
  saveSearch,
  listSearches,
} from '../src/portfolio.mjs';
import { localDatabase } from '../scripts/local-db.mjs';
import { rankAndFilter, validateSearch } from '../src/core.mjs';
import { allowedByRobots } from '../src/sources.mjs';
import worker from '../src/worker.mjs';
import { CLIENT } from '../src/client.mjs';

test('Resale accounts for fees, reserve, tax and delayed downside', () => {
  const x = calculateResale({ state: 'by', income_tax_reserve_percent: 20 });
  assert.equal(x.scenarios.base.entry_cost_eur, 13170);
  assert.equal(x.scenarios.base.profit_before_tax_reserve_eur, 6030);
  assert.equal(x.scenarios.base.profit_after_tax_reserve_eur, 4824);
  assert.equal(x.scenarios.base.peak_equity_with_reserve_eur, 16470);
  assert.equal(x.break_even_sale_eur, 13970);
  assert.equal(x.scenarios.stress.profit_after_tax_reserve_eur, 184);
  assert.ok(x.recommended_scenario_price_ceiling_eur < 20000);
  const at = calculateResale({ ...x.inputs, purchase_eur: x.max_purchase_for_target_profit_eur });
  assert.ok(Math.abs(at.scenarios.base.profit_after_tax_reserve_eur - 3000) < 0.02);
});
test('Financing changes equity and interest but never counts principal twice', () => {
  const base = calculateResale({ loan_eur: 0, state: 'by' }),
    loan = calculateResale({ loan_eur: 6000, annual_interest_percent: 10, state: 'by' });
  assert.equal(
    loan.scenarios.base.profit_before_tax_reserve_eur,
    base.scenarios.base.profit_before_tax_reserve_eur - 600,
  );
  assert.equal(
    loan.scenarios.base.peak_equity_with_reserve_eur,
    base.scenarios.base.peak_equity_with_reserve_eur - 5400,
  );
  assert.throws(() => calculateResale({ loan_eur: 50000 }));
});
test('Transfer-tax exemption is a strict threshold, not an allowance', () => {
  const a = calculateResale({ purchase_eur: 2500, state: 'nw' }),
    b = calculateResale({ purchase_eur: 2501, state: 'nw' });
  assert.equal(a.scenarios.base.transfer_tax_eur, 0);
  assert.equal(b.scenarios.base.transfer_tax_eur, 162.57);
});
test('Auction security is based on valuation and not added as purchase cost', () => {
  const x = calculateAuction({
    valuation_eur: 30000,
    cash_bid_eur: 12000,
    remaining_rights_eur: 6000,
    limits_status: 'active',
    days_to_distribution: 0,
    fees_eur: 0,
    state: 'by',
    reserve_eur: 0,
  });
  assert.equal(x.security_liquidity_eur, 3000);
  assert.equal(x.bid_to_valuation_percent, 60);
  assert.equal(x.economic_commitment_eur, 18630);
  assert.equal(x.cash_outlay_scenario_eur, 12630);
  assert.equal(x.security_is_additional_cost, false);
  assert.ok(x.review_gates.some((g) => g.includes('70 %')));
  assert.ok(!x.review_gates.some((g) => g.includes('Unter 50 %')));
});
test('Unknown auction limits are never inferred as removed', () => {
  const x = calculateAuction({ cash_bid_eur: 5000, valuation_eur: 20000 });
  assert.ok(x.review_gates.some((g) => g.includes('Gericht bestätigen')));
  assert.ok(
    calculateAuction({ limits_status: 'active', cash_bid_eur: 5000 }).review_gates.some((g) =>
      g.includes('Unter 50 %'),
    ),
  );
});
test('Small agricultural parcels yield correctly scaled income and rest value does not create operating payback', () => {
  const x = calculateUse({
    area_m2: 3000,
    land_all_in_eur: 15000,
    annual_operating_cost_eur: 0,
    vacancy_percent: 0,
  });
  assert.equal(x.annual_revenue_before_vacancy_eur, 107.1);
  assert.equal(x.operating_payback_year, null);
  assert.equal(x.cashflows.at(-1).terminal_cashflow_eur, 15000);
  assert.equal(x.implementation_status, 'permission_unresolved');
});
test('PV model includes grid, delayed revenue, degradation and replacement', () => {
  const x = calculateUse({
    mode: 'solar_operation',
    start_delay_years: 1,
    years: 3,
    replacement_year: 3,
    replacement_eur: 1000,
    vacancy_percent: 0,
    annual_operating_cost_eur: 100,
  });
  assert.equal(x.initial_investment_eur, 38000);
  assert.equal(x.budget_status, 'over_budget');
  assert.equal(x.cashflows[0].revenue_eur, 0);
  assert.equal(x.cashflows[1].revenue_eur, 588.05);
  assert.equal(x.cashflows[2].revenue_eur, 585.11);
  assert.equal(x.cashflows[2].replacement_eur, 1000);
});
test('Critical evidence cannot be averaged away or bypassed', () => {
  const missing = diligence();
  assert.ok(missing.critical_open_count > 0);
  const x = diligence({ evidence: [{ check_id: 'permission', status: 'documented' }] });
  assert.equal(x.checks.find((c) => c.id === 'permission').effective_status, 'claimed');
  const y = diligence({
    evidence: [
      { check_id: 'permission', status: 'not_applicable', note: 'skip', checked_at: '2026-10-01' },
    ],
  });
  assert.equal(y.checks.find((c) => c.id === 'permission').effective_status, 'missing');
  const z = diligence({
    evidence: [{ check_id: 'soil', status: 'blocked', note: 'Kontamination' }],
  });
  assert.equal(z.readiness, 'blocked');
  assert.throws(() =>
    diligence({
      evidence: [
        { check_id: 'soil', status: 'missing' },
        { check_id: 'soil', status: 'claimed' },
      ],
    }),
  );
});
test('Solar diligence includes network, planning and EEG; claimed documents never confer verification', () => {
  const blank = diligence({ strategy: 'solar_operation', auction: true });
  for (const k of ['grid', 'solarplanning', 'eeg', 'auction'])
    assert.ok(blank.checks.some((c) => c.id === k));
  const x = diligence({
    strategy: 'solar_operation',
    auction: true,
    evidence: blank.checks.map((c) => ({
      check_id: c.id,
      status: 'documented',
      note: 'Auskunft geprüft',
      document_name: 'Schriftliche Auskunft',
      checked_at: '2026-10-01',
    })),
  });
  assert.equal(x.readiness, 'needs_independent_review');
  assert.equal(x.verified_check_count, 0);
  assert.equal(x.documented_count, 0);
  assert.ok(x.critical_open_count > 0);
});
const target = {
  property_key: 'a',
  price_eur: 12000,
  area_m2: 500,
  postal_code: '12345',
  use: 'building',
  development: 'ready',
  servicing: 'paid',
  price_kind: 'asking_price',
};
const refs = [1, 2, 3].map((i) => ({
  ...target,
  property_key: 'ref' + i,
  price_eur: 20000,
  source_url: 'https://example.com/' + i,
  date: '2026-10-01',
}));
test('Comparable groups require independent matching properties and reject duplicates', () => {
  let x = compareLand({ target, references: refs });
  assert.equal(x.groups[0].discount_percent, 40);
  x = compareLand({
    target,
    references: [
      ...refs,
      { ...refs[0], id: 'duplicate' },
      { ...refs[0], property_key: 'field', use: 'agriculture' },
      { ...refs[0], property_key: 'old', date: '2020-01-01' },
    ],
  });
  assert.equal(x.accepted_count, 3);
  assert.equal(x.rejected.length, 3);
  assert.equal(
    compareLand({ target, references: refs.slice(0, 2) }).groups[0].discount_percent,
    null,
  );
  assert.throws(() => compareLand({ target, references: refs, adjustment_percent: 10 }));
});
test('Offer and transaction reference prices are never pooled', () => {
  const x = compareLand({
    target,
    references: [
      ...refs,
      { ...refs[0], property_key: 'transaction', price_kind: 'transaction', price_eur: 5000 },
    ],
  });
  assert.equal(x.groups.length, 2);
  assert.equal(x.groups.find((g) => g.kind === 'asking_price').discount_percent, 40);
  assert.equal(x.groups.find((g) => g.kind === 'transaction').discount_percent, null);
});
test('Persistent projects isolate users and reject stale updates', async () => {
  const DB = localDatabase(),
    a = { env: { DB }, userId: 'a' },
    b = { env: { DB }, userId: 'b' };
  try {
    const p = await saveProject({ title: 'Test', data: { notes: 'Private Notiz' } }, a);
    assert.equal(p.revision, 1);
    assert.equal((await listProjects({}, b)).projects.length, 0);
    await assert.rejects(getProject({ id: p.id }, b));
    assert.equal((await deleteProject({ id: p.id }, b)).deleted, false);
    const updated = await saveProject(
      { id: p.id, revision: 1, title: 'Neu', data: { notes: 'Neue Notiz' } },
      a,
    );
    assert.equal(updated.revision, 2);
    await assert.rejects(saveProject({ id: p.id, revision: 1, title: 'Stale', data: {} }, a));
    assert.equal((await getProject({ id: p.id }, a)).data.notes, 'Neue Notiz');
    await saveSearch({ title: 'Budget', filters: { budget_eur: 20000 } }, a);
    assert.equal((await listSearches({}, a)).searches[0].filters.purchase_fee_min_eur, 750);
    assert.equal((await listSearches({}, b)).searches.length, 0);
  } finally {
    DB.close();
  }
});
test('Search filters enforce area, locality, risk and fee minimum', () => {
  const item = {
    id: 'x',
    title: 'Baugrundstück',
    location: '12345 Musterstadt',
    source: 'sale',
    price_eur: 10000,
    state: 'by',
    area_m2: 500,
    building_status: 'indicated',
    solar_status: 'needs_review',
    issues: ['Nur Grundstücksanteil'],
  };
  assert.equal(rankAndFilter([item], validateSearch({ excluded_risks: ['partial'] })).length, 0);
  assert.equal(rankAndFilter([item], validateSearch({ postal_prefix: '54' })).length, 0);
  assert.equal(rankAndFilter([item], validateSearch({ max_area_m2: 400 })).length, 0);
  assert.equal(
    rankAndFilter([item], validateSearch({ locality: 'Muster', postal_prefix: '123' }))[0].costs
      .total_eur,
    11100,
  );
  assert.throws(() => validateSearch({ postal_prefix: 'abc' }));
  assert.throws(() => validateSearch({ auction_before: '2026-02-30' }));
});
test('Robots policy applies bot-specific groups before wildcard groups', () => {
  const r =
    'User-agent: *\nAllow: /\nUser-agent: GrundScout\nDisallow: /private\nAllow: /private/open';
  assert.equal(allowedByRobots(r, '/private/x'), false);
  assert.equal(allowedByRobots(r, '/private/open'), true);
});
test('API and MCP reject foreign-origin writes and missing identity', async () => {
  const req = (origin, identity) =>
    new Request('https://test.example/api/tool', {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/json',
        ...(identity ? { 'oai-authenticated-user-id': 'a' } : {}),
      },
      body: JSON.stringify({ name: 'save_land_project', arguments: { title: 'x', data: {} } }),
    });
  assert.equal((await worker.fetch(req('https://test.example', false))).status, 401);
  assert.equal(
    (await worker.fetch(req('https://evil.example', true), { AUTH_MODE: 'trusted-sites-proxy' }))
      .status,
    403,
  );
  const r = await worker.fetch(req('https://test.example', true), {
    AUTH_MODE: 'trusted-sites-proxy',
  });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /nicht verfügbar/);
});
test('Browser script compiles and research download contains the full cited guide', async () => {
  assert.doesNotThrow(() => new Function(CLIENT));
  const r = await worker.fetch(new Request('https://example.com/research.md'));
  const t = await r.text();
  assert.ok(t.length > 25000);
  assert.match(t, /EStG/);
  assert.match(t, /Netzanschluss/);
});

test('Postal reference resolves known locations and radius stays explicitly approximate', async () => {
  const { postalLocation, distanceKm } = await import('../src/geography.mjs');
  assert.equal(postalLocation('01067 Dresden').state, 'sn');
  assert.equal(postalLocation('10115 Berlin').state, 'be');
  assert.equal(postalLocation('99999 Unbekannt'), null);
  assert.equal(distanceKm(postalLocation('10115'), postalLocation('10115')), 0);
  const options = validateSearch({ center_postal_code: '10115', radius_km: 30 });
  const item = {
    id: 'berlin',
    title: 'Baugrundstück',
    location: '10115 Berlin',
    source: 'sale',
    state: 'be',
    price_eur: 10000,
    area_m2: 500,
    geo: postalLocation('10115'),
    building_status: 'indicated',
    solar_status: 'needs_review',
    issues: [],
  };
  assert.equal(rankAndFilter([item], options)[0].distance_km_approx, 0);
  assert.equal(rankAndFilter([{ ...item, geo: postalLocation('01067') }], options).length, 0);
  assert.throws(() => validateSearch({ center_postal_code: '99999', radius_km: 30 }));
});
test('A street name containing Wald is not confused with woodland land use', async () => {
  const { classify } = await import('../src/core.mjs');
  assert.equal(classify('Baugrundstück Waldstraße 10').building_status, 'indicated');
  assert.equal(classify('Waldgrundstück').building_status, 'unknown');
});

test('Simple assessment rejects missing, future and stale value dates', async () => {
  const { assessLand } = await import('../src/core.mjs');
  const c = {
    price_eur: 10000,
    price_kind: 'asking_price',
    reference_value_eur: 20000,
    reference_type: 'appraisal',
    reference_url: 'https://example.com/value',
  };
  for (const date of [undefined, '2099-01-01', '2020-01-01', '2026-02-30'])
    assert.equal(
      assessLand({ candidates: [{ ...c, ...(date ? { reference_date: date } : {}) }] })[0]
        .discount_percent,
      null,
    );
  assert.equal(
    assessLand({ candidates: [{ ...c, reference_date: '2026-10-01' }] })[0].discount_percent,
    50,
  );
});
