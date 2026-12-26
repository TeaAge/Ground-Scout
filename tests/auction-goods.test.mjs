import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessSeries,
  findGoods,
  goodsMarkdown,
  highestBid,
  lotCondition,
  lotText,
  offersOf,
  remember,
  SERIES,
  seriesOf,
  unknownSeries,
} from '../src/auction-goods.mjs';
import { vebegGroupURL } from '../src/vebeg-adapter.mjs';

const fm2 = SERIES.find((s) => s.id === 'fm2-zeppelin');
const KABINE = 'Leichtmetall-Kabine in Sandwich-Bauweise Zeppelin-Metallwerke';
const GROSS =
  'Außen-/Innenmaße (L x B x H) 4.250/4.110 x 2.200/1.910 x 2.075/1.910 mm; mit Hecktür.';
const KLEIN = 'Außen-/Innenmaße (L x B x H) 2.900/2.760 x 2.050/1.910 mm, mit Hecktür';
const ad = (title, price_eur, location) => ({ id: title + location, title, price_eur, location });

test('Serien: gleiche Bezeichnung, andere Größe ist eine andere Serie', () => {
  assert.equal(seriesOf(KABINE, GROSS), 'fm2-zeppelin');
  assert.equal(seriesOf(KABINE, KLEIN), 'fm1-zeppelin');
  assert.equal(seriesOf(KABINE, ''), null);
  assert.equal(seriesOf('Säulenbohrmaschine Alzmetall AB3/ESV'), 'alzmetall-ab3');
  assert.equal(seriesOf('Stromaggregat Pramac P9000'), null);
});

test('Zustand: genannte Schäden zählen, der Rest gilt nur als nicht bemängelt', () => {
  assert.equal(lotCondition('Motorbremse defekt'), 'defekt');
  assert.equal(lotCondition('macht Geräusche'), 'mangel');
  assert.equal(lotCondition(GROSS), 'gut');
});

test('Lostext: ohne Fahrgestellnummer, Kennzeichen und Ansprechpartner', () => {
  const t = lotText(
    `<html><body>Menü ${KABINE} <h1>${KABINE}</h1> ${GROSS} Daten Fahrgestellnummer: D0235-4 Farbe: grün Bemerkungen Tel. 0123</body></html>`,
    KABINE,
  );
  assert.match(t, /4\.250/);
  assert.doesNotMatch(t, /D0235|0123/);
});

test('Vergleichsanzeigen: nur derselbe Typ, je Ort eine', () => {
  const o = offersOf(fm2, [
    ad('Zeppelin FM2 Shelter', 7000, 'A'),
    ad('ZEPPELIN FM2 Kabine', 6500, 'A'),
    ad('FM2 Shelter Zeppelin umgebaut', 10500, 'B'),
    ad('Dornier FM2 Shelter', 3700, 'C'),
    ad('Zeppelin FM1 Shelter', 2400, 'D'),
  ]);
  assert.deepEqual(
    o.map((x) => x.price_eur),
    [6500],
  );
});

test('Höchstgebot: kein Verlust im schlechten Fall, Mängel senken es', () => {
  const good = highestBid([6500, 6500, 7000, 7000], fm2);
  const worn = highestBid([6500, 6500, 7000, 7000], fm2, 'mangel');
  assert.ok(good.bad_gain_eur >= 0 && good.bad_gain_eur < 20);
  assert.ok(good.gain_eur > 0 && worn.max_net_eur < good.max_net_eur);
});

test('Urteil: erst mit genügend Anzeigen, Zuschlägen und Gewinnchance', () => {
  const cards = [6500, 6600, 7000, 7000].map((p, i) => ad('Zeppelin FM2 Kabine', p, `O${i}`));
  const award = (n, net_eur, text = GROSS) => ({
    lot_number: `1.${n}`,
    awarded_date: `2026-12-0${n}`,
    description: KABINE,
    net_eur,
    text,
  });
  const lots = [{ lot_number: '2.1', title: KABINE, text: GROSS }];
  const run = (awards, c = cards) => assessSeries(fm2, { cards: c, awards, lots });
  assert.equal(
    run([award(1, 2000), award(2, 3500), award(3, 3600)]).lots[0].verdict,
    'nur bis Höchstgebot',
  );
  assert.equal(run([award(1, 3400), award(2, 3500), award(3, 3600)]).lots[0].verdict, 'abgelehnt');
  assert.equal(run([award(1, 2000)]).verdict, 'nicht prüfbar');
  assert.equal(run([award(1, 2000), award(2, 2000), award(3, 2000)], []).verdict, 'nicht prüfbar');
  assert.equal(
    run([award(1, 100, KLEIN), award(2, 100, KLEIN), award(3, 100, KLEIN)]).paid.length,
    0,
  );
});

