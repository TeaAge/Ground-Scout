import assert from 'node:assert/strict';
import test from 'node:test';
import { REVIEWS } from '../src/business-reviews.mjs';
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

test('VAT comes out of the margin in the year after the small business limit is passed', () => {
  const [, second, third] = businessCase(
    [{ service: 'stone' }, { service: 'smoke_alarms' }],
    'base',
  ).years;
  const { stone, smoke_alarms: alarms } = SERVICES;
  const cash = (y, vat) =>
    [stone, alarms].reduce(
      (sum, s) => sum + (s.base.jobs[y] * (s.base.price - s.base.cost)) / vat,
      0,
    ) -
    FIXED_EUR -
    alarms.added_fixed_eur;
  // The first year stays below 25,000 EUR, the second does not.
  assert.equal(second.cash_eur, Math.round(cash(1, 1)));
  assert.equal(third.cash_eur, Math.round(cash(2, 1.19)));
});

test('every idea names its prices, assumptions, rules and a test before money is spent', () => {
  for (const [key, s] of Object.entries(SERVICES)) {
    assert.ok(s.sources.length && s.sources.every((u) => /^https?:\/\//.test(u)), key);
    assert.ok(s.assumed.length && s.rules.length && s.test && s.basis, key);
    // The bad case is worse in price, time and number of jobs.
    assert.ok(s.stress.price <= s.base.price, key);
    assert.ok(s.stress.site_h + s.stress.around_h >= s.base.site_h + s.base.around_h, key);
    s.stress.jobs.forEach((n, i) => assert.ok(n <= s.base.jobs[i], key));
    assert.ok(s.resale_eur <= s.equipment_eur, key);
  }
});

test('reviews belong to an idea and an approved one names its condition', () => {
  for (const [key, v] of Object.entries(REVIEWS)) {
    assert.ok(SERVICES[key], key);
    assert.ok(v.max_eur <= 6000 && v.risk && v.per_hour, key);
    if (v.ok) assert.ok(v.when, key);
  }
  const report = businessMarkdown(rankBusinesses());
  assert.match(report, /\| nicht schlecht \| Laminat und Klick-Vinyl verlegen \| 60 % \|/);
  assert.match(report, /\| schlecht \| Minibagger/);
  assert.match(report, /Bedingung der Prüfer: zwei Betreuungsbehörden/);
  assert.ok(report.indexOf('| nicht schlecht |') < report.indexOf('| schlecht |'));
});
