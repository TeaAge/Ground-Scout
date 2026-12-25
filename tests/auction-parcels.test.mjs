import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyParcelCheck,
  auctionParcelChecks,
  checkedSection,
  judgeLot,
  limited,
  lookupURL,
  saysBuildable,
  valuation,
  pickParcel,
  statedParcels,
} from '../src/auction-parcels.mjs';
import { finishOffers } from '../src/market-scan.mjs';
import { diiaDetail, offer, euro } from '../src/market-sources.mjs';

const parse = (text, location = '14621 Schönwalde-Glien OT Schönwalde-Siedlung') =>
  statedParcels({ title: '', text, location }).map(
    (p) => `${p.district}|${p.section ?? ''}|${p.number}|${p.area_m2 ?? ''}`,
  );

test('reads parcel, Flur and district in the usual spellings', () => {
  assert.deepEqual(parse('das Flurstück 130 der Flur 18 mit 844 m²'), [
    'Schönwalde-Siedlung|18|130|',
  ]);
  assert.deepEqual(parse('Gemarkung Mügeln, Flur 3 Nr. 45/2'), ['Mügeln|3|45/2|']);
  assert.deepEqual(parse('Gemarkung Weißen, Flst. 12', '07407 Uhlstädt'), ['Weißen||12|']);
  assert.deepEqual(parse('Flurstücke 30 (1.004 m²) und 31 (1.005 m²) der Flur 13'), [
    'Schönwalde-Siedlung|13|30|1004',
    'Schönwalde-Siedlung|13|31|1005',
  ]);
  assert.deepEqual(
    parse('Flurstück 217, Flur 1, Göbelnrod. Göbelnrod, Flur 2 - 36 2.035 m²', '35305 Grünberg'),
    ['Göbelnrod|2|36|2035', 'Göbelnrod|1|217|'],
  );
});

test('one decimal does not become the price', () => {
  assert.equal(euro('Verkehrswert 5.703,8 €'), 5703);
  assert.equal(euro('5.701,80 €'), 5701);
  assert.equal(euro('2.000,- €'), 2000);
  const symbolic = offer({ source: 'zvg-pilot', price_eur: 1, price_kind: 'verkehrswert' });
  assert.equal(symbolic.price_kind, 'unklar');
});

test('asks each register in its own way', () => {
  const stated = { district: 'Gusow', section: '2', number: '45/2' };
  assert.match(lookupURL('br', stated, [4e5, 5.8e6]), /flstnrzae.*45.*flstnrnen/);
  assert.match(lookupURL('th', stated, [6e5, 5.6e6]), /BBOX=/);
  assert.match(lookupURL('he', stated, [5e5, 5.6e6]), /cp%3Alabel/);
});

const square = (x, y, size = 30) => [
  [
    [x, y],
    [x + size, y],
    [x + size, y + size],
    [x, y + size],
    [x, y],
  ],
];
const parcel = (over) => ({
  number: '130',
  district: 'Schönwalde',
  section: '18',
  area_m2: 844,
  uses: [],
  name: '',
  rings: square(1000, 1000),
  ...over,
});

test('accepts one parcel near the address only', () => {
  const stated = { district: 'Schönwalde', section: '18', number: '130' };
  const where = { state: 'br', spot: [1000, 1000] };
  assert.ok(pickParcel([parcel()], stated, where).parcel);
  assert.match(pickParcel([parcel(), parcel()], stated, where).why, /2 Treffer/);
  const far = parcel({ rings: square(90000, 1000) });
  assert.match(pickParcel([far], stated, where).why, /Kein Treffer/);
});

const lot = {
  source: 'diia',
  url: 'https://example.invalid/1',
  title: 'Wiese',
  text: 'Flurstück 130 der Flur 18',
  location: '14621 Schönwalde',
  state: 'br',
  kind: 'gruen',
  price_eur: 800,
  price_kind: 'start',
  area_m2: 20000,
  faults: [],
};
const facts = {
  parcels: [parcel({ area_m2: 20000 })],
  use: 'acker',
  value: { eur_m2: 1.5, basis: 'Richtwert' },
  road_access: true,
  flood: [],
};

