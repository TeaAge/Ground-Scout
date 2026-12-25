import test from 'node:test';
import assert from 'node:assert/strict';
import { isCandidate, statedParcels } from '../src/auction-parcels.mjs';
import { neighbourHints, settleCopies } from '../src/court-copies.mjs';
import { comparisonOf } from '../src/market-compare.mjs';
import {
  addAreas,
  copyDetails,
  faultsOf,
  isHouse,
  keptPages,
  mergeOffers,
} from '../src/market-scan.mjs';
import { zvnowDetail } from '../src/market-sources.mjs';
import { hedgeLimit } from '../src/plot-finder.mjs';

const lot = (source, more = {}) => ({
  source,
  url:
    source === 'zvg-pilot'
      ? 'https://www.zvg-pilot.de/objekt/0001K0001-2025-amtsgericht-musterstadt'
      : 'https://www.zvnow.de/zwangsversteigerungen/acker-99999-musterdorf.a1',
  title: 'Landwirtschaftsfläche',
  text: '',
  location: '99999 Musterdorf',
  postcode: '99999',
  state: 'he',
  price_eur: 2000,
  price_kind: 'verkehrswert',
  area_m2: 1000,
  deadline: '2027-02-01',
  latitude: 51,
  longitude: 9,
  ...more,
});
const SAID = 'Flurstück 12/3, Flur 4, Musterfeld.';

test('the copy of a lot keeps its parcel and point for the check', () => {
  const [kept, ...rest] = mergeOffers([
    lot('zvg-pilot', { text: 'Ackerland.' }),
    lot('zvnow', { text: SAID, map_point: { lat: 51, lon: 9 } }),
  ]);
  assert.equal(rest.length, 0);
  settleCopies(kept);
  assert.deepEqual(statedParcels(kept), [
    { district: 'Musterfeld', section: '4', number: '12/3', area_m2: null },
  ]);
  assert.ok(kept.map_point);
  assert.ok(isCandidate(kept, 25000));
});

test('sources that contradict each other are both named and nothing is looked up', () => {
  const [kept] = mergeOffers([
    lot('zvg-pilot', { text: 'Gemarkung Musterfeld, Flur 2, Flurstück 7.' }),
    lot('zvnow', { text: SAID }),
  ]);
  settleCopies(kept);
  assert.match(kept.parcel_conflict, /Flur 2 Flurstück 7.*Flur 4 Flurstück 12\/3/);
  assert.ok(faultsOf(kept).includes(kept.parcel_conflict));
  assert.equal(isCandidate(kept, 25000), false);
});

test('a lot without a Flur has the page of its copy read, once in 30 days', async () => {
  const html =
    '<html><body><p>Flurstücke Musterfeld, Flur 4 - 12/3 1.000 m² Ackerland.</p><h3>Grundbuch</h3></body></html>';
  const asked = [];
  const fetcher = async (url) => (asked.push(url), { text: html });
  const run = async (earlier) => {
    const all = [lot('zvg-pilot'), lot('zvnow')];
    const [kept] = mergeOffers(all);
    await copyDetails([kept], all, {
      budget_eur: 25000,
      today: '2027-01-10',
      earlier,
      fetcher,
      pauseMs: 0,
      errors: [],
    });
    return kept;
  };
  const first = await run([]);
  assert.match(first.text, /Flurstück 12\/3, Flur 4, Musterfeld/);
  const again = await run([first]);
  assert.match(again.text, /Flurstück 12\/3/);
  assert.equal(asked.length, 1);
});

test('lots of one court at one place are named, without a package price', () => {
  const one = lot('zvg-pilot');
  const two = lot('zvg-pilot', {
    url: 'https://www.zvg-pilot.de/objekt/0001K0002-2025-amtsgericht-musterstadt',
    price_eur: 5000,
    area_m2: 3000,
    deadline: '2027-03-01',
  });
  const late = {
    ...two,
    url: two.url.replace('0002', '0003'),
    price_eur: 1,
    deadline: '2027-09-01',
  };
  neighbourHints([[one, two, late]]);
  assert.equal(
    one.same_place,
    'Weitere Lose am selben Ort: 0001K0002/2025 (3.000 m², Verkehrswert 5.000 €).',
  );
  assert.equal(late.same_place, undefined);
});

