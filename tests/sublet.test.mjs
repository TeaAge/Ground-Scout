import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SUBLET,
  evaluateSublet,
  findStores,
  pairStores,
  readStore,
  subletCase,
  subletMarkdown,
} from '../src/sublet.mjs';

const card = (id, title, price_eur, extra = {}) => ({
  id,
  url: `https://example.org/${id}`,
  title,
  text: '',
  price_eur,
  area_m2: null,
  location: '12345 Musterstadt',
  latitude: 51,
  longitude: 10,
  ...extra,
});

test('stores and small rooms are told apart; requests and rooms for people are left out', () => {
  assert.equal(readStore(card('a', 'Lagerraum 150 m²', 500)).kind, 'store');
  assert.equal(readStore(card('b', 'Kellerraum 12,5 m²', 150)).eur_m2, 12);
  assert.equal(readStore(card('c', 'Suche Lagerraum 15 m²', 100)), null);
  assert.equal(readStore(card('d', 'Übungsraum 15 m²', 300)), null);
  assert.equal(readStore(card('e', 'Büro 120 m²', 500)), null);
  assert.equal(readStore(card('f', 'Lagerraum', 100)), null);
});

test('a store counts only with small rooms nearby', () => {
  const store = readStore(card('a', 'Lager 150 m²', 500));
  const rooms = [10, 14].map((p, i) => readStore(card(`r${i}`, 'Kellerraum 10 m²', p * 10)));
  const far = rooms.map((r) => ({ ...r, latitude: 48 }));
  assert.equal(pairStores([store, ...far]).length, 0);
  const [pair] = pairStores([store, ...rooms]);
  assert.equal(pair.local_eur_m2, 12);
});

test('the settled month adds up by hand for both kinds of lease', () => {
  const input = { area_m2: 100, rent_eur: 300, local_eur_m2: 20 };
  const { net, price, occupancy, side, other } = SUBLET.base;
  const paid = 100 * net * 20 * price * occupancy;
  assert.equal(
    subletCase(input, 'base').settled_eur_month,
    Math.round(paid - 300 - 100 * side - other),
  );
  const turnover = subletCase({ ...input, turnover_lease: true }, 'base');
  assert.equal(turnover.settled_eur_month, Math.round(paid * (1 - SUBLET.owner_share) - other));
  assert.equal(turnover.owner_eur_month, Math.round(paid * SUBLET.owner_share - 100 * side));
});

test('a losing case ends early, and a turnover lease cannot lose rent', () => {
  const input = { area_m2: 165, rent_eur: 600, local_eur_m2: 15 };
  const fixed = evaluateSublet(input);
  const turnover = evaluateSublet({ ...input, turnover_lease: true });
  assert.equal(fixed.verdict, 'REJECT');
  assert.equal(fixed.stress.months, SUBLET.stop_month);
  assert.ok(turnover.stress.profit_before_tax_eur > fixed.stress.profit_before_tax_eur);
  assert.ok(turnover.base.capital_eur < fixed.base.capital_eur);
  assert.equal(turnover.verdict, 'PASS');
  // The same store at a rent the owner would lose by the change.
  const dear = evaluateSublet({ ...input, rent_eur: 1500, turnover_lease: true });
  assert.equal(dear.owner_agrees, false);
  assert.equal(dear.verdict, 'REJECT');
});

test('the search stops when the source refuses and the report says so', async () => {
  let calls = 0;
  const found = await findStores({
    pause_ms: 0,
    fetchImpl: async () => {
      calls++;
      throw new Error('Quelle antwortet mit HTTP 429');
    },
  });
  assert.equal(calls, 1);
  assert.match(subletMarkdown(found), /## Fehler[\s\S]*429/);
});
