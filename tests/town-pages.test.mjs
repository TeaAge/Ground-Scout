import assert from 'node:assert/strict';
import test from 'node:test';
import { SOURCES, townOffers, reader } from '../src/market-sources.mjs';
import {
  buildWords,
  deadlineOf,
  parcelWords,
  readBlock,
  townFile,
  townPage,
} from '../src/town-pages.mjs';
import towns from '../src/town-offers.json' with { type: 'json' };

const AT = 'https://town.example.test/angebote';
const context = { town: 'Musterdorf', state: 'sn', url: AT, today: '2026-12-25' };

test('running text: minimum bid split by tags, rate times size, duties, no telephone', () => {
  const { inline } = townPage(
    `<main><h2>Grundstück Musterweg</h2><p>Grundstücksgröße&#160;&#160; 431 m²</p>
    <p>Mindestgebot&#160;&#160;<span>1</span><span>5.000,- Euro</span></p><p>Telefon 03447 / 123456</p>
    <h2>Baugrundstück Dorfstraße</h2><p>Größe: 1.000 m²</p><p>Verkaufspreis: mind. 16,00 €/m²</p>
    <p>Bebauungsverpflichtung innerhalb von 5 Jahren. Angebotsfrist: 31. März 2027</p></main>`,
    context,
  );
  assert.deepEqual(
    inline.map((o) => [o.price_eur, o.price_kind, o.area_m2, o.deadline]),
    [
      [15000, 'mindest', 431, null],
      [16000, 'mindest', 1000, '2027-03-31'],
    ],
  );
  assert.match(inline[1].note, /Bauverpflichtung/);
  assert.doesNotMatch(JSON.stringify(inline), /123456/);
});

test('expired, sold and built offers are left out; no price means "anfrage"', () => {
  const read = (title, text) => readBlock({ title, text }, context);
  assert.equal(read('Baugrundstück A', '500 m², Angebote bis zum 23.12.2026'), null);
  assert.equal(read('Baugrundstück B (verkauft)', '500 m²'), null);
  assert.equal(read('Grundstück mit Wohnhaus', '500 m²'), null);
  assert.equal(read('Stellenausschreibung Bauhof', 'Grundstück 500 m²'), null);
  assert.equal(read('Wiese am Bach', 'Größe 700 m²').price_kind, 'anfrage');
  assert.equal(deadlineOf('Frist: ohne Frist, bis zum 01.01.2026', '2026-12-25').expired, false);
});

test('overview page: links and files, relative to the base address', () => {
  const page = townPage(
    `<base href="https://town.example.test/"><main><a href="angebote/grundstueck-1">Grundstück 1</a>
    <a href="files/a.pdf">Unbebautes Grundstück Feldweg (PDF, 1 MB)</a>
    <a href="files/b.pdf">Lageplan Grundstück</a></main>`,
    context,
  );
  assert.equal(page.follow[0][0], 'https://town.example.test/angebote/grundstueck-1');
  assert.deepEqual(
    page.listed.map((o) => [o.price_kind, o.title]),
    [['anfrage', 'Musterdorf: Unbebautes Grundstück Feldweg']],
  );
});

test('each town is read on its own: a refusal ends only that town', async () => {
  const fetcher = async (url, options) => {
    assert.equal(options.robots_policy, 'respect');
    if (url.includes('closed')) throw new Error('HTTP 403');
    return { text: '<main><h2>Bauplatz</h2><p>600 m², Kaufpreis 9.000 €</p></main>' };
  };
  const read = reader('gemeinde', { fetcher, pauseMs: 0 });
  const offers = await townOffers(read, {
    fetcher,
    pauseMs: 0,
    today: '2026-12-25',
    towns: [
      { town: 'Zu', state: 'sn', url: 'https://closed.example.test/' },
      { town: 'Offen', state: 'sn', url: 'https://open.example.test/' },
    ],
  });
  assert.deepEqual(
    offers.map((o) => [o.price_eur, o.source]),
    [[9000, 'gemeinde']],
  );
  assert.equal(read.errors.length, 1);
  assert.ok(towns.length >= 30 && towns.every((t) => t.url.startsWith('https://')));
  assert.equal(typeof SOURCES.gemeinde, 'function');
});