test('the gap of a court value or start price is not called a price', () => {
  const o = { price_eur: 790, eur_m2: 0.79, value_eur_m2: 1, price_kind: 'verkehrswert' };
  assert.match(comparisonOf(o).text, /^Verkehrswert liegt 21 % unter .*, kein Kaufpreis$/);
  assert.match(comparisonOf({ ...o, price_kind: 'start' }).text, /^Startpreis liegt/);
  assert.match(comparisonOf({ ...o, price_kind: 'fest' }).text, /^21 % unter/);
});

test('a standing house is no building plot, a pulled down one leaves the plot', () => {
  const title = 'Baugrundstück in Musterdorf';
  for (const text of [
    'Verkauf eines bebauten Grundstücks mit vielen Möglichkeiten.',
    'Ob Abriss des bestehenden Hauses oder Sanierung entscheiden Sie.',
    'Das vorhandene Wohnhaus kann abgerissen werden.',
  ])
    assert.equal(isHouse({ title, text }), true, text);
  for (const text of [
    'Das alte Haus wurde bereits abgerissen, das Grundstück ist frei.',
    'Der Abriss des vorhandenen Wohnhauses ist erfolgt.',
    'Nach Abriss einer Scheune kann gebaut werden.',
  ])
    assert.equal(isHouse({ title, text }), false, text);
});

test('a price limit on an unconfirmed parcel is only conditional', () => {
  const o = {
    title: 'Bauplatz',
    text: '',
    parcel_doubt: 'Flurstück unsicher: nur über die Größe zugeordnet.',
    reasons: ['Höchstens 2.300 € zahlen.'],
  };
  assert.deepEqual(hedgeLimit(o).reasons, ['Nur falls das Flurstück stimmt: höchstens 2.300 €.']);
  const sure = { ...o, parcel_doubt: undefined, reasons: ['Höchstens 2.300 € zahlen.'] };
  assert.deepEqual(hedgeLimit(sure).reasons, ['Höchstens 2.300 € zahlen.']);
});

test('a detail page read once is not read again, and copies keep their share of the pages', async () => {
  const lots = Array.from({ length: 60 }, (_, i) => ({
    source: 'zvnow',
    url: `https://www.zvnow.de/zwangsversteigerungen/los-${i}`,
    price_eur: 1000,
    area_m2: null,
  }));
  const asked = [];
  const limits = [];
  const read = {
    get: async (url) => (asked.push(url), { text: 'Flur 1 Flurstück 2', area_m2: 500 }),
    limit: (line) => limits.push(line),
  };
  const last = [
    { ...lots[0], text: 'Flur 3 Flurstück 4', area_m2: 700 },
    { ...lots[1], text: 'Flur 3 Flurstück 5' },
    // Only the first of three parcels was counted.
    { ...lots[3], text: 'Musterdorf, Flur 2 - 36 2.035 m² Flur 7 - 17 4.486 m²', area_m2: 2639 },
  ];
  const pages = keptPages(
    { [lots[2].url]: { text: 'alt', area_m2: 9, read_at: '2030-01-01' } },
    last,
    '2030-03-10',
    '2030-03-09',
  );
  assert.deepEqual(Object.keys(pages), [lots[0].url]);
  assert.equal(await addAreas(lots, read, 25000, { pages, today: '2030-03-10' }), 50);
  assert.equal(lots[0].area_m2, 700);
  assert.equal(lots[1].text, 'Flur 1 Flurstück 2');
  assert.match(limits[0], /Fläche von 9 Losen/);
  for (const o of lots) o.area_m2 = null;
  assert.equal(await addAreas(lots, read, 25000, { pages, today: '2030-03-11' }), 9);
  assert.equal(new Set(asked).size, asked.length);
  assert.equal(lots[59].area_m2, 500);
});

test('all parcels of a lot count towards its size', () => {
  const page = `<html><body>Flurstücke Musterdorf, Flur 1 - 217 2.639 m² Musterdorf, Flur 2 - 36 2.035 m²
    Musterdorf, Flur 9 - 10/2 2.551 m² Zustand gut Grünland ohne Bauwerke, Maschinen oder
    Betriebseinrichtungen. Grundbuch Blatt 1</body></html>`;
  assert.equal(zvnowDetail(page).area_m2, 7225);
});
