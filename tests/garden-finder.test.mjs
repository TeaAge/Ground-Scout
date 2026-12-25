import test from 'node:test';
import assert from 'node:assert/strict';
import { toUTM } from '../src/cadastre.mjs';
import { paidPrices } from '../src/garden-deals.mjs';
import {
  findGardens,
  gardenPages,
  gardensMarkdown,
  judgeGarden,
  neededValue,
} from '../src/garden-finder.mjs';
import {
  landOf,
  landURL,
  parcelNumbers,
  planned,
  planURL,
  zoneKind,
} from '../src/garden-zones.mjs';
import { readPages } from '../src/live-offers.mjs';

const place = { latitude: 48.8, longitude: 9.4 };
const [x, y] = toUTM({ lat: 48.8, lon: 9.4 }, 32);
const square = (dx = 0, size = 30) => [
  [x + dx, y],
  [x + dx + size, y],
  [x + dx + size, y + size],
  [x + dx, y + size],
  [x + dx, y],
];
const land = (number, area, dx = 0, gemarkung = 'Musterdorf') => ({
  geometry: { type: 'Polygon', coordinates: [square(dx)] },
  properties: {
    flurstueckstext: number,
    gemarkung_name: gemarkung,
    gemeinde_name: 'Muster',
    gemeinde_id: '8119001',
    amtliche_flaeche: area,
  },
});
const answer =
  (...features) =>
  async () => ({ text: JSON.stringify({ features }) });
const plan = (use, detail, box = [9.39, 48.79, 9.41, 48.81]) => ({
  type: 'FeatureCollection',
  features: [
    {
      properties: { oa_nr_t: use, art_t: detail, status_t: 'wirksam', bezeich: 'FNP' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [box[0], box[1]],
            [box[2], box[1]],
            [box[2], box[3]],
            [box[0], box[3]],
            [box[0], box[1]],
          ],
        ],
      },
    },
  ],
});

test('parcel numbers in adverts: areas, distances and prices do not count', () => {
  assert.deepEqual(parcelNumbers('Flurstücke: 1587, 1589 zu verkaufen'), ['1587', '1589']);
  assert.deepEqual(parcelNumbers('Flst. Nr. 4458/2 und 4459'), ['4458/2', '4459']);
  assert.deepEqual(parcelNumbers('Das Flurstück hat 907 m²'), []);
  assert.deepEqual(parcelNumbers('geht das Flurstück ca 20 Meter nach links'), []);
  assert.deepEqual(parcelNumbers('Flurstück Fuchsloch, 0,05 ha'), []);
});

test('the parcel comes from its number and area, else from an odd area', async () => {
  const offer = { ...place, title: 'Garten, Flurstücke 1587, 1589', text: '', area_m2: 2715 };
  const both = await landOf(offer, answer(land('1587', 1652), land('1589', 1063, 40)));
  assert.equal(both.how, 'Flurstücksnummer');
  assert.equal(both.matches[0].length, 2);
  const plain = { ...place, title: 'Garten', text: '', area_m2: 907 };
  assert.equal((await landOf(plain, answer(land('6', 907)))).how, 'Fläche');
  // Same number in three villages: exact size, then the village named in the advert.
  const three = answer(
    land('1587', 907, 0, 'Oberdorf'),
    land('1587', 907, 60, 'Unterdorf'),
    land('1587', 870, 120, 'Oberdorfen'),
  );
  const near = { ...plain, title: 'Garten in Unterdorf, Flurstück 1587' };
  const one = await landOf(near, three);
  assert.deepEqual(
    one.matches.map((g) => g[0].district),
    ['Unterdorf'],
  );
  // A round size fits too many parcels.
  assert.deepEqual((await landOf({ ...plain, area_m2: 800 }, answer(land('6', 800)))).matches, []);
  assert.match(decodeURIComponent(landURL('zaehler=1')), /CQL_FILTER=zaehler=1/);
  await assert.rejects(
    landOf(plain, async () => ({ text: '{}' })),
    /unerwartete/,
  );
});

