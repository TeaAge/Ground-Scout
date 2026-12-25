import assert from 'node:assert/strict';
import test from 'node:test';
import { PERSON_NIGHTS, POD, judgePods, podCase, podMarkdown } from '../src/sleeping-pods.mjs';

test('the nights of the year are fully spread over the months', () => {
  assert.ok(Math.abs(POD.season.reduce((a, b) => a + b, 0) - 1) < 1e-9);
});

test('the last year adds up by hand', () => {
  const r = podCase('base', { kit: 'self' });
  const s = POD.base;
  const each = (s.nights / POD.persons) * s.price * s.share - s.upkeep_year;
  assert.ok(Math.abs(r.settled_eur_year - r.pods * each) < 2);
});

test('pods are bought from what is there and the budget holds', () => {
  for (const kit of ['self', 'bought'])
    for (const first of [1, 2]) {
      const r = podCase('base', { kit, first });
      assert.ok(r.pods >= first && r.pods <= POD.most);
      assert.ok(r.capital_eur <= 20000);
    }
  assert.equal(podCase('stress', { first: 1, budget_eur: 5000 }).pods, 0);
});

test('fewer nights earn less, and the measured middle fails while the best quarter passes', () => {
  const profit = (nights) =>
    podCase('base', { kit: 'self', change: { nights } }).profit_before_tax_eur;
  assert.ok(profit(PERSON_NIGHTS.low) < profit(PERSON_NIGHTS.median));
  assert.equal(judgePods({ kit: 'self' }).verdict, 'REJECT');
  assert.equal(judgePods({ kit: 'self', change: { nights: PERSON_NIGHTS.high } }).verdict, 'PASS');
  assert.match(podMarkdown(), /Schlaffässer/);
});
