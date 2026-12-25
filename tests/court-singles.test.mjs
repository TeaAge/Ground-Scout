import assert from 'node:assert/strict';
import test from 'node:test';
import { statedParcels } from '../src/auction-parcels.mjs';
import { proceedingSingles } from '../src/court-index.mjs';
import { singlePlots } from '../src/court-split.mjs';
import { courtTitles, mergeOffers, singleOffers } from '../src/market-scan.mjs';
import { zvnowDetail } from '../src/market-sources.mjs';

const TODAY = '2026-12-25';
const plot = (number, size, value, extra) => ({
  gemarkung: 'Musterdorf',
  flur: 2,
  flurstueck: number,
  größe: size,
  verkehrswert: value,
  miteiegntumsanteil: null,
  ...extra,
});
const details = (grundbesitz, bestand) => ({
  grundbesitz,
  grundbuch: {
    bestand:
      bestand ?? grundbesitz.map((p, i) => ({ ...p, verkehrswert: null, laufende_nummer: i + 1 })),
  },
});
const TWO = [plot('7', 1000, 3000), plot('8', 1000, 3000)];
const BIG = [...TWO, plot('9/1', 90000, 97000)];

// The flat list of the page: every value is an entry, objects and lists point to entries.
function html(value) {
  const list = [];
  const put = (x) => {
    const at = list.push(null) - 1;
    if (Array.isArray(x)) list[at] = x.map(put);
    else if (x && typeof x === 'object')
      list[at] = Object.fromEntries(Object.entries(x).map(([k, v]) => [k, put(v)]));
    else list[at] = x;
    return at;
  };
  put(value);
  return `<html><body>Aktenzeichen 3 K 21/2026</body><script type="application/json">${JSON.stringify(list)}</script></html>`;
}
const page = (plots, value) =>
  html({
    case_number: '3 K 21/2026',
    market_value: value,
    cancelled_at: null,
    details: details(plots),
  });

test('a case is split only where values, sum and register agree', () => {
  assert.deepEqual(
    singlePlots(details(BIG), 103000).map((p) => [p.number, p.area_m2, p.value_eur, p.section]),
    [
      ['7', 1000, 3000, '2'],
      ['8', 1000, 3000, '2'],
      ['9/1', 90000, 97000, '2'],
    ],
  );
  assert.equal(singlePlots(details(TWO), 9000), null);
  assert.equal(singlePlots(details(TWO), null), null);
  assert.equal(singlePlots(details([TWO[0]]), 3000), null);
  // A parcel the register does not hold, or with another size.
  assert.equal(singlePlots(details(TWO, [TWO[0]]), 6000), null);
  assert.equal(singlePlots(details(TWO, [TWO[0], plot('8', 1100)]), 6000), null);
  // Shares, missing values, doubles, and two parcels under one number of the register.
  const share = [TWO[0], plot('8', 1000, 3000, { miteiegntumsanteil: '1/2' })];
  assert.equal(singlePlots(details(share), 6000), null);
  assert.equal(singlePlots(details([TWO[0], plot('8', 1000, null)]), 3000), null);
  assert.equal(singlePlots(details([TWO[0], TWO[0]]), 6000), null);
  const one = TWO.map((p) => ({ ...p, laufende_nummer: 1 }));
  assert.equal(singlePlots(details(TWO, one), 6000), null);
  assert.equal(zvnowDetail(page(TWO, 6000)).singles.length, 2);
  assert.equal(zvnowDetail(page(TWO, 9000)).singles, null);
});

const at = (slug) => `https://www.zvnow.de/zwangsversteigerungen/${slug}.a1`;
const FIELD = at('land-und-forstwirtschaft-am-weg-12345-musterdorf');
const lot = {
  source: 'zvg-pilot',
  url: 'https://www.zvg-pilot.de/objekt/0003K0021-2026-amtsgericht-musterstadt',
  title: 'Ackerland: Feld',
  text: '',
  location: '12345 Musterdorf',
  postcode: '12345',
  state: 'th',
  price_eur: 26000,
  price_kind: 'verkehrswert',
  area_m2: null,
  deadline: '2027-02-09',
  note: 'Wiederholter Termin: Wertgrenzen laut Quelle weggefallen.',
};
const run = async (lots, options = {}) => {
  const asked = [];
  const errors = [];
  const fetcher = async (url) => {
    asked.push(url);
    if (url.endsWith('sitemap.xml')) return { text: `<url><loc>${FIELD}</loc></url>` };
    return { text: page(BIG, 103000) };
  };
  const rows = await proceedingSingles(options.all ?? lots, lots, {
    budget_eur: 25000,
    today: TODAY,
    fetcher,
    pauseMs: 0,
    errors,
    ...options,
  });
  return { rows, asked, errors };
};

