import assert from 'node:assert/strict';
import test from 'node:test';
import { bearable, courtPlaceCompare } from '../src/market-scan.mjs';
import {
  addCourtDetails,
  appraisalOf,
  applyCourt,
  BUILDING,
  courtFacts,
  courtHints,
  isParkingLot,
  judgeCourtPackages,
  judgeCourtParking,
  PACKAGE,
  KO,
  pilotDetail,
} from '../src/court-details.mjs';
import { courtParking, mergeOffers } from '../src/market-scan.mjs';
import { comparisonOf, firstLook } from '../src/market-compare.mjs';
import { marketShort } from '../src/market-short.mjs';

const BOUND =
  'Eintragung im Baulastenverzeichnis: Die Flächen sind für 40 Stellplätze zugunsten der baulichen Anlagen zur Verfügung zu stellen.';
const page = (object, rows = '') => {
  const flight = `1:[["$","x",null,{"auction":${JSON.stringify({ id: 'a', slug: 's', ...object })}}]]\n${rows}`;
  return `<script>self.__next_f.push([1,${JSON.stringify(flight)}])</script>`;
};

test('the object data is read from the page source, long texts from their own row', () => {
  const long = 'Unbebaut, genutzt als Wiese {gemäht}.';
  const got = pilotDetail(
    page(
      { detaillierteBeschreibung: '$2a', grundstueckQm: '13410.00', versteigerungsart: 'x' },
      `2a:T${Buffer.byteLength(long).toString(16)},${long}3:["$"]\n`,
    ),
  );
  assert.equal(got.text, long);
  assert.equal(got.area_m2, 13410);
  assert.throws(() => pilotDetail('<html></html>'), /nicht erkannt/);
});

test('facts: easement knock-out, partition, lease, rights; no text is kept', () => {
  const bound = courtFacts({ text: `Parkplatz, Bebauung nicht zulässig. ${BOUND}` });
  assert.deepEqual(bound.ko, [KO.baulast]);
  assert.ok(bound.unbuildable);
  const free = courtFacts({
    text: 'Baulast: Zufahrt zugunsten des Versteigerungsobjekts. Keine Baulasten im Übrigen.',
  });
  assert.deepEqual(free.ko, []);
  const full = courtFacts({
    text: 'Flurstück 12/3 zu 1.234 m², Acker und Wiese. In Abt. II Wegerecht für Erika Muster. Die Fläche ist verpachtet für 120 € jährlich. 1/2 Miteigentumsanteil.',
    kind: 'Aufhebung der Gemeinschaft',
    lapsed: true,
  });
  assert.equal(full.area_m2, 1234);
  assert.deepEqual(full.parcels, ['12/3']);
  assert.deepEqual(full.uses, ['Acker', 'Grünland']);
  assert.deepEqual(full.rights, ['Abt. II', 'Wegerecht']);
  assert.equal(full.lease, 'Pacht');
  assert.equal(full.rent, '120 € im Jahr');
  assert.ok(full.partition && full.repeat);
  assert.match(full.warnings.join(' '), /Miteigentumsanteil/);
  assert.doesNotMatch(JSON.stringify(full), /Muster/);
  assert.equal(courtFacts({ text: 'Das Grundstück ist nicht verpachtet.' }).lease, null);
  assert.equal(courtFacts({ text: '', let_now: true }).lease, 'Miete oder Pacht');
  const unit = 'Miteigentumsanteil verbunden mit dem Teileigentum an einem Stellplatz.';
  assert.deepEqual(courtFacts({ text: unit, share: '36/100.000' }).warnings, []);
  assert.match(courtFacts({ text: unit, share: '1/4' }).warnings.join(), /anteil/);
  assert.deepEqual(courtFacts({ text: 'Erbbaurecht an dem Grundstück.' }).ko, [KO.leasehold]);
});

const lot = (n, extra = {}) => ({
  source: 'zvg-pilot',
  url: `https://www.zvg-pilot.de/objekt/${n}`,
  title: 'unbebautes Grundstück: Platz',
  text: '',
  price_eur: 20000,
  price_kind: 'verkehrswert',
  kind: 'sonstiges',
  deadline: '2030-02-01',
  status: 'nicht prüfbar',
  reasons: ['Fläche fehlt.'],
  faults: [],
  ...extra,
});

