import assert from 'node:assert/strict';
import test from 'node:test';
import { findParking, parkingTerms } from '../src/parking-finder.mjs';
import { findTenders, tendersMarkdown } from '../src/state-tenders.mjs';
import { townPage } from '../src/town-pages.mjs';
import {
  offer,
  otherIsLand,
  reader,
  sparkasseDetail,
  sparkasseOffers,
  zvnowCards,
} from '../src/market-sources.mjs';

const estate = (id, group, title, price, facts = [], sub = 135) => ({
  id,
  title,
  subtitle: '12345 Musterdorf',
  estateTypeGroupingId: group,
  estateSubTypeId: sub,
  priceData: price,
  mainFacts: facts,
});

test('Sparkasse: figures with a comma, and parking and land in the house group', () => {
  const dropped = [];
  const rows = sparkasseOffers(
    {
      estates: [
        estate('a', 397, 'Baugrundstücke', { value: '24.776,64 €', numeric: 2477664 }, [
          { name: 'propertySpace', value: '1.012,5 m²', numeric: 10125 },
        ]),
        estate('b', 396, 'Ein Duplexstellplatz in Dresden', { value: '7.900 €', numeric: 7900 }),
        estate('c', 396, 'Einzelgarage in Chemnitz', { numeric: 16400 }),
        estate('d', 396, 'Waldareal in gewachsener Kulisse', { value: '12.400 €' }),
        estate('e', 396, 'Haus mit Garage', { value: '20.000 €' }),
        estate('f', 396, 'Kleines Paradies mit Wiese', { value: '19.000 €' }, [
          { name: 'livingSpace', value: '40 m²', numeric: 40 },
        ]),
      ],
    },
    (stage, o) => dropped.push([stage, o.title]),
  );
  assert.deepEqual(
    rows.map((o) => [o.price_eur, o.title.split(':')[0]]),
    [
      [24776.64, 'Baugrundstücke'],
      [7900, 'Ein Duplexstellplatz in Dresden'],
      [16400, 'Einzelgarage in Chemnitz'],
      [12400, 'Waldareal in gewachsener Kulisse'],
    ],
  );
  assert.equal(rows[0].area_m2, 1012.5);
  assert.deepEqual(dropped, [
    ['haus', 'Haus mit Garage'],
    ['haus', 'Kleines Paradies mit Wiese'],
  ]);
});

test('Sparkasse exposé: rent and commission keep their comma', () => {
  const item = (name, value, numeric) => ({ name, label: name, value, numeric });
  const estateData = {
    frontendItems: [
      {
        contents: [
          {
            type: 'attributeTable',
            data: [item('rentCold', '42,50 €', 4250), item('salesCommission', '3,57 %', 357)],
          },
        ],
      },
    ],
  };
  const { text } = sparkasseDetail(
    `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: { pageProps: { estate: estateData } },
    })}</script>`,
  );
  assert.match(text, /Miete: 42,5 € monatlich/);
  assert.match(text, /Käuferprovision: 3,57 %/);
});

test('town table: the line below says price and sold', () => {
  const plot = (n, note = '') =>
    `<p>Flurstück 104/${n}, Musterweg ${n}, Größe 800 m²</p><p>Verkehrswert: 20.100,20- EUR ${note}</p>`;
  const { inline } = townPage(
    `<main>${plot(1, '| VERKAUFT')}${plot(2)}${plot(3, '| reserviert')}</main>`,
    { town: 'Musterstadt', state: 'th', url: 'https://example.org/a', today: '2026-01-01' },
  );
  assert.deepEqual(
    inline.map((o) => [o.price_eur, o.area_m2]),
    [[20100.2, 800]],
  );
});

test('town page: a file about a district the text already describes is left out', () => {
  const file = (district) =>
    `<a href="/${district}.pdf">Unbebautes Grundstück, Gemarkung ${district}</a>`;
  const found = townPage(
    `<main>${file('Nordheim')}${file('Südheim')}<h2>Grundstück im Ortsteil Nordheim</h2><p>Grundstücksgröße 900 m²</p></main>`,
    { town: 'Musterstadt', state: 'th', url: 'https://example.org/a', today: '2026-01-01' },
  );
  assert.equal(found.inline.length, 1);
  assert.equal(found.listed.length, 1);
  assert.match(found.listed[0].title, /Südheim/);
});

