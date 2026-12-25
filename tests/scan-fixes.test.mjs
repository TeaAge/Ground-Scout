// Faults found by review: each case is one that was judged wrongly before. No internet.
import { configurePoints } from '../src/point-facts.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { leaseDeal, leaseRent } from '../src/auction-land.mjs';
import { courtFacts, judgeCourtParking, UNREAD_COURT } from '../src/court-details.mjs';
import { findFirms, firmsMarkdown } from '../src/firm-offers.mjs';
import { mapBytes } from '../src/forest.mjs';
import { findGardens } from '../src/garden-finder.mjs';
import { judgeGarage } from '../src/market-compare.mjs';
import { marketShort } from '../src/market-short.mjs';
import {
  courtAbove,
  courtParking,
  finishOffers,
  marketMarkdown,
  markNew,
  pointChecks,
  priceCheck,
  scanMarket,
  takeOver,
  whyUnchecked,
} from '../src/market-scan.mjs';
import { offer, settlePoints } from '../src/market-sources.mjs';
import { forgetRefusals } from '../src/network.mjs';
import { findParking, parkingMarkdown, parkingTerms } from '../src/parking-finder.mjs';
import { findPlots } from '../src/plot-finder.mjs';
import { readBlock } from '../src/town-pages.mjs';

const court = (over = {}) => ({
  source: 'zvg-pilot',
  url: 'https://www.zvg-pilot.de/objekt/g-k-1-2030-x',
  title: 'Garage: Garage',
  text: '',
  location: '01796 Pirna',
  state: 'sn',
  kind: 'garage',
  price_eur: 4000,
  price_kind: 'verkehrswert',
  deadline: '2030-03-01',
  appraisal: { rent_eur_month: 100, let_now: true },
  court: courtFacts({ text: '' }),
  status: 'nicht prüfbar',
  reasons: [],
  ...over,
});

configurePoints({ dir: null });

test('flaws named in the advert block the bid on a court garage', () => {
  const o = court({ text: 'Bodendenkmal, Abrissverfügung liegt vor', faults: [] });
  const [row] = courtParking([o], [o], 25000);
  assert.equal(row.verdict, 'nicht prüfbar');
  assert.ok(row.notes.includes('Abriss oder Rückbau nötig.'));
  assert.equal(o.max_price_eur, null);
});

test('no bid on a court garage whose page was never read', () => {
  const o = court({ court: undefined });
  const row = judgeCourtParking(o, { budget_eur: 25000 });
  assert.equal(row.verdict, 'nicht prüfbar');
  assert.deepEqual(row.notes, [UNREAD_COURT]);
  const g = court({ court: undefined, status: 'nur bis Höchstgebot', max_price_eur: 9000 });
  finishOffers([g]);
  assert.equal(g.status, 'nicht prüfbar');
  assert.equal(g.max_price_eur, null);
});

test('a rent per year is not a rent per month', () => {
  const rent = (text) => parkingTerms({ title: 'Garage', text }).rent_eur_month;
  assert.equal(rent('Jahresmiete 360 €.'), 30);
  assert.equal(rent('Mieteinnahmen 300 € im Jahr.'), 25);
  assert.equal(rent('Jährliche Mieteinnahmen: 1.080 €'), 90);
  assert.equal(rent('Miete 30 € im Monat, 360 € im Jahr.'), 30);
  assert.equal(rent('Seit Jahren für 50 € vermietet.'), 50);
  assert.equal(rent('Miete seit Jahren 50 €.'), 50);
  const o = { title: 'Garage', text: 'Jahresmiete 360 €.', price_eur: 9000, price_kind: 'fest' };
  judgeGarage(o, 25000);
  assert.equal(o.rent_eur_month, 30);
  assert.equal(o.status, 'abgelehnt');
});

test('former garden land does not overrule a named right to build', () => {
  const why = (text) =>
    whyUnchecked({
      price_kind: 'fest',
      price_eur: 17000,
      area_m2: 801,
      kind: 'bauplatz',
      title: 'Baugrundstück',
      text,
      state: 'br',
      latitude: 51,
    });
  assert.equal(why('Bauvorbescheid liegt vor. Bisher als Grünfläche genutzt.'), null);
  assert.equal(why('Früher nur Gartenland, kann nunmehr mit einem Haus bebaut werden.'), null);
  assert.equal(why('Lt. Lageplan „Gartenland“, darf gem. Bebauungsplan bebaut werden.'), null);
  assert.equal(why('Derzeit Grünfläche. Die Bebaubarkeit richtet sich nach § 34 BauGB.'), null);
  assert.match(why('Bisher als Gartenland genutzt.'), /kein Bauland/);
  assert.match(why('Gartenland, darf nicht bebaut werden.'), /kein Bauland/);
  assert.match(why('Bisher Gartenland, nicht bebaubar, § 34.'), /kein Bauland/);
});