test('object pages: robots respected, results reused, a refusal ends the reading', async () => {
  const asked = [];
  const fetcher = async (url, options) => {
    asked.push([url, options.robots_policy]);
    if (url.endsWith('/c')) throw new Error('HTTP 429');
    return { text: page({ detaillierteBeschreibung: BOUND, grundstueckQm: '500' }) };
  };
  const offers = [
    lot('a'),
    lot('b', { deadline: '2030-03-01' }),
    lot('c', { deadline: '2030-04-01' }),
    lot('d', { deadline: '2030-05-01' }),
    lot('e', { price_eur: 90000 }),
  ];
  const errors = [];
  const earlier = [lot('a', { court: { ...courtFacts({ text: '' }), read_at: '2030-01-01' } })];
  await addCourtDetails(offers, {
    budget_eur: 25000,
    earlier,
    fetcher,
    pauseMs: 0,
    today: '2030-01-20',
    errors,
  });
  assert.deepEqual(
    asked.map(([u, r]) => [u.at(-1), r]),
    [
      ['b', 'respect'],
      ['c', 'respect'],
    ],
  );
  assert.equal(offers[0].court.read_at, '2030-01-01');
  assert.match(errors[0].error, /429/);
  const bound = applyCourt(offers[1]);
  applyCourt(bound);
  assert.equal(bound.area_m2, 500);
  assert.equal(bound.status, 'abgelehnt');
  assert.deepEqual(bound.reasons, [KO.baulast]);
  assert.equal(firstLook([bound]), 'Keines.');
});

test('mixed or unclear farm land is measured against the cheapest use only', () => {
  const field = (extra) => ({
    state: 'rp',
    kind: 'acker',
    price_kind: 'verkehrswert',
    price_eur: 14530,
    area_m2: 13410,
    eur_m2: 1.08,
    title: 'land- und forstwirtschaftlich genutztes Grundstück',
    text: 'Landwirtschaftsfläche bzw. Wiese',
    ...extra,
  });
  // No meadow value for this state: the arable mean must not make it look cheap.
  assert.equal(comparisonOf(field({ state: 'ni' })), null);
  assert.equal(comparisonOf(field({ state: 'ni', text: '' })), null);
  // Dearer than even arable land: no gap, whatever the use.
  const dear = comparisonOf(field({ state: 'ni', eur_m2: 99, price_eur: 99 * 13410 }));
  assert.ok(dear.diff_pct > 0);
  assert.match(dear.basis, /auch gegen Acker kein Abstand/);
  assert.match(comparisonOf(field({ title: 'Ackerland', text: '' })).text, /Landesmittel/);
  assert.match(comparisonOf(field({ state: 'mv' })).basis, /Grünlandwert .*gemischte/);
  assert.match(
    comparisonOf(field({ state: 'br', text: 'Acker und Gehölz' })).basis,
    /Waldwert .*gemischte/,
  );
});

