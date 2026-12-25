import assert from 'node:assert/strict';
import test from 'node:test';
import {
  comparisonOf,
  firstLook,
  forestChecks,
  forestPlace,
  judgeGarage,
  localValues,
  worthALook,
} from '../src/market-compare.mjs';
import LEVELS from '../src/land-price-levels.json' with { type: 'json' };
import { halfChecked, isHouse, kindOf, scanMarket, takeOver } from '../src/market-scan.mjs';
import { freeArea, offer } from '../src/market-sources.mjs';

test('sizes in running text: ha and Ar; several sizes, ranges and rates give none', () => {
  assert.equal(freeArea('Kiefernwald (ca. 1,8 ha) zu verkaufen'), 18000);
  assert.equal(freeArea('Wiese mit 12 Ar, also 1.200 m²'), 1200);
  assert.equal(freeArea('Grundstücke zwischen 420 m² und 1.198 m²'), null);
  assert.equal(freeArea('420 - 1.198 m² je Platz'), null);
  assert.equal(freeArea('Acker 2 ha und Wiese 500 m²'), null);
  // A stated total counts only when it is the sum of its parts.
  assert.equal(
    freeArea('Flurstück 264: ca. 1.471 m², 265: ca. 765 m², Gesamtfläche: ca. 2.236 m²'),
    2236,
  );
  assert.equal(freeArea('Gesamtfläche des Gebiets 20 ha, dieser Platz 500 m²'), null);
  assert.equal(freeArea('Gesamtfläche 20.000 m², dieser Platz 500 m²'), null);
  // The price list of an estate names the size sold at the asked price.
  const list = 'Platz 1 mit ca. 1640 m² = Preis 33.000 € Platz 2 mit ca. 1080 m² = Preis 22.000 €';
  assert.equal(freeArea(list, 22000), 1080);
  assert.equal(freeArea(list, 25000), null);
  assert.equal(freeArea('Wohnfläche 80 m²'), null);
  assert.equal(freeArea('Preis 5 €/m², 3 Jahre alt'), null);
  const o = offer({ source: 'x', url: 'https://a.test/1', title: 'Wald 2 ha', price_eur: 9000 });
  assert.equal(o.area_m2, 20000);
  assert.equal(o.area_unsure, true);
  assert.equal(o.price_kind, 'fest');
});

test('a postcode or a point gives the state', () => {
  const at = (fields) => offer({ source: 'x', url: 'https://a.test/1', title: 'Wiese', ...fields });
  assert.equal(at({ location: '26935 Stadland' }).state, 'ni');
  assert.equal(at({ location: 'Sangerhausen', latitude: 51.47, longitude: 11.3 }).state, 'st');
});

test('a house that is only allowed or not there does not rule out a plot', () => {
  assert.ok(!isHouse({ title: 'Baugrundstück mit Baugenehmigung für ein Einfamilienhaus' }));
  assert.ok(!isHouse({ title: 'Grundstück, nicht bebaut' }));
  assert.ok(isHouse({ title: 'Grundstück mit Einfamilienhaus' }));
  assert.equal(kindOf({ title: 'Grundstück', category: 'garage' }), 'garage');
});

const garage = (text, extra = {}) => ({
  url: 'https://a.test/g',
  title: 'Garage',
  text,
  kind: 'garage',
  price_eur: 8000,
  price_kind: 'fest',
  state: 'nw',
  ...extra,
});

test('a garage gets a yield only from a rent the advert names', () => {
  assert.match(judgeGarage(garage('Schöne Garage.'), 25000).reasons[0], /Miete fehlt/);
  assert.equal(judgeGarage(garage('Miete 80 € erzielbar.'), 25000).rent_eur_month, undefined);
  const let_ = judgeGarage(garage('Vermietet, Miete 90 € im Monat.'), 25000);
  assert.equal(let_.rent_eur_month, 90);
  assert.match(let_.reasons[0], /Miete laut Text 90/);
});