test('the zoning plan names garden house areas, an empty plan is no error', async () => {
  assert.equal(
    zoneKind('Sonderbaufläche (S) Bestand', 'sonstiges Sondergebiet der Erholung'),
    'Gartenhausgebiet',
  );
  assert.equal(zoneKind('Wohnbaufläche (W) Planung'), 'Bauland geplant');
  assert.equal(zoneKind('Fläche für die Landwirtschaft Bestand'), null);
  const parcel = { municipality_id: '8119001', ring: square() };
  assert.match(planURL(parcel), /5edeeb6d/);
  assert.equal(planURL({ ...parcel, municipality_id: '8919001' }), null);
  const body = plan('Sonderbaufläche (S) Bestand', 'sonstiges Sondergebiet der Erholung');
  const [zone] = await planned(parcel, async () => ({ text: JSON.stringify(body) }));
  assert.equal(zone.kind, 'Gartenhausgebiet');
  assert.equal(zone.share_pct, 100);
  const empty = async () => ({ text: '{"type":"FeatureCollection"}' });
  assert.deepEqual(await planned(parcel, empty), []);
  await assert.rejects(
    planned(parcel, async () => ({ text: '{}' })),
    /unerwartete/,
  );
});

test('a garden counts only with the right to a hut, a meadow has the value of a meadow', () => {
  const offer = { price_eur: 2700, area_m2: 907, location: '73650 Winterbach' };
  const at = (kind) => ({ kind, parcels: [], zones: [] });
  assert.equal(judgeGarden({ offer, matches: [at(null)] }).verdict, 'REJECT');
  assert.equal(judgeGarden({ offer, matches: [] }).verdict, 'UNKNOWN');
  assert.equal(
    judgeGarden({ offer, how: 'Fläche', matches: [at(null), at('Gartenhausgebiet')] }).verdict,
    'UNKNOWN',
  );
  const good = judgeGarden({ offer, matches: [at('Gartenhausgebiet')] });
  assert.equal(good.verdict, 'PASS');
  assert.ok(good.max_price_poor_eur < good.max_price_eur);
  const dear = judgeGarden({
    offer: { ...offer, price_eur: 20000 },
    matches: [at('Gartenhausgebiet')],
  });
  assert.equal(dear.verdict, 'MAX_BID');
  assert.ok(dear.max_price_eur < 20000);
  const elsewhere = judgeGarden({
    offer: { ...offer, location: '79999 Musterdorf' },
    matches: [at('Gartenhausgebiet')],
  });
  assert.equal(elsewhere.verdict, 'UNKNOWN');
  assert.ok(neededValue(offer) > neededValue({ ...offer, price_eur: 1000 }));
});

test('paid prices of the Rems valley: without a hut a slope is worth a meadow', () => {
  assert.equal(paidPrices('73650 Winterbach').q25, 16);
  assert.equal(paidPrices('73650 Winterbach', { hut_right: false }).median, 1.2);
  assert.equal(paidPrices('70329 Uhlbach', { hut_right: false }).median, 28);
});

test('a site that refuses is left alone for the rest of the run', async () => {
  let calls = 0;
  const refuse = async () => {
    calls++;
    throw new Error('HTTP 403');
  };
  const found = await findGardens({ pages: 2, fetcher: refuse, pauseMs: 0 });
  // Seven more pages come from the portal.
  assert.equal(found.errors.length, gardenPages(2).length + 7);
  assert.ok(calls <= 4);
  assert.match(gardensMarkdown(found), /Kein Angebot trägt nachweislich/);
  const other = await readPages(
    ['https://a.example/1', 'https://a.example/2', 'https://b.example/1'],
    (t) => t,
    {
      workers: 1,
      pauseMs: 0,
      fetcher: async (u) => {
        if (u.includes('a.example')) throw new Error('HTTP 429');
        return { text: 'ok' };
      },
    },
  );
  assert.equal(other.pages.length, 1);
  assert.equal(other.errors.length, 2);
});

test('the request limit holds per service over all offers of a run', async () => {
  const hits = {};
  const offers = Array.from({ length: 6 }, (_, i) => ({
    url: `https://x.test/${i}`,
    state: 'bw',
    kind: 'garten',
    price_kind: 'fest',
    title: 'Gartengrundstück',
    text: '',
    location: '74072 Heilbronn',
    latitude: 49.1 + i / 50,
    longitude: 9.2,
    area_m2: 801 + i,
    price_eur: 3000,
  }));
  await findGardens({
    offers,
    fetcher: async (url) => {
      const host = new URL(url).hostname;
      hits[host] = (hits[host] ?? 0) + 1;
      return { text: '{"type":"FeatureCollection","features":[]}' };
    },
    pauseMs: 0,
    classified: false,
    limits: { per_host: 3, saxony: 3 },
  });
  assert.ok(Object.values(hits).some((n) => n === 3));
  // The advert portal has a limit of its own; this one is about the map service.
  assert.equal(hits['owsproxy.lgl-bw.de'], 3);
});