test('the short list fits the three lists on one page', () => {
  const offers = [
    lot('f', {
      price_kind: 'fest',
      location: '01234 Ort',
      area_m2: 800,
      compare: { diff_pct: -50, text: '50 % unter dem Wert' },
    }),
  ];
  const got = marketShort({ scanned_at: '2030-01-20', offers });
  assert.match(got, /## Zuerst ansehen[\s\S]*01234 Ort \| 20\.000 € \| 800 m² \| 50 % unter/);
  assert.match(got, /## Fast bestanden\s+Keine\.[\s\S]*## Lohnt eine Rückfrage\s+Keine\./);
});

test('running and assumed rent are kept apart; a building keeps its rent', () => {
  const appraisal = appraisalOf({
    kaltmieteCent: 5000,
    istVermietet: false,
    restnutzungsdauerJahre: 15,
    wertgrenzenWeggefallen: true,
  });
  const facts = courtFacts({ text: '', rent_eur_month: 50, let_now: false, appraisal });
  assert.equal(facts.lease, null);
  assert.equal(facts.rent, undefined);
  const garage = lot('g', { title: 'Garage: ', court: facts });
  assert.match(courtHints(garage).join(' '), /Im Gutachten angesetzte Miete 50 €/);
  assert.doesNotMatch(courtHints(garage).join(' '), /läuft|Laufende/);
  const let_ = { ...garage, court: null, appraisal: { ...appraisal, let_now: true } };
  assert.match(courtHints(let_).join(' '), /Laufende Miete laut zvg-pilot: 50 €/);
  // Facts of an older run called the appraiser's figure a running rent.
  const old = lot('h', {
    title: 'Garage: ',
    appraisal,
    court: { ...facts, lease: 'Miete oder Pacht', rent: '50 € im Monat' },
  });
  delete old.court.appraisal;
  assert.doesNotMatch(courtHints(applyCourt(old)).join(' '), /läuft/);
  const farm = lot('i', {
    title: 'land- und forstwirtschaftlich genutztes Grundstück: Wald',
    appraisal: { rent_eur_month: 152.88, let_now: true, built: 'vor 1900' },
  });
  applyCourt(farm);
  assert.deepEqual(farm.faults, [BUILDING]);
  assert.match(courtHints(farm).join(' '), /nicht zur Fläche/);
});

test('court garages get a highest bid, measured against the legal limits', () => {
  const garage = (extra, a = {}) =>
    lot('g', {
      title: 'Garage: ',
      // The court's page has been read.
      court: courtFacts({ text: '' }),
      state: 'nw',
      price_eur: 7000,
      appraisal: { rent_eur_month: 150, let_now: false, ...a },
      ...extra,
    });
  const judge = (o) => judgeCourtParking(o, { budget_eur: 25000 });
  const got = judge(garage());
  assert.equal(got.verdict, 'nur bis Höchstgebot');
  assert.ok(got.max_bid_eur >= 2400);
  assert.equal(got.rent_appraised_eur_month, 150);
  assert.equal(got.rent_running_eur_month, null);
  assert.equal(got.gross_yield_pct, 25.7);
  // No building value left at the end lowers the bid.
  assert.ok(judge(garage({}, { remaining_life_years: 8 })).max_bid_eur < got.max_bid_eur);
  // A high valuation puts the bid below 5/10, unless the limits are gone.
  const dear = garage({ price_eur: 25000 });
  assert.equal(judge(dear).verdict, 'abgelehnt');
  assert.equal(
    judge(garage({ price_eur: 25000 }, { lapsed: true })).verdict,
    'nur bis Höchstgebot',
  );
  assert.equal(judge(garage({}, { rent_eur_month: null })).verdict, 'nicht prüfbar');
  assert.equal(judge(garage({}, { rent_eur_month: 600 })).verdict, 'nicht prüfbar');
  assert.ok(!isParkingLot(lot('x', { title: 'Garage, Einfamilienhaus: ' })));

  const offers = [garage()];
  const rows = courtParking([...offers, garage({ url: 'u2', price_eur: 30000 })], offers, 25000);
  assert.equal(rows.length, 2);
  assert.equal(offers[0].max_price_eur, got.max_bid_eur);
  const report = marketShort({ scanned_at: '2030-01-20', offers, court_parking: rows });
  assert.match(report, /Garagen und Stellplätze vor Gericht[\s\S]*50 € angesetzt/);
});

test('object pages: facts without appraisal figures are read once more, parking first', async () => {
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url.at(-1));
    return {
      text: page({ detaillierteBeschreibung: 'x', kaltmieteCent: 5000, istVermietet: false }),
    };
  };
  const offers = [
    lot('a', { deadline: '2030-02-01', title: 'Ackerland: x' }),
    lot('b', { deadline: '2030-03-01', title: 'Garage: x' }),
  ];
  const court = { ...courtFacts({ text: '' }), read_at: '2030-01-19' };
  delete court.appraisal;
  await addCourtDetails(offers, {
    budget_eur: 25000,
    earlier: [{ ...offers[0], court }],
    fetcher,
    pauseMs: 0,
    today: '2030-01-20',
    errors: [],
  });
  assert.deepEqual(asked, ['b', 'a']);
  assert.equal(offers[0].court.appraisal.rent_eur_month, 50);
});

test('different file numbers of one source are never merged', () => {
  const at = (n) =>
    lot(`${n}K0107-2016-amtsgericht-x`, {
      postcode: '63579',
      area_m2: 1113,
      price_eur: 4500,
    });
  assert.equal(mergeOffers([at(1), at(2), at(3)]).length, 3);
  assert.equal(mergeOffers([at(1), at(1)]).length, 1);
  const short = { ...at(1), url: 'https://www.zvg-pilot.de/objekt/1K107-2016-x' };
  assert.equal(mergeOffers([at(1), short]).length, 1);
});