const wood = (extra = {}) => ({
  url: 'https://a.test/w',
  title: 'Wald',
  text: '',
  kind: 'wald',
  state: 'br',
  price_eur: 3550,
  price_kind: 'fest',
  area_m2: 10000,
  eur_m2: 0.36,
  status: 'nicht prüfbar',
  faults: [],
  ...extra,
});

test('state means classify roughly; doubtful offers stay off the short list', () => {
  const o = wood();
  o.compare = comparisonOf(o);
  assert.equal(o.compare.diff_pct, -49);
  assert.match(o.compare.text, /49 % unter dem Landesmittel 0,71 €\/m² .*grob, mit Bestand/);
  assert.ok(worthALook(o));
  for (const bad of [
    { price_kind: 'mindest' },
    { area_unsure: true },
    { faults: ['x'] },
    { status: 'abgelehnt' },
    { text: 'Nachverkauf der Auktion' },
    { text: 'Miteigentumsanteil' },
  ])
    assert.ok(!worthALook({ ...o, ...bad }), JSON.stringify(bad));
  assert.equal(comparisonOf(wood({ state: 'ni' })), null);
  assert.match(comparisonOf(wood({ state: 'rp' })).basis, /Landesmittel 1,07 €/);
  const county = comparisonOf(wood({ state: 'he', district: '06531' })).basis;
  assert.match(county, /Kreiswert 0,8 €\/m² \(Gießen, Waldpreis, Mittel 2021 bis 2023, grob/);
  assert.doesNotMatch(county, /undefined|Verkäufe/);
  for (const title of ['Grundstück (Weinberg)', 'Rebland', 'Wald und Verkehrsfläche', 'Unland'])
    assert.equal(comparisonOf(wood({ title })), null, title);
  assert.ok(comparisonOf(wood({ title: 'Wald Am Weinberg' })));
  assert.equal(comparisonOf(wood({ kind: 'acker', text: 'Das Waldgrundstück' })), null);
  const late = offer({
    source: 'x',
    url: 'https://a.test/n',
    title: 'Wald',
    text: 'NACHVERKAUF',
    price_eur: 9000,
  });
  assert.equal(late.price_kind, 'mindest');
  assert.equal(comparisonOf(wood({ price_kind: 'erbbau' })), null);
  assert.match(firstLook([o]), /^1\. \[Wald\]/);
  assert.equal(firstLook([]), 'Keines.');
});

test('official farmland values are capped per state and a refusal ends the state', async () => {
  const errors = [];
  let calls = 0;
  const offers = ['a', 'b'].map((u) =>
    wood({ url: u, kind: 'acker', state: 'mv', latitude: 53.6, longitude: 12, eur_m2: 1 }),
  );
  const fetcher = async () => {
    calls++;
    throw new Error('HTTP 429');
  };
  await localValues(offers, { fetcher, pauseMs: 0, errors, today: '2030-01-01', log() {} });
  assert.equal(calls, 1);
  assert.equal(errors.length, 1);
});

test('earlier results are taken over for the same price and size for 30 days only', () => {
  const now = () => [{ url: 'u', area_m2: 977, price_eur: 5000, status: 'nicht prüfbar' }];
  const old = {
    url: 'u',
    area_m2: 977,
    price_eur: 5000,
    status: 'abgelehnt',
    reasons: ['Kein Flurstück dieser Größe.'],
  };
  const at = (today, extra = {}) => {
    const offers = now();
    takeOver(offers, [{ ...old, ...extra }], { earlier_at: '2030-01-01', today });
    return offers[0].status;
  };
  assert.equal(at('2030-01-20'), 'abgelehnt');
  assert.equal(at('2030-03-01'), 'nicht prüfbar');
  assert.equal(at('2030-01-20', { price_eur: 6000 }), 'nicht prüfbar');
  assert.equal(
    at('2030-01-20', { reasons: ['Nicht geprüft: Prüfumfang je Lauf erreicht.'] }),
    'nicht prüfbar',
  );
});

test('the check quota goes to new offers and is capped per state', async () => {
  const plot = (n, state) =>
    offer({
      source: 'x',
      url: `https://a.test/${state}${n}`,
      title: `Bauplatz ${n}`,
      location: 'Ort',
      state,
      price_eur: 5000 + n,
      area_m2: 701 + (n % 40),
      latitude: 51,
      longitude: 10,
    });
  const rows = Array.from({ length: 30 }, (_, i) => plot(i, 'he'));
  const asked = [];
  const checker = async (list) => {
    asked.push(...list);
    return { candidates: [], errors: [] };
  };
  await scanMarket({ sources: { x: async () => rows }, checker, pauseMs: 0 });
  assert.equal(asked.length, 20);
  // The cheapest one was turned down by hand: it keeps its place in the data, not in the quota.
  asked.length = 0;
  const reviews = [{ url: rows[0].url, max_eur: 1000, note: 'Steilhang', date: '2026-12-25' }];
  const { offers } = await scanMarket({
    sources: { x: async () => rows },
    checker,
    reviews,
    pauseMs: 0,
  });
  assert.equal(asked.length, 20);
  assert.ok(!asked.some((o) => o.url === rows[0].url));
  assert.match(offers.find((o) => o.url === rows[0].url).reasons[0], /Steilhang/);
});

test('forests: only a place from the advert is measured', async () => {
  const at = (text) =>
    offer({
      source: 'x',
      url: `https://a.test/${text}`,
      title: 'Wald',
      text,
      location: '02943 Weißwasser',
      price_eur: 9000,
      area_m2: 20778,
    });
  assert.equal(forestPlace(at('schöner Bestand')), null);
  assert.deepEqual(forestPlace(at('bei 51.4583, 14.2858')), { lat: 51.4583, lon: 14.2858 });
  assert.ok(forestPlace(at('Flurstück 12/3')).lat);
  const o = { ...at('schöner Bestand'), kind: 'wald', eur_m2: 0.43, reasons: [] };
  await forestChecks([o], {
    fetcher: async () => assert.fail('no request without a place'),
    errors: [],
    today: '2026-12-25',
    log: () => {},
  });
  assert.match(o.reasons[0], /Lage fehlt/);
});

test('a check with an unread map or a missing slope is made again', () => {
  const old = {
    url: 'https://a.invalid/1',
    state: 'th',
    price_eur: 9000,
    area_m2: 731,
    status: 'nicht prüfbar',
    reasons: ['Zufahrt ungeprüft.'],
    checked_at: '2030-01-01',
    spot: { lat: 50.7, lon: 11 },
    slope_pct: 4,
  };
  const again = (over) => {
    const now = { url: old.url, state: 'th', price_eur: 9000, area_m2: 731 };
    takeOver([now], [{ ...old, ...over }], { today: '2030-01-02' });
    return !now.checked_at;
  };
  assert.equal(again({}), false);
  assert.equal(again({ slope_pct: undefined }), true);
  assert.equal(again({ reasons: ['Hochwasserkarte nicht lesbar.'] }), true);
  // Where no service measures the slope, its absence is no failure.
  assert.equal(halfChecked({ ...old, state: 'br', slope_pct: undefined }), false);
});

test('land price levels: one value per place and use, none beyond belief', () => {
  const seen = new Set();
  for (const x of LEVELS) {
    const key = `${x.state} ${x.ags ?? 'Land'} ${x.kind}`;
    assert.ok(!seen.has(key), key);
    seen.add(key);
    assert.ok(x.eur_m2 >= 0.1 && x.eur_m2 <= 60, `${key}: ${x.eur_m2}`);
  }
  const rhineSieg = (kind) => LEVELS.find((x) => x.ags === '05382' && x.kind === kind)?.eur_m2;
  assert.deepEqual(['acker', 'gruen', 'wald'].map(rhineSieg), [6.28, 2.61, 1.54]);
});
