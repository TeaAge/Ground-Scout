import assert from 'node:assert/strict';
import test from 'node:test';
import { auctionParcelChecks, judgeLot, placeSpot } from '../src/auction-parcels.mjs';
import { comparisonOf, judgeGarage, landLevel } from '../src/market-compare.mjs';
import {
  courtGapSection,
  courtGaps,
  kindOf,
  namedFailures,
  passedAtPrice,
  refitKind,
} from '../src/market-scan.mjs';
import { offer } from '../src/market-sources.mjs';
import { marketShort } from '../src/market-short.mjs';
import { judgePlot } from '../src/plot-finder.mjs';

const lot = (n, diff, more = {}) => ({
  url: `https://example.org/${n}`,
  title: `Los ${n}`,
  text: '',
  location: '12345 Beispieldorf',
  state: 'sn',
  kind: 'acker',
  price_kind: 'verkehrswert',
  price_eur: 2000,
  area_m2: 4000,
  eur_m2: 0.5,
  deadline: '2030-02-01',
  status: 'nicht prüfbar',
  reasons: [],
  compare: { diff_pct: diff, value: 10, basis: 'dem Landesmittel 1 €/m²', text: 'x' },
  ...more,
});

test('court lots in the budget are listed by their gap, faulty ones left out', () => {
  const offers = [
    lot(1, -20),
    lot(2, -60, { court: { partition: true }, same_place: 'Weitere Lose am selben Ort: A.' }),
    lot(3, -90, { area_odd: true }),
    lot(4, -90, { point_facts: { flood: 'rot' } }),
    lot(5, -90, { slope_coarse_pct: 30 }),
    lot(6, -90, { deadline: '2029-01-01' }),
    lot(7, -90, { status: 'abgelehnt' }),
    lot(8, 10),
    lot(9, -90, { price_eur: 90000 }),
  ];
  const { list, total } = courtGaps(offers, 25000, '2030-01-01');
  assert.deepEqual(
    list.map((o) => o.title),
    ['Los 2', 'Los 1'],
  );
  assert.equal(total, 7);
  const said = courtGapSection({ offers, budget_eur: 25000 }, { today: '2030-01-01' }).join('\n');
  assert.match(said, /kein Kaufpreis/);
  assert.match(said, /60 % unter dem Landesmittel.*\| ja \|.*Weitere Lose/);
  assert.match(said, /nicht in dieser Liste: 5\./);
  assert.match(said, /ohne Vergleichswert: 0; kein Abstand [^:]*: 1; .*unter [^:]*: 4\./);
  const many = Array.from({ length: 30 }, (_, i) => lot(i, -30));
  const rows = (text) => text.split('\n').filter((l) => l.startsWith('| 2030')).length;
  assert.equal(rows(courtGapSection({ offers: many, budget_eur: 25000 }).join('\n')), 25);
  assert.equal(rows(marketShort({ budget_eur: 25000, offers: many })), 8);
});

test('a running rent counts, a hoped one does not', () => {
  const garage = (text) =>
    judgeGarage(
      {
        url: 'https://example.org/g',
        title: 'Garage',
        text,
        kind: 'garage',
        price_kind: 'fest',
        price_eur: 9000,
      },
      25000,
    );
  const running = 'Die Lage ermöglicht der bereits vermietete Platz, Miete 60 € monatlich.';
  assert.equal(garage(running).rent_eur_month, 60);
  assert.equal(garage('Vermietet für 60 € Miete monatlich, Erhöhung möglich.').rent_eur_month, 60);
  for (const hoped of [
    'Miete 60 € monatlich möglich.',
    'Erzielbare Miete 60 € monatlich.',
    'Die Garage kann für 60 € Miete monatlich vermietet werden.',
    'Mietpotenzial: Miete 60 € monatlich.',
  ])
    assert.equal(garage(hoped).rent_eur_month, undefined, hoped);
});

test('a failed check names its real reason instead of the limit', () => {
  const open = (url) => ({ url, reasons: ['Nicht geprüft: Prüfumfang je Lauf erreicht.'] });
  const offers = [open('a'), open('b'), open('c')];
  namedFailures(offers, [
    {
      source: 'Richtwertprüfung',
      url: 'a',
      error: 'geo.example hat den Abruf verweigert (HTTP 403)',
    },
    { source: 'Richtwertprüfung', url: 'b', error: 'Quelle antwortet mit HTTP 421' },
  ]);
  assert.match(offers[0].reasons[0], /Dienst gesperrt \(geo\.example\)/);
  assert.match(offers[1].reasons[0], /technischer Fehler \(Quelle antwortet mit HTTP 421\)/);
  assert.match(offers[2].reasons[0], /Prüfumfang/);
});

