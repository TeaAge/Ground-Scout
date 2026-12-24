import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BOOTHS,
  boothCase,
  boothMarkdown,
  boothMonth,
  judgeBooths,
  salesNeeded,
  weekendTest,
} from '../src/photo-booths.mjs';

test('the month of one booth adds up by hand, with and without VAT', () => {
  const s = { sales: 100, price: 5, venue_share: 0.2, running: 50 };
  assert.ok(Math.abs(boothMonth(s) - (100 * (4 - 0.12 - 0.22) - 50)) < 1e-9);
  assert.ok(boothMonth(s, true) < boothMonth(s));
  const r = boothCase('base', { most: 1 });
  assert.equal(r.settled_eur_month, Math.round(boothMonth(BOOTHS.base) - BOOTHS.base.fixed));
});

test('a weak first booth ends the test and nothing more is bought', () => {
  const r = boothCase('stress', { used: true });
  assert.equal(r.booths, 1);
  assert.equal(r.months, BOOTHS.stress.venue_every + BOOTHS.used.test_months);
  assert.ok(r.profit_before_tax_eur < 0);
  assert.ok(boothCase('stress').months > r.months);
  assert.equal(boothCase('base', { used: true, change: { sales: 80 } }).booths, 1);
});

test('the used plan changes only machine price and building hours, never sales or resale', () => {
  for (const scene of ['base', 'stress'])
    assert.deepEqual(Object.keys(BOOTHS.used[scene]).sort(), ['booth', 'build_hours']);
});

test('the verdicts follow the rule: new and used booths both fail', () => {
  assert.equal(judgeBooths().verdict, 'REJECT');
  assert.equal(judgeBooths({ used: true }).verdict, 'REJECT');
  // The plan itself would do; the bad case loses more than a fifth of the budget.
  assert.ok(boothCase('base', { used: true }).irr_after_own_pay_pct > 9);
  assert.ok(boothCase('stress', { used: true }).profit_before_tax_eur < -4000);
  assert.equal(judgeBooths({ used: true, most: 1 }).verdict, 'REJECT');
  const least = salesNeeded({ used: true });
  assert.ok(least > 50 && least <= BOOTHS.base.sales);
  assert.ok(salesNeeded({ used: true, change: { price: 5 } }) < least);
});

test('many booths cross the VAT limit and the report names the open question', () => {
  assert.equal(boothCase('base', { most: 10 }).vat, true);
  assert.equal(boothCase('base', { used: true }).vat, false);
  assert.match(boothMarkdown(), /unbelegt/);
});

test('counting on weekends costs less than a failed booth', () => {
  const bad = weekendTest('stress');
  assert.ok(bad.profit_before_tax_eur < 0);
  assert.ok(
    bad.profit_before_tax_eur > boothCase('stress', { used: true }).profit_before_tax_eur / 1.5,
  );
});