test('a denial names no leasehold, no rental offer and no auction', () => {
  const kind = (title) =>
    offer({ source: 'x', url: 'u', title, price_eur: 8000, area_m2: 500 }).price_kind;
  for (const title of [
    'Grundstück, volles Eigentum, kein Erbbaurecht',
    'Wiese erbbaufrei',
    'Acker, keine Erbbaurechte',
    'Stellplatz ideal zur Vermietung',
    'Garage, auch zur Miete möglich gewesen',
    'Acker, keine Versteigerung, Festpreis',
  ])
    assert.equal(kind(title), 'fest', title);
  assert.equal(kind('Grundstück in Erbpacht'), 'erbbau');
  assert.equal(kind('Garage zur Miete'), 'pacht_jahr');
  assert.equal(kind('Acker zur Versteigerung'), 'start');
  assert.deepEqual(courtFacts({ text: 'Ein Erbbaurecht besteht nicht.' }).ko, []);
  assert.deepEqual(courtFacts({ text: 'Abt. II: keine Erbbaurechte.' }).ko, []);
  assert.equal(courtFacts({ text: 'Versteigert wird das Erbbaurecht.' }).ko.length, 1);
});

test('a decimal point in a rate is no thousands mark', () => {
  const at = (rate) =>
    priceCheck(
      offer({
        source: 'x',
        url: 'u',
        title: 'Wiese',
        text: `Verkaufe Wiese, ${rate}`,
        price_eur: 10000,
        area_m2: 4000,
      }),
    );
  assert.equal(at('2.50 €/m²').price_eur, 10000);
  assert.equal(at('0.80 €/m²').price_eur, 10000);
  assert.equal(at('1.200 €/m²').price_eur, 4_800_000);
});

test('a monthly sum after the amount is no yearly rent; Brandenburg counts as east', () => {
  assert.equal(leaseRent('Mieteinnahmen: 400 € pro Monat'), null);
  assert.equal(leaseRent('Mieteinnahmen 400 € monatlich'), null);
  assert.equal(leaseRent('Jahrespacht 600 €'), 600);
  const hints = leaseDeal({
    text: 'Garagen auf Fremdeigentum, Jahrespacht 600 €',
    limit_eur: 3000,
    state: 'br',
  }).hints;
  assert.ok(hints.some((h) => /SchuldRAnpG/.test(h)));
});

test('the court list starts at the budget if that is below its lower bound', () => {
  const lot = court({ price_eur: 23000, kind: 'sonstiges', title: 'unbebaut: x' });
  assert.equal(courtAbove([lot], 20000).length, 1);
  assert.equal(courtAbove([lot], 25000).length, 0);
});

test('what passes at its price stands on top, not among the near misses', () => {
  const o = {
    source: 'immowelt',
    url: 'u',
    title: 'Wiese billig',
    location: 'x',
    price_eur: 3000,
    price_kind: 'fest',
    area_m2: 500,
    kind: 'garten',
    status: 'nur bis Höchstpreis',
    max_price_eur: 12000,
    reasons: ['ok'],
    faults: [],
  };
  for (const report of [
    marketMarkdown({ budget_eur: 25000, stats: {}, medians: {}, offers: [o], errors: [] }),
    marketShort({ offers: [o] }),
  ]) {
    assert.match(
      report,
      /## Bestanden[\s\S]*Wiese billig[\s\S]*Gegenprüfung nötig[\s\S]*## Zuerst/,
    );
    assert.doesNotMatch(report.split('## Fast bestanden')[1].split('\n## ')[0], /billig/);
  }
});

const row = (over) => ({
  url: 'https://example.org/a',
  title: 'Wiese',
  location: '12345 X',
  price_eur: 3000,
  price_kind: 'fest',
  area_m2: 500,
  ...over,
});
const scan = (sources, extra = {}) =>
  scanMarket({
    sources,
    pauseMs: 0,
    today: '2030-02-01',
    checker: async () => ({ candidates: [], errors: [] }),
    ...extra,
  });

