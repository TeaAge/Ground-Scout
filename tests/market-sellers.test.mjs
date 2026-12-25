import assert from 'node:assert/strict';
import test from 'node:test';
import { statedParcels } from '../src/auction-parcels.mjs';
import { feeOf } from '../src/commission.mjs';
import { auctionLike } from '../src/market-scan.mjs';
import {
  DETAILS,
  SOURCES,
  dbDetail,
  dbList,
  iadDetail,
  iadList,
  legDetail,
  legList,
  reader,
} from '../src/market-sources.mjs';

const AT = 'https://example.test/';

const iadCard = (slug, type, title, price) =>
  `<div class="inx-property-list-item">
    <div class="inx-property-list-item__title"><a href="${AT}${slug}/?back=1">${title}</a></div>
    <div class="inx-property-list-item__property-type">${type}</div>
    <div class="inx-property-list-item__location">Musterdorf</div>
    <div><i title="Grundstücksfläche"></i> 1.015&#160;m²</div>
    <a class="inx-property-list-item__property-price">${price}</a></div>`;
const IAD_LIST =
  iadCard('platz', 'Grundstück (Wohnbebauung)', 'Nachauktion - Baugrundstück', '19.000&#160;€') +
  iadCard('hof', 'Einfamilienhaus', 'Kleine Hofanlage', '25.000&#160;€') +
  iadCard('wiese', 'Grundstück', 'Wiese am Dorf', 'auf Anfrage');
const IAD_PAGE = `<div class="inx-single-property__main-content">
  <div class="inx-single-property__head-location">09353 Musterdorf</div>
  <div class="inx-single-property__head-primary-price">19.000 €</div>
  <p>Lage im Innenbereich gemäß § 34 BauGB.</p><p>Der Bodenrichtwert liegt bei ca. 66 EUR/m².</p>
  <p>Katasterangaben: Gemarkung Musterdorf, Flurstück 83/2</p><p>Grundstücksgröße: ca. 1.015 m²</p>
  <h3>Sonstiges</h3><p>Bei denkmalgeschützten Objekten und Mietverträgen gilt, verpachtet.</p></div>`;

test('IAD: land only, minimum bid with the premium of an auction', () => {
  const dropped = [];
  const rows = iadList(IAD_LIST, AT, (stage) => dropped.push(stage));
  assert.deepEqual(
    rows.map((o) => [o.url, o.price_eur, o.price_kind, o.area_m2]),
    [
      [`${AT}platz/`, 19000, 'mindest', 1015],
      [`${AT}wiese/`, null, 'anfrage', 1015],
    ],
  );
  assert.deepEqual(dropped, ['haus']);
  const lot = iadDetail(IAD_PAGE, rows[0]);
  assert.deepEqual([lot.postcode, lot.state], ['09353', 'sn']);
  assert.match(lot.note, /Nachauktion.*17,85 %/);
  assert.match(lot.text, /Bodenrichtwert laut Anbieter 66 €\/m².*§ 34/);
  assert.doesNotMatch(lot.text, /verpachtet/);
  assert.equal(statedParcels(lot)[0].number, '83/2');
  assert.equal(statedParcels(lot)[0].district, 'Musterdorf');
  assert.equal(auctionLike(lot), true);
  assert.equal(feeOf(lot), null);
  assert.throws(() => iadList('<p></p>', AT), /nicht erkannt/);
});

const dbCard = (id, badges, price) =>
  `<article class="m-teaser-estate"><h3>Grundstück ${id}</h3><ul>${badges
    .map((b) => `<li class="m-teaser-estate__badge">${b}</li>`)
    .join('')}</ul><dl>
    <div class="m-teaser-estate__fact"><dt>Bundesland:</dt><dd>Thüringen</dd></div>
    <div class="m-teaser-estate__fact"><dt>Stadt:</dt><dd>99734 Musterstadt, DEU</dd></div>
    ${price && `<div class="m-teaser-estate__fact"><dt>Kaufpreis:</dt><dd>${price}</dd></div>`}
    </dl><a href="/angebot-${id}?contentId=1">Details</a></article>`;
const DB_LIST =
  dbCard(11, ['Kauf', 'Grundstück'], '29.000 €') +
  dbCard(12, ['Miete', 'Grundstück'], '1.400 €') +
  dbCard(13, ['Kauf', 'Haus'], '9.000 €') +
  dbCard(14, ['Kauf', 'Grundstück'], '');
