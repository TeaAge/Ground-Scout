import test from 'node:test';
import assert from 'node:assert/strict';
import { commissionOf, feeOf, lessFee } from '../src/commission.mjs';
import { valueModel } from '../src/garden-deals.mjs';
import { farmPlaceValue, buildingPlaceValue, placeOf } from '../src/land-values.mjs';
import { assess, courtTitles, COURT_GUESS, placeValue, takeOver } from '../src/market-scan.mjs';
import { lotArea, sparkasseDetail, sparkasseExposes, withExpose } from '../src/market-sources.mjs';
import { streetOfLocation } from '../src/plot-finder.mjs';

test('a named commission is read as share, sum or minimum', () => {
  assert.equal(commissionOf('Käuferprovision: 3,57 % inkl. MwSt.', 20000).eur, 714);
  assert.equal(commissionOf('Käuferprovision: 2380 €.', 20000).eur, 2380);
  assert.equal(commissionOf('Courtage 7,14 %, mindestens 2.975 €', 9999).eur, 2975);
  assert.equal(commissionOf('Kaufpreis 5.000 € zzgl. Provision', 5000).percent, 3.57);
  assert.equal(commissionOf('provisionsfrei, Grunderwerbsteuer 6,5 %', 20000).eur, 0);
  assert.equal(commissionOf('Keine Käuferprovision.', 20000).eur, 0);
  assert.equal(commissionOf('Schöner Garten.', 20000), null);
});

test('auctions and court sales carry no commission of their own', () => {
  const o = { title: 'Land', text: 'Käuferprovision: 2000 €.', price_eur: 10000 };
  assert.equal(feeOf({ ...o, price_kind: 'fest' }).eur, 2000);
  assert.equal(feeOf({ ...o, price_kind: 'verkehrswert' }), null);
  assert.equal(feeOf({ ...o, price_kind: 'start' }), null);
});

test('the commission lowers the highest price once', () => {
  assert.equal(lessFee(20000, { eur: 2000, fixed_eur: 2000 }), 18000);
  assert.equal(lessFee(20000, { eur: 714, percent: 3.57 }), 19300);
  const lot = {
    url: 'x',
    title: 'Bauplatz, Käuferprovision 2000 €',
    text: '',
    price_eur: 10000,
    price_kind: 'fest',
    area_m2: 800,
  };
  const result = { verdict: 'MAX_BID', reasons: [], max_price_eur: 15000, matches: [] };
  assert.equal(assess(lot, result).max_price_eur, 13000);
  assert.equal(assess(lot, { ...result, commission_included: true }).max_price_eur, 15000);
  const free = valueModel({ ...lot, title: 'Garten' }, 30, 30000);
  const paid = valueModel(lot, 30, 30000);
  assert.ok(paid.max_purchase_price_eur < free.max_purchase_price_eur);
});

test('a result of an older run gets the commission once', () => {
  const offer = {
    url: 'u',
    title: 'Grundstück',
    text: 'Käuferprovision: 1000 €.',
    price_eur: 5000,
    price_kind: 'fest',
    area_m2: 500,
  };
  const old = {
    ...offer,
    status: 'nur bis Höchstpreis',
    max_price_eur: 9000,
    reasons: ['x'],
    checked_at: '2030-01-01',
  };
  const now = { ...offer };
  takeOver([now], [old], { today: '2030-01-02' });
  assert.equal(now.max_price_eur, 8000);
  const again = { ...offer };
  takeOver([again], [{ ...now }], { today: '2030-01-03' });
  assert.equal(again.max_price_eur, 8000);
});

const LIST = {
  br: {
    bau: [
      ['Musterdorf', '12001', '', 20, 40, 90],
      ['Musterdorf', '12001', 'Kleinau', 25, 30, 35],
      ['Musterdorf', '12001', 'Großau', 60, 60, 60],
    ],
    land: [
      ['12001', '', 'acker', 0.5, 1.1, 2],
      ['12001', 'Musterdorf', 'wald', 0.2, 0.3, 0.4],
    ],
  },
};

test('a place gives the lowest building value and the middle farm value', () => {
  const offer = { state: 'br', location: '12345 Musterdorf', title: 'Bauplatz', text: '' };
  assert.deepEqual(buildingPlaceValue(offer, LIST), {
    eur_m2: 20,
    place: 'Gemeinde Musterdorf',
  });
  assert.equal(buildingPlaceValue({ ...offer, text: 'In Kleinau.' }, LIST).eur_m2, 25);
  // Behind the first 2.000 m² the land is no building land: without a grassland value it is nothing.
  assert.equal(buildingPlaceValue({ ...offer, area_m2: 1900 }, LIST).eur_m2, 20);
  const large = buildingPlaceValue({ ...offer, area_m2: 5000 }, LIST);
  assert.equal(large.eur_m2, 8);
  assert.match(large.place, /20 €\/m² für 2\.000 m²/);
  assert.equal(farmPlaceValue(offer, 'acker', LIST).eur_m2, 1.1);
  assert.match(farmPlaceValue(offer, 'wald', LIST).name, /Gemeinde Musterdorf/);
  assert.equal(placeOf({ ...offer, location: '12345 Anderswo' }, LIST), null);
});