test('a failed source keeps its earlier offers, marked old, for thirty days', async () => {
  const earlier = [
    row({ source: 'diia', seen_at: '2030-01-20' }),
    row({ source: 'diia', url: 'https://example.org/old', seen_at: '2029-12-01', price_eur: 9 }),
  ];
  const got = await scan({ diia: async () => [] }, { earlier });
  assert.deepEqual(
    got.offers.map((o) => [o.url, o.stale, o.seen_at]),
    [['https://example.org/a', true, '2030-01-20']],
  );
  assert.equal(got.stats.diia.stale, 1);
  assert.match(got.errors[0].error, /Keine Angebote erkannt/);
  assert.equal(markNew(got.offers, earlier)[0].is_new, false);
  assert.match(marketMarkdown(got), /alter Stand/);
  // A source that answers says which offers are gone.
  const fine = await scan(
    { diia: async () => [row({ source: 'diia', url: 'https://example.org/b', price_eur: 4000 })] },
    { earlier },
  );
  assert.deepEqual(
    fine.offers.map((o) => o.url),
    ['https://example.org/b'],
  );
});

test('passed dates are dropped', async () => {
  const got = await scan({
    diia: async () => [
      row({ source: 'diia', deadline: '2030-01-31' }),
      row({
        source: 'diia',
        url: 'https://example.org/b',
        deadline: '2030-02-01',
        price_eur: 4000,
      }),
    ],
  });
  assert.deepEqual(
    got.offers.map((o) => o.url),
    ['https://example.org/b'],
  );
  const open = readBlock(
    { title: 'Bauplatz', text: 'Grundstück 500 m². Frist bis 01.01.2030, auch danach möglich.' },
    { town: 'X', state: 'sn', url: 'u', today: '2030-02-01' },
  );
  assert.ok(!open || open.deadline === null || open.deadline >= '2030-02-01');
});

test('closed services and another budget are judged again', () => {
  const run = (old, extra = {}) => {
    const o = row({ status: 'nicht prüfbar', reasons: ['neu'] });
    takeOver([o], [row(old)], { today: '2030-02-01', earlier_at: '2030-01-30', ...extra });
    return o;
  };
  const closed = 'Kataster in Niedersachsen nicht abrufbar (Dienst sperrt automatische Abrufe).';
  assert.equal(run({ checked_at: '2030-01-30', reasons: [closed] }).checked_at, undefined);
  assert.equal(run({ reasons: [closed] }).checked_at, undefined);
  const old = { checked_at: '2030-01-30', status: 'knapp', reasons: ['x'] };
  assert.equal(run(old, { earlier_budget: 25000, budget_eur: 25000 }).status, 'knapp');
  assert.equal(run(old, { earlier_budget: 25000, budget_eur: 20000 }).status, 'nicht prüfbar');
});

test('a value at the point of the advert is asked once, only for a known place', async () => {
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    return { text: 'Bodenrichtwert dieser Zone (60 €/m², Wohnbaufläche, Stand 2026)' };
  };
  const plot = (over) =>
    row({
      state: 'ni',
      kind: 'bauplatz',
      title: 'Bauplatz',
      text: '',
      location: '26935 Stadland',
      latitude: 53.41,
      longitude: 8.44,
      eur_m2: 6,
      status: 'nicht prüfbar',
      ...over,
    });
  const { neighbourPostcode, postalLocation } = await import('../src/geography.mjs');
  const centre = postalLocation('26935') ?? neighbourPostcode('26935');
  const offers = [plot({}), plot({ latitude: centre.latitude, longitude: centre.longitude })];
  const errors = [];
  await pointChecks(offers, { fetcher, errors, today: '2030-02-01' });
  assert.equal(asked.length, 1);
  assert.equal(offers[0].value_eur_m2, 60);
  assert.equal(offers[0].status, 'nicht prüfbar');
  assert.match(offers[0].parcel_doubt, /nicht amtlich/);
  assert.equal(offers[1].value_eur_m2, undefined);
  await pointChecks(offers, { fetcher, errors, today: '2030-02-02' });
  assert.equal(asked.length, 1);
});