test('numbered pages: one repeated page does not end a list, two do', async () => {
  const pages = [['a', 'b'], ['a', 'b'], ['c'], ['c'], [], ['d']];
  let asked = 0;
  const read = reader('x', {
    pauseMs: 0,
    fetcher: async (url) => ({ text: JSON.stringify(pages[asked++]) ?? '[]', url }),
  });
  const rows = await read.paged(
    (n) => `https://example.org/${n}`,
    (text) => JSON.parse(text).map((url) => ({ url })),
    8,
    0,
    null,
    2,
  );
  assert.deepEqual(
    rows.map((r) => r.url),
    ['a', 'b', 'c'],
  );
  assert.equal(asked, 5);
});

test('zvnow: barns without a house are land, "Sonstiges" only with a word for it', () => {
  const card = (title) =>
    `<a href="/zwangsversteigerungen/x-12345-y-${title.length}"><p class="font-bold">5.000 €</p><p class="truncate">${title}</p><p class="truncate">Dorf</p></a>`;
  const rows = zvnowCards(
    ['Scheune', 'Stallgebäude', 'Wohnhaus mit Stall', 'Sonstiges', 'Einfamilienhaus']
      .map(card)
      .join(''),
    'https://www.zvnow.de/',
  );
  assert.deepEqual(
    rows.map((r) => r.land),
    [true, true, false, true, false],
  );
  assert.equal(rows[3].other, true);
  assert.equal(otherIsLand('Lagerfläche'), true);
  assert.equal(otherIsLand(''), false);
  assert.equal(otherIsLand('Wohnhaus mit Garage'), false);
});

test('BVVG: a refused second page keeps the last state and says so', async () => {
  const asked = [];
  const found = await findTenders({
    pauseMs: 0,
    today: '2026-01-10',
    earlier: {
      at: '2026-01-01',
      tenders: [
        { url: 'https://www.bvvg.de/objekte/alt/', title: 'Alt', area_m2: 5000, warnings: [] },
        { url: 'https://www.bvvg.de/objekte/vorbei/', title: 'Weg', ends: '02.01.2026' },
      ],
    },
    fetcher: async (url) => {
      asked.push(url);
      if (/page\/2/.test(url)) throw new Error('HTTP 403');
      return { text: '<a href="https://www.bvvg.de/objekte/page/3/">3</a>' };
    },
  });
  assert.equal(asked.length, 2);
  assert.equal(found.stale, 1);
  assert.equal(found.tenders[0].stale_since, '2026-01-01');
  const report = tendersMarkdown(found);
  assert.match(report, /\*\*Ausfall:\*\*/);
  assert.match(report, /alter Stand 2026-01-01/);
  assert.doesNotMatch(report, /0 offene Ausschreibungen/);
});

test('parking: savings bank offers are judged alike and not counted twice', async () => {
  const space = (url, location, price) =>
    offer({
      source: 'sparkasse',
      url: `https://immobilien.sparkasse.de/expose/${url}.html`,
      title: 'Tiefgaragenstellplatz',
      text: 'Miete: 80 € monatlich. Hausgeld: 15 €.',
      location,
      price_eur: price,
    });
  const reader = async (urls) => ({
    pages: urls.map((url) => ({ url, value: [] })),
    errors: [],
  });
  const found = await findParking({
    reader,
    today: '2026-01-10',
    sparkasse: async () => ({ offers: [space('a', '12345 Musterdorf', 6000)], errors: [] }),
  });
  assert.equal(found.sparkasse, 1);
  assert.equal(found.offers[0].rent_eur_month, 80);
  assert.equal(found.offers[0].fee_eur_month, 15);
  const down = await findParking({
    reader,
    today: '2026-01-11',
    earlier: found,
    sparkasse: async () => ({ offers: [], errors: [{ url: 'x', error: 'HTTP 403' }] }),
  });
  assert.equal(down.offers[0].stale_since, '2026-01-10');
});

test('parking: with a count field the figures are totals', () => {
  const text =
    'Anzahl der Stellplätze: 2. Mieteinnahmen pro Jahr: 1.320 €. Jeder Stellplatz ist breit.';
  assert.equal(parkingTerms({ title: '2 Stellplätze', text }).rent_eur_month, 110);
});

test('parking: yearly figures of dealer pages with "ca." and "p. a."', () => {
  for (const [text, rent, fee] of [
    [
      'Mieteinnahmen brutto p. a.: ca. 1.140 €Rendite 6 %Bewirtschaftungskosten p. a.: ca. 240 €',
      95,
      20,
    ],
    ['Mieteinnahmen brutto jährlich ca. 948 €Brutto-Rendite', 79, null],
    ['Mieteinnahmen pro Jahr: 708 €Nebenkosten ca. pro Jahr: 60 €', 59, 5],
  ]) {
    const got = parkingTerms({ title: 'Garage', text });
    assert.deepEqual([got.rent_eur_month, got.fee_eur_month], [rent, fee], text);
  }
});