test('unread slope or flood never passes', () => {
  const offer = {
    title: 'Bauplatz',
    text: '',
    state: 'sn',
    location: '12345 Beispieldorf',
    price_eur: 2000,
    area_m2: 801,
    point: true,
  };
  const match = {
    parcel: { number: '1', district: 'Beispieldorf', area_m2: 801, rings: [], uses: [] },
    value: { eur_m2: 100 },
    slope_pct: 1,
    flood: [],
    zoned: null,
  };
  match.parcel.rings = [
    [
      [0, 0],
      [30, 0],
      [30, 26.7],
      [0, 26.7],
      [0, 0],
    ],
  ];
  const judge = (more) => judgePlot({ offer, matches: [{ ...match, ...more }], budget_eur: 25000 });
  assert.equal(judge({}).verdict, 'MAX_BID');
  const unread = judge({ flood: null, unchecked: ['Hochwasser'] });
  assert.equal(unread.verdict, 'MARGINAL');
  assert.ok(unread.reasons.includes('Hochwasser nicht geprüft (Abruf gescheitert).'));
  assert.equal(passedAtPrice({ status: 'knapp', max_price_eur: 9000, price_eur: 2000 }), false);
  const facts = {
    parcels: [match.parcel],
    use: 'acker',
    value: { eur_m2: 5, basis: 'Richtwert' },
    road_access: true,
    slope_pct: null,
    flood: [],
    zoned: null,
  };
  const court = { ...offer, price_kind: 'verkehrswert', price_eur: 600 };
  assert.equal(judgeLot(court, facts).status, 'nur bis Höchstgebot');
  assert.equal(judgeLot(court, { ...facts, note: 'Hang nicht lesbar.' }).status, 'knapp');
});

test('a lot without coordinates starts from its town where that is unambiguous', async () => {
  const peer = (code, latitude) => ({
    location: `${code} Beispieldorf`,
    postcode: code,
    state: 'sn',
    latitude,
    longitude: 13,
  });
  const o = {
    url: 'https://example.org/p',
    title: 'Acker',
    text: 'Gemarkung Beispieldorf, Flurstück 12/3',
    location: 'Beispieldorf',
    state: 'sn',
    kind: 'acker',
    price_kind: 'verkehrswert',
    price_eur: 2000,
    area_m2: 4000,
    latitude: null,
  };
  assert.deepEqual(placeSpot(o, [peer('11111', 51)]), { latitude: 51, longitude: 13 });
  assert.equal(placeSpot(o, [peer('11111', 51), peer('22222', 52)]), null);
  assert.equal(placeSpot(o, []), null);
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    return { text: '<FeatureCollection/>' };
  };
  await auctionParcelChecks([o], { fetcher, pauseMs: 0, places: [peer('11111', 51)] });
  assert.ok(asked.length);
  assert.equal(o.latitude, null);
  assert.match(o.reasons[0], /Kein Treffer im Kataster/);
});

test('agricultural and forestry land is no "other" and takes the lowest value', () => {
  const said = { title: 'land- und forstwirtschaftlich genutztes Grundstück:', text: '' };
  assert.equal(kindOf(said), 'landforst');
  assert.equal(kindOf({ ...said, text: 'Ackerland' }), 'acker');
  assert.equal(
    kindOf({ title: 'Grundstück', text: 'Nahe Land- und Forstwirtschaft' }),
    'sonstiges',
  );
  const o = refitKind({
    ...said,
    kind: 'sonstiges',
    status: 'nicht prüfbar',
    state: 'he',
    price_kind: 'verkehrswert',
    price_eur: 1000,
    area_m2: 4000,
    eur_m2: 0.25,
    checked_at: '2030-01-01',
    reasons: ['Kein Flurstück dieser Größe.'],
  });
  assert.equal(o.kind, 'landforst');
  assert.match(o.reasons[0], /Richtwert fehlt/);
  const compare = comparisonOf(o);
  assert.match(compare.basis, /gemischte oder unklare Nutzung/);
  assert.ok(compare.value <= landLevel('he', 'acker').eur_m2);
  // No meadow or forest value in Bavaria: the arable value alone would flatter.
  assert.equal(comparisonOf({ ...o, state: 'by' }), null);
});

test('the court heading in the plural names a valuation, no price', () => {
  const kind = (text) =>
    offer({ source: 'sueddeutsche', url: 'u', title: 'Grünland', text, price_eur: 10300 })
      .price_kind;
  assert.equal(
    kind('land- und forstwirtschaftlich genutzte Grundstücke: Nähe Quellenweg'),
    'verkehrswert',
  );
  assert.equal(kind('Landwirtschaftlich genutzte Grundstücke am Ortsrand'), 'fest');
});
