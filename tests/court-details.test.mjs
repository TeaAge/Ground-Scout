import assert from 'node:assert/strict';
import test from 'node:test';
import { addCourtDetails, applyCourt, courtFacts, KO, pilotDetail } from '../src/court-details.mjs';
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
  assert.equal(comparisonOf(field()), null);
  assert.equal(comparisonOf(field({ text: '' })), null);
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