test('garages of one court, place and date are also judged as one package', () => {
  const lot = (no, extra = {}) => ({
    url: `https://www.zvg-pilot.de/objekt/000${no}-2016-amtsgericht-musterstadt`,
    title: `Garage: Garage Nr. ${no}`,
    location: '12345 Musterstadt',
    deadline: '2027-02-04',
    valuation_eur: 4500,
    rent_running_eur_month: 40,
    rent_appraised_eur_month: null,
    remaining_life_years: 32,
    limits_lapsed: true,
    verdict: 'abgelehnt',
    notes: [],
    ...extra,
  });
  const lots = [lot(1), lot(2), lot(3)];
  const offers = lots.map((r) => ({ url: r.url, state: 'he' }));
  const [pack] = judgeCourtPackages(lots, offers, { budget_eur: 25000 });
  assert.equal(PACKAGE.extra_lot_hours, 1.5);
  assert.equal(pack.units, 3);
  assert.equal(pack.valuation_eur, 13500);
  // Fixed hours once: the package carries a higher bid per lot than a single garage.
  const rented = lots.map((r) => ({ ...r, rent_running_eur_month: 90 }));
  const [better] = judgeCourtPackages(rented, offers, { budget_eur: 25000 });
  const single = judgeCourtParking(
    {
      ...rented[0],
      price_eur: 4500,
      state: 'he',
      appraisal: { rent_eur_month: 90, let_now: true },
    },
    { budget_eur: 25000 },
  );
  assert.ok(better.max_bid_eur / 3 > (single.max_bid_eur ?? 0));
  // The control case with 40 € rent carries no bid under the unchanged rule, not even together.
  assert.equal(pack.max_bid_eur, null);
  assert.equal(pack.verdict, 'abgelehnt');
  assert.equal(judgeCourtPackages([lot(1)], offers, { budget_eur: 25000 }).length, 0);
  assert.equal(
    judgeCourtPackages([lot(1), lot(2, { deadline: '2027-03-01' })], offers, {
      budget_eur: 25000,
    }).length,
    0,
  );
});

test('two plots in the notice but one parcel read: the size is unsure', () => {
  const lot = (text, parcels) =>
    applyCourt({
      url: 'https://www.zvg-pilot.de/objekt/1K1-2030-hof',
      title: 'Land',
      text,
      kind: 'gruen',
      price_eur: 23900,
      area_m2: 2420,
      court: { parcels, uses: [], rights: [], ko: [], warnings: [] },
    });
  const two = 'Zwei landwirtschaftlich genutzte Grundstücke (Lfd. Nr. 1: Acker, Lfd. Nr. 2: Wiese)';
  assert.equal(lot(two, ['497']).area_unsure, true);
  assert.equal(lot(two, ['497', '499']).area_unsure, undefined);
  assert.equal(lot('Ein Grundstück, Lfd. Nr. 21', ['497']).area_unsure, undefined);
});

test('an unbuilt court lot is set against the building value of its village', () => {
  const lot = {
    url: 'https://www.zvg-pilot.de/objekt/K1-2030-hof',
    title: 'Unbebautes Grundstück in Masserberg OT Schnett',
    text: 'Unbebautes Grundstück',
    location: '98666 Masserberg',
    state: 'th',
    kind: 'sonstiges',
    price_kind: 'verkehrswert',
    price_eur: 5100,
    area_m2: 540,
  };
  const compare = courtPlaceCompare(lot);
  assert.ok(compare.place && compare.diff_pct < 0);
  assert.match(compare.text, /Ortsteil Schnett.*Baurecht offen.*kein Kaufpreis/);
  assert.ok(bearable({ ...lot, compare }, 25000).ceiling > 0);
  // Farm land, a value far below and a court that says no give no comparison.
  assert.equal(courtPlaceCompare({ ...lot, text: 'Unbebautes Grundstück, Grünland' }), null);
  assert.equal(courtPlaceCompare({ ...lot, price_eur: 700 }), null);
  assert.equal(courtPlaceCompare({ ...lot, court: { unbuildable: true } }), null);
  assert.equal(courtPlaceCompare({ ...lot, price_kind: 'fest' }), null);
});
