import assert from 'node:assert/strict';
import test from 'node:test';
import { account, accountTable } from '../src/market-account.mjs';
import { courtTitles, isHouse } from '../src/market-scan.mjs';
import { bimaOffers, pilotKind, pilotOffers, zvnowCards } from '../src/market-sources.mjs';
import { splitLot } from '../src/court-split.mjs';

const TODAY = '2026-12-25';
const item = (extra) => ({
  slug: '1K1-2026-amtsgericht-ort',
  objektart: 'Ackerland',
  titel: 'Acker in Ort',
  plz: '99999',
  ort: 'Ort',
  termin: '2027-02-11T09:00:00Z',
  ...extra,
});
const words = (detaillierteBeschreibung) => ({ detaillierteBeschreibung });

test('single values are read and confirmed by the stated total', () => {
  const lot = item({
    verkehrswertCent: 12_010_000,
    grundstueckQm: 20_034,
    ...words(
      'Verkehrswert: 21.800,00 € (lfd. Nr. 1); 21.300,00 € (lfd. Nr. 2); 17.000,00 € (lfd. Nr. 3) - Gesamtverkehrswert: 60.000,00 €.',
    ),
  });
  const rows = pilotOffers([lot], TODAY);
  assert.deepEqual(
    rows.map((o) => [o.price_eur, o.area_m2, o.url.split('#')[1]]),
    [
      [21_800, null, 'los-1'],
      [21_300, null, 'los-2'],
      [17_000, null, 'los-3'],
    ],
  );
  assert.match(rows[0].note, /§ 63 ZVG\), beim Gericht bestätigen/);
});

test('each plot keeps its own size and parcel, a copy with the sum is not counted again', () => {
  const lot = item(
    words(
      'Lfd. Nr. 1: Flur 20 Nr. 92/37, Wald, 1.298 m², Verkehrswert 1.817,20 EUR. Lfd. Nr. 2: Flur 20 Nr. 92/11, Wald, 1.591 m², Verkehrswert 2.227,40 EUR.',
    ),
  );
  const rows = pilotOffers([lot], TODAY);
  assert.deepEqual(
    rows.map((o) => [o.price_eur, o.area_m2, o.text]),
    [
      [1817.2, 1298, 'Flurstück 92/37, Flur 20.'],
      [2227.4, 1591, 'Flurstück 92/11, Flur 20.'],
    ],
  );
  const copy = {
    source: 'sueddeutsche',
    url: 'https://example.org/copy',
    title: 'Waldflächen',
    postcode: '99999',
    price_eur: 4044.6,
    price_kind: 'verkehrswert',
  };
  assert.equal(courtTitles([...rows, copy]).length, 2);
});

test('shares, house parts and unconfirmed sums give a hint only', () => {
  const value = 'Verkehrswert: Nr. 1 5.000,00 €; Nr. 2 6.000,00 €.';
  assert.ok(splitLot(words(value), 11_000).parts);
  assert.ok(splitLot(words(value), 20_000).hint);
  assert.ok(splitLot(words(`${value} Gesamtausgebot: 12.500,00 €.`), 11_000).hint);
  assert.ok(splitLot(words(`Miteigentumsanteil. ${value}`), 11_000).hint);
  assert.ok(splitLot(words(`Wohnhaus und Scheune. ${value}`), 11_000).hint);
  assert.equal(splitLot(words('Verkehrswert: 5.000,00 €.'), 5000), null);
});

test('more kinds of land are read, homes stay out, a missing value is named', () => {
  for (const kind of ['Landwirtschaftsfläche', 'Grünland', 'Baugrundstück', 'Gewerbehalle'])
    assert.equal(pilotKind(kind), true, kind);
  assert.equal(pilotKind('Grundstück', 'mit Lagerhalle'), true);
  assert.equal(pilotKind('Grundstück', 'bebaut mit einem Wohnhaus'), false);
  assert.equal(pilotKind('Sonstiges', 'Waldfläche am Hang'), true);
  assert.equal(pilotKind('Sonstiges', 'Motoryacht'), false);
  assert.equal(pilotKind('sonstiges Teileigentum (z.B. Keller)', 'Grundstück'), false);
  const dropped = [];
  const [open] = pilotOffers([item({}), item({ objektart: 'Wohnhaus' })], TODAY, (stage) =>
    dropped.push(stage),
  );
  assert.deepEqual([open.price_kind, dropped], ['anfrage', ['art']]);
  assert.match(open.note, /Verkehrswert fehlt/);
});

test('garages and halls on land are no house; BImA without a price asks for it', () => {
  const house = (title) => isHouse({ title, text: '' });
  assert.equal(house('Grundstück, mit einer Metalldoppelgarage bebaut'), false);
  assert.equal(house('Mit einer Lagerhalle bebautes Grundstück'), false);
  assert.equal(house('Grundstück, mit Wohnhaus und Garage bebaut'), true);
  const card = (title) =>
    `<a href="/zwangsversteigerungen/x-99999-ort.1"><p class="truncate">${title}</p><p class="truncate">Ort</p><p class="font-bold">5.000 €</p></a>`;
  const titles = ['Tiefgaragenstellplatz', 'Grünland', 'Lagerhalle', 'Wohnung mit Stellplatz'];
  const rows = zvnowCards(titles.map(card).join(''), 'https://www.zvnow.de/');
  assert.deepEqual(
    rows.map((o) => o.land),
    [true, true, true, false],
  );
  const json = {
    meta: { total: 1 },
    links: {},
    data: [
      {
        id: 1,
        attributes: {
          title: 'Fläche',
          property_type: 'buy_site',
          offer_id: 'a',
          commercialization_type: 'SALE',
          price_on_application: true,
          city: 'Berlin',
          postcode: '10115',
          description_note: '',
        },
      },
    ],
  };
  const [bima] = bimaOffers(json, 'https://apis.bundesimmobilien.de/x');
  assert.equal(bima.price_kind, 'anfrage');
});

test('the account names what was left out, at most 20 per stage', () => {
  const books = account();
  const offers = Array.from({ length: 30 }, (_, i) => ({
    source: 'a',
    url: `u${i}`,
    title: 'Acker',
    price_eur: 1,
  }));
  const stats = { a: { read: 31, unique: 0, errors: 0 } };
  books.close(stats, { all: offers, merged: offers, offers: [], beside: [] });
  books.drop('a', 'art', { url: 'x', title: 'Haus' }, 'Art');
  assert.equal(stats.a.dropped.preis, 30);
  assert.equal(books.examples().preis.length, 20);
  assert.match(accountTable(stats), /verworfen\.json/);
});
