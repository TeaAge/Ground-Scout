import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FIXED_EUR,
  OFFICE_HOURS,
  SERVICES,
  START_EUR,
  businessCase,
  businessMarkdown,
  evaluateBusiness,
  rankBusinesses,
} from '../src/service-business.mjs';

test('three years of a service firm add up by hand', () => {
  const { base, resale_eur, equipment_eur } = SERVICES.stone;
  const jobs = base.jobs.reduce((a, b) => a + b, 0);
  const profit =
    jobs * (base.price - base.cost) - 3 * FIXED_EUR - START_EUR - equipment_eur + resale_eur;
  const result = businessCase([{ service: 'stone' }], 'base');
  assert.equal(result.profit_before_tax_eur, profit);
  assert.equal(result.hours, Math.round(jobs * (base.site_h + base.around_h) + 3 * OFFICE_HOURS));
  assert.ok(result.surplus_after_own_pay_eur < result.profit_after_tax_eur);
});

test('gear for a second service is bought later and only the first step is at risk', () => {
  const both = evaluateBusiness([{ service: 'stone' }, { service: 'gutter', from: 1 }]);
  const one = evaluateBusiness([{ service: 'stone' }]);
  assert.equal(both.first_step_eur, one.first_step_eur);
  assert.equal(both.capital_eur, one.capital_eur + SERVICES.gutter.equipment_eur);
  assert.equal(both.quit_after_first_season_eur, one.quit_after_first_season_eur);
  assert.equal(both.base.years[0].revenue_eur, one.base.years[0].revenue_eur);
});

test('a firm that loses money in the bad case or underpays its owner does not pass', () => {
  for (const x of rankBusinesses()) {
    if (x.verdict !== 'PASS') continue;
    assert.ok(x.stress.profit_before_tax_eur >= 0);
    assert.ok(x.base.surplus_after_own_pay_eur > 0);
  }
  assert.equal(evaluateBusiness([{ service: 'stairs' }]).verdict, 'REJECT');
  assert.equal(evaluateBusiness([{ service: 'stone' }], { budget_eur: 3000 }).verdict, 'REJECT');
});

test('the report names assumptions, sources and the test before buying', () => {
  const report = businessMarkdown(rankBusinesses());
  assert.match(report, /Angenommen, nicht belegt/);
  assert.match(report, /https:\/\//);
  assert.match(report, /nicht kaufen/);
});
