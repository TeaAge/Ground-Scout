import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ROAMING,
  YARD,
  findYards,
  highestGroundRent,
  judgeRoaming,
  judgeYard,
  readBox,
  readGround,
  rentsNear,
  roamingCase,
  slowestOrders,
  yardCase,
  yardMarkdown,
} from '../src/storage-yard.mjs';

const card = (id, title, extra = {}) => ({
  id,
  url: `https://www.kleinanzeigen.de/s-anzeige/x/${id}`,
  title,
  text: '',
  price_eur: null,
  area_m2: null,
  location: '85049 Ingolstadt',
  latitude: 48.76,
  longitude: 11.42,
  ...extra,
});

test('the settled month of a yard adds up by hand', () => {
  const r = yardCase({ ground_eur_month: 200, area_m2: 480, rent_eur: 150 }, 'base');
  assert.equal(
    r.settled_eur_month,
    Math.round(r.containers * YARD.base.filled * 150 - 200 - YARD.base.running),
  );
  assert.ok(r.containers <= 480 / YARD.m2_per_container);
  assert.ok(r.capital_eur <= 20000);
});

test('half-empty yards buy nothing more and are given up when they lose money', () => {
  const r = yardCase({ ground_eur_month: 400, area_m2: 480, rent_eur: 100 }, 'stress');
  assert.equal(r.containers, YARD.first);
  assert.equal(r.months, YARD.leave_after);
  assert.ok(r.profit_before_tax_eur < 0);
});

test('the highest ground rent is the last one that is not rejected', () => {
  const input = { area_m2: 480, rent_eur: 260 };
  const options = { budget_eur: 100000 };
  const top = highestGroundRent(input, options);
  assert.ok(top > 0);
  assert.notEqual(judgeYard({ ...input, ground_eur_month: top }, options).verdict, 'REJECT');
  assert.equal(judgeYard({ ...input, ground_eur_month: top + 10 }, options).verdict, 'REJECT');
  assert.equal(highestGroundRent({ area_m2: 480, rent_eur: 50 }), null);
});

test('containers at customers are bought only for orders and stay within the budget', () => {
  const r = roamingCase('base');
  assert.equal(r.containers, ROAMING.base.stay / ROAMING.base.order_every);
  assert.ok(r.let_out <= r.containers);
  const by_hand = r.let_out * ROAMING.base.rent * ROAMING.base.paid - ROAMING.base.running;
  assert.ok(Math.abs(r.settled_eur_month - by_hand) < 5);
  assert.ok(roamingCase('base', { budget_eur: 6000 }).capital_eur <= 6000);
});

test('fewer orders and shorter stays make it worse, and the verdict follows the rule', () => {
  const plan = roamingCase('base').profit_before_tax_eur;
  for (const change of [{ order_every: 3 }, { stay: 6 }, { rent: 72 }])
    assert.ok(roamingCase('base', { change }).profit_before_tax_eur < plan);
  const { verdict, stress } = judgeRoaming();
  assert.equal(stress.months, ROAMING.leave_after);
  assert.equal(verdict, 'REJECT');
  assert.ok(slowestOrders({ change: { rent: 150 } }) > slowestOrders());
});

test('rents for containers are told apart from sales, wanted ads and small boxes', () => {
  assert.equal(
    readBox(card('1', 'Seecontainer als Lager mieten', { price_eur: 120 })).rent_eur,
    120,
  );
  assert.equal(readBox(card('2', 'Container kaufen', { price_eur: 120 })), null);
  assert.equal(readBox(card('3', 'Suche Lagercontainer', { price_eur: 120 })), null);
  assert.equal(readBox(card('4', 'Lagercontainer 10 Fuß', { price_eur: 60 })), null);
  assert.equal(readBox(card('5', 'Seecontainer 20 Fuß', { price_eur: 2000 })), null);
});

test('ground is read with the whole rent or the rent for a square metre', () => {
  const g = (extra) =>
    readGround(card('1', 'Lagerplatz zu vermieten', { area_m2: 1000, ...extra }));
  assert.equal(g({ price_eur: 500 }).eur_m2, 0.5);
  assert.equal(g({ price_eur: 2 }).eur_m2, 2);
  assert.equal(g({ text: 'ab 1,50 €/m²' }).eur_m2, 1.5);
  assert.equal(g({}), null);
  assert.equal(readGround(card('2', 'Lagerhalle', { area_m2: 500, price_eur: 900 })), null);
  assert.equal(
    readGround(card('3', 'Lagerplatz zu verkaufen', { area_m2: 500, price_eur: 900 })),
    null,
  );
});

test('one seller with many equal adverts counts once', () => {
  const box = (location, rent_eur) => ({ ...card('x', 'Container'), location, rent_eur });
  const r = rentsNear(
    [box('A', 100), box('A', 100), box('B', 140), { ...box('C', 50), latitude: 52 }],
    card('0', 'Platz'),
  );
  assert.deepEqual([r.offers, r.places, r.median], [2, 2, 120]);
});

test('the search pairs ground with rents nearby and stops when it is refused', async () => {
  const article = (id, title, text, town = '85049 Ingolstadt') =>
    `<article data-adid="${id}" data-href="/s-anzeige/x/${id}"><h2>${title}</h2><p>${text}</p><span>${town}</span></article>`;
  const list =
    article('1', 'Seecontainer mieten', '150 €') +
    article('2', 'Lagercontainer mieten', '160 €', '85055 Ingolstadt') +
    article('3', 'Lagerplatz zu vermieten', '600 m²</p><p>300 €');
  const detail =
    '<p id="viewad-description-text">Teilfläche möglich, Gewerbegebiet, geschottert, 0,50 €/m²</p>';
  const found = await findYards({
    searches: { box: ['a'], ground: ['b'] },
    pages: 1,
    pause_ms: 0,
    fetchImpl: async (url) => ({ text: url.includes('s-anzeige') ? detail : list }),
  });
  assert.equal(found.boxes.length, 2);
  assert.equal(found.yards.length, 1);
  assert.equal(found.yards[0].ground_eur_month, 300);
  assert.ok(found.yards[0].notes.includes('Teilfläche möglich'));
  const report = yardMarkdown(found);
  assert.match(report, /Weg 1/);
  assert.match(report, /Ingolstadt/);

  let calls = 0;
  const refused = await findYards({
    pause_ms: 0,
    fetchImpl: async () => {
      calls++;
      throw new Error('HTTP 429');
    },
  });
  assert.equal(calls, 1);
  assert.equal(refused.yards.length, 0);
});
