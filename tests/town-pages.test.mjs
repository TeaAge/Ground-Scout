import assert from 'node:assert/strict';
import test from 'node:test';
import { faultsOf } from '../src/market-scan.mjs';
import { SOURCES, townOffers, reader } from '../src/market-sources.mjs';
import {
  buildWords,
  deadlineOf,
  duties,
  parcelWords,
  readBlock,
  townFile,
  townFiles,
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

test('a file behind a link is no page; "?file=a.pdf" is a file, named by the line above', () => {
  assert.deepEqual(townPage('%PDF-1.7 <a', context).inline, []);
  assert.deepEqual(townPage('PK\u0003\u0004', context).follow, []);
  const page = townPage(
    `<html class="no-cookie-consent"><body><main>
    <p>Zwei Baugrundstücke laut Bebauungsplan Nr. 7</p>
    <p><a href="grundstuecke?file=files/2025/Dorfheide-3.pdf">Dorfheide-3.pdf (238,9 KiB)</a></p></main></body></html>`,
    context,
  );
  assert.equal(page.follow.length, 0);
  assert.deepEqual(
    page.listed.map((o) => o.title),
    ['Musterdorf: Zwei Baugrundstücke laut Bebauungsplan Nr. 7'],
  );
});

test('files of an offer page without figures are read, two at most', async () => {
  const link = (n) => `<a href="/dateien/Anzeige_${n}.pdf">Anzeige_${n}.pdf</a>`;
  const sub = `<main><h1>Baugrundstücke in Kleindorf</h1>${[1, 2, 3].map(link).join('')}</main>`;
  assert.equal(townFiles(sub, context).length, 2);
  assert.deepEqual(townFiles(sub.replace('Baugrundstücke', 'Bebautes Grundstück'), context), []);
  const fetcher = async (url) => ({
    text: url.endsWith('/liste')
      ? '<main><a href="/grundstueck-1">Baugrundstück 1</a></main>'
      : sub,
  });
  const towns = [{ town: 'Klein', state: 'br', url: 'https://klein.example.test/liste' }];
  const read = reader('gemeinde', { fetcher, pauseMs: 0 });
  const offers = await townOffers(read, { fetcher, pauseMs: 0, today: '2026-12-25', towns });
  assert.deepEqual(
    offers.map((o) => o.url),
    [1, 2].map((n) => `https://klein.example.test/dateien/Anzeige_${n}.pdf`),
  );
});

test('a price list in a file gives one offer per parcel', () => {
  const listed = { url: 'https://town.example.test/a.pdf', title: 'Musterdorf: Baugrundstücke' };
  const found = townFile(
    `Die Stadt verkauft Baugrundstücke. Der Verkaufspreis beträgt 60,00 EUR je Quadratmeter.
    Fläche in m² Kaufpreis gesamt
    Parzelle 1 1.011 60.660 EUR
    Parzelle 2 930 55.800 EUR`,
    listed,
    context,
  );
  assert.deepEqual(
    found.map((o) => [o.area_m2, o.price_eur, o.url.split('#')[1]]),
    [
      [1011, 60660, 'parzelle-1'],
      [930, 55800, 'parzelle-2'],
    ],
  );
});

test('size and price of different plots are not mixed', () => {
  const { inline } = townPage(
    `<main><h3>
    <span>Stadtteil Nordheim</span></h3><p>Bauplatzgröße 630 m²</p><p>Preise / qm auf Anfrage</p>
    <h3>
    <span>Stadtteil Südheim</span></h3><p>Bauplatzgröße 661 m² bis 810 m²</p><p>Preise / qm 50,00 €/m²</p></main>`,
    context,
  );
  assert.deepEqual(
    inline.map((o) => [o.area_m2, o.price_eur]),
    [
      [630, null],
      [661, 33050],
    ],
  );
  const one = readBlock(
    {
      title: 'Bauland',
      text: 'Bauplatzgröße 630 m², Preis auf Anfrage\nBauplatzgröße 700 m², 50 €/m²',
    },
    context,
  );
  assert.deepEqual([one.price_eur, one.price_kind, one.note], [null, 'anfrage', '']);
});

test('"für 42.200,- €", buildings, house headings and statutes', () => {
  const read = (title, text) => readBlock({ title, text }, context);
  assert.equal(read('Bauplatz', 'Das Grundstück wird für 42.200,- € verkauft.').price_eur, 42200);
  assert.equal(read('Bauplatz', '500 m². Gutachten für 900 € Gebühr.').price_eur, null);
  assert.equal(read('Gewerbefläche mit Bestandshallen', '900 m²'), null);
  assert.equal(read('Grundstück', 'Fläche 900 m² mit Bestandsgebäude.'), null);
  assert.equal(read('Einfamilienhaus Beispielweg 4', 'Grundstücksgröße 500 m²'), null);
  assert.equal(read('Flurstück 3', '16.06.2022\nEinfamilienhaus\nBeispielweg 4\n172 m²'), null);
  assert.equal(read('Satzung für Baugrundstücke', '500 m²'), null);
  assert.equal(read('Vergabekriterien Bauplätze', '500 m²'), null);
  const rows = [1, 2, 3, 4].map((n) => `<p>Flurstück: ${n} Größe: 200 m²</p>`);
  const table = townPage(
    `<main><p>Einfamilienhaus</p><p>Beispielweg 4</p>${rows.join('')}</main>`,
    context,
  );
  assert.equal(table.inline.length, 3);
});

test('words for a right to build in municipal tenders', () => {
  assert.equal(
    buildWords('Zwei Baugrundstücke zur Bebauung mit Häusern laut Bebauungsplan Nr. 7 „Am Hang“'),
    'Bauland im Bebauungsplan',
  );
  assert.equal(
    buildWords('Es liegt innerhalb der im Zusammenhang bebauten Ortslage gemäß § 34 BauGB.'),
    'Bauland, laut Text bebaubar',
  );
  assert.equal(buildWords('Es liegt nicht innerhalb der im Zusammenhang bebauten Ortslage.'), null);
  const fault = /unbebaut weiterverkaufen lohnt nicht/;
  const faults = (text) => faultsOf({ title: 'Bauplatz', text }).join(' ');
  assert.match(faults('Bauverpflichtung und Mehrerlösklausel'), fault);
  assert.doesNotMatch(faults('Keine Bauverpflichtung.'), fault);
});

test('a denied duty is no duty', () => {
  assert.deepEqual(
    duties('Eine Bauverpflichtung besteht nicht. Altlasten sind nicht bekannt.'),
    [],
  );
  assert.deepEqual(duties('Keine Bauverpflichtung, ohne Provision.'), []);
  assert.deepEqual(duties('Bauverpflichtung von drei Jahren, Altlastenverdacht'), [
    'Bauverpflichtung',
    'Altlast',
  ]);
});
