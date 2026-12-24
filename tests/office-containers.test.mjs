import test from 'node:test';
import assert from 'node:assert/strict';
import {
  containersMarkdown,
  findContainers,
  highestPrice,
  judgeOffer,
  marketPrices,
  unitCount,
  unitPrice,
} from '../src/office-containers.mjs';

const card = (title, price_eur, location, extra = {}) => ({
  id: String(Math.abs([...(title + location)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) | 0, 7))),
  title,
  text: title,
  price_eur,
  location,
  age_days: 5,
  ...extra,
});

test('Containeranzeigen: Stückzahl und Preis je Stück', () => {
  assert.equal(unitCount('Bürocontaineranlage – 9 x 20 Fuß Container inkl. Betongarage'), 9);
  assert.equal(unitCount('Bürocontaineranlage 57,6qm / 4 Container / Werkstatt'), 4);
  assert.equal(unitCount('Containeranlage', 'mit insgesamt 8 Containern'), 8);
  assert.equal(unitCount('Anlage', 'bestehend aus vier Modulen'), 4);
  assert.equal(unitCount('20 Fuß Doppel Büro Aufenthaltscontainer'), 2);
  assert.equal(unitCount('Bürocontainer 20 Fuß 6m x 2.5m'), 1);
  assert.equal(unitPrice(5800, 'Anlage 9 x 20 Fuß Container'), 644);
  assert.equal(unitPrice(12000, 'Wohncontainer-Anlage', 'Preis ab 400€ pro Container'), 400);
  assert.equal(unitPrice(null, 'Containeranlage'), null);
});

test('Marktpreis: Händler zählen je Ort einmal, Gesuche deckeln den Verkaufspreis', () => {
  const cards = [
    ...Array.from({ length: 9 }, () => card('Bürocontainer gebraucht', 9000 - 1, 'A')),
    card('Bürocontainer gebraucht', 3000, 'B'),
    card('Wohncontainer gebraucht', 3200, 'C'),
    card('Mannschaftscontainer', 3400, 'D'),
    card('Bürocontainer NEU', 1000, 'E'),
    card('Bürocontainer mieten', 150, 'F'),
    card('Bürocontainer USM Haller', 795, 'G'),
  ];
  const wanted = [
    card('Suche Bürocontainer', 2000, 'X'),
    card('Suche Wohncontainer', 1500, 'Y'),
    card('Bürocontainer gesucht', 2500, 'Z'),
    card('Suche Bürocontainer', 1, 'Q'),
    card('Suche Fahrer für Bürocontainer', null, 'R'),
  ];
  const m = marketPrices(cards, wanted, [card('Bürocontainer mieten', 150, 'F')]);
  assert.equal(m.offers, 4);
  assert.deepEqual(m.budgets_eur, [1500, 2000, 2500]);
  assert.equal(m.sale_eur, 2000);
  assert.equal(m.seekers_30_days, 4);
  assert.deepEqual(m.rent_eur, [150]);
  assert.equal(marketPrices(cards.slice(0, 9), wanted, []).sale_eur, null);
});

test('Höchstpreis: Anlagen und offene Seiten drücken ihn, der schlechte Fall bleibt ohne Verlust', () => {
  const single = highestPrice(2000);
  const joined = highestPrice(2000, { joined: true });
  const open = highestPrice(2000, { joined: true, open: true });
  assert.ok(single.safe_eur < single.max_eur);
  assert.ok(joined.max_eur < single.max_eur && open.max_eur < joined.max_eur);
  const market = { sale_eur: 2000 };
  const at = (price) => judgeOffer({ title: 'Bürocontainer', text: '', price_eur: price }, market);
  assert.equal(at(single.safe_eur).verdict, 'besteht');
  assert.ok(at(single.safe_eur).bad_gain_eur >= 0);
  assert.equal(at(single.max_eur).verdict, 'knapp');
  assert.equal(at(single.max_eur + 10).verdict, 'abgelehnt');
  assert.equal(at(null).verdict, 'nicht prüfbar');
});

test('Containersuche: findet billige Stücke, überspringt Rollcontainer und Bekanntes', async () => {
  const article = (id, title, price, place) =>
    `<article data-adid="${id}" data-href="/s-anzeige/x/${id}"><h2>${title}</h2><p>${price} €</p><span>${place}</span></article>`;
  const list = [
    article(3600000001, 'Wohncontainer-Anlage', 400, '12345 Musterstadt'),
    article(3600000002, 'Bürocontainer', 160, '60439 Frankfurt'),
    article(3600000003, 'Bürocontainer gebraucht', '3.000', '10115 Berlin'),
    article(3600000004, 'Bürocontainer gebraucht', '3.200', '20095 Hamburg'),
    article(3600000005, 'Wohncontainer gebraucht', '3.400', '50667 Köln'),
    article(3600000006, 'Wohncontainer', '3.600', '80331 München'),
  ].join('');
  const detail = (id) =>
    `<h1 id="viewad-title">x</h1><p id="viewad-description-text">${
      id === '3600000002'
        ? 'Bürocontainer mit Rollen und drei Schubladen'
        : 'Einzelverkauf möglich. Preis ab 300€ pro Container'
    }</p>`;
  const fetcher = async (url) => {
    if (/zuschlagspreise/.test(url))
      return {
        text: '<table><tr><td>2650570.001</td><td>11.12.2026</td><td>Containeranlage Graeff</td><td>5.500,00 EUR</td></tr></table>',
      };
    if (/vebeg/.test(url)) return { text: 'keine Lose' };
    const id = /s-anzeige\/x\/(\d+)/.exec(url)?.[1];
    return {
      text: id ? detail(id) : /suche|gesucht|mieten/.test(decodeURIComponent(url)) ? '' : list,
    };
  };
  const r = await findContainers({ fetcher, pauseMs: 0, seen: [] });
  assert.deepEqual(r.errors, []);
  const hit = r.offers.find((o) => o.id === '3600000001');
  assert.equal(hit.verdict, 'besteht');
  assert.equal(hit.each_eur, 300);
  assert.ok(!r.offers.some((o) => o.id === '3600000002'));
  assert.equal(r.awards.length, 1);
  assert.match(containersMarkdown(r), /\*\*NEUE TREFFER: 1\*\*[\s\S]*Musterstadt[\s\S]*6\.545 €/);
  const again = await findContainers({ fetcher, pauseMs: 0, seen: ['3600000001'] });
  assert.match(containersMarkdown(again), /KEINE NEUEN TREFFER\*\*, 1 schon bekannt/);
});