const row = (k, v) => `<tr><td>${k}</td><td>${v}</td></tr>`;
const DB_PAGE = `<html><body><main><table>${row('Objektart', 'Grundstück')}${row('PLZ', '99734')}${row('Ort', 'Musterstadt')}
  ${row('Bundesland', 'Thüringen')}${row('Kaufpreis', '29.000,00 €')}${row('Grundstücksfläche', '21.523 m²')}
  ${row('Ausschreibungsende', '19.11.2026')}</table><p>Teilweise verpachtet, HQ häufig.</p>
  <p>Mindestgebot (Auktionslimit) € 29.000</p><p>RECHTLICHER HINWEIS: Biotop</p></main></body></html>`;

test('DB Immobilien: purchases of land only; deadline and auction from the offer page', () => {
  const dropped = [];
  const rows = dbList(DB_LIST, AT, (stage, o) => dropped.push([stage, o.title]));
  assert.deepEqual(
    rows.map((o) => [o.price_eur, o.price_kind, o.state]),
    [
      [29000, 'fest', 'th'],
      [null, 'anfrage', 'th'],
    ],
  );
  assert.deepEqual(dropped, [
    ['art', 'Grundstück 12'],
    ['haus', 'Grundstück 13'],
  ]);
  const lot = dbDetail(DB_PAGE, rows[0]);
  assert.deepEqual(
    [lot.price_kind, lot.auction, lot.area_m2, lot.deadline, lot.postcode],
    ['mindest', true, 21523, '2026-11-19', '99734'],
  );
  assert.equal(lot.text, 'Hochwassergefahr genannt, verpachtet');
  assert.throws(() => dbList('<p></p>', AT), /nicht erkannt/);
});

const legCard = (slug, title, category, size, price) =>
  `<div class="uk-card-body"><div class="uk-h4"><a href="/kaufen/${slug}/">${title}</a></div>
    <div class="uk-grid"><div class="uk-width-expand">Gera-Musterberg (Stadt Gera)</div></div>
    <div class="uk-grid"><div class="uk-width-expand">${category}</div></div>
    <div>Nutzfläche: ${size}</div><div>Preis: ${price}</div></div>`;
const LEG_LIST =
  legCard('berg', 'Am Berg', 'Sonstige', 'auf Anfrage', '25.000 €') +
  legCard('haus', 'Saniertes Wohnhaus', 'Wohnen', '365 m²', '30.000 €') +
  legCard('park', 'Gewerbegebiet', 'Gewerbe', '653 - 15.500 m²', 'Bietverfahren.') +
  legCard('eck', 'Grundstück am Eck', 'Gewerbe', '3.578 m²', 'Bietverfahren.');
const LEG_PAGE = `<main class="immo-show"><h1>Am Berg <span>zuletzt geändert am: 09.04.2021</span></h1>
  <ul><li>Ort: 7552 Gera-Musterberg</li><li>Flurstück: Gemarkung Musterberg, Flur 1, Flurstücke 268/13</li>
  <li>Grundstücksfläche: 3.843 m²</li><li>Preis: 25.000 €</li></ul>
  <p>Verpachtet, kein Fahrrecht.</p><div id="ap-container">Ansprechpartner: Frau Muster, Biotop</div></main>`;

test('LEG Thüringen: unbuilt land, padded postcode, old page noted', () => {
  const dropped = [];
  const rows = legList(LEG_LIST, AT, (stage) => dropped.push(stage));
  assert.deepEqual(
    rows.map((o) => [o.price_eur, o.price_kind, o.area_m2]),
    [
      [25000, 'fest', null],
      [null, 'anfrage', 3578],
    ],
  );
  assert.deepEqual(dropped, ['haus', 'art']);
  const lot = legDetail(LEG_PAGE, rows[0], '2026-12-25');
  assert.deepEqual([lot.postcode, lot.area_m2, lot.state], ['07552', 3843, 'th']);
  assert.match(lot.note, /09\.04\.2021/);
  assert.match(lot.text, /verpachtet, kein Fahrrecht/);
  assert.doesNotMatch(lot.text, /Biotop/);
  assert.deepEqual(
    statedParcels(lot).map((p) => [p.district, p.section, p.number]),
    [['Musterberg', '1', '268/13']],
  );
});

test('the new readers respect robots.txt and cap the offer pages', async () => {
  const many = Array.from({ length: 14 }, (_, i) =>
    iadCard(`p${i}`, 'Grundstück', 'Acker', '5.000 €'),
  ).join('');
  const asked = [];
  const fetcher = async (url, options) => {
    asked.push(options.robots_policy);
    return { text: url.endsWith('auktionsobjekte/') ? many : IAD_PAGE };
  };
  const read = reader('iad', { fetcher, pauseMs: 0 });
  assert.equal((await SOURCES.iad(read)).length, 14);
  assert.equal(asked.length, 1 + DETAILS.max);
  assert.ok(asked.every((policy) => policy === 'respect'));
  assert.match(read.errors[0].error, /12 Detailseiten/);
});