test('Gedächtnis: alte Zuschläge bleiben, verschwundene Anzeigen bekommen ein Datum', () => {
  const first = remember(null, {
    awards: [{ lot_number: 'a', net_eur: 1 }],
    cards: [{ id: '1', title: 'x' }],
    today: '2026-12-01',
  });
  const next = remember(first, {
    awards: [{ lot_number: 'b', net_eur: 2 }],
    cards: [{ id: '2', title: 'y' }],
    today: '2026-12-20',
  });
  assert.equal(next.awards.length, 2);
  assert.equal(next.ads['1'].gone, '2026-12-20');
  assert.equal(next.ads['2'].gone, null);
});

test('Häufige Lose ohne Vergleich werden als Hinweis genannt', () => {
  const many = Array.from({ length: 5 }, () => ({
    description: 'Stromaggregat Kirsch BD 6,5',
    net_eur: 2300,
  }));
  assert.deepEqual(unknownSeries(many), [
    { name: 'Stromaggregat Kirsch BD 6,5', lots: 5, median_net_eur: 2300 },
  ]);
  assert.deepEqual(unknownSeries(many.slice(1)), []);
});

test('Serienlauf ohne Internet: ganze Losliste, Bericht mit Los und Frist', async () => {
  assert.match(vebegGroupURL(1280, { all: true }), /SUCH_NOPAGINATION=1/);
  assert.doesNotMatch(vebegGroupURL(1280), /NOPAGINATION/);
  const awards = [2000, 3500, 3600]
    .map(
      (p, i) =>
        `<tr><td>1000.00${i}</td><td>0${i + 1}.12.2026</td><td>${KABINE}</td><td>${p},00 EUR</td></tr>`,
    )
    .join('');
  const ads = [6500, 6600, 7000, 7000]
    .map(
      (p, i) =>
        `<article data-adid="360000000${i}" data-href="/s-anzeige/x/${i}"><h2>Zeppelin FM2 Kabine</h2><p>${p} €</p><span>1000${i} Ort${i}</span></article>`,
    )
    .join('');
  const row = `<table><tr class="los_listrow"><td class="losrow_ausnr">2702270.016</td><td><a class="los-detaillink" href="/de/verkauf/suchen.htm?SHOW_AUS=2702270&SHOW_LOS=16">${KABINE}</a></td><td class="losrow_gebotstermin">12.01.2099</td></tr></table>`;
  const fetcher = async (url) => ({
    text: /zuschlagspreise/.test(url)
      ? `<table>${awards}</table>`
      : /SHOW_AUS/.test(url)
        ? `<html><body>${KABINE} ${GROSS} Bemerkungen</body></html>`
        : /MATGRUPPE=1280/.test(url)
          ? row
          : /vebeg/.test(url)
            ? 'keine Lose'
            : ads,
  });
  const r = await findGoods({ fetcher, pauseMs: 0 });
  assert.deepEqual(r.errors, []);
  assert.match(goodsMarkdown(r), /TREFFER: 1 offene Lose[\s\S]*SHOW_AUS=2702270&SHOW_LOS=16/);
  assert.equal(r.memory.awards.length, 3);
  const small = await findGoods({ fetcher, pauseMs: 0, budget_eur: 100 });
  assert.match(goodsMarkdown(small), /KEINE TREFFER/);
  // Without adverts the awards are still collected, and no known advert counts as gone.
  const bare = await findGoods({
    memory: r.memory,
    fetcher: async (url) => {
      if (/kleinanzeigen/.test(url)) throw new Error('ausgeschaltet');
      return fetcher(url);
    },
    pauseMs: 0,
  });
  assert.match(goodsMarkdown(bare), /Keine Anzeigen gelesen/);
  assert.equal(bare.memory.awards.length, 3);
  assert.ok(Object.values(bare.memory.ads).every((a) => a.gone === null));
});
