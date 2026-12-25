import test from 'node:test';
import assert from 'node:assert/strict';
import { judgeLot, rejudge, statedParcels } from '../src/auction-parcels.mjs';
import { courtFacts } from '../src/court-details.mjs';
import { LAPSED_HEAD, lapsedRows, lapsedSection } from '../src/lapsed-lots.mjs';
import { assess, courtLapsed, marketMarkdown } from '../src/market-scan.mjs';
import { isLapsedLot, openKind, pilotOffers } from '../src/market-sources.mjs';
import { marketShort } from '../src/market-short.mjs';
import { namedParcels } from '../src/plot-finder.mjs';

const LAPSED = 'Wiederholter Termin: Wertgrenzen laut Quelle weggefallen.';
const lot = (extra = {}) => ({
  source: 'zvg-pilot',
  url: 'https://a.test/1',
  title: 'land- und forstwirtschaftlich genutztes Grundstück: Acker',
  text: 'Acker',
  location: '12345 Ort',
  state: 'by',
  kind: 'acker',
  price_eur: 86000,
  price_kind: 'verkehrswert',
  area_m2: 13830,
  note: LAPSED,
  deadline: '2027-02-26',
  status: 'nicht prüfbar',
  ...extra,
});

test('only land, garages and stores count as lots without value limits', () => {
  for (const kind of [
    'unbebautes Grundstück',
    'Gartengrundstück mit Gartenhaus',
    'Grundstück mit Doppelgarage',
    'Weingarten',
    'mit einem Lagergebäude bebautes Grundstück',
  ])
    assert.equal(openKind(kind), true, kind);
  for (const kind of [
    'Einfamilienhaus, unbebautes Grundstück',
    'Reihenmittelgarage u. Wohngebäude',
    'Gewerbeeinheit (z.B. Laden, Büro)',
    'bebautes Grundstück',
    'Eigentumswohnung, Kfz-Stellplatz',
  ])
    assert.equal(openKind(kind), false, kind);
  assert.equal(openKind('unbebautes Grundstück', 'bebaut mit einem Einfamilienhaus'), false);
  assert.equal(isLapsedLot(lot({ price_eur: 250_001 })), false);
  assert.equal(isLapsedLot(lot({ note: '' })), false);
});

test('a store comes from the feed only when the limits are gone', () => {
  const item = (wertgrenzenWeggefallen) => ({
    slug: 'x-2027-y',
    objektart: 'mit einem Lagergebäude bebautes Grundstück',
    titel: 'Lager',
    termin: '2027-02-11T09:00:00Z',
    verkehrswertCent: 1_590_000,
    wertgrenzenWeggefallen,
  });
  assert.equal(pilotOffers([item(false)], '2026-12-25').length, 0);
  assert.equal(pilotOffers([item(true)], '2026-12-25').length, 1);
});

test('parcels written as "Flsten." are read', () => {
  const said = 'Gemarkung Ort, Flsten. 246/3 und 246/4';
  assert.deepEqual(
    statedParcels({ title: '', text: said }).map((p) => p.number),
    ['246/3', '246/4'],
  );
  assert.deepEqual([...namedParcels(said)], ['246/3', '246/4']);
});

test('the buyer premium of an auction lot follows the bid', () => {
  const auction = { url: 'https://www.diia.de/1', title: 'Bauland', text: '', price_eur: 1000 };
  const limit = (max_price_eur) =>
    assess(
      { ...auction, price_kind: 'start' },
      { verdict: 'MAX_BID', reasons: [], max_price_eur, commission_included: true },
    ).max_price_eur;
  assert.equal(limit(22_380), 20_000);
  assert.equal(limit(22_379), 18_900);
});

const facts = {
  parcels: [{ district: 'Ort', number: '1', area_m2: 13830, rings: [], uses: [] }],
  use: 'acker',
  value: { eur_m2: 1, basis: 'Richtwert' },
  road_access: true,
  flood: [],
};