test('the file behind an offer gives price, size and parcel', () => {
  const listed = {
    source: 'gemeinde',
    url: 'https://town.example.test/a.pdf',
    title: 'Musterdorf: Unbebautes Grundstück Feldweg',
    price_eur: null,
    price_kind: 'anfrage',
    area_m2: null,
  };
  const said = (more) =>
    `Die Stadt verkauft ein unbebautes Grundstück am Feldweg in ruhiger Lage am Ortsrand.
    Grundstücksgröße 2.020 m²\nMindestgebot 21.820,00 €\n${more}`;
  const place = 'auf dem Flurstück 261 der Gemarkung Altdorf der Flur 2 gelegen';
  const found = townFile(said(place), listed, context);
  assert.deepEqual(
    [found.price_eur, found.price_kind, found.area_m2, found.url],
    [21820, 'mindest', 2020, listed.url],
  );
  assert.match(found.text, /Gemarkung Altdorf, Flur 2, Flurstück 261/);
  // A passed date ends the offer, a scan leaves the listed entry.
  assert.equal(townFile(said('Angebotsfrist bis zum 01.02.2020'), listed, context), null);
  assert.match(townFile('', listed, context).note, /Scan/);
  assert.match(townFile(said('Teilfläche'), listed, context).note, /Vermessung/);
});

test('parcels are named only where the district is certain', () => {
  assert.equal(
    parcelWords('Gemarkung: Altdorf Flur: 1 Flurstück: 80/2'),
    'Gemarkung Altdorf, Flur 1, Flurstück 80/2',
  );
  assert.equal(parcelWords('Flurstück 1 Gemarkung Altdorf, Flurstück 2 Gemarkung Neudorf'), null);
  assert.equal(parcelWords('Gemarkung Altdorf'), null);
});

test('a right to build is taken over only where the text grants it', () => {
  assert.match(
    buildWords(
      'Die Fläche liegt im Geltungsbereich des rechtswirksamen Bebauungsplanes „Nord“. Ende',
    ),
    /Bebauungsplan/,
  );
  assert.match(buildWords('Es ist nach § 34 Baugesetzbuch bebaubar.'), /bebaubar/);
  assert.equal(
    buildWords(
      'Das Grundstück liegt nicht im Geltungsbereich eines rechtskräftigen Bebauungsplanes.',
    ),
    null,
  );
  assert.equal(buildWords('Lage außerhalb des Geltungsbereichs eines Bebauungsplanes.'), null);
});

test('side costs and the zone value are no price', () => {
  const read = (text) => readBlock({ title: 'Baugrundstück Feldweg', text }, context);
  const plot = read(
    'Grundstücksgröße: 740 m²\nMindestgebot: Der Bodenrichtwert beträgt derzeit 100,00 EURO/m². Zum Kaufpreis sind die Vermessungskosten in Höhe von ca. 4.500 € zu tragen.',
  );
  assert.equal(plot.price_eur, null);
  assert.match(plot.note, /Bodenrichtwert laut Seite 100 €\/m²/);
  assert.equal(read('Größe: 500 m²\nMindestgebot: 9.000 €').price_eur, 9000);
});

test('a long town list is read over its pages, without session numbers', async () => {
  const session = '4efd1990842070e09dc0c55d2e547a34';
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    if (url.includes('grundstueck-'))
      return { text: '<main><h2>Lage</h2><p>Größe 500 m², Kaufpreis 9.000 €</p></main>' };
    const n = url.includes('p=2') ? 2 : 1;
    return {
      text: `<main><a href="/grundstueck-${n}.php?s=${session}">Baugrundstück ${n}</a></main>`,
    };
  };
  const towns = [
    { town: 'Viel', state: 'sn', url: 'https://viel.example.test/liste', pages: ['?p=2'] },
  ];
  const read = reader('gemeinde', { fetcher, pauseMs: 0 });
  const offers = await townOffers(read, { fetcher, pauseMs: 0, today: '2026-12-25', towns });
  assert.deepEqual(
    offers.map((o) => [o.title, o.price_eur]),
    [
      ['Viel: Baugrundstück 1', 9000],
      ['Viel: Baugrundstück 2', 9000],
    ],
  );
  assert.ok(asked.every((url) => !url.includes(session)));
});
