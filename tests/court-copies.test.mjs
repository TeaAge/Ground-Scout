import test from 'node:test';
import assert from 'node:assert/strict';
import { isCandidate, statedParcels } from '../src/auction-parcels.mjs';
import { neighbourHints, settleCopies } from '../src/court-copies.mjs';
import { comparisonOf } from '../src/market-compare.mjs';
import {
  addAreas,
  copyDetails,
  courtGaps,
  courtGapSection,
  courtTitles,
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
    {
      ...lots[0],
      text: 'Flur 3 Flurstück 4',
      area_m2: 700,
      area_basis: 'bestandsverzeichnis',
      facts: { burdens: [] },
    },
    { ...lots[1], text: 'Flur 3 Flurstück 5' },
    // Read before the register was taken: the list of the site's AI.
    { ...lots[3], text: 'Musterdorf, Flur 2 - 36 2.035 m² Flur 7 - 17 4.486 m²', area_m2: 2639 },
  ];
  const pages = keptPages(
    {
      [lots[2].url]: { text: 'alt', area_m2: 9, basis: 'seite', read_at: '2030-01-01' },
      [lots[4].url]: { text: 'ohne Kennzeichen', area_m2: 9, read_at: '2030-03-09' },
    },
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

const notice = ({ file = '0007 K 0003/ 2026', court = 'Musterstadt', value, list, register }) =>
  `<html><body><h2>Flurstücke</h2><p>${list}</p><p>Zustand gut Grünland, verpachtet.</p>
  <h3>Grundbuch</h3><p>Amtsgericht ${court} Blatt 1</p><h3>Bestandsverzeichnis</h3><p>${register}</p>
  <h3>Lage</h3><p>Am Feld</p><h3>Zusammenfassung</h3><p>Verkehrswert ${value} € Wertgrenzen 1 € 2 €
  Termin 4/5/2027, 10:00 AM Amtsgericht Amtsgericht ${court} Aktenzeichen ${file}
  Art Zwangsversteigerung zum Zwecke der Aufhebung der Gemeinschaft</p></body></html>`;
const REGISTER =
  'Au, Flur 9, Flurstück 72 Nr. 21 1.388 m² Au, Flur 1, Flurstück 217 Nr. 9 2.639 m²';
const FOREIGN = 'Au, Flur 9 - 72 1.388 m² Au, Flur 9 - 10 2.551 m² Au, Flur 1 - 217 2.639 m²';

test('the register gives size and parcels, not the list of the site', () => {
  const found = zvnowDetail(notice({ value: '11.511,8', list: FOREIGN, register: REGISTER }));
  assert.equal(found.area_m2, 4027);
  assert.equal(found.basis, 'bestandsverzeichnis');
  assert.doesNotMatch(found.text, /2\.551/);
  assert.deepEqual(
    statedParcels({ title: '', text: found.text }).map((p) => [p.section, p.number, p.area_m2]),
    [
      ['9', '72', 1388],
      ['1', '217', 2639],
    ],
  );
  assert.deepEqual(found.notice, {
    file_number: '0007K0003/2026',
    court: 'Musterstadt',
    value_eur: 11511.8,
    half_eur: 1,
    seven_tenths_eur: 2,
    deadline: '2027-04-05',
    partition: true,
    let: true,
  });
  // A size missing or a share: as before.
  for (const register of [
    'Au, Flur 9, Flurstück 72 Nr. 21 1.388 m² Au, Flur 1, Flurstück 217 Nr. 9',
    `1/2 Anteil an Au, Flur 9, Flurstück 72 Nr. 21 1.388 m²`,
  ])
    assert.equal(zvnowDetail(notice({ value: '1.000', list: FOREIGN, register })).basis, 'seite');
});

const proceeding = (value, more = {}) => ({
  ...lot('zvnow', { price_eur: value, area_m2: 4027, postcode: null, location: 'Au' }),
  notice: { file_number: '0001K0001/2025', court: 'Musterstadt', value_eur: value },
  ...more,
});

test('court and file number join the copies; a doubled value is halved', () => {
  const [kept, ...rest] = mergeOffers([
    lot('zvg-pilot', { price_eur: 23023.6, area_m2: null }),
    proceeding(11511.8),
  ]);
  assert.equal(rest.length, 0);
  assert.equal(kept.price_eur, 11511.8);
  assert.equal(kept.area_m2, 4027);
  assert.match(kept.note, /genau die Hälfte/);
  // Another value of the same proceeding is another lot, linked to it.
  const two = mergeOffers([lot('zvg-pilot'), proceeding(5000)]);
  assert.equal(two.length, 2);
  assert.match(two[1].note, /Gleiches Verfahren/);
});

test('the whole proceeding is linked to its single plots, not put onto one', () => {
  const plots = [1, 2].map((i) => ({
    ...lot('zvg-pilot', { area_m2: null, price_eur: 1000 * i, postcode: null }),
    url: `${lot('zvg-pilot').url}#los-${i}`,
    location: '59597 Erwitte',
    place_conflict: true,
    lot_total_eur: 3000,
  }));
  const list = courtTitles([...plots, proceeding(3005)]);
  assert.equal(list.length, 2);
  for (const o of list) {
    assert.equal(o.also.length, 1);
    assert.equal(o.location, 'Au');
    assert.equal(o.area_m2, null);
    assert.equal(o.place_conflict, undefined);
    assert.equal(o.text, '');
  }
});

test('a lot the yardstick cannot bear at half its value is counted, not listed', () => {
  const court = (more) => ({
    ...lot('zvg-pilot'),
    kind: 'acker',
    deadline: '2030-02-01',
    compare: { diff_pct: -20, value: 1.4, basis: 'dem Landesmittel' },
    ...more,
  });
  const offers = [
    // 12 970 m² against 1.40 €/m²: the rule bears far less than half of 17 000 €.
    court({ url: 'a', price_eur: 17000, area_m2: 12970 }),
    court({ url: 'b', price_eur: 4000, area_m2: 20000 }),
    court({ url: 'c', price_eur: 6000, area_m2: 60000 }),
    court({ url: 'd', price_eur: 3000, area_m2: 1000, kind: 'bauplatz' }),
    court({
      url: 'e',
      price_eur: 17000,
      area_m2: 12970,
      note: 'Wiederholter Termin: Wertgrenzen laut Quelle weggefallen.',
    }),
  ];
  const { list, below } = courtGaps(offers, 25000, '2030-01-01');
  assert.equal(below, 1);
  assert.deepEqual(
    list.map((o) => o.url),
    ['c', 'b', 'e', 'd'],
  );
  const said = courtGapSection({ offers, budget_eur: 25000 }, { today: '2030-01-01' }).join('\n');
  assert.match(said, /Tragbar, falls der Vergleichswert stimmt \| 5\/10 /);
  assert.match(said, /unter der 5\/10-Grenze: 1;/);
  assert.match(said, /\| – \| 1\.500 € \|/);
});

test('one lot from two feeds of a portal counts once, equal garages stay apart', () => {
  const lot = (url, over) => ({
    source: 'sueddeutsche',
    url,
    title: 'Erholungsfläche als Teil einer Kleingartenanlage',
    text: '',
    postcode: '03048',
    price_eur: 9900,
    price_kind: 'start',
    area_m2: 2990,
    ...over,
  });
  const [kept, ...rest] = mergeOffers([lot('a'), lot('b', { area_m2: 3000 })]);
  assert.equal(rest.length, 0);
  assert.deepEqual(kept.also, ['b']);
  assert.equal(kept.area_m2, 2990);
  assert.equal(mergeOffers([lot('a'), lot('b', { area_m2: 2990.14 })]).length, 1);
  assert.equal(mergeOffers([lot('a'), lot('b', { area_m2: 3100 })]).length, 2);
  assert.equal(mergeOffers([lot('a'), lot('b', { area_m2: 3000, price_eur: 9000 })]).length, 2);
  assert.equal(
    mergeOffers([lot('a'), lot('b', { area_m2: 3000, title: 'Garten in der Anlage nebenan' })])
      .length,
    2,
  );
});

test('a court lot under a wrong town is joined by day, value and village or size', () => {
  const lot = (source, url, more) => ({
    source,
    url,
    title: 'Grünland',
    text: '',
    state: 'by',
    kind: 'gruen',
    price_eur: 4100,
    price_kind: 'verkehrswert',
    deadline: '2027-01-28',
    ...more,
  });
  const pilot = lot('zvg-pilot', 'https://www.zvg-pilot.de/objekt/K1-2025-bayreuth', {
    location: 'Mühlendorf',
    area_m2: 2420,
  });
  const now = (slug, more) =>
    lot('zvnow', `https://www.zvnow.de/zwangsversteigerungen/${slug}.a1-b2`, {
      location: 'Fernstadt',
      ...more,
    });
  const merged = (...list) => mergeOffers(structuredClone(list));
  const [one, ...rest] = merged(pilot, now('wiese-00000-muhlendorf'));
  assert.equal(rest.length, 0);
  assert.equal(one.location, 'Mühlendorf');
  assert.equal(one.also.length, 1);
  assert.equal(merged(pilot, now('wiese-00000', { area_m2: 2420, state: 'nw' })).length, 1);
  assert.equal(merged(pilot, now('wiese-00000')).length, 2);
  assert.equal(merged(pilot, now('wiese-00000-muhlendorf', { area_m2: 900 })).length, 2);
  // Two lots of one day and value cannot be told apart.
  const second = { ...pilot, url: 'https://www.zvg-pilot.de/objekt/K2-2025-bayreuth' };
  assert.equal(merged(pilot, second, now('wiese-00000-muhlendorf')).length, 3);
});