test('the stored list only raises a question, never a price', () => {
  const o = {
    kind: 'bauplatz',
    state: 'br',
    location: '15324 Letschin',
    title: 'Bauplatz',
    text: '',
    status: 'nicht prüfbar',
    price_kind: 'fest',
    price_eur: 3000,
    area_m2: 800,
  };
  placeValue(o);
  assert.equal(o.value_source, 'Ortswert');
  assert.match(o.parcel_doubt, /über den Ort zugeordnet/);
  assert.equal(o.status, 'nicht prüfbar');
  assert.equal(o.max_price_eur, undefined);
});

test('a street before the postcode is used', () => {
  assert.equal(streetOfLocation('Lehmweg 2, 36323 Grebenau'), 'Lehmweg 2');
  assert.equal(streetOfLocation('36323 Grebenau'), null);
  assert.equal(streetOfLocation('Musterdorf, 36323 Grebenau'), null);
});

test('parcels of one lot add up, houses and single plots do not', () => {
  const lot = (words) =>
    `Häuser suchen Flurstücke Au, Flur 1 - 2 400 m² Au, Flur 1 - 3/1 1.100 m² Zustand ${words} Grundbuch`;
  assert.equal(lotArea(lot('Ackerland ohne Bauwerke')), 1500);
  assert.equal(lotArea(lot('Wohnhaus mit Garten')), null);
  assert.equal(lotArea(lot('Zwei Baugrundstücke')), null);
});

test('a court title is merged with the court lot or marked as court value', () => {
  const lot = {
    source: 'zvg-pilot',
    url: 'a',
    postcode: '11111',
    price_eur: 2800,
    area_m2: 350,
    price_kind: 'verkehrswert',
  };
  const advert = (price) => ({
    source: 'sueddeutsche',
    url: 'b',
    title: 'Unbebautes Grundstück in Musterdorf',
    postcode: '11111',
    price_eur: price,
    area_m2: 350,
    price_kind: 'fest',
  });
  const merged = courtTitles([{ ...lot }, advert(2800)]);
  assert.equal(merged.length, 1);
  assert.deepEqual(merged[0].also, ['b']);
  const [, alone] = courtTitles([{ ...lot }, advert(3000)]);
  assert.equal(alone.price_kind, 'verkehrswert');
  assert.equal(alone.note, COURT_GUESS);
  const sale = { ...advert(3000), title: 'Unbebautes Grundstück in Musterdorf: Bauplatz' };
  assert.equal(courtTitles([sale])[0].price_kind, 'fest');
});

const expose = (estate) =>
  `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { estate } } })}</script>`;
const PAGE = expose({
  address: { street: 'Lehmweg', streetNumber: null },
  frontendItems: [
    {
      contents: [
        {
          type: 'contentBoxes',
          data: [
            {
              name: 'estateDescription',
              content: 'Bauplatz mit Bungalow. Fragen Sie Frau Muster unter 0171 1234567.',
            },
          ],
        },
        {
          type: 'attributeTable',
          data: [{ name: 'salesCommission', value: '2000 €', numeric: 2000 }],
        },
      ],
    },
  ],
});

test('an exposé gives commission and words but no contact', async () => {
  const detail = sparkasseDetail(PAGE);
  assert.match(detail.text, /^Käuferprovision: 2000 €\. Bauplatz mit Bungalow\./);
  assert.doesNotMatch(detail.text, /Muster|0171/);
  const offer = {
    source: 'sparkasse',
    url: 'https://immobilien.sparkasse.de/expose/1.html',
    title: 'Grundstück',
    text: '',
    location: '12345 Ort',
    price_eur: 9000,
    price_kind: 'fest',
    area_m2: 500,
  };
  const full = withExpose(offer, detail, '2030-01-01');
  assert.equal(full.location, 'Lehmweg, 12345 Ort');
  assert.match(full.note, /Bungalow/);
  let asked = 0;
  const fetcher = async () => (asked++, { text: PAGE });
  const errors = [];
  const read = { errors, limit: (error) => errors.push({ error }) };
  const context = { budget_eur: 25000, fetcher, pauseMs: 0, today: '2030-01-02' };
  const second = { ...offer, url: offer.url.replace('1', '2') };
  const [a, b] = await sparkasseExposes([offer, second], read, {
    ...context,
    earlier: [full],
    max: 0,
  });
  assert.equal(asked, 0);
  assert.equal(a.detail_at, '2030-01-01');
  assert.equal(b.detail_at, undefined);
  assert.match(errors[0].error, /Grenze von 0/);
  await sparkasseExposes([second], read, context);
  assert.equal(asked, 1);
});