test('no 5/10 warning where the limits are gone, the earlier refusal is named', () => {
  const o = lot({ price_eur: 140_000 });
  const open = judgeLot({ ...o, note: '' }, facts, { budget_eur: 25_000 });
  assert.equal(open.status, 'knapp');
  const gone = judgeLot(
    { ...o, note: `${LAPSED} Früherer Termin: Zuschlag nach § 85a ZVG versagt.` },
    facts,
    { budget_eur: 25_000 },
  );
  assert.equal(gone.status, 'nur bis Höchstgebot');
  assert.ok(gone.warnings.some((w) => /§ 85a/.test(w)));
  assert.ok(!gone.warnings.some((w) => /5\/10/.test(w)));
});

test('a stored parcel check is judged again by todays rules', () => {
  const o = lot({ price_eur: 140_000 });
  const stored = {
    ...judgeLot({ ...o, note: '' }, facts, { budget_eur: 25_000 }),
    checked_at: '2026-12-01',
  };
  const next = rejudge({ ...o, parcel_check: stored }, { budget_eur: 25_000 });
  assert.equal(next.status, 'nur bis Höchstgebot');
  assert.equal(next.max_price_eur, stored.max_bid_eur);
  assert.equal(next.checked_at, '2026-12-01');
  assert.ok(!next.reasons.some((r) => /5\/10/.test(r)));
});

test('the section names the needed value and puts shares and demolition last', () => {
  const offers = [
    lot({ url: 'https://a.test/island', price_eur: 1500, title: 'unbebautes Grundstück: Insel' }),
    lot({
      url: 'https://a.test/dear',
      price_eur: 140_000,
      note: `${LAPSED} Früherer Termin: Zuschlag nach § 85a ZVG versagt.`,
    }),
    lot({ url: 'https://a.test/acker' }),
  ];
  offers[0].court = courtFacts({
    text: 'Insellage. Die Rechte bleiben bestehen. Abrissobjekt.',
    kind: 'Aufhebung der Gemeinschaft',
  });
  const found = { budget_eur: 25_000, offers: [], court_lapsed: courtLapsed(offers, []) };
  const rows = lapsedRows(found);
  assert.deepEqual(
    rows.map((r) => r.url.split('/').pop()),
    ['acker', 'dear', 'island'],
  );
  assert.ok(rows[0].needed_eur_m2 > 0);
  assert.equal(rows[0].max_bid_eur, null);
  assert.match(rows[0].verdict, /nötig ab .* Orientierung: /);
  assert.match(rows[1].hints.join(' '), /§ 85a/);
  for (const hint of [/Teilungs/, /Belastungen/, /Abriss/, /Insellage/])
    assert.match(rows[2].hints.join(' '), hint);
  const report = marketMarkdown({ ...found, stats: {}, medians: {}, errors: [] });
  assert.match(report, new RegExp(LAPSED_HEAD));
  assert.match(marketShort({ ...found }), new RegExp(LAPSED_HEAD));
  assert.deepEqual(lapsedSection({ budget_eur: 25_000, offers: [], court_lapsed: [] }), []);
});

test('expectation land is valued as open land, small gardens still get a needed value', () => {
  const rows = lapsedRows({
    budget_eur: 25_000,
    court_lapsed: [
      lot({ kind: 'sonstiges', text: 'Bauerwartungsland', state: 'th', price_eur: 142_700 }),
      lot({ url: 'https://a.test/g', kind: 'garten', area_m2: 375, price_eur: 16_000 }),
    ],
  });
  for (const r of rows) assert.ok(r.needed_eur_m2 > 0, r.url);
  assert.ok(rows.find((r) => r.url.endsWith('/g')).needed_eur_m2 > 20);
  // Even at the court's own value only a part of it may be bid.
  for (const r of rows)
    assert.ok(r.at_valuation_eur === null || r.at_valuation_eur < r.valuation_eur, r.url);
  assert.ok(rows.some((r) => r.at_valuation_eur > 1000));
});