test('single plots of a large case become lots of their own', async () => {
  const pages = {};
  const { rows, asked } = await run([lot], { pages });
  assert.equal(rows.length, 3);
  assert.equal(asked.length, 2);
  assert.equal(rows[0].url, `${lot.url}#los-1`);
  assert.equal(rows[0].title, 'Ackerland: Feld (Einzelgrundstück Flurstück 7)');
  assert.match(rows[0].note, /§ 63 ZVG.*weicht ab.*weggefallen/);
  const [stated] = statedParcels(rows[0]);
  assert.deepEqual([stated.district, stated.section, stated.number], ['Musterdorf', '2', '7']);
  const offers = singleOffers(rows, 25000);
  assert.deepEqual(
    offers.map((o) => o.price_eur),
    [3000, 3000],
  );
  // Two alike plots stay two, and the whole case stays in its list.
  assert.equal(mergeOffers(offers.map((o) => ({ ...o }))).length, 2);
  assert.equal(courtTitles([{ ...lot }, ...offers]).length, 3);
  // A stored page is used again; rows already listed are not made twice.
  assert.equal((await run([lot], { pages })).asked.length, 1);
  assert.deepEqual((await run([lot], { pages, all: [lot, ...rows] })).rows, []);
});

test('a case already split by its words is left alone', async () => {
  const part = { ...lot, url: `${lot.url}#los-1`, price_eur: 3000, lot_total_eur: 6000 };
  const copy = { ...lot, source: 'zvnow', url: FIELD };
  assert.deepEqual((await run([copy], { all: [part, copy] })).rows, []);
  const same = await run([lot], { all: [part, lot] });
  assert.deepEqual([same.rows, same.asked.filter((u) => u === FIELD)], [[], []]);
});

test('the limit holds, also for stored pages without the new field', async () => {
  const lots = Array.from({ length: 4 }, (_, i) => ({
    ...lot,
    source: 'zvnow',
    url: at(`ackerland-1234${i}-musterdorf`),
    postcode: `1234${i}`,
  }));
  const pages = Object.fromEntries(lots.map((o) => [o.url, { url: o.url, facts: {} }]));
  const { asked, errors } = await run(lots, { pages, max: 2 });
  assert.equal(asked.length, 2);
  assert.match(errors[0].error, /Grenze von 2 Seiten.*2 Verfahren/);
  // Lots within the budget and homes are not read.
  const cheap = { ...lots[0], price_eur: 9000 };
  const home = { ...lots[0], url: at('einfamilienhaus-12345-musterdorf') };
  assert.deepEqual((await run([cheap, home])).asked, []);
});

test('the court text tells the use of each plot; a built one is no land', () => {
  const uses = (text) => singlePlots(details(BIG), 103000, text).map((p) => p.use ?? p.built);
  assert.deepEqual(
    uses(
      'Lfd. Nr. 1 Überwiegend Grünlandfläche, im Norden Waldfläche; Lfd. Nr. 2 Die Bestockung besteht aus Kiefern; Lfd. Nr. 3 Das Grundstück ist bebaut mit einer Scheune.',
    ),
    ['gruen', 'wald', true],
  );
  assert.deepEqual(uses('Flurstück 7 Ackerfläche. Flurstück 9/1 Waldfläche, Hang.'), [
    'acker',
    undefined,
    'wald',
  ]);
  // Fewer entries than plots: the numbers may mean something else.
  assert.deepEqual(uses('Lfd. Nr. 1 Ackerfläche; Lfd. Nr. 2 Waldfläche'), [
    undefined,
    undefined,
    undefined,
  ]);
  const row = { title: 'Ackerland', price_eur: 3000, price_kind: 'verkehrswert', area_m2: 5000 };
  const rows = [
    { ...row, url: 'https://x.test/1#los-1', said_use: 'wald' },
    { ...row, url: 'https://x.test/1#los-2', said_built: true },
  ];
  assert.deepEqual(
    singleOffers(rows, 25000).map((o) => o.kind),
    ['wald'],
  );
});