test('adverts survive a refused or empty list, marked old', async () => {
  const advert = {
    url: 'https://www.kleinanzeigen.de/s-anzeige/a/1',
    title: 'Garage',
    text: 'Vermietet für 60 € im Monat.',
    details: '',
    price_eur: 5000,
    location: '01796 Pirna',
  };
  const earlier = { adverts: [{ url: advert.url, read_at: '2030-01-25', advert }] };
  for (const pages of [
    { pages: [], errors: [{ url: 'x', error: 'HTTP 403' }] },
    { pages: [{ url: 'x', value: [] }], errors: [] },
  ]) {
    const got = await findParking({
      earlier,
      today: '2030-02-01',
      reader: async (urls) => (urls.length ? pages : { pages: [], errors: [] }),
    });
    assert.equal(got.adverts.length, 1);
    assert.equal(got.offers[0].stale_since, '2030-01-25');
    assert.ok(got.errors.length);
    assert.match(parkingMarkdown(got), /alter Stand/);
  }
  const late = await findParking({
    earlier,
    today: '2030-03-01',
    reader: async () => ({ pages: [], errors: [] }),
  });
  assert.equal(late.adverts.length, 0);
});

const empty = async () => ({ status: 200, text: '<html><body></body></html>' });

test('pages without a single advert are reported as a fault', async () => {
  const plots = await findPlots({ fetcher: empty, pauseMs: 0 });
  assert.ok(plots.errors.some((e) => /Keine Anzeigen erkannt/.test(e.error)));
  const gardens = await findGardens({ fetcher: empty, pauseMs: 0 });
  assert.ok(gardens.errors.some((e) => /Keine Anzeigen erkannt/.test(e.error)));
  const firms = await findFirms({
    classified: true,
    pause_ms: 0,
    fetchImpl: async (url) => ({ text: url.includes('kleinanzeigen') ? '' : '{"items":[]}' }),
  });
  assert.equal(firms.errors.length, 2);
  assert.match(firmsMarkdown(firms), /nexxt-change\.org\/suche\/verkaufsangebote/);
});

test('a refused download closes the host for the run', async (t) => {
  forgetRefusals();
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    const at = String(url);
    if (at.includes('dns-query'))
      return new Response(JSON.stringify({ Answer: [{ type: 1, data: '8.8.8.8' }] }));
    if (at.endsWith('/robots.txt')) return new Response('', { status: 404 });
    requests++;
    return new Response('no', { status: 403 });
  });
  for (const i of [1, 2, 3])
    await assert.rejects(mapBytes(`https://maps.example-refusing.de/wms?i=${i}`));
  assert.equal(requests, 1);
  forgetRefusals();
});

test('a point far from the postcode or the court is not used', () => {
  const lot = (location, postcode, latitude, longitude) => ({
    url: 'https://www.zvg-pilot.de/objekt/0061K0051-2025-amtsgericht-bayreuth',
    location,
    postcode,
    latitude,
    longitude,
  });
  const known = [
    lot('95326 Kulmbach', '95326', 50.1, 11.45),
    lot('95352 Marktleugast', '95352', 50.17, 11.63),
    lot('95444 Bayreuth', '95444', 49.95, 11.57),
  ];
  const [moved, lost, near, middle] = settlePoints(
    [
      lot('95326 Burghaig', '95326', 48.68, 10.15),
      lot('Pettendorf', null, 49.06, 12.01),
      lot('Mistelgau', null, 49.91, 11.46),
      { ...lot(null, null, 51.165691, 10.451526), url: 'https://www.zvg-pilot.de/objekt/x' },
    ],
    known,
  );
  assert.ok(Math.abs(moved.latitude - 50.1) < 0.1);
  assert.equal(lost.latitude, null);
  assert.ok(lost.place_conflict);
  assert.match(lost.note, /Lage unklar/);
  assert.equal(near.latitude, 49.91);
  assert.ok(!near.place_conflict);
  assert.equal(middle.latitude, null);
});

test('a few hundred euros are a price for open land and a doubt for a building plot', () => {
  const kind = (title, price_eur, area_m2) =>
    offer({ source: 'immowelt', url: 'https://a.test', title, price_eur, area_m2 }).price_kind;
  assert.equal(kind('Gartengrundstück', 500, 500), 'fest');
  assert.equal(kind('Baugrundstück', 500, 500), 'unklar');
  assert.equal(kind('Wiese', 6, 2100), 'unklar');
  const why = (price_eur, area_m2) =>
    whyUnchecked({ price_kind: 'unklar', price_eur, area_m2, title: 'Bauplatz', text: '' });
  assert.match(why(95, 950), /zusammen rund 90\.300 €/);
  assert.match(why(1, 950), /oder je m²\.$/);
});
