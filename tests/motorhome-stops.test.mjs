import assert from 'node:assert/strict';
import test from 'node:test';
import {
  STOPS,
  judgeStops,
  nightsNeeded,
  stopCase,
  stopMonth,
  stopsMarkdown,
} from '../src/motorhome-stops.mjs';

test('an average month of one site adds up by hand', () => {
  const s = { places: 10, nights: 60, price: 10, owner_share: 0.2, night_cost: 2, fixed_site: 50 };
  assert.equal(stopMonth(s), 50 * 6 - 50);
  assert.equal(stopMonth({ ...s, first_year: 0.5 }, { first: true }), 25 * 6 - 50);
});

test('a second site is opened only after the first year was good', () => {
  assert.ok(stopCase('base').sites > 1);
  assert.equal(stopCase('stress').sites, 1);
  assert.equal(stopCase('stress').months, 6 + STOPS.test_months);
});

test('the bad case loses more than the rule allows, so the idea fails', () => {
  assert.equal(judgeStops().verdict, 'REJECT');
  assert.ok(judgeStops().base.irr_after_own_pay_pct > 9);
  assert.ok(nightsNeeded() <= STOPS.base.nights);
  assert.match(stopsMarkdown(), /abgelehnt/);
});
