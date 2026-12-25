import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findGoods,
  GROUPS,
  goodsMarkdown,
  judgeGroup,
  judgeLot,
  marketPrices,
  town,
} from '../src/goods-resale.mjs';

const single = GROUPS.find((g) => g.id === 'single');
const card = (id, title, price) =>
  `<article data-adid="${id}" data-href="/s-anzeige/x/${id}"><h2>${title}</h2><p>${price}</p></article>`;
const adverts = [1, 2, 3, 4, 5]
  .map((i) => card(i, 'Humbaur Anhänger', `${1500 + i * 100} € VB`))
  .concat(card(9, 'Suche Humbaur', '1.000 €'), card(10, 'Humbaur zur Miete', '500 €'))
  .join('');
const awards = `<table><tr><td>1.001</td><td>01.12.2026</td><td>1-Achsanhänger Pritsche Humbaur</td><td>700,00 EUR</td></tr></table>`;
const lots = `<table><tr><td class="los_listrow"><span class="losrow_ausnr">2.002</span><a class="los-detaillink" href="/de/verkauf/suchen.htm?SHOW_AUS=2&amp;SHOW_LOS=2">1-Achsanhänger Pritsche Saris</a><span class="losrow_gebotstermin">05.01.2027, 13:00 h</span></td></tr></table>`;

test('adverts for wanted or rented things are no comparison', () => {
  assert.deepEqual(marketPrices(adverts, single), [1600, 1700, 1800, 1900, 2000]);
});

test('a group needs five adverts and a paid price, and a bid above the limit fails', () => {
  const sales = [{ gross_eur: 833 }];
  const few = judgeGroup(single, sales, [1700, 1800, 1900, 2000]);
  assert.equal(few.verdict, 'kein Vergleich');
  assert.equal(judgeGroup(single, [], [1, 2, 3, 4, 5]).verdict, 'kein Vergleich');
  const row = judgeGroup(single, sales, [1600, 1700, 1800, 1900, 2000]);
  // 1800 x 0.85 - 300 - 8 h x 25
  assert.equal(row.max_eur, 1030);
  assert.equal(row.verdict, 'lohnt eventuell');
  assert.equal(judgeLot({ current_eur: 1100 }, row), 'lohnt nicht');
  assert.equal(judgeLot({ current_eur: null }, row), 'lohnt eventuell');
  const dear = judgeGroup(single, [{ gross_eur: 1500 }], [1600, 1700, 1800, 1900, 2000]);
  assert.equal(dear.verdict, 'lohnt nicht');
});

test('a run matches open lots, and a host that refuses is asked only once', async () => {
  const seen = [];
  const fetchImpl = async (url) => {
    seen.push(url);
    if (url.includes('zoll-auktion')) throw new Error('Zugriffssperre (HTTP 429)');
    if (url.includes('zuschlagspreise')) return { status: 200, text: awards };
    if (url.includes('MATGRUPPE=1070')) return { status: 200, text: lots };
    if (url.includes('MATGRUPPE')) return { status: 200, text: '0 Treffer' };
    return { status: 200, text: adverts };
  };
  const found = await findGoods({ fetchImpl, pause_ms: 0, now: '2026-12-25T00:00:00Z' });
  assert.equal(seen.filter((u) => u.includes('zoll-auktion')).length, 1);
  assert.equal(found.lots.length, 1);
  assert.equal(found.lots[0].verdict, 'lohnt eventuell');
  const report = goodsMarkdown(found);
  assert.match(report, /lohnt eventuell bis 1\.030 € \(Gebot netto 866 €\)/);
  assert.match(report, /\(wenige\)/);
});

test('contact persons and phone numbers are cut from pickup places', () => {
  assert.equal(
    town('Amt MusterWeg 1208523 PlauenKontaktperson:Tel.: 03741 1234-5 Herr Muster'),
    '08523 Plauen',
  );
  assert.equal(town('67433 Neustadt a. d. Weinstraße'), '67433 Neustadt a. d. Weinstraße');
  assert.equal(town('ohne Ort'), '–');
});
