import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PLACES,
  findParking,
  highestBid,
  highestLease,
  judgeParking,
  parkingCase,
  parkingMarkdown,
  placesNear,
  readPlace,
} from '../src/vehicle-yard.mjs';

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

test('the settled month adds up by hand, with and without an owner who shares', () => {
  const input = { area_m2: 1400, rent_eur: 50, surfaced: true };
  const alone = parkingCase(input, 'base');
  const shared = parkingCase({ ...input, owner_share: 0.5 }, 'base');
  assert.equal(alone.places, 1400 / PLACES.base.m2);
  assert.equal(alone.let_out, 16);
  assert.equal(alone.settled_eur_month, 16 * 50 - PLACES.base.running);
  assert.equal(shared.settled_eur_month, 16 * 25 - PLACES.base.running);
});

test('a small place earns too little and is rejected', () => {
  assert.equal(
    judgeParking({ area_m2: 700, rent_eur: 40, owner_share: 0.5, surfaced: true }).verdict,
    'REJECT',
  );
});

test('leased ground that loses money is given back early, bought ground is kept', () => {
  const lost = parkingCase({ area_m2: 1000, rent_eur: 30, lease_eur_month: 900 }, 'stress');
  assert.equal(lost.months, PLACES.leave_after);
  assert.ok(lost.profit_before_tax_eur < 0);
  assert.equal(
    parkingCase({ area_m2: 100, rent_eur: 30, bid_eur: 5000 }, 'stress').months,
    PLACES.months,
  );
});

test('the highest lease and the highest bid are the last ones that are not rejected', () => {
  const input = { area_m2: 2400, rent_eur: 60, surfaced: true };
  const lease = highestLease(input);
  assert.ok(lease > 0);
  assert.notEqual(judgeParking({ ...input, lease_eur_month: lease }).verdict, 'REJECT');
  assert.equal(judgeParking({ ...input, lease_eur_month: lease + 10 }).verdict, 'REJECT');
  const bid = highestBid(input);
  assert.notEqual(judgeParking({ ...input, bid_eur: bid }).verdict, 'REJECT');
  assert.equal(judgeParking({ ...input, bid_eur: bid + 250 }).verdict, 'REJECT');
  assert.equal(highestBid({ area_m2: 300, rent_eur: 30 }), null);
});

test('open places are told apart from halls, wanted ads and campsites', () => {
  const at = (title, price_eur = 45) => readPlace(card('1', title, { price_eur }));
  assert.equal(at('Stellplatz für Wohnwagen frei').rent_eur, 45);
  assert.equal(at('Hallenstellplatz Wohnmobil in Halle'), null);
  assert.equal(at('Suche Stellplatz für Wohnwagen'), null);
  assert.equal(at('Stellplatz Wohnwagen auf Campingplatz'), null);
  assert.equal(at('Stellplatz für Wohnwagen', 900), null);
});

test('one seller with many equal adverts counts once', () => {
  const place = (location, rent_eur, extra) => ({ ...card('x', ''), location, rent_eur, ...extra });
  const r = placesNear(
    [place('A', 40), place('A', 40), place('B', 60), place('C', 90, { latitude: 52 })],
    card('0', ''),
  );
  assert.deepEqual([r.offers, r.places, r.median], [2, 2, 50]);
});

test('the search pairs empty ground with rents nearby and stops when it is refused', async () => {
  const article = (id, title, text, town = '85049 Ingolstadt') =>
    `<article data-adid="${id}" data-href="/s-anzeige/x/${id}"><h2>${title}</h2><p>${text}</p><span>${town}</span></article>`;
  const list =
    article('1', 'Stellplatz für Wohnwagen', '55 €') +
    article('2', 'Abstellplatz Wohnmobil', '65 €', '85055 Ingolstadt') +
    article('3', 'Lagerplatz geschottert zu vermieten', '3.000 m²</p><p>900 €') +
    article('4', 'Lagerplatz zu vermieten', '400 m²</p><p>200 €');
  const found = await findParking({
    searches: { rent: ['a'], ground: ['b'] },
    pages: 1,
    pause_ms: 0,
    fetchImpl: async () => ({ text: list }),
  });
  assert.equal(found.places.length, 2);
  assert.equal(found.grounds.length, 1);
  assert.equal(found.grounds[0].surfaced, true);
  assert.equal(found.grounds[0].verdict, 'PASS');
  assert.match(parkingMarkdown(found), /Ingolstadt/);

  let calls = 0;
  const refused = await findParking({
    pause_ms: 0,
    fetchImpl: async () => {
      calls++;
      throw new Error('HTTP 429');
    },
  });
  assert.equal(calls, 1);
  assert.match(parkingMarkdown(refused), /Fehler/);
});