test('judges a highest bid and never takes the start price as paid', () => {
  const good = judgeLot(lot, facts);
  assert.equal(good.status, 'nur bis Höchstgebot');
  assert.ok(good.max_bid_eur > 800);
  assert.equal(judgeLot({ ...lot, price_eur: 25000 }, facts).status, 'abgelehnt');
  assert.equal(judgeLot({ ...lot, area_m2: 30000 }, facts).status, 'nicht prüfbar');
  // A fixed price carries no premium of an auction house.
  const fixed = judgeLot({ ...lot, price_kind: 'fest' }, facts);
  assert.ok(fixed.max_bid_eur > good.max_bid_eur);
  const dear = judgeLot({ ...lot, price_kind: 'fest', price_eur: 25000 }, facts);
  assert.match(dear.reasons[0], /^Preis zu hoch/);
  assert.equal(judgeLot(lot, { ...facts, value: null }).max_bid_eur, null);
  const court = { ...lot, source: 'zvg-pilot', price_kind: 'verkehrswert', price_eur: 24000 };
  assert.ok(judgeLot(court, { ...facts, road_access: false }).status === 'knapp');
  const offers = [applyParcelCheck({ ...lot }, { ...good, checked_at: '2026-01-01' })];
  assert.match(checkedSection(offers).join('\n'), /geprüftem Flurstück/);
});

test('hides the start price factor where the land is worth much more', () => {
  const [o] = finishOffers([{ ...lot, value_eur_m2: 5, max_price_eur: null, reasons: [] }]);
  assert.equal(o.expected_hammer, undefined);
  assert.match(o.hammer_note, /deutlich höher/);
});

test('limits requests per host and reuses results', async () => {
  const read = limited(async () => ({}), { max: 1 });
  await read('https://a.invalid/1');
  await assert.rejects(read('https://a.invalid/2'), { code: 'LIMIT' });
  let calls = 0;
  const known = { ...lot, latitude: 52, longitude: 13, parcel_check: { checked_at: '2026-01-01' } };
  await auctionParcelChecks([known], { fetcher: async () => calls++, today: '2026-01-20' });
  assert.equal(calls, 0);
});

// A garden in a building zone that the zoning plan keeps as forest.
test('a value zone alone never prices a garden plot as building land', () => {
  const garden = {
    ...lot,
    title: 'Grundstück umgeben von Wohnhäusern & Wald, bis 2024 als Garten verpachtet',
    text: 'Flurstück 130 der Flur 18, 844 m². Laut Flächennutzungsplan Wald.',
    kind: 'garten',
    price_eur: 1600,
    bid_eur: 1600,
    bid_step_eur: 200,
    area_m2: 844,
  };
  const found = [parcel({ uses: [{ use: 'Grünanlage', area_m2: 844 }] })];
  assert.equal(saysBuildable(garden), false);
  assert.equal(saysBuildable({ title: '', text: 'Kein Bauland.' }), false);
  assert.equal(saysBuildable({ title: 'Baugrundstück', text: '' }), true);
  const { map, note } = valuation(garden, found, { eur_m2: 280 });
  assert.equal(map, 'garten');
  assert.match(note, /Bebaubarkeit aber nicht belegt/);
  const plain = { ...lot, kind: 'sonstiges', title: 'Grundstück', text: '' };
  assert.equal(valuation(plain, [parcel()], { eur_m2: 280 }).map, null);
  const low = { eur_m2: 2, basis: 'Grünland' };
  const judged = judgeLot(garden, { ...facts, parcels: found, use: 'garten', value: low });
  assert.equal(judged.status, 'abgelehnt');
  assert.equal(judged.max_bid_eur, null);
  const worth = { eur_m2: 20, basis: 'Grünland' };
  const high = judgeLot(
    { ...garden, bid_eur: 14000, price_eur: 14000 },
    { ...facts, parcels: found, use: 'garten', value: worth },
  );
  assert.match(high.reasons[0], /Stand schon zu hoch: nächstes Gebot 14\.200 €/);
});

test('hidden page templates are no facts', () => {
  const page = diiaDetail(
    '<main>Zum Aufruf<div style="display: none" class="alertBox" id="domesticObjectErrorMessage">nur für inländische Händler</div><input id="hiddenObjectBidstep" value="200"></main>',
  );
  assert.equal(page.dealers_only, false);
  assert.equal(page.bid_step_eur, 200);
});
